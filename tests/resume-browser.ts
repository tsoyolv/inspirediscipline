import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page, Route } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { shift } from '../shared/model.js'
import { day as fixtureDay, participant } from './discipline-fixture.js'

const hide = (p: Page) =>
  p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })

const wake = (p: Page) =>
  p.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('online'))
    return new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
  })

export async function checkResume(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  let day = '2026-12-13'
  const db = await connect('memory://')
  const server = createApp(db, {}, () => day, 'test-results/web')
  const errors: string[] = []
  try {
    await initialize(db, day)
    const author = await participant(db, 'Лена')
    const reader = await participant(db)
    const title = 'Прочитать рассказ'
    const challenge = await author.publish(title)
    const habit = await reader.join(challenge)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    for (const width of [375, 430]) {
      const p = await browser.newPage({
        viewport: { width, height: width === 375 ? 750 : 900 },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(5000)
      p.on('pageerror', (e) => errors.push(e.message))
      const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
      const addElsewhere = async (label: string) => {
        const title = label + ' ' + width
        await execute(db, day, 'demo', {
          type: 'create',
          plan: {
            kind: 'habit',
            icon: 'plant',
            area: 'work',
            points: 3,
            title,
            date: day,
            time: '13:05',
            days: [1, 2, 3, 4, 5, 6, 7],
          },
        })
        return p.locator('.item-open').filter({ hasText: title })
      }
      let reads = 0
      let intercept!: (route: Route) => void
      const pending = new Promise<Route>((resolve) => (intercept = resolve))
      await p.route('**/api/state*', (route) => {
        if (route.request().method() === 'POST') return intercept(route)
        reads++
        return route.continue()
      })
      const selected = p.locator('main .tabs [aria-pressed=true]')
      const calendar = p.locator('.calendar input')
      const original = day
      await p.clock.install({ time: new Date(day + 'T20:59:50Z') })
      await p.goto(url)
      await tap('Привычки')
      await tap('Добавить')
      await p.getByLabel('Название').fill('Отжимания')
      reads = 0
      await hide(p)
      day = shift(day, 1)
      const morning = await addElsewhere('Утренняя прогулка')
      await p.evaluate(() => {
        const channel = new BroadcastChannel('discipline-state')
        channel.postMessage('demo')
        channel.close()
      })
      // Both the midnight alarm and the periodic poll fire while hidden.
      await p.clock.fastForward(32000)
      assert.equal(await calendar.inputValue(), original)
      assert.equal(reads, 0)
      await wake(p)
      await morning.waitFor({ state: 'attached' })
      assert.equal(reads, 1)
      assert.equal(await calendar.inputValue(), day)
      assert.equal(await selected.textContent(), 'Привычки')
      assert.equal(await p.getByLabel('Название').inputValue(), 'Отжимания')
      assert.equal(await p.getByLabel('Начало').inputValue(), original)
      await snap(p, 'resume-form-' + width)
      await tap('Закрыть')

      // The old day's write has committed, but its response arrives only after wake.
      const name = 'Стакан воды'
      const marked = day
      await Promise.all([
        p.waitForRequest((req) => req.method() === 'POST'),
        p.getByRole('checkbox', { name, checked: false }).tap(),
      ])
      const route = await pending
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      await hide(p)
      day = shift(day, 1)
      const evening = await addElsewhere('Вечерняя прогулка')
      await wake(p)
      assert.equal(reads, 1)
      await route.fulfill({ response })
      await evening.waitFor()
      assert.equal(reads, 2)
      assert.equal(await calendar.inputValue(), day)
      assert.equal(await p.getByRole('checkbox', { name }).isChecked(), false)
      const item = (await execute(db, day, 'demo')).items.find((i) => i.title === name)!
      assert.equal(item.log.filter((e) => e.date === marked).length, 1)
      assert.equal(
        item.log.some((e) => e.date === day),
        false,
      )

      await tap('Мои дела')
      await tap('Привычки')
      const added = await addElsewhere('Полить цветы')
      await p.evaluate(() =>
        window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })),
      )
      await added.waitFor()
      assert.equal(reads, 3)
      assert.equal(await selected.textContent(), 'Привычки')
      // The date alone invalidates the plan even if nobody wrote to the database.
      await tap('Сегодня')
      day = shift(day, 1)
      await wake(p)
      await p.waitForFunction(
        (d) => document.querySelector<HTMLInputElement>('.calendar input')?.value === d,
        day,
      )
      assert.equal(reads, 4)

      // This write never reached the server. Waking must not send it automatically
      // or change its date. Also cover an undo from the previous year.
      await p.unroute('**/api/state*')
      const undo = width === 430
      const offset = undo ? 16 : 1
      day = fixtureDay(offset)
      if (undo) await reader.act({ type: 'mark', id: habit, date: day, done: true }, offset)
      const before = (await author.act(undefined, offset)).publicChallenges
      await tap('Демо')
      await tap('Открыть личный план')
      const check = p.getByRole('checkbox', { name: title })
      await check.waitFor()
      assert.equal(await check.isChecked(), undo)
      assert.equal(await calendar.inputValue(), day)
      const attempts: { key: string; date: string; done: boolean }[] = []
      await p.route('**/api/state*', (route) => {
        const request = route.request()
        if (request.method() !== 'POST') return route.continue()
        const { date, done } = request.postDataJSON()
        attempts.push({ key: request.headers()['idempotency-key'], date, done })
        return attempts.length === 1 ? route.abort('failed') : route.continue()
      })
      const previous = day
      await check.tap()
      const alert = p.getByRole('alert')
      await alert.getByText(title).waitFor()
      await hide(p)
      day = shift(day, 1)
      await p.clock.fastForward(32000)
      await wake(p)
      await p.waitForFunction(
        (d) => document.querySelector<HTMLInputElement>('.calendar input')?.value === d,
        day,
      )
      const dateText = undo ? '31 декабря 2026' : '16 декабря'
      await alert.getByText((undo ? 'Снять отметку' : 'Отметить') + ' · ' + dateText).waitFor()
      assert.equal(attempts.length, 1)
      await snap(p, 'overnight-retry-' + width)
      await tap('Повторить')
      const notice = p.getByRole('status').filter({ hasText: dateText })
      await notice.filter({ hasText: undo ? 'Отметка снята' : 'Выполнено' }).waitFor()
      assert.equal(attempts.length, 2)
      assert.deepEqual(attempts[1], attempts[0])
      assert.equal(attempts[0].date, previous)
      assert.equal(attempts[0].done, !undo)
      assert.equal(await check.isChecked(), false)
      assert.equal(await calendar.inputValue(), day)
      await snap(p, 'overnight-saved-' + width)
      const entry = (await reader.act(undefined, offset + 1)).items.find((i) => i.id === habit)!
      assert.equal(
        entry.log.some((e) => e.date === previous),
        !undo,
      )
      assert.equal(
        entry.log.some((e) => e.date === day),
        false,
      )
      assert.deepEqual((await author.act(undefined, offset + 1)).publicChallenges, before)
      await p.close()
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: mobile resume, midnight, unsaved input, pending mark, dated retry and undo across New Year, page restore and filters',
    )
  } finally {
    server.close()
    await db.close()
  }
}
