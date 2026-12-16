import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { issue } from '../server/access.js'
import { community } from '../server/community.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'

export async function checkUpcoming(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  const thursday = '2026-12-31'
  const friday = '2027-01-01'
  let today = thursday
  await initialize(db, today)
  const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => today, 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const origin = 'http://discipline.localhost'
  const errors: string[] = []
  try {
    for (const width of [375, 320, 430]) {
      today = thursday
      const ticket = await issue(db, [origin + '/'], { name: 'Лена ' + width })
      const p = await browser.newPage({
        viewport: { width, height: width === 430 ? 932 : 667 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(5800)
      p.on('pageerror', (e) => errors.push(e.message))
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const tap = (name: string) => button(name).tap()
      const title = width === 320 ? 'Ч'.repeat(96) : 'Читать 10 минут'
      const calendar = p.getByLabel('Выбрать дату')
      const check = p.getByRole('checkbox', { name: title, exact: true })
      const dialog = p.getByRole('dialog')
      const next = p.locator('.next-plan')
      const row = p.locator('.item-open').filter({ hasText: title })
      const observer = async () => ({
        feed: await community(db, 'personal', undefined, null, today),
        profile: await community(db, 'personal', undefined, ticket.profile.id, today),
      })
      const writes: string[] = []
      await p.route(origin + '/**', async (route) => {
        const req = route.request()
        if (req.method() === 'POST' && req.url().includes('/api/state?'))
          writes.push(req.postDataJSON().type)
        const response = await route.fetch({
          url: req.url().replace(origin, url),
          headers: { ...req.headers(), 'if-none-match': '' },
        })
        await route.fulfill({ response })
      })
      try {
        await p.goto(ticket.links[0]).catch(() => {
          throw Error('Не удалось открыть тестовый профиль')
        })
        await button('Добавить привычку').waitFor()
        const before = await observer()
        await tap('Добавить привычку')
        await p.getByLabel('Название').fill(title)
        await tap('Снять выбор')
        await tap('Пн')
        await dialog.getByText(/Первый день по расписанию · 4 января 2027/).waitFor()
        await tap('Пт')
        await dialog.getByText(/Первый день по расписанию · 1 января 2027/).waitFor()
        await p.getByLabel('Время', { exact: true }).fill('09:30')
        await snap(p, 'next-editor-' + width)
        await tap('Создать привычку')
        await check.waitFor()
        assert.ok(await check.isDisabled())
        assert.ok((await check.getAttribute('aria-describedby'))?.includes('future-marks'))
        assert.equal(await calendar.inputValue(), friday)
        await p.getByText('Отметки с 1 января').waitFor()
        await snap(p, 'next-future-' + width)
        await row.tap()
        const hint = dialog.getByText(/Отметить выполнение можно с 1 января 2027/)
        assert.ok(!(await hint.innerText()).endsWith('..'))
        assert.equal(await dialog.getByRole('button', { name: /Выполнить/ }).count(), 0)
        await tap('Закрыть')
        await p.locator('header').getByRole('button', { name: 'Сегодня' }).tap()
        await next.getByText(title, { exact: true }).waitFor()
        await next.getByText(/Пт, 1 января 2027.*09:30/).waitFor()
        assert.equal(await check.count(), 0)
        assert.equal(await calendar.inputValue(), thursday)
        if (width <= 375) {
          const box = (await next.boundingBox())!
          assert.ok(box.y >= 0 && box.y + box.height <= (await p.locator('nav').boundingBox())!.y)
        }
        await snap(p, 'next-today-' + width)
        await tap('Задачи')
        assert.equal(await next.count(), 0)
        await tap('Привычки')
        if (width === 320) {
          await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
          await next.evaluate((el) => el.scrollIntoView({ block: 'center' }))
          await snap(p, 'next-large')
          assert.ok(await next.evaluate((el) => el.scrollWidth <= el.clientWidth))
          assert.ok(
            await next.evaluate((el) => {
              const r = el.getBoundingClientRect()
              return r.top >= 0 && r.bottom <= document.querySelector('nav')!.getBoundingClientRect().top
            }),
          )
          await p.evaluate(() => (document.documentElement.style.fontSize = ''))
        }
        await next.press('Enter')
        await row.waitFor()
        assert.ok(await row.evaluate((el) => el === document.activeElement))
        assert.equal(await calendar.inputValue(), friday)
        assert.equal(await button('Привычки').getAttribute('aria-pressed'), 'true')
        await tap('Мои дела')
        await row.tap()
        await dialog.getByRole('button', { name: /Открыть план на 1 января 2027/ }).tap()
        await row.waitFor()
        assert.equal(await calendar.inputValue(), friday)
        await tap('Прогресс')
        const practice = p.getByRole('region', { name: 'Дни практики' })
        const jump = practice.getByRole('button', { name: /К плану на 1 января 2027/ })
        await jump.waitFor()
        await snap(p, 'next-practice-' + width)
        await jump.tap()
        await check.waitFor()
        assert.equal(await calendar.inputValue(), friday)
        assert.ok(await check.isDisabled())
        assert.deepEqual(writes, ['create'])
        assert.deepEqual(await observer(), before)
        today = friday
        await p.evaluate(() => window.dispatchEvent(new Event('online')))
        await p.getByRole('heading', { name: 'Сегодня', exact: true }).waitFor()
        assert.ok(await check.isEnabled())
        const afterMidnight = await observer()
        await check.tap()
        await tap('Мой прогресс')
        await practice.getByText('1 день практики', { exact: true }).waitFor()
        await practice.getByRole('button', { name: /1 января, была практика/ }).waitFor()
        await p.getByText(/Личный опыт · 3 из/).waitFor()
        assert.deepEqual(await observer(), afterMidnight)
        await p.reload()
        await p.getByRole('checkbox', { name: title, exact: true, checked: true }).waitFor()
        assert.deepEqual(writes, ['create', 'mark'])
      } finally {
        await p.unrouteAll({ behavior: 'wait' })
        await p.close()
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: first private habit, planned weekdays across New Year, filters, future day, library and progress links, first mark after midnight and privacy',
    )
  } finally {
    await server.stop()
    await db.close()
  }
}
