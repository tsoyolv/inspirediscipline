import { type Browser, type Page, type Locator } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { connect, initialize } from '../server/db.js'
import { issue } from '../server/access.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

export async function checkCopies(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  await initialize(db, day())
  const origin = 'http://discipline.localhost'
  const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => day(), 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const pages: Page[] = []
  const errors: string[] = []
  try {
    const author = await participant(db)
    const reader = await participant(db, 'Анна')
    const topic = 'Прочитать рассказ'
    const saved = 'Пять страниц'
    const draft = 'Один абзац после завтрака'
    const publish = async (title: string) => {
      const id = (await author.act({ type: 'create', plan: { ...plan, title } })).createdId!
      await author.mark(id)
      await author.act({ type: 'shareAchievement', id, count: 1, version: 1 })
      return (await author.social()).posts[0].id
    }
    const first = await publish(topic)
    for (const name of [
      'Дневник',
      'Пробежка',
      topic,
      'Гитара',
      'Чтение',
      'Кофе на балконе',
      'Тренировка',
    ])
      await publish(name)
    const similar = (await author.social()).posts.find((p) => p.title === topic && p.id !== first)!.id
    const another = await publish('Прогулка')
    const gone = await publish('Вечер без экрана')
    const phone = async (width: number) => {
      const ticket = await issue(db, [origin + '/'], { owner: reader.id })
      const p = await browser.newPage({
        viewport: { width, height: 667 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
      })
      pages.push(p)
      p.setDefaultTimeout(5800)
      p.on('pageerror', (err) => errors.push(err.message))
      const writes: string[] = []
      const network = { lose: false }
      await p.route(origin + '/**', async (route) => {
        const req = route.request()
        if (req.method() === 'POST' && req.url().includes('/api/state?'))
          writes.push(req.postDataJSON().type)
        const response = await route.fetch({
          url: req.url().replace(origin, url),
          headers: { ...req.headers(), 'if-none-match': '' },
        })
        if (network.lose && req.method() === 'POST' && req.postDataJSON().type === 'create') {
          network.lose = false
          return route.abort('failed')
        }
        await route.fulfill({ response })
      })
      await p.goto(ticket.links[0]).catch(() => {
        throw Error('Не удалось открыть тестового участника')
      })
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const tap = (name: string) => button(name).tap()
      const dialog = p.getByRole('dialog')
      const field = dialog.getByLabel('Название')
      const consent = dialog.getByLabel('Учесть мой старт у автора')
      const read = () => p.evaluate(() => window.dispatchEvent(new Event('focus')))
      const open = async (id: string) => {
        const source = p.locator('#publication-' + id)
        await source.getByRole('button', { name: 'Хочу так же' }).tap()
        await field.waitFor()
        assert.ok(!(await consent.isChecked()))
      }
      await tap('Лента сообщества')
      await open(first)
      return { p, tap, button, field, dialog, read, open, writes, consent, network }
    }
    const a = await phone(375)
    const b = await phone(320)
    await b.field.fill(draft)
    await b.dialog.getByLabel('Время').fill('08:15')
    await b.consent.check()
    await b.dialog.getByRole('button', { name: 'Сб', exact: true }).tap()
    await a.field.fill(saved)
    await a.dialog.getByLabel('Время').fill('20:30')
    await a.tap('Создать привычку')
    await a.p.getByRole('checkbox', { name: saved }).waitFor()
    await b.tap('Создать привычку')
    const openSaved = b.dialog.getByRole('button', { name: 'Открыть мою привычку' })
    const visible = async (control: Locator) => {
      await control.waitFor()
      await b.p.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
      assert.ok(
        await control.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const box = el.closest('dialog')!.getBoundingClientRect()
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          return (
            el === document.activeElement &&
            el.contains(hit) &&
            r.top >= box.top &&
            r.bottom <= box.bottom &&
            r.height >= 44 &&
            el.scrollWidth <= el.clientWidth
          )
        }),
        'Saved item link must be focused, visible and tappable',
      )
    }
    const status = b.dialog.getByRole('status')
    const heading = (title: string) => b.dialog.getByRole('heading', { name: title, exact: true })
    const checkDraft = async () => {
      assert.equal(await b.field.inputValue(), draft)
      assert.equal(await b.dialog.getByLabel('Время').inputValue(), '08:15')
      assert.equal(await b.dialog.getByRole('button', { name: 'Сб', pressed: false }).count(), 1)
      assert.equal(await b.dialog.getByRole('alert').count(), 0)
      assert.equal(await b.dialog.getByRole('button', { name: 'Создать привычку' }).count(), 0)
      assert.equal(await b.consent.count(), 0)
    }
    // The stale tab tried to save with consent on. The first tab's private
    // choice, exact post, time and title must win, including after a refresh.
    await status.getByText('Привычка уже в плане').waitFor()
    await status.getByText('Каждый день · 20:30').waitFor()
    await status.getByText('Старт виден только вам.').waitFor()
    await checkDraft()
    await visible(openSaved)
    await snap(b.p, 'copy-existing')
    const original = (await reader.act()).items[0]
    assert.equal(original.inspiration?.post, first)
    assert.equal(original.inspiration.shareStart, false)
    assert.equal(original.title, saved)
    assert.equal(original.time, '20:30')
    assert.equal(original.days.length, 7)
    await a.p.getByRole('checkbox', { name: saved, checked: false }).tap()
    await a.p.getByRole('checkbox', { name: saved, checked: true }).waitFor()
    assert.equal((await author.read()).impact.starts, 0)
    await b.p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    await b.p.setViewportSize({ width: 320, height: 568 })
    await visible(openSaved)
    await snap(b.p, 'copy-existing-large')
    await b.p.evaluate(() => (document.documentElement.style.fontSize = ''))
    await b.p.setViewportSize({ width: 320, height: 667 })
    await reader.act({ type: 'archive', id: original.id, archived: true })
    await b.read()
    await status.getByText('Привычка уже в архиве').waitFor()
    await checkDraft()
    await openSaved.tap()
    await heading(saved).waitFor()
    await b.dialog.getByRole('button', { name: 'Вернуть из архива' }).waitFor()
    assert.equal(await b.consent.isChecked(), false)
    assert.deepEqual(b.writes, ['create'])
    await b.tap('Закрыть')

    // An ordinary background read must also catch a duplicate before Submit,
    // keep typing uninterrupted, and never attach to a namesake publication.
    await b.open(similar)
    await b.field.fill(draft)
    await a.tap('Лента сообщества')
    await a.open(similar)
    const other = 'Одна глава утром'
    await a.field.fill(other)
    await a.consent.check()
    await a.tap('Создать привычку')
    await a.p.getByRole('checkbox', { name: other }).waitFor()
    await b.read()
    await status.getByText(other).waitFor()
    assert.equal(await b.field.inputValue(), draft)
    assert.ok(await b.field.evaluate((el) => document.activeElement === el))
    await status.getByText('Старт будет учтён после первой отметки.').waitFor()
    await a.p.getByRole('checkbox', { name: other, checked: false }).tap()
    await a.p.getByRole('checkbox', { name: other, checked: true }).waitFor()
    await b.read()
    await status.getByText('Старт учтён у автора.').waitFor()
    assert.equal((await author.read()).impact.starts, 1)
    await author.social({ type: 'withdraw', post: similar })
    await b.read()
    await status.getByText('Запись убрана. Старт виден только вам.').waitFor()
    await b.dialog.locator('form').evaluate((el) => (el as HTMLFormElement).requestSubmit())
    await visible(openSaved)
    await snap(b.p, 'copy-withdrawn')
    await openSaved.tap()
    await heading(other).waitFor()
    assert.equal(await b.consent.count(), 0)
    assert.deepEqual(b.writes, ['create'])
    await b.tap('Закрыть')

    // A modified retry after a lost response must locate that exact item
    // even when the publication has gone in the meantime.
    await b.open(another)
    const walk = 'Пройти до парка'
    await b.field.fill(walk)
    await b.consent.check()
    b.network.lose = true
    await b.tap('Создать привычку')
    await b.dialog.getByRole('alert').filter({ hasText: 'Нет ответа' }).waitFor()
    await author.social({ type: 'withdraw', post: another })
    await b.field.fill(draft)
    await b.tap('Создать привычку')
    await status.getByText(walk).waitFor()
    await visible(openSaved)
    assert.equal(await b.field.inputValue(), draft)
    await openSaved.tap()
    await heading(walk).waitFor()
    await b.tap('Закрыть')
    assert.deepEqual(b.writes, ['create', 'create', 'create'])

    // Withdrawal before any copy exists still lets the reader save privately.
    await b.open(gone)
    await b.field.fill(draft)
    await b.consent.check()
    await author.social({ type: 'withdraw', post: gone })
    await b.tap('Создать привычку')
    await b.p.getByText('Запись удалена. Привычка сохранена у вас').waitFor()
    const check = b.p.getByRole('checkbox', { name: draft })
    await check.tap()
    await b.p.getByRole('checkbox', { name: draft, checked: true }).waitFor()
    const end = await reader.act()
    assert.equal(end.items.length, 4)
    assert.deepEqual(end.items.map((i) => i.title).sort(), [saved, other, walk, draft].sort())
    assert.equal(end.items.filter((i) => i.inspiration).length, 1)
    assert.equal(end.items.find((i) => i.title === draft)?.log.length, 1)
    assert.equal((await author.read()).impact.starts, 0)
    const profile = await author.social(undefined, reader.id)
    for (const name of [saved, other, walk, draft]) assert.ok(!JSON.stringify(profile).includes(name))
    assert.deepEqual(errors, [])
    console.log(
      'OK: duplicate copies in two mobile sessions, draft preservation, archive, lost response, withdrawal, opt-in and private history',
    )
  } finally {
    for (const p of pages) {
      await p.unrouteAll({ behavior: 'wait' })
      await p.close()
    }
    await server.stop()
    await db.close()
  }
}
