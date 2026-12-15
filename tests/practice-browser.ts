import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { practiceSummary } from '../shared/progress.js'

export async function checkPractice(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  for (const width of [375, 430]) {
    let today = '2026-12-10'
    const db = await connect('memory://')
    await initialize(db, today)
    const server = createApp(db, { links: [] }, () => today, 'test-results/web')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const p = await browser.newPage({
      viewport: { width, height: width === 375 ? 667 : 932 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5500)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const tap = (name: string) => button(name).tap()
    const title = 'Пять минут чтения'
    const row = p.locator('.item-open').filter({ hasText: title })
    const checked = (value: boolean) => p.getByRole('checkbox', { name: title, checked: value })
    const stats = p.locator('.stats')
    const milestones = p.getByRole('region', { name: 'Личные достижения' })
    const dialog = p.getByRole('dialog')
    const facts = (name: string) => stats.getByText(name, { exact: false }).locator('b')
    const verify = async (n: number, count: number) => {
      await stats
        .getByText(n === 1 ? '1 день практики' : n + ' дня практики', { exact: true })
        .first()
        .waitFor()
      assert.equal(await facts('Всего очков').textContent(), String(count))
      assert.equal(await stats.locator('.practiced').count(), n)
    }
    try {
      await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      await tap('Демо')
      await tap('Открыть личный план')
      await tap('Прогресс')
      await button('Создать первую привычку').waitFor()
      await snap(p, 'practice-empty-' + width)
      await tap('Поддержка друзей')
      await tap('Попросить поддержки')
      await p.getByText(/Подпишитесь друг на друга/).waitFor()
      assert.equal(await button('Отправить другу').count(), 0)
      await tap('Найти друзей')
      await p.getByText('Пригласите первого друга').waitFor()
      await tap('Прогресс')
      await tap('Создать первую привычку')
      await p.getByLabel('Название').fill(title)
      await tap('Создать привычку')
      await row.waitFor()
      await tap('Сегодня')
      for (const day of ['2026-12-10', '2026-12-11', '2026-12-12']) {
        today = day
        await p.reload()
        await checked(false).waitFor()
        assert.equal(await row.locator('.return-tag').count(), 0)
        await checked(false).tap()
        await checked(true).waitFor()
      }
      today = '2026-12-14'
      await p.reload()
      await row.getByText('Продолжить', { exact: true }).waitFor()
      await snap(p, 'practice-day-' + width)
      await tap('Прогресс')
      await verify(3, 9)
      await milestones.getByText('3 раза подряд').waitFor()
      assert.equal(await facts('Лучшая текущая серия').textContent(), '0 дн.')
      await snap(p, 'practice-continue-' + width)
      await tap('Продолжить сегодня')
      await dialog.getByText(/Можно продолжить сегодня/).waitFor()
      await dialog.getByText('Личный рекорд').waitFor()
      await snap(p, 'practice-detail-' + width)
      await tap('Выполнить')
      await dialog.waitFor({ state: 'hidden' })
      await verify(4, 12)
      await stats.getByText('С возвращением!', { exact: true }).waitFor()
      await milestones.getByText('Снова в деле').waitFor()
      assert.equal(await facts('Лучшая текущая серия').textContent(), '1 дн.')
      await snap(p, 'practice-returned-' + width)
      await milestones.scrollIntoViewIfNeeded()
      await snap(p, 'practice-record-' + width)
      await milestones.getByRole('button', { name: /Личный рекорд/ }).tap()
      await dialog.getByText('Рекорд к этой дате').waitFor()
      await button('Снять отметку · 12 декабря').waitFor()
      await tap('Закрыть')
      await tap('13 декабря, открыть план')
      assert.equal(await p.getByLabel('Выбрать дату').inputValue(), '2026-12-13')
      await checked(false).tap()
      await checked(true).waitFor()
      await tap('Прогресс')
      await stats.getByText('5 дней практики').waitFor()
      await milestones.getByText('5 раз подряд').waitFor()
      assert.equal(await milestones.getByText('Снова в деле').count(), 0)
      assert.equal(await facts('Всего очков').textContent(), '15')
      await tap('13 декабря, была практика')
      await checked(true).tap()
      await checked(false).waitFor()
      await p.reload()
      await tap('Прогресс')
      await verify(4, 12)
      await tap('Посмотреть результат')
      await tap('Снять отметку')
      await dialog.waitFor({ state: 'hidden' })
      await verify(3, 9)
      await button('Продолжить сегодня').waitFor()
      await p.evaluate(() => {
        document.documentElement.style.fontSize = '200%'
      })
      await stats.locator('.practice-grid').scrollIntoViewIfNeeded()
      await snap(p, 'practice-large-' + width)
      await milestones.locator('summary').tap()
      await snap(p, 'practice-explanation-' + width)
      assert.ok(
        await stats
          .locator('section,button')
          .evaluateAll((elements) => elements.every((el) => el.scrollWidth <= el.clientWidth + 1)),
      )
      const state = await execute(db, today, 'personal')
      assert.equal(practiceSummary(state.items, today).returns.size, 0)
      assert.equal(state.items[0].log.length, 3)
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
      await server.stop()
      await db.close()
    }
  }
  console.log(
    'OK: private days, first habit, return after a gap, preserved record, history correction, undo and 200% text',
  )
}
