import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize, type Database } from '../server/db.js'
import { authorize, issue, login } from '../server/access.js'
import { community } from '../server/community.js'
import { execute, Invalid } from '../server/service.js'

const today = '2026-12-15'
const next = '2026-12-16'
const links = ['http://192.168.1.3:4317/']
async function guest(db: Database, name: string) {
  const ticket = await issue(db, links, { name })
  const session = await login(db, { token: new URL(ticket.links[0]).hash.slice(8) })
  const auth = authorize('Bearer ' + session.token, session.owner)
  return {
    id: session.owner,
    call: (action?: unknown, day = today, author: string | null = null) =>
      community(db, auth, action, author, day),
  }
}
const ask = (target: string, day = today) => ({ type: 'askSupport', target, day })
const follow = (target: string, following = true) => ({ type: 'follow', target, following })

test('Поддержка доступна только двум друзьям. Просьба и ответ отделены от профилей, задач и публикаций', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const lena = await guest(db, 'Лена')
    const ira = await guest(db, 'Ира')
    const unclaimed = await issue(db, links, { name: 'Без входа' })
    const owner = () => community(db, 'personal', undefined, null, today)
    const send = ask(ira.id)
    for (const id of [lena.id, ira.id, 'demo', unclaimed.profile.id])
      await assert.rejects(lena.call(ask(id)), Invalid)
    await lena.call(follow(ira.id))
    await assert.rejects(lena.call(send), Invalid)
    await ira.call(follow(lena.id))
    await assert.rejects(lena.call({ ...send, text: 'Мой личный план' }), Invalid)
    const before = await owner()
    const a = await lena.call(send)
    const request = a.support!.requests[0]
    assert.deepEqual(request, { id: request.id, peer: ira.id, sent: true, reply: null })
    assert.deepEqual((await lena.call(send)).support, a.support)
    assert.deepEqual((await ira.call()).support?.requests, [{ ...request, sent: false, peer: lena.id }])
    assert.deepEqual(await owner(), before)
    assert.deepEqual(a.posts, [])
    assert.equal((await ira.call(undefined, today, lena.id)).support, undefined)
    assert.equal((await lena.call(undefined, today, lena.id)).support, undefined)
    assert.equal((await community(db, 'personal', undefined, lena.id, today)).support, undefined)
    await assert.rejects(lena.call(ask('personal')), Invalid)
    const reply = { type: 'replySupport', id: request.id, day: today, reply: 'believe' }
    await assert.rejects(lena.call(reply), Invalid)
    await assert.rejects(community(db, 'personal', reply, null, today), Invalid)
    await assert.rejects(ira.call({ ...reply, reply: 'произвольный текст' }), Invalid)
    await ira.call(reply)
    await ira.call(reply)
    assert.deepEqual((await lena.call(send)).support?.requests, [{ ...request, reply: 'believe' }])
    assert.deepEqual(await owner(), before)
    assert.ok(!JSON.stringify(await execute(db, today, 'personal')).includes(request.id))
    await ira.call({ ...reply, reply: 'here' })
    assert.equal((await lena.call()).support!.requests[0].reply, 'here')
    await ira.call({ ...reply, reply: null })
    assert.equal((await lena.call()).support!.requests[0].reply, null)
    const close = { type: 'closeSupport', id: request.id, day: today }
    await ira.call(close)
    assert.equal((await lena.call()).support?.requests.length, 1)
    await lena.call(close)
    await lena.call(close)
    assert.deepEqual((await ira.call()).support?.requests, [])
    await assert.rejects(ira.call(reply), Invalid)
    await lena.call(send)
    await lena.call(close)
    assert.notEqual((await lena.call()).support!.requests[0].id, request.id)
    await assert.rejects(ira.call(reply), Invalid)
  } finally {
    await db.close()
  }
})

test('Разрыв дружбы убирает поддержку в обе стороны. Полночь закрывает старые просьбы и ответы', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const guest1 = await guest(db, 'Миша')
    const request = ask('personal')
    const friend = (await guest1.call(request)).support!.requests[0]
    await community(db, 'personal', ask(guest1.id), null, today)
    assert.equal((await guest1.call()).support!.requests.length, 2)
    await guest1.call(follow('personal', false))
    await guest1.call(follow('personal'))
    assert.deepEqual((await guest1.call()).support?.requests, [])
    await assert.rejects(
      community(
        db,
        'personal',
        { type: 'replySupport', id: friend.id, reply: 'hug', day: today },
        null,
        today,
      ),
      Invalid,
    )
    const fresh = (await guest1.call(request)).support!.requests[0]
    await initialize(db, today)
    assert.deepEqual((await guest1.call()).support?.requests, [fresh])
    assert.deepEqual((await guest1.call(undefined, next)).support?.requests, [])
    assert.deepEqual((await community(db, 'personal', undefined, null, next)).support?.requests, [])
    await assert.rejects(guest1.call(request, next), Invalid)
    const reply = { type: 'replySupport', id: fresh.id, reply: 'hug', day: today }
    await assert.rejects(community(db, 'personal', reply, null, next), Invalid)
    await assert.rejects(community(db, 'personal', { ...reply, day: next }, null, next), Invalid)
    const second = (await guest1.call(ask('personal', next), next)).support!.requests[0]
    assert.notEqual(second.id, fresh.id)
    assert.deepEqual(await db.transaction((q) => q('SELECT id FROM yd_support')), [{ id: second.id }])
    await community(db, 'personal', follow(guest1.id, false), null, next)
    assert.deepEqual((await guest1.call(undefined, next)).support?.requests, [])
  } finally {
    await db.close()
  }
})
