import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize } from '../server/db.js'
import { execute } from '../server/service.js'
import { community } from '../server/community.js'
import { authorize, issue, login } from '../server/access.js'
import {
  daily,
  goalProgress,
  habitSeries,
  maxDate,
  minDate,
  nextPlanned,
  scheduled,
  shift,
  streak,
  summary,
  type Item,
  type Plan,
} from '../shared/model.js'
import { habitMilestone, personalRecord, practiceSummary, returnStatus } from '../shared/progress.js'

// Monday, with a year boundary in the first week.
const day = (n: number) => shift('2026-12-28', n)
const habit: Plan = {
  title: 'Читать перед сном',
  kind: 'habit',
  area: 'learning',
  icon: 'book',
  time: '',
  date: day(0),
  days: daily,
  points: 3,
}
function sample(entries: number[], other: Partial<Item> = {}): Item {
  return {
    ...habit,
    id: 'a',
    version: 1,
    archived: false,
    target: 21,
    challenge: null,
    previous: [],
    log: entries.map((n) => ({ date: day(n), points: 3, area: 'learning' })),
    ...other,
  }
}

test('Ближайший план учитывает дни недели, время, границу года, дату старта и порядок дел', () => {
  const today = day(3)
  const fri = sample([], { days: [1, 5] })
  const morning = sample([], { days: [5], time: '09:00' })
  const later = sample([], { days: [4, 5], date: day(7), time: '07:00' })
  const task = sample([], { kind: 'task', days: [], date: day(4), time: '09:00' })
  assert.equal(nextPlanned([fri], today)?.date, '2027-01-01')
  assert.equal(nextPlanned([later], today)?.date, day(10))
  assert.equal(nextPlanned([later, fri, morning, task], today)?.item, morning)
  assert.equal(nextPlanned([task, later, fri, morning], today)?.item, task)
  assert.equal(nextPlanned([fri], day(4))?.date, day(4))
  assert.equal(nextPlanned([sample([4], { days: [1, 5] })], day(4))?.date, day(7))
})

test('Ближайший план пропускает архив, старые задачи, завершённые и истёкшие челленджи и даты за пределами календаря', () => {
  const expired = sample([], { days: [1], challenge: 'closed', rules: { end: day(4), onMiss: 'keep' } })
  const completed = sample([0], { challenge: 'done', target: 1 })
  const archived = sample([], { archived: true })
  const task = sample([], { kind: 'task', days: [] })
  const done = sample([3], { kind: 'task', days: [], date: day(3) })
  assert.equal(nextPlanned([archived, expired, completed, task, done], day(3)), undefined)
  assert.equal(nextPlanned([sample([], { days: [1] })], maxDate), undefined)
  const regular = sample([0], { target: 1 })
  assert.equal(nextPlanned([regular], day(3))?.date, day(3))
})

test('Рубеж привычки определяется отметками, а опыт на выбранную дату сохраняет прежнюю сложность', () => {
  const early = Array.from({ length: 20 }, (_, n) => n)
  const item = sample([...early, 25, 30], { points: 9 })
  item.log[21].points = 9
  assert.equal(habitMilestone(item, day(24)), undefined)
  assert.equal(habitMilestone(item, day(25)), day(25))
  assert.equal(habitMilestone(item, day(30)), day(25))
  assert.equal(summary([item], day(24)).total, 60)
  assert.equal(summary([item], day(25)).total, 63)
  assert.equal(summary([item], day(30)).total, 72)
  assert.equal(practiceSummary([item], day(30)).current, 1)
  item.log.splice(3, 1)
  assert.equal(habitMilestone(item, day(30)), day(30))
  assert.equal(summary([item], day(30)).total, 69)
  item.log.pop()
  assert.equal(practiceSummary([item], day(30)).latestHabit, undefined)
})

test('Из достигших рубежа привычек видна самая недавняя, включая архив. Цель челленджа считается отдельно', () => {
  const dates = Array.from({ length: 21 }, (_, n) => n)
  const early = sample(dates)
  const later = sample(
    dates.map((n) => n + 1),
    { id: 'later', archived: true },
  )
  const task = sample([22], { kind: 'task', target: 1, days: [] })
  const challenge = sample(
    dates.map((n) => n + 3),
    { id: 'challenge', challenge: 'reading' },
  )
  assert.equal(practiceSummary([later, early], day(20)).latestHabit?.item, early)
  const current = practiceSummary([later, early, task, challenge], day(23))
  assert.deepEqual(current.latestHabit, { item: later, date: day(21) })
  assert.equal(current.challenges, 1)
  assert.equal(practiceSummary([task, challenge], day(23)).latestHabit, undefined)
})

test('Несколько дел за день дают один день практики. Разовая задача добавляет только опыт', () => {
  const task = sample([0], { kind: 'task', days: [], target: 1 })
  const event = sample([1], { kind: 'task', days: [], date: day(1), challenge: 'event', target: 1 })
  const routines = Array.from({ length: 10 }, (_, i) => sample([2], { id: String(i) }))
  const items = [task, event, ...routines]
  const p = practiceSummary(items, day(2))
  assert.equal(summary(items).total, 36)
  assert.deepEqual([...p.days], [day(1), day(2)])
  assert.equal(p.challenges, 1)
  assert.equal(p.current, 1)
  assert.equal(p.record?.count, 1)
  assert.equal(p.returns.size, 0)
  assert.deepEqual(practiceSummary([task], day(3)), practiceSummary([], day(3)))
})

test('Первое выполнение, плановые выходные, сегодняшний день и архив не создают возвращений', () => {
  const item = sample([0, 2, 4], { days: [1, 3, 5] })
  assert.equal(returnStatus(sample([]), day(8)), undefined)
  assert.equal(returnStatus(sample([6]), day(6)), undefined)
  assert.equal(streak(item, day(7)), 3)
  assert.equal(returnStatus(item, day(7)), undefined)
  assert.equal(returnStatus(item, day(8)), undefined)
  assert.equal(returnStatus(item, day(9)), 'ready')
  const later = sample([0, 2, 4, 9], { days: item.days })
  assert.equal(returnStatus(later, day(9)), 'returned')
  assert.equal(returnStatus(later, day(10)), undefined)
  assert.deepEqual([...practiceSummary([later, later], day(9)).returns], [day(9)])
  assert.equal(personalRecord(later, day(2), day(9))?.count, 2)
  const archived = practiceSummary(
    [{ ...later, previous: [{ ...later, until: day(10) }], archived: true }],
    day(10),
  )
  assert.equal(archived.resume, undefined)
  assert.equal(archived.returned, undefined)
  assert.equal(archived.current, 0)
  assert.equal(archived.record?.count, 3)
  assert.equal(archived.days.size, 4)
})

test('Возвращение в последний день сохраняет опыт при обоих правилах пропуска', () => {
  const end = day(3)
  for (const onMiss of ['keep', 'stepBack'] as const) {
    const challenge = { challenge: 'book', target: 3, rules: { onMiss, end } }
    const paused = sample([0, 1], challenge)
    assert.equal(practiceSummary([paused], end).resume, paused)
    const item = sample([0, 1, 3], challenge)
    const now = practiceSummary([item], end)
    assert.equal(now.returned, item)
    assert.equal(now.days.size, 3)
    assert.deepEqual([...now.returns], [end])
    assert.equal(goalProgress(item, end, end), onMiss === 'keep' ? 3 : 2)
    assert.equal(now.challenges, onMiss === 'keep' ? 1 : 0)
    assert.equal(summary([item]).total, 9)
    const later = practiceSummary([item], day(4))
    assert.equal(later.returned, undefined)
    assert.equal(later.resume, undefined)
    assert.deepEqual(later.returns, now.returns)
    assert.equal(later.challenges, now.challenges)
  }
})

test('Среди активных дел предлагается недавнее. Завершённые и прошлые челленджи сохраняют рекорд', () => {
  const older = sample([0, 1])
  const recent = sample([0, 1, 3])
  const closed = sample([0, 1, 2], { challenge: 'old', rules: { end: day(3), onMiss: 'keep' } })
  const finished = sample([0, 1, 2, 3], { challenge: 'done', target: 4 })
  const p = practiceSummary([older, recent, closed, finished], day(6))
  assert.equal(p.resume, recent)
  assert.equal(p.current, 0)
  assert.equal(p.challenges, 1)
  assert.equal(p.record?.item, finished)
  assert.equal(p.record?.count, 4)
  assert.equal(returnStatus(closed, day(6)), undefined)
  assert.equal(returnStatus(finished, day(6)), undefined)
  const tied = sample([0, 1, 4, 5])
  assert.equal(personalRecord(tied, day(6), day(6))?.end, day(5))
  assert.equal(streak(tied, day(6)), 2)
})

test('Рекорд следует историческому расписанию, учитывает паузу в архиве и исправления задним числом', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day(0))
    const act = (n: number, body?: unknown, key?: string) => execute(db, day(n), 'personal', body, key)
    const id = (await act(0, { type: 'create', plan: habit })).createdId!
    const mark = (n: number, done = true) => ({ type: 'mark', done, id, date: day(n) })
    await act(0, mark(0))
    await act(1, mark(1))
    await act(2, { type: 'archive', id, archived: true })
    await act(7, { type: 'archive', id, archived: false })
    const state = await act(7, {
      type: 'edit',
      id,
      version: 3,
      plan: { ...habit, days: [1, 3, 5], date: day(7), points: 9 },
    })
    assert.equal(streak(state.items[0], day(7)), 2)
    await act(7, mark(7))
    const missed = await act(11)
    assert.equal(practiceSummary(missed.items, day(11)).resume?.id, id)
    await act(11, mark(11), '9'.repeat(32))
    const retry = await act(11, mark(11), '9'.repeat(32))
    const current = practiceSummary(retry.items, day(11))
    assert.equal(current.current, 1)
    assert.equal(current.returned?.id, id)
    assert.deepEqual([...current.returns], [day(11)])
    assert.equal(current.record?.count, 3)
    assert.equal(summary(retry.items).total, 24)
    const corrected = await act(11, mark(9))
    const result = practiceSummary(corrected.items, day(11))
    assert.equal(result.returns.size, 0)
    assert.equal(result.current, 5)
    assert.equal(result.record?.count, 5)
    assert.equal(summary(corrected.items).total, 33)
    assert.deepEqual(practiceSummary((await act(11, mark(9, false))).items, day(11)), current)
    const ticket = await issue(db, ['http://192.168.1.3:4317/'], { name: 'Друг' })
    const guest = await login(db, { token: new URL(ticket.links[0]).hash.slice(8) })
    const viewer = authorize('Bearer ' + guest.token, guest.owner)
    const visible = await community(db, viewer, undefined, 'personal')
    assert.equal((await execute(db, day(11), viewer)).items.length, 0)
    for (const hidden of [habit.title, id, 'record', 'returns', 'practice', day(11)])
      assert.ok(!JSON.stringify(visible).includes(hidden))
  } finally {
    await db.close()
  }
})

test('Подсчёт серий совпадает с посуточным календарём при изменениях расписания и не требует обхода веков', () => {
  const dates = [minDate, maxDate]
  const extreme = sample([], {
    date: minDate,
    log: dates.map((date) => ({ date, area: 'learning', points: 3 })),
    previous: [{ ...habit, date: minDate, until: maxDate, archived: true }],
  })
  assert.equal(personalRecord(extreme, maxDate, maxDate)?.count, 2)
  const previous = [
    { ...habit, days: [1, 2, 3, 6], archived: false, until: day(10) },
    { ...habit, days: [3, 4], date: day(10), archived: false, until: day(36) },
    { ...habit, days: daily, archived: true, until: day(63) },
  ]
  for (let offset = 0; offset < 13; offset++) {
    const item = sample([], { previous, date: day(65), days: [1, 3, 5] })
    let active = 0,
      record = 0,
      returns = 0,
      lastMark = -1
    for (let n = 0; n < 128; n++) {
      const date = day(n)
      const due = scheduled(item, date)
      const mark = due && (n + offset) % 5 !== 0
      if (mark) {
        if (!active && lastMark >= 0) returns++
        lastMark = n
        item.log.push({ date, area: 'learning', points: 3 })
        active++
        record = Math.max(record, active)
      }
      const p = practiceSummary([item], date)
      assert.equal(p.current, active)
      assert.equal(p.record?.count ?? 0, record)
      assert.equal(p.returns.size, returns)
      assert.equal(
        [...habitSeries(item, date)].reduce((acc, r) => acc + r.count, 0),
        item.log.length,
      )
      if (due && !mark) active = 0
    }
  }
})
