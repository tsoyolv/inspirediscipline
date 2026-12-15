import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Locator, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkDiscovery(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  for (const width of [375, 430, 320]) {
    const height = width === 430 ? 932 : 667
    const db = await connect('memory://')
    await initialize(db, day())
    const server = createApp(db, { links: [] }, () => day(), 'test-results/web')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const p = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5800)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const shot = (name: string) => snap(p, 'discovery-' + name + '-' + width)
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const tap = (name: string) => button(name).tap()
    const region = (name: string) => p.getByRole('region', { name, exact: true })
    const invitations = region('Приглашения в челленджи')
    const board = region('Общие челленджи')
    const search = p.getByLabel('Найти челлендж')
    const article = (name: string) => p.getByRole('article', { name, exact: true })
    const center = async (control: Locator) => {
      await control.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      assert.ok(await p.evaluate(() => scrollY > 600))
      return (await control.boundingBox())!.y
    }
    const restored = async (control: Locator, top: number) => {
      await control.waitFor()
      assert.ok(
        await control.evaluate((el) => el === document.activeElement),
        'Lost focus after returning to ' + (await control.getAttribute('id')),
      )
      const current = (await control.boundingBox())!.y
      assert.ok(Math.abs(current - top) < 4, 'Expected position ' + top + ' but got ' + current)
    }
    const following = 'Из подписок'
    const available = 'Можно вступить'
    const active = async () => {
      for (const filter of [following, available]) {
        assert.equal(await button(filter).getAttribute('aria-pressed'), 'true')
        assert.ok((await button(filter).boundingBox())!.height >= 44)
      }
    }
    const author = width === 320 ? 'А'.repeat(32) : 'Алёна'
    const title = width === 320 ? 'Лёгкая ' + 'Я'.repeat(89) : 'Лёгкая прогулка после обеда'
    const own = 'Прочитать рассказ'
    const archived = 'Утренний бег'
    const stranger = 'Выходные без телефона'
    const firstPost = 'Гулять перед сном'
    try {
      const reader = await participant(db)
      const writer = await participant(db, author)
      const other = await participant(db, 'Матвей')
      await writer.social({ type: 'follow', target: reader.id, following: false })
      await reader.social({ type: 'follow', target: other.id, following: false })
      const posts = Array.from({ length: 9 }, (_, index) => 'Практика № ' + (index + 1))
      for (const name of [...posts, firstPost]) {
        const id = (await writer.act({ type: 'create', plan: { ...plan, title: name } })).createdId!
        await writer.mark(id)
        await writer.act({ type: 'shareAchievement', id, count: 1, version: 1 })
      }
      for (let i = 1; i <= 9; i++) await writer.publish('Новая идея № ' + i)
      const latest = await writer.publish(title)
      const past = await reader.join(await writer.publish(archived))
      await reader.act({ type: 'setParticipation', id: past, version: 1, active: false })
      await other.publish(stranger)
      await reader.publish(own)
      await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      await tap('Демо')
      await tap('Открыть личный план')
      const feed = button('Лента сообщества')
      assert.equal((await feed.innerText()).trim(), 'Лента')
      const entry = (await feed.boundingBox())!
      const heading = (await p.getByRole('heading', { name: 'Сегодня', exact: true }).boundingBox())!
      assert.ok(entry.height >= 44 && entry.width >= 44)
      assert.ok(entry.y < heading.y + heading.height && entry.x >= heading.x + heading.width)
      await feed.tap()
      assert.equal(await button('Лента').getAttribute('aria-pressed'), 'true')
      await article(firstPost).waitFor()
      await button('Все приглашения · 10').waitFor()
      assert.equal(await p.getByRole('article').count(), 10)
      assert.equal(await invitations.getByRole('button').count(), 2)
      const direct = invitations.getByRole('button').filter({ hasText: title })
      await direct.waitFor()
      await shot('feed')
      const top = (await article(firstPost).boundingBox())!.y
      assert.ok(top >= 0 && top < height - 160)
      const source = (i: number) =>
        article(posts[i]).getByRole('button', { name: 'Профиль · ' + author })
      const row = source(3)
      const feedTop = await center(row)
      await row.tap()
      await region('Публичный профиль').waitFor()
      if (width === 430) {
        const post = (await writer.social()).posts.find((entry) => entry.title === posts[3])!
        await writer.social({ type: 'withdraw', post: post.id })
      } else {
        const id = (await writer.act({ type: 'create', plan: { ...plan, title: 'Новая запись' } }))
          .createdId!
        await writer.mark(id)
        await writer.act({ type: 'shareAchievement', id, count: 1, version: 1 })
      }
      await tap('Назад')
      await restored(width === 430 ? source(2) : row, feedTop)
      await shot('return-post')
      await p.evaluate(() => window.scrollTo(0, 0))
      await direct.tap()
      await p.getByRole('dialog').getByText(title, { exact: true }).waitFor()
      await tap('Закрыть')
      await tap('Мои записи')
      await region('Мои челленджи').getByText(own).waitFor()
      await tap('Лента')
      await tap('Все приглашения · 10')
      await article(title).waitFor()
      await active()
      assert.equal(await board.getByRole('article').count(), 10)
      await shot('invitations')
      await search.fill('идея')
      const details = article('Новая идея № 4').getByRole('button')
      const listTop = await center(details)
      await details.tap()
      const openProfile = button('Профиль автора · ' + author)
      await openProfile.tap()
      await region('Публичный профиль').waitFor()
      await tap('Назад')
      await openProfile.waitFor()
      assert.ok(await openProfile.evaluate((el) => document.activeElement === el))
      await tap('Закрыть')
      await restored(details, listTop)
      await shot('return-card')
      assert.equal(await search.inputValue(), 'идея')
      await active()
      await p.evaluate(() => window.scrollTo(0, 0))
      await search.fill('')
      await article(title).waitFor()
      if (width === 320) {
        await p.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })
        await shot('large')
        await active()
      }
      await tap(available)
      await article(archived).getByText('У вас в архиве').waitFor()
      assert.equal(await article(stranger).count(), 0)
      await tap(following)
      await article(stranger).waitFor()
      await tap(available)
      assert.equal(await article(archived).count(), 0)
      await article(own).waitFor()
      await tap(following)
      await search.fill('Выходные')
      await board.getByText('Ничего не нашли').waitFor()
      await tap('Снять фильтры')
      await article(stranger).waitFor()
      assert.equal(await search.inputValue(), 'Выходные')
      await tap(available)
      await tap(following)
      await tap('Сбросить поиск')
      await active()
      await search.fill('ЛЕГКАЯ')
      await article(title).waitFor()
      assert.equal(await board.getByRole('article').count(), 1)
      await tap('Условия и участники')
      if (width === 375) {
        await tap('Профиль автора · ' + author)
        await region('Публичный профиль').getByText('Вы подписаны').waitFor()
        await tap('Отписаться')
        await button('Подписаться').waitFor()
        await tap('Назад')
        await tap('Закрыть')
        await board.getByText('Ничего не нашли').waitFor()
        await active()
        assert.equal(await search.inputValue(), 'ЛЕГКАЯ')
        await tap('Сбросить поиск')
        await board.getByText('Нет челленджей из подписок').waitFor()
        await shot('empty')
        await tap('Снять фильтры')
        await article(title).getByRole('button').tap()
        await tap('Профиль автора · ' + author)
        await tap('Подписаться')
        await button('Отписаться').waitFor()
        await tap('Назад')
        await tap('Закрыть')
        await tap('Лента сообщества')
        await button('Все приглашения · 10').waitFor()
      } else if (width === 430) {
        await tap('Вступить и добавить в план')
        await p.getByRole('checkbox', { name: title, exact: true }).waitFor()
        await tap('Лента сообщества')
        await button('Все приглашения · 9').waitFor()
        assert.equal(await direct.count(), 0)
      } else {
        await tap('Закрыть')
        await writer.act({ type: 'withdrawPublic', id: latest })
        await tap('Обновить челленджи')
        await board.getByText('Ничего не нашли').waitFor()
        await shot('removed')
        await tap('Сбросить поиск')
        await tap('Лента сообщества')
        await button('Все приглашения · 9').waitFor()
        assert.equal(await direct.count(), 0)
      }
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
      server.close()
      await db.close()
    }
  }
  console.log(
    'OK: compact feed invitations, follow and availability filters, search, join and withdrawal',
  )
}
