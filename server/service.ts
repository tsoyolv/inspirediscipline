import { z } from 'zod'
import { createHash, randomUUID } from 'node:crypto'
import {
  areas,
  catalog,
  daily,
  EditConflict,
  entryOn,
  finished,
  firstDay,
  maxDate,
  minDate,
  overdue,
  scheduleAt,
  scheduled,
  startChallenge,
  symbols,
  type Action,
  type Entry,
  type Item,
  type LocalChallenge,
  type PreviousSchedule,
  type Space,
  type State,
  type StateResponse,
} from '../shared/model.js'
import { insert, type Database, type Query } from './db.js'

export class Invalid extends Error {}
const text = (max: number) => z.string().trim().min(1).max(max)
const date = z.iso.date({ abort: true }).refine((d) => d >= minDate && d <= maxDate)
const plan = z
  .object({
    title: text(96),
    kind: z.enum(['task', 'habit']),
    icon: z.enum(symbols),
    area: z.enum(Object.keys(areas) as [keyof typeof areas]),
    points: z.union([z.literal(3), z.literal(6), z.literal(9)]),
    days: z.array(z.number().int().min(1).max(7)).max(7),
    date,
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/),
  })
  .refine((p) =>
    p.kind === 'habit'
      ? p.days.length > 0 && p.days.length === new Set(p.days).size && firstDay(p, p.date) <= maxDate
      : p.days.length === 0,
  )
const id = z.uuid()
const version = z.number().int().positive()
const spec = z
  .object({
    plan,
    description: z.string().trim().max(360),
    target: z.number().int().min(1).max(365),
  })
  .refine((c) => c.plan.kind === 'habit' || c.target === 1)
const schema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create'),
    plan,
    source: z.strictObject({ post: z.uuid().toLowerCase(), shareStart: z.boolean() }).optional(),
  }),
  z.strictObject({ type: z.literal('setStartSharing'), id, shareStart: z.boolean() }),
  z.object({ type: z.literal('edit'), id, version, plan }),
  z.object({ type: z.literal('moveToToday'), id, date }),
  z.object({ type: z.literal('archive'), id, archived: z.boolean() }),
  z.object({ type: z.literal('mark'), id, date, done: z.boolean() }),
  z.strictObject({
    type: z.literal('shareAchievement'),
    id,
    version,
    count: z.number().int().positive(),
  }),
  z.object({ type: z.literal('draft'), spec, previous: z.object({ id, version }).optional() }),
  z.object({ type: z.literal('publish'), id, version }),
  z.object({ type: z.literal('join'), challenge: text(60) }),
  z.object({ type: z.literal('rename'), name: text(32), previous: text(32) }),
])

async function read(q: Query, space: Space, today: string): Promise<State> {
  const [{ name }] = await q<{ name: string }>('SELECT name FROM yd_profiles WHERE id=$1 FOR UPDATE', [
    space,
  ])
  const items = await q<Item>(
    `SELECT id, version, title, kind, icon, area, points, days, start_day::text AS date,
    at_time AS time, challenge, target, archived,
    CASE WHEN ins.post IS NOT NULL THEN
      json_build_object('post',ins.post,'shareStart',ins.share_start) END AS inspiration
    FROM yd_items LEFT JOIN yd_inspirations ins ON ins.item=yd_items.id AND ins.member=yd_items.owner
    WHERE owner=$1 ORDER BY seq`,
    [space],
  )
  // Keep the per-item logs chronological. Reading the tail backwards gives
  // newest marks first within each day, with the original item order for legacy ties.
  const entries = await q<Entry & { item: string }>(
    `SELECT item, day::text AS date, e.points, e.area FROM yd_entries e
    JOIN yd_items i ON i.id=e.item WHERE i.owner=$1
    ORDER BY e.day, e.marked_seq NULLS FIRST, i.seq DESC`,
    [space],
  )
  const index = new Map(items.map((item) => [item.id, item]))
  for (const item of items) {
    if (!item.inspiration) delete item.inspiration
    item.log = []
    item.previous = []
  }
  for (const { item, ...entry } of entries) index.get(item)!.log.push(entry)
  const recent = entries
    .slice(-8)
    .reverse()
    .map(({ item, date, points }) => ({
      id: item,
      title: index.get(item)!.title,
      date,
      points,
    }))
  const history = await q<PreviousSchedule & { item: string }>(
    `SELECT item, h.changed_on::text AS until, h.start_day::text AS date, h.at_time AS time,
      h.days,h.area,h.points,h.archived FROM yd_schedule_history h
      JOIN yd_items i ON i.id=h.item WHERE i.owner=$1 ORDER BY h.changed_on,h.seq`,
    [space],
  )
  for (const { item, ...rule } of history) index.get(item)!.previous.push(rule)
  const challenges = await q<LocalChallenge>(
    'SELECT id, plan, description, target, published, version FROM yd_challenges WHERE owner=$1 ORDER BY seq DESC',
    [space],
  )
  return { today, name, space, items, recent, challenges }
}

async function rememberSchedule(q: Query, item: Item, today: string) {
  // Multiple edits today share the same historical boundary for a habit.
  // A task keeps every move, even if rescheduled twice in one day.
  if (item.kind === 'habit' && item.previous.at(-1)?.until === today) return
  await q(
    `INSERT INTO yd_schedule_history (item, changed_on, start_day, at_time, days, points, area, archived)
    SELECT id, $2, start_day, at_time, days, points, area, archived FROM yd_items WHERE id=$1`,
    [item.id, today],
  )
}

async function apply(q: Query, s: State, a: Action) {
  if (a.type === 'rename') {
    if (s.name !== a.previous) throw new EditConflict('Имя уже изменили. Ваш вариант остался в поле.', s)
    await q('UPDATE yd_profiles SET name=$1 WHERE id=$2', [a.name, s.space])
    return
  }
  if (a.type === 'create') {
    const source = a.source
    if (!source) return { createdId: await insert(q, s.space, a.plan) }
    if (s.space === 'demo' || a.plan.kind !== 'habit')
      throw new Invalid('По примеру участника можно создать личную привычку.')
    const [post] = await q<{ author: string }>('SELECT author FROM yd_posts WHERE id=$1 FOR SHARE', [
      source.post,
    ])
    if (post?.author === s.space) throw new Invalid('Выберите запись другого участника.')
    if (s.items.some((i) => i.inspiration?.post === source.post))
      throw new EditConflict(
        'У вас уже есть привычка по этой записи. Закройте форму и откройте её из ленты.',
        s,
      )
    const createdId = await insert(q, s.space, a.plan)
    // The author may have withdrawn their post while the reader was editing.
    if (post)
      await q('INSERT INTO yd_inspirations (item,post,member,share_start) VALUES ($1,$2,$3,$4)', [
        createdId,
        source.post,
        s.space,
        source.shareStart,
      ])
    return { createdId }
  }
  if (a.type === 'draft') {
    const { plan, description, target } = a.spec
    if (!a.previous) {
      const createdId = randomUUID()
      await q('INSERT INTO yd_challenges (id,owner,plan,description,target) VALUES ($1,$2,$3,$4,$5)', [
        createdId,
        s.space,
        JSON.stringify(plan),
        description,
        target,
      ])
      return { createdId }
    }
    const saved = await q(
      `UPDATE yd_challenges SET plan=$1, description=$2, target=$3, version=version+1
      WHERE id=$4 AND owner=$5 AND version=$6 AND NOT published RETURNING id`,
      [JSON.stringify(plan), description, target, a.previous.id, s.space, a.previous.version],
    )
    if (!saved.length) throw new Invalid('Черновик уже изменён или опубликован. Откройте его заново.')
    return
  }
  if (a.type === 'publish') {
    const published = await q(
      `UPDATE yd_challenges SET published=true, version=version+1
      WHERE id=$1 AND owner=$2 AND version=$3 AND NOT published RETURNING id`,
      [a.id, s.space, a.version],
    )
    if (!published.length) throw new Invalid('Черновик изменился. Обновите список перед публикацией.')
    return
  }
  if (a.type === 'join') {
    if (s.items.some((item) => item.challenge === a.challenge)) return
    const custom = s.challenges.find((c) => c.id === a.challenge && c.published)
    if (custom) {
      await insert(q, s.space, startChallenge(custom.plan, s.today), custom.id, custom.target)
      return
    }
    const c = catalog.find((c) => c.id === a.challenge)
    if (!c) throw new Invalid('Челлендж не найден')
    await insert(
      q,
      s.space,
      { ...c, kind: 'habit', time: '', date: s.today, days: daily },
      c.id,
      c.target,
    )
    return
  }
  const i = s.items.find((item) => item.id === a.id)
  if (!i) throw new Invalid('Дело не найдено')
  if (a.type === 'setStartSharing') {
    const updated = await q(
      'UPDATE yd_inspirations SET share_start=$3 WHERE item=$1 AND member=$2 RETURNING item',
      [i.id, s.space, a.shareStart],
    )
    if (!updated.length) throw new Invalid('Запись недоступна. Ваш старт виден только вам.')
    return
  }
  if (a.type === 'shareAchievement') {
    if (s.space === 'demo' || i.kind !== 'habit' || i.challenge || i.archived)
      throw new Invalid('Поделиться можно только результатом активной личной привычки.')
    // Match exactly what the owner reviewed, even if another tab has edited the plan.
    if (a.version !== i.version || a.count !== i.log.length)
      throw new Invalid('Привычка изменилась. Откройте её заново и проверьте публикацию.')
    const added = await q(
      `INSERT INTO yd_posts (id,author,item,total,title,icon,published) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (item,total) DO NOTHING RETURNING id`,
      [randomUUID(), s.space, i.id, i.log.length, i.title, i.icon, s.today],
    )
    if (!added.length)
      throw new Invalid(
        'Этот результат уже опубликован. Его можно найти в сообществе в разделе «Мои записи».',
      )
    return
  }
  if (a.type === 'mark') {
    if (a.date > s.today) throw new Invalid('Отметка доступна только за сегодня и прошлые дни')
    const entry = entryOn(i, a.date)
    if (Boolean(entry) === a.done) return { markDelta: 0 }
    if (i.archived) throw new Invalid('Сначала верните дело из архива')
    if (entry) {
      await q('DELETE FROM yd_entries WHERE item=$1 AND day=$2', [i.id, a.date])
      return { markDelta: -entry.points }
    }
    if (!scheduled(i, a.date) || (i.challenge && finished(i))) {
      throw new Invalid('Это дело не запланировано на выбранный день')
    }
    const rule = scheduleAt(i, a.date)
    await q('INSERT INTO yd_entries (item,day,points,area) VALUES ($1,$2,$3,$4)', [
      i.id,
      a.date,
      rule.points,
      rule.area,
    ])
    return { markDelta: rule.points }
  }
  if (i.challenge) throw new Invalid('Условия челленджа закреплены')
  if (a.type === 'moveToToday') {
    if (i.date !== a.date || !overdue(i, s.today))
      throw new Invalid('Срок или состояние задачи изменились. Обновите план.')
    await rememberSchedule(q, i, s.today)
    await q('UPDATE yd_items SET start_day=$2, version=version+1 WHERE id=$1', [i.id, s.today])
    return
  }
  if (a.type === 'archive') {
    if (i.archived === a.archived) return
    if (i.kind === 'habit') await rememberSchedule(q, i, s.today)
    await q('UPDATE yd_items SET archived=$1, version=version+1 WHERE id=$2', [a.archived, i.id])
    return
  }
  const p = a.plan
  // read() holds the profile lock until the edit and its schedule history commit.
  if (i.archived) throw new EditConflict('Дело уже в архиве. Сначала верните его в план.', s)
  if (a.version !== i.version)
    throw new EditConflict('Дело уже изменили. Ваши правки остались в форме.', s)
  if (p.kind !== i.kind || (i.kind === 'task' && i.log.length && i.date !== p.date)) {
    throw new Invalid('Для переноса выполненной задачи сначала снимите отметку')
  }
  if (
    p.date !== i.date ||
    p.time !== i.time ||
    (i.kind === 'habit' &&
      (p.days.join() !== i.days.join() || p.area !== i.area || p.points !== i.points))
  ) {
    await rememberSchedule(q, i, s.today)
  }
  await q(
    `UPDATE yd_items SET title=$2,icon=$3,area=$4,points=$5,days=$6,start_day=$7,at_time=$8,
     version=version+1 WHERE id=$1`,
    [i.id, p.title, p.icon, p.area, p.points, p.days, p.date, p.time],
  )
}

export async function execute(
  db: Database,
  today: string,
  resolveSpace: Space | ((q: Query) => Promise<Space>),
  body?: unknown,
  requestId?: unknown,
): Promise<StateResponse> {
  return db.transaction(async (q) => {
    const space = typeof resolveSpace === 'string' ? resolveSpace : await resolveSpace(q)
    const before = await read(q, space, today)
    if (body === undefined) return before
    const action = schema.safeParse(body)
    if (!action.success) {
      if (action.error.issues.some(({ path }) => path[0] === 'version' || path[0] === 'previous'))
        throw new Invalid('Форма устарела. Обновите страницу и откройте её заново.')
      throw new Invalid('Проверьте название, дату, время и дни недели')
    }
    if (requestId !== undefined) {
      if (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId))
        throw new Invalid('Некорректный идентификатор запроса')
      // Commit the receipt and the change together. Never store a second copy of the user's plan.
      const digest = createHash('sha256').update(JSON.stringify(action.data)).digest('hex')
      const saved = await q(
        'INSERT INTO yd_requests (owner,id,digest) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
        [space, requestId, digest],
      )
      if (!saved.length) {
        const [original] = await q<{ digest: string; created_item: string | null }>(
          'SELECT digest,created_item FROM yd_requests WHERE owner=$1 AND id=$2',
          [space, requestId],
        )
        if (original.digest !== digest)
          throw new Invalid(
            'Предыдущая версия уже сохранена. Откройте её в списке, чтобы внести изменения.',
          )
        return { ...before, replayed: true, createdId: original.created_item ?? undefined }
      }
    }
    const change = await apply(q, before, action.data)
    if (change?.createdId && requestId !== undefined)
      await q('UPDATE yd_requests SET created_item=$3 WHERE owner=$1 AND id=$2', [
        space,
        requestId,
        change.createdId,
      ])
    const after = change?.markDelta === 0 ? before : await read(q, space, today)
    return change ? { ...after, ...change } : after
  })
}
