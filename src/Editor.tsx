import { useState, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  areas,
  daily,
  firstDay,
  maxDate,
  minDate,
  symbols,
  weekdays,
  type Action,
  type Area,
  type Item,
  type Plan,
  type ChallengeSpec,
} from '../shared/model.js'
import { Icon, iconTitle, SaveButton, Tabs, useFieldError } from './ui.js'
import { requestId } from './api.js'
import type { Idea } from '../shared/community.js'
import { StartSharing } from './Feed.js'

type EditorProps = { date: string; busy: boolean; failure?: ReactNode } & (
  | {
      mode: 'plan'
      item?: Item
      idea?: Idea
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
  const [shareStart, setShareStart] = useState(false)
  const [customize, setCustomize] = useState(false)
  // Background reads can update the item while this form still contains its previous values.
  const [original] = useState(item)
  const kind = !challenge ? props.kind : 'habit'
  const draft = challenge ? props.draft : undefined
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
  const error = useFieldError<'title' | 'days' | 'date' | 'time' | 'target'>()
  const change = (patch: Partial<Plan>) => {
    setPlan({ ...plan, ...patch })
    if (patch.title?.trim()) error.clear('title')
    if (patch.days?.length) error.clear('days')
    if (patch.kind === 'task') error.clear('days', 'target')
  }
  const habit = plan.kind === 'habit'
  return (
    <form
      className={challenge ? 'stack challenge-editor' : idea ? 'stack idea-editor' : 'stack'}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const invalid = (name: string) => {
          const input = e.currentTarget.elements.namedItem(name)
          return input instanceof HTMLInputElement && input.willValidate && !input.validity.valid
        }
        if (!plan.title.trim()) return error.report('title', 'Введите название')
        if (habit && !plan.days.length) return error.report('days', 'Выберите хотя бы один день недели')
        if (!plan.date)
          return error.report('date', habit ? 'Укажите дату начала' : 'Укажите срок задачи')
        if (invalid('date')) return error.report('date', 'Укажите дату с 01.01.1900 по 31.12.2199')
        if (habit && firstDay(plan, plan.date) > maxDate)
          return error.report('days', 'Выберите день до конца 2199 года или более раннюю дату начала')
        if (invalid('time')) return error.report('time', 'Укажите часы и минуты или очистите время')
        if (challenge && habit && invalid('target'))
          return error.report('target', 'Введите целое число от 1 до 365')
        const cleaned = {
          ...plan,
          title: plan.title.trim(),
          time: plan.time.slice(0, 5),
          days: habit ? plan.days : [],
        }
        if (challenge)
          props.save(
            {
              plan: cleaned,
              description: description.trim(),
              target: habit ? Number(target) : 1,
            },
            id,
          )
        else
          props.save(
            original
              ? { type: 'edit', id: original.id, version: original.version, plan: cleaned }
              : { type: 'create', plan: cleaned, source: idea && { post: idea.id, shareStart } },
            id,
          )
      }}
    >
      {idea && <p>Настройте личную привычку под себя.</p>}
      {!item && !idea && (
        <Tabs
          labels={{ habit: 'Привычка', task: 'Задача' }}
          value={plan.kind}
          select={(mode) =>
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
        />
      )}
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
            {challenge && habit && (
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
                    if (e.target.validity.valid) error.clear('target')
                  }}
                />
              </label>
            )}
          </div>
          {error.hint('target')}
          <div>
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
      {idea && <StartSharing shared={shareStart} busy={busy} change={setShareStart} />}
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
    </form>
  )
}
