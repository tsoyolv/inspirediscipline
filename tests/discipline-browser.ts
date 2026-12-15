import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant } from './discipline-fixture.js'

export async function checkDiscipline(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  await initialize(db, day())
  const server = createApp(db, { links: [] }, () => day(), 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const errors: string[] = []
  try {
    const host = await participant(db)
    const friend = await participant(db, 'Катя')
    const name = 'Андрей'.padEnd(32, 'я')
    const member = await participant(db, name)
    await member.social({ type: 'follow', target: 'personal', following: false })
    const plan = await host.publish('Зарядка')
    await friend.mark(await friend.join(plan))
    const item = await member.join(plan)
    for (const n of [-2, -1, 0]) await member.mark(item, n)
    const own = await host.join(await friend.publish())
    await host.mark(own, -1)
    await host.mark(own)
    for (const user of [friend, member]) await user.read({ visible: true, version: 1 })
    for (const width of [375, 320, 430]) {
      const p = await browser.newPage({
        viewport: { width, height: width === 430 ? 932 : 667 },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(5500)
      p.on('pageerror', (e) => errors.push(e.message))
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const tap = (name: string) => button(name).tap()
      const score = p.getByRole('region', { name: 'Моя дисциплина' })
      const friends = p.getByRole('list', { name: 'Рейтинг друзей' })
      const everyone = p.getByRole('list', { name: 'Общий рейтинг' })
      try {
        await p.goto(url)
        await tap('Прогресс')
        assert.equal(await button('Рейтинг').count(), 0)
        await tap('Демо')
        await tap('Открыть личный план')
        await tap('Прогресс')
        await tap('Рейтинг')
        await score.getByText('Вы скрыты').waitFor()
        await score.getByText('2 дня').waitFor()
        await friends.getByText('Катя').waitFor()
        assert.equal(await friends.getByRole('listitem').count(), 1)
        await snap(p, 'rank-private-' + width)
        await tap('Войти в рейтинг')
        await p.locator('.rank-consent h3:focus').waitFor()
        await snap(p, 'rank-preview-' + width)
        await tap('Остаться скрытым')
        await p.locator('.rank-status .primary:focus').waitFor()
        assert.equal((await host.read()).me.visible, false)
        await tap('Войти в рейтинг')
        let writes = 0
        if (width === 375)
          await p.route('**/api/discipline?*', async (route) => {
            if (route.request().method() === 'POST' && ++writes === 1) {
              await route.fetch()
              return route.abort()
            }
            return route.continue()
          })
        await tap('Показывать мой результат')
        if (width === 375) {
          await p
            .getByRole('alert')
            .getByText(/проверить участие/)
            .waitFor()
          assert.equal(await score.count(), 0)
          assert.equal((await host.read()).me.visible, true)
          await tap('Обновить')
        }
        await score.getByText('1 место').waitFor()
        if (width === 375) assert.equal(writes, 1)
        assert.equal(await friends.getByRole('listitem').count(), 2)
        await tap('Все')
        await score.getByText('2 место').waitFor()
        assert.equal(await everyone.getByRole('listitem').count(), 3)
        await snap(p, 'rank-list-' + width)
        await everyone.getByText(name).tap()
        await p.getByRole('region', { name: 'Публичный профиль' }).getByText(name).waitFor()
        await tap('Назад')
        await everyone.getByText('Катя').waitFor()
        assert.ok(
          await everyone
            .getByText(name)
            .evaluate((el) => el.closest('button') === document.activeElement),
        )
        await score.locator('summary').tap()
        await score.getByText(/Десять отметок/).waitFor()
        await score.locator('summary').tap()
        if (width === 320) {
          await p.evaluate(() => {
            document.documentElement.style.fontSize = '200%'
          })
          await everyone.getByText(name).scrollIntoViewIfNeeded()
          await snap(p, 'rank-large-' + width)
        }
        await tap('Скрыть из рейтинга')
        await score.getByText('Вы скрыты').waitFor()
        assert.ok(!(await friend.read()).people.some((row) => row.id === host.id))
        await tap('Влияние')
        const influence = p.getByRole('region', { name: 'Моё влияние' })
        await influence.getByText('2', { exact: true }).waitFor()
        await snap(p, 'impact-' + width)
        await tap('Мои привычки')
        assert.equal(await button('Привычки').getAttribute('aria-pressed'), 'true')
        await tap('Лента сообщества')
        await tap('Люди')
        await tap('Рейтинг дисциплины')
        await friends.getByText('Катя').waitFor()
        if (width === 430) {
          const previous = (await friend.read()).me
          await friend.read({ visible: false, version: previous.version })
          await tap('Обновить рейтинг')
          await p.getByText('Здесь будут результаты друзей').waitFor()
          await snap(p, 'rank-empty-' + width)
          assert.equal(await friends.count(), 0)
        }
        await tap('Найти общий челлендж')
        await p.getByLabel('Найти челлендж').waitFor()
      } finally {
        await p.close()
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: voluntary ranking, consent recovery, friends vs everyone, profiles and personal impact',
    )
  } finally {
    await server.stop()
    await db.close()
  }
}
