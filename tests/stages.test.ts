import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connect, initialize } from '../server/db.js'
import { execute, Invalid } from '../server/service.js'
import {
  canStart,
  EditConflict,
  finished,
  goalProgress,
  maxStages,
  nextStage,
  stageLength,
  summary,
  type ChallengeSpec,
} from '../shared/model.js'
import { day, participant, plan } from './discipline-fixture.js'

const stages = ['Выбрать рассказ', 'Почитать вслух', 'Обсудить с другом']
const spec: ChallengeSpec = {
  plan: { ...plan, date: day(-6) },
  rules: { onMiss: 'keep', stages },
  target: 3,
  description: 'Книжная неделя',
}
const draft = (spec: unknown) => ({ type: 'draft', spec })
const mark = (id: string, offset: number, stage?: number, done = true) => ({
  type: 'mark',
  id,
  stage,
  done,
  date: day(offset),
})

test('От двух до двенадцати заданий. Цель и срок должны учитывать весь список. Черновики остаются личными', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const guest = await participant(db, 'Петя')
    const bad = (stages: unknown[]) => ({
      ...spec,
      target: stages.length,
      rules: { onMiss: 'keep', stages },
    })
    for (const invalid of [
      bad(['Один']),
      bad(['', 'Два']),
      bad(['   ', 'Два']),
      bad([3, 'Два']),
      bad(['а'.repeat(stageLength + 1), 'Два']),
      bad(Array(maxStages + 1).fill('Задание')),
      { ...spec, target: 2 },
      { ...spec, rules: { ...spec.rules, onMiss: 'stepBack' } },
      { ...spec, rules: { ...spec.rules, end: day(1) } },
      { ...spec, plan: { ...plan, kind: 'task', days: [] } },
    ])
      await assert.rejects(host.act(draft(invalid)), Invalid)
    assert.equal((await host.act()).challenges.length, 0)
    const list = Array.from({ length: maxStages }, (_, i) => '  Задание ' + i + ' ')
    const result = await host.act(draft(bad(list)))
    assert.deepEqual(
      result.challenges[0].rules?.stages,
      list.map((s) => s.trim()),
    )
    const id = result.createdId!
    const previous = { id, version: 1 }
    await host.act({ ...draft(spec), previous })
    await assert.rejects(host.act({ ...draft(spec), previous }), Invalid)
    assert.equal((await guest.act()).publicChallenges.length, 0)
    await host.act({ type: 'publish', id, version: 2 })
    await assert.rejects(guest.act({ type: 'joinPublic', challenge: id }), Invalid)
    await assert.rejects(host.act({ ...draft(spec), previous: { id, version: 3 } }), Invalid)
    const joined = await host.act({ type: 'join', challenge: id })
    assert.deepEqual(joined.items[0].rules?.stages, stages)
    assert.ok(!JSON.stringify(await guest.act()).includes(stages[0]))
    const normal = (await host.act({ type: 'create', plan })).createdId!
    await assert.rejects(host.act(mark(normal, 0, 1)), Invalid)
    await host.mark(normal)
    assert.ok(!('stage' in (await host.act()).items.find((i) => i.id === normal)!.log[0]))
  } finally {
    await db.close()
  }
})

test('Исправление прошлой даты открывает только снятый этап. Пропуски, архив и снятие публикации сохраняют остальные задания', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const guest = await participant(db, 'Оля')
    const other = await participant(db, 'Егор')
    const challenge = (await host.act(draft(spec), -6)).createdId!
    await host.act({ type: 'publishPublic', id: challenge, version: 1 }, -6)
    const joined = await guest.act({ type: 'joinPublic', challenge }, -6)
    const id = joined.items[0].id
    assert.deepEqual(joined.publicChallenges[0].rules?.stages, stages)
    assert.equal(nextStage(joined.items[0]), 1)
    const before = (await other.act()).publicChallenges
    await guest.act(mark(id, -6, 2), -6)
    await guest.act(mark(id, -4, 1), -4)
    const exit = { type: 'setParticipation', id, active: false, version: 1 }
    await guest.act(exit, -3)
    await assert.rejects(guest.act(mark(id, -2, 3), -2), Invalid)
    await guest.act({ ...exit, active: true, version: 2 }, -1)
    await assert.rejects(guest.act(mark(id, -2, 3)), Invalid)
    const full = (await guest.act(mark(id, 0, 3))).items[0]
    assert.ok(finished(full))
    assert.equal(nextStage(full), undefined)
    assert.equal(summary([full]).total, 27)
    assert.equal(goalProgress(full, day(-1), day()), 2)
    assert.deepEqual((await host.act()).publicChallenges, before)
    assert.deepEqual((await other.act()).publicChallenges, before)
    assert.ok(!JSON.stringify(await host.act()).includes(id))
    assert.deepEqual((await guest.read()).people, [])
    assert.equal((await guest.read()).me.days, 3)
    const undo = await guest.act(mark(id, -6, 2, false))
    assert.equal(undo.markDelta, -9)
    assert.equal(nextStage(undo.items[0]), 2)
    assert.ok(!finished(undo.items[0]))
    assert.deepEqual(
      undo.items[0].log.map((e) => [e.date, e.stage]),
      [
        [day(-4), 1],
        [day(), 3],
      ],
    )
    assert.equal((await guest.read()).me.days, 2)
    await host.act({ type: 'withdrawPublic', id: challenge })
    await initialize(db, day())
    assert.equal((await guest.read()).me.days, 0)
    const restored = await guest.act(mark(id, -5, 2))
    assert.ok(restored.items[0].sharedChallenge?.closed)
    assert.deepEqual(restored.items[0].rules?.stages, stages)
    assert.deepEqual(
      restored.items[0].log.map((e) => e.stage),
      [2, 1, 3],
    )
    assert.ok(finished(restored.items[0]))
    assert.equal(summary(restored.items).total, 27)
    assert.equal(restored.publicChallenges.length, 0)
  } finally {
    await db.close()
  }
})

test('Повтор, опоздавшее снятие и выбор одного задания на двух устройствах не меняют другой этап', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const challenge = (await host.act(draft(spec), -6)).createdId!
    await host.act({ type: 'publish', id: challenge, version: 1 }, -6)
    const id = (await host.act({ type: 'join', challenge }, -6)).items[0].id
    for (const n of [undefined, 0, 1.5, 4, 13]) await assert.rejects(host.act(mark(id, -1, n)), Invalid)
    await assert.rejects(host.act(mark(id, 1, 1)), Invalid)
    const action = mark(id, -2, 1)
    const save = () => execute(db, day(), 'personal', action, '3'.repeat(32))
    assert.equal((await save()).markDelta, 9)
    assert.equal((await save()).replayed, true)
    assert.equal((await host.act(action)).markDelta, 0)
    await assert.rejects(host.act(mark(id, -2, 2)), EditConflict)
    await assert.rejects(host.act(mark(id, -1, 1)), EditConflict)
    await host.act(mark(id, -2, 1, false))
    await host.act(mark(id, -2, 2))
    await assert.rejects(host.act(mark(id, -2, 1, false)), EditConflict)
    assert.equal((await save()).items[0].log[0].stage, 2)
    const results = await Promise.allSettled([host.act(mark(id, -1, 1)), host.act(mark(id, 0, 1))])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(
      results.filter((r) => r.status === 'rejected' && r.reason instanceof EditConflict).length,
      1,
    )
    const current = await host.act()
    assert.equal(summary(current.items).total, 18)
    assert.deepEqual(
      current.items[0].log.map((e) => e.stage),
      [2, 1],
    )
  } finally {
    await db.close()
  }
})

test('Общий срок позволяет вступить только при достаточном числе дней по расписанию', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const guest = await participant(db, 'Оля')
    const late = await participant(db, 'Олег')
    const fixed = {
      ...spec,
      plan: { ...plan, date: day(), days: [2, 4, 6] },
      rules: { ...spec.rules!, end: day(6) },
    }
    assert.equal(canStart(fixed, day()), true)
    assert.equal(canStart(fixed, day(1)), false)
    const id = (await host.act(draft(fixed))).createdId!
    await host.act({ type: 'publishPublic', id, version: 1 })
    const join = { type: 'joinPublic', challenge: id }
    const item = (await guest.act(join)).items[0]
    await assert.rejects(late.act(join, 1), Invalid)
    await assert.rejects(guest.act(mark(item.id, 1, 1), 7), Invalid)
    await assert.rejects(guest.act(mark(item.id, 7, 1), 7), Invalid)
    for (const n of [0, 2, 4]) await guest.act(mark(item.id, n, 1 + n / 2), 7)
    assert.ok(finished((await guest.act(undefined, 7)).items[0]))
  } finally {
    await db.close()
  }
})
