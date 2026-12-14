import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize, insert } from '../server/db.js'
import { AccessDenied, authorize, issue, login, revoke } from '../server/access.js'
import { community } from '../server/community.js'
import { Invalid } from '../server/service.js'
import type { Invitation, Session } from '../shared/model.js'

const today = '2026-12-15'
const links = ['http://192.168.1.2:4317/']
const code = (invite: Invitation) => ({ token: new URL(invite.links[0]).hash.slice(8) })
const access = (user: Session) => authorize('Bearer ' + user.token, user.owner)
const follow = (target: string, following = true) => ({ type: 'follow', target, following })

test('Друзья появляются при активации. Повторный вход и обновление базы сохраняют отписку', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const invitation = await issue(db, links, { name: 'Лена' })
    const hidden = await issue(db, links, { name: 'Нет входа' })
    assert.deepEqual((await community(db, 'personal')).people, [])
    await assert.rejects(community(db, 'personal', follow(hidden.profile.id)), Invalid)
    const lena = await login(db, code(invitation))
    const a = access(lena)
    const owner = { id: 'personal', name: 'Организатор', following: true, followsYou: true }
    assert.deepEqual((await community(db, a)).people, [owner])
    assert.deepEqual((await community(db, 'personal')).people, [
      { ...invitation.profile, following: true, followsYou: true },
    ])
    await community(db, a, follow('personal', false))
    await initialize(db, today)
    const again = await login(db, code(await issue(db, links, { owner: lena.owner })))
    assert.deepEqual((await community(db, access(again))).people, [{ ...owner, following: false }])
    assert.deepEqual((await community(db, 'personal')).people, [
      { ...invitation.profile, following: true, followsYou: false },
    ])
  } finally {
    await db.close()
  }
})

test('Подписки двух тёзок независимы. В сообществе нет личных дел или чужих прав', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const a = await login(db, code(await issue(db, links, { name: 'Аня' })))
    const b = await login(db, code(await issue(db, links, { name: 'Аня' })))
    await db.transaction((q) =>
      insert(q, b.owner, {
        kind: 'habit',
        title: 'Личная заметка',
        date: today,
        time: '12:00',
        days: [2],
        icon: 'sport',
        area: 'health',
        points: 6,
      }),
    )
    const read = async (viewer: Session, other: Session) => {
      const state = await community(db, access(viewer))
      assert.ok(!JSON.stringify(state).includes('Личная заметка'))
      return state.people.find((p) => p.id === other.owner)
    }
    await assert.rejects(community(db, access(a), follow('demo')), Invalid)
    await assert.rejects(community(db, access(a), follow(a.owner)), Invalid)
    await assert.rejects(community(db, access(a), { ...follow(b.owner), owner: b.owner }), Invalid)
    await assert.rejects(
      community(db, authorize('Bearer ' + a.token, b.owner), follow('personal', false)),
      Invalid,
    )
    const person = { id: b.owner, name: 'Аня', following: false, followsYou: false }
    assert.deepEqual(await read(a, b), person)
    for (let i = 0; i < 2; i++) await community(db, access(a), follow(b.owner))
    assert.deepEqual(await read(a, b), { ...person, following: true })
    assert.deepEqual(await read(b, a), { ...person, id: a.owner, followsYou: true })
    await community(db, access(b), follow(a.owner))
    assert.deepEqual(await read(a, b), { ...person, following: true, followsYou: true })
    await db.transaction((q) => revoke(q, 'Bearer ' + a.token))
    await assert.rejects(community(db, access(a)), AccessDenied)
    await assert.rejects(community(db, access(a), follow(b.owner, false)), AccessDenied)
    assert.deepEqual(await read(b, a), { ...person, id: a.owner, following: true, followsYou: true })
  } finally {
    await db.close()
  }
})
