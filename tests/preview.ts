import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { chromium, webkit, type Browser, type Page } from 'playwright-core'
import { createApp } from '../server/http.js'
import { installation, startDesktop } from '../server/installation.js'
import { directory } from '../server/access.js'
import { execute } from '../server/service.js'
import { istanbulDate } from '../shared/model.js'
import { plan } from './discipline-fixture.js'

// Run only the preview bundles, always with throwaway databases and random loopback ports.
const dir = await mkdtemp(join('test-results', 'trial-'))
const origin = 'http://discipline.localhost'
const links = [origin + '/']
const friends = { ...installation(['--preview']), port: 0, dataDir: join(dir, 'friends') }
const demo = { ...installation(['--preview', '--social-demo']), port: 0 }
const title = 'Только в тестовой базе'
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const failures: string[] = []
const widths = [320, 375, 1280]
async function verify(browser: Browser, social: boolean, desktop: string, phone: string) {
  const label = social ? 'Временное демо' : 'Тест с друзьями'
  const mode = social ? 'demo' : 'friends'
  const engine = browser.browserType().name()
  const snapshot = async (p: Page, name: string) => {
    await p.evaluate(() => document.fonts.ready)
    assert.ok(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll('dialog[open]')).every(
            (node) => node.scrollWidth <= node.clientWidth,
          ),
      ),
    )
    await p.screenshot({
      path: 'test-results/' + engine + '-trial-' + mode + '-' + name + '.png',
      animations: 'disabled',
    })
  }
  const page = async (width: number, mobile = false) => {
    const p = await browser.newPage({
      viewport: { width, height: width < 400 ? 667 : 830 },
      locale: 'ru-RU',
      isMobile: mobile,
      hasTouch: true,
    })
    p.setDefaultTimeout(7500)
    p.on('pageerror', (err) => failures.push(err.message))
    await p.route('**/*', async (r) => {
      const req = r.request()
      const url = new URL(req.url())
      if (
        req.method() !== 'GET' ||
        url.origin !== (mobile ? origin : desktop) ||
        url.pathname === '/api/invites'
      ) {
        failures.push(req.method() + ' ' + url.pathname)
        return r.abort()
      }
      if (!mobile) return r.continue()
      const response = await r.fetch({ url: req.url().replace(origin, phone) })
      return r.fulfill({ response })
    })
    await p.goto(mobile ? origin : desktop)
    await p.waitForFunction((label) => document.title.includes(label), label)
    return p
  }
  for (const width of widths) {
    const p = await page(width)
    const dialog = p.getByRole('dialog')
    await btn(p, 'Открыть на телефоне').tap()
    const recipient = dialog.getByLabel('Для кого')
    await recipient.waitFor()
    assert.equal(await recipient.locator('option').count(), social ? 21 : 2)
    assert.equal(await recipient.inputValue(), 'personal')
    await recipient.selectOption('new')
    await dialog.getByText(label, { exact: true }).waitFor()
    assert.match(await dialog.innerText(), social ? /изменения исчезнут/ : /отдельно от основной версии/)
    assert.ok(await btn(p, 'Создать приглашение').isDisabled())
    assert.equal(await dialog.locator('.qr svg').count(), 0)
    if (width !== 375) await snapshot(p, 'invite-' + width)
    await btn(p, 'Закрыть').tap()
    if (!social) await btn(p, 'Личный план и лента').tap()
    await btn(p, 'Мой профиль').tap()
    await dialog.getByText(label, { exact: true }).waitFor()
    if (social) assert.doesNotMatch(await dialog.innerText(), /хранится на Mac|сохранятся на Mac/)
    await btn(p, 'Закрыть').tap()
    if (width === 320) await snapshot(p, 'home')
    if (social) {
      await p.locator('.demo-community').filter({ hasText: label }).waitFor()
      await btn(p, 'Лента друзей').tap()
    } else await btn(p, width < 900 ? 'Лента сообщества' : 'Сообщество').tap()
    await btn(p, 'Люди').waitFor()
    if (social)
      await p.getByRole('region', { name: 'Достижения' }).getByRole('article').first().waitFor()
    await p.close()
  }
  const gate = await page(320, true)
  await gate.getByRole('heading', { name: 'Вход по QR-коду' }).waitFor()
  await gate.getByText(label, { exact: true }).waitFor()
  assert.equal(await gate.locator('.shell').count(), 0)
  await snapshot(gate, 'phone')
  await gate.close()
  for (const api of ['state', 'community', 'discipline'])
    assert.equal((await fetch(phone + '/api/' + api + '?space=personal')).status, 401)
  assert.equal((await fetch(phone + '/api/phone')).status, 404)
  console.log(
    'OK: ' +
      engine +
      ', ' +
      label +
      ', narrow and desktop QR controls, profile, feed, mobile sign-in, read only',
  )
}

async function setup(config: typeof friends) {
  const { desktop, db, port } = await startDesktop(config, links)
  const phone = createApp(db, { phone: { address: '127.0.0.1' } }, istanbulDate, config.root)
  phone.listen(0, '127.0.0.1')
  await once(phone, 'listening')
  return {
    port,
    db,
    desktop: 'http://127.0.0.1:' + port,
    phone: 'http://127.0.0.1:' + (phone.address() as AddressInfo).port,
    async close() {
      await Promise.all([desktop.stop(), phone.stop()])
      await db.close()
    },
  }
}
async function run() {
  const first = await setup(friends)
  try {
    const unused = join(dir, 'must-not-open')
    await assert.rejects(startDesktop({ ...friends, port: first.port, dataDir: unused }, []), {
      code: 'EADDRINUSE',
    })
    assert.equal(existsSync(unused), false)
    const result = await execute(first.db, istanbulDate(), 'personal', {
      type: 'create',
      plan: { ...plan, title, date: istanbulDate() },
    })
    assert.equal(result.items.length, 1)
    const other = await setup(demo)
    try {
      assert.notEqual(first.port, other.port)
      assert.equal(
        (await execute(other.db, istanbulDate(), 'personal')).items.some((i) => i.title === title),
        false,
      )
      for (const engine of [chromium, webkit]) {
        const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
        try {
          await verify(browser, false, first.desktop, first.phone)
          await verify(browser, true, other.desktop, other.phone)
        } finally {
          await browser.close()
        }
      }
      assert.deepEqual(failures, [])
      for (const instance of [first, other]) {
        const info = await directory(instance.db)
        assert.deepEqual(info.active, [])
        assert.equal(info.profiles.length, instance === first ? 0 : 19)
      }
    } finally {
      await other.close()
    }
  } finally {
    await first.close()
  }
  const reopened = await setup(friends)
  try {
    const snapshot = await execute(reopened.db, istanbulDate(), 'personal')
    assert.deepEqual(
      snapshot.items.map((i) => i.title),
      [title],
    )
  } finally {
    await reopened.close()
  }
  console.log(
    'OK: another launch refused before database access, independent demo in memory, trial persisted on disk, zero invitations',
  )
}
try {
  await run()
} finally {
  await rm(dir, { recursive: true, force: true })
}
