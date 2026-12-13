import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const desktop = 'http://127.0.0.1:' + (process.env.PORT || 4317)
const local = await fetch(desktop + '/api/phone')
assert.equal(local.status, 200, 'Не удаётся открыть локальный сервер')
const links = (await local.json()) as string[]
assert.ok(links.length, 'Нет адреса для телефона. Проверьте подключение к Wi-Fi.')
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const laptop = await browser.newPage()
  await laptop.goto(desktop)
  await laptop.getByRole('button', { name: 'Открыть на телефоне' }).click()
  await laptop.locator('.qr svg').first().waitFor({ timeout: 5000 })
  assert.equal(await laptop.locator('.qr svg').count(), links.length)
  for (const link of links) {
    const addr = new URL(link)
    const endpoint = addr.origin + '/api/state?space=demo'
    assert.equal((await fetch(endpoint)).status, 401)
    assert.equal((await fetch(endpoint, { headers: { authorization: 'Bearer invalid' } })).status, 401)
    assert.equal((await fetch(addr.origin + '/api/phone')).status, 404)
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    await phone.goto(link)
    await phone.getByRole('heading', { name: 'Сегодня' }).waitFor({ timeout: 5000 })
    assert.equal(new URL(phone.url()).hash, '')
    await phone.reload()
    await phone.getByRole('heading', { name: 'Сегодня' }).waitFor({ timeout: 5000 })
    await phone.close()
  }
  console.log('OK: desktop QR, LAN authorization, mobile view and reload. Data unchanged.')
} finally {
  await browser.close()
}
