import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { issue } from '../server/access.js'
import { connect, initialize, type Database } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { plan as habit } from './discipline-fixture.js'

const origin = 'http://discipline.localhost'
const day = '2026-12-14'
const tap = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).tap()
const plan = (p: Page) => p.getByRole('checkbox', { name: 'Личная привычка владельца' })
const login = (p: Page) => p.getByRole('heading', { name: 'Вход по QR-коду' })

async function duplicate(page: Page) {
  // A new top-level window with an opener inherits the tab's sessionStorage once.
  const opened = page.waitForEvent('popup')
  await page.evaluate(() => {
    window.open(location.origin, '_blank')
  })
  const copy = await opened
  await plan(copy).waitFor()
  return copy
}

async function cleared(p: Page) {
  await login(p).waitFor({ timeout: 2000 })
  assert.equal(await p.locator('dialog, .shell').count(), 0)
  assert.ok(await p.evaluate(() => !JSON.parse(sessionStorage.getItem('session') || 'null')))
  await p.reload()
  await login(p).waitFor()
  assert.equal(await plan(p).count(), 0)
}

async function checkNavigation(p: Page, db: Database) {
  let logins = 0
  p.on('request', (r) => {
    if (r.url() === origin + '/api/login') logins++
  })
  await tap(p, 'Добавить')
  await p.getByLabel('Название').fill('Личный черновик')
  // Open the app as another document in the same tab, leaving the editor in history.
  await p.goto(origin + '/index.html')
  await plan(p).waitFor()
  await tap(p, 'Мой профиль')
  await tap(p, 'Выйти')
  await p.getByText(/Вы вышли из профиля/).waitFor()
  for (const move of ['goBack', 'goForward'] as const) {
    await p[move]()
    await login(p).waitFor()
    assert.ok(p.url() === origin + (move === 'goBack' ? '/' : '/index.html'))
    assert.equal(await p.locator('.shell, dialog').count(), 0)
  }
  assert.equal(logins, 0)

  const ticket = await issue(db, [origin + '/'], { name: 'Катя' })
  await p.goto(ticket.links[0]).catch(() => {
    throw new Error('Не удалось открыть приглашение второго пользователя')
  })
  await p.getByText('Пока нет дел').waitFor()
  await tap(p, 'Добавить')
  const title = p.getByLabel('Название')
  await title.fill('План Кати')
  await tap(p, 'Создать привычку')
  const own = p.getByRole('checkbox', { name: 'План Кати' })
  await own.waitFor()
  const steps = ['goBack', 'goBack', 'goForward', 'goForward'] as const
  for (const [i, move] of steps.entries()) {
    await p[move]()
    await own.waitFor()
    assert.ok(p.url() === origin + (i % 2 ? '/' : '/index.html'))
    assert.equal(await plan(p).count(), 0)
    assert.equal(await p.locator('dialog').count(), 0)
    await tap(p, 'Добавить')
    assert.equal(await title.inputValue(), '')
    await tap(p, 'Закрыть')
  }
  assert.equal(logins, 1)
  await tap(p, 'Мой профиль')
  assert.equal(await p.locator('.account-id').innerText(), 'Профиль · ' + ticket.profile.id.slice(-8))
  await tap(p, 'Выйти')
  await p.getByText(/Вы вышли из профиля/).waitFor()
}

export async function checkSignOut(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => day, 'test-results/web')
  const errors: string[] = []
  try {
    await initialize(db, day)
    await execute(db, day, 'personal', {
      type: 'create',
      plan: { ...habit, title: 'Личная привычка владельца', date: day },
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const code = async () => (await issue(db, [origin + '/'], { owner: 'personal' })).links[0]
    for (const mode of ['both', 'storage', 'channel']) {
      const width = mode === 'storage' ? 430 : 375
      const context = await browser.newContext({
        viewport: { width, height: 750 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
      })
      context.setDefaultTimeout(5000)
      context.on('weberror', (e) => errors.push(e.error().message))
      try {
        await context.addInitScript((mode) => {
          if (mode === 'storage')
            Object.defineProperty(window, 'BroadcastChannel', {
              get() {
                throw new DOMException('Channel blocked', 'SecurityError')
              },
            })
          if (mode === 'channel')
            Object.defineProperty(window, 'localStorage', {
              get() {
                throw new DOMException('Storage blocked', 'SecurityError')
              },
            })
        }, mode)
        await context.route(origin + '/**', async (route) => {
          const response = await route.fetch({
            url: route.request().url().replace(origin, url),
            headers: { ...route.request().headers(), 'if-none-match': '' },
          })
          await route.fulfill({ response })
        })
        const first = await context.newPage()
        await first.goto(await code())
        await plan(first).waitFor()
        const separate = await context.newPage()
        await separate.goto(await code())
        await plan(separate).waitFor()
        const copy = await duplicate(first)
        const group = await first.evaluate(() => {
          const saved = JSON.parse(sessionStorage.getItem('session')!)
          return saved.tabGroup !== saved.token && saved.tabGroup !== saved.owner ? saved.tabGroup : ''
        })
        assert.ok(/^[a-f0-9]{32}$/.test(group))
        if (mode !== 'storage')
          await first.evaluate((group) => {
            const audit = new BroadcastChannel('discipline-signed-out')
            audit.onmessage = ({ data }) => {
              document.body.dataset.markerOnly = String(data === group)
              audit.close()
            }
          }, group)
        await tap(first, 'Добавить')
        await first.getByLabel('Название').fill('Личное дело')
        await tap(copy, 'Мой профиль')
        // Simulate a network outage. No server response, polling or foreground event
        // can tell the original tab to stop displaying its open editor.
        await copy.route(origin + '/api/logout', (route) => route.abort(), { times: 1 })
        await tap(copy, 'Выйти')
        await copy.getByRole('alert').filter({ hasText: 'Нет связи' }).waitFor()
        await first.getByText(/Сеанс завершён в другой вкладке/).waitFor({ timeout: 2000 })
        if (mode !== 'storage') await first.locator('body[data-marker-only="true"]').waitFor()
        if (mode !== 'channel') {
          assert.ok(
            await copy.evaluate(
              (group) => localStorage.getItem('discipline-signed-out') === group,
              group,
            ),
          )
          await snap(first, 'signout-copy-' + width)
        }
        await cleared(first)
        assert.ok(await plan(separate).isVisible())
        await tap(copy, 'Повторить')
        await copy.getByText(/Вы вышли из профиля/).waitFor()
        await separate.reload()
        await plan(separate).waitFor()

        // Replacing a login via QR invalidates copies, including those created before reload.
        const old = await duplicate(separate)
        await separate.reload()
        await plan(separate).waitFor()
        await separate.goto(await code())
        await cleared(old)
        await plan(separate).waitFor()
        await separate.reload()
        await plan(separate).waitFor()
        await checkNavigation(separate, db)
        const remaining = await db.transaction((q) => q('SELECT owner FROM yd_sessions'))
        assert.equal(remaining.length, 0)
      } finally {
        await context.close()
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: copied session, offline logout, QR replacement, back and forward after logout and account switch',
    )
  } finally {
    await server.stop()
    await db.close()
  }
}
