import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'

const day = '2026-12-14'
const names = ['Читать 20 минут', 'Составить план на неделю', '10 000 шагов']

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
      await p.route('**/api/state*', async (route) => {
        const request = route.request()
        if (request.method() !== 'POST') return route.continue()
        writes.push({ item: request.postDataJSON().id, key: request.headers()['idempotency-key'] })
        if (pause) await pause
        if (writes.length === 5) {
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
          assert.deepEqual(await entries(), [0, 0, 1])
          assert.equal(await busy.count(), 0)
          assert.equal(writes.length, 5)
          await snap(p, 'retry-marks-' + width)
          if (width === 430) {
            // A refresh can confirm the lost response but not the unsent third mark.
            await p.evaluate(() => window.dispatchEvent(new Event('online')))
            await p.getByRole('checkbox', { name: names[1], checked: false }).waitFor()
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
      await p.close()
    }
    assert.deepEqual(errors, [])
    console.log('OK: rapid marks and undo, repeated tap, pending states, combined score, partial retry')
  } finally {
    server.close()
    await db.close()
  }
}
