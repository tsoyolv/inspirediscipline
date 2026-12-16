import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import type { Invitation } from '../shared/model.js'
import { directory, issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day } from './discipline-fixture.js'

export async function checkInviteOutcome(
  browser: Browser,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const db = await connect('memory://')
  await initialize(db, day())
  const origin = 'http://discipline.localhost'
  const links = [origin + '/']
  const local = createApp(db, { links }, () => day(), 'test-results/web')
  const phone = createApp(db, { phone: { address: '127.0.0.1' } }, () => day(), 'test-results/web')
  const listen = async (s: ReturnType<typeof createApp>) => {
    s.listen(0, '127.0.0.1')
    await once(s, 'listening')
    return 'http://127.0.0.1:' + (s.address() as AddressInfo).port
  }
  const macUrl = await listen(local)
  const phoneUrl = await listen(phone)
  const pages: Page[] = []
  const errors: string[] = []
  try {
    const page = async (width: number, height: number) => {
      const p = await browser.newPage({
        viewport: { width, height },
        locale: 'ru-RU',
        isMobile: width < 900,
        hasTouch: true,
      })
      pages.push(p)
      p.setDefaultTimeout(5600)
      p.on('pageerror', (err) => errors.push(err.message))
      return p
    }
    const mac = await page(1100, 760)
    const guest = await page(375, 667)
    await mac.clock.install()
    let requests = 0
    let offline = false
    let lost = true
    const observed: string[] = []
    mac.on('request', (req) => {
      const url = new URL(req.url())
      if (url.pathname === '/api/invites' && req.method() === 'POST') requests++
    })
    await mac.route('**/api/phone**', async (route) => {
      const url = new URL(route.request().url())
      const id = url.searchParams.get('invite')
      if (id) observed.push(id)
      if (offline) return route.abort('failed')
      const response = await route.fetch()
      const body = await response.text()
      if (/token|digest|session|#invite=/.test(body)) errors.push('Unexpected login data in directory')
      await route.fulfill({ response })
    })
    await guest.route('**/*', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      const response = await route.fetch({
        url: phoneUrl + url.pathname + url.search,
        headers: { ...req.headers(), 'if-none-match': '' },
      })
      if (lost && url.pathname === '/api/login') {
        lost = false
        return route.abort('failed')
      }
      await route.fulfill({ response })
    })
    const button = (name: string) => mac.getByRole('button', { name, exact: true })
    const dialog = mac.getByRole('dialog')
    const picker = mac.getByLabel('Для кого')
    const qr = dialog.locator('.qr svg')
    const read = () => mac.evaluate(() => window.dispatchEvent(new Event('focus')))
    const open = () => button('Открыть на телефоне').click()
    const generate = async (creating = false) => {
      const received = mac.waitForResponse((r) => r.url().endsWith('/api/invites'))
      await button(creating ? 'Создать приглашение' : 'Получить QR-код').click()
      const ticket: Invitation = await (await received).json()
      await qr.waitFor()
      return ticket
    }
    const check = async (text: string, ticket: Invitation) => {
      await read()
      await dialog.getByRole('status').getByText(text, { exact: true }).waitFor()
      assert.equal(await qr.count(), 0)
      assert.equal(await picker.inputValue(), ticket.profile.id)
      assert.ok(observed.includes(ticket.id))
    }
    await mac.goto(macUrl)
    await open()
    await picker.selectOption('new')
    await mac.getByLabel('Имя пользователя').fill('Лена')
    const first = await generate(true)
    assert.equal((await fetch(phoneUrl + '/api/phone?invite=' + first.id)).status, 404)
    await guest.goto(first.links[0]).catch(() => {
      throw Error('Не удалось открыть тестовое приглашение')
    })
    await guest.getByRole('alert').filter({ hasText: 'Нет связи' }).waitFor()
    await check('Код использован', first)
    await snap(mac, 'invite-used')
    assert.ok(!(await dialog.innerText()).includes('Вы стали друзьями'))
    await guest.getByRole('button', { name: 'Повторить' }).tap()
    await guest.getByText('Владелец Mac · Вы уже друзья').waitFor()
    await button('Готово').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(requests, 1)
    await open()
    await picker.selectOption(first.profile.id)
    const old = await generate()
    const replacement = await issue(db, links, { owner: first.profile.id })
    await check('Код заменён', old)
    assert.deepEqual((await directory(db)).active, [replacement.id])
    await snap(mac, 'invite-replaced')
    await picker.selectOption('personal')
    assert.equal(await dialog.getByText('Код заменён').count(), 0)
    const expiring = await generate()
    await db.transaction((q) => q('UPDATE yd_invites SET expires=0 WHERE id=$1', [expiring.id]))
    await check('Срок действия кода истёк', expiring)
    assert.equal(await button('Готово').count(), 0)
    await snap(mac, 'invite-expired')
    // A real redemption immediately before the deadline must win over the
    // local clock, even when the laptop cannot poll until later.
    await mac.setViewportSize({ width: 320, height: 667 })
    await mac.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    await picker.selectOption(first.profile.id)
    const last = await generate()
    offline = true
    await read()
    await dialog.getByRole('alert').waitFor()
    await guest.goto(last.links[0]).catch(() => {
      throw Error('Не удалось повторно открыть профиль')
    })
    await guest.getByText('Владелец Mac · Вы уже друзья').waitFor()
    await mac.clock.fastForward(601000)
    await qr.waitFor({ state: 'hidden' })
    await dialog.getByText(/Проверяем, успели ли использовать код/).waitFor()
    assert.equal(await dialog.getByText('Срок действия кода истёк').count(), 0)
    offline = false
    await check('Код использован', last)
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await button('Готово').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(requests, 4)
    assert.deepEqual(await directory(db), { profiles: [first.profile], active: [] })
    assert.deepEqual(errors, [])
    console.log(
      'OK: QR used, replaced and expired on Mac, lost login response, no reissue, phone privacy, 200% text and a late status check after reconnect',
    )
  } finally {
    for (const p of pages) {
      await p.unrouteAll({ behavior: 'wait' })
      await p.close()
    }
    await local.stop()
    await phone.stop()
    await db.close()
  }
}
