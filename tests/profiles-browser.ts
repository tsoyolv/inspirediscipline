import type { Browser, BrowserContext, Page } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { connect, initialize, type Database } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'

const day = '2026-12-13'
const title = 'Моя прогулка'
const tap = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).tap()
const habit = (p: Page, checked?: boolean) => p.getByRole('checkbox', { name: title, checked })

async function phoneSessions(
  laptop: Page,
  db: Database,
  links: string[],
  snap: (p: Page, name: string) => Promise<void>,
) {
  const origin = 'http://discipline.localhost'
  const phone = { address: '127.0.0.1', key: 'test-initial' }
  const server = createApp(db, { phone }, () => day, 'test-results/web')
  server.listen(0, phone.address)
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    links.push(origin + '/#' + phone.key)
    await tap(laptop, 'Открыть на телефоне')
    const qr = laptop.locator('.qr svg')
    for (const width of [375, 430]) {
      const before = await qr.innerHTML()
      const p = await laptop.context().newPage()
      const blocked = width === 430
      if (blocked) {
        await p.setViewportSize({ width, height: 870 })
        await p.addInitScript(() => {
          for (const name of ['sessionStorage', 'localStorage']) {
            Object.defineProperty(window, name, {
              get() {
                throw new DOMException('Storage blocked', 'SecurityError')
              },
            })
          }
        })
      }
      // Route the emulated phone origin to a separate, key-protected loopback listener.
      const writes: number[] = []
      await p.route(origin + '/**', async (route) => {
        const request = route.request()
        const target = request.url().replace(origin, url)
        let response = await route.fetch({ url: target })
        // WebKit's route.fulfill rejects 304. Only this emulated origin needs a full reply.
        if (response.status() === 304)
          response = await route.fetch({
            url: target,
            headers: { ...request.headers(), 'if-none-match': '' },
          })
        if (request.method() === 'POST') writes.push(response.status())
        await route.fulfill({ response })
      })
      await p.goto(origin + '/#expired')
      await p.getByRole('heading', { name: /QR-код/ }).waitFor()
      await p.getByRole('alert').filter({ hasText: 'Открыть на телефоне' }).waitFor()
      assert.equal(await p.getByRole('button', { name: 'Повторить' }).count(), 0)
      assert.equal(new URL(p.url()).hash, '')
      await snap(p, 'expired-link-' + width)
      await p.goto(links[0])
      await tap(p, 'Демо')
      assert.equal(new URL(p.url()).hash, '')
      await tap(p, 'Открыть личный план')
      await habit(p, true).waitFor()
      await tap(p, 'Добавить')
      const name = 'Прогулка после работы ' + width
      await p.getByLabel('Название').fill(name)

      // Rotate the server key with both the QR dialog and a phone form still open.
      phone.key = 'test-rotated-' + width
      links[0] = origin + '/#' + phone.key
      if (blocked) {
        const read = p.waitForResponse((r) => r.url().endsWith('/api/state?space=personal'))
        await p.evaluate(() => window.dispatchEvent(new Event('focus')))
        const denied = await read
        assert.ok(await denied.request().headerValue('if-none-match'))
        assert.equal(denied.status(), 401)
        assert.equal(denied.headers().etag, undefined)
      }
      await tap(p, 'Создать привычку')
      const alert = p.getByRole('alert').filter({ hasText: 'QR-код' })
      await alert.waitFor()
      await snap(p, 'expired-form-' + width)
      await laptop.evaluate(() => window.dispatchEvent(new Event('focus')))
      await laptop.waitForFunction((old) => document.querySelector('.qr svg')?.innerHTML !== old, before)
      assert.notEqual(await qr.innerHTML(), before)
      await p.goto(links[0])
      await alert.waitFor({ state: 'hidden' })
      assert.equal(new URL(p.url()).hash, '')
      assert.equal(await p.getByLabel('Название').inputValue(), name)
      assert.deepEqual(writes, [401])
      const count = async () =>
        (await execute(db, day, 'personal')).items.filter((i) => i.title === name).length
      assert.equal(await count(), 0)
      await tap(p, 'Создать привычку')
      const created = p.getByRole('checkbox', { name })
      await created.waitFor()
      assert.deepEqual(writes, [401, 200])
      assert.equal(await count(), 1)
      if (!blocked) {
        assert.equal(await p.evaluate(() => localStorage.getItem('key')), null)
        await p.reload()
        await created.waitFor()
      } else {
        await p.reload()
        await p.getByRole('heading', { name: /QR-код/ }).waitFor()
        await p.goto('about:blank')
        await p.goto(links[0])
        await tap(p, 'Демо')
        assert.equal(new URL(p.url()).hash, '')
        await tap(p, 'Открыть личный план')
        await created.waitFor()
      }
      await p.close()
    }
  } finally {
    server.close()
  }
}

async function simultaneousMarks(context: BrowserContext, tabs: Page[], done: boolean) {
  // Hold the first request until both tabs have submitted the same intended state.
  let release!: () => void
  const ready = new Promise<void>((resolve) => (release = resolve))
  const endpoint = /\/api\/state\?space=personal$/
  const requests: boolean[] = []
  await context.route(endpoint, async (route) => {
    const request = route.request()
    if (request.method() === 'POST' && request.postDataJSON().type === 'mark') {
      requests.push(request.postDataJSON().done)
      if (requests.length === 2) release()
      await ready
    }
    await route.continue()
  })
  try {
    await Promise.all(tabs.map((p) => habit(p, !done).tap()))
    const feedback = await Promise.all(
      tabs.map(async (p) => {
        await habit(p, done).waitFor()
        return p.getByRole('status').innerText()
      }),
    )
    assert.deepEqual(requests, [done, done])
    assert.deepEqual(
      feedback.sort(),
      (done ? ['Выполнено! +3 ⚡', 'Уже выполнено'] : ['Отметка снята', 'Отметка уже снята']).sort(),
    )
  } finally {
    release()
    await context.unroute(endpoint)
  }
}

export async function checkProfiles(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'discipline-profiles-'))
  const mobile = {
    viewport: { width: 375, height: 750 },
    hasTouch: true,
    isMobile: true,
    locale: 'ru-RU',
  }
  const errors: string[] = []
  let port = 0
  let storageState: Awaited<ReturnType<BrowserContext['storageState']>> | undefined
  try {
    for (const restart of [false, true]) {
      const db = await connect(dir)
      const links: string[] = []
      const server = createApp(db, { links }, () => day, 'test-results/web')
      const context = await browser.newContext({ ...mobile, storageState })
      context.setDefaultTimeout(5000)
      context.on('weberror', (e) => errors.push(e.error().message))
      try {
        await initialize(db, day)
        server.listen(port, '127.0.0.1')
        await once(server, 'listening')
        port = (server.address() as AddressInfo).port
        const url = 'http://127.0.0.1:' + port
        const first = await context.newPage()
        await first.goto(url)
        if (restart) {
          await habit(first, true).waitFor()
          await tap(first, 'Мой профиль')
          await first.getByText('3 очка', { exact: true }).waitFor()
          assert.equal(await first.getByLabel('Имя', { exact: true }).inputValue(), 'Лена')
          await tap(first, 'Вернуться в демо')
          await first.getByRole('checkbox', { name: 'Читать 20 минут', checked: true }).waitFor()
          assert.equal(await habit(first).count(), 0)
          await tap(first, 'Демо')
          await tap(first, 'Открыть личный план')
          await habit(first, true).waitFor()
          assert.equal((await execute(db, day, 'personal')).items[0].log.length, 1)
          await phoneSessions(first, db, links, snap)
          continue
        }
        await first.getByRole('checkbox', { name: 'Читать 20 минут', checked: false }).tap()
        await first.getByRole('checkbox', { name: 'Читать 20 минут', checked: true }).waitFor()
        await tap(first, 'Мой профиль')
        await snap(first, 'demo-profile-375')
        await tap(first, 'Открыть личный план')
        await first.getByText('Пока нет дел').waitFor()
        await snap(first, 'personal-empty-375')
        await tap(first, 'Мой профиль')
        await first.getByLabel('Имя', { exact: true }).fill('Лена')
        await tap(first, 'Сохранить')
        await first.getByRole('dialog').waitFor({ state: 'hidden' })
        await tap(first, 'Добавить')
        await first.getByLabel('Название').fill(title)
        await tap(first, 'Создать привычку')
        await habit(first, false).waitFor()
        const second = await context.newPage()
        await second.setViewportSize({ width: 430, height: 870 })
        await second.goto(url)
        await habit(second, false).waitFor()
        await simultaneousMarks(context, [first, second], true)
        await simultaneousMarks(context, [first, second], false)
        await habit(first, false).tap()
        await habit(second, true).waitFor()
        assert.equal(await second.getByRole('status').count(), 0)
        await snap(second, 'personal-430')
        await tap(second, 'Мой профиль')
        await tap(second, 'Вернуться в демо')
        await second.getByRole('checkbox', { name: 'Читать 20 минут', checked: true }).waitFor()
        await first.reload()
        await habit(first, true).waitFor()
        await tap(second, 'Демо')
        await tap(second, 'Открыть личный план')
        await habit(second, true).waitFor()
        storageState = await context.storageState()
      } finally {
        await context.close()
        if (server.listening) {
          server.close()
          await once(server, 'close')
        }
        await db.close()
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: independent tabs, concurrent marks and undo, database reopen, QR renewal with and without browser storage',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
