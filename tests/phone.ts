import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import type { Invitation } from '../shared/model.js'

const desktop = 'http://127.0.0.1:' + (process.env.PORT || 4317)
const local = await fetch(desktop + '/api/phone')
assert.equal(local.status, 200, 'Не удаётся открыть локальный сервер')
assert.ok((await local.json()).available, 'Нет адреса для телефона. Проверьте подключение к Wi-Fi.')
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const laptop = await browser.newPage()
  laptop.setDefaultTimeout(7500)
  await laptop.goto(desktop)
  await laptop.getByRole('button', { name: 'Открыть на телефоне' }).click()
  const codes = laptop.locator('.qr svg')
  async function issue() {
    const response = laptop.waitForResponse((r) => r.url().endsWith('/api/invites'))
    await laptop.getByRole('button', { name: 'Получить QR-код' }).click()
    const ticket: Invitation = await (await response).json()
    await codes.first().waitFor()
    assert.equal(await codes.count(), ticket.links.length)
    return ticket.links
  }
  let links = await issue()
  for (let i = 0; i < links.length; i++) {
    if (i > 0) {
      await codes.first().waitFor({ state: 'hidden' })
      links = await issue()
    }
    const addr = new URL(links[i])
    const endpoint = addr.origin + '/api/state?space=demo'
    assert.equal((await fetch(endpoint)).status, 401)
    assert.equal((await fetch(endpoint, { headers: { authorization: 'Bearer invalid' } })).status, 401)
    assert.equal((await fetch(addr.origin + '/api/phone')).status, 404)
    assert.equal((await fetch(addr.origin + '/api/invites', { method: 'POST' })).status, 404)
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    phone.setDefaultTimeout(7500)
    await phone.goto(links[i])
    await phone.getByRole('heading', { name: 'Сегодня' }).waitFor()
    assert.equal(new URL(phone.url()).hash, '')
    await phone.reload()
    await phone.getByRole('heading', { name: 'Сегодня' }).waitFor()
    const token = await phone.evaluate(() => JSON.parse(sessionStorage.getItem('session')!).token)
    const headers = { authorization: 'Bearer ' + token }
    assert.equal((await fetch(endpoint, { headers })).status, 200)
    await phone.getByRole('button', { name: 'Мой профиль' }).tap()
    await phone.getByRole('button', { name: 'Выйти' }).tap()
    await phone.getByText('Вы вышли из профиля.', { exact: false }).waitFor()
    assert.equal((await fetch(endpoint, { headers })).status, 401)
    await phone.goto(links[i])
    await phone.getByRole('alert').filter({ hasText: 'уже использован' }).waitFor()
    await phone.close()
  }
  console.log(
    'OK: desktop invite, LAN authorization, mobile view, reload, logout, one-time QR. Plans unchanged.',
  )
} finally {
  await browser.close()
}
