import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import type { Browser, Locator, Page } from 'playwright-core'
import { connect, initialize, insert, type Database } from '../server/db.js'
import { createApp } from '../server/http.js'
import { execute } from '../server/service.js'
import { daily, summary } from '../shared/model.js'

const day = '2026-12-13'
const longTitle = 'Прогулка'.repeat(12)
const safeBottom = 34

async function focused(locator: Locator, top: number, bottom: number) {
  const rect = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, focused: el === document.activeElement }
  })
  assert.ok(rect.focused, 'Lost keyboard focus on ' + locator)
  assert.ok(
    rect.top >= top && rect.bottom <= bottom,
    locator + ' outside ' + top + '–' + bottom + ' at ' + rect.top + '–' + rect.bottom,
  )
}

async function checkEmptyLists(
  browser: Browser,
  tab: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  for (const [width, height, top] of [
    [375, 667, 47],
    [430, 932, 59],
  ]) {
    const db = await connect('memory://')
    const server = createApp(db, {}, () => day, 'test-results/web')
    const p = await browser.newPage({
      viewport: { width, height },
      isMobile: true,
      hasTouch: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5000)
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const press = (name: string) => button(name).press('Enter')
    const closed = () => p.getByRole('dialog').waitFor({ state: 'hidden' })
    const title = p.getByLabel('Название')
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    try {
      await initialize(db, day)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      await press('Демо')
      await press('Открыть личный план')
      await p.getByText('Пока нет дел').waitFor()
      await p.evaluate(
        ([top, bottom]) => {
          document.documentElement.style.setProperty('--safe-top', top + 'px')
          document.documentElement.style.setProperty('--safe-bottom', bottom + 'px')
        },
        [top, safeBottom],
      )
      const nav = (await p.locator('nav').boundingBox())!
      await press('Мои дела')
      await p.getByText('В плане нет дел').waitFor()
      // Start with opposite types to check both filtered messages in a non-empty plan.
      for (const library of [true, false]) {
        const habit = library === (width === 375)
        const name = habit ? 'Вечерняя прогулка' : 'Забрать заказ'
        const kind = habit ? 'привычку' : 'задачу'
        const add = 'Добавить ' + kind
        if (!library) {
          await press(habit ? 'Привычки' : 'Задачи')
          await p.getByText(habit ? 'В плане нет привычек' : 'В плане нет задач').waitFor()
          await snap(p, 'library-filter-empty-' + width)
          await press('Сегодня')
          await press(habit ? 'Привычки' : 'Задачи')
        } else if (!habit) await press('Задачи')
        await press(add)
        await p.keyboard.press('Escape')
        await closed()
        await focused(button(add), top, nav.y)
        await p.keyboard.press('Enter')
        await title.fill(name)
        await press('Создать ' + kind)
        await closed()
        const row = p.locator('.item[data-highlighted] .item-open').filter({ hasText: name })
        const bottom = (await p.getByRole('status').boundingBox())!.y
        await focused(row, top, bottom)
        await snap(p, (library ? 'first-library-' : 'first-day-') + width)
        await p.keyboard.press(tab)
        await focused(
          library ? button('Подробнее · ' + name) : p.getByRole('checkbox', { name }),
          top,
          bottom,
        )
      }
      await press('Добавить')
      await title.fill('Ещё одно дело')
      await press(width === 375 ? 'Создать задачу' : 'Создать привычку')
      await closed()
      await focused(button('Добавить'), nav.y, height - safeBottom)
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
      server.close()
      await db.close()
    }
  }
  console.log('OK: empty lists, keyboard cancel, first row, next control and persistent add button')
}

async function checkArchive(
  p: Page,
  top: number,
  tab: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const width = p.viewportSize()!.width
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const row = (name: string) => p.locator('.item-open').filter({ hasText: name })
  const move = async (target: Locator, restore = false) => {
    await button(restore ? 'Вернуть из архива' : 'В архив').press('Enter')
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
    await focused(target, top, (await p.getByRole('status').boundingBox())!.y)
  }
  const name = 'Дело 21'
  const marked = p.getByRole('checkbox', { name, checked: true })
  await button('Сегодня').tap()
  await p.getByRole('checkbox', { name }).tap()
  await marked.waitFor()
  await button('Мои дела').tap()
  await button('Привычки').tap()
  await row(name).evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const position = (await row(name).boundingBox())!.y
  await row(name).press('Enter')
  await move(row('Дело 22'))
  assert.ok(Math.abs((await row('Дело 22').boundingBox())!.y - position) < 1)
  assert.equal(await button('Привычки').getAttribute('aria-pressed'), 'true')
  await snap(p, 'archive-middle-' + width)
  await p.keyboard.press(tab)
  await focused(button('Подробнее · Дело 22'), top, (await p.locator('nav').boundingBox())!.y)
  await button('Подробнее · ' + longTitle).press('Enter')
  await move(row('Дело 31'))
  await snap(p, 'archive-last-' + width)

  // The checked habit remains in today's history even though its checkbox is disabled.
  await button('Сегодня').tap()
  await row(name).getByText('В архиве').waitFor()
  assert.ok(await marked.isDisabled())
  assert.equal(await p.locator('.earned').textContent(), '+3 за день')
  await row(name).tap()
  await move(row(name), true)
  assert.ok(await marked.isEnabled())
  await row(name).press('Enter')
  await move(row(name))
  assert.ok(await marked.isDisabled())
  await snap(p, 'archive-checked-' + width)

  await button('Мои дела').tap()
  await button('Архив').tap()
  await row(name).press('Enter')
  await move(row(longTitle), true)
  await p.keyboard.press('Enter')
  await move(button('Архив'), true)
  await p.getByText('В архиве пусто').waitFor()
  await snap(p, 'archive-empty-' + width)
  await p.reload()
  await marked.waitFor()
  assert.equal(await p.getByRole('checkbox').count(), 32)
  assert.equal(await p.locator('.earned').textContent(), '+3 за день')
  await marked.tap()
  await p.getByRole('checkbox', { name, checked: false }).waitFor()
  assert.equal(await p.locator('.earned').textContent(), '0 за день')
}

async function checkDrafts(
  browser: Browser,
  url: string,
  db: Database,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const title = 'Прогулка в парке'
  const plan = {
    title,
    kind: 'habit',
    area: 'health',
    icon: 'walk',
    points: 3,
    days: daily,
    time: '',
    date: day,
  }
  const act = (action?: unknown) => execute(db, day, 'personal', action)
  // Two publications and multiple drafts share a title. Match by ID through both moves.
  const ids: string[] = []
  for (let n = 0; n < 14; n++) {
    const spec = { plan, description: 'Маршрут ' + n, target: 7 }
    const { createdId, challenges } = await act({ type: 'draft', spec })
    ids.push(createdId!)
    if (n === 1 || n === 12)
      await act({ type: 'publish', id: createdId, version: challenges[0].version })
  }
  for (const width of [375, 430]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 375 ? 750 : 900 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5000)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const id = ids[width === 375 ? 4 : 6]
    const card = p.locator('#challenge-' + id)
    const edit = card.getByRole('button', { name: 'Изменить' })
    const publish = card.getByRole('button', { name: 'Только себе' })
    const join = card.getByRole('button', { name: 'Принять' })
    const bottom = async () => (await p.getByRole('status').boundingBox())!.y
    const visible = async (target: Locator) => {
      await target.waitFor()
      assert.equal(await card.getAttribute('data-highlighted'), '')
      const bounds = (await card.boundingBox())!
      assert.ok(bounds.y >= 59 && bounds.y + bounds.height <= (await bottom()))
      await focused(target, 59, await bottom())
    }
    try {
      await p.goto(url)
      await button('Демо').tap()
      await button('Открыть личный план').tap()
      await p.getByRole('checkbox', { name: longTitle }).waitFor()
      await p.evaluate(() => {
        document.documentElement.style.setProperty('--safe-top', '59px')
        document.documentElement.style.setProperty('--safe-bottom', '34px')
      })
      await button('Челленджи').tap()
      await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      const initial = (await card.boundingBox())!.y
      const description = 'От набережной до парка ' + width
      if (width === 375) await edit.tap()
      else await edit.press('Enter')
      await p.getByLabel('Условия').fill(description)
      await p.getByLabel('Сколько раз').fill('1')
      await button('Сохранить черновик').press('Enter')
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      await visible(edit)
      assert.ok(Math.abs((await card.boundingBox())!.y - initial) < 1)
      await snap(p, 'edited-draft-' + width)
      if (width === 375) await publish.tap()
      else {
        await p.keyboard.press(browser.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab')
        await focused(publish, 59, await bottom())
        await p.keyboard.press('Enter')
      }
      await visible(join)
      assert.equal(await card.locator('.conditions').textContent(), description)
      await snap(p, 'published-draft-' + width)
      if (width === 375) await join.tap()
      else await p.keyboard.press('Enter')
      const row = p.locator('.item[data-highlighted] .item-open')
      await row.waitFor()
      await focused(row, 59, await bottom())
      const joined = (await act()).items.filter((i) => i.challenge === id)
      assert.equal(joined.length, 1)
      assert.equal(await row.evaluate((el) => el.parentElement!.id), 'item-' + joined[0].id)
      await p.keyboard.press('Enter')
      await p.getByRole('dialog').getByText(description).waitFor()
      await button('Закрыть').tap()
      await button('Челленджи').tap()
      const result = p.locator('#result-' + joined[0].id)
      const before = summary((await act()).items)
      for (const complete of [true, false]) {
        if (width === 375) await result.tap()
        else if (complete) await result.press('Enter')
        else await p.keyboard.press('Enter')
        await p.getByRole('dialog').getByText(description).waitFor()
        const action = button(complete ? 'Выполнить' : 'Снять отметку')
        if (width === 375) await action.tap()
        else await action.press('Enter')
        await p.getByRole('dialog').waitFor({ state: 'hidden' })
        await focused(result, 59, await bottom())
        const section = complete ? 'Завершённые' : 'Мои челленджи'
        await p
          .locator('.challenges section')
          .filter({ has: result })
          .getByRole('heading', { name: section })
          .waitFor()
        await result.getByText(complete ? 'Выполнено 1 из 1' : 'Выполнено 0 из 1').waitFor()
        const after = summary((await act()).items)
        assert.equal(after.total, before.total + (complete ? plan.points : 0))
        assert.equal(after.count, before.count + Number(complete))
        await snap(p, (complete ? 'result-complete-' : 'result-undo-') + width)
      }
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
    }
  }
  console.log('OK: matching challenge IDs through editing, publishing, joining, completion and undo')
}

async function checkTaskFilter(p: Page, snap: (p: Page, name: string) => Promise<void>) {
  const width = p.viewportSize()!.width
  const future = width === 375 ? '2026-12-16' : '2026-12-17'
  const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
  const selected = p.locator('main .tabs [aria-pressed=true]')
  await p.getByLabel('Выбрать дату').fill(future)
  for (const section of ['Сегодня', 'Мои дела']) {
    if (section === 'Мои дела') await tap(section)
    assert.equal(await selected.textContent(), 'Все')
    await tap('Задачи')
    const due = section === 'Сегодня' ? future : day
    const title = 'Задача · ' + section + ' · ' + width
    if (section === 'Сегодня') {
      await tap('Добавить задачу')
      assert.equal(await p.getByLabel('Срок').inputValue(), due)
      await tap('Закрыть')
    }
    await tap('Добавить')
    assert.equal(await p.locator('dialog .tabs [aria-pressed=true]').textContent(), 'Задача')
    assert.equal(await p.getByLabel('Срок').inputValue(), due)
    await tap('Привычка')
    assert.equal(await p.getByLabel('Начало').inputValue(), due)
    await tap('Закрыть')
    assert.equal(await selected.textContent(), 'Задачи')
    await tap('Добавить')
    assert.equal(await p.getByLabel('Срок').inputValue(), due)
    await p.getByLabel('Название').fill(title)
    if (section === 'Сегодня') await snap(p, 'task-form-' + width)
    await tap('Создать задачу')
    await p.locator('.item[data-highlighted]').getByText(title, { exact: true }).waitFor()
    assert.equal(await selected.textContent(), 'Задачи')
    if (section === 'Сегодня') {
      assert.equal(await p.getByLabel('Выбрать дату').inputValue(), future)
      await snap(p, 'task-created-' + width)
    }
  }
  await tap('Прогресс')
  await tap('Добавить')
  assert.equal(await p.getByLabel('Начало').inputValue(), day)
  await tap('Закрыть')
}

async function checkAdditions(
  browser: Browser,
  url: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, locale: 'ru-RU' })
  context.setDefaultTimeout(5000)
  const errors: string[] = []
  context.on('weberror', (e) => errors.push(e.error().message))
  const tap = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).tap()
  try {
    const tabs: Page[] = []
    for (const width of [375, 430]) {
      const p = await context.newPage()
      await p.setViewportSize({ width, height: width === 375 ? 750 : 900 })
      await p.goto(url)
      if (!tabs.length) {
        await tap(p, 'Демо')
        await tap(p, 'Открыть личный план')
      }
      await p.getByRole('checkbox', { name: longTitle }).waitFor()
      await p.evaluate(() => {
        document.documentElement.style.setProperty('--safe-top', '59px')
        document.documentElement.style.setProperty('--safe-bottom', '34px')
      })
      tabs.push(p)
    }
    for (const p of tabs) {
      const other = tabs.find((tab) => tab !== p)!
      const width = p.viewportSize()!.width
      const shown = async (name: string) => {
        const row = p.locator('.item[data-highlighted]').filter({ hasText: name })
        await row.waitFor()
        assert.equal(await row.locator('strong').textContent(), name)
        const bounds = (await row.boundingBox())!
        const toast = (await p.getByRole('status').boundingBox())!
        assert.ok(bounds.y >= 59 && bounds.y + bounds.height <= toast.y)
      }
      await tap(other, 'Сегодня')
      await tap(other, 'Привычки')
      const anchor = other.getByRole('checkbox', { name: 'Дело 17', exact: true })
      await anchor.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      const start = (await anchor.boundingBox())!.y
      await tap(p, 'Сегодня')
      await tap(p, 'Задачи')
      for (const time of ['', '06:00']) {
        const name = (time ? 'Ранний подъём ' : 'Записать расходы ') + width
        await tap(p, 'Добавить')
        if (!time) await tap(p, 'Привычка')
        await p.getByLabel('Название').fill(name)
        if (time) await p.getByLabel('Время', { exact: true }).fill(time)
        await tap(p, 'Создать привычку')
        await shown(name)
        assert.equal(await p.locator('main .tabs [aria-pressed=true]').textContent(), 'Все')
        if (!time) await snap(p, 'added-day-' + width)
        // The second insertion sorts above the reader's visible rows.
        await other.getByRole('checkbox', { name }).waitFor()
        assert.ok(Math.abs((await anchor.boundingBox())!.y - start) < 1)
        assert.equal(await other.locator('.tabs [aria-pressed=true]').textContent(), 'Привычки')
        assert.equal(await other.locator('[data-highlighted]').filter({ hasText: name }).count(), 0)
      }
      // Move the reader's top row. Their unchanged neighbours should stay in place.
      await tap(p, 'Привычки')
      const name = 'Дело 13'
      const peerRow = other.locator('.item-open').filter({ hasText: name })
      await peerRow.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 32))
      const before = (await anchor.boundingBox())!.y
      for (const time of ['05:30', '']) {
        await p.locator('.item-open').filter({ hasText: name }).tap()
        await tap(p, 'Изменить')
        await p.getByLabel('Время', { exact: true }).fill(time)
        await tap(p, 'Сохранить')
        await p.getByRole('dialog').waitFor({ state: 'hidden' })
        await shown(name)
        await peerRow.getByText(time || 'Привычка', { exact: true }).waitFor()
        assert.ok(Math.abs((await anchor.boundingBox())!.y - before) < 1)
        for (const tab of tabs)
          assert.equal(await tab.locator('.tabs [aria-pressed=true]').textContent(), 'Привычки')
      }
      await tap(p, 'Мои дела')
      await tap(p, 'Архив')
      await tap(p, 'Добавить')
      assert.equal(await p.getByLabel('Начало').inputValue(), day)
      await tap(p, 'Задача')
      const task = 'Получить заказ ' + width
      await p.getByLabel('Название').fill(task)
      await tap(p, 'Создать задачу')
      await shown(task)
      await snap(p, 'added-library-' + width)
      await tap(p, 'Челленджи')
      const title = 'Прогулки после обеда ' + width
      const article = p.getByRole('article').filter({ hasText: title })
      await article.getByRole('button', { name: 'Только себе' }).tap()
      await article.getByRole('button', { name: 'Принять' }).tap()
      await shown(title)
      await checkTaskFilter(p, snap)
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: filtered creation, dates, new rows in view, stable scroll and filter in another tab',
    )
  } finally {
    await context.close()
  }
}

export async function checkMobile(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  // macOS WebKit uses Option+Tab to include buttons in sequential navigation.
  const tab = browser.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
  await checkEmptyLists(browser, tab, snap)
  const db = await connect('memory://')
  const server = createApp(db, {}, () => day, 'test-results/web')
  const errors: string[] = []
  try {
    await initialize(db, day)
    await db.transaction(async (q) => {
      for (let n = 1; n <= 32; n++) {
        await insert(q, 'personal', {
          title: n === 32 ? longTitle : 'Дело ' + n,
          kind: 'habit',
          area: 'health',
          icon: 'walk',
          points: 3,
          days: daily,
          time: '',
          date: day,
        })
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    for (const width of [375, 430]) {
      const height = width === 375 ? 750 : 900
      const top = width === 375 ? 47 : 59
      const p = await browser.newPage({
        viewport: { width, height },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(5000)
      p.on('pageerror', (e) => errors.push(e.message))
      const key = (name: string) => p.keyboard.press(name)
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const rows = p.locator('.item-open')
      const checks = p.getByRole('checkbox')
      const dialog = p.getByRole('dialog')
      await p.goto(url)
      await p.evaluate(
        ([top, bottom]) => {
          document.documentElement.style.setProperty('--safe-top', top + 'px')
          document.documentElement.style.setProperty('--safe-bottom', bottom + 'px')
        },
        [top, safeBottom],
      )
      await button('Демо').tap()
      await button('Открыть личный план').tap()
      await p.getByRole('checkbox', { name: longTitle }).waitFor()
      assert.equal(await checks.count(), 32)
      const nav = (await p.locator('nav').boundingBox())!
      assert.equal(nav.y + nav.height, height - safeBottom)
      assert.ok((await p.locator('h1').boundingBox())!.y >= top)
      await rows.first().focus()
      for (let n = 0; n < 8; n++) {
        await focused(rows.nth(n), top, nav.y)
        await key(tab)
        await focused(checks.nth(n), top, nav.y)
        await key(tab)
      }
      await rows.last().focus()
      await focused(rows.last(), top, nav.y)
      await snap(p, 'long-plan-' + width)
      const scroll = await p.evaluate(() => scrollY)
      assert.ok(scroll > height)
      for (const close of ['Escape', 'Enter']) {
        await key('Enter')
        await dialog.getByRole('heading', { name: longTitle }).waitFor()
        await focused(button('Закрыть'), top, height - safeBottom)
        await key(close)
        await dialog.waitFor({ state: 'hidden' })
        await focused(rows.last(), top, nav.y)
        assert.equal(await p.evaluate(() => scrollY), scroll)
      }
      await key(tab)
      for (const checked of [true, false]) {
        await key('Space')
        await p.getByRole('checkbox', { name: longTitle, checked }).waitFor()
        await focused(checks.last(), top, nav.y)
      }
      await button('Привычки').tap()
      const edited = rows.filter({ hasText: longTitle })
      await edited.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      for (const time of ['06:00', '']) {
        await edited.press('Enter')
        await button('Изменить').press('Enter')
        await p.getByLabel('Время', { exact: true }).fill(time)
        await button('Сохранить').press('Enter')
        await dialog.waitFor({ state: 'hidden' })
        const toast = (await p.getByRole('status').boundingBox())!
        await focused(edited, top, toast.y)
        const position = time ? rows.first() : rows.last()
        assert.equal(await position.locator('strong').textContent(), longTitle)
        assert.equal(await button('Привычки').getAttribute('aria-pressed'), 'true')
        await snap(p, (time ? 'edited-first-' : 'edited-last-') + width)
      }
      await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
      const last = (await button('Выбрать челлендж').boundingBox())!
      assert.ok(last.y + last.height <= nav.y)
      await button('Челленджи').focus()
      await key('Enter')
      await p.getByRole('heading', { name: 'Челленджи', exact: true }).waitFor()
      await key('Shift+' + tab)
      await focused(button('Новый челлендж'), nav.y, height - safeBottom)
      await key('Enter')
      const title = 'Прогулки после обеда ' + width
      await p.getByLabel('Название').fill(title)
      await button('Дополнительные настройки').press('Enter')
      const target = p.getByLabel('Сколько раз')
      await target.fill('14')
      const reduced = 365
      if (width === 375) {
        await p.setViewportSize({ width, height: reduced })
      } else {
        // Simulate a keyboard overlay that does not change the layout viewport.
        await p.evaluate((height) => {
          Object.defineProperty(visualViewport, 'height', { configurable: true, value: height })
          visualViewport!.dispatchEvent(new Event('resize'))
        }, reduced)
      }
      await p.waitForFunction(
        (limit) =>
          Math.abs(document.querySelector('dialog')!.getBoundingClientRect().height - limit) < 1,
        reduced - top - 12,
      )
      await focused(target, top, reduced - safeBottom)
      await snap(p, 'keyboard-field-' + width)
      for (const control of ['Легко +3', 'Средне +6', 'Сложно +9', 'Сохранить черновик']) {
        await key(tab)
        await focused(button(control), top, reduced - safeBottom)
      }
      await snap(p, 'keyboard-save-' + width)
      if (width === 375) await p.setViewportSize({ width, height })
      else
        await p.evaluate(() => {
          Reflect.deleteProperty(visualViewport!, 'height')
          visualViewport!.dispatchEvent(new Event('resize'))
        })
      await p.waitForFunction(
        (height) =>
          Math.abs(document.querySelector('dialog')!.getBoundingClientRect().bottom - height) < 1,
        height,
      )
      await focused(button('Сохранить черновик'), top, height - safeBottom)
      await key('Enter')
      await dialog.waitFor({ state: 'hidden' })
      await p.getByRole('heading', { name: title }).waitFor()
      await focused(button('Новый челлендж'), nav.y, height - safeBottom)
      await checkArchive(p, top, tab, snap)
      await p.close()
    }
    assert.deepEqual(errors, [])
    console.log('OK: 32 items, reordering, archive focus and marks, safe areas and on-screen keyboards')
    await checkAdditions(browser, url, snap)
    await checkDrafts(browser, url, db, snap)
  } finally {
    server.close()
    await db.close()
  }
}
