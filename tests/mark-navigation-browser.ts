import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'
import { checkAlert } from './marks-browser.js'

export async function checkMarkNavigation(
  browser: Browser,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const db = await connect('memory://')
  await initialize(db, day())
  const server = createApp(db, {}, () => day(), 'test-results/web')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const p = await browser.newPage({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  })
  p.setDefaultTimeout(5500)
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const tap = (name: string) => button(name).tap()
  const check = (name: string, checked?: boolean) => p.getByRole('checkbox', { name, checked })
  const open = (title: string) => p.locator('.item-open').filter({ hasText: title }).tap()
  const alert = p.getByRole('alert')
  const first = 'Дыхание перед сном'
  const second = 'Рассказ за завтраком'
  const home = async () => {
    await tap('Демо')
    await tap('Открыть личный план')
    await check(first).waitFor()
  }
  const demo = async () => {
    await tap('Мой профиль')
    await tap('Вернуться в демо')
    await button('Демо').waitFor()
    assert.ok(!(await p.locator('body').innerText()).includes(first))
  }
  try {
    const owner = await participant(db)
    const friend = await participant(db, 'Андрей')
    for (const title of [first, second]) await owner.act({ type: 'create', plan: { ...plan, title } })
    const profile = await friend.social(undefined, owner.id)
    const writes: { key: string; space: string | null }[] = []
    let fault: 'offline' | 'lost' | undefined = 'offline'
    await p.route('**/api/state*', async (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      writes.push({
        key: request.headers()['idempotency-key'],
        space: new URL(request.url()).searchParams.get('space'),
      })
      if (!fault) return route.continue()
      if (fault === 'lost') await route.fetch()
      return route.abort('failed')
    })
    await p.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
    await home()
    await check(first, false).tap()
    await alert.getByText(first).waitFor()
    await snap(p, 'retry-navigation')
    for (const control of ['Лента сообщества', 'Мой профиль']) {
      assert.ok(
        await button(control).evaluate((el) => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        }),
      )
    }
    await tap('Лента сообщества')
    await button('Лента').waitFor()
    assert.ok(!(await p.locator('main').innerText()).includes(first))
    await tap('Сегодня')
    await alert.getByText(first).waitFor()
    await open(second)
    await p.getByRole('dialog').getByText(second).waitFor()
    assert.equal(await alert.count(), 0)
    await tap('Выполнить')
    await alert.getByText(second).waitFor()
    await tap('Закрыть')
    await alert.getByText(/Без подтверждения — 2/).waitFor()
    await open(first)
    await alert.getByText(first).waitFor()
    assert.ok(!(await alert.innerText()).includes(second))
    await tap('Скрыть ошибку')
    await tap('Закрыть')
    await alert.getByText(second).waitFor()

    // Both spaces have a pending change. The demo must never submit the personal write.
    await demo()
    assert.equal(await alert.count(), 0)
    const demoTitle = 'Стакан воды'
    await check(demoTitle).tap()
    await alert.getByText(demoTitle).waitFor()
    await home()
    await alert.getByText(second).waitFor()
    assert.equal(writes.length, 3)
    fault = undefined
    await tap('Повторить')
    await check(second, true).waitFor()
    await check(first, false).waitFor()
    assert.equal(await alert.count(), 0)
    assert.deepEqual(writes[3], writes[1])
    await demo()
    await alert.getByText(demoTitle).waitFor()
    await tap('Скрыть ошибку')
    await home()
    assert.equal(writes.length, 4)

    // A background read can confirm a committed write whose response was lost.
    fault = 'lost'
    await check(first).tap()
    await alert.getByText(first).waitFor()
    await tap('Лента сообщества')
    await button('Лента').waitFor()
    await tap('Сегодня')
    await check(first, true).waitFor()
    assert.equal(await alert.count(), 0)
    assert.equal(writes.length, 5)

    // At 200% text the alert and header may no longer fit together. The
    // controls must clear the bottom navigation, with the header reachable by scrolling.
    fault = 'offline'
    await check(first, true).tap()
    await alert.getByText(/Снять отметку/).waitFor()
    for (const [width, height] of [
      [320, 568],
      [667, 320],
    ]) {
      await p.setViewportSize({ width, height })
      await p.evaluate(() => {
        const style = document.documentElement.style
        style.fontSize = '200%'
        style.setProperty('--safe-top', innerWidth < innerHeight ? '34px' : '0px')
        style.setProperty('--safe-bottom', '21px')
      })
      await checkAlert(p)
      await snap(p, 'retry-navigation-large-' + width)
      await p.evaluate(() => window.scrollTo(0, 0))
      assert.ok(
        await button('Лента сообщества').evaluate((el) => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        }),
      )
    }
    await p.setViewportSize({ width: 375, height: 667 })
    await p.evaluate(() => {
      const style = document.documentElement.style
      style.fontSize = ''
      style.removeProperty('--safe-top')
      style.removeProperty('--safe-bottom')
    })
    fault = undefined
    await check(first, true).tap()
    await check(first, false).waitFor()
    assert.deepEqual(writes[6], writes[5])
    assert.equal(await alert.count(), 0)
    assert.deepEqual(await friend.social(undefined, owner.id), profile)
    assert.deepEqual((await friend.social()).posts, [])
    assert.deepEqual(errors, [])
  } finally {
    await p.close()
    await server.stop()
    await db.close()
  }
  console.log(
    'OK: mark retry survives navigation, stays local to the item and space, and clears on confirmation',
  )
}
