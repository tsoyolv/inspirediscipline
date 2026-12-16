import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  UsersRound,
  X,
} from 'lucide-react'
import {
  canShareResult,
  entryOn,
  nextStage,
  EditConflict,
  finished,
  lastChallengeDay,
  periodEnded,
  istanbulDate,
  maxDate,
  minDate,
  msToMidnight,
  summary,
  firstDay,
  type Account,
  type Action,
  type Item,
  type LocalChallenge,
  type Space,
  type Session,
  type State,
} from '../shared/model.js'
import { Dashboard, Library, type Filter } from './Dashboard.js'
import { Details, Profile, Stats } from './Views.js'
import { Challenges } from './Challenges.js'
import { PublicDetails, PublishPreview } from './PublicChallenges.js'
import {
  VerifyChallenge,
  challengeCheck,
  checkLabel,
  isPublication,
  outdatedPreview,
  type ChallengeCheck,
} from './ChallengeCheck.js'
import { Community } from './Community.js'
import { discover, fullCatalog, invitations, type CatalogFilter } from '../shared/discovery.js'
import { DisciplineView, progressTabs } from './Discipline.js'
import type { Scope } from '../shared/discipline.js'
import type { Idea } from '../shared/community.js'
import { ChooseResult, SharePreview } from './Feed.js'
import { ThanksPreview } from './Gratitude.js'
import { Editor } from './Editor.js'
import {
  Avatar,
  focusMarkControl,
  formatDay,
  formatPlanDate,
  keepInView,
  rememberPlace,
  rememberListFocus,
  restorePlace,
  reveal,
  Sheet,
  Tabs,
  visibleRow,
  type BrowsePlace,
  type Highlight,
} from './ui.js'
import {
  installationName,
  local,
  openChannel,
  ownerSpace,
  rememberSpace,
  socialDemo,
  watchForeground,
} from './session.js'
import {
  ConnectionError,
  PhoneAccessError,
  request,
  requestId,
  type Snapshot,
  type Write,
} from './api.js'
import '@fontsource-variable/manrope'
import './style.css'
import { Phone, PhoneLogin } from './Phone.js'
import {
  confirmed,
  priorRequest,
  rememberMarks,
  sameItemDay,
  type FailedMark,
  type Mark,
} from './markRetries.js'

const pages = {
  day: 'Сегодня',
  items: 'Мои дела',
  challenges: 'Челленджи',
  stats: 'Прогресс',
  community: 'Сообщество',
}
const navIcons = {
  day: CalendarDays,
  items: LayoutList,
  challenges: Trophy,
  stats: ChartNoAxesColumn,
  community: UsersRound,
}
type Page = keyof typeof pages
type Notice = { message: string; marks?: Mark[]; highlight?: Highlight }
type Modal =
  | { type: 'profile' | 'phone' }
  | {
      type: 'editor'
      id?: string
      kind: Item['kind']
      fromEmpty?: boolean
      idea?: Idea
      copyId?: string
    }
  | { type: 'challenge'; draft?: LocalChallenge }
  | { type: 'publishPublic'; draft: LocalChallenge; request: string }
  | { type: 'publicDetails'; challenge: string; place: BrowsePlace }
  | { type: 'checkChallenge'; check: ChallengeCheck; place?: BrowsePlace }
  | { type: 'chooseResult'; date?: string }
  | {
      type: 'thanks'
      id: string
      date: string
      post: string
      version: number
      sent: boolean
      request: string
    }
  | { type: 'share'; snapshot: Item; request: string; from?: { type: 'chooseResult'; date?: string } }
  | { type: 'detail'; id: string; date: string }
type Failure = {
  message: string
  refresh?: boolean
  retry?: Write[]
  conflict?: boolean
  save?: boolean
}

function sheetTitle(modal: Modal, item: Item | undefined, space: Space) {
  switch (modal.type) {
    case 'publishPublic':
      return 'Проверить публикацию'
    case 'publicDetails':
      return 'Общий челлендж'
    case 'checkChallenge':
      return isPublication(modal.check) ? 'Публикация челленджа' : 'Участие в челлендже'
    case 'share':
      return 'Предпросмотр записи'
    case 'thanks':
      return 'Спасибо за пример'
    case 'chooseResult':
      return 'Выбрать достижение'
    case 'challenge':
      return modal.draft ? 'Изменить черновик' : 'Новый челлендж'
    case 'editor':
      return item ? 'Изменить дело' : modal.idea ? 'Хочу так же' : 'Новое дело'
    case 'phone':
      return 'Открыть на телефоне'
    case 'profile':
      return space === 'demo' ? 'Демопрофиль' : 'Личный профиль'
    case 'detail':
      return item?.challenge ? 'Челлендж' : item?.kind === 'habit' ? 'Привычка' : 'Задача'
  }
}

function markDates(marks: Mark[], today: string) {
  const dates = [...new Set(marks.map((m) => m.date))].sort()
  const shown = dates.slice(0, 2).map((d) => formatPlanDate(d, today))
  if (dates.length > shown.length) shown.push('ещё ' + (dates.length - shown.length))
  return shown.join(', ')
}

function RetryMarks({ marks, state }: { marks: Mark[]; state: State }) {
  const dates = markDates(marks, state.today)
  if (marks.length > 1)
    return (
      <b className="retry-action">
        Без подтверждения — {marks.length} · {dates}
      </b>
    )
  const [mark] = marks
  const item = state.items.find((i) => i.id === mark.id)
  return (
    <>
      <b className="retry-action">
        {mark.done ? 'Отметить' : 'Снять отметку'} · {dates}
      </b>
      {item && (
        <span className="retry-item">
          {mark.stage && 'Этап ' + mark.stage + ' · '}
          {item.title}
        </span>
      )}
    </>
  )
}

function App({
  session,
  expired,
  logout,
}: {
  session?: Session
  expired?: () => void
  logout?: () => void
}) {
  const token = session?.token
  const [state, setState] = useState<State>()
  const [date, setDate] = useState(istanbulDate())
  const [basePage, setPage] = useState<Page>('day')
  const [progress, setProgress] = useState<keyof typeof progressTabs>('personal')
  const [scope, setScope] = useState<Scope>('friends')
  const [visits, setVisits] = useState<{ id: Account; from?: Modal; place: BrowsePlace }[]>([])
  const returning = useRef<BrowsePlace>(undefined)
  const visit = visits.at(-1)
  const page = visit ? 'community' : basePage
  const [board, setBoard] = useState<CatalogFilter>()
  const [feedVersion, setFeedVersion] = useState(0)
  const [postSource, setPostSource] = useState<Extract<Modal, { type: 'detail' }>>()
  const [modal, showModal] = useState<Modal>()
  const [formKey, setFormKey] = useState(0)
  const [filter, setFilter] = useState<Filter>('all')
  const [failure, setError] = useState<Failure>()
  const [checks, setChecks] = useState<ChallengeCheck[]>([])
  const unchecked = checks.filter((check) => check.space === state?.space)
  // Survive navigation within this tab, but never persist private marks on the device.
  const [failedMarks, setFailedMarks] = useState<FailedMark[]>([])
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<Notice>()
  const [pending, setPending] = useState<Mark[]>([])
  const queue = useRef<Write[]>([])
  const updating = useRef(false)
  const space = useRef<Space>(session && session.owner !== 'personal' ? session.owner : ownerSpace)
  const snapshot = useRef<Snapshot | undefined>(undefined)
  const anchor = useRef<ReturnType<typeof visibleRow>>(undefined)
  const restoreListFocus = useRef<(() => void) | undefined>(undefined)
  const retryButton = useRef<HTMLButtonElement>(null)
  const retryFocus = useRef<Mark>(undefined)
  const changes = useRef<BroadcastChannel | null>(null)
  const pendingRefresh = useRef(false)
  const lastDay = useRef(date)
  const sequence = useRef(0)
  const visibleFailures = failedMarks.filter(
    ({ space, write: { action } }) =>
      space === state?.space &&
      (modal
        ? modal.type === 'detail' && modal.id === action.id && modal.date === action.date
        : page === 'day'),
  )
  const error: Failure | undefined =
    visibleFailures.length && (!failure || failure.refresh)
      ? { message: visibleFailures[0].message, retry: visibleFailures.map((m) => m.write) }
      : failure
  const retry = error?.retry
  const lastFailed = retry?.at(-1)?.action
  const failedMark = lastFailed?.type === 'mark' ? lastFailed : undefined

  function notify(message: string, marks?: Mark[]) {
    let highlight: Highlight | undefined
    if (modal?.type === 'detail') {
      // Completing a challenge replaces its button in a different section.
      if (page === 'challenges') highlight = { kind: 'result', id: modal.id, focus: true }
      // Keep the new result and its action above the confirmation on small screens.
      if (page === 'stats' && marks && modal.date === state?.today)
        highlight = { kind: 'practice', id: modal.id, focus: true }
    }
    setToast({ message, marks, highlight })
  }
  function updateQueue(writes: Write[]) {
    queue.current = writes
    setPending(writes.flatMap(({ action }) => (action.type === 'mark' ? [action] : [])))
  }
  function setModal(next?: Modal) {
    if (next && updating.current) return
    setError(undefined)
    if (next?.type === 'publicDetails' || next?.type === 'detail') {
      const challenge =
        next.type === 'detail' ? state?.items.find((i) => i.id === next.id)?.challenge : next.challenge
      const check = unchecked.find((c) => c.challenge === challenge)
      if (check) {
        showModal({
          type: 'checkChallenge',
          check,
          place: next.type === 'publicDetails' ? next.place : undefined,
        })
        load()
        return
      }
    }
    showModal(next)
  }
  function navigate(next: Page) {
    returning.current = undefined
    setPostSource(undefined)
    setError(undefined)
    setToast(undefined)
    if (page !== next) setFilter('all')
    setVisits([])
    setPage(next)
    setProgress('personal')
    setScope('friends')
    setBoard(undefined)
    if (
      (next === 'community' || (next === 'day' && state?.welcome && page !== 'day')) &&
      !updating.current
    )
      load()
    if (next === 'day') setDate(lastDay.current)
    window.scrollTo({ top: 0 })
  }
  function visitProfile(id?: Account, source?: HTMLButtonElement) {
    if (updating.current) return
    setToast(undefined)
    if (id) {
      setModal(undefined)
      if (id === visit?.id) {
        returning.current = modal?.type === 'publicDetails' ? modal.place : undefined
        return
      }
      returning.current = undefined
      setVisits([...visits, { id, from: modal, place: rememberPlace(source) }])
    } else {
      returning.current = visit?.place
      setVisits(visits.slice(0, -1))
      setModal(visit?.from)
    }
    load()
    window.scrollTo({ top: 0 })
  }
  function resumeBrowsing() {
    const place = returning.current
    returning.current = undefined
    restorePlace(place)
  }
  // Community and ranking load separately. Wait until their rows have rendered.
  useLayoutEffect(() => {
    if (modal || (page !== 'community' && page !== 'stats')) resumeBrowsing()
  }, [modal, visits, page])
  function selectDay(next: string, rowId?: string) {
    // Keep the new day's heading visible when the requested task fits on the first screen.
    if (rowId) window.scrollTo({ top: 0 })
    setDate(next)
    setToast(
      rowId
        ? {
            message: 'План на ' + formatPlanDate(next, lastDay.current),
            highlight: { kind: 'item', id: rowId, focus: true },
          }
        : undefined,
    )
  }
  function confirmChallenges(owner: Space) {
    setChecks((all) => (all.some((c) => c.space === owner) ? all.filter((c) => c.space !== owner) : all))
  }
  function showState(current: Snapshot, switching = false) {
    confirmChallenges(current.space)
    snapshot.current = current
    const old = lastDay.current
    lastDay.current = current.today
    setDate((d) => (d === old || switching ? current.today : d))
    setState(current)
    showModal((open) => {
      if (open?.type === 'publishPublic' && !switching) {
        const check = outdatedPreview(current, open.draft)
        return check ? { type: 'checkChallenge', check } : open
      }
      // Keep the exact private item for this open form even if the author
      // subsequently removes the source and its link from the plan.
      if (open?.type !== 'editor' || !open.idea || open.copyId) return open
      const post = open.idea.id
      const copy = current.items.find((i) => i.id === current.createdId || i.inspiration?.post === post)
      return copy ? { ...open, copyId: copy.id } : open
    })
    setFailedMarks((old) =>
      old.filter((m) => m.space !== current.space || !confirmed(current, m.write.action)),
    )
    // Another tab can undo a mark while its confirmation is still on screen.
    setToast((notice) => (notice?.marks?.some((mark) => !confirmed(current, mark)) ? undefined : notice))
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
      const current = await request(next, { token, known: snapshot.current })
      if (sequence.current !== id) return
      if (current !== snapshot.current) {
        if (!switching && current.today === snapshot.current?.today)
          anchor.current = visibleRow(snapshot.current.items, current.items)
        showState(current, switching)
      } else confirmChallenges(current.space) // A 304 confirms the previous snapshot.
      // A successful background read does not confirm a failed save.
      setError((prev) => {
        if (prev?.refresh) return undefined
        if (!prev?.retry) return prev
        const retry = prev.retry.filter(({ action }) => {
          if (action.type === 'setStartSharing') {
            const source = current.items.find((i) => i.id === action.id)?.inspiration
            return source?.version === action.version && source.shareStart !== action.shareStart
          }
          if (action.type === 'setThanks') {
            const result = current.items.find((i) => i.id === action.id)?.gratitude
            return result?.version === action.version && result.sent !== action.sent
          }
          if (action.type === 'shareAchievement')
            return !current.items.some(
              (i) => i.id === action.id && i.publishedResult && i.log.length === action.count,
            )
          return true
        })
        return retry.length ? { ...prev, retry } : undefined
      })
      if (switching) {
        space.current = next
        rememberSpace(next)
        setModal(undefined)
        setFilter('all')
        navigate('day')
      }
    } catch (e) {
      if (sequence.current === id) {
        if (e instanceof PhoneAccessError && expired) return expired()
        const failure: Failure = {
          message:
            switching && e instanceof ConnectionError
              ? next === 'personal'
                ? 'Нет связи с Mac. Пока открыто демо. Попробуйте перейти ещё раз.'
                : 'Нет связи с Mac. Вы остались в личном плане.'
              : (e as Error).message,
          refresh: !switching,
        }
        setError((prev) => (prev && !prev.refresh && !switching ? prev : failure))
      }
    } finally {
      if (switching) finishUpdate()
    }
  }
  useLayoutEffect(() => {
    const saved = anchor.current
    anchor.current = undefined
    if (saved?.row.isConnected) {
      // Some browsers have already anchored the list by the time layout runs.
      const shift = saved.row.getBoundingClientRect().top - saved.top
      if (Math.abs(shift) >= 1) window.scrollBy(0, shift)
    }
    restoreListFocus.current?.()
    restoreListFocus.current = undefined
  }, [state])
  useLayoutEffect(() => {
    if (toast?.highlight) return reveal(toast.highlight)
  }, [toast])
  useLayoutEffect(() => {
    if (!failedMark || modal) return
    const notice = retryButton.current?.closest<HTMLElement>('.alert')
    if (!notice) return
    // On short screens the header and retry can be taller than the viewport.
    // Allow scrolling back to the profile and feed even with enlarged text.
    const revealRetry = () => keepInView(notice, 'nearest')
    revealRetry()
    const observer = new ResizeObserver(revealRetry)
    observer.observe(notice)
    window.addEventListener('resize', revealRetry)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', revealRetry)
    }
  }, [failedMark, modal])
  useLayoutEffect(() => {
    if (busy) return
    const mark = retryFocus.current
    retryFocus.current = undefined
    if (!mark) return
    const dialog = document.querySelector('dialog[open]')
    const control = dialog
      ? dialog.querySelector<HTMLButtonElement>('[data-mark]')
      : date === mark.date
        ? document.getElementById('item-' + mark.id)?.querySelector<HTMLButtonElement>('.check-button')
        : null
    // Keep an unrelated control focused if the user moved on during the request.
    const active = document.activeElement
    if (active !== control && active !== document.body && active !== dialog) return
    const target = failedMark && sameItemDay(failedMark, mark) ? retryButton.current : control
    if (target && target !== active) focusMarkControl(target)
  }, [busy, failedMark, date])
  useEffect(() => {
    load()
    const { refresh, stop } = watchForeground(() => {
      if (updating.current) pendingRefresh.current = true
      else load()
    })
    changes.current = openChannel('discipline-state')
    if (changes.current) {
      changes.current.onmessage = ({ data }) => {
        if (updating.current || data === space.current) refresh()
      }
    }
    // The usual poll covers suspended phones and slightly skewed device clocks.
    let midnight: number
    const scheduleMidnight = () => {
      midnight = window.setTimeout(() => {
        refresh()
        scheduleMidnight()
      }, msToMidnight() + 150)
    }
    scheduleMidnight()
    return () => {
      changes.current?.close()
      changes.current = null
      stop()
      clearTimeout(midnight)
    }
  }, [token])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 1700)
    return () => clearTimeout(timer)
  }, [toast])
  function act(action: Action, id = requestId()) {
    if (action.type === 'mark') id = priorRequest(failedMarks, space.current, action) ?? id
    const write = { action, id }
    if (!updating.current) return submit([write])
    // Keep distinct taps in order. A second tap on the same pending day is not an undo.
    if (action.type !== 'mark' || queue.current[0]?.action.type !== 'mark') return
    if (queue.current.some(({ action: other }) => other.type === 'mark' && sameItemDay(other, action)))
      return
    updateQueue([...queue.current, write])
  }
  async function submit(writes: Write[]) {
    if (updating.current) return
    updating.current = true
    sequence.current++
    setBusy(true)
    setError(undefined)
    setToast(undefined)
    updateQueue(writes)
    const marks: Mark[] = []
    let points: number | undefined = 0
    try {
      while (queue.current.length) {
        const write = queue.current[0]
        const a = write.action
        // Consume only the attempt being sent. A rejection must not discard
        // the retries that were still waiting behind it.
        const owner = space.current
        if (a.type === 'mark' && failedMarks.length)
          setFailedMarks((old) =>
            old.filter((m) => m.space !== owner || !sameItemDay(m.write.action, a)),
          )
        const { markDelta, replayed, createdId, ...next } = await request(space.current, {
          token,
          write,
        })
        if (
          a.type === 'archive' ||
          a.type === 'setParticipation' ||
          (a.type === 'mark' && modal?.type === 'detail')
        ) {
          restoreListFocus.current = rememberListFocus(a.id, a.type === 'mark' ? 'mark' : 'archive')
        }
        showState(next)
        setModal(undefined)
        if (markDelta !== 0) changes.current?.postMessage(next.space)
        updateQueue(queue.current.slice(1))
        if (a.type !== 'mark') {
          afterSave(a, next, createdId, replayed)
          return
        }
        marks.push(a)
        // A replay confirms an earlier write without reporting how many points it changed.
        points = points === undefined || markDelta === undefined ? undefined : points + markDelta
        if (queue.current.length) continue
        if (marks.length > 1) {
          const change = points ? ' · ' + (points > 0 ? '+' : '') + points + ' ⚡' : ''
          notify('План обновлён' + change, marks)
        } else if (replayed) notify('Уже сохранено', marks)
        else {
          // A consenting reader counts once while the copy has at least one mark.
          const item = next.items.find((i) => i.id === a.id)
          if (markDelta && item?.inspiration?.shareStart && item.log.length === (a.done ? 1 : 0)) {
            notify(
              a.done
                ? 'Старт учтён у автора · +' + markDelta + ' ⚡'
                : item.publications
                  ? 'Отметка снята. Старт не учтён. Публикации остались'
                  : 'Отметка снята. Старт больше не учитывается',
              marks,
            )
          } else if (a.done)
            notify(markDelta ? 'Выполнено! +' + markDelta + ' ⚡' : 'Уже выполнено', marks)
          else if (markDelta && item?.publications) notify('Отметка снята. Публикации остались', marks)
          else notify(markDelta === 0 ? 'Отметка уже снята' : 'Отметка снята', marks)
        }
      }
    } catch (e) {
      if (e instanceof PhoneAccessError && expired) return expired()
      if (e instanceof EditConflict) {
        showState(e.current)
        const type = queue.current[0]?.action.type
        setError({
          message: e.message,
          conflict: type !== 'mark' && type !== 'setThanks' && type !== 'setStartSharing',
        })
        return
      }
      const form = modal?.type === 'editor' || modal?.type === 'challenge' || modal?.type === 'profile'
      const remaining = queue.current
      const check = challengeCheck(state, remaining[0]?.action, e instanceof ConnectionError)
      if (check) {
        setChecks((all) => [
          ...all.filter((c) => c.space !== check.space || c.challenge !== check.challenge),
          check,
        ])
        showModal({
          type: 'checkChallenge',
          check,
          place: modal?.type === 'publicDetails' ? modal.place : undefined,
        })
        return
      }
      let message = (e as Error).message
      if (e instanceof ConnectionError && remaining[0]?.action.type === 'mark') {
        const owner = space.current
        setFailedMarks((old) => rememberMarks(old, owner, remaining, message))
        return
      }
      if (remaining.length > 1 && !(e instanceof ConnectionError))
        message += ' Проверьте остальные отметки.'
      setError({
        message,
        save: form && e instanceof ConnectionError,
        retry: !form && e instanceof ConnectionError ? remaining : undefined,
      })
    } finally {
      if (queue.current.length) updateQueue([])
      finishUpdate()
    }
  }
  function showFeed() {
    if (page === 'community') setFeedVersion((value) => value + 1)
    navigate('community')
  }
  function afterSave(a: Exclude<Action, Mark>, next: State, createdId?: string, replayed = false) {
    function saved(message: string, highlight?: Highlight) {
      setToast({ message: replayed ? 'Уже сохранено' : message, highlight })
    }
    if (a.type === 'create' && a.source) {
      navigate('day')
      const first = firstDay(a.plan, next.today)
      setDate(first > maxDate ? firstDay(a.plan, a.plan.date) : first)
      saved(
        next.items.find((i) => i.id === createdId)?.inspiration
          ? 'Привычка добавлена в план'
          : 'Запись удалена. Привычка сохранена у вас',
        createdId ? { kind: 'item', id: createdId, focus: true } : undefined,
      )
      return
    }
    if (a.type === 'setStartSharing') {
      const copy = next.items.find((i) => i.id === a.id)
      if (!copy?.inspiration?.shareStart) notify('Старт не учитывается')
      else notify(copy.log.length ? 'Старт учтён у автора' : 'Старт будет учтён после первой отметки')
    }
    if (a.type === 'setThanks') {
      const sent = next.items.find((i) => i.id === a.id)?.gratitude?.sent
      notify(sent ? 'Благодарность отправлена' : 'Благодарность убрана')
    }
    if (a.type === 'create' || a.type === 'edit') {
      // Reveal a new item even when the user switched kinds in the editor.
      if (a.type === 'create' && filter !== a.plan.kind) setFilter('all')
      const id = a.type === 'edit' ? a.id : createdId
      // The empty list's add button disappears on save. The global + button stays.
      const focus = a.type === 'edit' || (modal?.type === 'editor' && modal.fromEmpty)
      if (page === 'day') {
        const first = firstDay(a.plan, a.type === 'edit' && date < next.today ? next.today : date)
        setDate(first > maxDate ? firstDay(a.plan, a.plan.date) : first)
      } else if (page !== 'items') navigate('items')
      saved(
        a.type === 'edit'
          ? next.items.some((i) => i.id === a.id && i.publications)
            ? 'Сохранено. Публикации не изменились'
            : 'Изменения сохранены'
          : a.plan.kind === 'task'
            ? 'Задача создана'
            : 'Привычка создана',
        id ? { kind: 'item', id, focus } : undefined,
      )
    }
    if (a.type === 'moveToToday') {
      setDate(next.today)
      saved('Задача перенесена на сегодня', { kind: 'item', id: a.id, focus: true })
    }
    if (a.type === 'draft') {
      const id = a.previous?.id ?? createdId
      if (!a.previous) navigate('challenges')
      saved('Черновик сохранён', id ? { kind: 'challenge', id, focus: !!a.previous } : undefined)
    }
    if (a.type === 'publish') {
      saved('Челлендж доступен в этом профиле', { kind: 'challenge', id: a.id, focus: true })
    }
    if (a.type === 'publishPublic') {
      setBoard(fullCatalog)
      saved('Челлендж опубликован в сообществе', { kind: 'challenge', id: a.id, focus: true })
    }
    if (a.type === 'withdrawPublic') saved('Челлендж снят с публикации')
    if (a.type === 'setParticipation')
      saved(a.active ? 'Челлендж возвращён в план' : 'Челлендж перенесён в архив')
    if (a.type === 'shareAchievement') {
      showFeed()
      saved('Достижение опубликовано')
    }
    if (a.type === 'join' || a.type === 'joinPublic') {
      navigate('day')
      const joined = next.items.find((i) => i.challenge === a.challenge)
      if (joined) {
        const first = firstDay(joined, next.today)
        if (first <= maxDate) setDate(first)
      }
      saved(
        'Челлендж добавлен в план',
        joined ? { kind: 'item', id: joined.id, focus: true } : undefined,
      )
    }
    if (a.type === 'rename') saved(a.avatar ? 'Профиль сохранён' : 'Имя сохранено')
    if (a.type === 'archive') {
      if (a.archived && next.items.some((i) => i.id === a.id && i.publications))
        saved('В архиве. Публикации остались')
      else saved(a.archived ? 'Перенесено в архив' : 'Возвращено в план')
    }
  }
  if (!state)
    return (
      <div className="loading">
        <img src="/mark.svg" width={52} alt="" />
        <h2>{error?.message || 'Discipline'}</h2>
        {error?.refresh && (
          <button className="primary" onClick={() => load()}>
            Повторить
          </button>
        )}
      </div>
    )

  const item = modal && 'id' in modal ? state.items.find((i) => i.id === modal.id) : undefined
  const savedCopy =
    modal?.type === 'editor' && modal.copyId ? state.items.find((i) => i.id === modal.copyId) : undefined
  const linked = postSource && state.items.find((i) => i.id === postSource.id)
  const copies = new Map<string, Item>()
  if (page === 'community') {
    for (const i of state.items) if (i.inspiration) copies.set(i.inspiration.post, i)
  }
  const actions = {
    state,
    busy,
    open: (i: Item) => {
      let selectedDay = page === 'day' ? date : state.today
      if (i.kind === 'task') selectedDay = i.date
      else if (
        (page === 'challenges' || modal?.type === 'publicDetails' || modal?.type === 'checkChallenge') &&
        finished(i)
      )
        selectedDay = i.log.at(-1)!.date
      else if (
        (page === 'challenges' || modal?.type === 'publicDetails' || modal?.type === 'checkChallenge') &&
        periodEnded(i, state.today)
      )
        selectedDay = lastChallengeDay(i)
      setModal({ type: 'detail', id: i.id, date: selectedDay })
    },
    mark: (i: Item, d: string, keyboard: boolean, selected?: number) => {
      const entry = entryOn(i, d)
      const stage = entry?.stage ?? selected ?? nextStage(i)
      const mark: Mark = { type: 'mark', id: i.id, date: d, done: !entry, stage }
      retryFocus.current = keyboard ? mark : undefined
      act(mark)
    },
  }
  const editor = { type: 'editor', kind: filter === 'task' ? 'task' : 'habit' } as const
  const addFirst = () => setModal({ ...editor, fromEmpty: true })
  const create = () => setModal(page === 'challenges' ? { type: 'challenge' } : editor)
  const level = summary(state.items).level
  const selected = date === state.today
  const day = page === 'day'
  const demoFeed = socialDemo && day && state.space !== 'demo'
  const profile = (
    <button className="profile" aria-label="Мой профиль" onClick={() => setModal({ type: 'profile' })}>
      {state.space === 'demo' ? (
        <img src="/avatar.svg" alt="" />
      ) : (
        <Avatar name={state.name} avatar={state.avatar} />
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
      <button
        className={p === 'community' ? 'desktop-only' : undefined}
        aria-current={page === p ? 'page' : undefined}
        onClick={() => navigate(p)}
      >
        <Icon size={22} strokeWidth={2} />
        {pages[p]}
      </button>
    )
  }
  function handleAlert(keyboard: boolean, resend?: Write[]) {
    // Keyboard activation removes the focused button until the request finishes.
    if (keyboard) retryFocus.current = failedMark
    if (resend) submit(resend)
    else {
      if (failedMark) setFailedMarks((old) => old.filter((m) => !visibleFailures.includes(m)))
      setError(undefined)
    }
  }
  const uncertainPost = modal?.type === 'share' && lastFailed?.type === 'shareAchievement'
  const uncertainThanks = modal?.type === 'thanks' && lastFailed?.type === 'setThanks'
  const retryMarks = retry?.flatMap(({ action }) => (action.type === 'mark' ? [action] : []))
  const alert = error && !(savedCopy && (error.conflict || error.save)) && (
    <div className="alert" role="alert">
      <span id="save-error">
        {!!retryMarks?.length && <RetryMarks marks={retryMarks} state={state} />}
        {error.message}
        {error.conflict && !item?.archived && !(modal?.type === 'editor' && modal.idea) && (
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
        <button
          className="retry"
          disabled={busy}
          aria-describedby="save-error"
          ref={retryButton}
          onClick={(event) => handleAlert(event.detail === 0, retry)}
        >
          Повторить
        </button>
      )}
      {!uncertainPost && !uncertainThanks && (
        <button
          type="button"
          className="dismiss"
          disabled={busy}
          aria-label="Скрыть ошибку"
          onClick={(event) => handleAlert(event.detail === 0)}
        >
          <X size={18} />
        </button>
      )}
    </div>
  )
  const saveFailure = error?.save && alert
  const close = () => {
    if (
      modal?.type === 'checkChallenge' &&
      modal.check.intent === 'publishPublic' &&
      unchecked.includes(modal.check)
    )
      returning.current = { keys: ['check-' + modal.check.challenge], top: 100, sheet: false }
    else if (modal?.type === 'publicDetails' || modal?.type === 'checkChallenge')
      returning.current = modal.place
    setModal(undefined)
  }
  const openPlan = (day: string, rowId?: string) => {
    if (modal) close()
    navigate('day')
    selectDay(day, rowId)
  }
  const results = state.space === 'demo' ? [] : state.items.filter(canShareResult)
  const forDate = (day?: string) => (day ? results.filter((i) => entryOn(i, day)) : results)
  const previewResult = (snapshot: Item, from?: Extract<Modal, { type: 'chooseResult' }>) =>
    setModal({ type: 'share', snapshot, request: requestId(), from })
  const offerResults = (day?: string) => {
    const choices = forDate(day)
    if (!choices.length) return undefined
    return () =>
      choices.length === 1 ? previewResult(choices[0]) : setModal({ type: 'chooseResult', date: day })
  }
  const previewChallenge = (draft: LocalChallenge) =>
    setModal({ type: 'publishPublic', draft, request: requestId() })
  const editDraft = (draft?: LocalChallenge) => setModal({ type: 'challenge', draft })
  const showChallenge = (challenge: string, source?: HTMLButtonElement) =>
    setModal({ type: 'publicDetails', challenge, place: rememberPlace(source) })
  const openIdea = (idea: Idea) => {
    const existing = copies.get(idea.id)
    if (existing) actions.open(existing)
    else setModal({ type: 'editor', kind: 'habit', idea })
  }
  const openBoard = (options: CatalogFilter) => {
    navigate('challenges')
    setBoard(options)
    load()
  }
  const explore = () => openBoard(fullCatalog)
  return (
    <div className="shell">
      <aside>
        <button className="brand desktop-only" onClick={() => navigate('day')}>
          <img src="/mark.svg" alt="" />
          <span>Discipline{installationName && <small>{installationName}</small>}</span>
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
          {state.space !== 'demo' && link('community')}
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
            <div className={page === 'community' ? 'page-title community-title' : 'page-title'}>
              <h1>
                {visit
                  ? visit.id === state.space
                    ? 'Как меня видят'
                    : 'Профиль'
                  : day && !selected
                    ? formatDay(date)
                    : pages[page]}
              </h1>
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
                      if (e.target.value && e.target.validity.valid) selectDay(e.target.value)
                    }}
                  />
                </label>
                {!selected && (
                  <button className="text-button" onClick={() => selectDay(state.today)}>
                    Сегодня
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="mobile-only mobile-profile">
            {state.space !== 'demo' && page !== 'community' && !demoFeed && (
              <button
                className="community-open"
                aria-label="Лента сообщества"
                onClick={() => navigate('community')}
              >
                <UsersRound size={18} aria-hidden="true" />
                Лента
              </button>
            )}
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
          {day && state.space === 'demo' && (
            <button className="personal-entry" disabled={busy} onClick={() => load('personal')}>
              <UsersRound size={18} aria-hidden="true" />
              Личный план и лента
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          )}
          <button className="primary desktop-only" onClick={create}>
            <Plus size={20} />
            {page === 'challenges' ? 'Создать челлендж' : 'Добавить'}
          </button>
        </header>
        {demoFeed && (
          <div className="demo-community">
            <span>
              {installationName} · <bdi>{state.name}</bdi>
            </span>
            <button className="text-button" onClick={() => navigate('community')}>
              <UsersRound size={18} /> Лента друзей <ChevronRight size={16} />
            </button>
          </div>
        )}
        {!modal && alert}
        {!modal &&
          unchecked.map((check) => (
            <button
              key={check.challenge}
              id={'check-' + check.challenge}
              className="challenge-reminder"
              disabled={busy}
              onClick={() => {
                setModal({ type: 'checkChallenge', check })
                load()
              }}
            >
              {checkLabel(check)} · {check.title}
            </button>
          ))}
        {day && (
          <Dashboard
            key={state.space}
            {...actions}
            filter={filter === 'archived' ? 'all' : filter}
            setFilter={setFilter}
            add={addFirst}
            pending={pending}
            date={date}
            go={selectDay}
            more={() => navigate('challenges')}
            progress={() => navigate('stats')}
            share={selected ? offerResults(date) : undefined}
            welcomeActions={{
              add: (kind) => setModal({ type: 'editor', kind, fromEmpty: true }),
              feed: () => navigate('community'),
              explore,
              visit: visitProfile,
              openIdea,
              showChallenge,
            }}
            move={(i) => act({ type: 'moveToToday', id: i.id, date: i.date })}
          />
        )}
        {page === 'items' && (
          <Library key={state.space} {...actions} filter={filter} setFilter={setFilter} add={addFirst} />
        )}
        {basePage === 'challenges' && (!visit || board) && (
          <div hidden={!!visit}>
            <Challenges
              {...actions}
              unchecked={new Map(unchecked.map((c) => [c.challenge, checkLabel(c)]))}
              act={act}
              board={board}
              selectBoard={setBoard}
              refresh={() => load()}
              show={showChallenge}
              preview={previewChallenge}
              editDraft={editDraft}
            />
          </div>
        )}
        {page === 'stats' && state.space !== 'demo' && (
          <div className="progress-tabs">
            <Tabs labels={progressTabs} value={progress} select={setProgress} />
          </div>
        )}
        {page === 'stats' && state.space !== 'demo' && progress !== 'personal' && (
          <DisciplineView
            ready={modal ? undefined : resumeBrowsing}
            key={state.space + progress}
            space={state.space}
            token={token}
            expired={expired}
            today={state.today}
            impact={progress === 'impact'}
            scope={scope}
            select={setScope}
            visit={visitProfile}
            habits={() => {
              navigate('items')
              setFilter('habit')
            }}
            mine={() => navigate('challenges')}
            challenges={explore}
          />
        )}
        {page === 'stats' && (state.space === 'demo' || progress === 'personal') && (
          <Stats
            state={state}
            support={() => navigate('community')}
            share={offerResults()}
            open={(item, date) => setModal({ type: 'detail', id: item.id, date })}
            plan={openPlan}
            start={() => setModal({ type: 'editor', kind: 'habit' })}
          />
        )}
        {page === 'community' && state.space !== 'demo' && (
          <Community
            habitPosts={
              linked && postSource
                ? {
                    ids: new Set(linked.publications?.map((post) => post.id)),
                    back: () => setModal(postSource),
                    clear: () => setPostSource(undefined),
                  }
                : undefined
            }
            returningTo={modal?.type === 'publicDetails' ? modal.place?.keys[0] : undefined}
            ready={modal ? undefined : resumeBrowsing}
            key={state.space + feedVersion}
            space={state.space}
            name={state.name}
            avatar={state.avatar}
            profile={visit?.id}
            visit={visitProfile}
            ranking={() => {
              navigate('stats')
              setProgress('ranking')
            }}
            today={state.today}
            challenges={state.publicChallenges}
            invitations={discover(state, invitations)}
            browseInvitations={() => openBoard(invitations)}
            showChallenge={showChallenge}
            refreshPlan={() => load()}
            notify={notify}
            share={offerResults()}
            token={token}
            expired={expired}
            ideas={{
              has: (id) => copies.has(id),
              open: openIdea,
            }}
            habits={() => {
              navigate('items')
              setFilter('habit')
            }}
          />
        )}
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast.marks?.some((mark) => mark.date !== state.today || (day && mark.date !== date)) &&
            markDates(toast.marks, state.today) + ' · '}
          {toast.message}
        </div>
      )}
      {modal && (
        <Sheet
          title={sheetTitle(modal, item, state.space)}
          busy={busy}
          close={close}
          key={modal.type + formKey}
        >
          {!saveFailure &&
            (modal.type !== 'checkChallenge' || !unchecked.includes(modal.check)) &&
            alert}
          {modal.type === 'checkChallenge' && (
            <VerifyChallenge
              preview={previewChallenge}
              edit={editDraft}
              check={modal.check}
              state={state}
              pending={unchecked.includes(modal.check)}
              failed={!!error?.refresh}
              refresh={() => load()}
              open={actions.open}
              close={close}
              conditions={() => {
                if (page === 'challenges' && modal.check.intent === 'publishPublic' && !board)
                  setBoard(fullCatalog)
                setModal({ type: 'publicDetails', challenge: modal.check.challenge, place: modal.place })
              }}
            />
          )}
          {modal.type === 'editor' && (
            <Editor
              mode="plan"
              failure={saveFailure}
              item={item}
              idea={modal.idea}
              savedCopy={savedCopy && { item: savedCopy, open: () => actions.open(savedCopy) }}
              kind={modal.kind}
              date={day ? date : state.today}
              busy={busy}
              save={act}
            />
          )}
          {modal.type === 'challenge' && (
            <Editor
              mode="challenge"
              failure={saveFailure}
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
          {modal.type === 'publishPublic' && (
            <PublishPreview
              draft={modal.draft}
              today={state.today}
              close={close}
              publish={() =>
                act(
                  { type: 'publishPublic', id: modal.draft.id, version: modal.draft.version },
                  modal.request,
                )
              }
            />
          )}
          {modal.type === 'publicDetails' && (
            <PublicDetails
              id={modal.challenge}
              visit={visitProfile}
              state={state}
              act={act}
              open={actions.open}
              close={close}
            />
          )}
          {modal.type === 'profile' && (
            <Profile
              state={state}
              busy={busy}
              failure={saveFailure}
              save={act}
              switchSpace={load}
              preview={() => state.space !== 'demo' && visitProfile(state.space)}
              logout={logout}
            />
          )}
          {modal.type === 'phone' && (
            <Phone
              close={close}
              demoOwner={
                socialDemo
                  ? state.space === 'personal'
                    ? state.name
                    : 'Демопрофиль владельца'
                  : undefined
              }
            />
          )}
          {modal.type === 'thanks' && (
            <ThanksPreview
              current={item?.gratitude}
              version={modal.version}
              uncertain={uncertainThanks}
              back={() => setModal({ type: 'detail', id: modal.id, date: modal.date })}
              change={() =>
                act(
                  {
                    type: 'setThanks',
                    id: modal.id,
                    post: modal.post,
                    version: modal.version,
                    sent: !modal.sent,
                  },
                  modal.request,
                )
              }
            />
          )}
          {modal.type === 'chooseResult' && state.space !== 'demo' && (
            <ChooseResult items={forDate(modal.date)} choose={(item) => previewResult(item, modal)} />
          )}
          {uncertainPost && (
            <div className="stack">
              <p>
                Запись могла появиться в сообществе. При повторе второй записи не будет. Проверить и
                убрать публикацию можно в разделе «Мои записи».
              </p>
              <button
                className="secondary"
                onClick={() => {
                  close()
                  showFeed()
                }}
              >
                Проверить ленту
              </button>
            </div>
          )}
          {modal.type === 'share' && !uncertainPost && state.space !== 'demo' && (
            <SharePreview
              space={state.space}
              name={state.name}
              item={modal.snapshot}
              current={state.items.find((i) => i.id === modal.snapshot.id)}
              chooseAgain={modal.from && (() => setModal(modal.from))}
              close={close}
              publish={() =>
                act(
                  {
                    type: 'shareAchievement',
                    id: modal.snapshot.id,
                    version: modal.snapshot.version,
                    count: modal.snapshot.log.length,
                  },
                  modal.request,
                )
              }
            />
          )}
          {modal.type === 'detail' && item && (
            <Details
              {...actions}
              item={item}
              date={modal.date}
              plan={openPlan}
              publications={() => {
                close()
                showFeed()
                setPostSource(modal)
              }}
              edit={() => setModal({ type: 'editor', id: item.id, kind: item.kind })}
              archive={() =>
                act(
                  item.sharedChallenge
                    ? {
                        type: 'setParticipation',
                        id: item.id,
                        version: item.version,
                        active: item.archived,
                      }
                    : { type: 'archive', id: item.id, archived: !item.archived },
                )
              }
              sharing={(shareStart) => {
                if (item.inspiration)
                  act({
                    type: 'setStartSharing',
                    id: item.id,
                    shareStart,
                    version: item.inspiration.version,
                  })
              }}
              thank={() => {
                if (item.inspiration && item.gratitude)
                  setModal({
                    type: 'thanks',
                    id: item.id,
                    date: modal.date,
                    post: item.inspiration.post,
                    version: item.gratitude.version,
                    sent: item.gratitude.sent,
                    request: requestId(),
                  })
              }}
              share={() => previewResult(item)}
            />
          )}
        </Sheet>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  local ? (
    <App />
  ) : (
    <PhoneLogin>
      {(session, expired, logout) => (
        <App key={session.owner} session={session} expired={expired} logout={logout} />
      )}
    </PhoneLogin>
  ),
)
