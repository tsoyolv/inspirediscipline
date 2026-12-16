import { useId, useLayoutEffect, useRef, useState, type ReactNode, type ComponentProps } from 'react'
import {
  Apple,
  Bike,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Coffee,
  Dumbbell,
  Flame,
  Footprints,
  GlassWater,
  Heart,
  Hourglass,
  Moon,
  Music,
  Pencil,
  Phone,
  Sprout,
  Sun,
  Target,
  Trophy,
  X,
  Zap,
} from 'lucide-react'
import {
  areas,
  entryOn,
  finished,
  goalProgress,
  nextStage,
  scheduleAt,
  scheduled,
  habitSeries,
  weekdays,
  type AvatarName,
  type Item,
  type SymbolName,
} from '../shared/model.js'
import { returnStatus } from '../shared/progress.js'
import { installationName, socialDemo } from './session.js'

export function InstallationNote() {
  if (!installationName) return null
  return (
    <div className={socialDemo ? 'installation-note temporary' : 'installation-note'}>
      <strong>{installationName}</strong>
      <span>
        {socialDemo
          ? 'После остановки демо новые профили и изменения исчезнут.'
          : 'Планы и профили сохраняются на Mac отдельно от основной версии.'}
      </span>
    </div>
  )
}

const icons = {
  water: [GlassWater, 'blue', 'Вода'],
  sport: [Dumbbell, 'orange', 'Спорт'],
  book: [BookOpen, 'purple', 'Книга'],
  walk: [Footprints, 'green', 'Шаги'],
  work: [BriefcaseBusiness, 'yellow', 'Работа'],
  phone: [Phone, 'pink', 'Звонок'],
  moon: [Moon, 'purple', 'Сон'],
  sun: [Sun, 'yellow', 'Солнце'],
  music: [Music, 'blue', 'Музыка'],
  heart: [Heart, 'pink', 'Сердце'],
  plant: [Sprout, 'green', 'Растение'],
  bike: [Bike, 'blue', 'Велосипед'],
  coffee: [Coffee, 'orange', 'Кофе'],
  pencil: [Pencil, 'purple', 'Учёба'],
  apple: [Apple, 'pink', 'Питание'],
  goal: [Target, 'orange', 'Цель'],
} as const
export const iconTitle = (name: SymbolName) => icons[name][2]
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ru') : undefined
export function Avatar({ name, avatar }: { name: string; avatar?: AvatarName }) {
  const [Picture, style] = avatar ? icons[avatar] : []
  return (
    <span className={'initial' + (style ? ' ' + style : '')} data-avatar={avatar} aria-hidden="true">
      {Picture ? (
        <Picture size={23} strokeWidth={2} />
      ) : (
        (graphemes?.segment(name).containing(0)?.segment ?? Array.from(name)[0])
      )}
    </span>
  )
}
export function Icon({ name }: { name: SymbolName }) {
  const [Picture, style] = icons[name]
  return (
    <span className={'icon ' + style}>
      <Picture aria-hidden="true" size={23} strokeWidth={2} />
    </span>
  )
}
export const formatDay = (
  day: string,
  opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' },
) => new Date(day).toLocaleDateString('ru-RU', { ...opts, timeZone: 'UTC' })
export const formatPlanDate = (day: string, today: string) =>
  formatDay(day, {
    day: 'numeric',
    month: 'long',
    year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  })
export const repeatLabel = (days: number[]) =>
  days.length === 7 ? 'Каждый день' : days.map((d) => weekdays[d - 1]).join(', ')
const plurals = new Intl.PluralRules('ru')
export function days(count: number) {
  const form = plurals.select(count)
  return count + (form === 'one' ? ' день' : form === 'few' ? ' дня' : ' дней')
}
export function pointLabel(total: number) {
  const form = plurals.select(total)
  return form === 'one' ? 'очко' : form === 'few' ? 'очка' : 'очков'
}
export function completionText(count: number) {
  const form = plurals.select(count)
  return count + (form === 'one' ? ' выполнение' : form === 'few' ? ' выполнения' : ' выполнений')
}
export const percent = (n: number, total: number) =>
  total ? Math.min(100, Math.round((100 * n) / total)) : 0
export function Bar({ n, total }: { n: number; total: number }) {
  return (
    <div className="bar" aria-hidden="true">
      <div style={{ width: percent(n, total) + '%' }} />
    </div>
  )
}
export function revealField(dialog: HTMLDialogElement, field: Element) {
  const bounds = dialog.getBoundingClientRect()
  let rect = field.getBoundingClientRect()
  const style = getComputedStyle(dialog)
  const end = bounds.bottom - parseFloat(style.scrollPaddingBottom)
  const start = bounds.top + parseFloat(style.scrollPaddingTop)
  // Keep the connection message and the submit button together when the keyboard moves.
  // On a very short landscape screen prioritise the focused control.
  const action = field.closest('.save-action')?.getBoundingClientRect()
  if (action && action.height <= end - start) rect = action
  // Save actions can have a description above the button. The group already
  // includes that text when it fits. On short screens keep the button visible.
  const description = !action && field.getAttribute('aria-describedby')
  const hint = description ? document.getElementById(description) : null
  const bottom = hint?.getBoundingClientRect().bottom ?? rect.bottom
  if (hint && (bottom > end || rect.top < start + 30)) {
    // Keep the label, control and its hint together when the keyboard opens.
    dialog.scrollTop += (rect.top - 30 + bottom - start - end) / 2
  } else if (rect.bottom > end) dialog.scrollTop += rect.bottom - end
  else if (rect.top < start) dialog.scrollTop += rect.top - start
}

export function SaveButton({ failure, ...props }: ComponentProps<'button'> & { failure?: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null)
  const failed = !!failure
  useLayoutEffect(() => {
    const button = ref.current
    const dialog = button?.closest('dialog')
    if (!failed || !button || !dialog) return
    button.focus({ preventScroll: true })
    revealField(dialog, button)
  }, [failed])
  return (
    <div className="save-action">
      {failure}
      <button {...props} type="submit" ref={ref} />
    </div>
  )
}

export function useFieldError<Field extends string>() {
  const id = useId()
  const ref = useRef<HTMLParagraphElement>(null)
  const [issue, setIssue] = useState<{ field: Field; message: string }>()
  useLayoutEffect(() => {
    const form = ref.current?.closest('form')
    const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]')
    const dialog = form?.closest('dialog')
    if (!field || !dialog) return
    const control = field.querySelector('button') ?? field
    control.focus({ preventScroll: true })
    revealField(dialog, field)
  }, [issue])
  return {
    report: (field: Field, message: string) => setIssue({ field, message }),
    clear: (...fields: Field[]) => {
      if (issue && fields.includes(issue.field)) setIssue(undefined)
    },
    props: (field: Field) =>
      issue?.field === field ? { 'aria-invalid': true, 'aria-describedby': id } : {},
    hint: (...fields: Field[]) =>
      issue && fields.includes(issue.field) ? (
        <p id={id} ref={ref} className="field-error" role="alert">
          {issue.message}
        </p>
      ) : null,
  }
}

export function Sheet({
  title,
  busy,
  close,
  children,
}: {
  title: string
  busy: boolean
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // The soft keyboard can shrink just the visual viewport, leaving 100dvh unchanged.
    const viewport = window.visualViewport
    let frame = 0
    const fit = () => {
      if (viewport && viewport.scale !== 1) return
      const height = viewport?.height ?? innerHeight
      // The visible part of a landscape page can also be panned above the keyboard.
      const top = viewport?.offsetTop ?? 0
      const bottom = Math.max(0, innerHeight - height - top)
      dialog.style.setProperty('--visible-height', height + 'px')
      dialog.style.top = top + 'px'
      dialog.style.bottom = bottom + 'px'
      const field = document.activeElement
      if (field && field !== dialog && dialog.contains(field)) {
        revealField(dialog, field.closest('[aria-invalid="true"]') ?? field)
      }
    }
    const resize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    }
    fit()
    window.addEventListener('resize', resize)
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      // Close before React removes the dialog so native focus restoration still works.
      dialog.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="modal-heading"
      aria-busy={busy}
      onCancel={(event) => {
        if (busy) event.preventDefault()
        else close()
      }}
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) close()
      }}
    >
      <fieldset className="sheet" disabled={busy}>
        <div className="sheet-heading">
          <h2 id="modal-heading">{title}</h2>
          <button aria-label="Закрыть" className="round" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </fieldset>
    </dialog>
  )
}
export function Tabs<T extends string>({
  labels,
  value,
  select,
}: {
  labels: Record<T, string>
  value: T
  select: (value: T) => void
}) {
  return (
    <div className="tabs">
      {(Object.keys(labels) as T[]).map((key) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => select(key)}>
          {labels[key]}
        </button>
      ))}
    </div>
  )
}
export function Points({ value }: { value: number }) {
  return (
    <span className="points">
      <Zap size={15} strokeWidth={2.2} fill="currentColor" />+{value}
    </span>
  )
}
// Prefer an unchanged row near the middle of the visible list. A time edit can
// move the first row away or insert another row immediately below it.
export function visibleRow(before: Item[], after: Item[]) {
  if (window.scrollY <= 0) return
  const list = document.querySelector('.plan, .library')?.getBoundingClientRect()
  if (!list) return
  const style = getComputedStyle(document.documentElement)
  const top = parseFloat(style.scrollPaddingTop)
  const bottom = window.innerHeight - parseFloat(style.scrollPaddingBottom)
  let row = document.elementFromPoint(list.left + list.width / 2, top)?.closest('.item')
  if (!row) return
  const versions = new Map(after.map((item) => [item.id, item.version]))
  const changed = new Set(
    before.filter((i) => i.version !== versions.get(i.id)).map((i) => 'item-' + i.id),
  )
  const stable = []
  while (row?.matches('.item')) {
    const y = row.getBoundingClientRect().top
    if (y >= bottom) break
    if (!changed.has(row.id)) stable.push({ row, top: y })
    row = row.nextElementSibling
  }
  return stable[Math.floor(stable.length / 2)]
}

export function keepInView(row: HTMLElement, align: 'start' | 'end' | 'nearest' = 'start') {
  const bounds = row.getBoundingClientRect()
  const style = getComputedStyle(document.documentElement)
  const top = parseFloat(style.scrollPaddingTop)
  // When the list shrinks at the end of the page, WebKit briefly reports the
  // fixed notice at its old position. Its height and bottom inset stay valid.
  const notice = document.querySelector('.toast')
  const reserved = notice
    ? notice.getBoundingClientRect().height + parseFloat(getComputedStyle(notice).bottom)
    : parseFloat(style.scrollPaddingBottom)
  // WebKit can resolve the root's rem-based scroll padding at the default
  // font size even when the bottom navigation has grown with the text.
  const navTop = document.querySelector('.shell > aside')?.getBoundingClientRect().top
  const bottom = Math.min(window.innerHeight - reserved, navTop || window.innerHeight) - 8
  if (bounds.top >= top && bounds.bottom <= bottom) return
  const spare = bottom - top - bounds.height
  // The return card stays in place. Move just enough to uncover its action.
  if (align === 'nearest' && spare >= 0) {
    window.scrollBy(0, bounds.top < top ? bounds.top - top : bounds.bottom - bottom)
    return
  }
  // Center moved rows above the notice. On taller cards keep the controls in view.
  const offset = spare >= 0 ? spare / 2 : align === 'start' ? 0 : spare
  window.scrollBy(0, bounds.top - top - offset)
}

// A response can be lost after the write succeeded. Check the current feed
// without replaying the action, next to the control that initiated it.
export function VerifyChange({
  message,
  refresh,
  buttonId,
  busy,
}: {
  message: string
  refresh: (button: HTMLButtonElement) => Promise<boolean>
  buttonId?: string
  busy?: boolean
}) {
  const alert = useRef<HTMLDivElement>(null)
  const description = useId()
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    if (alert.current) keepInView(alert.current, 'nearest')
  }, [failed])
  return (
    <div role="alert" className="alert" ref={alert}>
      <span id={description}>
        {failed ? 'Проверить пока не удалось. Проверьте Wi-Fi и нажмите «Обновить».' : message}
      </span>
      <button
        className="retry"
        id={buttonId}
        aria-describedby={description}
        disabled={checking || busy}
        onClick={async (event) => {
          setChecking(true)
          setFailed(!(await refresh(event.currentTarget)))
          setChecking(false)
        }}
      >
        {checking ? 'Проверяем…' : 'Обновить'}
      </button>
    </div>
  )
}

export function focusMarkControl(control: HTMLButtonElement) {
  control.focus({ preventScroll: true })
  const dialog = control.closest('dialog')
  if (dialog) revealField(dialog, control)
  else if (!control.closest('.alert')) keepInView(control)
}

// Keep identifiers, never detached DOM nodes or copies of a previous feed.
// In particular an author can have several posts with identical names.
export function rememberPlace(control?: HTMLElement | null) {
  if (!control?.id) return
  const group = control.id.split('-')[0] + '-'
  const ids = Array.from(
    document.querySelectorAll<HTMLElement>(control.tagName + '[id^="' + group + '"]'),
    (b) => b.id,
  )
  const at = ids.indexOf(control.id)
  return {
    keys: [control.id, ids[at + 1], ids[at - 1]],
    top: control.getBoundingClientRect().top,
    sheet: !!control.closest('dialog'),
  }
}

export type BrowsePlace = ReturnType<typeof rememberPlace>

export function restorePlace(place: BrowsePlace) {
  if (!place) return
  const target =
    place.keys
      .map((key) => key && document.getElementById(key))
      .find((el) => el && el.getClientRects().length > 0) ||
    document.querySelector<HTMLElement>(
      place.sheet
        ? 'dialog .sheet-heading button'
        : '.community-nav button[aria-pressed=true], .community-nav button, .challenge-browser .round, .rank-board [aria-pressed=true], .welcome-community button',
    )
  if (!target) return
  const dialog = target.closest('dialog')
  const delta = target.getBoundingClientRect().top - place.top
  if (dialog) {
    dialog.scrollTop += delta
    revealField(dialog, target)
  } else {
    window.scrollBy(0, delta)
    keepInView(target)
  }
  target.focus({ preventScroll: true })
}

// Use the rendered order, including the current filter and expanded overdue tasks.
// The original row can survive archiving when it has a mark on the selected day.
export function rememberListFocus(id: string, action: 'archive' | 'mark') {
  const titles = () => document.querySelectorAll<HTMLButtonElement>('.item-open, .late[open] .left')
  // Regular marks leave their button in place. Only overdue tasks leave the list.
  const current =
    document.getElementById('overdue-' + id) ??
    (action === 'archive' &&
      document.getElementById('item-' + id)?.querySelector<HTMLButtonElement>('.item-open'))
  if (!current) return
  const index = Array.from(titles()).findIndex((el) => el === current)
  if (index < 0) return
  return () => {
    const remaining = titles()
    const target = current.isConnected
      ? current
      : (remaining[Math.min(index, remaining.length - 1)] ??
        document.querySelector<HTMLButtonElement>('.tabs [aria-pressed=true]'))
    if (!target) return
    target.focus({ preventScroll: true })
    keepInView(target)
  }
}

export type Highlight = {
  kind: 'item' | 'challenge' | 'result' | 'practice'
  id: string
  focus?: boolean
}

export function reveal({ kind, id, focus }: Highlight) {
  const row = document.getElementById(kind + '-' + id)
  if (!row) return
  // Lay out the replacement card before focusing it. WebKit can otherwise
  // ignore focus immediately after a touch closes the native dialog.
  keepInView(row, kind === 'practice' ? 'nearest' : kind !== 'item' && focus ? 'end' : 'start')
  if (focus) {
    const control = row instanceof HTMLButtonElement ? row : row.querySelector('button')
    control?.focus({ preventScroll: true })
  }
  row.dataset.highlighted = ''
  return () => row.removeAttribute('data-highlighted')
}

export function ItemRow({
  item,
  date,
  today,
  open,
  onMark,
  busy,
  saving,
}: {
  item: Item
  date?: string
  today: string
  open: () => void
  onMark?: (keyboard: boolean) => void
  busy: boolean
  saving?: boolean
}) {
  const entry = date ? entryOn(item, date) : undefined
  const stage = entry?.stage ?? nextStage(item)
  const checked = !!entry
  const run =
    date && (!item.challenge || date === today)
      ? habitSeries(item, date < today ? date : today, today).next().value
      : undefined
  const count = run?.count ?? 0
  const returning = run && date === today ? returnStatus(item, today, run) : undefined
  const label = item.challenge ? 'Челлендж' : item.kind === 'habit' ? 'Привычка' : 'Задача'
  const rule = date ? scheduleAt(item, date) : item
  const amount = entry?.points ?? rule.points
  return (
    <div className={'item' + (checked ? ' complete' : '')} id={'item-' + item.id}>
      <button className="item-open" onClick={open}>
        <Icon name={item.icon} />
        <span className="grow">
          <strong>{item.title}</strong>
          {stage && (
            <span className="stage-hint" id={'stage-' + item.id}>
              {entry || (date && date <= today) ? 'Этап ' + stage : 'Далее'} ·{' '}
              {item.rules?.stages?.[stage - 1]}
            </span>
          )}
          <span className="meta">
            {date ? (
              <>
                {rule.time && (
                  <span>
                    <Clock3 size={13} />
                    {rule.time}
                  </span>
                )}
                {item.challenge && (
                  <span className="trophy">
                    <Trophy size={14} />
                    {goalProgress(item, date, today)}/{item.target}
                  </span>
                )}
                {count > 0 && !item.challenge && (
                  <span className="flame">
                    <Flame size={14} fill="currentColor" />
                    {count}
                  </span>
                )}
                {item.archived && <span>В архиве</span>}
                {returning && (
                  <span className="return-tag">
                    <Sprout size={14} />
                    {returning === 'returned' ? 'С возвращением' : 'Продолжить'}
                  </span>
                )}
                {!item.archived &&
                  !returning &&
                  (!rule.time || (item.kind === 'task' && !count)) &&
                  !item.challenge && <span>{label}</span>}
              </>
            ) : (
              <>
                <span>
                  {item.kind === 'task' ? formatPlanDate(item.date, today) : repeatLabel(item.days)}
                </span>
                <span>
                  {item.archived
                    ? 'В архиве'
                    : !finished(item)
                      ? areas[item.area]
                      : item.kind === 'habit' && !item.challenge
                        ? completionText(item.log.length)
                        : 'Цель достигнута'}
                </span>
              </>
            )}
          </span>
        </span>
      </button>
      <Points value={amount} />
      {onMark && date && scheduled(item, date) ? (
        <button
          className="check-button"
          role="checkbox"
          aria-checked={checked}
          aria-label={item.title}
          aria-describedby={
            [stage && 'stage-' + item.id, date > today && 'future-marks'].filter(Boolean).join(' ') ||
            undefined
          }
          aria-busy={saving || undefined}
          aria-disabled={busy || saving || undefined}
          onClick={busy || saving ? undefined : (event) => onMark(event.detail === 0)}
          disabled={item.archived || date > today || (!!item.challenge && finished(item) && !checked)}
          title={
            saving
              ? 'Сохраняем отметку…'
              : item.archived
                ? 'В архиве'
                : date > today
                  ? 'День ещё не наступил'
                  : checked
                    ? 'Снять отметку'
                    : 'Выполнить'
          }
        >
          <span>
            {saving ? (
              <Hourglass size={16} />
            ) : checked ? (
              <Check size={18} strokeWidth={3.1} />
            ) : date > today ? (
              <CalendarDays size={14} aria-hidden="true" />
            ) : null}
          </span>
        </button>
      ) : (
        <button aria-label={'Подробнее · ' + item.title} onClick={open} className="round">
          <ChevronRight size={19} />
        </button>
      )}
    </div>
  )
}
