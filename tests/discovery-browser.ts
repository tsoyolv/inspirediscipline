import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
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
      await tap('Сообщество')
      await article(firstPost).waitFor()
      await button('Все приглашения · 10').waitFor()
      assert.equal(await p.getByRole('article').count(), 10)
      assert.equal(await invitations.getByRole('button').count(), 2)
      const direct = invitations.getByRole('button').filter({ hasText: title })
      await direct.waitFor()
      await shot('feed')
      const top = (await article(firstPost).boundingBox())!.y
      assert.ok(top >= 0 && top < height - 160)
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
        await tap('Сообщество')
        await button('Все приглашения · 10').waitFor()
      } else if (width === 430) {
        await tap('Вступить и добавить в план')
        await p.getByRole('checkbox', { name: title, exact: true }).waitFor()
        await tap('Сообщество')
        await button('Все приглашения · 9').waitFor()
        assert.equal(await direct.count(), 0)
      } else {
        await tap('Закрыть')
        await writer.act({ type: 'withdrawPublic', id: latest })
        await tap('Обновить челленджи')
        await board.getByText('Ничего не нашли').waitFor()
        await shot('removed')
        await tap('Сбросить поиск')
        await tap('Сообщество')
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
