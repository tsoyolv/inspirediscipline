import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'

const day = '2026-12-14'
const endpoint = /\/api\/state\?space=demo$/

async function visibleFailure(p: Page, submit?: string) {
  const alert = p.getByRole('alert').filter({ hasText: 'Wi-Fi' })
  await alert.waitFor()
  const box = (await alert.boundingBox())!
  assert.ok(box.y >= 0 && box.y + box.height <= p.viewportSize()!.height)
  assert.ok(
    await alert.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }),
  )
  if (!submit) return
  // Check before tapping. Playwright would otherwise scroll an unreachable button into view.
  const action = p.getByRole('button', { name: submit, exact: true })
  const bounds = await action.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const dialog = el.closest('dialog')!
    const view = visualViewport!
    const safe = parseFloat(getComputedStyle(dialog).getPropertyValue('--safe-bottom')) || 0
    return {
      start: Math.max(view.offsetTop, dialog.getBoundingClientRect().top),
      end: Math.min(view.offsetTop + view.height, dialog.getBoundingClientRect().bottom) - safe,
      top: r.top,
      bottom: r.bottom,
      hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
      focused: document.activeElement === el,
    }
  })
  assert.ok(box.y >= bounds.start && box.y + box.height <= bounds.top, JSON.stringify({ box, bounds }))
  assert.ok(bounds.bottom <= bounds.end && bounds.hit, submit + ' ' + JSON.stringify(bounds))
  assert.ok(bounds.focused, 'Lost keyboard focus on ' + submit)
}

export async function checkRecovery(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  const server = createApp(db, {}, () => day, 'test-results/web')
  const errors: string[] = []
  try {
    await initialize(db, day)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    for (const width of [375, 430]) {
      const challenge = width === 430
      const height = challenge ? 900 : 750
      const p = await browser.newPage({
        viewport: { width, height },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(5000)
      p.on('pageerror', (e) => errors.push(e.message))
      const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
      const attempts: string[] = []
      let fault: 'offline' | 'lost' | 'truncated' | 'timeout' | undefined = 'offline'
      await p.clock.install({ time: new Date('2026-12-14T09:00:00Z') })
      await p.route(endpoint, async (route) => {
        const request = route.request()
        if (request.method() === 'POST') attempts.push(request.headers()['idempotency-key'])
        if (fault === 'offline') return route.abort('failed')
        if (fault === 'timeout' && request.method() === 'POST') {
          // Leave the request pending until the client aborts it.
          return
        }
        if (fault && request.method() === 'POST') {
          // The transaction has committed, but the client gets no usable response.
          const response = await route.fetch()
          assert.equal(response.status(), 200)
          if (fault === 'lost') return route.abort('failed')
          return route.fulfill({ response, body: '{"items":[' })
        }
        return route.continue()
      })
      await p.goto(url)
      await p.getByText(/Сервер недоступен/).waitFor()
      fault = undefined
      await tap('Повторить')
      await p.getByRole('checkbox', { name: 'Стакан воды' }).waitFor()
      if (challenge) await tap('Челленджи')
      await tap(challenge ? 'Новый челлендж' : 'Добавить')
      const title = challenge ? 'Прогулка у моря' : 'Прогулка после обеда'
      const submit = challenge ? 'Сохранить черновик' : 'Создать привычку'
      const input = p.getByLabel('Название')
      await input.fill(title)
      await p.setViewportSize({ width, height: 410 })
      await p.evaluate(() => {
        const style = document.documentElement.style
        style.setProperty('--safe-top', '44px')
        style.setProperty('--safe-bottom', '34px')
      })
      const count = async () => {
        const state = await execute(db, day, 'demo')
        return challenge
          ? state.challenges.filter((c) => c.plan.title === title).length
          : state.items.filter((i) => i.title === title).length
      }
      fault = challenge ? 'offline' : 'timeout'
      await Promise.all([p.waitForRequest((req) => req.method() === 'POST'), tap(submit)])
      if (fault === 'timeout') await p.clock.fastForward(11000)
      await visibleFailure(p, submit)
      await snap(p, 'offline-form-' + width)
      assert.equal(await count(), 0)
      assert.equal(await input.inputValue(), title)
      fault = challenge ? 'truncated' : 'lost'
      const refreshed = p.waitForResponse(
        (response) => endpoint.test(response.url()) && response.request().method() === 'GET',
      )
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await (await refreshed).finished()
      await visibleFailure(p, submit)
      // Some phones pan the keyboard over the layout instead of shrinking the page.
      await p.setViewportSize({ width, height })
      await p.evaluate(() => {
        document.documentElement.style.fontSize = '200%'
        const view = visualViewport!
        Object.defineProperty(view, 'height', { configurable: true, value: 410 })
        Object.defineProperty(view, 'offsetTop', { configurable: true, value: 70 })
        view.dispatchEvent(new Event('resize'))
        return new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        )
      })
      await visibleFailure(p, submit)
      await p.keyboard.press('Enter')
      await visibleFailure(p, submit)
      await snap(p, 'offline-form-large-' + width)
      assert.equal(await count(), 1)
      assert.equal(await input.inputValue(), title)
      fault = undefined
      await tap(submit)
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(await count(), 1)
      const saved = challenge ? 'article[data-highlighted] h3' : '.item[data-highlighted] strong'
      assert.equal(await p.locator(saved).textContent(), title)
      assert.equal(attempts.length, 3)
      assert.match(attempts[0], /^[a-f0-9]{32}$/)
      assert.equal(new Set(attempts).size, 1)
      await p.evaluate(() => {
        for (const key of ['height', 'offsetTop']) Reflect.deleteProperty(visualViewport!, key)
        document.documentElement.removeAttribute('style')
        visualViewport!.dispatchEvent(new Event('resize'))
      })
      await p.setViewportSize({ width, height })
      if (challenge) await tap('Сегодня')
      const name = 'Позвонить родителям'
      const check = (checked: boolean) => p.getByRole('checkbox', { name, checked })
      fault = challenge ? 'lost' : 'offline'
      await check(false).tap()
      await visibleFailure(p)
      await snap(p, 'offline-mark-' + width)
      fault = undefined
      await tap('Повторить')
      await check(true).waitFor()
      assert.equal(attempts[3], attempts[4])
      assert.notEqual(attempts[3], attempts[0])
      const item = (await execute(db, day, 'demo')).items.find((i) => i.title === name)!
      assert.equal(item.log.filter((e) => e.date === day).length, 1)
      fault = 'lost'
      await check(true).tap()
      await visibleFailure(p)
      fault = undefined
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await check(false).waitFor()
      await p.getByRole('alert').waitFor({ state: 'hidden' })
      assert.equal(attempts.length, 6)

      // Enter can submit while the only visible field is at the top of a long form.
      const profile = width === 375
      if (profile) await tap('Мой профиль')
      else {
        await p.locator('.item-open').filter({ hasText: name }).tap()
        await tap('Изменить')
      }
      const field = profile ? p.getByLabel('Имя', { exact: true }) : input
      const value = profile ? 'Ирина' : 'Позвонить вечером'
      await p.setViewportSize({ width, height: 410 })
      await p.evaluate(() => {
        document.documentElement.style.fontSize = '200%'
      })
      await field.fill(value)
      fault = 'offline'
      await field.press('Enter')
      await visibleFailure(p, 'Сохранить')
      await tap('Скрыть ошибку')
      await p.getByRole('alert').waitFor({ state: 'hidden' })
      assert.equal(attempts.length, 7)
      assert.equal(await field.inputValue(), value)
      fault = 'lost'
      await field.press('Enter')
      await visibleFailure(p, 'Сохранить')
      fault = undefined
      await p.keyboard.press('Enter')
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(attempts.length, 9)
      assert.equal(new Set(attempts.slice(6)).size, 1)
      const result = await execute(db, day, 'demo')
      if (profile) assert.equal(result.name, value)
      else {
        const updated = result.items.find((i) => i.id === item.id)!
        assert.equal(updated.title, value)
        assert.equal(updated.version, item.version + 1)
      }
      await p.close()
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: offline load, timeout, visible save actions at 100–200% text, keyboard retry and no duplicate writes',
    )
  } finally {
    server.close()
    await db.close()
  }
}
