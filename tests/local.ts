import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { installation } from '../server/installation.js'
import { phoneAddresses } from '../server/network.js'

// Smoke check for a running installation. Never issue or consume an invitation.
const { socialDemo, preview, port, root } = installation(process.argv)
const local = 'http://127.0.0.1:' + port
const html = await readFile(root + '/index.html', 'utf8')
const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(6000), redirect: 'error' })
const matchesBuild = async (origin: string) => {
  const res = await get(origin + '/')
  assert.equal(res.status, 200)
  assert.ok((await res.text()) === html, 'Страница и сборка различаются')
  for (const [, file] of html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"/g)) {
    const response = await get(origin + file)
    assert.equal(response.status, 200)
    assert.ok(
      Buffer.from(await response.arrayBuffer()).equals(await readFile(root + file)),
      'Версия файла отличается от сборки',
    )
  }
}
await matchesBuild(local)
const directory = await get(local + '/api/phone')
assert.equal(directory.status, 200)
assert.ok(
  (await directory.json()).available,
  'Нет адреса для телефона. Проверьте Wi-Fi и перезапустите сервер.',
)
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const inspect = async (origin: string, mobile: boolean) => {
    const page = await browser.newPage({
      viewport: mobile ? { width: 375, height: 667 } : { width: 1280, height: 840 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(7500)
    const unexpected: string[] = []
    await page.route('**/*', (route) => {
      const req = route.request()
      if (req.method() === 'GET' && new URL(req.url()).origin === origin) return route.continue()
      unexpected.push(req.method())
      return route.abort()
    })
    page.on('pageerror', () => unexpected.push('pageerror'))
    await page.goto(origin)
    if (preview) {
      await page.waitForFunction(
        (label) => document.title.includes(label),
        socialDemo ? 'Временное демо' : 'Тест с друзьями',
      )
    }
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    if (mobile) {
      await page.getByRole('heading', { name: 'Вход по QR-коду' }).waitFor()
      if (preview) await page.locator('.installation-note').waitFor()
      assert.equal(await page.locator('.shell').count(), 0)
    } else {
      await button('Открыть на телефоне').click()
      const recipient = page.getByLabel('Для кого')
      assert.equal(await recipient.inputValue(), 'personal')
      if (socialDemo) assert.ok((await recipient.locator('option').count()) >= 21)
      await button('Получить QR-код').waitFor()
      await recipient.selectOption('new')
      if (preview) await page.getByRole('dialog').locator('.installation-note').waitFor()
      assert.ok(await button('Создать приглашение').isDisabled())
      assert.equal(await page.locator('.qr svg').count(), 0)
      await button('Закрыть').click()
      if (socialDemo) {
        await button('Лента друзей').click()
        await page.getByRole('region', { name: 'Достижения' }).getByRole('article').first().waitFor()
      } else {
        await button('Мой профиль').click()
        await button('Открыть личный план').click()
        await button('Сообщество').click()
      }
      await button('Люди').click()
      await button('Рейтинг дисциплины').waitFor()
      await button('Челленджи').click()
      await button('Общие').click()
      await button('Из подписок').waitFor()
    }
    assert.deepEqual(unexpected, [])
    await page.close()
  }
  await inspect(local, false)
  console.log('OK: локальная сборка, окно выдачи кода, сообщество и каталог')
  const networks = [...phoneAddresses()]
  assert.ok(networks.length > 0, 'У Mac нет доступного адреса для телефона')
  for (const { address } of networks) {
    const origin = 'http://' + address + ':' + port
    await matchesBuild(origin)
    await inspect(origin, true)
    for (const api of ['state', 'community', 'discipline']) {
      const res = await get(origin + '/api/' + api + '?space=personal')
      assert.equal(res.status, 401)
    }
    assert.equal((await get(origin + '/api/phone')).status, 404)
  }
  console.log('OK: экран входа по сети, личные данные закрыты, приглашения не изменены')
} finally {
  await browser.close()
}
