import { useRef } from 'react'
import {
  ArrowRight,
  CalendarDays,
  ChartNoAxesColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheckBig,
  Flame,
  ListChecks,
  Send,
  Trophy,
  Zap,
} from 'lucide-react'
import {
  entryOn,
  finished,
  goalProgress,
  periodEnded,
  maxDate,
  minDate,
  nextPlanned,
  overdue,
  scheduleAt,
  scheduled,
  shift,
  weekday,
  weekdays,
  weekOf,
  type Item,
  type State,
} from '../shared/model.js'
import { Bar, formatDay, formatPlanDate, Icon, ItemRow, percent, Tabs } from './ui.js'
import { WelcomeCommunity, WelcomeHeader, WelcomePlan, type WelcomeActions } from './Welcome.js'

export interface Actions {
  state: State
  busy: boolean
  open: (item: Item) => void
  mark: (item: Item, date: string, keyboard: boolean, stage?: number) => void
}
const modes = { all: 'Все', habit: 'Привычки', task: 'Задачи' } as const
const plural = new Intl.PluralRules('ru')
function plannedCount(n: number) {
  const form = plural.select(n)
  return n + (form === 'one' ? ' дело' : form === 'few' ? ' дела' : ' дел')
}
export type Filter = keyof typeof modes | 'archived'
type ListProps<T extends Filter> = Actions & {
  filter: T
  setFilter: (value: T) => void
  add: () => void
}

function planForDay(items: Item[], date: string) {
  const list = items.filter((i) => scheduled(i, date))
  let n = 0
  let points = 0
  for (const item of list) {
    const entry = entryOn(item, date)
    if (entry) {
      n++
      points += entry.points
    }
  }
  return { list, n, points }
}

function Week({
  date,
  go,
  items,
  today,
}: {
  date: string
  go: (d: string) => void
  items: Item[]
  today: string
}) {
  const days = weekOf(date)
  const touch = useRef<{ id: number; x: number; y: number } | null>(null)
  const firstWeek = days[0] <= minDate
  const lastWeek = days[6] >= maxDate
  function changeWeek(offset: -7 | 7) {
    if (offset < 0 ? firstWeek : lastWeek) return
    const target = shift(date, offset)
    go(target < minDate ? minDate : target > maxDate ? maxDate : target)
  }
  const plans = days.map((d) => planForDay(items, d))
  return (
    <section className="card week" aria-label="Неделя">
      <div className="split desktop-only">
        <h2>
          {days.includes(today)
            ? 'Эта неделя'
            : formatDay(days[0], { day: 'numeric', month: 'short' }) +
              ' – ' +
              formatDay(days[6], { day: 'numeric', month: 'short' })}
        </h2>
        <div className="arrows">
          <button aria-label="Предыдущая неделя" disabled={firstWeek} onClick={() => changeWeek(-7)}>
            <ChevronLeft size={18} />
          </button>
          <button aria-label="Следующая неделя" disabled={lastWeek} onClick={() => changeWeek(7)}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div
        className="weekdays"
        onTouchStart={(e) => {
          const point = e.touches[0]
          touch.current =
            e.touches.length === 1 ? { id: point.identifier, x: point.clientX, y: point.clientY } : null
        }}
        onTouchCancel={() => {
          touch.current = null
        }}
        onTouchEnd={(e) => {
          const start = touch.current
          touch.current = null
          if (!start || e.touches.length || e.changedTouches.length !== 1) return
          const end = e.changedTouches[0]
          if (end.identifier !== start.id) return
          const dx = end.clientX - start.x
          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(end.clientY - start.y) * 1.5)
            changeWeek(dx > 0 ? -7 : 7)
        }}
      >
        {days.map((d, k) => {
          const { list, n } = plans[k]
          const full = n > 0 && n === list.length
          return (
            <button
              key={d}
              disabled={d < minDate || d > maxDate}
              aria-label={
                formatDay(d, { day: 'numeric', month: 'long', year: 'numeric' }) +
                ', выполнено ' +
                n +
                ' из ' +
                list.length
              }
              aria-pressed={date === d}
              aria-current={d === today ? 'date' : undefined}
              onClick={() => go(d)}
            >
              {weekdays[k]}
              <span
                className="num"
                style={{
                  background:
                    'conic-gradient(var(--primary) ' + percent(n, list.length) + '%, var(--ring) 0)',
                }}
              >
                <b>{Number(d.slice(-2))}</b>
              </span>
              {full && <Check size={11} strokeWidth={3} className="week-check" />}
            </button>
          )
        })}
      </div>
      <div className="week-summary desktop-only">
        <span>
          <CircleCheckBig size={18} />
          Выполнено <b>{plans.reduce((sum, p) => sum + p.n, 0)}</b>
        </span>
        <span>
          <Zap size={18} />
          Очки <b>{plans.reduce((sum, p) => sum + p.points, 0)}</b>
        </span>
      </div>
    </section>
  )
}

function Active({ state, open, more }: Pick<Actions, 'state' | 'open'> & { more: () => void }) {
  const active = state.items.filter(
    (i) => i.challenge && !i.archived && !finished(i) && !periodEnded(i, state.today),
  )
  return (
    <section className="card active">
      <div className="split">
        <h2>Челленджи</h2>
        <button className="round" aria-label="Все челленджи" onClick={more}>
          <ArrowRight size={19} />
        </button>
      </div>
      {active.slice(0, 2).map((i) => {
        const progress = goalProgress(i, state.today, state.today)
        return (
          <button className="compact" key={i.id} onClick={() => open(i)}>
            <Icon name={i.icon} />
            <div className="grow">
              <strong>{i.title}</strong>
              <span className="meta">
                {i.kind === 'task'
                  ? 'Задача · ' + formatPlanDate(i.date, state.today)
                  : (i.rules?.onMiss === 'stepBack' ? 'Шаги к цели · ' : 'Выполнено ') +
                    progress +
                    ' из ' +
                    i.target}
              </span>
              <Bar n={progress} total={i.target} />
            </div>
          </button>
        )
      })}
      {!active.length && (
        <button className="secondary" onClick={more}>
          <Trophy size={18} />
          Выбрать челлендж
        </button>
      )}
    </section>
  )
}

export function Dashboard({
  state,
  busy,
  pending,
  mark,
  open,
  add,
  filter,
  setFilter,
  date,
  go,
  more,
  progress,
  share,
  welcomeActions,
  move,
}: ListProps<keyof typeof modes> & {
  date: string
  pending: { id: string; date: string }[]
  go: (d: string, rowId?: string) => void
  more: () => void
  progress: () => void
  share?: () => void
  welcomeActions: WelcomeActions
  move: (item: Item) => void
}) {
  const { items, today } = state
  const welcome = date === today ? state.welcome : undefined
  if (welcome) {
    return (
      <div className="dashboard welcome">
        <WelcomeHeader name={state.name} />
        <section className="card plan">
          <WelcomePlan add={welcomeActions.add} />
        </section>
        <WelcomeCommunity
          welcome={welcome}
          owner={state.space === 'personal'}
          challenges={state.publicChallenges}
          actions={welcomeActions}
        />
      </div>
    )
  }
  const timeFor = (item: Item) => scheduleAt(item, date).time || '24:00'
  const { list, n, points } = planForDay(items, date)
  list.sort((a, b) => timeFor(a).localeCompare(timeFor(b)))
  const visible = list.filter((i) => filter === 'all' || i.kind === filter)
  const upcoming =
    date === today && !visible.length
      ? nextPlanned(
          items.filter((i) => filter === 'all' || i.kind === filter),
          today,
        )
      : undefined
  const saving = new Set(pending.filter((m) => m.date === date).map((m) => m.id))
  const late = date === today && filter !== 'habit' ? items.filter((i) => overdue(i, today)) : []
  return (
    <div className="dashboard">
      <section className="hero">
        {!list.length && upcoming ? (
          <div className="hero-copy upcoming-summary">
            <span className="hero-label">Дальше по плану</span>
            <strong>{formatDay(upcoming.date)}</strong>
            <span>
              {formatDay(upcoming.date, { weekday: 'long' })} · {upcoming.date.slice(0, 4)}
            </span>
          </div>
        ) : date > today && list.length > 0 ? (
          <div className="hero-copy upcoming-summary">
            <span className="hero-label">План на день</span>
            <strong>{plannedCount(list.length)}</strong>
            <span id="future-marks">
              <CalendarDays size={15} aria-hidden="true" /> Отметки с {formatDay(date)}
            </span>
          </div>
        ) : (
          <div className="hero-copy">
            <span className="hero-label">
              {n > 0 && n === list.length ? 'Всё выполнено!' : 'Прогресс дня'}
            </span>
            <div className="hero-value">
              {n} <span>из {list.length}</span>
            </div>
            <Bar key={date} n={n} total={list.length} />
            <span className="earned">
              <Zap size={16} fill="currentColor" />
              {points ? '+' + points + ' за день' : date > today ? 'План на день' : '0 за день'}
            </span>
          </div>
        )}
      </section>
      <Week date={date} go={go} items={items} today={today} />
      <section className="card plan">
        <div className="split">
          <h2 className="desktop-only">План на день</h2>
          <Tabs labels={modes} value={filter} select={setFilter} />
        </div>
        {visible.map((i) => (
          <ItemRow
            key={i.id}
            item={i}
            open={() => open(i)}
            today={today}
            busy={busy && !pending.length}
            saving={saving.has(i.id)}
            date={date}
            onMark={(keyboard) => mark(i, date, keyboard)}
          />
        ))}
        {upcoming ? (
          <div className="upcoming-plan">
            <h3>
              {filter === 'task'
                ? 'На сегодня задач нет'
                : filter === 'habit'
                  ? 'На сегодня привычек нет'
                  : 'На сегодня дел нет'}
            </h3>
            <button className="next-plan" onClick={() => go(upcoming.date, upcoming.item.id)}>
              <Icon name={upcoming.item.icon} />
              <span className="grow">
                <strong>{upcoming.item.title}</strong>
                <span>
                  {weekdays[weekday(upcoming.date) - 1]}, {formatPlanDate(upcoming.date, today)}
                  {upcoming.item.time && ' · ' + upcoming.item.time}
                </span>
              </span>
              <ChevronRight size={19} aria-hidden="true" />
            </button>
            <button className="text-button" onClick={add}>
              {filter === 'task' ? 'Добавить задачу' : 'Добавить привычку'}
            </button>
          </div>
        ) : (
          !visible.length && (
            <div className="empty">
              <ListChecks size={34} />
              <h3>
                {filter === 'all'
                  ? 'Пока нет дел'
                  : filter === 'habit'
                    ? 'Нет привычек на этот день'
                    : 'Нет задач на этот день'}
              </h3>
              <button className="secondary" onClick={add}>
                {filter === 'task' ? 'Добавить задачу' : 'Добавить привычку'}
              </button>
            </div>
          )
        )}
        {late.length > 0 && (
          <details className="late">
            <summary>Просроченные задачи · {late.length}</summary>
            {late.map((i) => (
              <div className="split" key={i.id}>
                <button id={'overdue-' + i.id} className="left grow" onClick={() => open(i)}>
                  {i.title}
                  <small>
                    {formatPlanDate(i.date, today)} {i.time}
                  </small>
                </button>
                <button
                  className="text-button"
                  aria-describedby={'overdue-' + i.id}
                  disabled={busy}
                  onClick={() => (i.challenge ? go(i.date, i.id) : move(i))}
                >
                  {i.challenge ? 'К дате' : 'На сегодня'}
                </button>
              </div>
            ))}
          </details>
        )}
        {share && filter !== 'task' && (
          <div className="result-actions" role="group" aria-label="Результат привычки">
            <button className="text-button" disabled={busy} onClick={progress}>
              <ChartNoAxesColumn size={17} /> Мой прогресс
            </button>
            <button className="text-button" disabled={busy} onClick={share} aria-haspopup="dialog">
              <Send size={16} /> Поделиться…
            </button>
          </div>
        )}
      </section>
      <Active state={state} open={open} more={more} />
    </div>
  )
}

const emptyLibrary = {
  all: 'В плане нет дел',
  habit: 'В плане нет привычек',
  task: 'В плане нет задач',
  archived: 'В архиве пусто',
}

export function Library({ state, open, add, busy, filter, setFilter }: ListProps<Filter>) {
  const items = state.items.filter((i) =>
    filter === 'archived' ? i.archived : !i.archived && (filter === 'all' || i.kind === filter),
  )
  return (
    <section className="card library">
      <Tabs labels={{ ...modes, archived: 'Архив' }} value={filter} select={setFilter} />
      {items.map((i) => (
        <ItemRow key={i.id} item={i} open={() => open(i)} today={state.today} busy={busy} />
      ))}
      {!items.length && (
        <div className="empty">
          <Flame size={32} />
          <h3>{emptyLibrary[filter]}</h3>
          {filter !== 'archived' && (
            <button className="secondary" onClick={add}>
              {filter === 'task' ? 'Добавить задачу' : 'Добавить привычку'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
