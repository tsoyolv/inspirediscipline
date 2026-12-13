import type { Browser, BrowserContext, Page } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'

const day = '2026-12-13'
const title = 'Моя прогулка'
const tap = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).tap()
const habit = (p: Page, checked?: boolean) => p.getByRole('checkbox', { name: title, checked })

async function phoneSession(context: BrowserContext, url: string, blocked: boolean) {
  const p = await context.newPage()
  if (blocked) {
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
  // Emulate the phone origin while serving every request from the loopback test server.
  const origin = 'http://discipline.localhost'
  const auth: (string | undefined)[] = []
  await p.route(origin + '/**', async (route) => {
    const request = route.request()
    if (request.url().startsWith(origin + '/api/state')) auth.push(request.headers().authorization)
    const response = await route.fetch({ url: request.url().replace(origin, url) })
    await route.fulfill({ response })
  })
  await p.goto(origin + '/#session-test')
  await tap(p, 'Демо')
  assert.equal(new URL(p.url()).hash, '')
  await tap(p, 'Открыть личный план')
  await habit(p, true).waitFor()
  if (!blocked) {
    assert.equal(await p.evaluate(() => localStorage.getItem('key')), null)
    await p.reload()
    await habit(p, true).waitFor()
  }
  assert.ok(auth.length >= (blocked ? 2 : 3))
  assert.ok(auth.every((value) => value === 'Bearer session-test'))
  await p.close()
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
      const server = createApp(db, {}, () => day, 'test-results/web')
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
          await phoneSession(context, url, false)
          await phoneSession(context, url, true)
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
      'OK: independent tabs, concurrent marks and undo, database reopen, new browser session, mobile key with and without storage',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
