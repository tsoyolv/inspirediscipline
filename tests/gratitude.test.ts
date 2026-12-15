import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize, type Database } from '../server/db.js'
import { execute, Invalid } from '../server/service.js'
import { EditConflict } from '../shared/model.js'
import { day, participant, plan } from './discipline-fixture.js'

async function setup(db: Database) {
  await initialize(db, day(-15))
  const author = await participant(db, 'Анна')
  const reader = await participant(db)
  const own = (await author.act({ type: 'create', plan }, -15)).createdId!
  await author.act({ type: 'mark', id: own, date: day(-15), done: true }, -15)
  await author.act({ type: 'shareAchievement', id: own, count: 1, version: 1 }, -15)
  const post = (await author.social()).posts[0].id
  const copy = {
    type: 'create',
    plan: { ...plan, title: 'Моя личная версия' },
    source: { post, shareStart: false },
  }
  const id = (await reader.act(copy, -10)).createdId!
  const send = { type: 'setThanks', id, post, sent: true, version: 1 }
  const revoke = { ...send, version: 2, sent: false }
  const item = async () => (await reader.act()).items[0]
  return { author, reader, id, post, copy, send, revoke, item }
}

test('Благодарность доступна после двух отметок с интервалом от недели, считая со дня добавления', async () => {
  const db = await connect('memory://')
  try {
    const { author, reader, id, item, send, post } = await setup(db)
    await reader.mark(id, -14)
    await reader.mark(id, -10)
    await reader.mark(id, -4)
    assert.ok(!(await item()).gratitude)
    await assert.rejects(reader.act(send), EditConflict)
    await reader.act({ type: 'setStartSharing', id, shareStart: true, version: 1 })
    assert.equal((await author.read()).impact.starts, 1)
    await reader.mark(id, -3)
    const available = {
      title: plan.title,
      author: { id: author.id, name: 'Анна' },
      version: 1,
      sent: false,
    }
    assert.deepEqual((await item()).gratitude, available)
    assert.equal((await author.read()).impact.thanks, 0)
    await reader.mark(id, -10, false)
    assert.equal((await item()).gratitude, undefined)
    await assert.rejects(reader.act(send), EditConflict)
    await reader.mark(id, -10)
    await reader.act({ type: 'archive', id, archived: true })
    assert.ok(!(await item()).gratitude)
    await assert.rejects(reader.act(send), EditConflict)
    await reader.act({ type: 'archive', id, archived: false })
    assert.deepEqual((await item()).gratitude, available)
    await assert.rejects(
      reader.act({ ...send, post: '77cd6e38-14f8-4ed1-af13-f6992ce5aabd' }),
      EditConflict,
    )
    await assert.rejects(reader.act({ ...send, text: 'Произвольное сообщение' }), Invalid)
    await assert.rejects(author.act(send), Invalid)
    await assert.rejects(execute(db, day(), 'demo', send), Invalid)
    const ordinary = (await reader.act({ type: 'create', plan })).createdId!
    await reader.mark(ordinary, -8)
    await reader.mark(ordinary)
    await assert.rejects(reader.act({ ...send, id: ordinary }), EditConflict)
    await author.social({ type: 'withdraw', post })
    await assert.rejects(reader.act(send), EditConflict)
    assert.ok(!(await item()).inspiration)
    assert.ok(!(await item()).gratitude)
    assert.equal((await item()).log.length, 4)
  } finally {
    await db.close()
  }
})

test('Спасибо не требует согласия на старт. Только автор видит общий итог, отзыв защищён от повтора', async () => {
  const db = await connect('memory://')
  try {
    const { author, reader, id, item, post, send, revoke, copy } = await setup(db)
    const other = await participant(db, 'Саша')
    await reader.mark(id, -9)
    await reader.mark(id)
    const before = (await author.social()).posts[0]
    const key = '9'.repeat(32)
    await execute(db, day(), 'personal', send, key)
    await reader.act(send)
    assert.equal((await item()).gratitude?.sent, true)
    assert.deepEqual((await item()).inspiration, {
      ...copy.source,
      version: 1,
      author: { id: author.id, name: 'Анна' },
    })
    assert.deepEqual((await author.social()).posts, [{ ...before, thanks: 1 }])
    assert.deepEqual((await author.social(undefined, author.id)).posts, [before])
    assert.deepEqual((await other.social(undefined, author.id)).posts, [before])
    assert.deepEqual((await reader.social()).posts, [before])
    assert.equal((await reader.read()).impact.thanks, 0)
    assert.equal((await author.read()).impact.starts, 0)
    const extra = (await other.act(copy, -10)).createdId!
    await other.mark(extra, -7)
    await other.mark(extra)
    await other.act({ ...send, id: extra })
    assert.equal((await author.read()).impact.thanks, 2)
    assert.deepEqual((await author.social()).posts, [{ ...before, thanks: 2 }])
    await reader.mark(id, 0, false)
    await reader.act({ type: 'archive', id, archived: true })
    assert.equal((await item()).gratitude?.sent, true)
    assert.equal((await author.read()).impact.thanks, 2)
    await reader.act(revoke)
    assert.equal((await item()).gratitude, undefined)
    await reader.act({ type: 'archive', id, archived: false })
    await reader.mark(id)
    assert.equal((await item()).gratitude?.version, 3)
    assert.equal((await execute(db, day(), 'personal', send, key)).replayed, true)
    await assert.rejects(reader.act(send), EditConflict)
    assert.deepEqual((await author.social()).posts, [{ ...before, thanks: 1 }])
    await reader.act({ ...send, version: 3 })
    await assert.rejects(reader.act(revoke), EditConflict)
    await author.social({ type: 'withdraw', post })
    assert.equal((await author.read()).impact.thanks, 0)
    assert.equal((await item()).gratitude, undefined)
    assert.equal((await item()).log.length, 2)
    assert.equal((await other.act()).items[0].gratitude, undefined)
  } finally {
    await db.close()
  }
})

test('Старые привычки сохраняют согласие на старт, неделя считается с обновления базы', async () => {
  const db = await connect('memory://')
  try {
    const { reader, id, send, item, author } = await setup(db)
    await reader.act({ type: 'setStartSharing', id, shareStart: true, version: 1 })
    await reader.mark(id, -10)
    await reader.mark(id, -2)
    await db.transaction(async (q) => {
      await q(
        'ALTER TABLE yd_inspirations DROP COLUMN adopted_on, DROP COLUMN thanked, DROP COLUMN thanks_version, DROP COLUMN start_version',
      )
    })
    await initialize(db, day(-1))
    assert.ok(!(await item()).gratitude)
    assert.equal((await item()).inspiration?.shareStart, true)
    await reader.mark(id, -1)
    await initialize(db, day())
    await reader.act({ type: 'mark', id, date: day(6), done: true }, 6)
    await reader.act(send, 6)
    await initialize(db, day(7))
    assert.equal((await author.read(undefined, 7)).impact.thanks, 1)
    assert.equal((await reader.act(undefined, 7)).items[0].log.length, 4)
  } finally {
    await db.close()
  }
})
