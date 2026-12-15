import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkWelcome(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const origin = 'http://discipline.localhost'
  for (const width of [375, 390, 430, 320, 1280]) {
    const db = await connect('memory://')
    await initialize(db, day())
    const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => day(), 'test-results/web')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const p = await browser.newPage({
      viewport: { width, height: width === 430 || width === 1280 ? 932 : 667 },
      hasTouch: true,
      isMobile: width < 900,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5800)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const tap = (name: string) => button(name).tap()
    const start = p.getByRole('region', { name: 'Начать вместе' })
    const example = start.getByRole('article', { name: 'Пример друга' })
    const invitation = start.getByRole('article', { name: 'Челлендж друга' })
    const dialog = p.getByRole('dialog')
    const author = width === 320 ? 'Анна'.padEnd(32, 'ю') : 'Олег'
    const guest = width === 320 ? 'Аркадий'.padEnd(32, 'и') : 'Лена'
    const title = width === 320 ? 'Ч'.repeat(96) : 'Читать 10 минут'
    const challenge = width === 320 ? 'Г'.repeat(96) : 'Прогулка перед сном'
    const shot = async (name: string) => {
      await snap(p, 'welcome-' + name + '-' + width)
      const wide = await p.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            '.welcome,.welcome-header,.hero-copy,.welcome-community,.welcome-example,.welcome-friend',
          ),
        )
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.className),
      )
      assert.deepEqual(wide, [])
    }
    try {
      const host = await participant(db)
      await host.act({
        type: 'rename',
        name: author,
        previous: 'Мой профиль',
        avatar: { previous: null, value: 'sun' },
      })
      const privateTitle = 'Только у владельца'
      const habit = (await host.act({ type: 'create', plan: { ...plan, title } })).createdId!
      await host.mark(habit)
      await host.act({ type: 'create', plan: { ...plan, title: privateTitle } })
      const publish = async () => {
        await host.act({ type: 'shareAchievement', id: habit, count: 1, version: 1 })
        await host.publish(challenge)
      }
      if (width !== 375) await publish()
      const ticket = await issue(db, [origin + '/'], { name: guest })
      await p.route(origin + '/**', async (route) => {
        const response = await route.fetch({
          url: route.request().url().replace(origin, url),
          headers: { ...route.request().headers(), 'if-none-match': '' },
        })
        await route.fulfill({ response })
      })
      await p.goto(ticket.links[0]).catch(() => {
        throw new Error('Не удалось открыть тестовое приглашение')
      })
      const inviter = button('Профиль · ' + author)
      await inviter.getByText('Кто вас пригласил').waitFor()
      await inviter.getByText('Владелец Mac · Вы уже друзья').waitFor()
      assert.equal(new URL(p.url()).hash, '')
      assert.equal(await button('Демо').count(), 0)
      assert.ok(!(await p.locator('main').innerText()).includes(privateTitle))
      assert.equal(await p.getByRole('checkbox').count(), 0)
      const privacy = start.getByText(/Всем видны ваше имя, аватар и номер профиля/)
      await privacy.waitFor()
      await p.evaluate(() => document.fonts.ready)
      const checkActions = async () => {
        const bottom = await p.locator('nav').evaluate((el) => el.getBoundingClientRect().top)
        for (const element of [
          button('Добавить привычку'),
          button('Добавить задачу'),
          button('Открыть ленту'),
          inviter,
          privacy,
        ]) {
          const box = await element.boundingBox()
          assert.ok(box && box.y >= 0 && box.y + box.height <= bottom, element + ' ' + width)
        }
      }
      if (width < 900) await checkActions()
      await shot('first')
      if (width === 390) {
        const week = p.getByRole('region', { name: 'Неделя' })
        assert.equal(await week.count(), 0)
        const picker = p.getByLabel('Выбрать дату')
        await picker.fill(day(1))
        await week.waitFor()
        await picker.fill(day())
        await start.waitFor()
        await tap('Добавить задачу')
        assert.equal(await p.getByLabel('Срок').inputValue(), day())
        const title = 'Личная встреча в парке'
        await p.getByLabel('Название').fill(title)
        await tap('Создать задачу')
        await p.getByRole('checkbox', { name: title, checked: false }).tap()
        await p.getByRole('checkbox', { name: title, checked: true }).waitFor()
        await week.waitFor()
        await button('Задачи').waitFor()
        assert.equal(await start.count(), 0)
        assert.ok(!JSON.stringify(await host.social(undefined, ticket.profile.id)).includes(title))
        assert.deepEqual(errors, [])
        continue
      }
      if (width === 375) {
        await p.evaluate(() => {
          document.documentElement.style.setProperty('--safe-top', '47px')
          document.documentElement.style.setProperty('--safe-bottom', '34px')
        })
        await shot('insets')
        await checkActions()
        await p.evaluate(() => {
          document.documentElement.style.removeProperty('--safe-top')
          document.documentElement.style.removeProperty('--safe-bottom')
        })
        assert.equal(await start.getByRole('article').count(), 0)
        await tap('Найти общий челлендж')
        await p.getByText('Пока нет общих челленджей').waitFor()
        await tap('Сегодня')
        await publish()
        await p.evaluate(() => window.dispatchEvent(new Event('online')))
      }
      await example.getByText(title, { exact: true }).waitFor()
      await example.getByText(author + ' · 1 выполнение', { exact: true }).waitFor()
      await invitation.getByText(challenge, { exact: true }).waitFor()
      await start.scrollIntoViewIfNeeded()
      await shot('ideas')
      if (width === 320) {
        await p.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })
        await example.scrollIntoViewIfNeeded()
        await shot('large')
        await p.evaluate(() => {
          document.documentElement.style.fontSize = ''
        })
      }
      await tap('Профиль · ' + author)
      const profile = p.getByRole('region', { name: 'Публичный профиль' })
      await profile.getByText('Вы друзья').waitFor()
      if (width === 375) {
        await tap('Отписаться')
        await tap('Подтвердить отписку')
        await button('Подписаться').waitFor()
        await tap('Назад')
        await button('Найти общий челлендж').waitFor()
        assert.equal(await start.getByRole('article').count(), 0)
        assert.equal(await button('Профиль · ' + author).count(), 0)
        await tap('Открыть ленту')
        await tap('Люди')
        await tap('Подписаться')
        await button('Отписаться').waitFor()
        await tap('Сегодня')
        await start.getByText('Владелец Mac · Вы уже друзья').waitFor()
      } else await tap('Назад')
      await tap('Открыть ленту')
      await p.getByRole('region', { name: 'Достижения' }).getByText(title, { exact: true }).waitFor()
      await tap('Сегодня')
      await tap('Хочу так же')
      assert.equal(await p.getByLabel('Название').inputValue(), title)
      assert.ok(!(await p.getByLabel('Учесть мой старт у автора').isChecked()))
      await tap('Закрыть')
      await start.waitFor()
      if (width === 430) {
        await tap('Условия и участники')
        await dialog.getByText(challenge, { exact: true }).waitFor()
        await dialog.getByText(/Участие, имя и номер профиля/).waitFor()
        await tap('Вступить и добавить в план')
      } else {
        await tap('Хочу так же')
        await p.getByLabel('Название').fill('Читать перед сном')
        if (width === 320)
          await host.social({ type: 'withdraw', post: (await host.social()).posts[0].id })
        await tap('Создать привычку')
      }
      const name = width === 430 ? challenge : 'Читать перед сном'
      await p.getByRole('checkbox', { name, checked: false }).tap()
      await p.getByRole('checkbox', { name, checked: true }).waitFor()
      await p.reload()
      await p.getByRole('checkbox', { name, checked: true }).waitFor()
      assert.equal(await start.count(), 0)
      assert.equal((await host.read()).impact.starts, 0)
      assert.equal((await host.read()).impact.participants, width === 430 ? 1 : 0)
      assert.deepEqual(errors, [])
    } finally {
      await p.unrouteAll({ behavior: 'wait' })
      await p.close()
      await server.stop()
      await db.close()
    }
  }
  console.log(
    'OK: invite to first habit, live friend suggestions, unfollow, consent, removed post and public challenge',
  )
}
