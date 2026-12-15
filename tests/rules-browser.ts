import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { finished, summary } from '../shared/model.js'

export async function checkRules(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  for (const width of [375, 430]) {
    let today = '2026-12-15'
    const db = await connect('memory://')
    await initialize(db, today)
    const server = createApp(db, { links: [] }, () => today, 'test-results/web')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const p = await browser.newPage({
      viewport: { width, height: width === 375 ? 667 : 932 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(6000)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const tap = (name: string) => button(name).tap()
    const title = 'Пять минут ходьбы'
    const mark = async () => {
      await p.getByRole('checkbox', { name: title, checked: false }).tap()
      await p.getByRole('checkbox', { name: title, checked: true }).waitFor()
    }
    try {
      await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      await tap('Демо')
      await tap('Открыть личный план')
      await tap('Челленджи')
      await tap('Создать челлендж')
      await p.getByLabel('Название').fill(title)
      const target = p.getByLabel('Сколько раз')
      assert.equal(await target.inputValue(), '7')
      assert.ok(
        await button('Сохранить черновик').evaluate(
          (el) => el.getBoundingClientRect().bottom <= innerHeight,
        ),
      )
      const advanced = 'Дополнительные настройки'
      assert.equal(await button(advanced).getAttribute('aria-expanded'), 'false')
      await snap(p, 'quick-challenge-' + width)
      await target.fill('2')
      await tap(advanced)
      await tap('Общие даты')
      const end = p.getByLabel('Последний день включительно')
      assert.equal(await end.inputValue(), '2026-12-16')
      await end.fill(today)
      const miss = p.getByLabel('При пропуске')
      await miss.selectOption('stepBack')
      await tap(advanced)
      await tap('Сохранить черновик')
      await p.getByRole('alert').filter({ hasText: 'Мало дней для цели' }).waitFor()
      assert.ok(await end.evaluate((el) => document.activeElement === el))
      await end.fill('2026-12-18')
      await snap(p, 'challenge-rules-' + width)
      await tap('Сохранить черновик')
      await tap('Изменить')
      assert.equal(await end.inputValue(), '2026-12-18')
      assert.equal(await miss.inputValue(), 'stepBack')
      await tap('Сохранить черновик')
      await tap('В сообщество')
      await p.getByRole('dialog').getByText('−1 шаг').waitFor()
      await tap('Опубликовать для всех')
      await tap('Условия и участники')
      await snap(p, 'challenge-window-' + width)
      await tap('Вступить и добавить в план')
      await mark()
      today = '2026-12-17'
      await p.reload()
      await p.getByText('Шаги к цели · 0 из 2').waitFor()
      await mark()
      await tap('Челленджи')
      await p.getByText('Шаги к цели · 1 из 2').waitFor()
      today = '2026-12-19'
      await p.reload()
      await p.getByText('Пока нет дел').waitFor()
      assert.equal(await p.getByRole('checkbox', { name: title }).count(), 0)
      await tap('Челленджи')
      const past = p.locator('section').filter({ has: p.getByRole('heading', { name: 'Прошедшие' }) })
      await past.getByText('Шаги к цели · 0 из 2').waitFor()
      await past.getByRole('button', { name: /Открыть историю/ }).tap()
      await p.getByText('Период закончился').waitFor()
      await p.getByText('Отметок · 2 · +6 очков').waitFor()
      await snap(p, 'challenge-expired-' + width)
      await tap('Выполнить · 18 декабря')
      await p.getByText('Шаги к цели · 2 из 2').waitFor()
      await p.getByRole('heading', { name: 'Завершённые' }).waitFor()
      const after = await execute(db, today, 'personal')
      assert.equal(summary(after.items).total, 9)
      assert.ok(finished(after.items[0]))
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
      await server.stop()
      await db.close()
    }
  }
  console.log(
    'OK: quick challenge, shared dates, form validation, missed day, closed period, correction and XP',
  )
}
