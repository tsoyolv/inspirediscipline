import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize } from '../server/db.js'
import { authorize, issue, login } from '../server/access.js'
import { execute, Invalid } from '../server/service.js'
import {
  canStart,
  daily,
  finished,
  goalProgress,
  lastChallengeDay,
  maxDate,
  overdue,
  periodEnded,
  scheduled,
  shift,
  startWindow,
  summary,
  type ChallengeSpec,
} from '../shared/model.js'

const day = (offset: number) => shift('2026-12-15', offset)
const spec: ChallengeSpec = {
  plan: {
    title: 'Прогулка',
    kind: 'habit',
    area: 'health',
    icon: 'walk',
    points: 6,
    date: day(0),
    days: daily,
    time: '',
  },
  description: 'Выйти на улицу',
  target: 3,
  rules: { end: day(6), onMiss: 'stepBack' },
}

test('Дни для вступления учитывают расписание, дату старта и последний день включительно', () => {
  const c: ChallengeSpec = { ...spec, plan: { ...spec.plan, days: [1, 3, 5] } }
  assert.deepEqual(startWindow(c, day(-8)), { days: 3, available: true })
  assert.deepEqual(startWindow(c, day(1)), { days: 3, available: true })
  assert.deepEqual(startWindow(c, day(2)), { days: 2, available: false })
  assert.deepEqual(startWindow(c, day(6)), { days: 1, available: false })
  assert.deepEqual(startWindow(c, day(7)), { days: 0, available: false })
  assert.deepEqual(startWindow({ ...c, rules: { end: day(14), onMiss: 'keep' } }, day(0)), {
    days: 6,
    available: true,
  })
})

test('Цель должна помещаться в выбранные дни, включая последний день, високосную дату и край календаря', () => {
  const c: ChallengeSpec = { ...spec, plan: { ...spec.plan, days: [2, 4, 6] } }
  assert.ok(canStart(c, day(0)))
  assert.ok(!canStart(c, day(1)))
  assert.ok(!canStart({ ...c, target: 4 }, day(0)))
  const leap: ChallengeSpec = {
    ...spec,
    plan: { ...spec.plan, date: '2028-02-28' },
    rules: { end: '2028-03-01', onMiss: 'keep' },
  }
  assert.ok(canStart(leap, '2028-02-28'))
  assert.ok(!canStart(leap, '2028-02-29'))
  assert.ok(canStart({ ...spec, target: 1, rules: undefined }, maxDate))
  assert.ok(!canStart({ ...spec, target: 2, rules: undefined }, maxDate))
})

test('Общие даты защищают черновик, публикацию, вступление и отметки от выхода за границы', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day(0))
    const act = (body: unknown, offset = 0) => execute(db, day(offset), 'personal', body)
    const draft = (input: unknown) => ({ type: 'draft', spec: input })
    for (const end of [day(-1), day(1), '2026-02-29', 'bad', '2200-01-01']) {
      await assert.rejects(act(draft({ ...spec, rules: { end, onMiss: 'keep' } })), Invalid)
    }
    await assert.rejects(act(draft({ ...spec, rules: { onMiss: 'erase' } })), Invalid)
    await assert.rejects(act(draft({ ...spec, rules: { onMiss: 'keep', system: true } })), Invalid)
    await assert.rejects(act(draft({ ...spec, target: 1 })), Invalid)
    const { createdId: id } = await act(draft(spec))
    const publish = { type: 'publishPublic', id, version: 1 }
    await assert.rejects(act(publish, 5), Invalid)
    const revised = await act({ ...draft({ ...spec, target: 2 }), previous: { id, version: 1 } })
    assert.deepEqual(revised.challenges[0].rules, spec.rules)
    const published = await act({ ...publish, version: 2 }, 1)
    assert.equal(published.publicChallenges[0].plan.date, day(0))
    assert.deepEqual(published.publicChallenges[0].rules, spec.rules)
    const join = { type: 'joinPublic', challenge: id }
    await assert.rejects(act(join, 6), Invalid)
    const [item] = (await act(join, 5)).items
    assert.equal(item.date, day(5))
    assert.deepEqual(item.rules, spec.rules)
    assert.ok(!scheduled(item, day(4)))
    assert.ok(scheduled(item, day(6)))
    assert.ok(!scheduled(item, day(7)))
    assert.equal(lastChallengeDay(item), day(6))
    assert.ok(periodEnded(item, day(7)))
    const mark = (d: number) => ({ type: 'mark', done: true, id: item.id, date: day(d) })
    await assert.rejects(act(mark(4), 5), Invalid)
    await assert.rejects(act(mark(6), 5), Invalid)
    await assert.rejects(act(mark(7), 7), Invalid)
    await act(mark(5), 5)
    await initialize(db, day(7))
    const result = await act(mark(6), 7)
    assert.ok(finished(result.items[0]))
    assert.equal(summary(result.items).total, 12)
    assert.equal((await act(join, 7)).items.length, 1)
  } finally {
    await db.close()
  }
})

test('Разовое событие общей датой не сдвигается при позднем вступлении и не висит в просроченных', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day(0))
    const act = (body: unknown, d = 0) => execute(db, day(d), 'personal', body)
    const event: ChallengeSpec = {
      ...spec,
      plan: { ...spec.plan, kind: 'task', date: day(2), days: [] },
      target: 1,
      rules: { end: day(2), onMiss: 'keep' },
    }
    await assert.rejects(
      act({ type: 'draft', spec: { ...event, rules: { end: day(3), onMiss: 'keep' } } }),
      Invalid,
    )
    const id = (await act({ type: 'draft', spec: event })).createdId
    await act({ type: 'publish', id, version: 1 })
    const join = { type: 'join', challenge: id }
    await assert.rejects(act(join, 3), Invalid)
    const [i] = (await act(join, 2)).items
    assert.equal(i.date, day(2))
    assert.ok(!overdue(i, day(3)))
    assert.ok(!scheduled(i, day(3)))
    assert.ok(scheduled(i, day(2)))
  } finally {
    await db.close()
  }
})

test('Шаг за пропуск снимается только после полуночи. Опыт, выходные и завершённая цель защищены', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day(0))
    const act = (body: unknown, d = 0, key?: string) => execute(db, day(d), 'personal', body, key)
    const c: ChallengeSpec = {
      ...spec,
      plan: { ...spec.plan, days: [1, 2, 3, 4, 5] },
      rules: { onMiss: 'stepBack' },
    }
    const id = (await act({ type: 'draft', spec: c })).createdId
    await act({ type: 'publish', id, version: 1 })
    const [i] = (await act({ type: 'join', challenge: id })).items
    const mark = (n: number, done = true) => ({ type: 'mark', id: i.id, date: day(n), done })
    await act(mark(0))
    const two = (await act(mark(1), 1)).items[0]
    assert.equal(goalProgress(two, day(2), day(2)), 2)
    assert.equal(goalProgress(two, day(3), day(3)), 1)
    assert.equal(goalProgress(two, day(9), day(9)), 0)
    const friday = (await act(mark(3), 3)).items[0]
    assert.ok(!finished(friday))
    assert.equal(goalProgress(friday, day(6), day(6)), 2)
    assert.equal(summary([friday]).total, 18)
    const key = 'f'.repeat(32)
    const won = (await act(mark(6), 6, key)).items[0]
    assert.ok(finished(won))
    assert.equal(goalProgress(won, day(18), day(18)), 3)
    assert.ok(!scheduled(won, day(7)))
    await assert.rejects(act(mark(7), 7), Invalid)
    const undo = (await act(mark(6, false), 7)).items[0]
    assert.equal(goalProgress(undo, day(7), day(7)), 1)
    assert.ok(!finished(undo))
    assert.equal((await act(mark(6), 7, key)).items[0].log.length, 3)
    const fixed = (await act(mark(2), 7)).items[0]
    assert.ok(finished(fixed))
    assert.equal(summary([fixed]).total, 24)
  } finally {
    await db.close()
  }
})

test('Архив и дни вне расписания ничего не отнимают. После конца периода счёт сохраняется', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day(0))
    const id = (await execute(db, day(0), 'personal', { type: 'draft', spec })).createdId
    await execute(db, day(0), 'personal', { type: 'publishPublic', id, version: 1 })
    const ticket = await issue(db, ['http://192.168.1.2:4317/'], { name: 'Лена' })
    const session = await login(db, { token: new URL(ticket.links[0]).hash.slice(8) })
    const act = (body: unknown, d: number) =>
      execute(db, day(d), authorize('Bearer ' + session.token, session.owner), body)
    const [i] = (await act({ type: 'joinPublic', challenge: id }, 0)).items
    const mark = (n: number) => ({ type: 'mark', date: day(n), id: i.id, done: true })
    await act(mark(0), 0)
    const change = { type: 'setParticipation', id: i.id, active: false, version: 1 }
    await act(change, 1)
    await act({ ...change, active: true, version: 2 }, 5)
    const [after] = (await act(mark(5), 5)).items
    assert.equal(goalProgress(after, day(6), day(6)), 2)
    assert.equal(goalProgress(after, day(70), day(70)), 1)
    assert.equal(summary([after]).total, 12)
  } finally {
    await db.close()
  }
})
