import type { Browser, BrowserContext, Page } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { connect, initialize, type Database } from '../server/db.js'
import { directory, issue } from '../server/access.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'

const day = '2026-12-13'
const title = 'Моя прогулка'
const tap = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).tap()
const habit = (p: Page, checked?: boolean) => p.getByRole('checkbox', { name: title, checked })

async function namesakes(
  laptop: Page,
  phone: Page,
  db: Database,
  links: string[],
  snap: (p: Page, name: string) => Promise<void>,
) {
  const name = 'Александра Константинопольская'
  const plans = ['Забрать заказ', 'Купить билет']
  const numbers = ['a197b331', 'a197b332']
  for (const [i, number] of numbers.entries()) {
    const ticket = await issue(db, links, { name, creationId: '73e65ef0-3fc2-4294-82ae-0000' + number })
    await execute(db, day, ticket.profile.id, {
      type: 'create',
      plan: {
        title: plans[i],
        kind: 'task',
        icon: 'work',
        area: 'work',
        points: 3,
        time: '',
        date: day,
        days: [],
      },
    })
  }
  await laptop.evaluate(() => window.dispatchEvent(new Event('focus')))
  const select = laptop.getByRole('combobox', { name: 'Для кого', exact: true })
  const picker = laptop.locator('.recipient-picker')
  const qr = laptop.locator('.qr svg')
  const checkChoice = async (number: string, issued: boolean) => {
    assert.equal(await picker.locator('bdi').innerText(), name)
    assert.equal(await picker.locator('.account-id').innerText(), 'Профиль · ' + number)
    const result = await picker.evaluate((el) => {
      const dialog = el.closest('dialog')!
      const view = dialog.getBoundingClientRect()
      const choice = el.getBoundingClientRect()
      const code = dialog.querySelector('.qr svg')?.getBoundingClientRect()
      const hit = document.elementFromPoint(
        choice.left + choice.width / 2,
        choice.top + choice.height / 2,
      )
      return {
        start: view.top,
        end: view.bottom - 34,
        top: choice.top,
        bottom: choice.bottom,
        code: code?.bottom,
        hit: hit === el.querySelector('select'),
        fits: el.scrollWidth <= el.clientWidth && dialog.scrollWidth <= dialog.clientWidth,
      }
    })
    assert.ok(
      result.fits && result.hit && result.top >= result.start && result.bottom <= result.end,
      JSON.stringify(result),
    )
    if (issued) assert.ok(result.code && result.code <= result.end, JSON.stringify(result))
  }
  for (const [width, height] of [
    [375, 667],
    [430, 870],
  ]) {
    await laptop.setViewportSize({ width, height })
    await phone.setViewportSize({ width, height })
    for (const [i, number] of numbers.entries()) {
      const scale = width === 375 ? [100, 200][i] : [200, 100][i]
      await laptop.evaluate((scale) => {
        const style = document.documentElement.style
        style.fontSize = scale + '%'
        style.setProperty('--safe-top', '44px')
        style.setProperty('--safe-bottom', '34px')
      }, scale)
      await select.focus()
      await select.selectOption({ label: number + ' · ' + name })
      await qr.waitFor({ state: 'hidden' })
      await checkChoice(number, false)
      await snap(laptop, 'invite-namesakes-' + width + '-' + scale)
      const issued = laptop.waitForResponse((r) => r.url().endsWith('/api/invites'))
      await tap(laptop, 'Получить QR-код')
      const ticket = await (await issued).json()
      await qr.waitFor()
      await checkChoice(number, true)
      await phone.goto(ticket.links[0])
      await phone.getByRole('checkbox', { name: plans[i] }).waitFor()
      assert.equal(await phone.getByRole('checkbox', { name: plans[1 - i] }).count(), 0)
      await tap(phone, 'Мой профиль')
      assert.equal(await phone.locator('.account-id').innerText(), 'Профиль · ' + number)
      await tap(phone, 'Выйти')
      await phone.getByText('Вы вышли из профиля.', { exact: false }).waitFor()
    }
  }
  await laptop.evaluate(() => document.documentElement.removeAttribute('style'))
  await laptop.setViewportSize({ width: 375, height: 750 })
}

async function checkRetries(
  p: Page,
  action: 'login' | 'logout',
  snap: (p: Page, name: string) => Promise<void>,
) {
  const viewport = p.viewportSize()!
  const width = viewport.width
  const failed = p.getByRole('alert').filter({ hasText: 'Нет связи' })
  const button = p.getByRole('button', { name: 'Повторить', exact: true })
  const checkButton = async () => {
    await failed.waitFor()
    const state = await button.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return {
        focused: document.activeElement === el,
        visible: box.top >= 59 && box.bottom <= innerHeight - 34,
        reachable: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el,
        errorVisible: document.querySelector('[role=alert]')!.getBoundingClientRect().top >= 59,
      }
    })
    assert.deepEqual(state, { focused: true, visible: true, reachable: true, errorVisible: true })
  }
  await failed.waitFor()
  await p.setViewportSize({ width, height: width === 375 ? 667 : 932 })
  await p.evaluate(() => document.fonts.ready)
  await p
    .getByRole('heading', { name: action === 'login' ? 'Вход по QR-коду' : 'Выход из профиля' })
    .waitFor()
  for (const scale of [100, 200]) {
    await p.evaluate((scale) => {
      const style = document.documentElement.style
      style.setProperty('--safe-top', '59px')
      style.setProperty('--safe-bottom', '34px')
      style.fontSize = scale + '%'
    }, scale)
    await checkButton()
    // Press Enter without manually moving focus back to the new button.
    await Promise.all([
      p.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/' + action)),
      p.keyboard.press('Enter'),
    ])
    await checkButton()
    await snap(p, 'retry-' + action + '-' + width + '-' + scale)
  }
  await p.evaluate(() => document.documentElement.removeAttribute('style'))
  await p.setViewportSize(viewport)
}

async function phoneSessions(
  laptop: Page,
  db: Database,
  links: string[],
  snap: (p: Page, name: string) => Promise<void>,
) {
  const origin = 'http://discipline.localhost'
  const phone = { address: '127.0.0.1' }
  const server = createApp(db, { phone }, () => day, 'test-results/web')
  server.listen(0, phone.address)
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    links.push(origin + '/')
    await tap(laptop, 'Открыть на телефоне')
    const qr = laptop.locator('.qr svg')
    const invite = async (choice = 'personal', name = '') => {
      await laptop.getByLabel('Для кого').selectOption(choice)
      if (name) await laptop.getByLabel('Имя пользователя').fill(name)
      const issued = laptop.waitForResponse((r) => r.url().endsWith('/api/invites'))
      await laptop
        .getByRole('button', { name: name ? 'Создать приглашение' : /^(Обновить|Получить) QR-код$/ })
        .tap()
      const ticket = await (await issued).json()
      await qr.waitFor()
      return ticket.links[0] as string
    }
    for (const width of [375, 430]) {
      const firstLink = await invite()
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
      const spaces: string[] = []
      let interrupted: 'before' | 'after' | undefined
      await p.route(origin + '/**', async (route) => {
        const request = route.request()
        const target = request.url().replace(origin, url)
        const path = new URL(target)
        if (path.pathname === '/api/state') spaces.push(path.searchParams.get('space') ?? '')
        const login = target.endsWith('/api/login')
        if (login && interrupted === 'before') return route.abort('failed')
        let response = await route.fetch({ url: target })
        if (login && interrupted === 'after') {
          assert.equal(response.status(), 200)
          return route.abort('failed')
        }
        // WebKit's route.fulfill rejects 304. Only this emulated origin needs a full reply.
        if (response.status() === 304)
          response = await route.fetch({
            url: target,
            headers: { ...request.headers(), 'if-none-match': '' },
          })
        if (request.method() === 'POST' && target.includes('/api/state')) writes.push(response.status())
        await route.fulfill({ response })
      })
      await p.goto(origin + '/#expired')
      await p.getByRole('heading', { name: /QR-код/ }).waitFor()
      await p.getByRole('alert').filter({ hasText: 'уже использован' }).waitFor()
      assert.equal(await p.getByRole('button', { name: 'Повторить' }).count(), 0)
      assert.equal(new URL(p.url()).hash, '')
      await snap(p, 'expired-link-' + width)
      const failed = p.getByRole('alert').filter({ hasText: 'Нет связи' })
      interrupted = 'before'
      await p.goto(firstLink)
      await failed.waitFor()
      assert.equal(new URL(p.url()).hash, '')
      await checkRetries(p, 'login', snap)
      assert.equal((await directory(db)).active.length, 1)
      interrupted = 'after'
      const lost = p.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/login'))
      await tap(p, 'Повторить')
      await lost
      await failed.waitFor()
      assert.equal((await directory(db)).active.length, 0)
      await p.getByText(/в этой вкладке в течение двух минут/).waitFor()
      await snap(p, 'interrupted-login-' + width)
      interrupted = undefined
      // The first browser still holds the original attempt, even if storage is blocked.
      if (blocked) await p.goto(firstLink)
      else await p.keyboard.press('Enter')
      await habit(p, true).waitFor()
      assert.equal(new URL(p.url()).hash, '')
      await p.getByRole('button', { name: 'Лента сообщества' }).waitFor()
      assert.equal(await p.getByRole('button', { name: 'Демо', exact: true }).count(), 0)
      assert.equal(spaces[0], 'personal')
      assert.ok(!spaces.includes('demo'))
      await snap(p, 'owner-personal-' + width)
      assert.ok(await p.locator('.calendar').evaluate((el) => el.clientHeight <= 38))
      await tap(p, 'Добавить')
      const name = 'Прогулка после работы ' + width
      await p.getByLabel('Название').fill(name)

      // Expire the session with a phone form still open. On the second device a background read detects it first.
      await db.transaction((q) => q('UPDATE yd_sessions SET expires=0'))
      if (blocked) {
        const read = p.waitForResponse((r) => r.url().endsWith('/api/state?space=personal'))
        await p.evaluate(() => window.dispatchEvent(new Event('focus')))
        const denied = await read
        assert.ok(await denied.request().headerValue('if-none-match'))
        assert.equal(denied.status(), 401)
        assert.equal(denied.headers().etag, undefined)
      } else await tap(p, 'Создать привычку')
      const alert = p.getByRole('heading', { name: 'Вход по QR-коду' })
      await alert.waitFor()
      await snap(p, 'expired-form-' + width)
      await laptop.evaluate(() => window.dispatchEvent(new Event('focus')))
      await qr.waitFor({ state: 'hidden' })
      await p.getByLabel('Название').waitFor({ state: 'hidden' })
      const renewed = await invite()
      assert.notEqual(await qr.innerHTML(), before)
      await p.goto(renewed)
      await alert.waitFor({ state: 'hidden' })
      assert.equal(new URL(p.url()).hash, '')
      assert.equal(await p.getByLabel('Название').inputValue(), name)
      assert.deepEqual(writes, blocked ? [] : [401])
      const count = async () =>
        (await execute(db, day, 'personal')).items.filter((i) => i.title === name).length
      assert.equal(await count(), 0)
      await tap(p, 'Создать привычку')
      const created = p.getByRole('checkbox', { name })
      await created.waitFor()
      assert.deepEqual(writes, blocked ? [200] : [401, 200])
      assert.equal(await count(), 1)
      const offlineLogout = async () => {
        await tap(p, 'Мой профиль')
        await p.route(origin + '/api/logout', (route) => route.abort(), { times: 3 })
        await tap(p, 'Выйти')
        await checkRetries(p, 'logout', snap)
        if (!blocked)
          assert.equal(
            await p.evaluate(() => JSON.parse(sessionStorage.getItem('session') || 'null')),
            null,
          )
        assert.equal(await created.count(), 0)
        await p.keyboard.press('Enter')
        await p.getByText('Вы вышли из профиля.', { exact: false }).waitFor()
      }
      // Scanning a fresh code in the same tab changes only the URL fragment.
      // The owner should see the last selected plan, even when storage is blocked.
      const reloginOwner = async () => {
        await tap(p, 'Мой профиль')
        await tap(p, 'Выйти')
        await p.getByText(/Вы вышли из профиля/).waitFor()
        await p.goto(await invite())
        await p.getByRole('heading', { name: 'Сегодня', exact: true }).waitFor()
      }
      await reloginOwner()
      assert.equal(await created.count(), 1, 'После повторного входа должен открыться личный план')
      if (!blocked) {
        assert.equal(await p.evaluate(() => localStorage.getItem('key')), null)
        await p.reload()
        await created.waitFor()
        await tap(p, 'Мой профиль')
        await tap(p, 'Вернуться в демо')
        const demo = p.getByRole('checkbox', { name: 'Читать 20 минут', checked: true })
        await demo.waitFor()
        await reloginOwner()
        assert.equal(await demo.count(), 1, 'После повторного входа должен открыться выбранный демоплан')
        assert.equal(await created.count(), 0)
        await snap(p, 'owner-demo-' + width)
        // A failed switch must leave both the selected plan and its saved choice intact.
        await p.route(origin + '/api/state?space=personal', (route) => route.abort(), { times: 1 })
        await tap(p, 'Личный план и лента')
        await p.getByRole('alert').filter({ hasText: 'Пока открыто демо' }).waitFor()
        assert.equal(await p.evaluate(() => sessionStorage.getItem('space')), 'demo')
        assert.equal(await created.count(), 0)
        await demo.waitFor()
        await p.setViewportSize({ width: 320, height: 667 })
        await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
        const switcher = p.getByRole('button', { name: 'Личный план и лента' })
        assert.ok(
          await switcher.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth &&
              el.getBoundingClientRect().right <= innerWidth &&
              el.getBoundingClientRect().bottom <=
                document.querySelector('nav')!.getBoundingClientRect().top,
          ),
        )
        await tap(p, 'Личный план и лента')
        await created.waitFor()
        await p.evaluate(() => (document.documentElement.style.fontSize = ''))
        await p.setViewportSize({ width, height: 750 })
        assert.equal(await p.evaluate(() => sessionStorage.getItem('space')), 'personal')
        assert.equal(await p.getByRole('alert').count(), 0)
        await offlineLogout()
        await p.goto(renewed)
        await p.getByRole('alert').waitFor()
        assert.equal(await created.count(), 0)
        // Lose the invite response after the profile was committed. Retrying must only rotate the QR.
        await laptop.getByLabel('Для кого').selectOption('new')
        await laptop.getByLabel('Имя пользователя').fill('Саша')
        await laptop.route(
          '**/api/invites',
          async (route) => {
            const response = await route.fetch()
            assert.equal(response.status(), 200)
            await route.abort('failed')
          },
          { times: 1 },
        )
        await tap(laptop, 'Создать приглашение')
        await laptop.getByRole('alert').filter({ hasText: 'Нет связи' }).waitFor()
        const original = await directory(db)
        assert.equal(original.profiles.length, 1)
        assert.equal(await laptop.getByLabel('Имя пользователя').inputValue(), 'Саша')
        const link = await invite('new', 'Саша')
        const renewedDirectory = await directory(db)
        assert.deepEqual(renewedDirectory.profiles, original.profiles)
        assert.equal(renewedDirectory.active.length, 1)
        assert.notDeepEqual(renewedDirectory.active, original.active)
        await p.goto(link)
        await p.getByText('Пока нет дел').waitFor()
        const account = await laptop.getByLabel('Для кого').inputValue()
        await tap(p, 'Мой профиль')
        await p
          .locator('.account-id')
          .filter({ hasText: account.slice(-8) })
          .waitFor()
        await snap(p, 'invited-profile-375')
        assert.equal(await p.getByRole('button', { name: 'Вернуться в демо' }).count(), 0)
        assert.equal(await p.getByLabel('Имя', { exact: true }).inputValue(), 'Саша')
        await p.getByLabel('Имя', { exact: true }).fill('Александра')
        await tap(p, 'Сохранить')
        await tap(p, 'Добавить')
        await p.getByLabel('Название').fill('Личное дело Саши')
        await tap(p, 'Создать привычку')
        const personal = p.getByRole('checkbox', { name: 'Личное дело Саши' })
        await personal.tap()
        await p.getByRole('checkbox', { name: 'Личное дело Саши', checked: true }).waitFor()
        await tap(p, 'Добавить')
        await p.getByLabel('Название').fill('Незавершённое дело')
        const other = await invite('new', 'Иван')
        interrupted = 'after'
        await p.goto(other)
        await failed.waitFor()
        assert.equal(await personal.isVisible(), false)
        assert.equal(await p.getByRole('dialog').count(), 0)
        assert.equal(
          await p.evaluate(() => JSON.parse(sessionStorage.getItem('session') || 'null')),
          null,
        )
        interrupted = undefined
        await tap(p, 'Повторить')
        await p.getByText('Пока нет дел').waitFor()
        assert.equal(await p.getByRole('dialog').count(), 0)
        assert.equal(await personal.count(), 0)
        await tap(p, 'Мой профиль')
        await tap(p, 'Выйти')
        await p.getByText('Вы вышли из профиля.', { exact: false }).waitFor()
        await snap(p, 'logged-out-375')
        await p.reload()
        await p.getByRole('heading', { name: 'Вход по QR-коду' }).waitFor()
        await p.goto(await invite(account))
        await p.getByRole('checkbox', { name: 'Личное дело Саши', checked: true }).waitFor()
        await tap(p, 'Мой профиль')
        assert.equal(await p.getByLabel('Имя', { exact: true }).inputValue(), 'Александра')
        // Opening an already consumed link must not restore the former plan on reload.
        await p.goto(other)
        await p.getByRole('alert').filter({ hasText: 'уже использован' }).waitFor()
        await p.reload()
        await p.getByRole('heading', { name: /QR-код/ }).waitFor()
        assert.equal(await personal.count(), 0)
        await namesakes(laptop, p, db, links, snap)
      } else {
        await p.reload()
        await p.getByRole('heading', { name: /QR-код/ }).waitFor()
        await p.goto('about:blank')
        await p.goto(await invite())
        await created.waitFor()
        assert.equal(new URL(p.url()).hash, '')
        await offlineLogout()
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
      'OK: independent tabs, concurrent marks and undo, database reopen, one-time QR, isolated users, logout, QR renewal with and without browser storage',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
