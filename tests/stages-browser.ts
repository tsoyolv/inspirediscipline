import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { finished, summary } from '../shared/model.js'
import { day } from './discipline-fixture.js'

export async function checkStages(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  for (const width of [375, 430, 320]) {
    let today = day()
    const db = await connect('memory://')
    await initialize(db, today)
    const server = createApp(db, { links: [] }, () => today, 'test-results/web')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const p = await browser.newPage({
      viewport: { width, height: width === 430 ? 932 : 667 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(6000)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const tap = (name: string) => button(name).tap()
    const dialog = p.getByRole('dialog')
    const stage = (n: number) => p.getByLabel('Этап ' + n, { exact: true })
    const title = 'Книжная неделя'
    const steps = [
      'Выбрать рассказ',
      'Почитать вслух',
      width === 320 ? 'Я'.repeat(96) : 'Обсудить с другом',
    ]
    const row = p.locator('.item-open').filter({ hasText: title })
    const box = (checked: boolean) => p.getByRole('checkbox', { name: title, checked })
    const shot = async (name: string) => {
      await snap(p, 'stages-' + name + '-' + width)
      const wide = await p.evaluate(() =>
        Array.from(document.querySelectorAll('dialog,.stage-plan,.stage-option,.stage-editor,.tabs'))
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className),
      )
      assert.deepEqual(wide, [])
    }
    try {
      await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      await tap('Демо')
      await tap('Открыть личный план')
      await tap('Челленджи')
      await tap('Создать челлендж')
      await p.getByLabel('Название').fill(title)
      assert.equal(await button('По этапам').count(), 0)
      await tap('Дополнительные настройки')
      await tap('По этапам')
      assert.equal(await p.getByLabel('Сколько раз').count(), 0)
      assert.equal(await p.getByLabel('При пропуске').count(), 0)
      await stage(1).fill(steps[0])
      await tap('Добавить этап')
      await stage(3).fill('Лишнее')
      await tap('Добавить этап')
      await stage(4).fill(steps[2])
      await tap('Убрать этап 3')
      assert.equal(await stage(3).inputValue(), steps[2])
      await tap('Разовое событие')
      await tap('По этапам')
      assert.equal(await stage(1).inputValue(), steps[0])
      await tap('Общие даты')
      const end = p.getByLabel('Последний день включительно')
      assert.equal(await end.inputValue(), day(2))
      await end.fill(day(5))
      await tap('Дополнительные настройки')
      await tap('Сохранить черновик')
      await dialog.getByText('Напишите задание для этапа 2').waitFor()
      assert.ok(await stage(2).evaluate((el) => document.activeElement === el))
      await shot('validation')
      await stage(2).fill(steps[1])
      await shot('editor')
      await tap('Сохранить черновик')
      await tap('Изменить')
      assert.equal(await button('По этапам').getAttribute('aria-pressed'), 'true')
      for (const [i, s] of steps.entries()) assert.equal(await stage(i + 1).inputValue(), s)
      assert.equal(await end.inputValue(), day(5))
      await tap('Сохранить черновик')
      await tap('В сообщество')
      const assignments = dialog.getByRole('list', { name: 'Этапы' })
      await assignments.getByText(steps[2], { exact: true }).waitFor()
      await shot('preview')
      await tap('Опубликовать для всех')
      await p.getByLabel('Найти челлендж').fill('ВСЛУХ')
      await p.getByText('Этап · ' + steps[1]).waitFor()
      await tap('Условия и участники')
      assert.equal(await assignments.getByRole('listitem').count(), 3)
      await tap('Вступить и добавить в план')
      await row.getByText('Этап 1 · ' + steps[0]).waitFor()
      await shot('day')
      await box(false).tap()
      await box(true).waitFor()
      today = day(2)
      await p.reload()
      await row.getByText('Этап 2 · ' + steps[1]).waitFor()
      await row.tap()
      const list = dialog.getByRole('list', { name: 'Мои этапы' })
      await list.getByText('Выполнено · 15 декабря').waitFor()
      if (width === 430) {
        const id = (await execute(db, today, 'personal')).items[0].id
        const external = { type: 'mark', id, stage: 2, date: day(1), done: true }
        await execute(db, today, 'personal', external)
        await p.evaluate(() => window.dispatchEvent(new Event('online')))
        await dialog.getByText(/Этап 2 уже отмечен/).waitFor()
        assert.equal(await dialog.locator('[data-mark]').count(), 0)
        await execute(db, today, 'personal', { ...external, done: false })
        await p.evaluate(() => window.dispatchEvent(new Event('online')))
        await button('Выполнить этап 2').waitFor()
      }
      await tap('Этап 3 · ' + steps[2])
      const save = button('Выполнить этап 3')
      await save.scrollIntoViewIfNeeded()
      await shot('select')
      if (width === 320) {
        await p.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })
        await list
          .getByRole('button', { name: 'Этап 3 · ' + steps[2], pressed: true })
          .scrollIntoViewIfNeeded()
        await shot('large')
        await p.evaluate(() => {
          document.documentElement.style.fontSize = ''
        })
      }
      if (width === 375)
        await p.route(
          '**/api/state*',
          async (route) => {
            if (route.request().method() !== 'POST') return route.continue()
            await route.fetch()
            return route.abort()
          },
          { times: 1 },
        )
      await save.tap()
      if (width === 375) await tap('Повторить')
      await box(true).waitFor()
      await row.getByText('Этап 3 · ' + steps[2]).waitFor()
      await p.getByLabel('Выбрать дату').fill(day(1))
      await row.getByText('Этап 2 · ' + steps[1]).waitFor()
      await box(false).tap()
      await box(true).waitFor()
      await tap('Челленджи')
      const result = p.getByRole('button', { name: /Книжная неделя.*Посмотреть результат/ })
      await result.tap()
      for (const n of [15, 16, 17]) await list.getByText('Выполнено · ' + n + ' декабря').waitFor()
      await list.scrollIntoViewIfNeeded()
      await shot('complete')
      await tap('Закрыть')
      await tap('Сегодня')
      await p.getByLabel('Выбрать дату').fill(day())
      await row.getByText('Этап 1 · ' + steps[0]).waitFor()
      await row.tap()
      await tap('Снять отметку · этап 1 · 15 декабря')
      await box(false).waitFor()
      await row.tap()
      await list.getByText('Выполнено · 16 декабря').waitFor()
      await list.getByText('Выполнено · 17 декабря').waitFor()
      await tap('Выполнить этап 1 · 15 декабря')
      await box(true).waitFor()
      await tap('Прогресс')
      for (const [i, label] of steps.entries()) {
        await p.getByText('Этап ' + (i + 1) + ' · ' + label, { exact: true }).waitFor()
      }
      await p.getByText('Этап 2 · ' + steps[1], { exact: true }).scrollIntoViewIfNeeded()
      await shot('recent')
      const saved = await execute(db, today, 'personal')
      assert.ok(finished(saved.items[0]))
      assert.deepEqual(
        saved.items[0].log.map((e) => e.stage),
        [1, 2, 3],
      )
      assert.equal(summary(saved.items).total, 9)
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
      await server.stop()
      await db.close()
    }
  }
  console.log(
    'OK: staged drafts, validation, search, another assignment, offline retry, correction, stable dates and XP',
  )
}
