import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Locator, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

async function reachable(button: Locator) {
  await button.waitFor()
  assert.ok(
    await button.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const nav = document.querySelector('nav')!.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return el.contains(hit) && r.top >= 0 && r.bottom <= nav.top && r.height >= 44
    }),
    'Expected a visible button above navigation: ' + button,
  )
}

export async function checkWithdrawal(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  await initialize(db, day(-15))
  const server = createApp(db, {}, () => day(), 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const p = await browser.newPage({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  })
  p.setDefaultTimeout(5800)
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  const title = '10 минут тишины'
  const share = 'Поделиться достижением'
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const tap = (name: string) => button(name).tap()
  try {
    const author = await participant(db)
    const reader = await participant(db, 'Оля')
    const publish = async (name: string, offset = 0) => {
      const id = (await author.act({ type: 'create', plan: { ...plan, title: name } }, offset))
        .createdId!
      await author.mark(id, offset)
      await author.act({ type: 'shareAchievement', id, count: 1, version: 1 }, offset)
      return (await author.social()).posts[0].id
    }
    await publish('Вечерняя прогулка', -15)
    const neighbor = await publish('Дневник', -15)
    const post = await publish(title, -15)
    const copy = (
      await reader.act(
        {
          type: 'create',
          plan: { ...plan, title: 'Моя тихая минута', time: '19:45' },
          source: { post, shareStart: true },
        },
        -10,
      )
    ).createdId!
    await reader.mark(copy, -10)
    await reader.mark(copy, -3)
    await reader.act({ type: 'setThanks', id: copy, post, sent: true, version: 1 })
    await reader.social({ type: 'react', post, reaction: 'heart' })
    const original = (await reader.act()).items[0]
    assert.ok(original.inspiration && original.gratitude?.sent && original.log.length === 2)
    for (const name of ['Рисунок', 'Тренировка', 'Читать перед сном', 'Новая песня', title])
      await publish(name)
    const before = (await reader.social()).posts
    const item = p.locator('#publication-' + post)
    const remove = item.getByRole('button', { name: 'Убрать', exact: true })
    const check = item.getByRole('button', { name: 'Обновить', exact: true })
    const confirm = item.getByRole('button', { name: 'Убрать запись' })
    const status = p.getByRole('status')
    let fault: 'offline' | 'lost' | undefined
    const writes: string[] = []
    await p.route('**/api/community?*', async (route) => {
      const req = route.request()
      if (req.method() === 'POST') {
        assert.equal(req.postDataJSON().type, 'withdraw')
        writes.push(req.postDataJSON().post)
        if (fault === 'lost') {
          await route.fetch()
          return route.abort('failed')
        }
      }
      if (fault === 'offline') return route.abort('failed')
      return route.continue()
    })
    await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
    await tap('Демо')
    await tap('Открыть личный план')
    await tap('Лента сообщества')
    await tap('Мои записи')
    await remove.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    assert.ok(await p.evaluate(() => scrollY > 1000))
    await remove.tap()
    await reachable(confirm)
    await p.keyboard.press('Escape')
    await remove.waitFor()
    assert.ok(await remove.evaluate((el) => el === document.activeElement))
    assert.deepEqual(writes, [])

    // The failed request did not reach the server. Checking never resends it.
    fault = 'offline'
    await remove.tap()
    await confirm.tap()
    await reachable(check)
    assert.equal(await confirm.count(), 0)
    await check.tap()
    await item.getByText(/Проверить пока не удалось/).waitFor()
    fault = undefined
    await check.tap()
    await status.filter({ hasText: 'Запись по-прежнему видна' }).waitFor()
    await remove.waitFor()
    assert.equal(await confirm.count(), 0)
    assert.equal(await button(share).count(), 0)
    assert.deepEqual((await reader.social()).posts, before)
    assert.deepEqual(writes, [post])
    await status.waitFor({ state: 'hidden' })

    // This time only the response is lost. Both copies and all marks survive.
    fault = 'lost'
    await remove.tap()
    await confirm.tap()
    await item.getByText(/Запись может быть видна другим/).waitFor()
    await reachable(check)
    await snap(p, 'withdraw-verify')
    const remaining = before.filter((v) => v.id !== post)
    assert.deepEqual((await reader.social()).posts, remaining)
    await check.tap()
    await status.filter({ hasText: 'Запись убрана' }).waitFor()
    await item.waitFor({ state: 'detached' })
    await button(share).waitFor()
    assert.ok(
      await p
        .locator('#publication-' + neighbor)
        .evaluate(
          (el) =>
            el === document.activeElement &&
            el.getBoundingClientRect().top >= 0 &&
            el.getBoundingClientRect().bottom <=
              document.querySelector('nav')!.getBoundingClientRect().top,
        ),
    )
    await snap(p, 'withdraw-verified')
    assert.deepEqual(writes, [post, post])
    const { inspiration, gratitude, ...privatePlan } = original
    assert.deepEqual((await reader.act()).items, [privatePlan])
    const impact = (await author.read()).impact
    assert.equal(impact.starts, 0)
    assert.equal(impact.thanks, 0)
    assert.equal(impact.reactions, 0)

    // Republishing needs fresh consent and starts with empty counters.
    fault = undefined
    await tap(share)
    await p
      .getByRole('dialog', { name: 'Предпросмотр записи' })
      .getByText(title, { exact: true })
      .waitFor()
    await tap('Оставить личным')
    assert.deepEqual((await reader.social()).posts, remaining)
    await tap(share)
    await tap('Опубликовать для всех')
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
    const [fresh, ...others] = (await reader.social()).posts
    assert.equal(fresh.title, title)
    assert.notEqual(fresh.id, post)
    assert.deepEqual(others, remaining)
    assert.equal(fresh.mine, null)
    assert.deepEqual(fresh.totals, { heart: 0, clap: 0, fire: 0, strong: 0 })
    assert.deepEqual((await reader.act()).items, [privatePlan])
    const freshItem = p.locator('#publication-' + fresh.id)
    await freshItem.waitFor()
    await status.waitFor({ state: 'hidden' })
    await p.setViewportSize({ width: 320, height: 568 })
    await p.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await freshItem.getByRole('button', { name: 'Убрать', exact: true }).tap()
    const prompt = freshItem.getByRole('group', { name: 'Убрать запись «' + title + '»?' })
    await reachable(prompt.getByRole('button', { name: 'Убрать запись' }))
    await snap(p, 'withdraw-large')
    await prompt.getByRole('button', { name: 'Отмена' }).tap()
    assert.deepEqual(writes, [post, post])
    assert.deepEqual(errors, [])
    console.log(
      'OK: withdrawal deep in own posts, cancellation, lost response, private copy, counters and fresh publication',
    )
  } finally {
    await p.close()
    await server.stop()
    await db.close()
  }
}
