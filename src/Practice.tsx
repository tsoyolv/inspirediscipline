import {
  CalendarCheck,
  ChevronRight,
  Flag,
  HeartHandshake,
  LockKeyhole,
  Send,
  Sprout,
  Trophy,
  Undo2,
} from 'lucide-react'
import { goalProgress, minDate, shift, summary, type Item } from '../shared/model.js'
import { habitMilestone, type practiceSummary } from '../shared/progress.js'
import { Bar, completionText, days, formatPlanDate, Icon, pointLabel } from './ui.js'
import './practice.css'

type Summary = ReturnType<typeof practiceSummary>
export interface ProgressActions {
  open: (item: Item, date: string) => void
  plan: (date: string, rowId?: string) => void
  start: () => void
  support: () => void
  share?: () => void
}

const forms = new Intl.PluralRules('ru')
function times(n: number) {
  return n + (forms.select(n) === 'few' ? ' раза' : ' раз')
}

export function HabitProgress({
  item,
  through,
  today,
  count,
  total,
}: {
  item: Item
  through: string
  today: string
  count: number
  total: number
}) {
  const date = habitMilestone(item, through)
  const earned = 'Всего +' + total + ' ' + pointLabel(total)
  return (
    <div
      role="group"
      aria-label="Прогресс привычки"
      className={'habit-progress' + (date ? ' reached' : '')}
    >
      {through < today && <small>Итог на {formatPlanDate(through, today)}</small>}
      {date ? (
        <>
          <div className="split">
            <strong>{completionText(count)}</strong>
            <b>{earned}</b>
          </div>
          <small>
            <Sprout size={16} aria-hidden="true" /> {item.target}-я отметка ·{' '}
            {formatPlanDate(date, today)}
          </small>
          {!item.archived && <small>Можно продолжать в своём ритме.</small>}
        </>
      ) : (
        <>
          <div className="split">
            <strong>Первый рубеж</strong>
            <b>{count ? count + ' из ' + item.target : completionText(item.target)}</b>
          </div>
          {count > 0 && <Bar n={count} total={item.target} />}
          <small>{count > 0 && <b>{earned}. </b>}Считаем все отметки, даже с перерывами.</small>
        </>
      )}
    </div>
  )
}

function ChallengeReturn({ item, today }: { item: Item; today: string }) {
  const progress = goalProgress(item, today, today)
  const { count, total } = summary([item])
  const complete = progress >= item.target
  return (
    <p id="practice-result" className="practice-result">
      В истории {days(count)} и {total} {pointLabel(total)}
      <b>
        {complete && <Flag size={15} aria-hidden="true" />}
        {complete ? 'Цель достигнута' : 'Шаги к цели'} · {progress} из {item.target}
      </b>
    </p>
  )
}

export function Practice({
  result,
  today,
  demo,
  upcoming,
  support,
  share,
  open,
  plan,
  start,
}: ProgressActions & {
  result: Summary
  today: string
  demo: boolean
  upcoming?: { date: string; item: Item }
}) {
  const dates = Array.from({ length: 14 }, (_, i) => shift(today, i - 13))
  const recent = dates.filter((d) => result.days.has(d)).length
  const candidate = result.returned ?? result.resume
  const total = result.days.size
  return (
    <section className="card practice-card" aria-label="Дни практики">
      <div className="split practice-heading">
        <div>
          <h2>{total ? days(total) + ' практики' : 'Дни практики'}</h2>
          {total > 0 && <small>За всё время</small>}
        </div>
        {!demo && (
          <small>
            <LockKeyhole size={14} /> Только вам
          </small>
        )}
      </div>
      <div className="split practice-dates">
        <span>
          {formatPlanDate(dates[0] < minDate ? minDate : dates[0], today)} –{' '}
          {formatPlanDate(today, today)}
        </span>
        <b>{days(recent)}</b>
      </div>
      <div className="practice-grid" role="group" aria-label="Открыть день в плане">
        {dates.map((d) => {
          const active = result.days.has(d)
          return d < minDate ? (
            <span key={d} />
          ) : (
            <button
              key={d}
              className={active ? 'practiced' : undefined}
              aria-current={d === today ? 'date' : undefined}
              aria-label={formatPlanDate(d, today) + (active ? ', была практика' : ', открыть план')}
              onClick={() => plan(d)}
            >
              {Number(d.slice(-2))}
            </button>
          )
        })}
      </div>
      <small>
        Зелёные даты — дни с отметками в привычках или челленджах. Нажмите на дату, чтобы открыть план.
      </small>
      {candidate ? (
        <div className="practice-next" id={'practice-' + candidate.id}>
          <div className="split">
            <Icon name={candidate.icon} />
            <div className="grow">
              <h3>{result.returned ? 'С возвращением!' : 'Можно продолжить'}</h3>
              <strong>{candidate.title}</strong>
            </div>
          </div>
          {candidate.challenge ? (
            <ChallengeReturn item={candidate} today={today} />
          ) : (
            <p>
              {result.returned ? 'Вы снова сделали шаг. ' : 'Сегодня достаточно одного шага. '}В истории
              уже {days(candidate.log.length)}.
            </p>
          )}
          <button
            className={result.returned ? 'secondary' : 'primary'}
            aria-describedby={candidate.challenge ? 'practice-result' : undefined}
            onClick={() => open(candidate, today)}
          >
            {result.returned ? 'Посмотреть результат' : 'Продолжить сегодня'}
            <ChevronRight size={17} />
          </button>
        </div>
      ) : (
        !total && (
          <button
            className="secondary"
            onClick={upcoming ? () => plan(upcoming.date, upcoming.item.id) : start}
          >
            <Sprout size={18} />
            {upcoming
              ? 'К плану на ' +
                (upcoming.date === today ? 'сегодня' : formatPlanDate(upcoming.date, today))
              : 'Создать первую привычку'}
          </button>
        )
      )}
      {!demo && (
        <button className="secondary" onClick={support}>
          <HeartHandshake size={18} />
          Поддержка друзей
        </button>
      )}
      {share && (
        <button className="text-button" onClick={share}>
          <Send size={17} /> Поделиться достижением
        </button>
      )}
    </section>
  )
}

export function Milestones({
  result,
  today,
  open,
}: {
  result: Summary
  today: string
  open: ProgressActions['open']
}) {
  const { record, returns, challenges, latestHabit } = result
  const total = result.days.size
  const step = total >= 30 ? 30 : total >= 7 ? 7 : total >= 3 ? 3 : 1
  return (
    <section className="card milestones stack" aria-label="Личные достижения">
      <h2>Личные достижения</h2>
      {record && (
        <button className="record-link left" onClick={() => open(record.item, record.end)}>
          <span className="milestone-icon yellow">
            <Trophy size={21} />
          </span>
          <span className="grow">
            <small>Личный рекорд</small>
            <strong>{record.count === 1 ? 'Первое выполнение' : times(record.count) + ' подряд'}</strong>
            <span>{record.item.title}</span>
            <small>
              {record.start !== record.end && formatPlanDate(record.start, today) + ' – '}
              {formatPlanDate(record.end, today)}
            </small>
          </span>
          <ChevronRight size={17} />
        </button>
      )}
      {latestHabit && (
        <button
          className="record-link habit-link left"
          onClick={() => open(latestHabit.item, latestHabit.date)}
        >
          <span className="milestone-icon green">
            <Sprout size={21} />
          </span>
          <span className="grow">
            <small>Первый рубеж привычки</small>
            <strong>{completionText(latestHabit.item.target)}</strong>
            <span>{latestHabit.item.title}</span>
            <small>{formatPlanDate(latestHabit.date, today)}</small>
          </span>
          <ChevronRight size={17} />
        </button>
      )}
      {!total ? (
        <p>Отметьте привычку или челлендж. Здесь появится первое достижение.</p>
      ) : (
        <div className="milestone">
          <span className="milestone-icon green">
            <CalendarCheck size={21} />
          </span>
          <div className="grow">
            <strong>{step === 1 ? 'Первый шаг' : 'Рубеж · ' + days(step) + ' практики'}</strong>
            <small>
              {total > step
                ? 'За всё время · ' + days(total)
                : step === 1
                  ? 'Есть первая отметка'
                  : 'В разные дни, в своём ритме'}
            </small>
          </div>
        </div>
      )}
      {returns.size > 0 && (
        <div className="milestone">
          <span className="milestone-icon purple">
            <Undo2 size={21} />
          </span>
          <div className="grow">
            <strong>Снова в деле</strong>
            <small>Дней с возвращением после паузы · {returns.size}</small>
          </div>
        </div>
      )}
      {challenges > 0 && (
        <div className="milestone">
          <span className="milestone-icon blue">
            <Flag size={21} />
          </span>
          <div className="grow">
            <strong>На финише</strong>
            <small>Завершено челленджей · {challenges}</small>
          </div>
        </div>
      )}
      <details>
        <summary>Как считаем прогресс</summary>
        <p>
          Достаточно одной отметки в привычке или челлендже. Несколько выполнений за одну дату считаются
          одним днём практики. Обычные задачи дают только опыт.
        </p>
        <p>
          Личный рекорд — самая длинная серия одного дела по расписанию. Дни вне плана и в архиве её не
          прерывают. Возвращение засчитывается, когда после перерыва вы снова отмечаете то же дело.
        </p>
        <p>
          Первый рубеж привычки — 21 выполнение в любые дни по расписанию, с перерывами или подряд. После
          этого можно продолжать. Здесь показана последняя привычка, достигшая рубежа.
        </p>
        <p>
          Достижения за практику обновляются после 1, 3, 7 и 30 разных дней. Исправление прошлых отметок
          меняет и итог.
        </p>
      </details>
    </section>
  )
}
