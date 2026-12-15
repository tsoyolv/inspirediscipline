import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Locator, Page } from 'playwright-core'
import { issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { istanbulDate } from '../shared/model.js'
import { day, participant, plan } from './discipline-fixture.js'

async function visible(control: Locator) {
  await control.waitFor()
  assert.ok(
    await control.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const bar = document.querySelector('nav')!.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return el.contains(hit) && r.top >= 0 && r.bottom <= bar.top && el.scrollWidth <= el.clientWidth
    }),
    'Expected a visible control above navigation: ' + control,
  )
}

export async function checkSupport(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  let date = day()
  const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => date, 'test-results/web')
  const origin = 'http://discipline.localhost'
  const pages: Page[] = []
  const errors: string[] = []
  const secret = 'Личный дневник сна'
  try {
    await initialize(db, date)
    const owner = await participant(db)
    const id = (await owner.act({ type: 'create', plan: { ...plan, title: secret } })).createdId!
    await owner.mark(id, -4)
    const outside = await participant(db, 'Нина')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    async function phone(writer: boolean) {
      const ticket = await issue(
        db,
        [origin + '/'],
        writer
          ? { owner: 'personal' }
          : {
              name: 'Маша',
              creationId: '4c9f39fb-6752-4c4a-9e03-6c8c16043821',
            },
      )
      const p = await browser.newPage({
        viewport: writer ? { width: 375, height: 667 } : { width: 430, height: 900 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
      })
      pages.push(p)
      p.setDefaultTimeout(5200)
      p.on('pageerror', (e) => errors.push(e.message))
      await p.clock.install({ time: new Date(istanbulDate() + 'T20:55:00Z') })
      const network: { fault?: 'lost' | 'offline'; writes: string[] } = { writes: [] }
      await p.route(origin + '/**', async (route) => {
        const req = route.request()
        const write = req.url().includes('/api/community?') && req.method() === 'POST'
        if (write) network.writes.push(req.postDataJSON().type)
        if (network.fault === 'offline') return route.abort('failed')
        const response = await route.fetch({
          url: req.url().replace(origin, url),
          headers: { ...req.headers(), 'if-none-match': '' },
        })
        if (write && network.fault === 'lost') return route.abort('failed')
        if (!writer && req.url().includes('/api/community?')) {
          assert.ok(!(await response.text()).includes(secret))
        }
        await route.fulfill({ response })
      })
      await p.goto(ticket.links[0]).catch(() => {
        throw Error('Не удалось открыть тестовый профиль')
      })
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const tap = (name: string) => button(name).tap()
      if (writer) {
        await tap('Демо')
        await tap('Открыть личный план')
        await tap('Прогресс')
        await tap('Поддержка друзей')
      } else await tap('Лента сообщества')
      await button('Попросить поддержки').waitFor()
      const support = p.getByRole('region', { name: 'Поддержка друзей' })
      const verify = async (text: string) => {
        const alert = support.getByRole('alert').filter({ hasText: text })
        await visible(alert.getByRole('button', { name: 'Обновить' }))
        assert.ok(await alert.evaluate((el) => el.scrollWidth <= el.clientWidth))
      }
      return { p, tap, button, network, support, verify, id: ticket.profile.id }
    }

    const friend = await phone(false)
    const me = await phone(true)
    const before = await outside.social()
    const profile = await outside.social(undefined, owner.id)
    const sent = me.support.getByRole('article', { name: 'Моя просьба' })
    const received = friend.support.getByRole('article', { name: 'Просьба друга' })
    const send = async () => {
      await me.tap('Попросить поддержки')
      await me.p.getByLabel('Кого попросить').selectOption(friend.id)
      await me.tap('Отправить другу')
    }
    // At 200% the top of the feed is more than a viewport away from Send.
    await me.p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    me.network.fault = 'lost'
    await send()
    await me.verify('дошла ли просьба')
    assert.equal(await me.button('Отправить другу').count(), 0)
    await snap(me.p, 'support-verify-large')
    await friend.tap('Обновить сообщество')
    await received.waitFor()
    assert.ok(!(await received.innerText()).includes(secret))
    // A read after a failed POST must never send a reply on the user's behalf.
    friend.network.fault = 'offline'
    await friend.tap('Я рядом')
    await friend.verify('дошёл ли ответ')
    await friend.tap('Обновить')
    await friend.verify('Проверить пока не удалось')
    assert.equal((await owner.social()).support!.requests[0].reply, null)
    friend.network.fault = undefined
    await friend.tap('Обновить')
    await received.getByRole('button', { name: 'Я рядом', pressed: false }).waitFor()
    assert.deepEqual(friend.network.writes, ['replySupport'])
    friend.network.fault = 'lost'
    await friend.tap('Верю в тебя')
    await friend.verify('дошёл ли ответ')
    await snap(friend.p, 'support-verify-reply')
    await friend.tap('Обновить')
    await received.getByRole('button', { name: 'Верю в тебя', pressed: true }).waitFor()
    await me.tap('Обновить')
    await visible(sent.getByText('Ответ друга · Верю в тебя'))
    await snap(me.p, 'support-verified-large')
    assert.deepEqual(me.network.writes, ['askSupport'])
    assert.deepEqual(await outside.social(), before)
    assert.deepEqual(await outside.social(undefined, owner.id), profile)

    await friend.tap('Верю в тебя')
    await friend.verify('удалён ли ответ')
    await friend.tap('Обновить')
    await received.getByRole('button', { name: 'Верю в тебя', pressed: false }).waitFor()
    await me.tap('Убрать просьбу')
    await me.verify('удалена ли просьба')
    await me.tap('Обновить')
    await visible(me.button('Попросить поддержки'))
    await friend.tap('Обновить сообщество')
    await received.waitFor({ state: 'hidden' })
    assert.equal((await owner.social()).support!.requests.length, 0)

    me.network.fault = friend.network.fault = undefined
    await send()
    await sent.waitFor()
    await friend.tap('Обновить сообщество')
    await friend.tap('Обнимаю')
    await received.getByRole('button', { name: 'Обнимаю', pressed: true }).waitFor()
    await me.tap('Обновить сообщество')
    await sent.getByText('Ответ друга · Обнимаю').waitFor()
    // The local midnight deadline applies even if the server is unreachable.
    date = day(1)
    for (const phone of [me, friend]) {
      phone.network.fault = 'offline'
      await phone.p.clock.fastForward(302000)
      await phone.p.getByText(/Сервер недоступен/).waitFor()
      await phone.support.waitFor({ state: 'hidden' })
      assert.ok(!(await phone.p.locator('body').innerText()).includes('Мне сегодня пригодится'))
      phone.network.fault = undefined
      await phone.p.evaluate(() => window.dispatchEvent(new Event('online')))
      await phone.button('Попросить поддержки').waitFor()
      assert.equal(await phone.support.getByRole('article').count(), 0)
    }
    assert.deepEqual(me.network.writes, ['askSupport', 'closeSupport', 'askSupport'])
    assert.deepEqual(friend.network.writes, Array(4).fill('replySupport'))
    assert.deepEqual(errors, [])
    console.log(
      'OK: private support on two phones, failed delivery, lost responses, withdrawal, third-party privacy and offline midnight',
    )
  } finally {
    for (const page of pages) await page.close()
    await server.stop()
    await db.close()
  }
}
