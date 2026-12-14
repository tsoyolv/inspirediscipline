import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize, type Database } from '../server/db.js'
import { authorize, issue, login } from '../server/access.js'
import { execute, Invalid } from '../server/service.js'
import { daily, finished, scheduled, type ChallengeSpec } from '../shared/model.js'

const today = '2026-12-15'
const spec: ChallengeSpec = {
  plan: {
    title: 'Выйти на прогулку',
    kind: 'habit',
    area: 'health',
    icon: 'walk',
    points: 6,
    date: '2026-12-01',
    days: daily,
    time: '10:00',
  },
  description: 'Пройти хотя бы один квартал',
  target: 2,
}

async function guest(db: Database) {
  const ticket = await issue(db, ['http://192.168.1.2:4317/'], { name: 'Ира' })
  const session = await login(db, { token: new URL(ticket.links[0]).hash.slice(8) })
  return { profile: ticket.profile, access: authorize('Bearer ' + session.token, session.owner) }
}

test('Личный старт для позднего участника, перерыв и возврат из архива после закрытия', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const { access } = await guest(db)
    const share = async (challenge: ChallengeSpec) => {
      const { createdId: id } = await execute(db, today, 'personal', { type: 'draft', spec: challenge })
      await execute(db, today, 'personal', { type: 'publishPublic', id, version: 1 })
      return id!
    }
    const task = await share({ ...spec, plan: { ...spec.plan, kind: 'task', days: [] }, target: 1 })
    const series = await share(spec)
    const start = '2026-12-17'
    const [one] = (await execute(db, start, access, { type: 'joinPublic', challenge: task })).items
    assert.equal(one.date, start)
    assert.equal(one.kind, 'task')
    const mark = { type: 'mark', id: one.id, date: start, done: true }
    assert.ok(finished((await execute(db, start, access, mark)).items[0]))
    const [, habit] = (await execute(db, start, access, { type: 'joinPublic', challenge: series })).items
    await execute(db, start, access, { ...mark, id: habit.id })
    const leave = { type: 'setParticipation', id: habit.id, version: 1, active: false }
    const gap = '2026-12-18'
    await execute(db, gap, access, leave)
    await execute(db, gap, 'personal', { type: 'withdrawPublic', id: series })
    const back = '2026-12-21'
    const resumed = await execute(db, back, access, { ...leave, version: 2, active: true })
    assert.equal(resumed.publicChallenges.length, 1)
    assert.equal(resumed.publicChallenges[0].id, task)
    assert.ok(resumed.items[1].sharedChallenge?.closed)
    assert.ok(!scheduled(resumed.items[1], gap))
    assert.ok(scheduled(resumed.items[1], back))
    await assert.rejects(execute(db, back, access, { ...mark, id: habit.id, date: gap }), Invalid)
    const result = await execute(db, back, access, { ...mark, id: habit.id, date: back })
    assert.ok(finished(result.items[1]))
    assert.deepEqual(
      result.items[1].log.map((e) => e.date),
      [start, back],
    )
  } finally {
    await db.close()
  }
})

test('Обычная публикация и старые планы остаются личными, для общей нужен актуальный собственный черновик', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const { access } = await guest(db)
    const act = (body?: unknown) => execute(db, today, 'personal', body)
    const draft = { type: 'draft', spec }
    const id = (await act(draft)).createdId!
    const publish = { type: 'publishPublic', id, version: 1 }
    const join = { type: 'joinPublic', challenge: id }
    await assert.rejects(execute(db, today, access, publish), Invalid)
    await assert.rejects(execute(db, today, access, join), Invalid)
    await act({ ...draft, previous: { id, version: 1 } })
    await assert.rejects(act(publish), Invalid)
    await act({ type: 'publish', id, version: 2 })
    await act({ type: 'join', challenge: id })
    await initialize(db, today)
    await assert.rejects(act({ ...publish, version: 3 }), Invalid)
    await assert.rejects(execute(db, today, access, join), Invalid)
    await assert.rejects(execute(db, today, access, { ...join, type: 'join' }), Invalid)
    const viewer = await execute(db, today, access)
    assert.deepEqual(viewer.publicChallenges, [])
    assert.ok(!JSON.stringify(viewer).includes(spec.plan.title))
    assert.equal((await act()).items[0].sharedChallenge, undefined)
    const demo = await execute(db, today, 'demo', draft)
    await assert.rejects(execute(db, today, 'demo', { ...publish, id: demo.createdId }), Invalid)
  } finally {
    await db.close()
  }
})

test('Общий челлендж показывает участников без отметок, снятие сохраняет условия, опыт и доступ к выполнению', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const { profile, access } = await guest(db)
    const act = (body?: unknown, key?: string) => execute(db, today, 'personal', body, key)
    const read = (body?: unknown, key?: string) => execute(db, today, access, body, key)
    const id = (await act({ type: 'draft', spec })).createdId!
    const publish = { type: 'publishPublic', id, version: 1 }
    const opened = await act(publish, 'a'.repeat(32))
    assert.equal(opened.items.length, 0)
    const author = { id: 'personal', name: 'Организатор' }
    const expected = { ...spec, plan: { ...spec.plan, date: today }, id, author, participants: [] }
    assert.deepEqual((await read()).publicChallenges, [expected])
    assert.deepEqual((await execute(db, today, 'demo')).publicChallenges, [])
    const join = { type: 'joinPublic', challenge: id }
    await assert.rejects(execute(db, today, 'demo', join), Invalid)
    await assert.rejects(act({ ...join, type: 'join' }), Invalid)
    await assert.rejects(read({ ...join, target: 1 }), Invalid)
    const joined = await read(join, 'b'.repeat(32))
    const [item] = joined.items
    assert.equal(item.date, today)
    assert.equal(item.target, spec.target)
    assert.deepEqual(item.sharedChallenge, { description: spec.description, closed: false })
    assert.equal((await read(join, 'b'.repeat(32))).replayed, true)
    assert.equal((await read({ ...join, challenge: id.toUpperCase() })).items.length, 1)
    const mark = { type: 'mark', id: item.id, date: today, done: true }
    await assert.rejects(read({ ...mark, date: '2026-12-14' }), Invalid)
    await assert.rejects(act(mark), Invalid)
    await assert.rejects(read({ type: 'edit', id: item.id, version: 1, plan: spec.plan }), Invalid)
    await assert.rejects(read({ type: 'archive', id: item.id, archived: true }), Invalid)
    assert.equal((await read(mark)).markDelta, 6)
    assert.equal((await read(mark)).markDelta, 0)
    assert.deepEqual((await act()).publicChallenges, [{ ...expected, participants: [profile] }])
    assert.ok(!JSON.stringify(await act()).includes(item.id))
    const leave = { type: 'setParticipation', id: item.id, version: 1, active: false }
    await assert.rejects(act(leave), Invalid)
    const left = await read(leave, 'd'.repeat(32))
    assert.ok(left.items[0].archived)
    assert.equal(left.items[0].log.length, 1)
    assert.deepEqual((await act()).publicChallenges, [expected])
    await assert.rejects(read(join), Invalid)
    await assert.rejects(read({ ...leave, active: true }), Invalid)
    await assert.rejects(read({ ...mark, done: false }), Invalid)
    const resumed = await read({ ...leave, version: 2, active: true })
    assert.equal(resumed.items.length, 1)
    assert.equal(resumed.items[0].id, item.id)
    assert.equal(resumed.items[0].archived, false)
    await assert.rejects(read(leave), Invalid)
    assert.equal((await read(leave, 'd'.repeat(32))).items[0].archived, false)
    assert.deepEqual((await act()).publicChallenges, [{ ...expected, participants: [profile] }])
    const self = await act(join)
    assert.equal(self.items.length, 1)
    assert.equal(self.publicChallenges[0].participants.length, 2)
    const remove = { type: 'withdrawPublic', id }
    await assert.rejects(read(remove), Invalid)
    assert.deepEqual((await act(remove, 'c'.repeat(32))).publicChallenges, [])
    assert.equal((await act(remove, 'c'.repeat(32))).replayed, true)
    assert.deepEqual((await act(publish, 'a'.repeat(32))).publicChallenges, [])
    await initialize(db, today)
    const late = await guest(db)
    await assert.rejects(execute(db, today, late.access, join), Invalid)
    assert.ok(!JSON.stringify(await execute(db, today, late.access)).includes(spec.plan.title))
    const after = await execute(db, '2026-12-16', access, { ...mark, date: '2026-12-16' })
    assert.deepEqual(after.publicChallenges, [])
    assert.equal(after.items[0].log.length, 2)
    assert.ok(finished(after.items[0]))
    assert.deepEqual(after.items[0].sharedChallenge, { description: spec.description, closed: true })
  } finally {
    await db.close()
  }
})
