import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { connect, initialize } from '../server/db.js'
import { execute, Invalid } from '../server/service.js'
import { AccessDenied, authorize, directory, issue, login, revoke } from '../server/access.js'
import type { Invitation, Session } from '../shared/model.js'

const today = '2026-12-14'
const links = ['http://192.168.1.2:4317/', 'http://10.0.0.2:4317/']
const code = (invitation: Invitation, i = 0) => ({ token: new URL(invitation.links[i]).hash.slice(8) })
const auth = (session: Session) => 'Bearer ' + session.token

test('Приглашение одноразовое на всех адресах. Истечение, замена и отзыв проверяются на сервере', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    await assert.rejects(issue(db, links, { owner: 'demo' }), Invalid)
    await assert.rejects(issue(db, links, { name: '  ' }), Invalid)
    await assert.rejects(issue(db, links, { owner: 'personal', name: 'Аня' }), Invalid)
    const previous = await issue(db, links, { owner: 'personal' })
    const active = await issue(db, links, { owner: 'personal' })
    await assert.rejects(login(db, code(previous)), AccessDenied)
    const attempts = await Promise.allSettled([login(db, code(active)), login(db, code(active, 1))])
    const [success] = attempts.filter((a) => a.status === 'fulfilled')
    assert.equal(
      attempts.filter((a) => a.status === 'rejected' && a.reason instanceof AccessDenied).length,
      1,
    )
    assert.equal(success.value.owner, 'personal')
    const self = authorize(auth(success.value), 'personal')
    assert.equal((await execute(db, today, self)).space, 'personal')
    const expired = await issue(db, links, { name: 'Женя' })
    await db.transaction(async (q) => {
      const invites = await q('SELECT * FROM yd_invites')
      const sessions = await q('SELECT * FROM yd_sessions')
      assert.equal(JSON.stringify(invites).includes(code(expired).token), false)
      assert.equal(JSON.stringify(sessions).includes(success.value.token), false)
      await q('UPDATE yd_invites SET expires=0')
      await q('UPDATE yd_sessions SET expires=0')
    })
    await assert.rejects(login(db, code(expired)), AccessDenied)
    await assert.rejects(execute(db, today, self), AccessDenied)
    assert.deepEqual((await directory(db)).active, [])
  } finally {
    await db.close()
  }
})

test('После потери ответа вход может завершить только та же попытка до первого чтения плана', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const ticket = await issue(db, links, { name: 'Оля' })
    const input = { ...code(ticket), attempt: 'a'.repeat(32) }
    const lost = await login(db, input)
    await assert.rejects(login(db, code(ticket)), AccessDenied)
    await assert.rejects(login(db, { ...input, attempt: 'b'.repeat(32) }), AccessDenied)
    const again = await login(db, input)
    const received = await login(db, input)
    assert.equal(received.owner, ticket.profile.id)
    assert.equal(received.expires, lost.expires)
    const records = await db.transaction((q) => q('SELECT * FROM yd_sessions'))
    assert.equal(records.length, 1)
    for (const secret of [input.token, input.attempt, received.token])
      assert.equal(JSON.stringify(records).includes(secret), false)
    for (const old of [lost, again])
      await assert.rejects(execute(db, today, authorize(auth(old), old.owner)), AccessDenied)
    const read = authorize(auth(received), received.owner)
    assert.equal((await execute(db, today, read)).name, 'Оля')
    await assert.rejects(login(db, input), AccessDenied)
    assert.equal((await execute(db, today, read)).name, 'Оля')
    const later = { ...code(await issue(db, links, { owner: 'personal' })), attempt: 'c'.repeat(32) }
    await login(db, later)
    await db.transaction((q) => q('UPDATE yd_sessions SET recovery_until=0'))
    await assert.rejects(login(db, later), AccessDenied)
    const revoked = { ...code(await issue(db, links, { owner: 'personal' })), attempt: 'd'.repeat(32) }
    const ending = await login(db, revoked)
    await db.transaction((q) => revoke(q, auth(ending)))
    await assert.rejects(login(db, revoked), AccessDenied)
  } finally {
    await db.close()
  }
})

test('На Mac виден результат только выбранного QR, без данных входа и без повторной выдачи', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const outcome = async (invite: Invitation) => (await directory(db, invite.id)).outcome
    const first = await issue(db, links, { name: 'Лена' })
    const other = await issue(db, links, { name: 'Лена' })
    assert.equal(await outcome(first), undefined)
    const renewed = await issue(db, links, { owner: first.profile.id })
    assert.equal(await outcome(first), 'replaced')
    assert.equal(await outcome(renewed), undefined)
    assert.equal(await outcome(other), undefined)
    await assert.rejects(login(db, code(first)), AccessDenied)
    const input = { ...code(renewed, 1), attempt: 'a'.repeat(32) }
    await login(db, input)
    assert.equal(await outcome(renewed), 'used')
    // Checking a receipt never confirms delivery or changes a phone session.
    const recovered = await login(db, input)
    const read = authorize(auth(recovered), recovered.owner)
    assert.equal((await execute(db, today, read)).space, first.profile.id)
    await db.transaction((q) => revoke(q, auth(recovered)))
    assert.equal(await outcome(renewed), 'used')
    assert.equal(await outcome(first), 'replaced')
    await db.transaction(async (q) => {
      const receipts = await q('SELECT * FROM yd_invite_status')
      assert.deepEqual(Object.keys(receipts[0]).sort(), ['expires', 'id', 'outcome'])
      await q('UPDATE yd_invite_status SET expires=$1 WHERE id=$2', [Date.now() - 1, first.id])
      await q('UPDATE yd_invites SET expires=0 WHERE id=$1', [other.id])
    })
    assert.equal(await outcome(other), 'expired')
    await assert.rejects(login(db, code(other)), AccessDenied)
    await issue(db, links, { owner: 'personal' })
    assert.equal(await outcome(other), 'expired')
    assert.equal(await outcome(first), 'replaced')
    await assert.rejects(directory(db, 'invalid'), Invalid)
    assert.equal((await directory(db)).outcome, undefined)
    await db.transaction((q) => q('UPDATE yd_invite_status SET expires=0'))
    assert.equal(await outcome(renewed), 'unknown')
    await issue(db, links, { owner: 'personal' })
    assert.equal((await db.transaction((q) => q('SELECT * FROM yd_invite_status'))).length, 1)
  } finally {
    await db.close()
  }
})

test('Повтор выдачи приглашения после потери ответа заменяет только код', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const input = { name: 'Оля', creationId: '306bb899-28db-42f0-bafe-835e8167cfe7' }
    const first = await issue(db, links, input)
    const repeat = await issue(db, links, input)
    assert.deepEqual(repeat.profile, first.profile)
    assert.notEqual(repeat.id, first.id)
    await assert.rejects(issue(db, links, { ...input, name: 'Ира' }), Invalid)
    assert.deepEqual(await directory(db), { profiles: [first.profile], active: [repeat.id] })
    await assert.rejects(login(db, code(first)), AccessDenied)
    assert.equal((await login(db, code(repeat))).owner, first.profile.id)
  } finally {
    await db.close()
  }
})

test('У одноимённых пользователей разные дела и очки. После выхода и перезапуска доступ возвращается по новому коду', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'discipline-users-'))
  let db = await connect(dir)
  try {
    await initialize(db, today)
    const ticket = await issue(db, links, { name: 'Вика' })
    const a = await login(db, code(ticket))
    const b = await login(db, code(await issue(db, links, { name: 'Вика' })))
    assert.notEqual(a.owner, b.owner)
    const ownA = authorize(auth(a), a.owner)
    const ownB = authorize(auth(b), b.owner)
    const plan = {
      title: 'Прогулка',
      kind: 'task',
      icon: 'walk',
      area: 'health',
      points: 6,
      time: '',
      date: today,
      days: [],
    }
    const requestId = '4'.repeat(32)
    const created = await execute(db, today, ownA, { type: 'create', plan }, requestId)
    const action = { type: 'mark', done: true, id: created.createdId, date: today }
    assert.equal((await execute(db, today, ownA, action)).markDelta, 6)
    for (const target of [a.owner, 'personal', 'demo']) {
      const wrong = authorize(auth(b), target)
      await assert.rejects(execute(db, today, wrong), Invalid)
      await assert.rejects(execute(db, today, wrong, action), Invalid)
    }
    await assert.rejects(execute(db, today, ownB, action), Invalid)
    const second = await execute(
      db,
      today,
      ownB,
      { type: 'create', plan: { ...plan, title: 'Танцы' } },
      requestId,
    )
    assert.notEqual(second.createdId, created.createdId)
    assert.deepEqual(second.recent, [])
    assert.equal(second.items.length, 1)
    await db.transaction((q) => revoke(q, auth(a)))
    await assert.rejects(execute(db, today, ownA), AccessDenied)
    await db.close()
    db = await connect(dir)
    await initialize(db, today)
    assert.equal((await execute(db, today, ownB)).items[0].title, 'Танцы')
    await assert.rejects(execute(db, today, ownA), AccessDenied)
    await assert.rejects(login(db, code(ticket)), AccessDenied)
    const next = await login(db, code(await issue(db, links, { owner: a.owner })), auth(b))
    await assert.rejects(execute(db, today, ownB), AccessDenied)
    const saved = await execute(db, today, authorize(auth(next), next.owner))
    assert.equal(saved.items[0].title, 'Прогулка')
    assert.equal(saved.items[0].log[0].points, 6)
    assert.equal(saved.recent.length, 1)
    assert.deepEqual((await execute(db, today, 'personal')).items, [])
  } finally {
    await db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
