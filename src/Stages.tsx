import { Check } from 'lucide-react'
import type { Entry } from '../shared/model.js'
import { formatPlanDate } from './ui.js'
import './stages.css'

type PersonalStages = {
  log: Entry[]
  date: string
  today: string
  selected?: number
  busy: boolean
  select?: (stage: number) => void
}

// Public conditions and previews receive only the assignments. Personal
// completion dates are available exclusively inside the owner's plan.
export function StageList({ stages, personal }: { stages: string[]; personal?: PersonalStages }) {
  return (
    <section className="stage-plan">
      <strong>
        {personal ? 'Мои этапы' : 'Этапы'} · {stages.length}
      </strong>
      {!personal && (
        <small>По одному этапу в день в любом порядке. Пропуски не отменяют сделанное.</small>
      )}
      {personal?.select && (
        <small>
          Выберите один этап на {formatPlanDate(personal.date, personal.today)} и отметьте его кнопкой
          под списком.
        </small>
      )}
      <ol aria-label={personal ? 'Мои этапы' : 'Этапы'}>
        {stages.map((label, i) => {
          const n = i + 1
          const done = personal?.log.find((e) => e.stage === n)
          const selected = n === personal?.selected
          const content = (
            <>
              <span className="stage-number">{n}</span>
              <span className="grow">
                {label}
                {done && personal ? (
                  <small>Выполнено · {formatPlanDate(done.date, personal.today)}</small>
                ) : selected && personal?.select ? (
                  <small>Выбран</small>
                ) : null}
              </span>
              {done && <Check size={19} />}
            </>
          )
          return (
            <li key={n}>
              {personal?.select && !done ? (
                <button
                  type="button"
                  className="stage-option left"
                  disabled={personal.busy}
                  aria-label={'Этап ' + n + ' · ' + label}
                  aria-pressed={selected}
                  onClick={() => personal.select?.(n)}
                >
                  {content}
                </button>
              ) : (
                <div className="stage-option" data-done={!!done} data-current={selected}>
                  {content}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
