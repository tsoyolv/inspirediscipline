import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Locator, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

async function visible(control: Locator, focused = false) {
  await control.waitFor()
  assert.ok(
    await control.evaluate((el, focus) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      const nav = document.querySelector('nav')!.getBoundingClientRect()
      return (
        el.contains(hit) &&
        r.top >= 0 &&
        r.bottom <= nav.top &&
        r.height >= 44 &&
        (!focus || document.activeElement === el)
      )
    }, focused),
    'Expected visible ' + (focused ? 'focus on ' : '') + control,
  )
}

export async function checkReactions(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  await initialize(db, day())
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
  const other = 'Дневник'
  const article = (name: string) => p.getByRole('article', { name, exact: true }).last()
  const post = article(title)
  const react = (name: string, pressed?: boolean) =>
    post.getByRole('button', { name, pressed, exact: true })
  const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
  const verify = post.getByRole('button', { name: 'Обновить', exact: true })
  try {
    const viewer = await participant(db)
    const author = await participant(db, 'Маша')
    const publish = async (name: string) => {
      const id = (await author.act({ type: 'create', plan: { ...plan, title: name } })).createdId!
      await author.mark(id)
      await author.act({ type: 'shareAchievement', id, count: 1, version: 1 })
    }
    for (const name of [
      'Вечерняя прогулка',
      other,
      title,
      'Рисунок',
      'Тренировка',
      'Чтение перед сном',
      'Новая песня',
      'Чашка чая',
    ])
      await publish(name)
    const initial = (await author.social()).posts.find((v) => v.title === title)!
    const stored = async () => (await author.social()).posts.find((v) => v.id === initial.id)!
    const peers = []
    for (let i = 0; i < 11; i++) peers.push(await participant(db, 'Читатель ' + i))
    const profile = await author.social(undefined, viewer.id)
    let fault: 'lost' | 'offline' | undefined
    const writes: (string | null)[] = []
    await p.route('**/api/community?*', async (route) => {
      const req = route.request()
      const write = req.method() === 'POST' && req.postDataJSON().type === 'react'
      if (write) writes.push(req.postDataJSON().reaction)
      if (fault === 'offline') return route.abort('failed')
      if (!write || fault !== 'lost') return route.continue()
      await route.fetch()
      await route.abort('failed')
    })
    await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
    await tap('Демо')
    await tap('Открыть личный план')
    await tap('Лента сообщества')
    await react('Браво').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    assert.ok(await p.evaluate(() => scrollY > 1000))
    fault = 'lost'
    await react('Браво').tap()
    await post.getByText(/сохранилась ли реакция «Браво»/).waitFor()
    await visible(verify)
    assert.equal(await react('Браво').count(), 0)
    await snap(p, 'reaction-verify')
    assert.deepEqual(await stored(), { ...initial, totals: { ...initial.totals, clap: 1 } })
    // A new post with the same title must not take over the pending reaction.
    await publish(title)
    await verify.tap()
    await visible(react('Браво', true), true)
    assert.equal(await react('Браво').locator('b').innerText(), '1')
    assert.deepEqual(writes, ['clap'])
    await snap(p, 'reaction-checked')

    fault = 'offline'
    await react('Огонь').tap()
    await visible(verify)
    await verify.tap()
    await post.getByText(/Проверить пока не удалось/).waitFor()
    await article(other).getByRole('button', { name: 'Так держать' }).tap()
    await article(other).getByRole('alert').waitFor()
    assert.equal(await p.getByRole('alert').count(), 2)
    fault = undefined
    await verify.tap()
    await visible(react('Огонь', false), true)
    await react('Браво', true).waitFor()
    assert.equal(await p.getByRole('alert').count(), 0)
    assert.deepEqual(writes, ['clap', 'fire', 'strong'])
    assert.equal((await stored()).totals.clap, 1)

    // Exercise two-digit totals in the smallest layout at large text sizes.
    for (const peer of peers) {
      await peer.social({ type: 'react', post: initial.id, reaction: 'heart' })
    }
    await p.setViewportSize({ width: 320, height: 568 })
    await p.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    fault = 'lost'
    await react('Поддерживаю').tap()
    await visible(verify)
    await verify.tap()
    await visible(react('Поддерживаю', true), true)
    const group = post.getByRole('group', { name: 'Поддержать автора' })
    await group.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    assert.equal(await react('Поддерживаю').locator('b').innerText(), '12')
    assert.ok(
      await group.evaluate((el) =>
        [...el.querySelectorAll('button')].every(
          (b) => b.scrollWidth <= b.clientWidth && b.clientHeight >= 42 && b.clientWidth >= 100,
        ),
      ),
    )
    await snap(p, 'reaction-large')
    assert.deepEqual(await stored(), { ...initial, totals: { ...initial.totals, heart: 12 } })
    await react('Поддерживаю', true).tap()
    await post.getByText(/снята ли реакция «Поддерживаю»/).waitFor()
    await visible(verify)
    await verify.tap()
    await visible(react('Поддерживаю', false), true)
    assert.deepEqual(await stored(), { ...initial, totals: { ...initial.totals, heart: 11 } })
    assert.deepEqual(await author.social(undefined, viewer.id), profile)

    // A profile also allows reactions. If the author removes the post, a
    // refresh should return to a nearby action without reacting to it.
    fault = undefined
    await p.evaluate(() => {
      document.documentElement.style.fontSize = ''
    })
    await post.getByRole('button', { name: 'Профиль · Маша' }).tap()
    await p.getByRole('region', { name: 'Публичный профиль' }).waitFor()
    await tap('Отписаться')
    await tap('Подтвердить отписку')
    await p.getByRole('button', { name: 'Подписаться', exact: true }).waitFor()
    await react('Браво').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await author.social({ type: 'withdraw', post: initial.id })
    await react('Браво').tap()
    await post.getByText(/Запись уже удалена/).waitFor()
    await visible(verify)
    await verify.tap()
    await post.getByRole('alert').waitFor({ state: 'hidden' })
    await visible(article(other).getByRole('button', { name: 'Поддерживаю', pressed: false }), true)
    assert.equal(await p.getByRole('article', { name: title, exact: true }).count(), 1)
    assert.deepEqual(writes, ['clap', 'fire', 'strong', 'heart', null, 'clap'])
    assert.deepEqual(errors, [])
    console.log(
      'OK: reactions deep in the feed, lost replies, namesakes, private totals, 200% zoom and removal from a public profile',
    )
  } finally {
    await p.close()
    await server.stop()
    await db.close()
  }
}
