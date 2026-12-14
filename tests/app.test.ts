import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { connect, initialize, insert, type Database } from '../server/db.js'
import { execute, Invalid } from '../server/service.js'
import {
  done,
  entryOn,
  EditConflict,
  firstDay,
  finished,
  istanbulDate,
  msToMidnight,
  overdue,
  progressThrough,
  scheduleAt,
  scheduled,
  shift,
  streak,
  summary,
  weekOf,
  type Item,
  type Plan,
} from '../shared/model.js'

const today = '2026-12-13'
const plan: Plan = {
  title: 'Книга',
  kind: 'habit',
  area: 'learning',
  icon: 'book',
  points: 6,
  days: [1, 3, 7],
  date: today,
  time: '15:45',
}
let db: Database
let dir: string
const act = (a?: unknown, date = today) => execute(db, date, 'personal', a)
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'discipline-test-'))
  db = await connect(dir)
  await initialize(db, today)
})
after(async () => {
  await db?.close()
  if (dir) await rm(dir, { recursive: true, force: true })
})

test('По стамбульскому времени день меняется в 21 UTC, неделя начинается с понедельника', () => {
  assert.equal(istanbulDate(new Date('2026-12-13T20:59:59Z')), today)
  assert.equal(istanbulDate(new Date('2026-12-13T21:00:00Z')), '2026-12-14')
  assert.equal(msToMidnight(new Date('2026-12-13T20:59:59.999Z')), 1)
  assert.equal(msToMidnight(new Date('2026-12-13T21:00:00Z')), 86400000)
  assert.deepEqual(
    weekOf(today),
    Array.from({ length: 7 }, (_, i) => shift(today, i - 6)),
  )
})
test('Отдельные профили, повторная инициализация не дублирует данные', async () => {
  await initialize(db, today)
  const demo = await execute(db, today, 'demo')
  assert.equal(demo.items.length, 6)
  assert.equal((await act()).items.length, 0)
  await assert.rejects(act({ type: 'mark', id: demo.items[0].id, date: today, done: false }), Invalid)
})
test('Длинная история учитывает пропуски, архив и смену расписания на каждую дату', () => {
  const date = (n: number) => shift('2024-01-01', n) // Monday
  const base = { ...plan, date: date(0), archived: false }
  const item: Item = {
    ...base,
    id: 'history',
    version: 4,
    date: date(490),
    days: [1, 4, 7],
    challenge: null,
    target: 21,
    previous: [
      { ...base, until: date(90) },
      { ...base, archived: true, until: date(365) },
      { ...base, days: [2, 4, 6], until: date(480) },
    ],
    log: [],
  }
  // Build expectations forward, independently of the backward streak calculation.
  let count = 0
  let run = 0
  const expected = []
  for (let n = 0; n < 1096; n++) {
    const days = n < 90 ? [1, 3, 7] : n >= 365 && n < 480 ? [2, 4, 6] : n >= 490 ? [1, 4, 7] : []
    const due = days.includes((n % 7) + 1)
    const marked = due && n % 61 !== 0
    if (marked) {
      item.log.push({ date: date(n), area: 'learning', points: 6 })
      count++
      run++
    }
    const open = run
    if (due && !marked) run = 0
    expected.push({ date: date(n), count, open, closed: run, marked })
  }
  for (const day of expected) {
    assert.equal(progressThrough(item, day.date), day.count, day.date)
    assert.equal(entryOn(item, day.date)?.date, day.marked ? day.date : undefined, day.date)
    assert.equal(streak(item, day.date), day.open, day.date)
    assert.equal(streak(item, day.date, date(1096)), day.closed, day.date)
  }
})
test('Проверка формы на сервере и расписание на стыке недель', async () => {
  for (const change of [
    { days: [] },
    { days: [1, 1] },
    { title: ' ' },
    { date: '2026-02-29' },
    { date: '' },
    { date: '1899-12-31' },
    { date: '2199-12-31', days: [3] },
    { date: '2200-01-01' },
    { points: 100 },
    { time: '25:00' },
  ]) {
    await assert.rejects(act({ type: 'create', plan: { ...plan, ...change } }), Invalid)
  }
  const [i] = (await act({ type: 'create', plan })).items
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => scheduled(i, shift(today, n))),
    [true, true, false, true],
  )
  await assert.rejects(act({ type: 'mark', id: i.id, date: shift(today, 1), done: true }), Invalid)
})
test('Повторная отметка из другой вкладки, изменение сложности, отмена и архив', async () => {
  const [i] = (await act()).items
  const mark = { type: 'mark', id: i.id, date: today, done: true }
  const results = await Promise.all([act(mark), act(mark)])
  assert.deepEqual(results.map((result) => result.markDelta).sort(), [0, 6])
  assert.equal((await act()).markDelta, undefined)
  assert.equal(summary((await act()).items).total, 6)
  const edited = await act({
    type: 'edit',
    id: i.id,
    version: i.version,
    plan: { ...plan, points: 9, area: 'work' },
  })
  assert.equal(summary(edited.items).scores.learning, 6)
  const archived = await act({ type: 'archive', id: i.id, archived: true })
  assert.equal(scheduled(archived.items[0], today), true)
  assert.equal(scheduled(archived.items[0], shift(today, 1)), false)
  await act({ type: 'archive', id: i.id, archived: false })
  const cleared = await act({ ...mark, done: false })
  assert.equal(cleared.markDelta, -6)
  assert.equal((await act({ ...mark, done: false })).markDelta, 0)
  assert.equal(summary(cleared.items).total, 0)
  assert.equal(done(cleared.items[0], today), false)
})
test('Задачу можно выполнить один раз только в назначенную дату', async () => {
  const i = (await act({ type: 'create', plan: { ...plan, kind: 'task', days: [] } })).items.at(-1)!
  await act({ type: 'mark', id: i.id, date: today, done: true })
  await assert.rejects(
    act({ type: 'mark', id: i.id, date: shift(today, 1), done: true }, shift(today, 1)),
    Invalid,
  )
})
test('Челлендж появляется один раз, уровень растёт, после последнего дня доступна отмена', async () => {
  const join = { type: 'join', challenge: 'focus' }
  await act(join)
  const joined = await act(join)
  assert.equal(joined.items.filter((i) => i.challenge).length, 1)
  const i = joined.items.at(-1)!
  for (let n = 0; n < 7; n++) {
    const date = shift(today, n)
    await act({ type: 'mark', date, done: true, id: i.id }, date)
  }
  const current = (await act()).items.at(-1)!
  assert.ok(finished(current))
  assert.equal(streak(current, shift(today, 7)), 7)
  assert.equal(summary([current]).level, 2)
  assert.ok(!scheduled(current, shift(today, 7)))
  const undone = await act(
    { type: 'mark', date: shift(today, 6), done: false, id: i.id },
    shift(today, 7),
  )
  assert.ok(scheduled(undone.items.at(-1)!, shift(today, 7)))
})
test('После 21 выполнения привычку можно продолжить или снять отметку. Пропущенный день сбрасывает серию', async () => {
  const { id } = (
    await act({ type: 'create', plan: { ...plan, days: [1, 2, 3, 4, 5, 6, 7] } })
  ).items.at(-1)!
  for (let n = 0; n < 21; n++) {
    const date = shift(today, n)
    await act({ type: 'mark', date, done: true, id }, date)
  }
  const i = (await act()).items.at(-1)!
  assert.ok(finished(i))
  assert.ok(scheduled(i, shift(today, 21)))
  assert.equal(streak(i, shift(today, 21)), 21)
  assert.equal(streak(i, shift(today, 22)), 0)
  const undo = await act({ type: 'mark', id, date: shift(today, 19), done: false }, shift(today, 20))
  assert.ok(!finished(undo.items.at(-1)!))
  assert.equal(streak(undo.items.at(-1)!, shift(today, 20)), 1)
})
test('Черновик можно изменить только в своём профиле и до публикации', async () => {
  const spec = { plan, description: ' Прочесть главу ', target: 2 }
  const before = await act()
  for (const target of [0, 1.3, 366]) {
    await assert.rejects(act({ type: 'draft', spec: { ...spec, target } }), Invalid)
  }
  const initial = await act({ type: 'draft', spec })
  const draft = initial.challenges[0]
  assert.equal(draft.published, false)
  assert.equal(draft.description, 'Прочесть главу')
  assert.deepEqual(initial.items, before.items)
  const publish = { type: 'publish', id: draft.id, version: draft.version }
  const edit = {
    type: 'draft',
    previous: draft,
    spec: { ...spec, plan: { ...plan, title: 'Одна глава', days: [1, 3] } },
  }
  const join = { type: 'join', challenge: draft.id }
  await assert.rejects(act(join), Invalid)
  await assert.rejects(execute(db, today, 'demo', edit), Invalid)
  await assert.rejects(execute(db, today, 'demo', publish), Invalid)
  const revised = (await act(edit)).challenges[0]
  await assert.rejects(act(edit), Invalid)
  await assert.rejects(act(publish), Invalid)
  const published = await act({ ...publish, version: revised.version })
  assert.ok(published.challenges[0].published)
  assert.deepEqual(published.items, before.items)
  await assert.rejects(act({ ...edit, previous: published.challenges[0] }), Invalid)
  await assert.rejects(execute(db, today, 'demo', join), Invalid)
  await Promise.all([act(join), act(join)])
  const joined = (await act()).items.filter((i) => i.challenge === draft.id)
  assert.equal(joined.length, 1)
  const [i] = joined
  assert.equal(i.title, 'Одна глава')
  assert.equal(i.time, '15:45')
  assert.equal(i.target, 2)
  assert.equal(firstDay(i, today), shift(today, 1))
  const mark = { type: 'mark', done: true, id: i.id }
  await assert.rejects(act({ ...mark, date: today }), Invalid)
  await assert.rejects(act({ type: 'edit', id: i.id, version: i.version, plan }), Invalid)
  for (const n of [1, 3]) {
    const date = shift(today, n)
    await act({ ...mark, date }, date)
  }
  const finishedItem = (await act()).items.find((item) => item.id === i.id)!
  assert.ok(finished(finishedItem))
  assert.ok(!scheduled(finishedItem, shift(today, 8)))
  assert.equal(summary([finishedItem]).total, 12)
})
test('Разовая задача в челлендже начинается не раньше дня принятия и приносит очки только один раз', async () => {
  const spec = { plan: { ...plan, kind: 'task', days: [] }, description: '', target: 1 }
  await assert.rejects(act({ type: 'draft', spec: { ...spec, target: 2 } }), Invalid)
  const draft = (await act({ type: 'draft', spec })).challenges[0]
  await act({ type: 'publish', id: draft.id, version: draft.version })
  const date = shift(today, 2)
  const i = (await act({ type: 'join', challenge: draft.id }, date)).items.at(-1)!
  assert.equal(i.kind, 'task')
  assert.equal(i.date, date)
  assert.equal(i.time, plan.time)
  const mark = { type: 'mark', id: i.id, done: true, date }
  await act(mark, date)
  const complete = (await act(mark, date)).items.at(-1)!
  assert.ok(finished(complete))
  assert.equal(summary([complete]).total, 6)
  assert.ok(!scheduled(complete, shift(date, 1)))
  const reopened = (await act({ ...mark, done: false }, date)).items.at(-1)!
  assert.ok(!finished(reopened))
  assert.equal(summary([reopened]).total, 0)
})
test('Новые дни, время и очки не переписывают пропуски и старые начисления', async () => {
  const { id, version } = (await act({ type: 'create', plan })).items.at(-1)!
  const d = (offset: number) => shift(today, offset)
  const mark = (offset: number) => ({ type: 'mark', done: true, id, date: d(offset) })
  await act(mark(0))
  const revised = { ...plan, date: d(4), days: [2, 4], time: '17:10', points: 9, area: 'health' }
  const first = (await act({ type: 'edit', id, version, plan: revised }, d(4))).items.at(-1)!
  const edited = (
    await act({ type: 'edit', id, version: first.version, plan: { ...revised, days: [2, 4, 5] } }, d(4))
  ).items.at(-1)!
  assert.equal(edited.previous.length, 1)
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((n) => scheduled(edited, d(n))),
    [true, true, false, true, true, true, false],
  )
  assert.equal(scheduleAt(edited, d(1)).time, plan.time)
  assert.equal(scheduleAt(edited, d(4)).time, revised.time)
  await assert.rejects(act(mark(2), d(4)), Invalid)
  await act(mark(1), d(4))
  const missed = (await act(mark(4), d(4))).items.at(-1)!
  assert.equal(streak(missed, d(4)), 1)
  assert.equal(streak(missed, d(2)), 2)
  assert.equal(streak(missed, d(3), d(4)), 0)
  assert.equal(streak(missed, d(3), d(3)), 2)
  const recovered = (await act(mark(3), d(4))).items.at(-1)!
  assert.equal(streak(recovered, d(4)), 4)
  assert.deepEqual(summary([recovered]).scores, { health: 9, learning: 18, people: 0, work: 0 })
  const undone = (await act({ ...mark(3), done: false }, d(4))).items.at(-1)!
  assert.equal(streak(undone, d(4)), 1)
  assert.equal(scheduled(undone, d(3)), true)
  const archived = (await act({ type: 'archive', id, archived: true }, d(5))).items.at(-1)!
  assert.ok(scheduled(archived, d(3)))
  await assert.rejects(act(mark(3), d(5)), Invalid)
  const restored = (await act({ type: 'archive', id, archived: false }, d(8))).items.at(-1)!
  assert.ok(!scheduled(restored, d(5)))
  assert.ok(scheduled(restored, d(9)))
  assert.equal(streak(restored, d(9)), 1)
})
test('Перенос сохраняет старые сроки и не затирает изменения другой вкладки', async () => {
  const task = { ...plan, kind: 'task', days: [] }
  const { id, version } = (await act({ type: 'create', plan: task })).items.at(-1)!
  const tomorrow = shift(today, 1)
  const move = { type: 'moveToToday', id, date: today }
  await assert.rejects(act(move), Invalid)
  const changed = { ...task, title: 'Новое название', time: '19:00' }
  const updated = (await act({ type: 'edit', id, version, plan: changed }, tomorrow)).items.at(-1)!
  const moved = (await act(move, tomorrow)).items.at(-1)!
  await assert.rejects(
    act({ type: 'edit', id, version: updated.version, plan: changed }, tomorrow),
    EditConflict,
  )
  assert.equal(moved.title, changed.title)
  assert.equal(moved.date, tomorrow)
  assert.equal(moved.time, changed.time)
  assert.deepEqual(
    moved.previous.map((r) => [r.date, r.time]),
    [
      [today, plan.time],
      [today, changed.time],
    ],
  )
  assert.ok(!scheduled(moved, today))
  assert.ok(!overdue(moved, tomorrow))
  await assert.rejects(act(move, shift(today, 2)), Invalid)
  await assert.rejects(act({ type: 'mark', id, date: today, done: true }, tomorrow), Invalid)
  const completed = (await act({ type: 'mark', id, date: tomorrow, done: true }, tomorrow)).items.at(-1)!
  assert.equal(summary([completed]).count, 1)
  assert.deepEqual(completed.previous, moved.previous)
  await assert.rejects(act({ ...move, date: tomorrow }, shift(today, 2)), Invalid)
})
test('Просроченная задача челленджа сохраняет закреплённый срок', async () => {
  const spec = { plan: { ...plan, kind: 'task', days: [] }, target: 1, description: 'Сдать отчёт' }
  const draft = (await act({ type: 'draft', spec })).challenges[0]
  await act({ type: 'publish', id: draft.id, version: draft.version })
  const joined = (await act({ type: 'join', challenge: draft.id })).items.at(-1)!
  const tomorrow = shift(today, 1)
  assert.ok(overdue(joined, tomorrow))
  await assert.rejects(act({ type: 'moveToToday', id: joined.id, date: today }, tomorrow), Invalid)
  const completed = (
    await act({ type: 'mark', id: joined.id, date: today, done: true }, tomorrow)
  ).items.at(-1)!
  assert.ok(!overdue(completed, tomorrow))
  assert.ok(finished(completed))
  assert.equal(completed.log[0].date, today)
})
test('Перезапуск сохраняет данные на диске', async () => {
  await act({ type: 'draft', spec: { plan, description: 'Черновик после перезапуска', target: 7 } })
  const snapshot = await act({ type: 'rename', previous: (await act()).name, name: 'Тест' })
  await db.close()
  db = await connect(dir)
  await initialize(db, today)
  assert.deepEqual(await act(), snapshot)
})

test('Отметки внутри дня идут от новых к старым, повтор запроса не меняет порядок', async () => {
  const history = await connect('memory://')
  try {
    await initialize(history, today)
    const yesterday = shift(today, -1)
    const ids: string[] = []
    await history.transaction(async (q) => {
      for (let n = 0; n < 5; n++) {
        const id = await insert(q, 'personal', {
          ...plan,
          title: 'Книга ' + n,
          date: yesterday,
          days: [6, 7],
        })
        ids.push(id)
        // Legacy rows have dates but no order within a day.
        if (n < 2)
          await q('INSERT INTO yd_entries (item,day,points,area,marked_seq) VALUES ($1,$2,6,$3,NULL)', [
            id,
            today,
            plan.area,
          ])
      }
    })
    const mark = (n: number, done = true, date = today, key?: string) =>
      execute(history, today, 'personal', { type: 'mark', id: ids[n], date, done }, key)
    const order = async () =>
      (await execute(history, today, 'personal')).recent.map((e) => [ids.indexOf(e.id), e.date])
    const key = '2'.repeat(32)
    await mark(3, true, today, key)
    await mark(2)
    await mark(4, true, yesterday)
    const initial = [
      [2, today],
      [3, today],
      [0, today],
      [1, today],
      [4, yesterday],
    ]
    assert.deepEqual(await order(), initial)
    assert.equal((await mark(3)).markDelta, 0)
    await initialize(history, today)
    assert.deepEqual(await order(), initial)
    await mark(3, false)
    assert.ok((await mark(3, true, today, key)).replayed)
    assert.deepEqual(await order(), [initial[0], ...initial.slice(2)])
    const restored = await mark(3)
    assert.deepEqual(await order(), [initial[1], initial[0], ...initial.slice(2)])
    assert.equal(summary(restored.items).total, 30)
    assert.deepEqual(restored.recent[0], { id: ids[3], title: 'Книга 3', date: today, points: 6 })
  } finally {
    await history.close()
  }
})

test('Повтор запроса после обрыва связи не создаёт копию и не затирает более поздние изменения', async () => {
  const key = 'a'.repeat(32)
  const create = { type: 'create', plan: { ...plan, title: 'Вечерняя прогулка' } }
  const send = () => execute(db, today, 'personal', create, key)
  const count = (await act()).items.length
  await assert.rejects(execute(db, today, 'personal', create, 'abc'), Invalid)
  // A transaction that failed after reservation must leave the key available.
  await assert.rejects(
    execute(db, today, 'personal', { type: 'join', challenge: 'missing' }, key),
    Invalid,
  )
  const pair = await Promise.all([send(), send()])
  assert.equal(pair.filter((r) => r.replayed).length, 1)
  assert.ok(pair.every((r) => r.items.length === count + 1))
  const { id, version } = pair[0].items.at(-1)!
  assert.ok(pair.every((r) => r.createdId === id))
  const edit = { type: 'edit', id, version, plan: { ...plan, title: 'Прогулка в парке' } }
  await act(edit)
  await assert.rejects(execute(db, today, 'personal', edit, key), Invalid)
  assert.ok(!(await execute(db, today, 'demo', create, key)).replayed)
  const mark = { type: 'mark', id, date: today, done: true }
  const markKey = 'b'.repeat(32)
  await execute(db, today, 'personal', mark, markKey)
  await act({ ...mark, done: false })
  await db.close()
  db = await connect(dir)
  await initialize(db, today)
  const after = await send()
  assert.ok(after.replayed)
  assert.equal(after.items.length, count + 1)
  assert.equal(after.items.at(-1)!.title, edit.plan.title)
  const delayed = await execute(db, today, 'personal', mark, markKey)
  assert.ok(delayed.replayed)
  assert.equal(delayed.items.at(-1)!.log.length, 0)
  const separate = await execute(db, today, 'personal', create, 'c'.repeat(32))
  assert.equal(separate.items.length, count + 2)
  assert.equal(separate.createdId, separate.items.at(-1)!.id)
  assert.notEqual(separate.createdId, id)
  assert.equal((await send()).createdId, id)
})

test('Повтор сохранения черновика указывает на исходную карточку среди одноимённых', async () => {
  const draft = { type: 'draft', spec: { plan, description: 'Вечером', target: 7 } }
  const send = () => execute(db, today, 'personal', draft, 'd'.repeat(32))
  const first = await send()
  assert.equal(first.createdId, first.challenges[0].id)
  const second = await act(draft)
  assert.notEqual(second.createdId, first.createdId)
  const retry = await send()
  assert.ok(retry.replayed)
  assert.equal(retry.createdId, first.createdId)
  assert.deepEqual(retry.challenges, second.challenges)
})

test('Две формы не перезаписывают друг друга, отметки не мешают править дело', async () => {
  const { id, version } = (await act({ type: 'create', plan })).items.at(-1)!
  await act({ type: 'mark', id, date: today, done: true })
  const update = { type: 'edit', id, version, plan: { ...plan, title: 'Из первой вкладки' } }
  await assert.rejects(act({ type: 'edit', id, plan }), /Обновите страницу/)
  await assert.rejects(act({ type: 'rename', name: 'Имя' }), /Обновите страницу/)
  const responses = await Promise.allSettled([
    act(update),
    act({ ...update, plan: { ...plan, title: 'Из другой вкладки', time: '10:00' } }),
  ])
  assert.equal(responses.filter((r) => r.status === 'fulfilled').length, 1)
  const rejected = responses.find((r) => r.status === 'rejected')
  assert.ok(rejected?.reason instanceof EditConflict)
  const actual = await act()
  assert.deepEqual(rejected.reason.current, actual)
  const item = actual.items.at(-1)!
  assert.equal(item.version, version + 1)
  assert.equal(item.log.length, 1)
  const old = { ...update, version: item.version }
  await act({ type: 'archive', id, archived: true })
  await assert.rejects(act(old), EditConflict)
  await act({ type: 'archive', id, archived: false })
  await assert.rejects(act(old), EditConflict)
  const previous = actual.name
  await act({ type: 'rename', previous, name: 'Первое имя' })
  await assert.rejects(act({ type: 'rename', previous, name: 'Второе имя' }), EditConflict)
  assert.equal((await act()).name, 'Первое имя')
})
