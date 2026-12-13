import { chromium, webkit, type Page } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { once } from 'node:events'
import { type AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'

const today = '2026-12-13'
const db = await connect('memory://')
await initialize(db, today)
const server = createApp(db, { links: ['http://192.168.1.3:4317/#only-for-this-test'] }, () => today)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const errors: string[] = []
await mkdir('test-results', { recursive: true })
const safari = process.env.BROWSER === 'webkit'
const browser = safari
  ? await webkit.launch()
  : await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
const snap = async (p: Page, name: string) => {
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({
    path: 'test-results/' + (safari ? 'webkit-' : '') + name + '.png',
    animations: 'disabled',
  })
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    name + ': horizontal overflow',
  )
}
try {
  for (const width of [390, 320, 375, 430, 768, 1024, 1440]) {
    const mobile = width < 900
    const p = await browser.newPage({
      viewport: { width, height: width === 320 ? 660 : mobile ? 844 : 980 },
      hasTouch: mobile,
      isMobile: mobile,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const check = (name: string) => p.getByRole('checkbox', { name, exact: true })
    await p.goto(url)
    await check('Стакан воды').waitFor()
    await snap(p, 'day-' + width)
    await button('Добавить').click()
    await p.getByRole('dialog').waitFor()
    await snap(p, 'form-' + width)
    if (width !== 390) {
      await p.close()
      continue
    }
    await button('Закрыть').click()
    await button('Открыть на телефоне').click()
    await p.locator('.qr svg').waitFor()
    await button('Закрыть').click()
    await check('Читать 20 минут').tap()
    await p.locator('[aria-label="Читать 20 минут"][aria-checked=true]').waitFor()
    await p.reload()
    await p.locator('[aria-label="Читать 20 минут"][aria-checked=true]').waitFor()
    await check('Читать 20 минут').tap()
    await p.locator('[aria-label="Читать 20 минут"][aria-checked=false]').waitFor()
    await button('Мой профиль').tap()
    await button('Открыть личный план').tap()
    await p.getByText('Пока нет дел').waitFor()
    await button('Добавить').tap()
    await p.getByLabel('Название').fill('Разминка')
    await button('Снять выбор').tap()
    await button('Вс').tap()
    await button('Создать привычку').tap()
    await check('Разминка').tap()
    await p.locator('[aria-label="Разминка"][aria-checked=true]').waitFor()
    await p.locator('.item-open').first().tap()
    await snap(p, 'details')
    await button('Изменить').tap()
    await p.getByLabel('Название').fill('Новая разминка')
    await button('Сохранить').tap()
    await check('Новая разминка').waitFor()
    await button('Добавить').tap()
    await button('Задача').tap()
    await p.getByLabel('Название').fill('Отправить макет')
    await p.getByLabel('Время').fill('15:30')
    await button('Создать задачу').tap()
    await check('Отправить макет').tap()
    await p.locator('[aria-label="Отправить макет"][aria-checked=true]').waitFor()
    await button('Челленджи').tap()
    await snap(p, 'challenges')
    await button('Принять').first().tap()
    await check('10 000 шагов').tap()
    await p.locator('[aria-label="10 000 шагов"][aria-checked=true]').waitFor()
    await button('Прогресс').tap()
    await p.getByText('15', { exact: true }).first().waitFor()
    await snap(p, 'stats')
    await button('Мои дела').tap()
    await p.locator('.item-open').first().tap()
    await button('В архив').tap()
    await button('Архив').tap()
    await p.getByText('Новая разминка', { exact: true }).waitFor()
    await button('Сегодня').tap()
    await button('Привычки').tap()
    await button('Добавить').tap()
    await button('Задача').tap()
    await p.getByLabel('Название').fill('Вернуть книгу')
    await p.getByLabel('Срок').fill('2026-12-12')
    await button('Создать задачу').tap()
    await check('Вернуть книгу').waitFor()
    await p.locator('nav').getByRole('button', { name: 'Сегодня' }).tap()
    await p.locator('.late summary').tap()
    await button('На сегодня').tap()
    await check('Вернуть книгу').tap()
    await p.locator('[aria-label="Вернуть книгу"][aria-checked=true]').waitFor()
    await p.getByLabel('Выбрать дату').fill('2026-12-14')
    await p.getByRole('heading', { name: '14 декабря' }).waitFor()
    assert.ok(await check('10 000 шагов').isDisabled())
    await p.close()
  }
  assert.deepEqual(errors, [])
  console.log(
    'OK: 7 viewport sizes, mobile workflow, profile isolation, QR, persistence, score, challenge, archive',
  )
} finally {
  await browser.close()
  server.close()
  await db.close()
}
