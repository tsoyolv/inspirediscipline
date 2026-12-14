import type { Browser, Page } from 'playwright-core'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import { connect, initialize, insert, type Database } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { daily } from '../shared/model.js'

async function checkDeadlines(
  browser: Browser,
  url: string,
  db: Database,
  today: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const previous = '2025-12-13'
  const recent = '2026-12-13'
  const title = 'Подать заявку на участие в конференции разработчиков'
  await db.transaction(async (q) => {
    for (let n = 0; n < 32; n++) {
      await insert(q, 'personal', {
        title: 'Дело ' + (n + 1),
        kind: 'habit',
        date: previous,
        time: n < 16 ? '06:00' : '',
        area: 'health',
        icon: 'walk',
        days: daily,
        points: 3,
      })
    }
  })
  // Two identical tasks a year apart. Opening one must never complete the other.
  for (const date of [previous, recent]) {
    const act = (body: unknown) => execute(db, date, 'personal', body)
    const draft = (
      await act({
        type: 'draft',
        spec: {
          plan: {
            title,
            kind: 'task',
            date,
            time: '07:00',
            area: 'work',
            icon: 'work',
            days: [],
            points: 6,
          },
          description: '',
          target: 1,
        },
      })
    ).challenges[0]
    await act({ type: 'publish', id: draft.id, version: draft.version })
    await act({ type: 'join', challenge: draft.id })
  }
  for (const width of [375, 430]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 375 ? 750 : 900 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5000)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
    const calendar = p.getByLabel('Выбрать дату')
    const late = p.locator('.late .split')
    try {
      await p.goto(url)
      await tap('Демо')
      await tap('Открыть личный план')
      await p.getByRole('checkbox', { name: 'Дело 32' }).waitFor()
      await p.evaluate(() => {
        document.documentElement.style.setProperty('--safe-top', '47px')
        document.documentElement.style.setProperty('--safe-bottom', '34px')
      })
      if (width === 430) await tap('Задачи')
      await p.locator('.late summary').tap()
      assert.equal(await late.count(), 2)
      const task = late.filter({ hasText: '13 декабря 2025' })
      const jump = task.getByRole('button', { name: 'К дате' })
      const deadline = (await task.locator('small').boundingBox())!
      const action = (await jump.boundingBox())!
      assert.ok(Math.abs(deadline.y + deadline.height - action.y - action.height) < 1)
      if (width === 375) await jump.tap()
      else await jump.press('Enter')
      const row = p.locator('.item[data-highlighted]').filter({ hasText: title })
      await row.waitFor()
      assert.equal(await calendar.inputValue(), previous)
      const notice = p.getByRole('status').filter({ hasText: 'План на 13 декабря 2025' })
      const bounds = (await row.boundingBox())!
      assert.ok(bounds.y >= 47 && bounds.y + bounds.height <= (await notice.boundingBox())!.y)
      if (width === 430) {
        assert.ok(await row.locator('.item-open').evaluate((el) => el === document.activeElement))
        assert.equal(await p.locator('.tabs [aria-pressed=true]').textContent(), 'Задачи')
        assert.equal(await p.evaluate(() => scrollY), 0)
      }
      await snap(p, 'deadline-' + width)
      await row.getByRole('checkbox').tap()
      await p.getByRole('checkbox', { name: title, checked: true }).waitFor()
      const current = await execute(db, today, 'personal')
      assert.deepEqual(
        current.items.filter((i) => i.challenge).map((i) => [i.date, i.log.map((e) => e.date)]),
        [
          [previous, [previous]],
          [recent, []],
        ],
      )
      await p.locator('nav').getByRole('button', { name: 'Сегодня' }).tap()
      assert.equal(await calendar.inputValue(), today)
      assert.equal(await p.locator('.earned').textContent(), '0 за день')
      await p.locator('.late summary').tap()
      assert.equal(await late.count(), 1)
      assert.equal(await late.locator('small').textContent(), '13 декабря 07:00')
      await tap('Прогресс')
      await p.locator('.stats .grow small').filter({ hasText: '13 декабря 2025' }).waitFor()
      await tap('Челленджи')
      const completed = p
        .locator('.challenges section')
        .filter({ has: p.getByRole('heading', { name: 'Завершённые' }) })
      await completed.getByRole('button').filter({ hasText: '13 декабря 2025' }).tap()
      await p.getByRole('button', { name: /Снять отметку · 13 декабря 2025/ }).tap()
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal((await execute(db, today, 'personal')).recent.length, 0)

      // Completing a task from its overdue card removes the button that opened the dialog.
      await tap('Сегодня')
      if (width === 430) await tap('Задачи')
      await p.locator('.late summary').tap()
      for (const remaining of [1, 0]) {
        await late.first().locator('.left').press('Enter')
        await p.getByRole('button', { name: /Выполнить · 13 декабря/ }).press('Enter')
        await p.getByRole('dialog').waitFor({ state: 'hidden' })
        assert.equal(await late.count(), remaining)
        const focus = remaining
          ? late.locator('.left')
          : width === 430
            ? p.getByRole('button', { name: 'Задачи', exact: true })
            : p.locator('.item-open').filter({ hasText: 'Дело 32' })
        assert.ok(await focus.evaluate((el) => el === document.activeElement))
        const rect = (await focus.boundingBox())!
        assert.ok(rect.y >= 47 && rect.y + rect.height <= (await p.getByRole('status').boundingBox())!.y)
      }
      assert.equal(await p.locator('.earned').textContent(), '0 за день')
      for (const item of current.items.filter((i) => i.challenge)) {
        await execute(db, today, 'personal', { type: 'mark', id: item.id, date: item.date, done: false })
      }
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
    }
  }
  console.log('OK: overdue challenge jump, matching dates across years, mark, today and undo')
}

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

    // The result should open on the last credited day, even after midnight.
    const plan = { ...draft.plan, kind: 'habit', days: daily, title: 'Прогулка у моря' }
    const habit = (await act({ type: 'draft', spec: { plan, description: '', target: 1 } }))
      .challenges[0]
    await act({ type: 'publish', id: habit.id, version: habit.version })
    const joined = await act({ type: 'join', challenge: habit.id })
    const id = joined.items.find((i) => i.challenge === habit.id)!.id
    await act({ type: 'mark', id, date: day, done: true })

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
        await tap('Челленджи')
        const result = p.locator('#result-' + id)
        await result.tap()
        await p.getByRole('dialog').getByText('По 13 декабря').waitFor()
        await tap('Снять отметку · 13 декабря')
        await result.getByText('Выполнено 0 из 1').waitFor()
        assert.ok(await result.evaluate((el) => el === document.activeElement))
        const current = await execute(db, day, 'demo')
        assert.equal(current.items.find((i) => i.id === id)!.log.length, 0)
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
    await checkDeadlines(browser, url, db, day, snap)
    console.log(
      'OK: Istanbul midnight, open details, selected day, overdue tasks, old deadlines and schedules',
    )
  } finally {
    server.close()
    await db.close()
  }
}
