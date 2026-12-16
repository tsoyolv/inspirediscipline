import { type Browser, type Page } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { issue } from '../server/access.js'
import { connect, initialize } from '../server/db.js'
import { createApp } from '../server/http.js'
import { day, participant, plan } from './discipline-fixture.js'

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
    const spec = {
      plan: { ...plan, title, icon: 'walk' },
      description: 'Пройтись утром 15 минут',
      target: 7,
    }
    const challenge = (await author.act({ type: 'draft', spec })).createdId!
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
    const focused = async (label: string, page = p) => {
      await page.waitForFunction((label) => {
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
    const publish = 'Опубликовать для всех'
    const verifyPublication = 'Проверить публикацию'
    const conditions = 'Условия и участники'
    const publicStatus = async (label: string) => {
      await host.dialog.getByRole('status').getByText(label, { exact: true }).waitFor()
      assert.equal(await host.button('Повторить').count(), 0)
    }
    const created = async () =>
      (await reader.social(undefined, author.id)).profile?.created.map((c) => c.id)
    // The failed request was never delivered. A read cannot publish a draft.
    await host.p.setViewportSize({ width: 320, height: 667 })
    await host.tap('Челленджи')
    await host.tap('В сообщество')
    host.network.fault = 'offline'
    await host.tap(publish)
    await focused(verifyPublication, host.p)
    assert.doesNotMatch(
      await host.dialog.innerText(),
      /Оставить черновиком|Опубликовать для всех|Повторить/,
    )
    await host.tap(verifyPublication)
    await host.dialog.getByText(/Проверить пока не удалось/).waitFor()
    await host.tap('Закрыть')
    const reminderPublication = verifyPublication + ' · ' + title
    await host.button(reminderPublication).waitFor()
    assert.equal(await host.button('Только себе').count(), 0)
    assert.equal(await host.button('В сообщество').count(), 0)
    host.network.fault = undefined
    await host.tap(reminderPublication)
    await publicStatus('Челлендж в черновиках')
    await focused('К предпросмотру', host.p)
    await snap(host.p, 'publish-draft')
    assert.deepEqual(await created(), [])
    assert.deepEqual(host.network.writes, ['publishPublic'])
    await host.tap('К предпросмотру')
    // A published challenge can appear in the feed before the author's phone gets its reply.
    host.network.fault = 'lost'
    await host.tap(publish)
    await focused(verifyPublication, host.p)
    assert.match(await host.dialog.innerText(), /уже могут видеть/)
    await snap(host.p, 'publish-verify')
    await tap('Лента сообщества')
    const invitation = p.getByRole('region', { name: 'Приглашения в челленджи' }).getByText(title)
    await invitation.waitFor()
    assert.deepEqual(await created(), [challenge])
    host.network.fault = undefined
    await host.tap(verifyPublication)
    await publicStatus('Опубликован для всех')
    await focused(conditions, host.p)
    await snap(host.p, 'publish-visible')
    assert.deepEqual(host.network.writes, ['publishPublic', 'publishPublic'])
    await host.dialog.getByRole('button', { name: conditions, exact: true }).tap()
    await host.p.setViewportSize({ width: 375, height: 667 })
    const roster = host.dialog.getByRole('list', { name: 'Участники' })
    await host.dialog.getByText('Участников · 0').waitFor()
    await invitation.tap()
    const join = 'Вступить и добавить в план'
    const leave = 'Выйти из челленджа'
    const back = 'Вернуться в челлендж'
    const verify = 'Проверить участие'
    const result = 'Мой результат'
    const archive = 'Открыть в архиве'
    const checkMembership = () => dialog.getByRole('button', { name: verify, exact: true }).tap()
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
    await checkMembership()
    await dialog.getByText(/Проверить пока не удалось/).waitFor()
    network.fault = undefined
    await checkMembership()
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
    await checkMembership()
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
    await checkMembership()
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
    const withdraw = 'Снять с публикации'
    const confirm = 'Подтвердить снятие'
    await host.tap(withdraw)
    host.network.fault = 'offline'
    await host.tap(confirm)
    await focused(verifyPublication, host.p)
    assert.doesNotMatch(await host.dialog.innerText(), /Повторить|Подтвердить снятие|Отмена/)
    await host.tap('Закрыть')
    await host.button(reminderPublication).waitFor()
    assert.equal(await host.button(conditions).count(), 0)
    host.network.fault = undefined
    await host.tap(verifyPublication)
    await publicStatus('Опубликован для всех')
    assert.deepEqual(await created(), [challenge])
    await host.dialog.getByRole('button', { name: conditions, exact: true }).tap()
    await host.tap(withdraw)
    await host.p.setViewportSize({ width: 320, height: 568 })
    await host.p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    host.network.fault = 'lost'
    await host.tap(confirm)
    await focused(verifyPublication, host.p)
    assert.match(await host.dialog.innerText(), /всё ещё могут видеть/)
    assert.ok(
      await host.dialog.getByRole('alert').evaluate((el) => {
        const bounds = el.getBoundingClientRect()
        return (
          bounds.top >= el.closest('dialog')!.getBoundingClientRect().top && bounds.bottom <= innerHeight
        )
      }),
      'The author must see the visibility warning together with the check button at 200%',
    )
    await snap(host.p, 'publish-verify-large')
    assert.deepEqual(await created(), [])
    host.network.fault = undefined
    await host.read()
    await publicStatus('Челлендж снят с публикации')
    await focused('Понятно', host.p)
    await host.p.evaluate(() => (document.documentElement.style.fontSize = ''))
    await host.p.setViewportSize({ width: 320, height: 667 })
    await snap(host.p, 'publish-removed')
    await host.tap('Понятно')
    network.fault = undefined
    await checkMembership()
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
    await checkMembership()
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
    await checkMembership()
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
    // An updated preview must never publish an edit from another device without review.
    await host.tap('Мои')
    const second = (await author.act({ type: 'draft', spec })).createdId!
    await host.read()
    await host.tap('В сообщество')
    await host.button(publish).waitFor()
    const changed = 'Прогулка с семьёй'
    await author.act({
      type: 'draft',
      spec: { ...spec, plan: { ...spec.plan, title: changed } },
      previous: { id: second, version: 1 },
    })
    await host.read()
    await publicStatus('Черновик изменился')
    await host.dialog.getByText(changed).waitFor()
    await focused('К предпросмотру', host.p)
    await snap(host.p, 'publish-updated')
    assert.equal(await host.button(publish).count(), 0)
    await host.tap('К предпросмотру')
    await host.button(publish).waitFor()
    await author.act({ type: 'publish', id: second, version: 2 })
    await host.read()
    await publicStatus('Только для вас')
    assert.deepEqual(await created(), [])
    assert.equal(JSON.stringify(await reader.act()).includes(changed), false)
    assert.deepEqual(host.network.writes, [
      'publishPublic',
      'publishPublic',
      'withdrawPublic',
      'withdrawPublic',
    ])
    assert.deepEqual(errors, [])
    console.log(
      'OK: publication and participation checks, interrupted requests, private edits, author, reader, archive and withdrawal',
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
