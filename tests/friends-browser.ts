import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { issue, login } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day } from './discipline-fixture.js'

export async function checkFriends(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  await initialize(db, day())
  const server = createApp(db, { phone: { address: '127.0.0.1' } }, () => day(), 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const pages: Page[] = []
  const errors: string[] = []
  const writes: string[] = []
  const privateTitle = 'Личный дневник'
  const invite = (origin: string, name: string, number: string) =>
    issue(db, [origin + '/'], { name, creationId: '13700171-0518-4262-b17a-9589' + number })
  async function phone(name: string, num: string, shared: string, secure: boolean) {
    const origin = (secure ? 'https' : 'http') + '://discipline.test'
    const ticket = await invite(origin, name, num)
    const p = await browser.newPage({
      viewport: secure ? { width: 430, height: 900 } : { width: 375, height: 667 },
      isMobile: true,
      hasTouch: true,
      locale: 'ru-RU',
    })
    pages.push(p)
    p.setDefaultTimeout(5800)
    p.on('pageerror', (e) => errors.push(e.message))
    // Both origins route only to the local fixture. No access to the system clipboard.
    const copied: string[] = []
    await p.exposeFunction('recordCopy', (value: string) => copied.push(value))
    await p.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (window as Window & { recordCopy?: (s: string) => Promise<void> }).recordCopy,
        },
        configurable: true,
      })
    })
    await p.route('**/*', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      const response = await route.fetch({
        url: host + url.pathname + url.search,
        headers: { ...req.headers(), 'if-none-match': '' },
      })
      if (url.pathname === '/api/community') {
        const body = await response.text()
        if (body.includes(privateTitle) || body.includes('"log":') || body.includes('"points":'))
          errors.push('Private plan appeared in a community response')
        if (req.method() === 'POST') writes.push(req.postDataJSON().target)
      }
      await route.fulfill({ response })
    })
    await p.goto(ticket.links[0]).catch(() => {
      throw Error('Не удалось открыть тестовое приглашение')
    })
    const button = (label: string) => p.getByRole('button', { name: label, exact: true })
    const tap = (label: string) => button(label).tap()
    const people = p.getByRole('region', { name: 'Люди' })
    const search = p.getByLabel('Найти человека')
    const list = p.getByRole('region', { name: 'Достижения' })
    await tap('Мой профиль')
    const line = await p.locator('.account-id').innerText()
    assert.equal(line, 'Профиль · ' + num)
    await tap('Закрыть')
    const add = async (title: string) => {
      await tap('Добавить')
      await p.getByLabel('Название').fill(title)
      await tap('Создать привычку')
      await p.getByRole('checkbox', { name: title, exact: true }).tap()
      await p.getByRole('checkbox', { name: title, checked: true, exact: true }).waitFor()
    }
    await add(shared)
    await tap('Поделиться…')
    await tap('Опубликовать для всех')
    await list.getByText(shared, { exact: true }).waitFor()
    await tap('Сегодня')
    await add(privateTitle + ' ' + name)
    await tap('Лента сообщества')
    await list.getByText(shared, { exact: true }).waitFor()
    assert.equal(await list.getByRole('article').count(), 1)
    return { p, tap, button, people, search, list, copied, line, shared, num, id: ticket.profile.id }
  }
  try {
    const namesake = await invite('http://discipline.test', 'Анна', 'b067ce90')
    await login(db, { token: new URL(namesake.links[0]).hash.slice(8) })
    const anna = await phone('Анна', 'b067ce9a', 'Рисовать каждый день', true)
    const vika = await phone('Вика', '21cde1a2', 'Пешком до работы', false)
    await vika.tap('Люди')
    await vika.people.getByText(vika.num, { exact: true }).waitFor()
    await vika.tap('Выделить номер профиля')
    await vika.people.getByText(/Удерживайте номер/).waitFor()
    assert.equal(await vika.p.evaluate(() => getSelection()?.toString()), vika.num)
    assert.deepEqual(vika.copied, [])
    await anna.tap('Люди')
    await anna.tap('Скопировать номер профиля')
    await anna.people.getByText('Номер скопирован').waitFor()
    assert.deepEqual(anna.copied, [anna.num])
    await anna.p.evaluate(() => {
      navigator.clipboard.writeText = async () => {
        throw new DOMException('Denied')
      }
    })
    await anna.tap('Скопировать номер профиля')
    await anna.people.getByText(/Удерживайте номер/).waitFor()
    assert.equal(await anna.p.evaluate(() => getSelection()?.toString()), anna.num)

    await vika.search.fill(vika.num)
    await vika.people.getByText('Это ваш номер').waitFor()
    await vika.search.fill('АННА')
    const match = vika.people.getByRole('article', { name: 'Анна' })
    assert.equal(await match.count(), 2)
    await vika.people.getByRole('button', { name: /Друзья/ }).tap()
    await vika.search.fill(anna.line.toUpperCase())
    await vika.search.press('Enter')
    assert.ok(await vika.search.evaluate((el) => el !== document.activeElement))
    await vika.tap('Искать среди всех')
    assert.equal(await vika.search.inputValue(), anna.line.toUpperCase())
    assert.equal(await match.count(), 1)
    await match.getByText(anna.num, { exact: true }).waitFor()
    assert.equal(await vika.button('Профиль · Анна').getAttribute('aria-description'), anna.num)
    await vika.tap('Профиль · Анна')
    await vika.p.getByRole('region', { name: 'Публичный профиль' }).getByText(anna.num).waitFor()
    await vika.tap('Назад')
    await match.waitFor()
    assert.equal(await vika.search.inputValue(), anna.line.toUpperCase())
    await vika.search.fill('№ B067 CE9A')
    await match.getByText(anna.num, { exact: true }).waitFor()
    assert.deepEqual(writes, [])
    await match.getByRole('button', { name: 'Подписаться' }).tap()
    await match.getByText('Вы подписаны').waitFor()
    await vika.tap('Лента')
    await vika.list.getByText(anna.shared, { exact: true }).waitFor()
    assert.equal(await vika.list.getByRole('article').count(), 2)
    await anna.tap('Лента')
    await anna.tap('Обновить сообщество')
    await anna.tap('Люди')
    await anna.search.fill(vika.num)
    const incoming = anna.people.getByRole('article', { name: 'Вика' })
    await incoming.getByText('Подписан на вас').waitFor()
    await anna.people.getByText(/Подпишитесь в ответ/).waitFor()
    await snap(anna.p, 'friend-reciprocate')
    await anna.tap('Лента')
    assert.equal(await anna.list.getByRole('article').count(), 1)
    await anna.tap('Люди')
    await anna.search.fill('Мой номер · ' + vika.num)
    await incoming.getByRole('button', { name: 'Подписаться' }).tap()
    await incoming.getByText('Вы друзья').waitFor()
    await anna.tap('Лента')
    await anna.list.getByText(vika.shared, { exact: true }).waitFor()
    await vika.tap('Люди')
    await vika.tap('Обновить сообщество')
    await vika.search.fill('Анна')
    await match.filter({ hasText: anna.num }).getByText('Вы друзья').waitFor()
    assert.equal(await match.filter({ hasText: 'Вы друзья' }).count(), 1)
    await snap(vika.p, 'friend-namesakes')
    await vika.p.setViewportSize({ width: 320, height: 568 })
    await vika.p.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    const select = vika.button('Выделить номер профиля')
    await select.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const reachable = (el: Element) => {
      const { left, top, bottom, width, height } = el.getBoundingClientRect()
      const nav = document.querySelector('.shell > aside')!.getBoundingClientRect()
      return (
        top >= 0 &&
        bottom <= nav.top &&
        width >= 44 &&
        height >= 44 &&
        el.contains(document.elementFromPoint(left + width / 2, top + height / 2))
      )
    }
    assert.ok(await select.evaluate(reachable))
    await snap(vika.p, 'friend-large')
    assert.ok(await vika.people.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await vika.search.fill('B067-CE9A')
    await vika.search.press('Enter')
    assert.ok(await match.getByRole('button', { name: 'Отписаться' }).evaluate(reachable))
    assert.deepEqual(writes, [anna.id, vika.id])
    assert.deepEqual(errors, [])
    console.log(
      'OK: two guests, private plans, public numbers, HTTP selection, copy fallback, namesakes, search and mutual follows',
    )
  } finally {
    for (const p of pages) await p.close()
    await server.stop()
    await db.close()
  }
}
