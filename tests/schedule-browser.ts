import type { Browser, Page } from 'playwright-core'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'

export async function checkSchedule(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  let day = '2026-12-13'
  const db = await connect('memory://')
  await initialize(db, day)
  const server = createApp(db, {}, () => day, 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const errors: string[] = []
  try {
    const act = (body: unknown) => execute(db, day, 'demo', body)
    const draft = (
      await act({
        type: 'draft',
        spec: {
          plan: {
            kind: 'task',
            days: [],
            date: day,
            time: '09:45',
            title: 'Сдать отчёт',
            icon: 'work',
            points: 6,
            area: 'work',
          },
          description: 'Срок фиксирован',
          target: 1,
        },
      })
    ).challenges[0]
    await act({ type: 'publish', id: draft.id, version: draft.version })
    await act({ type: 'join', challenge: draft.id })

    for (const width of [430, 375]) {
      day = '2026-12-13'
      const p = await browser.newPage({
        viewport: { width, height: width === 375 ? 750 : 900 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
        timezoneId: 'America/New_York',
      })
      p.setDefaultTimeout(5000)
      p.on('pageerror', (e) => errors.push(e.message))
      const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
      const open = (title: string) => p.locator('.item-open').filter({ hasText: title }).tap()
      const choose = (date: string) => p.getByLabel('Выбрать дату').fill(date)
      await p.clock.install({ time: new Date('2026-12-13T20:59:50Z') })
      await p.goto(url)
      await p.locator('.calendar').filter({ hasText: '13 декабря' }).waitFor()
      if (width === 430) {
        await choose('2026-12-12')
        await p.getByRole('heading', { name: '12 декабря' }).waitFor()
      } else {
        await open('Читать 20 минут')
        await p.getByRole('button', { name: 'Выполнить', exact: true }).waitFor()
      }

      // 11 seconds cross midnight in Istanbul, well before the 30-second fallback poll.
      day = '2026-12-14'
      const reloaded = p.waitForResponse(
        (r) => r.url().includes('/api/state') && r.request().method() === 'GET',
      )
      await p.clock.fastForward(11000)
      await reloaded
      if (width === 430) {
        await p.locator('.calendar').filter({ hasText: 'суббота' }).waitFor()
        assert.equal(await p.getByLabel('Выбрать дату').inputValue(), '2026-12-12')
        await p.locator('nav').getByRole('button', { name: 'Сегодня' }).tap()
        await p.locator('.calendar').filter({ hasText: '14 декабря' }).waitFor()
        await p.close()
        continue
      }
      await tap('Выполнить · 13 декабря')
      await p.locator('.calendar').filter({ hasText: '14 декабря' }).waitFor()
      assert.equal(await p.getByRole('checkbox', { name: 'Читать 20 минут' }).isChecked(), false)
      await p.locator('.late summary').tap()
      const late = (title: string) => p.locator('.late .split').filter({ hasText: title })
      await late('Сдать отчёт').getByRole('button', { name: 'К дате' }).tap()
      await p.getByRole('heading', { name: '13 декабря' }).waitFor()
      assert.ok(await p.getByRole('checkbox', { name: 'Читать 20 минут' }).isChecked())
      await p.getByRole('checkbox', { name: 'Сдать отчёт' }).tap()
      await p.locator('[aria-label="Сдать отчёт"][aria-checked=true]').waitFor()
      await p.locator('nav').getByRole('button', { name: 'Сегодня' }).tap()
      await p.locator('.late summary').tap()
      assert.equal(await late('Сдать отчёт').count(), 0)
      await late('Составить план на неделю').getByRole('button', { name: 'На сегодня' }).tap()
      await open('Составить план на неделю')
      await p.locator('.prior-dates summary').tap()
      await p.locator('.prior-dates li').filter({ hasText: '13 декабря 2026' }).waitFor()
      await snap(p, 'moved-task')
      await tap('Закрыть')
      await open('Утренняя зарядка')
      await tap('Изменить')
      await tap('Снять выбор')
      await tap('Пн')
      await p.getByLabel('Время').fill('17:00')
      await p.getByRole('button', { name: /Сложно.*9/ }).tap()
      await tap('Сохранить')
      await p
        .locator('.item-open')
        .filter({ hasText: 'Утренняя зарядка' })
        .filter({ hasText: '17:00' })
        .waitFor()
      await choose('2026-12-09')
      await p.getByRole('heading', { name: '9 декабря' }).waitFor()
      const prior = p.locator('.item').filter({ hasText: 'Утренняя зарядка' })
      await prior.getByText('08:00').waitFor()
      assert.match(await prior.locator('.points').innerText(), /\+6/)
      await open('Утренняя зарядка')
      await p
        .getByRole('dialog')
        .getByText(/Каждый день/)
        .waitFor()
      await p.getByRole('dialog').getByText('4 из 21').waitFor()
      await p.getByRole('dialog').getByText('0 дн.').waitFor()
      await snap(p, 'previous-schedule')
      await tap('Выполнить · 9 декабря')
      await p.locator('[aria-label="Утренняя зарядка"][aria-checked=true]').waitFor()
      await p.close()
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: Istanbul midnight, open details, selected day, overdue tasks, old deadlines and schedules',
    )
  } finally {
    server.close()
    await db.close()
  }
}
