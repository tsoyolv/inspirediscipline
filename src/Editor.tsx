import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import {
  areas,
  canStart,
  daily,
  firstDay,
  maxDate,
  maxStages,
  minDate,
  stageLength,
  shift,
  symbols,
  weekdays,
  weekday,
  type Action,
  type Area,
  type Item,
  type Plan,
  type ChallengeSpec,
} from '../shared/model.js'
import {
  formatPlanDate,
  Icon,
  iconTitle,
  repeatLabel,
  revealField,
  SaveButton,
  Tabs,
  useFieldError,
} from './ui.js'
import { requestId } from './api.js'
import type { Idea } from '../shared/community.js'
import { StartSharing } from './Feed.js'

function suggestedEnd(plan: Plan, today: string, count: number) {
  const start = plan.date > today ? plan.date : today
  if (!plan.days.length || !Number.isInteger(count) || count < 1 || count > 365 || start > maxDate)
    return start
  const offsets = plan.days.map((d) => (d - weekday(start) + 7) % 7).sort((a, b) => a - b)
  const index = count - 1
  const end = shift(start, 7 * Math.floor(index / offsets.length) + offsets[index % offsets.length])
  return end > maxDate ? maxDate : end
}

type EditorProps = { date: string; busy: boolean; failure?: ReactNode } & (
  | {
      mode: 'plan'
      item?: Item
      idea?: Idea
      savedCopy?: { item: Item; open: () => void }
      kind: Plan['kind']
      save: (a: Extract<Action, { type: 'create' | 'edit' }>, id: string) => void
    }
  | { mode: 'challenge'; draft?: ChallengeSpec; save: (c: ChallengeSpec, id: string) => void }
)
export function Editor(props: EditorProps) {
  // Resubmitting this form after a lost response must not create another copy.
  const [id] = useState(requestId)
  const { date, busy } = props
  const challenge = props.mode === 'challenge'
  const item = !challenge ? props.item : undefined
  const idea = !challenge ? props.idea : undefined
  const saved = !challenge ? props.savedCopy : undefined
  const openButton = useRef<HTMLButtonElement>(null)
  function showSaved() {
    const button = openButton.current
    const dialog = button?.closest('dialog')
    if (!button || !dialog) return
    button.focus({ preventScroll: true })
    revealField(dialog, button)
  }
  useLayoutEffect(() => {
    // A background read must not take the keyboard away while someone is typing.
    const button = openButton.current
    if (!button) return
    if (!document.activeElement?.closest('form')) showSaved()
    const observer = new ResizeObserver(() => {
      if (document.activeElement === button) showSaved()
    })
    observer.observe(button.closest('.sheet')!)
    return () => observer.disconnect()
  }, [saved?.item.id])
  const [shareStart, setShareStart] = useState(false)
  const [customize, setCustomize] = useState(false)
  // Background reads can update the item while this form still contains its previous values.
  const [original] = useState(item)
  const kind = !challenge ? props.kind : 'habit'
  const draft = challenge ? props.draft : undefined
  const [advanced, expand] = useState(!!draft)
  const [fixed, setFixed] = useState(!!draft?.rules?.end)
  const [end, setEnd] = useState(draft?.plan.kind === 'habit' ? draft.rules?.end : undefined)
  const [stepBack, setStepBack] = useState(draft?.rules?.onMiss === 'stepBack')
  const [byStage, setByStage] = useState(!!draft?.rules?.stages)
  const [stages, setStages] = useState(draft?.rules?.stages ?? ['', ''])
  const [target, setTarget] = useState(String(draft?.plan.kind === 'habit' ? draft.target : 7))
  const [description, setDescription] = useState(draft?.description ?? '')
  const [plan, setPlan] = useState<Plan>(
    draft
      ? draft.plan
      : item
        ? {
            title: item.title,
            icon: item.icon,
            kind: item.kind,
            area: item.area,
            days: item.days,
            time: item.time,
            points: item.points,
            date: item.date,
          }
        : {
            title: idea?.title ?? '',
            kind,
            date,
            days: daily,
            icon: idea?.icon ?? (kind === 'habit' ? 'plant' : 'work'),
            area: kind === 'habit' ? 'health' : 'work',
            points: 3,
            time: '',
          },
  )
  const [showIcons, setIcons] = useState(false)
  type Field = 'title' | 'days' | 'date' | 'time' | 'target' | 'end' | `stage-${number}`
  const error = useFieldError<Field>()
  function report(field: Field, message: string) {
    if (challenge && field !== 'title' && field !== 'target') expand(true)
    error.report(field, message)
  }
  const change = (patch: Partial<Plan>) => {
    setPlan({ ...plan, ...patch })
    if (patch.title?.trim()) error.clear('title')
    if (patch.days?.length) error.clear('days')
    if (patch.kind === 'task') error.clear('days', 'target')
    if (patch.kind || patch.date || patch.days) error.clear('end')
  }
  const habit = plan.kind === 'habit'
  const first =
    habit && !challenge && !item && plan.days.length && plan.date >= minDate && plan.date <= maxDate
      ? firstDay(plan, plan.date)
      : undefined
  const staged = challenge && habit && byStage
  const goal = staged ? stages.length : habit ? Number(target) : 1
  const deadline = fixed ? (habit ? (end ?? suggestedEnd(plan, date, goal)) : plan.date) : undefined
  const penalty = !staged && habit && goal > 1 && stepBack
  function clearStages() {
    error.clear('end', 'target', ...stages.map((_, i) => `stage-${i}` as const))
  }
  function resizeStages(button: HTMLButtonElement, remove?: number) {
    const form = button.form
    flushSync(() => {
      clearStages()
      setStages(remove === undefined ? [...stages, ''] : stages.filter((_, i) => i !== remove))
    })
    const index = remove === undefined ? stages.length : Math.min(remove, stages.length - 2)
    form?.querySelector<HTMLInputElement>('[name="stage-' + index + '"]')?.focus()
  }
  function chooseKind(type: Plan['kind'] | 'stages') {
    const mode = type === 'stages' ? 'habit' : type
    setByStage(type === 'stages')
    clearStages()
    change({
      kind: mode,
      ...(mode === 'habit' && !plan.days.length ? { days: daily } : {}),
      ...(!draft && !plan.title
        ? {
            icon: mode === 'habit' ? 'plant' : 'work',
            area: mode === 'habit' ? 'health' : 'work',
          }
        : {}),
    })
  }
  const kindTabs = challenge ? (
    <Tabs
      labels={{ habit: 'Серия', task: 'Разовое событие', stages: 'По этапам' }}
      value={staged ? 'stages' : plan.kind}
      select={chooseKind}
    />
  ) : (
    <Tabs<Plan['kind']>
      labels={{ habit: 'Привычка', task: 'Задача' }}
      value={plan.kind}
      select={chooseKind}
    />
  )
  return (
    <form
      className={challenge ? 'stack challenge-editor' : idea ? 'stack idea-editor' : 'stack'}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (saved) return showSaved()
        const invalid = (name: string) => {
          const input = e.currentTarget.elements.namedItem(name)
          return input instanceof HTMLInputElement && input.willValidate && !input.validity.valid
        }
        if (!plan.title.trim()) return report('title', 'Введите название')
        if (habit && !plan.days.length) return report('days', 'Выберите хотя бы один день недели')
        if (!plan.date) return report('date', habit ? 'Укажите дату начала' : 'Укажите срок задачи')
        if (invalid('date')) return report('date', 'Укажите дату с 01.01.1900 по 31.12.2199')
        if (habit && firstDay(plan, plan.date) > maxDate)
          return report('days', 'Выберите день до конца 2199 года или более раннюю дату начала')
        if (invalid('time')) return report('time', 'Укажите часы и минуты или очистите время')
        if (staged) {
          const index = stages.findIndex((label) => !label.trim())
          if (index >= 0) return report(`stage-${index}`, 'Напишите задание для этапа ' + (index + 1))
        }
        if (challenge && habit && !staged && invalid('target'))
          return report('target', 'Введите целое число от 1 до 365')
        const cleaned = {
          ...plan,
          title: plan.title.trim(),
          time: plan.time.slice(0, 5),
          days: habit ? plan.days : [],
        }
        if (challenge) {
          if (fixed && habit && (!deadline || invalid('end')))
            return report('end', 'Укажите последний день от начала челленджа до конца 2199 года')
          const spec: ChallengeSpec = {
            plan: cleaned,
            description: description.trim(),
            target: goal,
            rules: staged
              ? { end: deadline, onMiss: 'keep', stages: stages.map((s) => s.trim()) }
              : fixed || penalty
                ? { end: deadline, onMiss: penalty ? 'stepBack' : 'keep' }
                : undefined,
          }
          if (!canStart(spec, date))
            return report(
              fixed && habit ? 'end' : 'date',
              habit
                ? 'Мало дней для цели. Увеличьте срок или уменьшите число выполнений.'
                : 'Общее событие должно быть сегодня или позже.',
            )
          props.save(spec, id)
        } else
          props.save(
            original
              ? { type: 'edit', id: original.id, version: original.version, plan: cleaned }
              : { type: 'create', plan: cleaned, source: idea && { post: idea.id, shareStart } },
            id,
          )
      }}
    >
      {idea && (!saved || saved.item.inspiration) && (
        <p className="idea-credit">
          Автор примера · <bdi>{saved?.item.inspiration?.author.name ?? idea.authorName}</bdi>
        </p>
      )}
      {!challenge && !item && !idea && kindTabs}
      <div>
        <label htmlFor="title">Название</label>
        <div className="title-row">
          <button
            type="button"
            aria-expanded={showIcons}
            aria-label="Выбрать значок"
            onClick={() => setIcons(!showIcons)}
          >
            <Icon name={plan.icon} />
          </button>
          <input
            id="title"
            {...error.props('title')}
            value={plan.title}
            placeholder={habit ? 'Читать 20 минут' : 'Что нужно сделать?'}
            maxLength={96}
            required
            onChange={(e) => change({ title: e.target.value })}
          />
        </div>
        {error.hint('title')}
        {showIcons && (
          <div className="palette">
            {symbols.map((icon) => (
              <button
                key={icon}
                type="button"
                aria-label={iconTitle(icon)}
                aria-pressed={icon === plan.icon}
                onClick={() => {
                  change({ icon })
                  setIcons(false)
                }}
              >
                <Icon name={icon} />
              </button>
            ))}
          </div>
        )}
      </div>
      {challenge && (
        <label>
          Условия
          <textarea
            value={description}
            rows={2}
            placeholder="Что засчитывается за выполнение?"
            maxLength={360}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
      )}
      {challenge && (
        <button
          type="button"
          className="challenge-toggle split"
          aria-expanded={advanced}
          aria-label="Дополнительные настройки"
          aria-describedby="challenge-summary"
          onClick={() => expand(!advanced)}
        >
          <span className="grow">
            <strong>Дополнительные настройки</strong>
            <small id="challenge-summary">
              {staged && (
                <>
                  Этапов · {stages.length}
                  <br />
                </>
              )}
              {habit ? repeatLabel(plan.days) || 'Дни не выбраны' : 'Один раз'} ·{' '}
              {fixed ? 'Общие даты' : 'Свой старт'} · +{plan.points}
              {!advanced && plan.date && (fixed || plan.date !== date || plan.time) && (
                <>
                  <br />
                  {formatPlanDate(plan.date, date)}
                  {habit && deadline ? ' – ' + formatPlanDate(deadline, date) : ''} {plan.time}
                </>
              )}
              {penalty && (
                <>
                  <br />
                  За пропуск −1 шаг
                </>
              )}
            </small>
          </span>
          <ChevronDown size={18} />
        </button>
      )}
      <div className="schedule-options" hidden={challenge && !advanced}>
        {challenge && (
          <>
            {kindTabs}
            {staged && (
              <div className="stage-editor">
                <small>
                  От 2 до {maxStages} заданий. Можно выполнить по одному в день в любом порядке. Пропуски
                  не отменяют сделанное.
                </small>
                {stages.map((label, i) => {
                  const key = `stage-${i}` as const
                  return (
                    <div key={i}>
                      <div className="stage-field">
                        <label className="grow">
                          Этап {i + 1}
                          <input
                            name={key}
                            {...error.props(key)}
                            maxLength={stageLength}
                            placeholder={
                              i === 0 ? 'Выбрать книгу' : i === 1 ? 'Прочитать первую главу' : 'Задание'
                            }
                            value={label}
                            required
                            onChange={(e) => {
                              setStages(stages.map((s, n) => (n === i ? e.target.value : s)))
                              if (e.target.value.trim()) error.clear(key)
                            }}
                          />
                        </label>
                        {stages.length > 2 && (
                          <button
                            className="round"
                            type="button"
                            aria-label={'Убрать этап ' + (i + 1)}
                            onClick={(e) => resizeStages(e.currentTarget, i)}
                          >
                            <X size={18} />
                          </button>
                        )}
                      </div>
                      {error.hint(key)}
                    </div>
                  )
                })}
                {stages.length < maxStages && (
                  <button
                    className="secondary"
                    type="button"
                    onClick={(e) => resizeStages(e.currentTarget)}
                  >
                    <Plus size={18} /> Добавить этап
                  </button>
                )}
              </div>
            )}
            <Tabs
              labels={{ personal: 'Свой старт', fixed: 'Общие даты' }}
              value={fixed ? 'fixed' : 'personal'}
              select={(mode) => {
                setFixed(mode === 'fixed')
                error.clear('end', 'date')
              }}
            />
            <small>
              {fixed
                ? habit
                  ? 'Период один для всех. Вступить можно, пока хватает дней на цель.'
                  : 'У всех одна дата. После неё вступить нельзя.'
                : 'Если дата уже прошла, каждый начнёт в день вступления или в ближайший день по расписанию.'}
            </small>
          </>
        )}
        {habit && (
          <div>
            <div className="split">
              <span className="label" id="days-label">
                Дни недели
              </span>
              <button
                type="button"
                className="text-button"
                onClick={() => change({ days: plan.days.length === 7 ? [] : daily })}
              >
                {plan.days.length === 7 ? 'Снять выбор' : 'Каждый день'}
              </button>
            </div>
            <div className="picker" role="group" aria-labelledby="days-label" {...error.props('days')}>
              {daily.map((d) => (
                <button
                  type="button"
                  key={d}
                  aria-pressed={plan.days.includes(d)}
                  onClick={() =>
                    change({
                      days: plan.days.includes(d)
                        ? plan.days.filter((i) => i !== d)
                        : [...plan.days, d].sort(),
                    })
                  }
                >
                  {weekdays[d - 1]}
                </button>
              ))}
            </div>
            {error.hint('days')}
          </div>
        )}
        <div className="pair">
          <label>
            {habit ? 'Начало' : 'Срок'}
            <input
              type="date"
              name="date"
              {...error.props('date')}
              disabled={!!item?.log.length && !habit}
              value={plan.date}
              min={minDate}
              max={maxDate}
              required
              onChange={(e) => {
                change({ date: e.target.value })
                if (e.target.validity.valid) {
                  error.clear('date')
                  if (
                    plan.days.length &&
                    firstDay({ ...plan, date: e.target.value }, e.target.value) <= maxDate
                  )
                    error.clear('days')
                }
              }}
            />
          </label>
          <div>
            <label htmlFor="time">Время</label>
            <span className="time-field">
              <input
                id="time"
                type="time"
                name="time"
                min="00:00"
                step={60}
                {...error.props('time')}
                value={plan.time}
                onChange={(e) => {
                  change({ time: e.target.value })
                  if (e.target.validity.valid) error.clear('time')
                }}
              />
              {!plan.time && <span aria-hidden="true">Не задано</span>}
            </span>
          </div>
        </div>
        {error.hint('date', 'time')}
        {first && first !== plan.date && first <= maxDate && (
          <small className="first-plan-date" role="status">
            Первый день по расписанию · {formatPlanDate(first, date)}
          </small>
        )}
        {challenge && fixed && habit && (
          <>
            <label>
              Последний день включительно
              <input
                type="date"
                name="end"
                min={plan.date || minDate}
                max={maxDate}
                {...error.props('end')}
                value={deadline}
                required
                onChange={(e) => {
                  setEnd(e.target.value)
                  error.clear('end')
                }}
              />
            </label>
            {error.hint('end')}
          </>
        )}
        {challenge && habit && !staged && goal > 1 && (
          <div>
            <label>
              При пропуске
              <select
                value={penalty ? 'stepBack' : 'keep'}
                onChange={(e) => setStepBack(e.target.value === 'stepBack')}
              >
                <option value="keep">Сохранить шаги</option>
                <option value="stepBack">Снять один шаг к цели</option>
              </select>
            </label>
            {penalty && (
              <small className="miss-help">
                После полуночи −1 шаг за пропущенный день по расписанию. Личные очки сохранятся.
              </small>
            )}
          </div>
        )}
      </div>
      {idea && (
        <button
          type="button"
          className="split idea-options"
          aria-expanded={customize}
          onClick={() => setCustomize(!customize)}
        >
          <strong>Сфера и сложность</strong>
          <span>
            {areas[plan.area]} · +{plan.points}
          </span>
          <ChevronDown size={18} />
        </button>
      )}
      {(!idea || customize) && (
        <>
          <div className="pair">
            <label>
              Сфера жизни
              <select value={plan.area} onChange={(e) => change({ area: e.target.value as Area })}>
                {Object.entries(areas).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {challenge && habit && !staged && (
              <label>
                Сколько раз
                <input
                  type="number"
                  name="target"
                  {...error.props('target')}
                  inputMode="numeric"
                  min="1"
                  max="365"
                  required
                  value={target}
                  onChange={(e) => {
                    setTarget(e.target.value)
                    error.clear('end')
                    if (e.target.validity.valid) error.clear('target')
                  }}
                />
              </label>
            )}
          </div>
          {error.hint('target')}
          <div hidden={challenge && !advanced}>
            <span className="label">Сложность</span>
            <div className="picker difficulty">
              {([3, 6, 9] as const).map((points, k) => (
                <button
                  type="button"
                  key={points}
                  aria-pressed={plan.points === points}
                  onClick={() => change({ points })}
                >
                  {['Легко', 'Средне', 'Сложно'][k]} <b>+{points}</b>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {item && habit && (
        <small>
          Изменения расписания действуют с сегодняшнего дня. История прошлых дней сохранится.
        </small>
      )}
      {idea && !saved && <StartSharing shared={shareStart} busy={busy} change={setShareStart} />}
      {saved ? (
        <div className="save-action saved-copy">
          <div role="status">
            <b>{saved.item.archived ? 'Привычка уже в архиве' : 'Привычка уже в плане'}</b>
            <strong>
              <bdi>{saved.item.title}</bdi>
            </strong>
            <small>
              {repeatLabel(saved.item.days)}
              {saved.item.time && ' · ' + saved.item.time}
            </small>
            <small>
              {!saved.item.inspiration
                ? 'Запись убрана. Старт виден только вам.'
                : !saved.item.inspiration.shareStart
                  ? 'Старт виден только вам.'
                  : saved.item.log.length
                    ? 'Старт учтён у автора.'
                    : 'Старт будет учтён после первой отметки.'}
            </small>
          </div>
          <small id="draft-note">
            Правки в этой форме не сохранятся. Скопируйте нужное перед переходом.
          </small>
          <button
            type="button"
            ref={openButton}
            className="primary"
            aria-describedby="draft-note"
            onClick={saved.open}
          >
            Открыть мою привычку
          </button>
        </div>
      ) : (
        <SaveButton className="primary" failure={props.failure} disabled={busy}>
          <Check size={19} />
          {busy
            ? 'Сохраняем…'
            : challenge
              ? 'Сохранить черновик'
              : item
                ? 'Сохранить'
                : habit
                  ? 'Создать привычку'
                  : 'Создать задачу'}
        </SaveButton>
      )}
    </form>
  )
}
