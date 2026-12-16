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
export const avatars = ['plant', 'sun', 'moon', 'heart', 'bike', 'book', 'coffee'] as const
export type AvatarName = (typeof avatars)[number]
export type Account = 'personal' | `user-${string}`
export type Space = 'demo' | Account
export type Profile = { id: Account; name: string }
export type Invitation = { profile: Profile; links: string[]; expires: number; id: string }
export type InviteOutcome = 'used' | 'replaced' | 'expired' | 'unknown'
export type Session = { owner: Account; token: string; expires: number }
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
  /** One-based number in the challenge's fixed list of assignments. */
  stage?: number
}
type Schedule = Pick<Plan, 'date' | 'time' | 'area' | 'points' | 'days'> & { archived: boolean }
export interface PreviousSchedule extends Schedule {
  until: string
}
export interface Inspiration {
  post: string
  shareStart: boolean
}
export interface Gratitude {
  author: Profile
  title: string
  sent: boolean
  version: number
}
export interface Item extends Plan {
  id: string
  version: number
  challenge: string | null
  target: number
  archived: boolean
  inspiration?: Inspiration & { version: number; author: Profile }
  /** Private preview, available after a week of practice or for revocation. */
  gratitude?: Gratitude
  /** Private flag for the exact total covered by an existing publication. */
  publishedResult?: true
  /** Author's private links to immutable posts, newest first. */
  publications?: { id: string; title: string; count: number }[]
  sharedChallenge?: { description: string; closed: boolean }
  rules?: ChallengeRules
  /** One entry per day, in ascending order as returned by the server. */
  log: Entry[]
  previous: PreviousSchedule[]
}
export function canShareResult(item: Item) {
  return (
    item.kind === 'habit' &&
    !item.archived &&
    !item.challenge &&
    !item.publishedResult &&
    item.log.length > 0
  )
}
export interface Welcome {
  inviter?: Profile & { avatar?: AvatarName }
  example?: { id: string; title: string; icon: SymbolName; count: number; author: Profile }
  challengeId?: string
}
export interface State {
  today: string
  space: Space
  name: string
  avatar?: AvatarName
  items: Item[]
  recent: { id: string; title: string; date: string; points: Reward }[]
  challenges: LocalChallenge[]
  publicChallenges: PublicChallenge[]
  /** Private to this viewer. Only authors with entries in the public catalog. */
  followedAuthors?: Account[]
  /** Present only while a non-demo plan has no items or drafts. */
  welcome?: Welcome
}
export class EditConflict extends Error {
  constructor(
    message: string,
    readonly current: StateResponse,
  ) {
    super(message)
  }
}
export interface StateResponse extends State {
  /** The exact item or draft created by this request, including a retry after a lost response. */
  createdId?: string
  /** Points changed by this mark request only. A repeated request changes nothing. */
  markDelta?: number
  /** This particular request was committed earlier. The response is the current state. */
  replayed?: boolean
}
export const maxStages = 12
export const stageLength = 96
export interface ChallengeRules {
  /** Inclusive shared deadline. Without it everyone starts at their own pace. */
  end?: string
  onMiss: 'keep' | 'stepBack'
  stages?: string[]
}
export interface ChallengeSpec {
  plan: Plan
  description: string
  target: number
  rules?: ChallengeRules
}
export interface LocalChallenge extends ChallengeSpec {
  id: string
  published: boolean
  audience: 'private' | 'public' | 'withdrawn'
  version: number
}
export interface PublicChallenge extends ChallengeSpec {
  id: string
  author: Profile
  participants: Profile[]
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
  | { type: 'create'; plan: Plan; source?: Inspiration }
  | { type: 'setStartSharing'; id: string; shareStart: boolean; version: number }
  | { type: 'setThanks'; id: string; post: string; version: number; sent: boolean }
  | { type: 'edit'; id: string; version: number; plan: Plan }
  | { type: 'moveToToday'; id: string; date: string }
  | { type: 'archive'; id: string; archived: boolean }
  | { type: 'mark'; id: string; date: string; done: boolean; stage?: number }
  | { type: 'shareAchievement'; id: string; version: number; count: number }
  | { type: 'draft'; spec: ChallengeSpec; previous?: Pick<LocalChallenge, 'id' | 'version'> }
  | { type: 'publish'; id: string; version: number }
  | { type: 'publishPublic'; id: string; version: number }
  | { type: 'withdrawPublic'; id: string }
  | { type: 'joinPublic'; challenge: string }
  | { type: 'setParticipation'; id: string; version: number; active: boolean }
  | { type: 'join'; challenge: string }
  | {
      type: 'rename'
      name: string
      previous: string
      avatar?: { previous: AvatarName | null; value: AvatarName | null }
    }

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
export const weekday = (date: string | number) => new Date(date).getUTCDay() || 7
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

// Count selected weekdays in [from, until) without walking a long calendar.
function slots(days: number[], from: string, until: string) {
  if (from >= until) return 0
  const length = (Date.parse(until) - Date.parse(from)) / 86400000
  const start = weekday(from)
  return (
    Math.floor(length / 7) * days.length +
    days.filter((day) => (day - start + 7) % 7 < length % 7).length
  )
}

// A new participant cannot mark days before joining, even in a shared period.
export function startWindow(c: ChallengeSpec, today: string) {
  const end = c.rules?.end ?? maxDate
  const start = c.plan.date > today ? c.plan.date : today
  const days =
    c.plan.kind === 'task'
      ? Number(start <= end && (!c.rules?.end || c.plan.date === end))
      : slots(c.plan.days, start, shift(end, 1))
  return { days, available: days >= c.target }
}

export function canStart(c: ChallengeSpec, today: string) {
  return startWindow(c, today).available
}

export function periodEnded(item: Item, today: string) {
  return !!item.rules?.end && item.rules.end < today
}

export function lastChallengeDay(item: Item) {
  const end = item.rules?.end ?? item.date
  if (item.kind === 'task') return item.date
  return shift(end, -Math.min(...item.days.map((day) => (weekday(end) - day + 7) % 7)))
}
export const weekOf = (date: string) => daily.map((d) => shift(date, d - weekday(date)))
// The first entry after the selected day also gives the count through that day.
export function progressThrough(item: Item, date: string) {
  const { log } = item
  let low = 0
  let high = log.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (log[mid].date <= date) low = mid + 1
    else high = mid
  }
  return low
}
export function entryOn(item: Item, date: string) {
  const entry = item.log[progressThrough(item, date) - 1]
  return entry?.date === date ? entry : undefined
}
export const done = (item: Item, date: string) => !!entryOn(item, date)
// A correction can reopen an earlier assignment. Never relabel later marks.
export function nextStage(item: Item) {
  const stages = item.rules?.stages
  if (!stages) return
  const completed = new Set(item.log.map((entry) => entry.stage))
  for (let stage = 1; stage <= stages.length; stage++) {
    if (!completed.has(stage)) return stage
  }
}
// A missed day can cost one step toward this goal. Personal XP and the original
// log are independent. Replay from the log so a corrected mark needs no cron job.
export function goalProgress(item: Item, date: string, today: string) {
  const through = date < today ? date : today
  if (item.rules?.onMiss !== 'stepBack') return progressThrough(item, through)
  let score = 0
  let cursor = item.date
  let index = 0
  const advance = (until: string) => {
    while (cursor < until) {
      while (item.previous[index]?.until <= cursor) index++
      const old = item.previous[index]
      const rule = old ?? item
      const stop = old && old.until <= until ? old.until : until
      if (score && !rule.archived) score = Math.max(0, score - slots(rule.days, cursor, stop))
      cursor = stop
      if (old && stop === old.until) index++
    }
  }
  for (const mark of item.log) {
    if (mark.date > through) break
    advance(mark.date)
    if (++score >= item.target) return item.target
    cursor = shift(mark.date, 1)
  }
  const until = item.rules.end && item.rules.end < through ? item.rules.end : through
  advance(until === today ? today : shift(until, 1))
  return score
}
export const finished = (item: Item) =>
  item.log.length >= item.target &&
  (item.rules?.onMiss !== 'stepBack' || goalProgress(item, maxDate, maxDate) >= item.target)
export const overdue = (item: Item, today: string) =>
  item.kind === 'task' &&
  !item.archived &&
  !item.log.length &&
  item.date < today &&
  !periodEnded(item, today)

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
  if (periodEnded(item, date)) return false
  if (item.kind === 'task') return !item.archived && date === item.date && !item.log.length
  if (item.challenge && finished(item) && date > item.log.at(-1)!.date) return false
  return habitDue(scheduleAt(item, date), date)
}

// From today onward only the current schedule applies. Match the day list:
// timed items first, then untimed ones, preserving order for equal times.
export function nextPlanned(items: Item[], today: string) {
  let next: { item: Item; date: string } | undefined
  for (const item of items) {
    if (item.archived || (item.challenge && finished(item))) continue
    if (item.kind === 'task' && (item.log.length || item.date < today)) continue
    const date = firstDay(item, done(item, today) ? shift(today, 1) : today)
    if (date > maxDate || !scheduled(item, date)) continue
    if (
      !next ||
      date < next.date ||
      (date === next.date && (item.time || '24:00') < (next.item.time || '24:00'))
    )
      next = { item, date }
  }
  return next
}
// Runs in reverse chronological order. The first run may be empty when a
// scheduled day has passed since the last mark. Older runs survive that gap.
// `first` is an index into the chronological log, including for past views.
export function* habitSeries(item: Item, date: string, today = date) {
  if (item.kind === 'task' || !item.log.length) return
  if (item.rules?.end && item.rules.end < date) date = item.rules.end
  // ISO calendar dates parse at UTC midnight. Only gaps need a schedule lookup.
  const day = 86400000
  const openDay = Date.parse(today)
  const last = item.log.at(-1)!.date
  let cursor = Date.parse(item.challenge && finished(item) && date > last ? last : date)
  // Walk the schedule changes backwards along with the entries. Skip entire
  // archived periods and dates before a start instead of testing each day.
  const rules = [...item.previous, item].map((rule, i) => ({
    from: i ? Date.parse(item.previous[i - 1].until) : -Infinity,
    start: rule.archived ? Infinity : Date.parse(rule.date),
    days: rule.days,
  }))
  let index = rules.length - 1
  let end = progressThrough(item, date)
  for (let i = end - 1; i >= 0; i--) {
    const completed = Date.parse(item.log[i].date)
    while (cursor > completed) {
      while (cursor < rules[index].from) index--
      const rule = rules[index]
      if (cursor < rule.start) {
        cursor = rule.from - day
        continue
      }
      if (cursor !== openDay && rule.days.includes(weekday(cursor))) {
        yield { first: i + 1, count: end - i - 1 }
        end = i + 1
        break
      }
      cursor -= day
    }
    cursor = completed - day
  }
  if (end) yield { first: 0, count: end }
}
export function streak(item: Item, date: string, today = date) {
  return habitSeries(item, date, today).next().value?.count ?? 0
}
export function summary(items: Item[], through?: string) {
  const scores = { health: 0, learning: 0, work: 0, people: 0 }
  let total = 0,
    count = 0
  for (const item of items) {
    for (const e of item.log) {
      if (through && e.date > through) break
      scores[e.area] += e.points
      total += e.points
      count++
    }
  }
  return { scores, total, count, level: Math.floor(total / levelSize) + 1, xp: total % levelSize }
}
