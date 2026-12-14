import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { chromium, webkit, type Browser, type Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { phoneAddresses } from '../server/network.js'
import { istanbulDate } from '../shared/model.js'

const people = [
  {
    name: 'Лена',
    habit: 'Утренняя зарядка',
    task: 'Вернуть книгу',
    challenge: 'Пройти по набережной',
    kind: 'habit',
    score: 12,
  },
  {
    name: 'Антон',
    habit: 'Записать расходы',
    task: 'Купить билеты',
    challenge: 'Посетить выставку',
    kind: 'task',
    score: 15,
  },
]
type Person = (typeof people)[number]
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const tap = (p: Page, name: string) => button(p, name).tap()
const errors: string[] = []

async function listen(server: Server, address: string) {
  server.listen(0, address)
  await once(server, 'listening')
  return 'http://' + address + ':' + (server.address() as AddressInfo).port + '/'
}

async function invite(mac: Page, origin: string, person: Person, id?: string) {
  const recipient = mac.getByLabel('Для кого')
  await recipient.selectOption(id ?? 'new')
  if (!id) await mac.getByLabel('Имя пользователя').fill(person.name)
  const code = mac.locator('.qr svg')
  await code.waitFor({ state: 'hidden' })
  await button(mac, id ? 'Получить QR-код' : 'Создать приглашение').click()
  // Read only what the camera would see, without inspecting the invitation response.
  const result = spawnSync(
    'swift',
    ['-module-cache-path', 'test-results/swift-cache', 'tests/read-qr.swift'],
    {
      input: await code.screenshot({ scale: id ? 'css' : 'device' }),
      encoding: 'utf8',
      timeout: 60000,
    },
  )
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Не удалось прочитать QR-код через Core Image')
  const link = result.stdout
  assert.ok(link.startsWith(origin + '#invite='), 'QR должен вести на временный сервер телефона')
  const owner = await recipient.inputValue()
  assert.ok(owner.startsWith('user-'))
  if (id) assert.equal(owner, id)
  return { link, owner }
}

async function scan(p: Page, link: string, used = false) {
  // Navigation errors can include the full invitation URL. Keep it out of the report.
  await p.goto(link).catch(() => {
    throw new Error('Не удалось открыть приглашение')
  })
  if (used) await p.getByRole('alert').filter({ hasText: 'уже использован' }).waitFor()
  else await p.getByRole('heading', { name: 'Сегодня', exact: true }).waitFor()
  assert.ok(!new URL(p.url()).hash)
}

async function createPlan(p: Page, person: Person) {
  await p.getByText('Пока нет дел').waitFor()
  const title = p.getByLabel('Название')
  const complete = async (name: string) => {
    await p.getByRole('checkbox', { name, exact: true, checked: false }).tap()
    await p.getByRole('checkbox', { name, exact: true, checked: true }).waitFor()
  }
  await tap(p, 'Добавить привычку')
  await title.fill(person.habit)
  await button(p, 'Создать привычку').press('Enter')
  await complete(person.habit)
  await tap(p, 'Задачи')
  await tap(p, 'Добавить')
  await title.fill(person.task)
  await tap(p, 'Средне +6')
  await tap(p, 'Создать задачу')
  await complete(person.task)
  await tap(p, 'Челленджи')
  await tap(p, 'Создать челлендж')
  if (person.kind === 'habit') await p.getByLabel('Сколько раз').fill('1')
  else {
    await tap(p, 'Задача')
    await tap(p, 'Средне +6')
  }
  await title.fill(person.challenge)
  await tap(p, 'Сохранить черновик')
  await tap(p, 'Опубликовать')
  await p
    .getByRole('article')
    .filter({ hasText: person.challenge })
    .getByRole('button', { name: 'Принять' })
    .tap()
  await complete(person.challenge)
}

async function verify(p: Page, person: Person, owner: string) {
  const capture = async (screen: string) => {
    await p.evaluate(() => document.fonts.ready)
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.screenshot({
      path:
        'test-results/acceptance-' + screen + '-' + p.viewportSize()!.width + '-' + person.kind + '.png',
      animations: 'disabled',
    })
  }
  await p.reload()
  await p.getByRole('checkbox', { name: person.task, checked: true }).waitFor()
  assert.equal(await p.getByRole('checkbox').count(), 3)
  for (const name of [person.habit, person.task, person.challenge])
    assert.ok(await p.getByRole('checkbox', { name, exact: true }).isChecked())
  await capture('day')
  await tap(p, 'Челленджи')
  const completed = p.locator('section').filter({ has: p.getByRole('heading', { name: 'Завершённые' }) })
  await completed.getByRole('heading', { name: person.challenge }).waitFor()
  assert.equal(await completed.getByRole('button').count(), 1)
  await completed.scrollIntoViewIfNeeded()
  await capture('complete')
  await tap(p, 'Прогресс')
  assert.equal(await p.getByText('Всего очков').locator('b').textContent(), String(person.score))
  assert.equal(await p.getByText('Всего выполнений').locator('b').textContent(), '3')
  const recent = p
    .locator('section')
    .filter({ has: p.getByRole('heading', { name: 'Последние отметки' }) })
  for (const name of [person.habit, person.task, person.challenge])
    assert.equal(await recent.getByText(name).count(), 1)
  await capture('stats')
  await tap(p, 'Мой профиль')
  assert.equal(await p.getByLabel('Имя', { exact: true }).inputValue(), person.name)
  assert.equal(await p.locator('.account-id').innerText(), 'Профиль · ' + owner.slice(-8))
  await tap(p, 'Закрыть')
}

async function logout(p: Page) {
  await tap(p, 'Мой профиль')
  await tap(p, 'Выйти')
  await p.getByText(/Вы вышли из профиля/).waitFor()
  assert.equal(await p.locator('.shell, dialog').count(), 0)
}

const adapter = phoneAddresses().next().value
assert.ok(adapter, 'Подключите Mac к доверенной локальной сети')
const db = await connect('memory://')
const day = istanbulDate()
const links: string[] = []
const desktop = createApp(db, { links }, () => day, 'test-results/web')
const mobile = createApp(db, { phone: adapter }, () => day, 'test-results/web')
const browsers: Browser[] = []
try {
  await initialize(db, day)
  const origin = await listen(mobile, adapter.address)
  links.push(origin)
  const local = await listen(desktop, '127.0.0.1')
  assert.equal((await fetch(origin + 'api/phone')).status, 404)
  assert.equal((await fetch(origin + 'api/state?space=personal')).status, 401)
  const chrome = await chromium.launch({ channel: 'chrome' })
  browsers.push(chrome)
  const safari = await webkit.launch()
  browsers.push(safari)
  const mac = await chrome.newPage({ deviceScaleFactor: 2 })
  const phone = async (browser: Browser, width: number, height: number) =>
    browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true, locale: 'ru-RU' })
  const phones = [await phone(safari, 375, 667), await phone(chrome, 430, 932)]
  for (const p of [mac, ...phones]) {
    p.setDefaultTimeout(7500)
    p.on('pageerror', (e) => errors.push(e.name))
  }
  await mac.goto(local)
  await button(mac, 'Открыть на телефоне').click()
  const tickets = []
  for (const [i, person] of people.entries()) {
    const ticket = await invite(mac, origin, person)
    tickets.push(ticket)
    await scan(phones[i], ticket.link)
    await createPlan(phones[i], person)
  }
  assert.notEqual(tickets[0].owner, tickets[1].owner)
  for (const [i, person] of people.entries()) {
    await verify(phones[i], person, tickets[i].owner)
    await logout(phones[i])
    await scan(phones[i], tickets[i].link, true)
  }
  // Swap phones. Neither browser may retain the first user's plan or score.
  await mac.reload()
  await button(mac, 'Открыть на телефоне').click()
  for (const [i, person] of people.entries()) {
    const other = phones[1 - i]
    const fresh = await invite(mac, origin, person, tickets[i].owner)
    await scan(other, fresh.link)
    await verify(other, person, fresh.owner)
    await logout(other)
  }
  await db.transaction(async (q) => {
    assert.equal((await q("SELECT id FROM yd_profiles WHERE id LIKE 'user-%'")).length, 2)
    assert.equal((await q('SELECT owner FROM yd_sessions')).length, 0)
    assert.equal((await q('SELECT owner FROM yd_invites')).length, 0)
  })
  assert.deepEqual(errors, [])
  console.log(
    'OK: 4 QR scans, 2 isolated profiles, tasks, habits, challenges, 12 and 15 points, re-login on opposite phones, logout',
  )
} finally {
  await Promise.all(browsers.map((b) => b.close()))
  await Promise.all([desktop, mobile].map((s) => new Promise<void>((done) => s.close(() => done()))))
  await db.close()
}
