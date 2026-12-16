import { useState, type ReactNode } from 'react'
import {
  Check,
  ChevronRight,
  PlusCircle,
  RefreshCw,
  Search,
  Send,
  Trophy,
  UsersRound,
} from 'lucide-react'
import {
  areas,
  canStart,
  firstDay,
  startChallenge,
  startWindow,
  type Account,
  type Action,
  type ChallengeSpec,
  type Item,
  type LocalChallenge,
  type State,
} from '../shared/model.js'
import type { ChallengeLink } from '../shared/community.js'
import { discover, fullCatalog, searchText, type CatalogFilter } from '../shared/discovery.js'
import { days, formatPlanDate, Icon, Points, repeatLabel } from './ui.js'
import { shortId } from './session.js'
import { StageList } from './Stages.js'
import './public-challenges.css'

export function Conditions({
  entry,
  today,
  joined,
  headerAction,
  preview = false,
}: {
  entry: ChallengeSpec & { id: string }
  today: string
  joined?: Item
  headerAction?: ReactNode
  preview?: boolean
}) {
  const end = entry.rules?.end
  const { available, days: remaining } = startWindow(entry, today)
  const plan = joined ?? (available ? startChallenge(entry.plan, today) : entry.plan)
  const first = firstDay(plan, plan.date)
  return (
    <>
      <div className="split">
        <div className="split">
          <Icon name={plan.icon} />
          <Points value={plan.points} />
        </div>
        {headerAction}
      </div>
      <div>
        <h3 id={preview ? undefined : 'title-' + entry.id}>{plan.title}</h3>
        <span className="meta">
          {areas[plan.area]} · {plan.kind === 'task' ? 'Разовая задача' : repeatLabel(plan.days)}
        </span>
      </div>
      {entry.description && <p className="conditions">{entry.description}</p>}
      {entry.rules?.stages && <StageList stages={entry.rules.stages} />}
      <div className="facts grow">
        {end && plan.kind === 'habit' && (
          <span className="challenge-period">
            Общие даты
            <b>
              {formatPlanDate(entry.plan.date, today)} – {formatPlanDate(end, today)}
            </b>
          </span>
        )}
        {(joined || available || plan.kind === 'task') && (
          <span>
            {plan.kind === 'task' ? (end ? 'Дата для всех' : 'Срок') : 'Первый день'}
            <b>
              {formatPlanDate(first, today)} {plan.time}
            </b>
          </span>
        )}
        {plan.kind === 'habit' && (
          <span>
            Цель
            <b>
              {entry.rules?.stages
                ? 'Все этапы'
                : entry.target +
                  (new Intl.PluralRules('ru').select(entry.target) === 'few' ? ' раза' : ' раз')}
            </b>
          </span>
        )}
        {!joined && plan.kind === 'habit' && end && end >= today && (
          <span>
            Осталось по расписанию<b>{days(remaining)}</b>
          </span>
        )}
        {entry.rules?.onMiss === 'stepBack' && (
          <span>
            За пропуск<b>−1 шаг</b>
          </span>
        )}
      </div>
      {!joined && !available && (
        <small className="challenge-limit">
          {end && end < today ? 'Срок прошёл' : 'Для цели осталось мало дней'}
        </small>
      )}
    </>
  )
}

type OpenChallenge = (id: string, source: HTMLButtonElement) => void

export function PublicBoard({
  state,
  unchecked,
  filter,
  change,
  show,
  refresh,
  create,
}: {
  unchecked: ReadonlyMap<string, string>
  state: State
  filter: CatalogFilter
  change: (filter: CatalogFilter) => void
  show: OpenChallenge
  refresh: () => void
  create: () => void
}) {
  const { query, following, available } = filter
  const search = (value: string) => change({ ...filter, query: value })
  const needle = searchText(query)
  const entries = discover(state, filter)
  const noAuthors = following && !state.followedAuthors?.length
  const joinedById = new Map(state.items.filter((i) => i.challenge).map((i) => [i.challenge, i]))
  return (
    <section className="stack challenge-browser" aria-label="Общие челленджи">
      <div className="split">
        <label className="community-search grow">
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            aria-label="Найти челлендж"
            aria-description="По названию, заданию этапа, условиям или имени автора"
            placeholder="Поиск"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button className="round" aria-label="Обновить челленджи" onClick={refresh}>
          <RefreshCw size={17} />
        </button>
      </div>
      <div className="catalog-filters" role="group" aria-label="Фильтры челленджей">
        <button aria-pressed={following} onClick={() => change({ ...filter, following: !following })}>
          {following ? <Check size={17} /> : <UsersRound size={17} />} Из подписок
        </button>
        <button aria-pressed={available} onClick={() => change({ ...filter, available: !available })}>
          {available ? <Check size={17} /> : <PlusCircle size={17} />} Можно вступить
        </button>
      </div>
      {entries.length === 0 ? (
        <div className="card empty" role="status">
          <Trophy size={32} />
          {needle ? (
            <>
              <h2>Ничего не нашли</h2>
              <p>
                Попробуйте название, имя автора, условие или задание этапа.
                {(following || available) && ' Для поиска по всему каталогу снимите фильтры.'}
              </p>
              <button className="text-button" onClick={() => search('')}>
                Сбросить поиск
              </button>
            </>
          ) : following || available ? (
            <>
              <h2>{noAuthors ? 'Нет челленджей из подписок' : 'Пока нет новых челленджей'}</h2>
              <p>
                {noAuthors
                  ? 'Здесь появятся публикации авторов, на которых вы подписаны. Найти людей можно в разделе «Сообщество → Люди».'
                  : 'Среди выбранных челленджей нет доступных для вступления. Уже начатые можно найти в личном плане и архиве.'}
              </p>
            </>
          ) : (
            <>
              <h2>Пока нет общих челленджей</h2>
              <p>Придумайте посильную цель. У каждого будет свой план, а вместе проще начать.</p>
              <button className="secondary" onClick={create}>
                Создать первый челлендж
              </button>
            </>
          )}
          {(following || available) && (
            <button className="secondary" onClick={() => change({ ...fullCatalog, query })}>
              Снять фильтры
            </button>
          )}
        </div>
      ) : (
        <div className="cards">
          {entries.map((c) => {
            const joined = joinedById.get(c.id)
            const matchedStage = needle && c.rules?.stages?.find((s) => searchText(s).includes(needle))
            return (
              <article
                className="card stack public-card"
                key={c.id}
                id={'challenge-' + c.id}
                aria-label={c.plan.title}
              >
                <div className="split">
                  <Icon name={c.plan.icon} />
                  <small className="grow">
                    {c.author.id === state.space ? 'Вы автор' : c.author.name}
                  </small>
                  <Points value={c.plan.points} />
                </div>
                <div>
                  <h3>{c.plan.title}</h3>
                  <span className="meta">
                    {c.rules?.stages
                      ? repeatLabel(c.plan.days) +
                        ' · ' +
                        c.target +
                        (c.target <= 4 ? ' этапа' : ' этапов')
                      : c.target === 1
                        ? 'Один раз'
                        : repeatLabel(c.plan.days) +
                          ' · ' +
                          c.target +
                          (new Intl.PluralRules('ru').select(c.target) === 'few' ? ' раза' : ' раз')}
                  </span>
                  {c.rules?.end && (
                    <span className="meta">
                      {c.rules.end < state.today
                        ? 'Срок прошёл'
                        : !joined && !canStart(c, state.today)
                          ? 'Приём завершён'
                          : (c.plan.kind === 'task' ? 'Общая дата · ' : 'По ') +
                            formatPlanDate(c.rules.end, state.today)}
                    </span>
                  )}
                </div>
                {c.description && <p className="conditions">{c.description}</p>}
                {c.rules?.stages && (
                  <small className="stage-hint">
                    {matchedStage ? 'Этап · ' + matchedStage : 'Первый этап · ' + c.rules.stages[0]}
                  </small>
                )}
                <div className="split roster-count">
                  <UsersRound size={17} />
                  {unchecked.has(c.id) ? (
                    <span>Статус пока неизвестен</span>
                  ) : (
                    <>
                      <span className="grow">
                        {c.participants.length
                          ? 'Участников · ' + c.participants.length
                          : 'Пока без участников'}
                      </span>
                      {joined && <b>{joined.archived ? 'У вас в архиве' : 'Вы участвуете'}</b>}
                    </>
                  )}
                </div>
                <button
                  className="secondary"
                  id={'conditions-' + c.id}
                  onClick={(event) => show(c.id, event.currentTarget)}
                >
                  {unchecked.get(c.id) ?? 'Условия и участники'}
                </button>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

export function ChallengeAnnouncements({
  entries,
  show,
  title,
  browse,
  group = 'created',
  returningTo,
}: {
  entries: ChallengeLink[]
  show?: OpenChallenge
  title?: string
  browse?: () => void
  group?: 'created' | 'joined'
  returningTo?: string
}) {
  const [all, expand] = useState(
    () => entries.findIndex((entry) => group + '-' + entry.id === returningTo) >= 2,
  )
  const visible = browse ? entries.slice(0, 1) : !all ? entries.slice(0, 2) : entries
  return (
    <section
      className={'card challenge-announcements' + (browse ? ' feed-invitations' : '')}
      aria-label={title ?? 'Приглашения в челленджи'}
    >
      {browse ? (
        <div className="invitation-heading">
          <h3>Челленджи из подписок</h3>
          <button aria-label={'Все приглашения · ' + entries.length} onClick={browse}>
            Все · {entries.length} <ChevronRight size={16} />
          </button>
        </div>
      ) : (
        <h3>
          {title} · {entries.length}
        </h3>
      )}
      {visible.map((c) => {
        const content = (
          <>
            <Icon name={c.plan.icon} />
            <span className="grow">
              <strong>{c.plan.title}</strong>
              <small>Автор · {c.author.name}</small>
            </span>
          </>
        )
        return show ? (
          <button
            className="split left"
            key={c.id}
            id={group + '-' + c.id}
            onClick={(event) => show(c.id, event.currentTarget)}
          >
            {content}
            <ChevronRight size={18} />
          </button>
        ) : (
          <div className="split" key={c.id}>
            {content}
          </div>
        )
      })}
      {!browse && entries.length > 2 && (
        <button className="text-button" aria-expanded={all} onClick={() => expand(!all)}>
          {all ? 'Свернуть' : 'Показать ещё · ' + (entries.length - 2)}
        </button>
      )}
    </section>
  )
}

export function PublishPreview({
  draft,
  today,
  publish,
  close,
}: {
  draft: LocalChallenge
  today: string
  publish: () => void
  close: () => void
}) {
  return (
    <div className="stack public-sheet">
      <Conditions entry={draft} today={today} preview />
      <p>
        Все участники увидят ваше имя и эти условия в общих челленджах и на вашей странице. Подписчики
        получат приглашение в ленте.
      </p>
      <p>
        {draft.rules?.end ? 'Даты общие для всех.' : 'У каждого свой старт.'} Выполнение отмечают на
        честном слове. Условия закрепятся. Публикацию можно будет убрать.
      </p>
      <button className="primary" onClick={publish} disabled={!canStart(draft, today)}>
        <Send size={18} />
        Опубликовать для всех
      </button>
      <button className="text-button" onClick={close}>
        Оставить черновиком
      </button>
    </div>
  )
}

export function PublicDetails({
  id,
  state,
  act,
  open,
  visit,
  close,
}: {
  id: string
  state: State
  act: (action: Action) => void
  open: (item: Item) => void
  visit: (id: Account, source: HTMLButtonElement) => void
  close: () => void
}) {
  const [confirm, ask] = useState(false)
  const entry = state.publicChallenges.find((c) => c.id === id)
  if (!entry)
    return (
      <div className="stack">
        <p>Челлендж снят с публикации. Если вы вступили раньше, он остался в вашем плане.</p>
        <button className="secondary" onClick={close}>
          Понятно
        </button>
      </div>
    )
  const joined = state.items.find((i) => i.challenge === id)
  const own = entry.author.id === state.space
  if (confirm && own)
    return (
      <div className="stack public-sheet">
        <h3>{entry.plan.title}</h3>
        <p>
          Челлендж исчезнет из поиска, ленты и профилей. Новые участники присоединиться не смогут. Те,
          кто уже начал, сохранят свой план и отметки.
        </p>
        <button className="secondary" onClick={() => act({ type: 'withdrawPublic', id })}>
          Подтвердить снятие
        </button>
        <button className="text-button" onClick={() => ask(false)}>
          Отмена
        </button>
      </div>
    )
  return (
    <div className="stack public-sheet">
      <Conditions
        entry={entry}
        today={state.today}
        joined={joined}
        headerAction={
          <button
            className="roster-author split left"
            aria-label={'Профиль автора · ' + entry.author.name}
            id={'author-' + entry.author.id}
            onClick={(event) => visit(entry.author.id, event.currentTarget)}
          >
            <strong className="grow">Автор · {entry.author.name}</strong>
            <ChevronRight size={17} />
          </button>
        }
      />
      <p>
        {!entry.rules?.end && 'У каждого свой старт. '}Подтверждение на честном слове.{' '}
        {entry.rules?.onMiss === 'stepBack'
          ? 'За пропуск в полночь по Стамбулу снимается один шаг к цели. Личные очки сохраняются.'
          : 'Пропуски не отнимают очки.'}
      </p>
      {joined ? (
        <button className="primary" onClick={() => open(joined)}>
          {joined.archived ? 'Открыть в архиве' : 'Мой результат'}
        </button>
      ) : canStart(entry, state.today) ? (
        <>
          <p>Участие, имя и номер профиля увидят все. История отметок остаётся личной.</p>
          <button className="primary" onClick={() => act({ type: 'joinPublic', challenge: id })}>
            Вступить и добавить в план
          </button>
        </>
      ) : (
        <p>Вступление закрыто. Выберите другой челлендж.</p>
      )}
      {own && (
        <button className="text-button muted" onClick={() => ask(true)}>
          Снять с публикации
        </button>
      )}
      <div className="roster">
        <small>Участников · {entry.participants.length}</small>
        {entry.participants.length > 0 && (
          <ul aria-label="Участники">
            {entry.participants.map((p) => (
              <li key={p.id}>
                <button
                  className="split left"
                  aria-label={'Профиль участника · ' + p.name}
                  id={'participant-' + p.id}
                  onClick={(event) => visit(p.id, event.currentTarget)}
                >
                  <span className="grow">
                    {p.name}
                    <small>
                      {p.id === state.space
                        ? 'Вы'
                        : p.id === 'personal'
                          ? 'Владелец Mac'
                          : shortId(p.id)}
                    </small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
