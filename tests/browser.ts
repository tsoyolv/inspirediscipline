import { chromium, webkit, type Page } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { once } from 'node:events'
import { type AddressInfo } from 'node:net'
import assert from 'node:assert/strict'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { checkSchedule } from './schedule-browser.js'
import { checkRules } from './rules-browser.js'
import { checkStages } from './stages-browser.js'
import { checkWelcome } from './welcome-browser.js'
import { checkUpcoming } from './upcoming-browser.js'
import { checkResults } from './result-browser.js'
import { checkGratitude } from './gratitude-browser.js'
import { checkDiscovery } from './discovery-browser.js'
import { checkResume } from './resume-browser.js'
import { checkProfiles } from './profiles-browser.js'
import { checkInviteOutcome } from './invite-outcome-browser.js'
import { checkMembers } from './member-browser.js'
import { checkFriends } from './friends-browser.js'
import { checkSupport } from './support-browser.js'
import { checkFeedUpdates } from './feed-updates-browser.js'
import { checkCopies } from './copies-browser.js'
import { checkParticipation } from './participation-browser.js'
import { checkReactions } from './reactions-browser.js'
import { checkWithdrawal } from './withdrawal-browser.js'
import { checkHabitPosts } from './habit-posts-browser.js'
import { checkPractice } from './practice-browser.js'
import { checkHabitMilestone } from './milestone-browser.js'
import { checkDiscipline } from './discipline-browser.js'
import { checkSignOut } from './signout-browser.js'
import { checkMobile } from './mobile-browser.js'
import { checkMarks } from './marks-browser.js'
import { checkMarkNavigation } from './mark-navigation-browser.js'
import { checkHistory } from './history-browser.js'
import { checkRecovery } from './recovery-browser.js'
import { checkEdits } from './edits-browser.js'
import { checkValidation } from './validation-browser.js'
import { checkCalendar } from './calendar-browser.js'
import { checkText } from './text-browser.js'
import { checkContrast } from './contrast-browser.js'
import { checkRotation } from './rotation-browser.js'

const today = '2026-12-13'
const db = await connect('memory://')
await initialize(db, today)
const server = createApp(db, { links: ['http://192.168.1.3:4317/'] }, () => today, 'test-results/web')
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const errors: string[] = []
await mkdir('test-results', { recursive: true })
const safari = process.env.BROWSER === 'webkit'
const browser = safari
  ? await webkit.launch()
  : await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
const snap = async (p: Page, name: string) => {
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({
    path: 'test-results/' + (safari ? 'webkit-' : '') + name + '.png',
    animations: 'disabled',
  })
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    name + ': horizontal overflow',
  )
}
try {
  await checkContrast(browser, url, snap)
  await checkDiscovery(browser, snap)
  await checkGratitude(browser, snap)
  await checkResults(browser, snap)
  await checkWelcome(browser, snap)
  await checkUpcoming(browser, snap)
  await checkStages(browser, snap)
  await checkDiscipline(browser, snap)
  await checkPractice(browser, snap)
  await checkHabitMilestone(browser, snap)
  await checkMembers(browser, snap)
  await checkFriends(browser, snap)
  await checkSupport(browser, snap)
  await checkFeedUpdates(browser, snap)
  await checkCopies(browser, snap)
  await checkParticipation(browser, snap)
  await checkReactions(browser, snap)
  await checkWithdrawal(browser, snap)
  await checkHabitPosts(browser, snap)
  await checkRules(browser, snap)
  for (const width of [390, 320, 375, 430, 768, 1024, 1440]) {
    const mobile = width < 900
    const p = await browser.newPage({
      viewport: { width, height: width === 320 ? 660 : mobile ? 844 : 980 },
      hasTouch: mobile,
      isMobile: mobile,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const check = (name: string) => p.getByRole('checkbox', { name, exact: true })
    await p.goto(url)
    await check('Стакан воды').waitFor()
    await snap(p, 'day-' + width)
    await button('Добавить').click()
    await p.getByRole('dialog').waitFor()
    await snap(p, 'form-' + width)
    if (width === 1024) {
      await button('Закрыть').click()
      await button('Задачи').click()
      await button('Добавить').click()
      await p.getByLabel('Срок').waitFor()
      await button('Закрыть').click()
      await button('Мой профиль').click()
      await button('Открыть личный план').click()
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(await button('Все').getAttribute('aria-pressed'), 'true')
    }
    if (width !== 390) {
      await p.close()
      continue
    }
    await button('Закрыть').click()
    await button('Открыть на телефоне').click()
    await button('Получить QR-код').click()
    await p.locator('.qr svg').waitFor()
    await button('Закрыть').click()
    await check('Читать 20 минут').tap()
    await p.locator('[aria-label="Читать 20 минут"][aria-checked=true]').waitFor()
    await p.reload()
    await p.locator('[aria-label="Читать 20 минут"][aria-checked=true]').waitFor()
    await check('Читать 20 минут').tap()
    await p.locator('[aria-label="Читать 20 минут"][aria-checked=false]').waitFor()
    await button('Мой профиль').tap()
    await button('Открыть личный план').tap()
    await p.getByText('Пока нет дел').waitFor()
    await button('Добавить').tap()
    await p.getByLabel('Название').fill('Разминка')
    await button('Снять выбор').tap()
    await button('Вс').tap()
    await button('Создать привычку').tap()
    await check('Разминка').tap()
    await p.locator('[aria-label="Разминка"][aria-checked=true]').waitFor()
    await p.locator('.item-open').first().tap()
    await snap(p, 'details')
    await button('Изменить').tap()
    await p.getByLabel('Название').fill('Новая разминка')
    await button('Сохранить').tap()
    await check('Новая разминка').waitFor()
    await button('Добавить').tap()
    await button('Задача').tap()
    await p.getByLabel('Название').fill('Отправить макет')
    await p.getByLabel('Время').fill('15:30')
    await button('Создать задачу').tap()
    await check('Отправить макет').tap()
    await p.locator('[aria-label="Отправить макет"][aria-checked=true]').waitFor()
    await button('Челленджи').tap()
    await snap(p, 'challenges')
    await button('Принять').first().tap()
    await check('10 000 шагов').tap()
    await p.locator('[aria-label="10 000 шагов"][aria-checked=true]').waitFor()
    await button('Прогресс').tap()
    await p.getByText('15', { exact: true }).first().waitFor()
    await snap(p, 'stats')
    await button('Мои дела').tap()
    await p.locator('.item-open').first().tap()
    await button('В архив').tap()
    await button('Архив').tap()
    await p.getByText('Новая разминка', { exact: true }).waitFor()
    await button('Сегодня').tap()
    await button('Привычки').tap()
    await button('Добавить').tap()
    await button('Задача').tap()
    await p.getByLabel('Название').fill('Вернуть книгу')
    await p.getByLabel('Срок').fill('2026-12-12')
    await button('Создать задачу').tap()
    await check('Вернуть книгу').waitFor()
    await p.locator('nav').getByRole('button', { name: 'Сегодня' }).tap()
    await p.locator('.late summary').tap()
    await button('На сегодня').tap()
    await check('Вернуть книгу').tap()
    await p.locator('[aria-label="Вернуть книгу"][aria-checked=true]').waitFor()
    await p.getByLabel('Выбрать дату').fill('2026-12-14')
    await p.getByRole('heading', { name: '14 декабря' }).waitFor()
    assert.ok(await check('10 000 шагов').isDisabled())
    await p.close()
  }
  for (const width of [375, 430]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 375 ? 750 : 900 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.message))
    const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
    const habit = width === 375
    const title = habit ? 'Растяжка на выходных' : 'Запланировать отпуск'
    const description = habit ? 'Провести 10 минут на коврике' : 'Выбрать даты и забронировать жильё'
    await p.goto(url)
    await tap('Челленджи')
    await tap('Создать челлендж')
    await tap('Дополнительные настройки')
    if (!habit) await tap('Разовое событие')
    await p.getByLabel('Название').fill('Новый черновик')
    await p.getByLabel('Условия').fill(description)
    if (habit) {
      await tap('Снять выбор')
      await tap('Сб')
      await tap('Вс')
      await p.getByLabel('Начало').fill('2026-12-31')
      await p.getByLabel('Сколько раз').fill('1')
    }
    await p.getByLabel('Время').fill('13:30')
    await tap('Дополнительные настройки')
    await snap(p, 'create-challenge-' + width)
    const saveButton = await p.getByRole('button', { name: 'Сохранить черновик' }).boundingBox()
    assert.ok(saveButton && saveButton.y + saveButton.height <= p.viewportSize()!.height)
    await tap('Сохранить черновик')
    await p.getByRole('heading', { name: 'Черновики' }).waitFor()
    if (habit) await p.getByText(/2 января 2027/).waitFor()
    await p.reload()
    await tap('Челленджи')
    await tap('Изменить')
    if (habit) await p.getByLabel('Начало').fill(today)
    assert.equal(await p.getByLabel('Условия').inputValue(), description)
    await p.getByLabel('Название').fill(title)
    await tap('Сохранить черновик')
    await p.getByRole('heading', { name: title }).waitFor()
    await snap(p, 'draft-' + width)
    await tap('Только себе')
    await p.getByRole('heading', { name: 'Мои публикации' }).waitFor()
    await p.reload()
    await p.getByRole('heading', { name: 'Сегодня' }).waitFor()
    assert.equal(await p.getByRole('checkbox', { name: title }).count(), 0)
    await tap('Челленджи')
    await p.locator('article').filter({ hasText: title }).getByRole('button', { name: 'Принять' }).tap()
    await p.getByRole('checkbox', { name: title }).waitFor()
    await p.locator('.item-open').filter({ hasText: title }).tap()
    await p.getByRole('dialog').getByText(description).waitFor()
    assert.equal(await p.getByRole('button', { name: 'Изменить' }).count(), 0)
    await tap('Выполнить')
    await p.locator('[aria-label="' + title + '"][aria-checked=true]').waitFor()
    await tap('Челленджи')
    const completed = p
      .locator('section')
      .filter({ has: p.getByRole('heading', { name: 'Завершённые' }) })
    await completed.getByRole('heading', { name: title }).waitFor()
    await completed.getByRole('button').filter({ hasText: title }).tap()
    await tap('Снять отметку')
    const active = p
      .locator('section')
      .filter({ has: p.getByRole('heading', { name: 'Мои челленджи' }) })
    await active.getByRole('heading', { name: title }).waitFor()
    await p.close()
  }
  assert.deepEqual(errors, [])
  await checkEdits(browser, url, snap)
  await checkValidation(browser, url, snap)
  await checkCalendar(browser, url, snap)
  await checkText(browser, url, snap)
  await checkRotation(browser, url, snap)
  await checkSchedule(browser, snap)
  await checkResume(browser, snap)
  await checkProfiles(browser, snap)
  await checkInviteOutcome(browser, snap)
  await checkSignOut(browser, snap)
  await checkMobile(browser, snap)
  await checkMarks(browser, snap)
  await checkMarkNavigation(browser, snap)
  await checkHistory(browser, snap)
  await checkRecovery(browser, snap)
  console.log(
    'OK: 7 viewport sizes, mobile workflow, profile isolation, QR, persistence, score, archive, custom habit and task challenges',
  )
} finally {
  await browser.close()
  server.close()
  await db.close()
}
