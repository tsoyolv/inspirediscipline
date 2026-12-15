import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { authorize, issue, login } from '../server/access.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { daily } from '../shared/model.js'

export async function checkMembers(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const day = '2026-12-15'
  const db = await connect('memory://')
  await initialize(db, day)
  const server = createApp(db, { links: [] }, () => day, 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const name = '👩🏽‍💻'.padEnd(32, 'я')
  const errors: string[] = []
  try {
    const makeMember = async () => {
      const ticket = await issue(db, [url + '/'], { name })
      return login(db, { token: new URL(ticket.links[0]).hash.slice(8) })
    }
    const member = await makeMember()
    await makeMember()
    const shortId = member.owner.slice(-8)
    const access = authorize('Bearer ' + member.token, member.owner)
    for (let i = 1; i <= 3; i++) {
      const plan = {
        title: ('Прогулка ' + i).padEnd(96, 'Ш'),
        icon: 'walk',
        area: 'health',
        kind: 'habit',
        time: '',
        date: day,
        days: daily,
        points: 3,
      }
      const draft = await execute(db, day, access, {
        type: 'draft',
        spec: { plan, description: 'По пути домой', target: 2 },
      })
      await execute(db, day, access, { type: 'publishPublic', id: draft.createdId, version: 1 })
    }
    for (const width of [320, 430]) {
      const p = await browser.newPage({
        viewport: { width, height: width === 320 ? 650 : 932 },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(5500)
      p.on('pageerror', (e) => errors.push(e.message))
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const tap = (name: string) => button(name).tap()
      try {
        await p.goto(url)
        await tap('Демо')
        await tap('Открыть личный план')
        await tap('Лента сообщества')
        await tap('Люди')
        const search = p.getByLabel('Найти человека')
        const profile = button('Профиль · ' + name)
        await search.waitFor()
        assert.equal(await profile.count(), 2)
        await search.fill(shortId)
        assert.equal(await profile.count(), 1)
        await p.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })
        await snap(p, 'members-large-' + width)
        await p.route('**/api/community?*author=*', (route) => route.abort(), { times: 1 })
        await profile.tap()
        const card = p.getByRole('region', { name: 'Публичный профиль' })
        await p
          .getByRole('alert')
          .getByText(/Нет связи/)
          .waitFor()
        assert.equal(await card.count(), 0)
        await tap('Обновить')
        await card.getByText(shortId).waitFor()
        assert.equal(await card.locator('.initial').textContent(), '👩🏽‍💻')
        await snap(p, 'member-large-' + width)
        const counts = card.locator('dd')
        assert.deepEqual(await counts.allTextContents(), ['1', '1', '1'])
        await tap('Отписаться')
        await p.getByRole('dialog').getByText(new RegExp(shortId)).waitFor()
        await snap(p, 'member-unfollow-' + width)
        await tap('Подтвердить отписку')
        await button('Подписаться').waitFor()
        assert.deepEqual(await counts.allTextContents(), ['0', '1', '0'])
        await tap('Подписаться')
        await card.getByText('Вы друзья').waitFor()
        assert.deepEqual(await counts.allTextContents(), ['1', '1', '1'])
        const created = p.getByRole('region', { name: 'Созданные челленджи' })
        const challenges = created.getByRole('button', { name: /Прогулка/ })
        assert.equal(await challenges.count(), 2)
        await tap('Показать ещё · 1')
        assert.equal(await challenges.count(), 3)
        await tap('Свернуть')
        await challenges.first().tap()
        const dialog = p.getByRole('dialog')
        await dialog.getByText('По пути домой').waitFor()
        await snap(p, 'member-details-large-' + width)
        assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
        await tap('Закрыть')
        await tap('Назад')
        await search.waitFor()
        assert.equal(await search.inputValue(), shortId)
        assert.ok(await profile.evaluate((el) => document.activeElement === el))
        await tap('Мой профиль')
        await tap('Выбрать аватар')
        await tap('Книга')
        assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
        await snap(p, 'avatar-options-large-' + width)
        await tap('Закрыть')
        await tap('Лента')
        await tap('Попросить поддержки')
        const choose = p.getByLabel('Кого попросить')
        await choose.selectOption(member.owner)
        const support = p.getByRole('region', { name: 'Поддержка друзей' })
        await support.getByText('Получатель · ' + name + ' · ' + shortId).waitFor()
        await choose.scrollIntoViewIfNeeded()
        await snap(p, 'support-large-' + width)
        assert.ok(await support.evaluate((el) => el.scrollWidth <= el.clientWidth))
        // Lose just the response after the Mac has stored the private request.
        await p.route('**/api/community?*', async (route) => {
          if (route.request().method() !== 'POST') return route.continue()
          await route.fetch()
          await route.abort()
        })
        await tap('Отправить другу')
        await p
          .getByRole('alert')
          .getByText(/Нет связи/)
          .waitFor()
        await p.unroute('**/api/community?*')
        await tap('Обновить')
        const sent = support.getByRole('article', { name: 'Моя просьба' })
        await sent.getByText('Ваша просьба · ' + shortId).waitFor()
        assert.equal(await sent.count(), 1)
        await tap('Убрать просьбу')
        await sent.waitFor({ state: 'hidden' })
      } finally {
        await p.close()
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: namesakes, public profile retry, live connection counts, large text, avatars and challenge links',
    )
  } finally {
    await server.stop()
    await db.close()
  }
}
