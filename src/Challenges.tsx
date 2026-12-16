import { PencilLine, Plus } from 'lucide-react'
import {
  areas,
  canStart,
  catalog,
  done,
  finished,
  goalProgress,
  nextStage,
  periodEnded,
  type Action,
  type Item,
  type LocalChallenge,
} from '../shared/model.js'
import { Bar, formatPlanDate, Icon, Points, Tabs } from './ui.js'
import { Conditions, PublicBoard } from './PublicChallenges.js'
import type { Actions } from './Dashboard.js'
import { fullCatalog, type CatalogFilter } from '../shared/discovery.js'

export function Challenges({
  state,
  busy,
  open,
  act,
  editDraft,
  board,
  selectBoard,
  preview,
  show,
  refresh,
  unchecked,
}: Actions & {
  unchecked: ReadonlyMap<string, string>
  act: (a: Action) => void
  editDraft: (draft?: LocalChallenge) => void
  board?: CatalogFilter
  selectBoard: (value: CatalogFilter | undefined) => void
  preview: (draft: LocalChallenge) => void
  show: (id: string, source: HTMLButtonElement) => void
  refresh: () => void
}) {
  const unfinished = state.items.filter((i) => i.challenge && !i.archived && !finished(i))
  const active = unfinished.filter((i) => !periodEnded(i, state.today))
  const past = unfinished.filter((i) => periodEnded(i, state.today))
  const complete = state.items.filter((i) => i.challenge && !i.archived && finished(i))
  const taken = new Set(state.items.map((i) => i.challenge))
  const available = catalog.filter((c) => !taken.has(c.id))
  // Until verified, a publication belongs in the check prompt, not among private drafts.
  const drafts = state.challenges.filter((c) => !c.published && !unchecked.has(c.id))
  const published = state.challenges.filter(
    (c) => c.published && c.audience === 'private' && !taken.has(c.id),
  )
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
          {items.map((i) => {
            const progress = goalProgress(i, state.today, state.today)
            const stage = nextStage(i)
            return (
              <button
                id={'result-' + i.id}
                className="card stack left"
                key={i.id}
                onClick={() => open(i)}
              >
                <div className="split">
                  <Icon name={i.icon} />
                  <Points value={i.points} />
                </div>
                <h3>{i.title}</h3>
                {stage && (
                  <span className="stage-hint">
                    {periodEnded(i, state.today) ? 'Без отметки' : 'Далее'} ·{' '}
                    {i.rules?.stages?.[stage - 1]}
                  </span>
                )}
                {i.sharedChallenge && (
                  <small>{i.sharedChallenge.closed ? 'Снят с публикации' : 'Общий челлендж'}</small>
                )}
                <div>
                  <p>
                    {i.kind === 'task'
                      ? 'Задача · ' + formatPlanDate(i.date, state.today)
                      : (i.rules?.onMiss === 'stepBack' ? 'Шаги к цели · ' : 'Выполнено ') +
                        progress +
                        ' из ' +
                        i.target}
                  </p>
                  <Bar n={progress} total={i.target} />
                  {i.rules?.end && (
                    <small>По {formatPlanDate(i.rules.end, state.today)} включительно</small>
                  )}
                </div>
                <b className="text-button">
                  {finished(i)
                    ? 'Посмотреть результат'
                    : periodEnded(i, state.today)
                      ? 'Открыть историю'
                      : done(i, state.today)
                        ? 'Сегодня выполнено'
                        : 'Открыть'}
                </b>
              </button>
            )
          })}
        </div>
      </section>
    )
  return (
    <div className={board ? 'sections challenges browsing' : 'sections challenges'}>
      <button className="primary mobile-only" onClick={() => editDraft()}>
        <Plus size={20} />
        Создать челлендж
      </button>
      {state.space !== 'demo' && (
        <Tabs
          labels={{ mine: 'Мои', shared: 'Общие' }}
          value={board ? 'shared' : 'mine'}
          select={(v) => {
            selectBoard(v === 'shared' ? (board ?? fullCatalog) : undefined)
            if (v === 'shared') refresh()
          }}
        />
      )}
      {board && state.space !== 'demo' ? (
        <PublicBoard
          unchecked={unchecked}
          state={state}
          filter={board}
          change={selectBoard}
          show={show}
          refresh={refresh}
          create={() => editDraft()}
        />
      ) : (
        <>
          {drafts.length > 0 && (
            <section>
              <h2>Черновики</h2>
              <div className="cards">
                {drafts.map((c) => (
                  <article className="card stack" key={c.id} id={'challenge-' + c.id}>
                    <Conditions
                      entry={c}
                      today={state.today}
                      headerAction={
                        <button
                          className="text-button"
                          aria-describedby={'title-' + c.id}
                          disabled={busy}
                          onClick={() => editDraft(c)}
                        >
                          <PencilLine size={16} />
                          Изменить
                        </button>
                      }
                    />
                    <small id={'terms-' + c.id}>
                      Условия закрепятся.{' '}
                      {state.space === 'demo'
                        ? 'Доступно только в демо.'
                        : 'Перед публикацией в сообществе вы увидите предпросмотр.'}
                    </small>
                    <div className="split draft-actions">
                      <button
                        className="secondary"
                        aria-describedby={'title-' + c.id + ' terms-' + c.id}
                        disabled={busy || !canStart(c, state.today)}
                        onClick={() => act({ type: 'publish', id: c.id, version: c.version })}
                      >
                        Только себе
                      </button>
                      {state.space !== 'demo' && (
                        <button
                          className="primary"
                          disabled={busy || !canStart(c, state.today)}
                          aria-describedby={'title-' + c.id + ' terms-' + c.id}
                          onClick={() => preview(c)}
                        >
                          В сообщество
                        </button>
                      )}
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
                    {canStart(c, state.today) && join(c.id)}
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
          {group('Прошедшие', past)}
        </>
      )}
    </div>
  )
}
