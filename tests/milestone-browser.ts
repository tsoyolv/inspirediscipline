import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkHabitMilestone(
  browser: Browser,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const db = await connect('memory://')
  let today = day(-1)
  await initialize(db, today)
  const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => today, 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const origin = 'http://discipline.localhost'
  const p = await browser.newPage({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  })
  p.setDefaultTimeout(5800)
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const tap = (name: string) => button(name).tap()
  const dialog = p.getByRole('dialog')
  const progress = dialog.getByRole('group', { name: 'Прогресс привычки' })
  const stats = p.getByRole('region', { name: 'Личные достижения' })
  const badge = stats.getByRole('button', { name: /Первый рубеж привычки/ })
  const row = p.locator('.item-open').filter({ hasText: plan.title })
  const checked = (value: boolean) =>
    p.getByRole('checkbox', { name: plan.title, exact: true, checked: value })
  try {
    const owner = await participant(db)
    const guest = await participant(db, 'Лена')
    const key = (await guest.act({ type: 'create', plan: { ...plan, points: 3 } }, -30)).createdId!
    // Twenty marks with a gap. Streak and cumulative progress must differ.
    for (let i = -22; i <= -2; i++) if (i !== -4) await guest.mark(key, i)
    const view = async () => ({
      feed: await owner.social(),
      profile: await owner.social(undefined, guest.id),
      ranking: await owner.read(),
    })
    const before = await view()
    const ticket = await issue(db, [origin + '/'], { owner: guest.id })
    await p.route(origin + '/**', async (route) => {
      const req = route.request()
      const response = await route.fetch({
        url: req.url().replace(origin, url),
        headers: { ...req.headers(), 'if-none-match': '' },
      })
      await route.fulfill({ response })
    })
    await p.goto(ticket.links[0]).catch(() => {
      throw Error('Не удалось открыть тестовый профиль')
    })
    await p.getByLabel('Выбрать дату').fill(day(-30))
    await row.tap()
    await progress.getByText('Первый рубеж').waitFor()
    await progress.getByText('21 выполнение').waitFor()
    assert.ok(!(await progress.innerText()).includes('0 из 21'))
    await tap('Закрыть')
    await p.locator('header').getByRole('button', { name: 'Сегодня' }).tap()
    await row.tap()
    await progress.getByText('20 из 21').waitFor()
    await progress.getByText(/Всего \+60 очков/).waitFor()
    await progress.getByText(/даже с перерывами/).waitFor()
    await snap(p, 'habit-before')
    await tap('Выполнить')
    await checked(true).waitFor()
    await row.tap()
    await progress.getByText('21 выполнение').waitFor()
    await progress.getByText('Всего +63 очка').waitFor()
    await progress.getByText('21-я отметка · 14 декабря').waitFor()
    await dialog.getByText('3 дн.').waitFor()
    await snap(p, 'habit-reached')
    await tap('Закрыть')
    await tap('Мой прогресс')
    await badge.getByText('14 декабря').waitFor()
    assert.equal(await stats.getByText('На финише').count(), 0)
    assert.deepEqual(await view(), before)

    // The following morning the habit still runs. Editing its difficulty
    // changes only the new entry's reward.
    today = day()
    await guest.act({ type: 'edit', id: key, version: 1, plan })
    await p.reload()
    await checked(false).tap()
    await checked(true).waitFor()
    await row.tap()
    await progress.getByText('22 выполнения').waitFor()
    await progress.getByText('Всего +72 очка').waitFor()
    assert.ok(!(await dialog.innerText()).includes('22 из 21'))
    await snap(p, 'habit-continued')
    await tap('Закрыть')
    await tap('Мои дела')
    await row.getByText('22 выполнения').waitFor()
    await tap('Прогресс')
    await stats.getByText('За всё время · 22 дня').waitFor()
    await badge.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await snap(p, 'habit-milestone')
    await badge.tap()
    await progress.getByText('Итог на 14 декабря').waitFor()
    await progress.getByText('21 выполнение').waitFor()
    await progress.getByText('Всего +63 очка').waitFor()
    await dialog.getByText(/итог на сегодня · 22 выполнения/).waitFor()
    await dialog.getByRole('button', { name: 'Поделиться достижением' }).tap()
    await dialog.getByText('22 выполнения', { exact: true }).waitFor()
    assert.ok(!/72 очка|63 очка|14 декабря|Первый рубеж/.test(await dialog.innerText()))
    await tap('Оставить личным')
    assert.deepEqual(await view(), before)

    await badge.tap()
    await tap('В архив')
    await dialog.waitFor({ state: 'hidden' })
    await badge.tap()
    await progress.getByText('21-я отметка · 14 декабря').waitFor()
    assert.equal(await dialog.getByRole('button', { name: /Снять отметку|Поделиться/ }).count(), 0)
    await tap('Вернуть из архива')
    await dialog.waitFor({ state: 'hidden' })

    await p.setViewportSize({ width: 320, height: 667 })
    await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    await badge.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    assert.ok(await badge.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await badge.tap()
    await progress.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await snap(p, 'habit-milestone-large')
    // Removing mark 21 moves the milestone to mark 22. Undo that mark too
    // and there is no milestone left, even after reloading the same profile.
    await tap('Снять отметку · 14 декабря')
    await badge.getByText('15 декабря').waitFor()
    await badge.tap()
    await progress.getByText('Всего +69 очков').waitFor()
    await tap('Снять отметку')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await badge.count(), 0)
    await p.evaluate(() => (document.documentElement.style.fontSize = ''))
    await p.reload()
    await checked(false).waitFor()
    await row.tap()
    await progress.getByText('20 из 21').waitFor()
    await tap('Закрыть')
    assert.deepEqual(await view(), before)

    // The same number chosen by a challenge author really is a finish line.
    const title = 'Вечерние прогулки'
    const spec = { plan: { ...plan, title }, description: 'Прогулка после ужина', target: 21 }
    const challenge = (await guest.act({ type: 'draft', spec }, -30)).createdId!
    await guest.act({ type: 'publish', id: challenge, version: 1 }, -30)
    const item = await guest.join(challenge, false)
    for (let i = -20; i <= 0; i++) await guest.mark(item, i)
    await p.reload()
    await p.locator('.item-open').filter({ hasText: title }).tap()
    await dialog.getByText('Цель достигнута').waitFor()
    await dialog.getByText('21 из 21').waitFor()
    assert.equal(await progress.count(), 0)
    await tap('Закрыть')
    await p.getByLabel('Выбрать дату').fill(day(1))
    await checked(false).waitFor()
    assert.equal(await p.getByRole('checkbox', { name: title }).count(), 0)
    await tap('Прогресс')
    await stats.getByText('Завершено челленджей · 1').waitFor()
    assert.equal(await badge.count(), 0)
    assert.deepEqual(await view(), before)
    assert.deepEqual(errors, [])
    console.log(
      'OK: 20/21/22 personal marks, pauses, changed XP, retrospective private milestone, preview, corrections and a separate 21-step challenge',
    )
  } finally {
    await p.close()
    await server.stop()
    await db.close()
  }
}
