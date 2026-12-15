import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { gratitudeText } from '../shared/community.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkGratitude(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const origin = 'http://discipline.localhost'
  const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
  const tap = (p: Page, name: string) => button(p, name).tap()
  for (const width of [375, 430, 320]) {
    let today = day(-7)
    const db = await connect('memory://')
    await initialize(db, today)
    const desktop = createApp(db, { links: [] }, () => today, 'test-results/web')
    const phone = createApp(db, { phone: { address: '127.0.0.1' } }, () => today, 'test-results/web')
    const listen = async (s: typeof phone) => {
      s.listen(0, '127.0.0.1')
      await once(s, 'listening')
      return 'http://127.0.0.1:' + (s.address() as AddressInfo).port
    }
    const local = await listen(desktop)
    const url = await listen(phone)
    const mobile = (size: number) =>
      browser.newPage({
        viewport: { width: size, height: size === 430 ? 932 : 667 },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
    const writer = await mobile(width === 375 ? 430 : 375)
    const p = await mobile(width)
    const errors: string[] = []
    for (const page of [writer, p]) {
      page.setDefaultTimeout(5800)
      page.on('pageerror', (e) => errors.push(e.message))
    }
    const shot = (page: Page, name: string) => snap(page, 'gratitude-' + name + '-' + width)
    const title = width === 320 ? 'Ч'.repeat(96) : 'Прогулка перед сном'
    const author = width === 320 ? 'Лена'.padEnd(32, 'ю') : 'Олег'
    const personal = 'Мой секретный маршрут'
    const dialog = p.getByRole('dialog')
    const preview = p.getByRole('dialog', { name: 'Спасибо за пример' })
    const detail = p.locator('.item-open').filter({ hasText: personal })
    const post = writer.getByRole('article', { name: title, exact: true })
    const received = post.getByText('Благодарностей за пример · 1', { exact: true })
    const consent = p.getByLabel('Учесть мой старт у автора')
    const offer = 'Поблагодарить автора'
    const send = 'Отправить благодарность'
    const mark = async () => {
      await p.getByRole('checkbox', { name: personal, checked: false }).tap()
      await p.getByRole('checkbox', { name: personal, checked: true }).waitFor()
    }
    let drop = false
    try {
      const owner = await participant(db)
      await owner.act({ type: 'rename', name: author, previous: 'Мой профиль' }, -7)
      const id = (await owner.act({ type: 'create', plan: { ...plan, title } }, -7)).createdId!
      await owner.act({ type: 'mark', id, done: true, date: today }, -7)
      await owner.act({ type: 'shareAchievement', id, count: 1, version: 1 }, -7)
      const ticket = await issue(db, [origin + '/'], { name: 'Ира' })
      await p.route(origin + '/**', async (route) => {
        const request = route.request()
        const response = await route.fetch({
          url: request.url().replace(origin, url),
          headers: { ...request.headers(), 'if-none-match': '' },
        })
        if (drop && request.method() === 'POST' && request.postDataJSON().type === 'setThanks') {
          drop = false
          return route.abort('failed')
        }
        await route.fulfill({ response })
      })
      await p.goto(ticket.links[0]).catch(() => {
        throw new Error('Не удалось открыть приглашение')
      })
      await tap(p, 'Хочу так же')
      assert.equal(await consent.isChecked(), false)
      await dialog.getByText(author, { exact: true }).waitFor()
      await dialog.getByText(/Если включить, ваш старт/).waitFor()
      await shot(p, 'source')
      await p.getByLabel('Название').fill(personal)
      await tap(p, 'Создать привычку')
      await mark()
      assert.equal((await owner.read()).impact.starts, 0)
      today = day(-1)
      await p.reload()
      await mark()
      await detail.tap()
      await consent.waitFor()
      await dialog.getByText(author, { exact: true }).waitFor()
      await dialog.getByText(/Старт не учтён/).waitFor()
      await shot(p, 'private')
      assert.equal(await button(p, offer).count(), 0)
      if (width === 430) {
        // A second device has opted in and then withdrawn. This tab still has version one.
        const ownerId = ticket.profile.id
        const copy = (await execute(db, today, ownerId)).items[0]
        const allow = { type: 'setStartSharing', id: copy.id, shareStart: true, version: 1 }
        await execute(db, today, ownerId, allow)
        await execute(db, today, ownerId, { ...allow, shareStart: false, version: 2 })
        await consent.tap()
        await dialog
          .getByRole('alert')
          .getByText(/Учёт старта изменился/)
          .waitFor()
        assert.ok(!(await consent.isChecked()))
        assert.equal((await owner.read()).impact.starts, 0)
        assert.equal(await button(p, 'Сбросить мои правки').count(), 0)
      }
      await tap(p, 'Закрыть')
      today = day()
      await p.reload()
      await mark()
      await detail.tap()
      await button(p, offer).scrollIntoViewIfNeeded()
      await shot(p, 'offer')
      await tap(p, offer)
      await preview.getByText(gratitudeText, { exact: true }).waitFor()
      await preview.getByText(author, { exact: true }).waitFor()
      assert.ok(!(await preview.innerText()).includes(personal))
      if (width === 320)
        await p.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })
      await shot(p, 'preview')
      assert.ok(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(
        await button(p, 'Закрыть').evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
      )
      if (width === 320) {
        await button(p, send).scrollIntoViewIfNeeded()
        await shot(p, 'large-actions')
      }
      if (width === 320)
        await p.evaluate(() => {
          document.documentElement.style.fontSize = ''
        })
      await tap(p, 'Отмена')
      await consent.waitFor()
      assert.equal(await consent.isChecked(), false)
      assert.equal((await owner.read()).impact.thanks, 0)
      await tap(p, offer)
      drop = width === 375
      await tap(p, send)
      if (width === 375) {
        await dialog.getByText(/Изменение могло сохраниться/).waitFor()
        assert.equal((await owner.read()).impact.thanks, 1)
        assert.equal(await button(p, send).count(), 0)
        await tap(p, 'Повторить')
      }
      await dialog.waitFor({ state: 'hidden' })
      assert.equal((await owner.read()).impact.thanks, 1)
      assert.equal((await owner.read()).impact.starts, 0)
      await writer.goto(local)
      await tap(writer, 'Демо')
      await tap(writer, 'Открыть личный план')
      await tap(writer, 'Лента сообщества')
      await tap(writer, 'Мои записи')
      await received.waitFor()
      await post.getByText('«' + gratitudeText + '»', { exact: true }).waitFor()
      assert.ok(!(await post.innerText()).includes(personal))
      await received.scrollIntoViewIfNeeded()
      await shot(writer, 'received')
      await tap(writer, 'Как меня видят')
      await writer.getByRole('region', { name: 'Публичный профиль' }).waitFor()
      await post.waitFor()
      assert.equal(await received.count(), 0)
      await tap(writer, 'Назад')
      await received.waitFor()
      await tap(writer, 'Прогресс')
      await tap(writer, 'Влияние')
      const impact = writer.getByRole('region', { name: 'Моё влияние' })
      await impact.getByText('Благодарностей за пример', { exact: true }).waitFor()
      assert.deepEqual(await impact.locator('.impact-stat b').allTextContents(), ['0', '1', '0', '0'])
      await shot(writer, 'impact')
      await tap(writer, 'Лента сообщества')
      await tap(writer, 'Мои записи')
      await received.waitFor()
      await p.reload()
      await detail.tap()
      await tap(p, 'Посмотреть благодарность')
      await button(p, 'Убрать благодарность').waitFor()
      if (width !== 320) {
        await tap(p, 'Убрать благодарность')
        await dialog.waitFor({ state: 'hidden' })
        await tap(writer, 'Обновить сообщество')
        await received.waitFor({ state: 'hidden' })
        assert.equal((await owner.read()).impact.thanks, 0)
        await detail.tap()
        await tap(p, offer)
      }
      await tap(writer, 'Убрать')
      await tap(writer, 'Убрать запись')
      await post.waitFor({ state: 'hidden' })
      assert.equal((await owner.read()).impact.thanks, 0)
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await dialog.getByText(/Благодарность недоступна/).waitFor()
      assert.equal(await button(p, send).count(), 0)
      await tap(p, 'К привычке')
      await dialog.getByText(personal, { exact: true }).waitFor()
      assert.equal(await consent.count(), 0)
      await tap(p, 'Закрыть')
      await p.getByRole('checkbox', { name: personal, checked: true }).waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await p.unrouteAll({ behavior: 'wait' })
      await p.close()
      await writer.close()
      await phone.stop()
      await desktop.stop()
      await db.close()
    }
  }
  console.log(
    'OK: voluntary week-later thanks, two accounts, privacy, retry, revocation and deleted source',
  )
}
