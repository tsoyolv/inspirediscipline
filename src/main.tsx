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
  istanbulDate,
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
import '@fontsource-variable/manrope'
import './style.css'

const pages = { day: 'Сегодня', items: 'Мои дела', challenges: 'Челленджи', stats: 'Прогресс' }
const navIcons = { day: CalendarDays, items: LayoutList, challenges: Trophy, stats: ChartNoAxesColumn }
type Page = keyof typeof pages
type Modal =
  | { type: 'profile' | 'phone' }
  | { type: 'editor'; id?: string; kind: Item['kind'] }
  | { type: 'challenge'; draft?: LocalChallenge }
  | { type: 'detail'; id: string; date: string }
const local = ['127.0.0.1', 'localhost'].includes(location.hostname)
if (!local && location.hash.length > 1) {
  sessionStorage.setItem('key', location.hash.slice(1))
  history.replaceState(null, '', location.pathname)
}
async function request(space: Space, action?: Action): Promise<State> {
  const headers: Record<string, string> = {}
  if (!local) headers.authorization = 'Bearer ' + sessionStorage.getItem('key')
  if (action) headers['Content-Type'] = 'application/json'
  const response = await fetch('/api/state?space=' + space, {
    method: action ? 'POST' : 'GET',
    headers,
    body: action ? JSON.stringify(action) : undefined,
  }).catch(() => {
    throw new Error('Сервер недоступен. Проверьте Wi-Fi и соединение с компьютером.')
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Не удалось загрузить данные')
  return result
}

function App() {
  const [state, setState] = useState<State>()
  const [date, setDate] = useState(istanbulDate())
  const [page, setPage] = useState<Page>('day')
  const [modal, setModal] = useState<Modal>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const updating = useRef(false)
  const space = useRef<Space>(localStorage.getItem('space') === 'personal' ? 'personal' : 'demo')
  const lastDay = useRef(date)
  const sequence = useRef(0)

  function navigate(next: Page) {
    setPage(next)
    if (next === 'day') setDate(lastDay.current)
    window.scrollTo({ top: 0 })
  }
  function showState(current: State, switching = false) {
    const old = lastDay.current
    lastDay.current = current.today
    setDate((d) => (d === old || switching ? current.today : d))
    setState(current)
  }
  async function load(next: Space = space.current, switching = false) {
    if (updating.current) return
    const id = ++sequence.current
    try {
      const current = await request(next)
      if (sequence.current !== id) return
      showState(current, switching)
      setError('')
      if (switching) {
        space.current = next
        localStorage.setItem('space', next)
        setModal(undefined)
        navigate('day')
      }
    } catch (e) {
      if (sequence.current === id) setError((e as Error).message)
    }
  }
  useEffect(() => {
    load()
    const refresh = () => {
      if (!document.hidden) load()
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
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
      clearInterval(timer)
      clearTimeout(midnight)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 1700)
    return () => clearTimeout(timer)
  }, [toast])
  async function act(a: Action) {
    if (updating.current) return
    updating.current = true
    sequence.current++
    setBusy(true)
    setError('')
    try {
      const next = await request(space.current, a)
      showState(next)
      setModal(undefined)
      if (a.type === 'create' || a.type === 'edit') {
        if (page === 'day') {
          setDate(firstDay(a.plan, a.type === 'edit' && date < next.today ? next.today : date))
        } else if (page !== 'items') navigate('items')
        setToast(
          a.type === 'edit'
            ? 'Изменения сохранены'
            : a.plan.kind === 'task'
              ? 'Задача создана'
              : 'Привычка создана',
        )
      }
      if (a.type === 'moveToToday') {
        setDate(next.today)
        setToast('Задача перенесена на сегодня')
      }
      if (a.type === 'draft' || a.type === 'publish') {
        navigate('challenges')
        setToast(a.type === 'draft' ? 'Черновик сохранён' : 'Челлендж доступен в этом профиле')
      }
      if (a.type === 'join') {
        navigate('day')
        const joined = next.items.find((i) => i.challenge === a.challenge)
        if (joined) setDate(firstDay(joined, next.today))
        setToast('Челлендж добавлен в план')
      }
      if (a.type === 'rename') setToast('Имя сохранено')
      if (a.type === 'archive') setToast(a.archived ? 'Перенесено в архив' : 'Возвращено в план')
      if (a.type === 'mark') {
        const points = summary(next.items).total - summary(state!.items).total
        setToast(
          a.done && points > 0
            ? 'Выполнено! +' + points + ' ⚡'
            : a.done
              ? 'Уже выполнено'
              : 'Отметка снята',
        )
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      updating.current = false
      setBusy(false)
    }
  }
  if (!state)
    return (
      <div className="loading">
        <img src="/mark.svg" width={52} alt="" />
        <h2>{error || 'Дисциплина'}</h2>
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
        <span className="initial">{state.name[0]}</span>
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
  const alert = error && (
    <div className="alert" role="alert">
      {error}
      <button aria-label="Скрыть ошибку" onClick={() => setError('')}>
        <X size={18} />
      </button>
    </div>
  )
  const close = () => {
    setError('')
    setModal(undefined)
  }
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
            ? 'Мой профиль'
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
            <h1>{day && !selected ? formatDay(date) : pages[page]}</h1>
            {day && (
              <div className="date-nav">
                <label className="calendar">
                  {formatDay(
                    date,
                    selected
                      ? { weekday: 'long', day: 'numeric', month: 'long' }
                      : { weekday: 'long', year: 'numeric' },
                  )}
                  <ChevronDown size={16} />
                  <input
                    aria-label="Выбрать дату"
                    type="date"
                    min="1900-01-01"
                    max="2199-12-31"
                    value={date}
                    onChange={(e) => {
                      if (e.target.value) setDate(e.target.value)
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
            key={state.space + state.items.length}
            {...actions}
            date={date}
            go={setDate}
            more={() => navigate('challenges')}
            move={(i) => act({ type: 'moveToToday', id: i.id, date: i.date })}
          />
        )}
        {page === 'items' && <Library key={state.space + state.items.length} {...actions} />}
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
          {toast}
        </div>
      )}
      {modal && (
        <Sheet title={dialogTitle} close={close} key={modal.type}>
          {alert}
          {modal.type === 'editor' && (
            <Editor
              mode="plan"
              item={item}
              kind={modal.kind}
              date={day ? date : state.today}
              busy={busy}
              save={(plan) => act(item ? { type: 'edit', id: item.id, plan } : { type: 'create', plan })}
            />
          )}
          {modal.type === 'challenge' && (
            <Editor
              mode="challenge"
              date={state.today}
              busy={busy}
              draft={modal.draft}
              save={(spec) =>
                act({
                  type: 'draft',
                  spec,
                  previous: modal.draft
                    ? { id: modal.draft.id, version: modal.draft.version }
                    : undefined,
                })
              }
            />
          )}
          {modal.type === 'profile' && (
            <Profile state={state} busy={busy} save={act} switchSpace={(s) => load(s, true)} />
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
