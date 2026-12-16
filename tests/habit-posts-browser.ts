import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkHabitPosts(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  await initialize(db, day())
  const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => day(), 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const origin = 'http://discipline.localhost'
  const pages: Page[] = []
  const writes: string[] = []
  const errors: string[] = []
  const renamed = 'Читать личный дневник'
  let lost = false
  try {
    const author = await participant(db)
    const reader = await participant(db, 'Даша')
    const source = (await author.act({ type: 'create', plan }, -30)).createdId!
    const publish = async (id: string, count: number, offset = 0) => {
      await author.mark(id, offset)
      await author.act({ type: 'shareAchievement', id, count, version: 1 }, offset)
      return (await author.social()).posts[0].id
    }
    const first = await publish(source, 1, -1)
    const latest = await publish(source, 2)
    async function phone(owner: typeof author.id) {
      const ticket = await issue(db, [origin + '/'], { owner })
      const p = await browser.newPage({
        viewport: { width: 375, height: 667 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
      })
      pages.push(p)
      p.setDefaultTimeout(5800)
      p.on('pageerror', (e) => errors.push(e.message))
      await p.route('**/*', async (route) => {
        const req = route.request()
        const url = new URL(req.url())
        if (url.origin !== origin) return route.abort()
        const response = await route.fetch({
          url: host + url.pathname + url.search,
          headers: { ...req.headers(), 'if-none-match': '' },
        })
        if (url.pathname === '/api/community') {
          const body = await response.text()
          if ([source, renamed, '"publications"'].some((v) => body.includes(v)))
            errors.push('Private habit metadata in a community response')
          if (req.method() === 'POST') {
            writes.push(req.postDataJSON().post)
            if (lost) return route.abort('failed')
          }
        }
        await route.fulfill({ response })
      })
      await p.goto(ticket.links[0]).catch(() => {
        throw Error('Не удалось открыть тестовый профиль')
      })
      return p
    }
    const p = await phone(author.id)
    const r = await phone(reader.id)
    const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
    const dialog = p.getByRole('dialog')
    const link = dialog.getByRole('button', { name: 'Записи привычки' })
    const open = () => p.locator('.item-open').filter({ hasText: renamed }).tap()
    const post = (id: string, page = p) => page.locator('#publication-' + id)
    const refresh = async () => {
      const read = r.waitForResponse(
        (resp) => resp.url().includes('/api/community?') && resp.request().method() === 'GET',
      )
      await r.getByRole('button', { name: 'Обновить сообщество' }).tap()
      await read
    }
    await tap('Демо')
    await tap('Открыть личный план')
    await p.locator('.item-open').filter({ hasText: plan.title }).tap()
    await tap('Изменить')
    await dialog.getByLabel('Название').fill(renamed)
    await tap('Сохранить')
    await p.getByText('Сохранено. Публикации не изменились').waitFor()
    // A different habit shares both the former title and the same total.
    const other = (await author.act({ type: 'create', plan })).createdId!
    const duplicate = await publish(other, 1)
    await open()
    await tap('Снять отметку')
    await p.getByText('Отметка снята. Публикации остались').waitFor()
    await open()
    await link.getByText('«Читать рассказы» · 2 выполнения').waitFor()
    await link.getByText('В более ранней записи · 1 выполнение').waitFor()
    await link.getByText('Записи привычки · 2').waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Поделиться достижением' }).count(), 0)
    await link.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await snap(p, 'habit-post-link')
    await r.getByRole('button', { name: 'Лента сообщества' }).tap()
    await post(duplicate, r).waitFor()
    await post(first, r).getByText('1 выполнение').waitFor()
    await post(latest, r).getByText('2 выполнения').waitFor()
    assert.ok(!(await r.locator('main').innerText()).includes(renamed))
    await link.tap()
    await post(latest).waitFor()
    assert.equal(await p.getByRole('article').count(), 2)
    assert.equal(await post(duplicate).count(), 0)
    assert.ok(!(await p.locator('main').innerText()).includes(renamed))
    await snap(p, 'habit-post-list')
    const remove = (id: string) => post(id).getByRole('button', { name: 'Убрать', exact: true }).tap()
    await remove(first)
    await tap('Отмена')
    assert.deepEqual(writes, [])
    await remove(first)
    lost = true
    await tap('Убрать запись')
    const verify = post(first).getByRole('button', { name: 'Обновить', exact: true })
    await verify.waitFor()
    lost = false
    await verify.tap()
    await post(first).waitFor({ state: 'detached' })
    await post(latest).waitFor()
    assert.deepEqual(writes, [first])
    await refresh()
    await post(first, r).waitFor({ state: 'detached' })
    await post(duplicate, r).waitFor()
    await post(latest, r).waitFor()
    await tap('К привычке')
    await link.getByText('Записи привычки · 1').waitFor()
    await dialog.getByRole('button', { name: 'Поделиться достижением' }).waitFor()
    await tap('В архив')
    await p.getByText('В архиве. Публикации остались').waitFor()
    await tap('Мои дела')
    await tap('Архив')
    await open()
    await p.setViewportSize({ width: 320, height: 667 })
    await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    await link.getByText('Видно всем участникам').waitFor()
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await link.tap()
    await post(latest).waitFor()
    assert.equal(await p.getByRole('article').count(), 1)
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await remove(latest)
    await tap('Убрать запись')
    await p.getByText('У этой привычки нет публикаций.').waitFor()
    await p.evaluate(() => (document.documentElement.style.fontSize = ''))
    assert.equal(await p.getByRole('article').count(), 0)
    await tap('К привычке')
    await dialog.getByRole('button', { name: 'Вернуть из архива' }).waitFor()
    await link.waitFor({ state: 'detached' })
    await tap('Закрыть')
    await tap('Все мои записи')
    await post(duplicate).waitFor()
    assert.equal(await p.getByRole('article').count(), 1)
    await refresh()
    await post(latest, r).waitFor({ state: 'detached' })
    await post(duplicate, r).waitFor()
    const saved = (await author.act()).items.find((i) => i.id === source)!
    assert.ok(saved.archived && saved.log.length === 1 && saved.title === renamed && !saved.publications)
    // Even when the last private mark is gone, the original post is still visible
    // and reachable, without a new share action for a zero total.
    await tap('Сегодня')
    const row = p.locator('.item-open').filter({ hasText: plan.title })
    await row.tap()
    await tap('Снять отметку')
    await p.getByRole('checkbox', { name: plan.title, checked: false }).waitFor()
    await row.tap()
    await link.getByText('«Читать рассказы» · 1 выполнение').waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Поделиться достижением' }).count(), 0)
    await link.tap()
    await post(duplicate).waitFor()
    await refresh()
    await post(duplicate, r).getByText('1 выполнение').waitFor()
    await tap('Лента')
    await tap('Мои записи')
    await p.getByRole('button', { name: 'Как меня видят' }).waitFor()
    assert.equal(await p.getByRole('button', { name: 'К привычке' }).count(), 0)
    assert.deepEqual(writes, [first, latest])
    assert.deepEqual(errors, [])
    console.log(
      'OK: two phones, renamed habit, corrected mark, matching titles, filtered posts, lost response, archive, 200% text and friend visibility',
    )
  } finally {
    for (const page of pages) await page.close()
    await server.stop()
    await db.close()
  }
}
