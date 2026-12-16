import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkResults(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  for (const width of [375, 430, 320]) {
    const db = await connect('memory://')
    await initialize(db, day())
    const server = createApp(db, { links: [] }, () => day(), 'test-results/web')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const p = await browser.newPage({
      viewport: { width, height: width === 430 ? 932 : 667 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5800)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const tap = (name: string) => button(name).tap()
    const check = (name: string, checked: boolean) =>
      p.getByRole('checkbox', { name, exact: true, checked })
    const quick = p.getByRole('group', { name: 'Результат привычки' })
    const dialog = p.getByRole('dialog')
    const preview = p.getByRole('dialog', { name: 'Предпросмотр записи' })
    const choose = p.getByRole('dialog', { name: 'Выбрать достижение' })
    const share = 'Поделиться достижением'
    const publish = 'Опубликовать для всех'
    const cancel = 'Оставить личным'
    const title = 'Читать перед сном'
    const other = width === 320 ? 'Я'.repeat(96) : 'Выйти на прогулку'
    const shot = (name: string) => snap(p, 'result-' + name + '-' + width)
    const refresh = async () => {
      const read = p.waitForResponse(
        (r) => r.url().includes('/api/state?') && r.request().method() === 'GET' && r.status() === 200,
      )
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await read
    }
    try {
      const owner = await participant(db)
      const friend = await participant(db, 'Анна')
      const id = (await owner.act({ type: 'create', plan: { ...plan, title } })).createdId!
      const posts = async () => (await friend.social()).posts
      await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      await button('Демо').waitFor()
      assert.equal(await quick.count(), 0)
      await tap('Демо')
      await tap('Открыть личный план')
      await check(title, false).waitFor()
      assert.equal(await quick.count(), 0)
      await check(title, false).tap()
      await quick.waitFor()
      assert.equal(await dialog.count(), 0)
      assert.deepEqual(await posts(), [])
      await p.reload()
      await quick.waitFor()
      await shot('day')
      const nav = await p.locator('nav').evaluate((el) => el.getBoundingClientRect().top)
      assert.ok(await quick.evaluate((el, y) => el.getBoundingClientRect().bottom <= y, nav))
      await tap('Поделиться…')
      await preview.getByText('1 выполнение', { exact: true }).waitFor()
      await tap(cancel)
      await tap('Мой прогресс')
      await p.getByText('1 день практики', { exact: true }).waitFor()
      await shot('progress')
      assert.ok(
        await button('Поддержка друзей').evaluate(
          (el, y) => el.getBoundingClientRect().bottom <= y,
          nav,
        ),
      )
      await tap(share)
      await preview.getByText(title, { exact: true }).waitFor()
      await tap(cancel)
      await tap('Поддержка друзей')
      await tap('Попросить поддержки')
      await p.getByLabel('Кого попросить').selectOption(friend.id)
      await p.getByText(/Получатель · Анна/).waitFor()
      assert.ok(!(await p.locator('main').innerText()).includes(title))
      await tap('Отмена')
      assert.deepEqual((await friend.social()).support?.requests, [])
      assert.deepEqual(await posts(), [])
      await tap(share)
      await preview.getByText(title, { exact: true }).waitFor()
      if (width === 375) {
        await owner.mark(id, 0, false)
        await refresh()
        await dialog.getByText(/Привычка изменилась/).waitFor()
        assert.equal(await button(publish).count(), 0)
        await tap('Понятно')
        await tap('Сегодня')
        await check(title, false).waitFor()
        assert.equal(await quick.count(), 0)
        await check(title, false).tap()
        await tap('Мой прогресс')
        await tap('Поддержка друзей')
        await tap(share)
        await preview.getByText(title, { exact: true }).waitFor()
        let drop = true
        await p.route('**/api/state*', async (route) => {
          if (!drop || route.request().method() !== 'POST') return route.continue()
          drop = false
          await route.fetch()
          await route.abort('failed')
        })
        await tap(publish)
        await dialog.getByRole('alert').waitFor()
        await dialog.getByText(/Запись могла появиться/).waitFor()
        assert.equal(await button(cancel).count(), 0)
        assert.equal(await button(publish).count(), 0)
        await shot('uncertain')
        assert.equal((await posts()).length, 1)
        await tap('Повторить')
      } else {
        await tap(cancel)
        const second = (
          await owner.act({ type: 'create', plan: { ...plan, title: other, icon: 'walk' } })
        ).createdId!
        await owner.mark(second)
        const old = (await owner.act({ type: 'create', plan: { ...plan, title: 'Вчерашняя привычка' } }))
          .createdId!
        await owner.mark(old, -1)
        await refresh()
        await tap('Сегодня')
        await check(other, true).waitFor()
        await tap('Задачи')
        assert.equal(await quick.count(), 0)
        await tap('Все')
        await tap('Поделиться…')
        await choose.getByText(other, { exact: true }).waitFor()
        assert.equal(await choose.getByText('Вчерашняя привычка').count(), 0)
        if (width === 320)
          await p.evaluate(() => {
            document.documentElement.style.fontSize = '200%'
          })
        await shot('choices')
        assert.ok(await choose.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        if (width === 320)
          await p.evaluate(() => {
            document.documentElement.style.fontSize = ''
          })
        await choose.getByText(other, { exact: true }).tap()
        await preview.getByText(other, { exact: true }).waitFor()
        await tap('Выбрать другую привычку')
        await choose.getByText(title, { exact: true }).tap()
        await tap(cancel)
        await tap('Мой прогресс')
        await tap('Поддержка друзей')
        await tap('Мои записи')
        await tap(share)
        await choose.getByText('Вчерашняя привычка').waitFor()
        await choose.getByText(title, { exact: true }).tap()
        await preview.getByText(title, { exact: true }).waitFor()
        assert.deepEqual(await posts(), [])
        await tap(publish)
      }
      await p.getByRole('article', { name: title, exact: true }).waitFor()
      assert.deepEqual(
        (await posts()).map((v) => v.title),
        [title],
      )
      await tap('Сегодня')
      await p.locator('.item-open').filter({ hasText: title }).tap()
      await dialog
        .getByRole('button', { name: 'Записи привычки' })
        .getByText('Видно всем участникам')
        .waitFor()
      assert.equal(await dialog.getByRole('button', { name: share }).count(), 0)
      await tap('Закрыть')
      if (width === 375) assert.equal(await quick.count(), 0)
      else {
        await tap('Поделиться…')
        await preview.getByText(other, { exact: true }).waitFor()
        await tap(cancel)
      }
      await tap('Лента сообщества')
      await tap('Мои записи')
      await tap('Убрать')
      await tap('Убрать запись')
      await button(share).waitFor()
      await tap(share)
      await dialog.getByText(title, { exact: true }).waitFor()
      await tap('Закрыть')
      assert.deepEqual(await posts(), [])
      assert.equal((await owner.act()).items[0].log.length, 1)
      assert.deepEqual(errors, [])
    } finally {
      await p.unrouteAll({ behavior: 'wait' })
      await p.close()
      await server.stop()
      await db.close()
    }
  }
  console.log(
    'OK: private first mark, progress, support, choice, stale preview, lost response, withdrawal and reuse',
  )
}
