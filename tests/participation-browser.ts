import { type Browser, type Page } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant } from './discipline-fixture.js'

export async function checkParticipation(browser: Browser, snap: (p: Page, n: string) => Promise<void>) {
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
    const title = 'Утренняя прогулка'
    const challenge = await author.publish(title)
    const phone = async (owner: typeof reader.id, width: number) => {
      const ticket = await issue(db, [origin + '/'], { owner })
      const p = await browser.newPage({
        viewport: { width, height: 667 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
      })
      pages.push(p)
      p.setDefaultTimeout(5800)
      p.on('pageerror', (err) => errors.push(err.message))
      const network: { fault?: 'lost' | 'offline'; writes: string[] } = { writes: [] }
      await p.route(origin + '/**', async (route) => {
        const req = route.request()
        const write = req.method() === 'POST' && req.url().includes('/api/state?')
        if (write) network.writes.push(req.postDataJSON().type)
        if (network.fault === 'offline') return route.abort('failed')
        // WebKit's route.fulfill cannot forward a 304. Chromium exercises the cached case.
        const response = await route.fetch({
          url: req.url().replace(origin, url),
          headers:
            browser.browserType().name() === 'webkit'
              ? { ...req.headers(), 'if-none-match': '' }
              : req.headers(),
        })
        if (write && network.fault === 'lost') return route.abort('failed')
        await route.fulfill({ response })
      })
      await p.goto(ticket.links[0]).catch(() => {
        throw Error('Не удалось открыть тестового участника')
      })
      const button = (name: string) => p.getByRole('button', { name, exact: true })
      const tap = (name: string) => button(name).tap()
      const dialog = p.getByRole('dialog')
      const read = () => p.evaluate(() => window.dispatchEvent(new Event('focus')))
      return { p, tap, button, dialog, read, network }
    }
    const host = await phone(author.id, 375)
    const { p, tap, dialog, button, read, network } = await phone(reader.id, 320)
    await host.tap('Челленджи')
    await host.tap('Общие')
    await host.tap('Условия и участники')
    const roster = host.dialog.getByRole('list', { name: 'Участники' })
    await host.dialog.getByText('Участников · 0').waitFor()
    await tap('Лента сообщества')
    await p.getByRole('region', { name: 'Приглашения в челленджи' }).getByText(title).tap()
    const join = 'Вступить и добавить в план'
    const leave = 'Выйти из челленджа'
    const back = 'Вернуться в челлендж'
    const verify = 'Проверить участие'
    const result = 'Мой результат'
    const archive = 'Открыть в архиве'
    const focused = async (label: string) => {
      await p.waitForFunction((label) => {
        const active = document.activeElement
        const dialog = active?.closest('dialog')
        if (!active || !dialog || active.textContent?.trim() !== label) return false
        const rect = active.getBoundingClientRect()
        return (
          rect.top >= 0 &&
          rect.bottom <= innerHeight &&
          dialog.scrollWidth <= dialog.clientWidth &&
          active.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
        )
      }, label)
    }
    const status = async (text: string) => {
      await dialog.getByRole('status').getByText(text, { exact: true }).waitFor()
      assert.equal(await button('Повторить').count(), 0)
    }
    // An undelivered join should lead back to the terms, never an automatic retry.
    network.fault = 'offline'
    await tap(join)
    await focused(verify)
    assert.equal(await button(join).count(), 0)
    assert.doesNotMatch(await dialog.innerText(), /Участников ·|Повторить/)
    await tap(verify)
    await dialog.getByText(/Проверить пока не удалось/).waitFor()
    network.fault = undefined
    await tap(verify)
    await status('Вы не участвуете')
    assert.equal((await reader.act()).items.length, 0)
    assert.deepEqual(network.writes, ['joinPublic'])
    await tap('К условиям')
    // An applied join with a lost response already exposes membership to the author.
    network.fault = 'lost'
    await tap(join)
    await focused(verify)
    await dialog
      .getByRole('alert')
      .getByText(/Вступление пока не подтверждено/)
      .waitFor()
    await host.read()
    await roster.getByText('Анна').waitFor()
    await snap(p, 'join-verify')
    network.fault = undefined
    await tap(verify)
    await status('Вы участвуете')
    await focused(result)
    assert.deepEqual(network.writes, ['joinPublic', 'joinPublic'])
    await snap(p, 'join-verified')
    const visibleBefore = (await author.act()).publicChallenges
    await tap(result)
    await tap('Выполнить')
    await dialog.waitFor({ state: 'hidden' })
    const personal = (await reader.act()).items.find((i) => i.challenge === challenge)!
    assert.equal(personal.log.length, 1)
    assert.equal(personal.log[0].points, 9)
    assert.deepEqual((await author.act()).publicChallenges, visibleBefore)
    const publicList = async () =>
      (await author.social(undefined, reader.id)).profile?.participating.map((c) => c.id)
    assert.deepEqual(await publicList(), [challenge])
    await tap('Челленджи')
    await tap('Общие')
    await tap('Условия и участники')
    await tap(result)
    // Exit and dismiss the warning. Its reminder can only read the latest roster.
    network.fault = 'lost'
    await tap(leave)
    await dialog
      .getByRole('alert')
      .getByText(/Выход пока не подтверждён/)
      .waitFor()
    await host.read()
    await host.dialog.getByText('Участников · 0').waitFor()
    network.fault = 'offline'
    await tap('Закрыть')
    const reminder = 'Проверить участие · ' + title
    await button(reminder).waitFor()
    assert.equal(await p.getByText('Вы участвуете', { exact: true }).count(), 0)
    await tap(reminder)
    await dialog.getByText(/Проверить пока не удалось/).waitFor()
    network.fault = undefined
    await tap(verify)
    await status('Вы не участвуете')
    await focused(archive)
    await snap(p, 'join-archived')
    assert.deepEqual(await publicList(), [])
    assert.deepEqual((await reader.act()).items[0].log, personal.log)
    // Returning from the archive and receiving a fresh snapshot in the background.
    await tap(archive)
    await p.setViewportSize({ width: 320, height: 568 })
    await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    network.fault = 'lost'
    await tap(back)
    await focused(verify)
    await host.read()
    await roster.getByText('Анна').waitFor()
    network.fault = undefined
    await read()
    await status('Вы участвуете')
    await focused(result)
    await p.evaluate(() => (document.documentElement.style.fontSize = ''))
    await p.setViewportSize({ width: 320, height: 667 })
    await tap(result)
    // The host can withdraw the challenge while the reader is offline.
    network.fault = 'lost'
    await tap(leave)
    await focused(verify)
    await host.tap('Снять с публикации')
    await host.tap('Подтвердить снятие')
    await host.dialog.waitFor({ state: 'hidden' })
    network.fault = undefined
    await tap(verify)
    await status('Челлендж снят с публикации')
    await focused(archive)
    await snap(p, 'join-closed')
    await tap(archive)
    await button('Вернуть в план').waitFor()
    assert.deepEqual(await publicList(), [])
    assert.equal((await author.act()).publicChallenges.length, 0)
    const final = (await reader.act()).items
    assert.equal(final.length, 1)
    assert.equal(final[0].archived, true)
    assert.deepEqual(final[0].log, personal.log)
    // Restoring a withdrawn challenge cannot expose the participant again.
    network.fault = 'lost'
    await tap('Вернуть в план')
    await focused(verify)
    assert.doesNotMatch(await dialog.innerText(), /Ваше имя может быть видно/)
    network.fault = undefined
    await tap(verify)
    await status('Челлендж снят с публикации')
    await focused(result)
    await tap('Закрыть')
    assert.deepEqual(await publicList(), [])
    assert.equal((await reader.act()).items[0].archived, false)
    // A withdrawn invitation can have the same title as a private plan. Never open the wrong one.
    const another = await author.publish(title)
    await read()
    await tap('Условия и участники')
    await button(join).waitFor()
    await author.act({ type: 'withdrawPublic', id: another })
    await tap(join)
    await focused(verify)
    await tap(verify)
    await status('Челлендж снят с публикации')
    await focused('Понятно')
    assert.equal(await button(result).count(), 0)
    assert.equal((await reader.act()).items.length, 1)
    assert.deepEqual(network.writes, [
      'joinPublic',
      'joinPublic',
      'mark',
      'setParticipation',
      'setParticipation',
      'setParticipation',
      'setParticipation',
      'joinPublic',
    ])
    assert.deepEqual(errors, [])
  } finally {
    for (const p of pages) {
      await p.unrouteAll({ behavior: 'wait' })
      await p.close()
    }
    await server.stop()
    await db.close()
  }
}
