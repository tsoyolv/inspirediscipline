import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CalendarDays,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  LayoutList,
  Plus,
  QrCode,
  Trophy,
  X,
} from 'lucide-react'
import {
  done,
  EditConflict,
  istanbulDate,
  maxDate,
  minDate,
  msToMidnight,
  summary,
  firstDay,
  type Action,
  type Item,
  type LocalChallenge,
  type Space,
  type State,
} from '../shared/model.js'
import { Dashboard, Library } from './Dashboard.js'
import { Details, Phone, Profile, Stats } from './Views.js'
import { Challenges } from './Challenges.js'
import { Editor } from './Editor.js'
import { formatDay, Sheet } from './ui.js'
import { initialSpace, local, rememberSpace } from './session.js'
import { ConnectionError, request, requestId, type Write } from './api.js'
import '@fontsource-variable/manrope'
import './style.css'

const pages = { day: 'Сегодня', items: 'Мои дела', challenges: 'Челленджи', stats: 'Прогресс' }
const navIcons = { day: CalendarDays, items: LayoutList, challenges: Trophy, stats: ChartNoAxesColumn }
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ru') : undefined
type Page = keyof typeof pages
type Mark = Extract<Action, { type: 'mark' }>
type Modal =
  | { type: 'profile' | 'phone' }
  | { type: 'editor'; id?: string; kind: Item['kind'] }
  | { type: 'challenge'; draft?: LocalChallenge }
  | { type: 'detail'; id: string; date: string }
type Failure = { message: string; refresh?: boolean; retry?: Write; conflict?: boolean }

function App() {
  const [state, setState] = useState<State>()
  const [date, setDate] = useState(istanbulDate())
  const [page, setPage] = useState<Page>('day')
  const [modal, showModal] = useState<Modal>()
  const [formKey, setFormKey] = useState(0)
  const [listKey, setListKey] = useState(0)
  const [error, setError] = useState<Failure>()
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; mark?: Mark }>()
  const updating = useRef(false)
  const space = useRef<Space>(initialSpace)
  const changes = useRef<BroadcastChannel | null>(null)
  const pendingRefresh = useRef(false)
  const lastDay = useRef(date)
  const sequence = useRef(0)

  function notify(message: string, mark?: Mark) {
    setToast({ message, mark })
  }
  function setModal(next?: Modal) {
    if (next && updating.current) return
    setError(undefined)
    showModal(next)
  }
  function navigate(next: Page) {
    setError(undefined)
    setPage(next)
    if (next === 'day') setDate(lastDay.current)
    window.scrollTo({ top: 0 })
  }
  function showState(current: State, switching = false) {
    const old = lastDay.current
    lastDay.current = current.today
    setDate((d) => (d === old || switching ? current.today : d))
    setState(current)
    // Another tab can undo a mark while its confirmation is still on screen.
    setToast((notice) => {
      const mark = notice?.mark
      if (!mark) return notice
      const item = current.items.find((i) => i.id === mark.id)
      return item && done(item, mark.date) === mark.done ? notice : undefined
    })
  }
  function finishUpdate() {
    updating.current = false
    setBusy(false)
    if (pendingRefresh.current) {
      pendingRefresh.current = false
      if (!document.hidden) load()
    }
  }
  async function load(next: Space = space.current) {
    if (updating.current) return
    const switching = next !== space.current
    if (switching) {
      updating.current = true
      setBusy(true)
      setToast(undefined)
    }
    const id = ++sequence.current
    try {
      const current = await request(next)
      if (sequence.current !== id) return
      showState(current, switching)
      // A successful background read does not confirm a failed save.
      setError((prev) => {
        if (prev?.refresh) return undefined
        const action = prev?.retry?.action
        if (action?.type === 'mark') {
          const item = current.items.find((i) => i.id === action.id)
          if (item && done(item, action.date) === action.done) return undefined
        }
        return prev
      })
      if (switching) {
        space.current = next
        rememberSpace(next)
        setModal(undefined)
        navigate('day')
      }
    } catch (e) {
      if (sequence.current === id) {
        const failure = { message: (e as Error).message, refresh: !switching }
        setError((prev) => (prev && !prev.refresh && !switching ? prev : failure))
      }
    } finally {
      if (switching) finishUpdate()
    }
  }
  useEffect(() => {
    load()
    // A phone can report visibility, focus and connectivity together on wake.
    let frame = 0
    const refresh = () => {
      if (document.hidden || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (document.hidden) return
        if (updating.current) pendingRefresh.current = true
        else load()
      })
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) refresh()
    }
    if ('BroadcastChannel' in window) {
      changes.current = new BroadcastChannel('discipline-state')
      changes.current.onmessage = ({ data }) => {
        if (updating.current || data === space.current) refresh()
      }
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', restore)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    // The usual poll covers suspended phones and slightly skewed device clocks.
    let midnight: number
    const scheduleMidnight = () => {
      midnight = window.setTimeout(() => {
        refresh()
        scheduleMidnight()
      }, msToMidnight() + 150)
    }
    scheduleMidnight()
    const timer = setInterval(refresh, 30000)
    return () => {
      changes.current?.close()
      cancelAnimationFrame(frame)
      clearInterval(timer)
      clearTimeout(midnight)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 1700)
    return () => clearTimeout(timer)
  }, [toast])
  async function act(a: Action, id = requestId()) {
    if (updating.current) return
    updating.current = true
    sequence.current++
    setBusy(true)
    setError(undefined)
    setToast(undefined)
    const write = { action: a, id }
    try {
      const { markDelta, replayed, ...next } = await request(space.current, write)
      showState(next)
      setModal(undefined)
      // Reveal our own additions without resetting filters for changes from another device.
      if (a.type === 'create' || a.type === 'join') setListKey((value) => value + 1)
      if (markDelta !== 0) changes.current?.postMessage(next.space)
      if (a.type === 'create' || a.type === 'edit') {
        if (page === 'day') {
          const first = firstDay(a.plan, a.type === 'edit' && date < next.today ? next.today : date)
          setDate(first > maxDate ? firstDay(a.plan, a.plan.date) : first)
        } else if (page !== 'items') navigate('items')
        notify(
          a.type === 'edit'
            ? 'Изменения сохранены'
            : a.plan.kind === 'task'
              ? 'Задача создана'
              : 'Привычка создана',
        )
      }
      if (a.type === 'moveToToday') {
        setDate(next.today)
        notify('Задача перенесена на сегодня')
      }
      if (a.type === 'draft' || a.type === 'publish') {
        navigate('challenges')
        notify(a.type === 'draft' ? 'Черновик сохранён' : 'Челлендж доступен в этом профиле')
      }
      if (a.type === 'join') {
        navigate('day')
        const joined = next.items.find((i) => i.challenge === a.challenge)
        if (joined) {
          const first = firstDay(joined, next.today)
          if (first <= maxDate) setDate(first)
        }
        notify('Челлендж добавлен в план')
      }
      if (a.type === 'rename') notify('Имя сохранено')
      if (a.type === 'archive') notify(a.archived ? 'Перенесено в архив' : 'Возвращено в план')
      if (a.type === 'mark') {
        if (a.done) notify(markDelta ? 'Выполнено! +' + markDelta + ' ⚡' : 'Уже выполнено', a)
        else notify(markDelta === 0 ? 'Отметка уже снята' : 'Отметка снята', a)
      }
      if (replayed) notify('Уже сохранено')
    } catch (e) {
      if (e instanceof EditConflict) {
        showState(e.current)
        setError({ message: e.message, conflict: true })
        return
      }
      const form = modal?.type === 'editor' || modal?.type === 'challenge' || modal?.type === 'profile'
      setError({
        message: (e as Error).message,
        retry: !form && e instanceof ConnectionError ? write : undefined,
      })
    } finally {
      finishUpdate()
    }
  }
  if (!state)
    return (
      <div className="loading">
        <img src="/mark.svg" width={52} alt="" />
        <h2>{error?.message || 'Дисциплина'}</h2>
        {error && (
          <button className="primary" onClick={() => load()}>
            Повторить
          </button>
        )}
      </div>
    )

  const item = modal && 'id' in modal ? state.items.find((i) => i.id === modal.id) : undefined
  const actions = {
    state,
    busy,
    open: (i: Item) =>
      setModal({
        type: 'detail',
        id: i.id,
        date: i.kind === 'task' ? i.date : page === 'day' ? date : state.today,
      }),
    mark: (i: Item, d: string) =>
      act({ type: 'mark', id: i.id, date: d, done: !i.log.some((e) => e.date === d) }),
    add: (kind: Item['kind']) => setModal({ type: 'editor', kind }),
  }
  const create = () => (page === 'challenges' ? setModal({ type: 'challenge' }) : actions.add('habit'))
  const level = summary(state.items).level
  const selected = date === state.today
  const day = page === 'day'
  const profile = (
    <button className="profile" aria-label="Мой профиль" onClick={() => setModal({ type: 'profile' })}>
      {state.space === 'demo' ? (
        <img src="/avatar.svg" alt="" />
      ) : (
        <span className="initial">
          {graphemes?.segment(state.name).containing(0)?.segment ?? Array.from(state.name)[0]}
        </span>
      )}
      <span className="desktop-only">
        <b>{state.name}</b>
        <small>
          Уровень {level}
          {state.space === 'demo' ? ' · Демо' : ''}
        </small>
      </span>
      <ChevronRight className="desktop-only" size={16} />
      <b className="mobile-only level">{level}</b>
    </button>
  )
  const link = (p: Page) => {
    const Icon = navIcons[p]
    return (
      <button aria-current={page === p ? 'page' : undefined} onClick={() => navigate(p)}>
        <Icon size={22} strokeWidth={2} />
        {pages[p]}
      </button>
    )
  }
  const retry = error?.retry
  const alert = error && (
    <div className="alert" role="alert">
      <span>
        {error.message}
        {error.conflict && !item?.archived && (
          <button
            className="reset-form"
            onClick={() => {
              setError(undefined)
              setFormKey((value) => value + 1)
            }}
          >
            Сбросить мои правки
          </button>
        )}
      </span>
      {retry && (
        <button className="retry" onClick={() => act(retry.action, retry.id)}>
          Повторить
        </button>
      )}
      <button className="dismiss" aria-label="Скрыть ошибку" onClick={() => setError(undefined)}>
        <X size={18} />
      </button>
    </div>
  )
  const close = () => setModal(undefined)
  const dialogTitle =
    modal?.type === 'challenge'
      ? modal.draft
        ? 'Изменить черновик'
        : 'Новый челлендж'
      : modal?.type === 'editor'
        ? item
          ? 'Изменить дело'
          : 'Новое дело'
        : modal?.type === 'phone'
          ? 'Открыть на телефоне'
          : modal?.type === 'profile'
            ? state.space === 'demo'
              ? 'Демопрофиль'
              : 'Личный профиль'
            : item?.challenge
              ? 'Челлендж'
              : item?.kind === 'habit'
                ? 'Привычка'
                : 'Задача'
  return (
    <div className="shell">
      <aside>
        <button className="brand desktop-only" onClick={() => navigate('day')}>
          <img src="/mark.svg" alt="" />
          Дисциплина
        </button>
        <nav aria-label="Разделы">
          {link('day')}
          {link('items')}
          <button
            className="fab mobile-only"
            aria-label={page === 'challenges' ? 'Новый челлендж' : 'Добавить'}
            onClick={create}
          >
            <Plus size={27} />
          </button>
          {link('challenges')}
          {link('stats')}
        </nav>
        <div className="desktop-only bottom">
          {local && (
            <button className="phone" onClick={() => setModal({ type: 'phone' })}>
              <QrCode size={19} />
              Открыть на телефоне
            </button>
          )}
          {profile}
        </div>
      </aside>
      <main>
        <header>
          <div className="heading">
            <div className="page-title">
              <h1>{day && !selected ? formatDay(date) : pages[page]}</h1>
              {state.space === 'demo' && (
                <button
                  className="mobile-only demo-tag"
                  aria-haspopup="dialog"
                  onClick={() => setModal({ type: 'profile' })}
                >
                  <span>
                    Демо <ChevronDown size={14} aria-hidden="true" />
                  </span>
                </button>
              )}
            </div>
            {day && (
              <div className="date-nav">
                <label className="calendar">
                  {selected
                    ? formatDay(date, { weekday: 'long', day: 'numeric', month: 'long' })
                    : formatDay(date, { weekday: 'long' }) + ', ' + date.slice(0, 4)}
                  <ChevronDown size={16} />
                  <input
                    aria-label="Выбрать дату"
                    type="date"
                    min={minDate}
                    max={maxDate}
                    value={date}
                    onChange={(e) => {
                      if (e.target.value && e.target.validity.valid) setDate(e.target.value)
                    }}
                  />
                </label>
                {!selected && (
                  <button className="text-button" onClick={() => setDate(state.today)}>
                    Сегодня
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="mobile-only mobile-profile">
            {local && (
              <button
                className="round"
                aria-label="Открыть на телефоне"
                onClick={() => setModal({ type: 'phone' })}
              >
                <QrCode size={19} />
              </button>
            )}
            {profile}
          </div>
          <button className="primary desktop-only" onClick={create}>
            <Plus size={20} />
            {page === 'challenges' ? 'Создать челлендж' : 'Добавить'}
          </button>
        </header>
        {!modal && alert}
        {day && (
          <Dashboard
            key={state.space + listKey}
            {...actions}
            date={date}
            go={setDate}
            more={() => navigate('challenges')}
            move={(i) => act({ type: 'moveToToday', id: i.id, date: i.date })}
          />
        )}
        {page === 'items' && <Library key={state.space + listKey} {...actions} />}
        {page === 'challenges' && (
          <Challenges
            {...actions}
            act={act}
            editDraft={(draft) => setModal({ type: 'challenge', draft })}
          />
        )}
        {page === 'stats' && <Stats state={state} />}
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast.message}
        </div>
      )}
      {modal && (
        <Sheet title={dialogTitle} busy={busy} close={close} key={modal.type + formKey}>
          {alert}
          {modal.type === 'editor' && (
            <Editor
              mode="plan"
              item={item}
              kind={modal.kind}
              date={day ? date : state.today}
              busy={busy}
              save={act}
            />
          )}
          {modal.type === 'challenge' && (
            <Editor
              mode="challenge"
              date={state.today}
              busy={busy}
              draft={modal.draft}
              save={(spec, id) =>
                act(
                  {
                    type: 'draft',
                    spec,
                    previous: modal.draft
                      ? { id: modal.draft.id, version: modal.draft.version }
                      : undefined,
                  },
                  id,
                )
              }
            />
          )}
          {modal.type === 'profile' && (
            <Profile state={state} busy={busy} save={act} switchSpace={load} />
          )}
          {modal.type === 'phone' && <Phone />}
          {modal.type === 'detail' && item && (
            <Details
              {...actions}
              item={item}
              date={modal.date}
              edit={() => setModal({ type: 'editor', id: item.id, kind: item.kind })}
              archive={() => act({ type: 'archive', id: item.id, archived: !item.archived })}
            />
          )}
        </Sheet>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
