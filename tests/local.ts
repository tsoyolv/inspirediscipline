import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright-core'
import { installation } from '../server/installation.js'
import { phoneAddresses } from '../server/network.js'

// Smoke check for a running installation. Never issue or consume an invitation.
const { socialDemo, preview, port, root } = installation(process.argv)
const useWebkit = process.argv.includes('--webkit')
const local = 'http://127.0.0.1:' + port
const html = await readFile(root + '/index.html', 'utf8')
const files = Array.from(
  html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"/g),
  (match) => match[1],
)
const script = files.find((file) => file.endsWith('.js'))
assert.ok(script && files.some((file) => file.endsWith('.css')), 'Не найдены скрипт или стили сборки')
const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(6000), redirect: 'error' })
const matchesBuild = async (origin: string) => {
  const res = await get(origin + '/')
  assert.equal(res.status, 200)
  assert.ok((await res.text()) === html, 'Страница и сборка различаются')
  for (const file of files) {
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
const browser = useWebkit
  ? await webkit.launch()
  : await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const inspect = async (origin: string, mobile: boolean, narrow = false) => {
    const page = await browser.newPage({
      viewport: narrow
        ? { width: 320, height: 568 }
        : mobile
          ? { width: 375, height: 667 }
          : { width: 1280, height: 840 },
      isMobile: mobile,
      hasTouch: mobile || narrow,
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
    // Click would scroll into view even if the control started behind the navigation.
    const checkVisible = async (name: string) => {
      const control = button(name)
      await control.waitFor()
      await page.evaluate(() => document.fonts.ready)
      assert.ok(
        await control.evaluate((element) => {
          const box = element.getBoundingClientRect()
          return (
            box.left >= 0 &&
            box.right <= innerWidth &&
            box.top >= 0 &&
            box.bottom <= innerHeight &&
            element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
          )
        }),
        'Кнопка за краем экрана или перекрыта · ' + name,
      )
    }
    if (mobile) {
      await page.getByRole('heading', { name: 'Вход по QR-коду' }).waitFor()
      if (preview) await page.locator('.installation-note').waitFor()
      assert.equal(await page.locator('.shell').count(), 0)
    } else {
      if (narrow) await checkVisible('Открыть на телефоне')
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
        if (narrow) await checkVisible('Лента друзей')
        await button('Лента друзей').click()
        await page.getByRole('region', { name: 'Достижения' }).getByRole('article').first().waitFor()
      } else if (narrow) {
        await checkVisible('Личный план и лента')
        await button('Личный план и лента').tap()
        await checkVisible('Лента сообщества')
        await button('Лента сообщества').tap()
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
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Горизонтальная прокрутка',
    )
    assert.deepEqual(unexpected, [])
    await page.close()
  }
  await inspect(local, false)
  if (preview) await inspect(local, false, true)
  console.log(
    'OK: ' +
      port +
      ' · ' +
      browser.browserType().name() +
      ' · ' +
      script +
      ' · окно выдачи кода, сообщество и каталог',
  )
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
