import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Locator, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'

const day = '2026-12-14'
const names = ['Читать 20 минут', 'Составить план на неделю', '10 000 шагов']

async function focused(button: Locator) {
  const visible = await button.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    const bottom = el.closest('dialog')
      ? innerHeight - 34
      : document.querySelector('nav')!.getBoundingClientRect().top
    return el === document.activeElement && el.contains(hit) && r.top >= 59 && r.bottom <= bottom
  })
  assert.ok(visible, 'Expected visible focus on ' + button)
}

export async function checkAlert(p: Page) {
  const alert = p.getByRole('alert').filter({ hasText: 'Нет ответа от Mac' })
  await alert.waitFor()
  const bounds = await alert.evaluate(async (el) => {
    // Measure after ResizeObserver handles changed insets, before Playwright scrolls on tap.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
    const r = el.getBoundingClientRect()
    const nav = document.querySelector('nav')!.getBoundingClientRect()
    const top =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0
    const bottom = el.closest('dialog') ? innerHeight - 34 : nav.top
    return {
      visible: r.top >= top && r.bottom <= bottom && r.left >= 0 && r.right <= innerWidth,
      overflow: el.scrollWidth > el.clientWidth,
      buttons: [...el.querySelectorAll('button')].map((button) => {
        const b = button.getBoundingClientRect()
        return (
          b.left >= r.left &&
          b.right <= r.right &&
          b.top >= r.top &&
          b.bottom <= r.bottom &&
          button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
        )
      }),
    }
  })
  assert.deepEqual(bounds, { visible: true, overflow: false, buttons: [true, true] })
}

export async function checkMarks(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  const server = createApp(db, {}, () => day, 'test-results/web')
  const errors: string[] = []
  try {
    await initialize(db, day)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const read = () => execute(db, day, 'demo')
    const initial = await read()
    const items = names.map((name) => initial.items.find((i) => i.title === name)!.id)
    const entries = async () => {
      const { items } = await read()
      return names.map(
        (name) => items.find((i) => i.title === name)!.log.filter((e) => e.date === day).length,
      )
    }
    for (const width of [375, 430]) {
      const p = await browser.newPage({
        viewport: { width, height: width === 375 ? 750 : 900 },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(5000)
      p.on('pageerror', (e) => errors.push(e.message))
      const writes: { item: string; key: string }[] = []
      let pause: Promise<void> | undefined
      let fault: 'offline' | 'lost' | undefined
      await p.route('**/api/state*', async (route) => {
        const request = route.request()
        if (request.method() !== 'POST') return route.continue()
        writes.push({ item: request.postDataJSON().id, key: request.headers()['idempotency-key'] })
        if (pause) await pause
        if (fault === 'offline') return route.abort('failed')
        if (writes.length === 5 || fault === 'lost') {
          // Lose the second undo response after commit while the third is still queued.
          await route.fetch()
          return route.abort('failed')
        }
        return route.continue()
      })
      const checks = names.map((name) => p.getByRole('checkbox', { name, exact: true }))
      const busy = p.locator('.check-button[aria-busy=true]')
      await p.goto(url)
      await checks[1].evaluate((el) => el.scrollIntoView({ block: 'center' }))
      for (const undo of [false, true]) {
        const start = writes.length
        let release!: () => void
        pause = new Promise<void>((resolve) => (release = resolve))
        try {
          // Actual touches also exercise the second tap on the already busy control.
          for (const n of [0, 0, 1, 2]) {
            const box = (await checks[n].boundingBox())!
            await p.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
          }
          await busy.nth(2).waitFor()
          assert.equal(await busy.count(), 3)
          assert.equal(writes.length, start + 1)
          for (const check of checks) assert.equal(await check.isChecked(), undo)
          assert.equal(await p.getByRole('status').count(), 0)
          if (!undo) await snap(p, 'pending-marks-' + width)
        } finally {
          pause = undefined
          release()
        }
        if (!undo) {
          const toast = p.getByRole('status').filter({ hasText: '+21' })
          await toast.waitFor()
          const rect = (await toast.boundingBox())!
          const nav = (await p.locator('nav').boundingBox())!
          assert.ok(rect.x >= 0 && rect.x + rect.width <= width && rect.y + rect.height < nav.y)
          await snap(p, 'saved-marks-' + width)
          assert.deepEqual(
            writes.map((w) => w.item),
            items,
          )
          assert.deepEqual(await entries(), [1, 1, 1])
          assert.match(await p.locator('.earned').innerText(), /\+30/)
        } else {
          const alert = p.getByRole('alert')
          await alert.filter({ hasText: 'Без подтверждения — 2' }).waitFor()
          await alert.getByText(/14 декабря/).waitFor()
          assert.deepEqual(await entries(), [0, 0, 1])
          assert.equal(await busy.count(), 0)
          assert.equal(writes.length, 5)
          await checkAlert(p)
          await snap(p, 'retry-marks-' + width)
          await p.setViewportSize({ width, height: width === 375 ? 667 : 932 })
          await p.evaluate(() => {
            const style = document.documentElement.style
            style.setProperty('--safe-top', '59px')
            style.setProperty('--safe-bottom', '34px')
            style.fontSize = '200%'
          })
          await checkAlert(p)
          await snap(p, 'retry-marks-large-' + width)
          if (width === 430) {
            // A refresh can confirm the lost response but not the unsent third mark.
            await p.evaluate(() => window.dispatchEvent(new Event('online')))
            await p.getByRole('checkbox', { name: names[1], checked: false }).waitFor()
            await alert.getByText(names[2]).waitFor()
            await alert.getByText('Снять отметку · 14 декабря').waitFor()
            assert.equal(await alert.getByText(/Без подтверждения/).count(), 0)
            await p.setViewportSize({ width: 667, height: 320 })
            await p.evaluate(() => {
              const style = document.documentElement.style
              style.setProperty('--safe-top', '0px')
              style.setProperty('--safe-bottom', '21px')
              style.setProperty('--safe-side', '44px')
            })
            await checkAlert(p)
            await p.setViewportSize({ width, height: 932 })
            await p.evaluate(() => {
              const style = document.documentElement.style
              style.setProperty('--safe-top', '59px')
              style.setProperty('--safe-bottom', '34px')
              style.removeProperty('--safe-side')
            })
          }
          await alert.getByRole('button', { name: 'Повторить' }).tap()
          await p.getByRole('checkbox', { name: names[2], checked: false }).waitFor()
          assert.equal(writes.length, width === 375 ? 7 : 6)
          if (width === 375) assert.deepEqual(writes[5], writes[4])
          assert.equal(writes.at(-1)!.item, items[2])
          assert.equal(new Set(writes.map((w) => w.key)).size, 6)
          assert.deepEqual(await entries(), [0, 0, 0])
          assert.match(await p.locator('.earned').innerText(), /\+9 /)
        }
      }
      // Dismissing an unsent mark must not send it again.
      fault = 'offline'
      await checks[0].evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await checks[0].tap()
      await checkAlert(p)
      await snap(p, 'dismiss-mark-large-' + width)
      const attempts = writes.length
      await p.getByRole('button', { name: 'Скрыть ошибку' }).tap()
      await p.getByRole('alert').waitFor({ state: 'hidden' })
      assert.equal(writes.length, attempts)
      assert.deepEqual(await entries(), [0, 0, 0])

      // Retry from the detail sheet after losing a successful response.
      fault = 'lost'
      await p.locator('.item-open').filter({ hasText: names[0] }).tap()
      await p.getByRole('button', { name: 'Выполнить', exact: true }).tap()
      await checkAlert(p)
      await snap(p, 'retry-detail-large-' + width)
      assert.deepEqual(await entries(), [1, 0, 0])
      fault = undefined
      await p.getByRole('button', { name: 'Повторить' }).tap()
      await p.getByRole('checkbox', { name: names[0], checked: true }).waitFor()
      assert.equal(writes.length, attempts + 2)
      assert.deepEqual(writes.at(-1), writes.at(-2))
      assert.deepEqual(await entries(), [1, 0, 0])
      assert.match(await p.locator('.earned').innerText(), /\+15 /)
      await checks[0].tap()
      await p.getByRole('checkbox', { name: names[0], checked: false }).waitFor()
      assert.deepEqual(await entries(), [0, 0, 0])

      const retry = p.getByRole('button', { name: 'Повторить' })
      const dismiss = p.getByRole('button', { name: 'Скрыть ошибку' })
      const pressRetry = async () => {
        await checkAlert(p)
        await focused(retry)
        await Promise.all([p.waitForRequest((r) => r.method() === 'POST'), p.keyboard.press('Enter')])
      }
      const closeAlert = async (target: Locator) => {
        await checkAlert(p)
        await focused(retry)
        await p.keyboard.press(browser.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab')
        await focused(dismiss)
        await p.keyboard.press('Enter')
        await p.getByRole('alert').waitFor({ state: 'hidden' })
        await focused(target)
      }
      fault = 'offline'
      await p.locator('.item-open').filter({ hasText: names[0] }).press('Enter')
      const complete = p.getByRole('button', { name: 'Выполнить', exact: true })
      await complete.press('Enter')
      await closeAlert(complete)
      await p.keyboard.press('Escape')
      await p.getByRole('dialog').waitFor({ state: 'hidden' })

      // Repeated failures must allow Enter to retry without manually finding the button.
      await checks[0].press('Space')
      await pressRetry()
      await checkAlert(p)
      await focused(retry)
      await snap(p, 'mark-retry-focus-' + width)
      fault = undefined
      await pressRetry()
      await p.getByRole('checkbox', { name: names[0], checked: true }).waitFor()
      await focused(checks[0])
      await snap(p, 'mark-restored-focus-' + width)
      fault = 'offline'
      await p.keyboard.press('Space')
      await closeAlert(checks[0])
      assert.deepEqual(await entries(), [1, 0, 0])

      // Leave the retry in flight and move to another item before the response.
      await p.keyboard.press('Space')
      await checkAlert(p)
      let release!: () => void
      pause = new Promise<void>((resolve) => (release = resolve))
      fault = width === 430 ? 'lost' : undefined
      try {
        await pressRetry()
        await checks[1].focus()
      } finally {
        pause = undefined
        release()
      }
      if (fault) await checkAlert(p)
      else await p.getByRole('checkbox', { name: names[0], checked: false }).waitFor()
      assert.ok(await checks[1].evaluate((el) => el === document.activeElement))
      assert.deepEqual(await entries(), [0, 0, 0])
      await p.close()
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: rapid marks and undo, pending states, combined score, partial retry and 200% alerts',
    )
  } finally {
    server.close()
    await db.close()
  }
}
