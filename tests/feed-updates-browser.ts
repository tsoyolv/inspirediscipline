import { type Browser, type Page, type Locator } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { connect, initialize } from '../server/db.js'
import { issue } from '../server/access.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkFeedUpdates(
  browser: Browser,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const db = await connect('memory://')
  await initialize(db, day())
  const origin = 'http://discipline.localhost'
  const srv = createApp(db, { phone: { address: '127.0.0.1' } }, () => day(), 'test-results/web')
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  const url = 'http://127.0.0.1:' + (srv.address() as AddressInfo).port
  const pages: Page[] = []
  const errors: string[] = []
  try {
    const author = await participant(db)
    const reader = await participant(db, 'Анна')
    const outside = await participant(db, 'Илья')
    const publish = async (title: string) => {
      const id = (await author.act({ type: 'create', plan: { ...plan, title } })).createdId!
      await author.mark(id)
      await author.act({ type: 'shareAchievement', id, count: 1, version: 1 })
    }
    const title = 'Утренняя прогулка'
    for (const name of [
      'Музыка',
      'Скетч',
      title,
      'Практика речи',
      'Найти созвездие',
      'План на завтра',
      'Записать три радости',
      'Испанский',
      'Читать перед сном',
    ])
      await publish(name)
    const phone = async (owner: typeof author.id) => {
      const ticket = await issue(db, [origin + '/'], { owner })
      const p = await browser.newPage({
        viewport: { width: 375, height: 667 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
      })
      pages.push(p)
      p.setDefaultTimeout(5200)
      await p.clock.install()
      p.on('pageerror', (e) => errors.push(e.message))
      await p.route(origin + '/**', async (route) => {
        const req = route.request()
        const response = await route.fetch({
          url: req.url().replace(origin, url),
          headers: { ...req.headers(), 'if-none-match': '' },
        })
        await route.fulfill({ response })
      })
      await p.goto(ticket.links[0]).catch(() => {
        throw Error('Не удалось открыть тестового участника')
      })
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const tap = (name: string) => button(name).tap()
      await tap('Лента сообщества')
      await button('Попросить поддержки').waitFor()
      await p.evaluate(() => document.fonts.ready)
      const read = () => p.evaluate(() => window.dispatchEvent(new Event('focus')))
      return { p, tap, button, read }
    }
    const me = await phone(author.id)
    const { p, read, tap, button } = await phone(reader.id)
    const ask = async () => {
      await me.tap('Попросить поддержки')
      await me.p.getByLabel('Кого попросить').selectOption(reader.id)
      await me.tap('Отправить другу')
      await me.button('Убрать просьбу').waitFor()
    }
    const focus = p
      .getByRole('article', { name: title, exact: true })
      .last()
      .getByRole('button', { name: 'Браво' })
    const settle = () =>
      p.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
    await focus.evaluate((el) => {
      el.scrollIntoView({ block: 'center' })
      el.focus({ preventScroll: true })
    })
    await settle()
    const pos = async () => Math.round((await focus.boundingBox())!.y)
    const top = await pos()
    const invite = 'Зарядка без спешки'
    await ask()
    await author.publish(invite)
    await publish(title)
    // Refresh on the actual 30-second timer. The two endpoints may finish
    // in either order. The new post has the same title as the one being read.
    await p.clock.fastForward(31000)
    await p.getByText(invite, { exact: true }).waitFor()
    await button('Я рядом').waitFor()
    await p.locator('.post').nth(9).waitFor()
    const hint = p.locator('.feed-update button')
    const visible = async (control: Locator) => {
      await control.waitFor()
      assert.ok(
        await control.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const bar = document.querySelector('nav')!.getBoundingClientRect()
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          return (
            r.top >= 0 &&
            r.bottom <= bar.top &&
            el.contains(hit) &&
            r.height >= 44 &&
            el.scrollWidth <= el.clientWidth
          )
        }),
        'Control outside reading area: ' + control,
      )
    }
    const unchanged = async (y: number) => {
      await settle()
      const current = await pos()
      assert.ok(Math.abs(current - y) < 3, 'Expected ' + y + ', got ' + current)
      assert.ok(await focus.evaluate((el) => document.activeElement === el))
      await visible(focus)
    }
    const center = async () => {
      await focus.evaluate((el) => {
        el.scrollIntoView({ block: 'center' })
        el.focus({ preventScroll: true })
      })
      await settle()
      return pos()
    }
    const nowReading = async (target: Locator) => {
      await target.waitFor()
      assert.ok(
        await target.evaluate(
          (el) =>
            el === document.activeElement &&
            el.getBoundingClientRect().top >= 0 &&
            el.getBoundingClientRect().top < 80,
        ),
        'Lost the target after jumping to ' + target,
      )
    }
    const combined = 'Просьба друга и другие новости'
    await visible(button(combined))
    await unchanged(top)
    assert.ok(!(await hint.innerText()).includes('Анна'))
    await snap(p, 'feed-news')
    await tap(combined)
    await nowReading(p.getByRole('article', { name: 'Просьба друга' }))
    assert.equal(await hint.count(), 0)
    assert.equal((await author.social()).support!.requests[0].reply, null)
    await visible(button('Я рядом'))
    await snap(p, 'feed-request')

    // The sender is also reading an older post. A reply is private and
    // navigating to it must not press the neighbouring withdrawal action.
    const senderPost = me.p.getByRole('article', { name: 'Скетч', exact: true })
    await senderPost.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const y = (await senderPost.boundingBox())!.y
    await tap('Я рядом')
    await p.getByRole('button', { name: 'Я рядом', pressed: true }).waitFor()
    await me.read()
    await visible(me.button('Ответ друга'))
    assert.ok(Math.abs((await senderPost.boundingBox())!.y - y) < 3)
    await me.tap('Ответ друга')
    await nowReading(me.p.getByRole('article', { name: 'Моя просьба' }))
    await me.p.getByText('Ответ друга · Я рядом').waitFor()
    assert.equal((await outside.social()).support?.requests.length, 0)
    assert.equal((await outside.social(undefined, author.id)).support, undefined)
    await me.tap('Убрать просьбу')
    await me.button('Попросить поддержки').waitFor()
    await read()
    await button('Я рядом').waitFor({ state: 'hidden' })

    // Withdrawal, including the hint, is reflected even without user action.
    const second = await center()
    await ask()
    await read()
    await visible(button('Просьба друга'))
    await unchanged(second)
    await me.tap('Убрать просьбу')
    await me.button('Попросить поддержки').waitFor()
    await read()
    await hint.waitFor({ state: 'hidden' })
    assert.equal(await p.getByText(/пригодится поддержка/).count(), 0)
    await unchanged(second)

    // The invitation changes in place even if its card stays the same size.
    const challenge = 'Вечер без экрана'
    await author.publish(challenge)
    await read()
    await visible(button('Новый челлендж'))
    await unchanged(second)
    await snap(p, 'feed-challenge')
    await tap('Новый челлендж')
    const direct = p
      .getByRole('region', { name: 'Приглашения в челленджи' })
      .getByRole('button')
      .filter({ hasText: challenge })
    await nowReading(direct)
    await direct.tap()
    await p.getByRole('dialog').getByText(challenge, { exact: true }).waitFor()
    await tap('Закрыть')
    assert.equal((await reader.act()).items.length, 0)

    // Ordinary reactions do not announce a new achievement. A genuine post
    // does, and the hint disappears when the reader scrolls to it manually.
    const third = await center()
    const latest = (await author.social()).posts[0]
    await outside.social({ type: 'react', post: latest.id, reaction: 'fire' })
    await read()
    await p
      .locator('.post')
      .first()
      .getByRole('button', { name: 'Огонь' })
      .locator('b')
      .getByText('1')
      .waitFor()
    assert.equal(await hint.count(), 0)
    await unchanged(third)
    await publish('Практика игры на гитаре')
    await read()
    await visible(button('Новая запись'))
    await unchanged(third)
    await p.evaluate(() => scrollTo(0, 0))
    await hint.waitFor({ state: 'hidden' })
    await p.setViewportSize({ width: 320, height: 568 })
    await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    const large = await center()
    await publish(title)
    await read()
    const next = button('Новая запись')
    await next.waitFor()
    await unchanged(large)
    await next.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await visible(next)
    await snap(p, 'feed-news-large')
    await next.tap()
    await nowReading(p.getByRole('article', { name: title, exact: true }).first())
    assert.equal(await hint.count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      'OK: long feed on two phones, simultaneous updates, private support and withdrawal, challenge and post jumps, zoom and same-title scroll anchoring',
    )
  } finally {
    for (const p of pages) {
      await p.unrouteAll({ behavior: 'wait' })
      await p.close()
    }
    await srv.stop()
    await db.close()
  }
}
