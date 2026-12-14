import { PencilLine, Plus } from 'lucide-react'
import {
  areas,
  catalog,
  done,
  finished,
  firstDay,
  startChallenge,
  type Action,
  type Item,
  type LocalChallenge,
} from '../shared/model.js'
import { Bar, formatPlanDate, Icon, Points, repeatLabel } from './ui.js'
import type { Actions } from './Dashboard.js'

function Conditions({ entry, today }: { entry: LocalChallenge; today: string }) {
  const plan = startChallenge(entry.plan, today)
  const first = firstDay(plan, today)
  const date = formatPlanDate(first, today)
  return (
    <>
      <div className="split">
        <Icon name={plan.icon} />
        <Points value={plan.points} />
      </div>
      <div>
        <h3 id={'title-' + entry.id}>{plan.title}</h3>
        <span className="meta">
          {areas[plan.area]} · {plan.kind === 'task' ? 'Разовая задача' : repeatLabel(plan.days)}
        </span>
      </div>
      {entry.description && <p className="conditions">{entry.description}</p>}
      <div className="facts grow">
        <span>
          {plan.kind === 'task' ? 'Срок' : 'Первый день'}
          <b>
            {date} {plan.time}
          </b>
        </span>
        {plan.kind === 'habit' && (
          <span>
            Цель
            <b>
              {entry.target} {new Intl.PluralRules('ru').select(entry.target) === 'few' ? 'раза' : 'раз'}
            </b>
          </span>
        )}
      </div>
    </>
  )
}

export function Challenges({
  state,
  busy,
  open,
  act,
  editDraft,
}: Actions & {
  act: (a: Action) => void
  editDraft: (draft?: LocalChallenge) => void
}) {
  const active = state.items.filter((i) => i.challenge && !finished(i))
  const complete = state.items.filter((i) => i.challenge && finished(i))
  const taken = new Set(state.items.map((i) => i.challenge))
  const available = catalog.filter((c) => !taken.has(c.id))
  const drafts = state.challenges.filter((c) => !c.published)
  const published = state.challenges.filter((c) => c.published && !taken.has(c.id))
  const join = (id: string) => (
    <button
      className="secondary"
      aria-describedby={'title-' + id}
      disabled={busy}
      onClick={() => act({ type: 'join', challenge: id })}
    >
      <Plus size={19} />
      Принять
    </button>
  )
  const group = (title: string, items: Item[]) =>
    items.length > 0 && (
      <section>
        <h2>{title}</h2>
        <div className="cards">
          {items.map((i) => (
            <button id={'result-' + i.id} className="card stack left" key={i.id} onClick={() => open(i)}>
              <div className="split">
                <Icon name={i.icon} />
                <Points value={i.points} />
              </div>
              <h3>{i.title}</h3>
              <div>
                <p>
                  {i.kind === 'task'
                    ? 'Задача · ' + formatPlanDate(i.date, state.today)
                    : 'Выполнено ' + i.log.length + ' из ' + i.target}
                </p>
                <Bar n={i.log.length} total={i.target} />
              </div>
              <b className="text-button">
                {finished(i)
                  ? 'Посмотреть результат'
                  : done(i, state.today)
                    ? 'Сегодня выполнено'
                    : 'Открыть'}
              </b>
            </button>
          ))}
        </div>
      </section>
    )
  return (
    <div className="sections challenges">
      <button className="primary mobile-only" onClick={() => editDraft()}>
        <Plus size={20} />
        Создать челлендж
      </button>
      {drafts.length > 0 && (
        <section>
          <h2>Черновики</h2>
          <div className="cards">
            {drafts.map((c) => (
              <article className="card stack" key={c.id} id={'challenge-' + c.id}>
                <Conditions entry={c} today={state.today} />
                <small id={'terms-' + c.id}>
                  Публикация только в этом профиле. После неё условия нельзя изменить.
                </small>
                <div className="split draft-actions">
                  <button
                    className="text-button"
                    aria-describedby={'title-' + c.id}
                    disabled={busy}
                    onClick={() => editDraft(c)}
                  >
                    <PencilLine size={16} />
                    Изменить
                  </button>
                  <button
                    className="secondary"
                    aria-describedby={'title-' + c.id + ' terms-' + c.id}
                    disabled={busy}
                    onClick={() => act({ type: 'publish', id: c.id, version: c.version })}
                  >
                    Опубликовать
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {published.length > 0 && (
        <section>
          <h2>Мои публикации</h2>
          <div className="cards">
            {published.map((c) => (
              <article className="card stack" key={c.id} id={'challenge-' + c.id}>
                <Conditions entry={c} today={state.today} />
                {join(c.id)}
              </article>
            ))}
          </div>
        </section>
      )}
      {group('Мои челленджи', active)}
      {!!available.length && (
        <section>
          <h2>Доступные</h2>
          <div className="cards">
            {available.map((c) => (
              <article className="card stack" key={c.id}>
                <div className="split">
                  <Icon name={c.icon} />
                  <Points value={c.points} />
                </div>
                <div>
                  <h3 id={'title-' + c.id}>{c.title}</h3>
                  <span className="meta">
                    {c.target} дней · {areas[c.area]}
                  </span>
                </div>
                <p className="grow">{c.description}</p>
                {join(c.id)}
              </article>
            ))}
          </div>
        </section>
      )}
      {group('Завершённые', complete)}
    </div>
  )
}
