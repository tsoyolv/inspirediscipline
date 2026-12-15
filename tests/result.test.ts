import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize } from '../server/db.js'
import { canShareResult } from '../shared/model.js'
import { day, participant, plan } from './discipline-fixture.js'

test('Для публикации доступны только выполненные личные привычки без записи с таким же итогом', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const owner = await participant(db)
    const friend = await participant(db, 'Ира')
    const first = (await owner.act({ type: 'create', plan })).createdId!
    const second = (await owner.act({ type: 'create', plan })).createdId!
    const task = (
      await owner.act({ type: 'create', plan: { ...plan, kind: 'task', date: day(), days: [] } })
    ).createdId!
    const challenge = await owner.join(await friend.publish())
    const choices = async () => (await owner.act()).items.filter(canShareResult).map((i) => i.id)
    await owner.mark(task)
    await owner.mark(challenge)
    assert.deepEqual(await choices(), [])
    await owner.mark(first)
    await owner.mark(second)
    assert.deepEqual(await choices(), [first, second])
    assert.deepEqual((await friend.social()).posts, [])
    const published = await owner.act({ type: 'shareAchievement', id: first, version: 1, count: 1 })
    assert.equal(published.items.find((i) => i.id === first)?.publishedResult, true)
    assert.deepEqual(await choices(), [second])
    const publicResponse = JSON.stringify(await friend.social(undefined, owner.id))
    for (const hidden of [first, second, task, challenge, 'publishedResult'])
      assert.ok(!publicResponse.includes(hidden))
    assert.ok(!JSON.stringify(await friend.act()).includes('publishedResult'))
    await owner.act({ type: 'archive', id: second, archived: true })
    assert.deepEqual(await choices(), [])
    await owner.act({ type: 'archive', id: second, archived: false })
    assert.deepEqual(await choices(), [second])
  } finally {
    await db.close()
  }
})

test('После новой отметки доступен другой итог. Откат и отзыв публикации пересчитывают доступность', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const owner = await participant(db)
    const id = (await owner.act({ type: 'create', plan })).createdId!
    const result = async () => (await owner.act()).items[0]
    await owner.mark(id, -1)
    await owner.act({ type: 'shareAchievement', id, version: 1, count: 1 })
    const first = (await owner.social()).posts[0]
    await owner.act({ type: 'edit', id, version: 1, plan: { ...plan, title: 'Личная правка' } })
    assert.equal(canShareResult(await result()), false)
    await owner.mark(id)
    assert.equal(canShareResult(await result()), true)
    await owner.act({ type: 'shareAchievement', id, version: 2, count: 2 })
    assert.equal(canShareResult(await result()), false)
    const second = (await owner.social()).posts[0]
    await owner.mark(id, 0, false)
    await owner.social({ type: 'withdraw', post: second.id })
    assert.equal(canShareResult(await result()), false)
    assert.equal((await owner.social()).posts[0].title, plan.title)
    await owner.social({ type: 'withdraw', post: first.id })
    assert.equal(canShareResult(await result()), true)
    await owner.mark(id, -1, false)
    assert.equal(canShareResult(await result()), false)
  } finally {
    await db.close()
  }
})
