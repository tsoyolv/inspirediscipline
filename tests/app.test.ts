import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { connect, initialize, type Database } from '../server/db.js'
import { execute, Invalid } from '../server/service.js'
import {
  done,
  firstDay,
  finished,
  istanbulDate,
  scheduled,
  shift,
  streak,
  summary,
  weekOf,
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
test('Проверка формы на сервере и расписание на стыке недель', async () => {
  for (const change of [
    { days: [] },
    { days: [1, 1] },
    { title: ' ' },
    { date: '2026-02-29' },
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
  await Promise.all([act(mark), act(mark)])
  assert.equal(summary((await act()).items).total, 6)
  const edited = await act({ type: 'edit', id: i.id, plan: { ...plan, points: 9, area: 'work' } })
  assert.equal(summary(edited.items).scores.learning, 6)
  const archived = await act({ type: 'archive', id: i.id, archived: true })
  assert.equal(scheduled(archived.items[0], today), true)
  assert.equal(scheduled(archived.items[0], shift(today, 1)), false)
  await act({ type: 'archive', id: i.id, archived: false })
  const cleared = await act({ ...mark, done: false })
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
  await assert.rejects(act({ type: 'edit', id: i.id, plan }), Invalid)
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
test('Перезапуск сохраняет данные на диске', async () => {
  await act({ type: 'draft', spec: { plan, description: 'Черновик после перезапуска', target: 7 } })
  const snapshot = await act({ type: 'rename', name: 'Тест' })
  await db.close()
  db = await connect(dir)
  await initialize(db, today)
  assert.deepEqual(await act(), snapshot)
})
