export const areas = {
  health: 'Здоровье',
  learning: 'Развитие',
  work: 'Карьера',
  people: 'Отношения',
} as const
export const symbols = [
  'water',
  'sport',
  'book',
  'walk',
  'work',
  'phone',
  'moon',
  'sun',
  'music',
  'heart',
  'plant',
  'bike',
  'coffee',
  'pencil',
  'apple',
  'goal',
] as const
export const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
export const daily = [1, 2, 3, 4, 5, 6, 7]
export const minDate = '1900-01-01'
export const maxDate = '2199-12-31'
export const levelSize = 63
export type Area = keyof typeof areas
export type SymbolName = (typeof symbols)[number]
export type Space = 'demo' | 'personal'
export type Reward = 3 | 6 | 9
export interface Plan {
  title: string
  kind: 'habit' | 'task'
  icon: SymbolName
  area: Area
  points: Reward
  days: number[]
  date: string
  time: string
}
export interface Entry {
  date: string
  points: Reward
  area: Area
}
type Schedule = Pick<Plan, 'date' | 'time' | 'area' | 'points' | 'days'> & { archived: boolean }
export interface PreviousSchedule extends Schedule {
  until: string
}
export interface Item extends Plan {
  id: string
  version: number
  challenge: string | null
  target: number
  archived: boolean
  log: Entry[]
  previous: PreviousSchedule[]
}
export interface State {
  today: string
  space: Space
  name: string
  items: Item[]
  challenges: LocalChallenge[]
}
export class EditConflict extends Error {
  constructor(
    message: string,
    readonly current: State,
  ) {
    super(message)
  }
}
export interface StateResponse extends State {
  /** Points changed by this mark request only. A repeated request changes nothing. */
  markDelta?: number
  /** This particular request was committed earlier. The response is the current state. */
  replayed?: boolean
}
export interface ChallengeSpec {
  plan: Plan
  description: string
  target: number
}
export interface LocalChallenge extends ChallengeSpec {
  id: string
  published: boolean
  version: number
}
export interface Challenge extends Pick<Plan, 'title' | 'area' | 'icon' | 'points'> {
  id: string
  description: string
  target: number
}
export const catalog: Challenge[] = [
  {
    id: 'walk',
    title: '10 000 шагов',
    area: 'health',
    icon: 'walk',
    points: 9,
    description:
      'Проходите по 10 000 шагов в день. Можно разбить прогулку на несколько коротких выходов.',
    target: 14,
  },
  {
    id: 'book',
    title: 'Глава за главой',
    area: 'learning',
    icon: 'book',
    points: 6,
    description: 'Каждый день читайте одну главу книги. Выбирайте то, к чему хочется вернуться завтра.',
    target: 21,
  },
  {
    id: 'focus',
    title: 'Час без отвлечений',
    area: 'work',
    icon: 'goal',
    points: 9,
    description: 'Отключите уведомления и посвятите час одной важной задаче.',
    target: 7,
  },
  {
    id: 'heart',
    title: 'На связи',
    area: 'people',
    icon: 'heart',
    points: 3,
    description: 'Каждый день пишите или звоните одному из близких, с кем давно не общались.',
    target: 7,
  },
]
export type Action =
  | { type: 'create'; plan: Plan }
  | { type: 'edit'; id: string; version: number; plan: Plan }
  | { type: 'moveToToday'; id: string; date: string }
  | { type: 'archive'; id: string; archived: boolean }
  | { type: 'mark'; id: string; date: string; done: boolean }
  | { type: 'draft'; spec: ChallengeSpec; previous?: Pick<LocalChallenge, 'id' | 'version'> }
  | { type: 'publish'; id: string; version: number }
  | { type: 'join'; challenge: string }
  | { type: 'rename'; name: string; previous: string }

export function istanbulDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}
export function msToMidnight(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now)
  const value = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const elapsed = value('hour') * 3600 + value('minute') * 60 + value('second')
  return (86400 - elapsed) * 1000 - now.getMilliseconds()
}
export function shift(date: string, n: number) {
  const d = new Date(date)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const weekday = (date: string) => new Date(date).getUTCDay() || 7
export function firstDay(plan: Plan, from: string) {
  if (plan.kind === 'task') return plan.date
  const start = from > plan.date ? from : plan.date
  const offsets = plan.days.map((d) => (d - weekday(start) + 7) % 7)
  return shift(start, Math.min(...offsets))
}

// A draft may have been created days before it was accepted.
export function startChallenge(plan: Plan, today: string): Plan {
  return { ...plan, date: plan.date < today ? today : plan.date }
}
export const weekOf = (date: string) => daily.map((d) => shift(date, d - weekday(date)))
export const done = (item: Item, date: string) => item.log.some((e) => e.date === date)
export const progressThrough = (item: Item, date: string) =>
  item.log.filter((e) => e.date <= date).length
export const finished = (item: Item) => item.log.length >= item.target
export const overdue = (item: Item, today: string) =>
  item.kind === 'task' && !item.archived && !item.log.length && item.date < today

// The first change after a day holds the rules that were in force that day.
// Tasks have one deadline; their prior dates are informational only.
export function scheduleAt(item: Item, date: string): Schedule {
  return item.kind === 'habit' ? (item.previous.find((rule) => date < rule.until) ?? item) : item
}

function habitDue(rule: Schedule, date: string) {
  return !rule.archived && date >= rule.date && rule.days.includes(weekday(date))
}

export function scheduled(item: Item, date: string) {
  if (done(item, date)) return true
  if (item.kind === 'task') return !item.archived && date === item.date && !item.log.length
  if (item.challenge && finished(item) && date > item.log.at(-1)!.date) return false
  return habitDue(scheduleAt(item, date), date)
}
export function streak(item: Item, date: string, today = date) {
  if (item.kind === 'task' || !item.log.length) return 0
  let count = 0
  const dates = new Set(item.log.map((e) => e.date))
  let cursor =
    item.challenge && finished(item) && date > item.log.at(-1)!.date ? item.log.at(-1)!.date : date
  while (cursor >= item.log[0].date) {
    if (dates.has(cursor)) count++
    else if (cursor !== today && habitDue(scheduleAt(item, cursor), cursor)) break
    cursor = shift(cursor, -1)
  }
  return count
}
export function summary(items: Item[]) {
  const scores = { health: 0, learning: 0, work: 0, people: 0 }
  let total = 0,
    count = 0
  for (const item of items) {
    for (const e of item.log) {
      scores[e.area] += e.points
      total += e.points
      count++
    }
  }
  return { scores, total, count, level: Math.floor(total / levelSize) + 1, xp: total % levelSize }
}
