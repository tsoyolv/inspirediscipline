import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connect, initialize } from '../server/db.js'
import { execute, Invalid } from '../server/service.js'
import { discover, fullCatalog, invitations } from '../shared/discovery.js'
import type { State } from '../shared/model.js'
import { day, participant, plan } from './discipline-fixture.js'

const ids = (state: State, filter = invitations) => discover(state, filter).map((c) => c.id)

test('Подписки видит только читатель. Авторство и встречная подписка не заменяют его выбор', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const reader = await participant(db)
    const writer = await participant(db, 'Алёна')
    const other = await participant(db, 'Артём')
    await participant(db, 'Без публикаций')
    const own = await reader.publish('Бег')
    const first = await writer.publish('Прогулка')
    const second = await writer.publish('Лёгкая разминка')
    const foreign = await other.publish('Прочитать книгу')
    const personal = await writer.publish('Только себе', false)
    await writer.social({ type: 'follow', target: reader.id, following: false })
    await reader.social({ type: 'follow', target: other.id, following: false })

    const state = await reader.act()
    assert.deepEqual(state.followedAuthors, [writer.id])
    assert.deepEqual(ids(state), [second, first])
    assert.deepEqual(ids(state, { ...fullCatalog, available: true }), [foreign, second, first, own])
    assert.deepEqual(ids(state, { ...invitations, query: '  легкая    РАЗМИнка ' }), [second])
    assert.deepEqual(ids(state, { ...invitations, query: 'Алёна' }), [second, first])
    assert.deepEqual(ids(state, { ...invitations, query: 'АРТЕМ' }), [])
    assert.deepEqual(ids(state, { ...fullCatalog, query: 'АРТЕМ' }), [foreign])
    assert.equal(JSON.stringify(state).includes(personal), false)
    assert.equal(
      state.publicChallenges.some((c) => 'following' in c),
      false,
    )
    assert.deepEqual((await writer.act()).publicChallenges, state.publicChallenges)
    assert.deepEqual(ids(await writer.act()), [])
    assert.deepEqual(ids(await other.act()), [own])
    const demo = await execute(db, day(), 'demo')
    assert.deepEqual(demo.publicChallenges, [])
    assert.equal(demo.followedAuthors, undefined)

    await reader.social({ type: 'follow', target: writer.id, following: false })
    assert.deepEqual(ids(await reader.act()), [])
    await reader.social({ type: 'follow', target: writer.id, following: true })
    await writer.act({ type: 'withdrawPublic', id: second })
    assert.deepEqual(ids(await reader.act()), [first])
    await writer.act({ type: 'withdrawPublic', id: first })
    assert.equal((await reader.act()).followedAuthors, undefined)
  } finally {
    await db.close()
  }
})

test('Приглашения исключают архив, текущее участие, истёкший срок и нехватку дней для цели', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const reader = await participant(db)
    const writer = await participant(db, 'Аня')
    const start = await writer.publish('Свой темп')
    const spec = {
      plan: { ...plan, date: day() },
      description: 'Вместе по вечерам',
      target: 2,
      rules: { onMiss: 'keep', end: day(1), stages: ['Выбрать рассказ', 'Обсудить с друзьями'] },
    }
    const id = (await writer.act({ type: 'draft', spec })).createdId!
    await writer.act({ type: 'publishPublic', id, version: 1 })
    const current = await reader.act()
    assert.deepEqual(ids(current), [id, start])
    assert.deepEqual(ids(current, { ...invitations, query: 'обсудить' }), [id])
    assert.deepEqual(ids(current, { ...invitations, query: 'вечерам' }), [id])
    const joined = await reader.act({ type: 'joinPublic', challenge: start })
    assert.deepEqual(ids(joined), [id])
    const item = joined.items.find((i) => i.challenge === start)!
    const archive = await reader.act({
      type: 'setParticipation',
      id: item.id,
      version: item.version,
      active: false,
    })
    assert.ok(archive.items.find((i) => i.id === item.id)?.archived)
    assert.deepEqual(ids(archive), [id])
    for (const offset of [1, 2]) {
      const late = await reader.act(undefined, offset)
      assert.deepEqual(ids(late), [])
      assert.deepEqual(ids(late, { ...fullCatalog, following: true }), [id, start])
      await assert.rejects(reader.act({ type: 'joinPublic', challenge: id }, offset), Invalid)
    }
  } finally {
    await db.close()
  }
})
