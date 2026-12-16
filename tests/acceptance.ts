import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit, type Browser, type Page, type Route } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { installation } from '../server/installation.js'
import { phoneAddresses } from '../server/network.js'
import { istanbulDate, shift } from '../shared/model.js'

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
const copiedHabit = 'Личная зарядка'
const publicTitle = 'Пять минут на воздухе'
const publicRules = 'Выйти из дома и немного пройтись.'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const tap = (p: Page, name: string) => button(p, name).tap()
const errors: string[] = []

async function listen(server: Server, address: string, previous?: string) {
  server.listen(previous ? Number(new URL(previous).port) : 0, address)
  await once(server, 'listening')
  return 'http://' + address + ':' + (server.address() as AddressInfo).port + '/'
}

async function start(
  dir: string,
  address: string,
  day: string | (() => string),
  previous?: { origin: string; local: string },
) {
  const db = await connect(dir)
  const links: string[] = []
  const today = typeof day === 'string' ? () => day : day
  // Only the static files change. Invitations always belong to this temporary database.
  const root = process.argv.includes('--preview') ? installation(['--preview']).root : 'test-results/web'
  const desktop = createApp(db, { links }, today, root)
  const mobile = createApp(db, { phone: { address } }, today, root)
  async function close() {
    await Promise.all([desktop.stop(), mobile.stop()])
    await db.close()
  }
  try {
    await initialize(db, today())
    const origin = await listen(mobile, address, previous?.origin)
    links.push(origin)
    const local = await listen(desktop, '127.0.0.1', previous?.local)
    assert.equal((await fetch(origin + 'api/phone')).status, 404)
    assert.equal((await fetch(origin + 'api/state?space=personal')).status, 401)
    assert.equal((await fetch(origin + 'api/community?space=personal')).status, 401)
    assert.equal((await fetch(local + 'api/community?space=demo')).status, 400)
    assert.equal((await fetch(origin + 'api/discipline?space=personal')).status, 401)
    assert.equal((await fetch(local + 'api/discipline?space=demo')).status, 400)
    return { db, origin, local, close }
  } catch (error) {
    await close()
    throw error
  }
}

async function getCode(mac: Page, origin: string, creating = false) {
  const code = mac.locator('.qr svg')
  await code.waitFor({ state: 'hidden' })
  await button(mac, creating ? 'Создать приглашение' : 'Получить QR-код').click()
  // Read only what the camera would see, without inspecting the invitation response.
  const result = spawnSync(
    'swift',
    ['-module-cache-path', 'test-results/swift-cache', 'tests/read-qr.swift'],
    {
      input: await code.screenshot({ scale: creating ? 'device' : 'css' }),
      encoding: 'utf8',
      timeout: 60000,
    },
  )
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Не удалось прочитать QR-код через Core Image')
  const link = result.stdout
  assert.ok(link.startsWith(origin + '#invite='), 'QR должен вести на временный сервер телефона')
  return link
}

async function invite(mac: Page, origin: string, person: Person, id?: string) {
  const recipient = mac.getByLabel('Для кого')
  await recipient.selectOption(id ?? 'new')
  if (!id) await mac.getByLabel('Имя пользователя').fill(person.name)
  const link = await getCode(mac, origin, !id)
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
  const welcome = p.getByRole('region', { name: 'Начать вместе' })
  await welcome.getByText('Владелец Mac · Вы уже друзья').waitFor()
  await p.getByText('Привычки и задачи видите только вы.').waitFor()
  assert.equal(await welcome.getByRole('article').count(), 0)
  assert.equal(await p.getByText(/Утренняя прогулка|Забрать посылку/).count(), 0)
  await p.screenshot({ path: 'test-results/acceptance-welcome-' + p.viewportSize()!.width + '.png' })
  await tap(p, 'Профиль · Организатор')
  await p.getByRole('region', { name: 'Публичный профиль' }).getByText('Вы друзья').waitFor()
  assert.equal(await p.getByText(/Утренняя прогулка|Забрать посылку/).count(), 0)
  await tap(p, 'Назад')
  await welcome.waitFor()
  const title = p.getByLabel('Название')
  const complete = async (name: string) => {
    await p.getByRole('checkbox', { name, exact: true, checked: false }).tap()
    await p.getByRole('checkbox', { name, exact: true, checked: true }).waitFor()
  }
  await tap(p, 'Добавить привычку')
  await title.fill(person.habit)
  await button(p, 'Создать привычку').press('Enter')
  await complete(person.habit)
  assert.equal(await welcome.count(), 0)
  await tap(p, 'Мой прогресс')
  await p.getByText('1 день практики', { exact: true }).waitFor()
  await button(p, 'Поддержка друзей').waitFor()
  await tap(p, 'Поделиться достижением')
  await p.getByRole('dialog').getByText(person.habit, { exact: true }).waitFor()
  await tap(p, 'Оставить личным')
  await tap(p, 'Сегодня')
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
    await tap(p, 'Дополнительные настройки')
    await tap(p, 'Разовое событие')
    await tap(p, 'Средне +6')
  }
  await title.fill(person.challenge)
  await tap(p, 'Сохранить черновик')
  await tap(p, 'Только себе')
  await p
    .getByRole('article')
    .filter({ hasText: person.challenge })
    .getByRole('button', { name: 'Принять' })
    .tap()
  await complete(person.challenge)
}

async function checkTotals(p: Page, count: number, score: number) {
  assert.equal(await p.getByText('Всего выполнений').locator('b').textContent(), String(count))
  assert.equal(await p.getByText('Всего очков').locator('b').textContent(), String(score))
}

async function verify(
  p: Page,
  person: Person,
  owner: string,
  copied = false,
  joined = false,
  firstVisit = false,
) {
  const expected = [person.habit, person.task, person.challenge]
  if (copied) expected.push(copiedHabit)
  if (joined) expected.push(publicTitle)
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
  assert.equal(await p.getByRole('checkbox').count(), expected.length)
  for (const name of expected)
    assert.ok(await p.getByRole('checkbox', { name, exact: true }).isChecked())
  await capture('day')
  await tap(p, 'Челленджи')
  const completed = p.locator('section').filter({ has: p.getByRole('heading', { name: 'Завершённые' }) })
  await completed.getByRole('heading', { name: person.challenge }).waitFor()
  assert.equal(await completed.getByRole('button').count(), joined ? 2 : 1)
  if (joined) await completed.getByRole('heading', { name: publicTitle }).waitFor()
  await completed.scrollIntoViewIfNeeded()
  await capture('complete')
  await tap(p, 'Прогресс')
  await checkTotals(p, expected.length, person.score + 3 * (Number(copied) + Number(joined)))
  const recent = p
    .locator('section')
    .filter({ has: p.getByRole('heading', { name: 'Последние отметки' }) })
  for (const name of expected) assert.equal(await recent.getByText(name).count(), 1)
  await capture('stats')
  await tap(p, 'Мой профиль')
  assert.equal(await p.getByLabel('Имя', { exact: true }).inputValue(), person.name)
  assert.equal(await p.locator('.account-id').innerText(), 'Профиль · ' + owner.slice(-8))
  if (person === people[0]) {
    await tap(p, 'Выбрать аватар')
    if (firstVisit) {
      assert.equal(await button(p, 'Солнце').getAttribute('aria-pressed'), 'false')
      await tap(p, 'Солнце')
      await p.screenshot({ path: 'test-results/acceptance-avatars.png' })
      await tap(p, 'Сохранить')
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      await tap(p, 'Мой профиль')
    } else assert.equal(await button(p, 'Солнце').getAttribute('aria-pressed'), 'true')
    await p.locator('.mobile-profile [data-avatar=sun] svg').waitFor({ state: 'attached' })
    await tap(p, 'Как меня видят')
    await p
      .getByRole('region', { name: 'Публичный профиль' })
      .getByRole('heading', { name: person.name })
      .waitFor()
    await p.locator('.member-card [data-avatar=sun] svg').waitFor()
    assert.ok(!(await p.locator('main').innerText()).includes(person.task))
    await tap(p, 'Назад')
    await p.getByRole('dialog', { name: 'Личный профиль' }).waitFor()
  }
  await tap(p, 'Закрыть')
}

async function checkConnections(phones: Page[], owners: string[], returning: boolean) {
  for (const [i, phone] of phones.entries()) {
    const other = people[1 - i]
    await tap(phone, 'Лента сообщества')
    await tap(phone, 'Люди')
    const list = phone.getByRole('region', { name: 'Люди' })
    await list.getByText('Владелец Mac').waitFor()
    await list.getByText('Вы друзья').first().waitFor()
    assert.ok(!(await list.innerText()).includes(other.habit))
    const person = list.getByRole('article', { name: other.name })
    const search = phone.getByLabel('Найти человека')
    await search.fill(i ? owners[1 - i].slice(-8) : other.name.toUpperCase())
    await person.waitFor()
    assert.equal(await list.getByRole('article').count(), 1)
    if (i === 1) {
      await person.getByRole('button', { name: 'Профиль · ' + other.name }).tap()
      const card = phone.getByRole('region', { name: 'Публичный профиль' })
      await card.getByRole('heading', { name: other.name }).waitFor()
      await card.locator('[data-avatar=sun] svg').waitFor()
      await card.getByText(owners[0].slice(-8)).waitFor()
      assert.ok(!(await phone.locator('main').innerText()).includes(other.task))
      await tap(phone, 'Назад')
      await person.waitFor()
      assert.equal(await search.inputValue(), owners[0].slice(-8))
    }
    if (returning) {
      await person.getByText(i ? 'Вы подписаны' : 'Вы друзья').waitFor()
      await person.getByRole('button', { name: 'Отписаться' }).tap()
      if (i === 0) await tap(phone, 'Подтвердить отписку')
      await person.getByRole('button', { name: 'Подписаться' }).waitFor()
    } else {
      if (i === 1) await person.getByText('Подписан на вас').waitFor()
      await person.getByRole('button', { name: 'Подписаться' }).tap()
      await person.getByText(i ? 'Вы друзья' : 'Вы подписаны').waitFor()
    }
    await search.fill('')
    await list.getByRole('button', { name: /Друзья/ }).tap()
    assert.equal(await list.getByRole('article').count(), !returning && i ? 2 : 1)
    const buttons = list.getByRole('group').getByRole('button')
    assert.equal(
      await buttons.evaluateAll(
        (items) => new Set(items.map((item) => item.getBoundingClientRect().top)).size,
      ),
      1,
    )
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await phone.screenshot({
      path: 'test-results/acceptance-community-' + phone.viewportSize()!.width + '.png',
    })
  }
}

async function checkSupport([writer, reader]: Page[], owners: string[]) {
  const support = (p: Page) => p.getByRole('region', { name: 'Поддержка друзей' })
  const own = support(writer).getByRole('article', { name: 'Моя просьба' })
  const incoming = support(reader).getByRole('article', { name: 'Просьба друга' })
  const refresh = async (p: Page) => {
    const updated = p.waitForResponse(
      (r) => r.url().includes('/api/community?') && r.request().method() === 'GET',
    )
    await tap(p, 'Обновить сообщество')
    return (await (await updated).json()).support.requests
  }
  await tap(writer, 'Прогресс')
  await tap(writer, 'Поддержка друзей')
  await tap(reader, 'Лента')
  await tap(writer, 'Попросить поддержки')
  assert.ok(await button(writer, 'Отправить другу').isDisabled())
  const choose = writer.getByLabel('Кого попросить')
  await choose.selectOption(owners[1])
  await writer.getByText('Получатель · ' + people[1].name + ' · ' + owners[1].slice(-8)).waitFor()
  await writer.screenshot({ path: 'test-results/acceptance-support-preview.png' })
  await tap(writer, 'Отмена')
  assert.deepEqual(await refresh(reader), [])
  await tap(writer, 'Попросить поддержки')
  await choose.selectOption(owners[1])
  await tap(writer, 'Отправить другу')
  await own.waitFor()
  const [message] = await refresh(reader)
  assert.deepEqual(message, { id: message.id, peer: owners[0], sent: false, reply: null })
  await incoming.getByText(people[0].name).waitFor()
  assert.ok(!(await incoming.innerText()).includes(people[0].habit))
  const reply = async (label: string, pressed = true) => {
    await incoming.getByRole('button', { name: label }).tap()
    await incoming.getByRole('button', { name: label, pressed }).waitFor()
  }
  await reply('Я рядом')
  await reply('Обнимаю')
  await reply('Обнимаю', false)
  assert.equal((await refresh(writer))[0].reply, null)
  await reply('Верю в тебя')
  assert.equal((await refresh(writer))[0].reply, 'believe')
  await own.getByText('Ответ друга · Верю в тебя').waitFor()
  for (const p of [writer, reader]) {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.screenshot({ path: 'test-results/acceptance-support-' + p.viewportSize()!.width + '.png' })
  }
  await tap(reader, 'Мои записи')
  assert.equal(await support(reader).count(), 0)
  await tap(reader, 'Лента')
  await incoming.waitFor()
  await tap(writer, 'Убрать просьбу')
  await own.waitFor({ state: 'hidden' })
  assert.deepEqual(await refresh(reader), [])
  await incoming.waitFor({ state: 'hidden' })
}

async function checkSharing([writer, reader]: Page[], returning: boolean) {
  const { habit, name, task, challenge } = people[0]
  const post = (p: Page) => p.getByRole('article', { name: habit, exact: true })
  const react = async (label: string, pressed = true) => {
    await tap(reader, label)
    await reader.getByRole('button', { name: label, pressed, exact: true }).waitFor()
  }
  const refresh = async (p: Page) => {
    const response = p.waitForResponse(
      (r) => r.url().includes('/api/community?') && r.request().method() === 'GET',
    )
    await tap(p, 'Обновить сообщество')
    const json = await (await response).json()
    for (const hidden of [
      task,
      challenge,
      copiedHabit,
      '"time":',
      '"days":',
      '"log":',
      '"item":',
      '"shareStart":',
    ])
      assert.ok(!JSON.stringify(json).includes(hidden))
    return json.posts
  }
  await tap(reader, 'Лента')
  assert.deepEqual(await refresh(reader), [])
  if (!returning) {
    await tap(writer, 'Сегодня')
    const preview = async () => {
      await writer.locator('.item-open').filter({ hasText: habit }).tap()
      await tap(writer, 'Поделиться достижением')
      await writer.getByRole('dialog').getByText('1 выполнение', { exact: true }).waitFor()
    }
    await preview()
    await writer.screenshot({ path: 'test-results/acceptance-preview.png' })
    await tap(writer, 'Оставить личным')
    assert.deepEqual(await refresh(reader), [])
    await tap(writer, 'Поделиться…')
    await writer.getByRole('dialog').getByText(habit, { exact: true }).waitFor()
    await tap(writer, 'Опубликовать для всех')
    await post(writer).waitFor()
    assert.equal((await refresh(reader)).length, 1)
    await post(reader).waitFor()
    assert.equal(await button(reader, 'Убрать').count(), 0)
    await react('Поддерживаю')
    await react('Браво')
    assert.equal(await button(reader, 'Поддерживаю').getAttribute('aria-pressed'), 'false')
    await react('Браво', false)
    await react('Огонь')
    await tap(reader, 'Профиль · ' + name)
    await reader.getByRole('region', { name: 'Публичный профиль' }).getByText('Вы друзья').waitFor()
    await post(reader).getByRole('button', { name: 'Огонь', pressed: true }).waitFor()
    await reader.screenshot({ path: 'test-results/acceptance-profile-feed.png' })
    await tap(reader, 'Назад')
    await post(reader).waitFor()
    await refresh(writer)
  } else {
    // Both participants unfollowed each other after signing in on the opposite browsers.
    // The voluntary publication still exists on its author's profile.
    await tap(reader, 'Люди')
    await tap(reader, 'Профиль · ' + name)
    await post(reader).waitFor()
    await reader.getByRole('button', { name: 'Огонь', pressed: true }).waitFor()
    await tap(writer, 'Мои записи')
  }
  await post(writer).getByLabel('Огонь 1').waitFor()
  for (const p of [writer, reader]) {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.screenshot({
      path:
        'test-results/acceptance-' +
        (p === reader ? 'reader' : 'writer') +
        '-' +
        p.viewportSize()!.width +
        '.png',
    })
  }
  assert.equal(await button(writer, 'Хочу так же').count(), 0)
  await tap(reader, 'Хочу так же')
  assert.equal(await reader.getByLabel('Название').inputValue(), habit)
  await reader.getByRole('dialog').getByText(name, { exact: true }).waitFor()
  const consent = reader.getByRole('checkbox', { name: 'Учесть мой старт у автора' })
  assert.ok(!(await consent.isChecked()))
  const save = button(reader, 'Создать привычку')
  assert.ok(await save.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
  assert.ok(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await reader.screenshot({
    path: 'test-results/acceptance-idea-' + reader.viewportSize()!.width + '.png',
  })
  if (!returning) {
    await reader.getByRole('button', { name: /Сфера и сложность/ }).tap()
    await reader.getByLabel('Сфера жизни').selectOption({ label: 'Развитие' })
    await tap(reader, 'Средне +6')
    await reader.getByRole('button', { name: /Сфера и сложность.*Развитие.*6/ }).tap()
    await tap(reader, 'Закрыть')
    assert.equal((await refresh(writer))[0].starts, null)
  } else {
    await reader.getByLabel('Название').fill(copiedHabit)
    await consent.tap()
    assert.ok(await consent.isChecked())
    await tap(reader, 'Создать привычку')
    const mark = (checked: boolean) => reader.getByRole('checkbox', { name: copiedHabit, checked })
    await mark(false).waitFor()
    assert.equal((await refresh(writer))[0].starts, null)
    await mark(false).tap()
    await mark(true).waitFor()
    await reader.getByRole('status').filter({ hasText: 'Старт учтён у автора' }).waitFor()
    assert.equal((await refresh(writer))[0].starts, 1)
    await mark(true).tap()
    await mark(false).waitFor()
    await reader.getByRole('status').filter({ hasText: 'Старт больше не учитывается' }).waitFor()
    assert.equal((await refresh(writer))[0].starts, null)
    await mark(false).tap()
    await mark(true).waitFor()
    assert.equal((await refresh(writer))[0].starts, 1)
    const result = post(writer).getByText('По вашему примеру начал 1 человек')
    await result.waitFor()
    await writer.screenshot({ path: 'test-results/acceptance-start.png' })
    await tap(writer, 'Прогресс')
    await tap(writer, 'Влияние')
    const impact = writer.getByRole('region', { name: 'Моё влияние' })
    await impact.waitFor()
    assert.deepEqual(await impact.locator('.impact-stat b').allTextContents(), ['1', '1', '1'])
    await tap(writer, 'Лента сообщества')
    await tap(writer, 'Мои записи')
    await result.waitFor()
    await tap(writer, 'Как меня видят')
    await writer.getByRole('region', { name: 'Публичный профиль' }).waitFor()
    await post(writer).getByLabel('Огонь 1').waitFor()
    assert.equal(await button(writer, 'Убрать').count(), 0)
    assert.equal(await button(writer, 'Хочу так же').count(), 0)
    assert.equal(await result.count(), 0)
    assert.equal((await refresh(writer))[0].starts, null)
    await writer.getByRole('region', { name: 'Созданные челленджи' }).getByText(publicTitle).waitFor()
    await writer.screenshot({ path: 'test-results/acceptance-self-profile.png', fullPage: true })
    await tap(writer, 'Назад')
    await result.waitFor()
    await tap(reader, 'Лента сообщества')
    await tap(reader, 'Люди')
    await tap(reader, 'Профиль · ' + name)
    await post(reader).waitFor()
    assert.equal((await refresh(reader))[0].starts, null)
    await tap(reader, 'Открыть мою привычку')
    await reader.getByRole('dialog').getByText(copiedHabit, { exact: true }).waitFor()
    await reader.getByRole('dialog').getByText(name, { exact: true }).waitFor()
    await reader.getByText(/Старт учтён. Автор видит только/).waitFor()
    assert.equal(await button(reader, 'Поблагодарить автора').count(), 0)
    assert.ok(await consent.isChecked())
    await consent.tap()
    await reader.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.equal((await refresh(writer))[0].starts, null)
    await result.waitFor({ state: 'hidden' })
    await tap(writer, 'Убрать')
    await tap(writer, 'Отмена')
    await tap(writer, 'Убрать')
    await tap(writer, 'Убрать запись')
    await post(writer).waitFor({ state: 'hidden' })
    assert.deepEqual(await refresh(reader), [])
    // The achievement is gone, the separate invitation on the author's page remains.
    await post(reader).waitFor({ state: 'hidden' })
    await reader.getByRole('region', { name: 'Созданные челленджи' }).getByText(publicTitle).waitFor()
    await tap(writer, 'Сегодня')
    await writer.getByRole('checkbox', { name: habit, checked: true }).waitFor()
  }
}

async function checkPublicChallenges([writer, reader]: Page[], returning: boolean) {
  const card = (p: Page) => p.getByRole('article', { name: publicTitle })
  const snap = async (p: Page, name: string) => {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.screenshot({
      path: 'test-results/acceptance-public-' + name + '-' + p.viewportSize()!.width + '.png',
    })
  }
  const result = async () => {
    await tap(reader, 'Челленджи')
    await reader.getByRole('button', { name: new RegExp(publicTitle + '.*Посмотреть результат') }).tap()
    await reader.getByRole('dialog').getByText(publicRules).waitFor()
    await button(reader, 'Снять отметку').waitFor()
    if (returning) await reader.getByText('Челлендж снят с публикации.', { exact: false }).waitFor()
    await tap(reader, 'Закрыть')
  }
  await tap(writer, 'Челленджи')
  if (!returning) {
    await tap(writer, 'Создать челлендж')
    await writer.getByLabel('Название').fill(publicTitle)
    await writer.getByLabel('Условия').fill(publicRules)
    await snap(writer, 'quick')
    await tap(writer, 'Дополнительные настройки')
    await tap(writer, 'Разовое событие')
    await tap(writer, 'Общие даты')
    await tap(writer, 'Сохранить черновик')
    await tap(writer, 'В сообщество')
    await writer.getByRole('dialog').getByText(publicRules).waitFor()
    await snap(writer, 'preview')
    await tap(writer, 'Оставить черновиком')
    await tap(reader, 'Челленджи')
    await tap(reader, 'Общие')
    await reader.getByText('Пока нет общих челленджей').waitFor()
    assert.equal(await reader.getByText(publicTitle).count(), 0)
    await tap(writer, 'В сообщество')
    await tap(writer, 'Опубликовать для всех')
    await card(writer).waitFor()
    await tap(reader, 'Обновить челленджи')
    await card(reader).waitFor()
    const search = reader.getByLabel('Найти челлендж')
    await search.fill(people[0].challenge)
    await reader.getByText('Ничего не нашли').waitFor()
    await search.fill(people[0].name.toUpperCase())
    await card(reader).waitFor()
    await search.fill('воздухе')
    await tap(reader, 'Из подписок')
    await tap(reader, 'Можно вступить')
    await card(reader).waitFor()
    await snap(reader, 'search')
    await tap(reader, 'Условия и участники')
    await tap(reader, 'Профиль автора · ' + people[0].name)
    await reader.getByRole('region', { name: 'Созданные челленджи' }).getByText(publicTitle).waitFor()
    await reader.getByRole('region', { name: 'Публичный профиль' }).getByText('Вы друзья').waitFor()
    await snap(reader, 'author-profile')
    await tap(reader, 'Назад')
    await reader.getByRole('dialog').getByText(publicRules).waitFor()
    await tap(reader, 'Закрыть')
    assert.equal(await search.inputValue(), 'воздухе')
    for (const filter of ['Из подписок', 'Можно вступить']) {
      assert.equal(await button(reader, filter).getAttribute('aria-pressed'), 'true')
    }
    await tap(reader, 'Лента сообщества')
    await reader
      .getByRole('region', { name: 'Приглашения в челленджи' })
      .getByRole('button', { name: new RegExp(publicTitle) })
      .tap()
    await reader.getByRole('dialog').getByText(publicRules).waitFor()
    await reader.getByRole('dialog').getByText('Дата для всех').waitFor()
    await snap(reader, 'join')
    assert.equal(await button(reader, 'Снять с публикации').count(), 0)
    await tap(reader, 'Вступить и добавить в план')
    await reader.getByRole('checkbox', { name: publicTitle, checked: false }).tap()
    await reader.getByRole('checkbox', { name: publicTitle, checked: true }).waitFor()
    await result()
    await tap(reader, 'Прогресс')
    await tap(reader, 'Рейтинг')
    await reader.getByRole('region', { name: 'Моя дисциплина' }).getByText('1 день').waitFor()
    await tap(reader, 'Войти в рейтинг')
    await tap(reader, 'Показывать мой результат')
    await button(reader, 'Скрыть из рейтинга').waitFor()
    await tap(writer, 'Обновить челленджи')
  } else {
    // Both participants have unfollowed each other. The opted-in score is
    // still visible in the community until its owner withdraws consent.
    await tap(writer, 'Прогресс')
    await tap(writer, 'Рейтинг')
    await writer.getByText('Здесь будут результаты друзей').waitFor()
    await tap(writer, 'Все')
    const board = writer.getByRole('list', { name: 'Общий рейтинг' })
    await board.getByText(people[1].name).waitFor()
    await board.getByText('1 день').waitFor()
    await tap(reader, 'Прогресс')
    await tap(reader, 'Рейтинг')
    await tap(reader, 'Скрыть из рейтинга')
    await reader.getByText('Вы скрыты').waitFor()
    await tap(writer, 'Обновить рейтинг')
    await writer.getByText('Пока нет участников', { exact: true }).waitFor()
    assert.equal(await board.count(), 0)
    await tap(writer, 'Челленджи')
    await tap(writer, 'Общие')
    await tap(reader, 'Челленджи')
    await tap(reader, 'Общие')
    await card(reader).getByText('Вы участвуете').waitFor()
    await tap(reader, 'Условия и участники')
    await button(reader, 'Мой результат').waitFor()
    assert.equal(await button(reader, 'Вступить и добавить в план').count(), 0)
    await snap(reader, 'member')
    await tap(reader, 'Мой результат')
    await tap(reader, 'Выйти из челленджа')
    await card(reader).getByText('У вас в архиве').waitFor()
    await tap(writer, 'Обновить челленджи')
    await card(writer).getByText('Пока без участников').waitFor()
    await tap(reader, 'Условия и участники')
    await tap(reader, 'Открыть в архиве')
    await tap(reader, 'Вернуться в челлендж')
    await card(reader).getByText('Вы участвуете').waitFor()
    await tap(writer, 'Обновить челленджи')
  }
  await card(writer).getByText('Участников · 1').waitFor()
  await tap(writer, 'Условия и участники')
  const dialog = writer.getByRole('dialog')
  await dialog.getByRole('list', { name: 'Участники' }).getByText(people[1].name).waitFor()
  assert.equal(await dialog.getByText('Выполнено 1 из 1').count(), 0)
  assert.ok(
    await button(writer, 'Снять с публикации').evaluate(
      (el) => el.getBoundingClientRect().bottom <= innerHeight,
    ),
  )
  await snap(writer, 'author')
  await tap(writer, 'Профиль участника · ' + people[1].name)
  const member = writer.getByRole('region', { name: 'Публичный профиль' })
  await member.getByRole('heading', { name: people[1].name }).waitFor()
  const participation = writer.getByRole('region', { name: 'Участие в челленджах' })
  await participation.getByText(publicTitle).waitFor()
  const text = await writer.locator('main').innerText()
  for (const hidden of [
    people[1].habit,
    people[1].task,
    people[1].challenge,
    copiedHabit,
    'Выполнено 1 из 1',
    '+3',
  ])
    assert.ok(!text.includes(hidden))
  await snap(writer, 'participant-profile')
  await participation.getByRole('button', { name: new RegExp(publicTitle) }).tap()
  await dialog.getByText(publicRules).waitFor()
  await tap(writer, 'Закрыть')
  await tap(writer, 'Назад')
  await dialog.getByText(publicRules).waitFor()
  if (returning) {
    await tap(writer, 'Снять с публикации')
    await tap(writer, 'Отмена')
    await tap(writer, 'Снять с публикации')
    await tap(writer, 'Подтвердить снятие')
    await card(writer).waitFor({ state: 'hidden' })
    await tap(reader, 'Обновить челленджи')
    await card(reader).waitFor({ state: 'hidden' })
    await result()
  } else await tap(writer, 'Закрыть')
}

const stagedTitle = 'Выходные в городе'
const explore = 'Выбрать новый маршрут'
const visit = 'Сходить на выставку'
async function checkStageSharing([writer, reader]: Page[]) {
  await tap(writer, 'Челленджи')
  await tap(writer, 'Создать челлендж')
  await writer.getByLabel('Название').fill(stagedTitle)
  await tap(writer, 'Дополнительные настройки')
  await tap(writer, 'По этапам')
  await writer.getByLabel('Этап 1', { exact: true }).fill(explore)
  await writer.getByLabel('Этап 2', { exact: true }).fill(visit)
  await tap(writer, 'Сохранить черновик')
  await tap(writer, 'В сообщество')
  await writer.getByRole('dialog').getByText(visit, { exact: true }).waitFor()
  await tap(writer, 'Опубликовать для всех')
  const card = writer.getByRole('article', { name: stagedTitle })
  await card.waitFor()
  await tap(reader, 'Челленджи')
  await tap(reader, 'Общие')
  await reader.getByLabel('Найти челлендж').fill('маршрут')
  await reader
    .getByRole('article', { name: stagedTitle })
    .getByRole('button', { name: 'Условия и участники' })
    .tap()
  await reader.getByRole('dialog').getByText(visit, { exact: true }).waitFor()
  await tap(reader, 'Вступить и добавить в план')
  await reader.locator('.item-open').filter({ hasText: stagedTitle }).tap()
  await tap(reader, 'Этап 2 · ' + visit)
  await tap(reader, 'Выполнить этап 2')
  await reader.getByRole('checkbox', { name: stagedTitle, checked: true }).waitFor()
  await tap(writer, 'Обновить челленджи')
  await card.getByText('Участников · 1').waitFor()
  await card.getByRole('button', { name: 'Условия и участники' }).tap()
  const dialog = writer.getByRole('dialog')
  await dialog.getByRole('list', { name: 'Участники' }).getByText(people[1].name).waitFor()
  assert.equal(await dialog.getByText(/Выполнено ·|Мои этапы/).count(), 0)
  await tap(writer, 'Снять с публикации')
  await tap(writer, 'Подтвердить снятие')
  await card.waitFor({ state: 'hidden' })
}

async function checkStageAfterRestart(p: Page) {
  await tap(p, 'Прогресс')
  await checkTotals(p, 6, 24)
  await tap(p, 'Сегодня')
  const row = p.locator('.item-open').filter({ hasText: stagedTitle })
  await row.getByText('Этап 2 · ' + visit).tap()
  const dialog = p.getByRole('dialog')
  await dialog.getByText(/Челлендж снят с публикации/).waitFor()
  const stages = dialog.getByRole('list', { name: 'Мои этапы' })
  await stages.getByText(explore, { exact: true }).waitFor()
  assert.equal(await stages.getByText(/Выполнено ·/).count(), 1)
  await stages.scrollIntoViewIfNeeded()
  await p.screenshot({ path: 'test-results/acceptance-stages-after-restart.png' })
  await tap(p, 'Снять отметку · этап 2')
  await row.getByText('Этап 1 · ' + explore).tap()
  await tap(p, 'Выйти из челленджа')
  await row.waitFor({ state: 'hidden' })
}

async function logout(p: Page) {
  await tap(p, 'Мой профиль')
  await tap(p, 'Выйти')
  await p.getByText(/Вы вышли из профиля/).waitFor()
  assert.equal(await p.locator('.shell, dialog').count(), 0)
}

async function readPlan(local: string, space: 'demo' | 'personal') {
  const res = await fetch(local + 'api/state?space=' + space)
  assert.equal(res.status, 200)
  return res.json()
}

async function checkOwner(mac: Page, phones: Page[], local: string, origin: string) {
  const demo = await readPlan(local, 'demo')
  assert.equal(demo.items.length, 6)
  await mac.goto(local)
  const signIn = async (p: Page) => {
    await button(mac, 'Открыть на телефоне').click()
    const recipient = mac.getByLabel('Для кого')
    assert.equal(await recipient.inputValue(), 'personal')
    await recipient.selectOption({ label: 'Мой телефон' })
    const link = await getCode(mac, origin)
    await scan(p, link)
    await mac.locator('.qr svg').waitFor({ state: 'hidden' })
    await mac.getByRole('dialog').getByText('Код использован').waitFor()
    await button(mac, 'Готово').click()
    return link
  }
  const saved: string[] = []
  const verifyPersonal = async (p: Page) => {
    for (const name of saved)
      await p.getByRole('checkbox', { name, exact: true, checked: true }).waitFor()
    assert.equal(await p.getByRole('checkbox').count(), saved.length)
    assert.equal(await button(p, 'Демо').count(), 0)
  }
  for (const [i, p] of phones.entries()) {
    const first = i === 0
    const link = await signIn(p)
    await button(p, 'Лента сообщества').waitFor()
    await verifyPersonal(p)
    await tap(p, 'Мой профиль')
    await tap(p, 'Вернуться в демо')
    await p.getByRole('checkbox', { name: 'Стакан воды', checked: true }).waitFor()
    assert.equal(await p.getByRole('checkbox').count(), demo.items.length)
    await tap(p, 'Личный план и лента')
    await tap(p, 'Лента сообщества')
    await button(p, 'Люди').waitFor()
    await tap(p, 'Сегодня')
    if (first) await p.getByText('Пока нет дел').waitFor()
    await verifyPersonal(p)
    const name = first ? 'Утренняя прогулка' : 'Забрать посылку'
    if (!first) await tap(p, 'Задачи')
    await tap(p, 'Добавить')
    await p.getByLabel('Название').fill(name)
    await tap(p, first ? 'Создать привычку' : 'Создать задачу')
    await p.getByRole('checkbox', { name, checked: false }).tap()
    await p.getByRole('checkbox', { name, checked: true }).waitFor()
    saved.push(name)
    if (first) {
      await button(mac, 'Личный план и лента').click()
    } else {
      // The Mac already has the personal plan open when the second phone saves.
      await mac.evaluate(() => window.dispatchEvent(new Event('focus')))
    }
    await verifyPersonal(mac)
    await logout(p)
    await scan(p, link, true)
    await signIn(p)
    await verifyPersonal(p)
    await tap(p, 'Прогресс')
    await checkTotals(p, saved.length, saved.length * 3)
    await logout(p)
  }
  await button(mac, 'Прогресс').click()
  await checkTotals(mac, 2, 6)
  await button(mac, 'Мой профиль').click()
  await button(mac, 'Вернуться в демо').click()
  await mac.getByRole('checkbox', { name: 'Стакан воды', checked: true }).waitFor()
  assert.deepEqual(await readPlan(local, 'demo'), demo)
  return readPlan(local, 'personal')
}

async function loseMarkResponse(p: Page, person: Person) {
  await tap(p, 'Сегодня')
  const check = (checked: boolean) =>
    p.getByRole('checkbox', { name: person.task, exact: true, checked })
  await check(true).tap()
  await check(false).waitFor()
  // Commit the mark on the Mac, but interrupt its response on the way back to the phone.
  let delta: number | undefined
  const drop = async (route: Route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch()
    delta = (await response.json()).markDelta
    await route.abort('failed')
  }
  await p.route('**/api/state*', drop)
  await check(false).tap()
  await p.getByRole('alert').filter({ hasText: 'Нет ответа от Mac' }).waitFor()
  await p.unroute('**/api/state*', drop)
  assert.equal(delta, 6)
}

// Rehearse the short two-person README route with a clean owner account. A
// separate database keeps this entirely independent of the restart scenarios.
async function checkWalkthrough(
  macBrowser: Browser,
  phoneBrowser: Browser,
  address: string,
  day: string,
) {
  let today = day
  const server = await start('memory://', address, () => today)
  const { local, origin } = server
  const mac = await macBrowser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 2 })
  const phone = await phoneBrowser.newPage({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  })
  const habit = 'Читать 10 минут'
  const copy = 'Читать одну страницу'
  const challenge = 'Семь вечеров с книгой'
  const click = (name: string) => button(mac, name).click()
  const post = mac.getByRole('article', { name: habit, exact: true })
  const card = mac.getByRole('article', { name: challenge, exact: true })
  const snapshot = async (p: Page, step: string) => {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.screenshot({
      path: 'test-results/walkthrough-' + step + '.png',
      scale: 'css',
      animations: 'disabled',
    })
  }
  for (const p of [mac, phone]) {
    p.setDefaultTimeout(7500)
    p.on('pageerror', (e) => errors.push(e.name))
  }
  try {
    await mac.goto(local)
    await click('Мой профиль')
    await click('Открыть личный план')
    await mac.getByText('Пока нет дел').waitFor()
    await click('Добавить')
    await mac.getByLabel('Название').fill(habit)
    await click('Выбрать значок')
    await click('Книга')
    await mac.getByLabel('Сфера жизни').selectOption({ label: 'Развитие' })
    await click('Создать привычку')
    await mac.getByRole('checkbox', { name: habit, checked: false }).click()
    await click('Поделиться…')
    await mac.getByRole('dialog').getByText(habit, { exact: true }).waitFor()
    await click('Опубликовать для всех')
    await post.waitFor()
    await click('Открыть на телефоне')
    const guest = await invite(mac, origin, people[0])
    await scan(phone, guest.link)
    await mac.locator('.qr svg').waitFor({ state: 'hidden' })
    await mac.getByRole('dialog').getByText('Код использован').waitFor()
    await click('Готово')
    const welcome = phone.getByRole('region', { name: 'Начать вместе' })
    await welcome.getByText('Владелец Mac · Вы уже друзья').waitFor()
    await welcome.getByText(habit, { exact: true }).waitFor()
    await button(phone, 'Хочу так же').scrollIntoViewIfNeeded()
    await snapshot(phone, 'example')
    await tap(phone, 'Хочу так же')
    await phone.getByRole('dialog').getByText('Организатор', { exact: true }).waitFor()
    assert.equal(await phone.getByLabel('Название').inputValue(), habit)
    await phone.getByLabel('Название').fill(copy)
    await phone.getByRole('button', { name: /Сфера и сложность/ }).tap()
    await phone.getByLabel('Сфера жизни').selectOption({ label: 'Развитие' })
    await phone.getByRole('button', { name: /Сфера и сложность/ }).tap()
    const consent = phone.getByRole('checkbox', { name: 'Учесть мой старт у автора' })
    assert.equal(await consent.isChecked(), false)
    await consent.tap()
    await snapshot(phone, 'copy')
    await tap(phone, 'Создать привычку')
    await phone.getByRole('checkbox', { name: copy, checked: false }).tap()
    await phone.getByRole('checkbox', { name: copy, checked: true }).waitFor()
    await phone.getByRole('status').filter({ hasText: 'Старт учтён у автора' }).waitFor()
    await snapshot(phone, 'start-shared')
    await click('Сообщество')
    await click('Мои записи')
    await click('Обновить сообщество')
    await post.getByText('По вашему примеру начал 1 человек').waitFor()
    await phone.reload()
    await phone.getByRole('checkbox', { name: copy, checked: true }).waitFor()
    const feed = button(phone, 'Лента сообщества')
    assert.equal((await feed.innerText()).trim(), 'Лента')
    await snapshot(phone, 'feed-entry')
    await feed.tap()
    await button(phone, 'Браво').waitFor()
    assert.equal(await button(phone, 'Лента').getAttribute('aria-pressed'), 'true')
    await tap(phone, 'Браво')
    await phone.getByRole('button', { name: 'Браво', pressed: true }).waitFor()
    await snapshot(phone, 'feed-reaction')
    await click('Обновить сообщество')
    await post.getByLabel('Браво 1').waitFor()
    await snapshot(mac, 'support')
    const profile = await fetch(local + 'api/community?space=personal&author=' + guest.owner)
    assert.equal(profile.status, 200)
    assert.ok(!(await profile.text()).includes(copy))
    await click('Челленджи')
    await click('Создать челлендж')
    await mac.getByLabel('Название').fill(challenge)
    await click('Выбрать значок')
    await click('Книга')
    await mac.getByLabel('Условия').fill('Прочитайте хотя бы одну страницу перед сном.')
    await click('Сохранить черновик')
    await click('В сообщество')
    await click('Опубликовать для всех')
    await card.waitFor()
    await tap(phone, 'Челленджи')
    await tap(phone, 'Общие')
    await tap(phone, 'Из подписок')
    await phone.getByRole('article', { name: challenge }).waitFor()
    await snapshot(phone, 'challenge')
    await tap(phone, 'Условия и участники')
    await tap(phone, 'Вступить и добавить в план')
    const step = (checked: boolean) => phone.getByRole('checkbox', { name: challenge, checked })
    await step(false).waitFor()
    await click('Обновить челленджи')
    await card.getByText('Участников · 1').waitFor()
    const before = await readPlan(local, 'personal')
    assert.ok(!JSON.stringify(before).includes(copy))
    await step(false).tap()
    await step(true).waitFor()
    assert.deepEqual(await readPlan(local, 'personal'), before)
    await phone.reload()
    await step(true).waitFor()
    await phone.getByRole('checkbox', { name: copy, checked: true }).waitFor()
    await snapshot(phone, 'private')
    // Simulate the following week only in this test, leaving device clocks alone.
    today = shift(day, 7)
    await phone.reload()
    await phone.getByRole('checkbox', { name: copy, checked: false }).tap()
    await phone.getByRole('checkbox', { name: copy, checked: true }).waitFor()
    await phone.locator('.item-open').filter({ hasText: copy }).tap()
    await tap(phone, 'Поблагодарить автора')
    const preview = phone.getByRole('dialog', { name: 'Спасибо за пример' })
    await preview.getByText('«' + habit + '»', { exact: true }).waitFor()
    assert.ok(!(await preview.innerText()).includes(copy))
    await snapshot(phone, 'thanks')
    await click('Сообщество')
    await click('Мои записи')
    await post.waitFor()
    const received = post.getByText('Благодарностей за пример · 1', { exact: true })
    assert.equal(await received.count(), 0)
    await tap(phone, 'Отправить благодарность')
    await preview.waitFor({ state: 'hidden' })
    await click('Обновить сообщество')
    await received.waitFor()
    assert.ok(!(await post.innerText()).includes(copy))
    await post.scrollIntoViewIfNeeded()
    await snapshot(mac, 'received')
    await logout(phone)
    console.log(
      'OK: README walkthrough on Mac + WebKit phone, 1 QR, private copy, opt-in, reaction, challenge and thanks after a simulated week',
    )
  } finally {
    await Promise.all([mac.close(), phone.close()])
    await server.close()
  }
}

const adapter = phoneAddresses().next().value
assert.ok(adapter, 'Подключите Mac к доверенной локальной сети')
const day = istanbulDate()
const dir = await mkdtemp(join(tmpdir(), 'discipline-acceptance-'))
let server: Awaited<ReturnType<typeof start>> | undefined
const browsers: Browser[] = []
try {
  const chrome = await chromium.launch({ channel: 'chrome' })
  browsers.push(chrome)
  const safari = await webkit.launch()
  browsers.push(safari)
  await checkWalkthrough(chrome, safari, adapter.address, day)
  server = await start(dir, adapter.address, day)
  const { origin, local } = server
  const mac = await chrome.newPage({ deviceScaleFactor: 2 })
  const phone = async (browser: Browser, width: number, height: number) =>
    browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true, locale: 'ru-RU' })
  const phones = [await phone(safari, 375, 667), await phone(chrome, 430, 932)]
  for (const p of [mac, ...phones]) {
    p.setDefaultTimeout(7500)
    p.on('pageerror', (e) => errors.push(e.name))
  }
  const personal = await checkOwner(mac, phones, local, origin)
  const owners: string[] = []
  // Swap browsers for the second login so each engine handles both sides of the restart.
  for (const pair of [phones, [phones[1], phones[0]]]) {
    await mac.goto(local)
    await button(mac, 'Открыть на телефоне').click()
    const tickets = []
    for (const [i, person] of people.entries()) {
      const ticket = await invite(mac, origin, person, owners[i])
      tickets.push(ticket)
      await scan(pair[i], ticket.link)
      if (!owners[i]) await createPlan(pair[i], person)
      owners[i] = ticket.owner
      await verify(pair[i], person, ticket.owner, false, pair !== phones && i === 1, pair === phones)
    }
    assert.notEqual(owners[0], owners[1])
    await checkConnections(pair, owners, pair !== phones)
    if (pair === phones) await checkSupport(pair, owners)
    await checkSharing(pair, pair !== phones)
    await checkPublicChallenges(pair, pair !== phones)
    if (pair !== phones) await checkStageSharing(pair)
    const [signedOut, active] = pair
    await logout(signedOut)
    await loseMarkResponse(active, people[1])
    await server.close()
    server = undefined
    await Promise.all([
      active.waitForEvent(
        'requestfailed',
        (r) => r.method() === 'POST' && r.url().includes('/api/state?'),
      ),
      tap(active, 'Повторить'),
    ])
    await active.getByRole('alert').filter({ hasText: 'Нет ответа от Mac' }).waitFor()
    server = await start(dir, adapter.address, day, { origin, local })
    await server.db.transaction(async (q) => {
      assert.deepEqual(await q('SELECT owner FROM yd_sessions'), [{ owner: owners[1] }])
    })
    await tap(active, 'Повторить')
    await active.getByText('Уже сохранено', { exact: true }).waitFor()
    if (pair !== phones) await checkStageAfterRestart(active)
    await verify(active, people[1], owners[1], pair !== phones, true)
    await signedOut.reload()
    await signedOut.getByRole('heading', { name: 'Вход по QR-коду' }).waitFor()
    assert.equal(await signedOut.locator('.shell, dialog').count(), 0)
    await logout(active)
    for (const [i, ticket] of tickets.entries()) await scan(pair[i], ticket.link, true)
  }
  assert.deepEqual(await readPlan(local, 'personal'), personal)
  await server.db.transaction(async (q) => {
    assert.equal((await q("SELECT id FROM yd_profiles WHERE id LIKE 'user-%'")).length, 2)
    assert.equal((await q('SELECT owner FROM yd_sessions')).length, 0)
    assert.equal((await q('SELECT owner FROM yd_invites')).length, 0)
  })
  assert.deepEqual(errors, [])
  console.log(
    'OK: 8 QR scans, owner plan shared with Mac, unchanged demo, 2 isolated guests, tasks, habits, private and public challenges, first mark, author and participants, search, feed invitation, withdrawal, preserved 21 points, shared stages after restart, correction, friendship, follows, public profiles, avatars, private preview, achievement previews, reactions, private habit copy, opt-in and withdrawal of consent, post removal, 2 server restarts, offline retries, re-login on opposite phones, logout',
  )
} finally {
  try {
    await Promise.all(browsers.map((b) => b.close()))
  } finally {
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  }
}
