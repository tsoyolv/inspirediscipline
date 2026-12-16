import { useState, type ReactNode } from 'react'
import {
  Archive,
  ArchiveRestore,
  Award,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  LogOut,
  PencilLine,
  Send,
  Zap,
} from 'lucide-react'
import {
  areas,
  avatars,
  canShareResult,
  catalog,
  done,
  entryOn,
  finished,
  goalProgress,
  levelSize,
  nextPlanned,
  nextStage,
  periodEnded,
  scheduleAt,
  scheduled,
  shift,
  streak,
  summary,
  type Action,
  type Area,
  type AvatarName,
  type Item,
  type Space,
  type State,
} from '../shared/model.js'
import {
  Avatar,
  Bar,
  completionText,
  formatDay,
  formatPlanDate,
  Icon,
  InstallationNote,
  pointLabel,
  Points,
  repeatLabel,
  SaveButton,
  useFieldError,
} from './ui.js'
import type { Actions } from './Dashboard.js'
import { requestId } from './api.js'
import { shortId, socialDemo } from './session.js'
import { StartSharing } from './Feed.js'
import { personalRecord, practiceSummary, returnStatus } from '../shared/progress.js'
import { HabitProgress, Milestones, Practice, type ProgressActions } from './Practice.js'
import { StageList } from './Stages.js'
import { ThankAuthor } from './Gratitude.js'

export function Details({
  state,
  busy,
  mark,
  item,
  date,
  plan,
  edit,
  archive,
  share,
  publications,
  sharing,
  thank,
}: Actions & {
  item: Item
  date: string
  plan: ProgressActions['plan']
  edit: () => void
  archive: () => void
  share: () => void
  publications: () => void
  sharing: (shareStart: boolean) => void
  thank: () => void
}) {
  const { today } = state
  const entry = entryOn(item, date)
  const checked = !!entry
  // Keep the assignment stable while this sheet is open. An update from
  // another device must not quietly substitute a different assignment.
  const [selected, selectStage] = useState(() => entry?.stage ?? nextStage(item))
  const stages = item.rules?.stages
  const selectedElsewhere =
    !entry && selected !== undefined && item.log.some((e) => e.stage === selected)
  const stage = entry?.stage ?? selected ?? nextStage(item)
  const rule = scheduleAt(item, date)
  const habit = item.kind === 'habit'
  const challenge =
    item.sharedChallenge ??
    catalog.find((c) => c.id === item.challenge) ??
    state.challenges.find((c) => c.id === item.challenge)
  const canMark =
    !item.archived &&
    date <= today &&
    scheduled(item, date) &&
    (!item.challenge || !finished(item) || checked)
  const upcoming = !canMark && date === today ? nextPlanned([item], today) : undefined
  const from = date > today ? today : date
  const record = habit && personalRecord(item, from, today)
  const returning = date === today ? returnStatus(item, today) : undefined
  const progress = item.challenge ? goalProgress(item, from, today) : 0
  const { count: completed, total: earned } = summary([item], from)
  const laterMarks = completed < item.log.length
  const published = item.publications?.[0]
  const days = Array.from({ length: 14 }, (_, k) => shift(from, k - 13))
  return (
    <div className="stack">
      <div className="detail-title">
        <Icon name={item.icon} />
        <h3 className="grow">{item.title}</h3>
        <Points value={entry?.points ?? rule.points} />
      </div>
      {challenge?.description && <p className="conditions">{challenge.description}</p>}
      {item.sharedChallenge && (
        <small>
          {item.sharedChallenge.closed
            ? 'Челлендж снят с публикации. Ваш план и отметки сохранены.'
            : item.archived
              ? 'Вы вышли из челленджа. Ваше имя скрыто из списка участников.'
              : 'Общий челлендж · Участие видно всем. Отметки видите только вы.'}
        </small>
      )}
      <div className="facts">
        {item.inspiration?.author && (
          <span>
            Автор примера
            <b className="idea-credit">
              <bdi>{item.inspiration.author.name}</bdi>
            </b>
          </span>
        )}
        {item.rules?.end && (
          <span>
            {periodEnded(item, today) ? 'Период закончился' : 'Последний день'}
            <b>{formatPlanDate(item.rules.end, today)}</b>
          </span>
        )}
        <span>
          Сфера<b>{areas[entry?.area ?? rule.area]}</b>
        </span>
        <span>
          {habit ? 'Расписание' : 'Срок'}
          <b>
            {habit ? repeatLabel(rule.days) : formatPlanDate(item.date, today)} {rule.time}
          </b>
        </span>
        {habit && (
          <span>
            Серия<b>{streak(item, from, today)} дн.</b>
          </span>
        )}
        {record && (
          <span>
            {from < today ? 'Рекорд к этой дате' : 'Личный рекорд'}
            <b>{record.count} дн.</b>
          </span>
        )}
      </div>
      {!habit && item.previous.length > 0 && (
        <details className="prior-dates">
          <summary>Прежние сроки · {item.previous.length}</summary>
          <ul>
            {item.previous.map((old, index) => (
              <li key={index}>
                {formatDay(old.date, { day: 'numeric', month: 'long', year: 'numeric' })} {old.time}
              </li>
            ))}
          </ul>
        </details>
      )}
      {habit && (
        <>
          {!item.challenge ? (
            <HabitProgress item={item} through={from} today={today} count={completed} total={earned} />
          ) : (
            <div>
              <div className="split">
                <strong>
                  {stages && from < today
                    ? 'Выполнено к этой дате'
                    : progress >= item.target
                      ? 'Цель достигнута'
                      : item.rules?.onMiss === 'stepBack'
                        ? 'Шаги к цели'
                        : 'Выполнено'}
                </strong>
                <b>
                  {progress} из {item.target}
                </b>
              </div>
              <Bar n={progress} total={item.target} />
              {item.rules?.onMiss === 'stepBack' && (
                <small className="miss-help">
                  {completed > 0 && (
                    <b>
                      Отметок · {completed} · +{earned} {pointLabel(earned)}
                    </b>
                  )}
                  За пропуск −1 шаг, минимум 0. Личные очки сохраняются.
                </small>
              )}
            </div>
          )}
          <div>
            <div className="split">
              <strong>История</strong>
              <small>По {formatPlanDate(from, today)}</small>
            </div>
            <div className="history">
              {days.map((d) => {
                const status = done(item, d) ? 'yes' : scheduled(item, d) ? 'due' : 'off'
                const description = { yes: 'выполнено', due: 'без отметки', off: 'вне плана' }[status]
                const stageOnDay = stages && entryOn(item, d)?.stage
                const label =
                  formatPlanDate(d, today) +
                  ', ' +
                  description +
                  (stageOnDay ? ', этап ' + stageOnDay : '')
                return (
                  <span key={d} role="img" className={status} title={label} aria-label={label}>
                    {Number(d.slice(-2))}
                  </span>
                )
              })}
            </div>
            <small>Закрашено — выполнено, в рамке — без отметки</small>
          </div>
        </>
      )}
      {returning && (
        <p className="return-hint">
          {returning === 'ready'
            ? 'Можно продолжить сегодня. Все предыдущие отметки и очки сохранены.'
            : 'С возвращением! Первый шаг после паузы уже в истории.'}
        </p>
      )}
      {stages && (
        <StageList
          stages={stages}
          personal={{
            log: item.log,
            date,
            today,
            busy,
            selected: entry?.stage ?? (canMark && !selectedElsewhere ? stage : undefined),
            select: canMark && !checked ? selectStage : undefined,
          }}
        />
      )}
      {canMark && selectedElsewhere && (
        <p role="status" className="return-hint">
          Этап {selected} уже отмечен на другой день. Выберите другой этап.
        </p>
      )}
      {canMark && !selectedElsewhere && (
        <button
          data-mark
          className={checked ? 'secondary' : 'primary'}
          disabled={busy}
          onClick={(event) => mark(item, date, event.detail === 0, stage)}
        >
          <Check size={19} />
          {checked ? 'Снять отметку' : 'Выполнить'}
          {stage ? (checked ? ' · этап ' : ' этап ') + stage : ''}
          {date !== today ? ' · ' + formatPlanDate(date, today) : ''}
        </button>
      )}
      {upcoming ? (
        <button className="secondary" disabled={busy} onClick={() => plan(upcoming.date, item.id)}>
          Открыть план на {formatPlanDate(upcoming.date, today)}
        </button>
      ) : (
        !canMark &&
        !item.archived &&
        !(item.challenge && finished(item)) && (
          <p>
            {periodEnded(item, today)
              ? 'Период закончился. В календаре можно уточнить отметки за прошедшие дни.'
              : date > today && scheduled(item, date)
                ? 'Отметить выполнение можно с ' + formatPlanDate(date, today)
                : 'Откройте запланированный день в календаре, чтобы поставить отметку.'}
          </p>
        )
      )}
      {published && item.publications && (
        <button
          className="habit-posts left"
          disabled={busy}
          aria-label="Записи привычки"
          aria-describedby="published-habit"
          onClick={publications}
        >
          <span className="grow" id="published-habit">
            <small>
              <Eye size={16} aria-hidden="true" />
              {item.publications.length > 1 ? 'Последняя запись для всех' : 'Видно всем участникам'}
            </small>
            <strong>
              «{published.title}» · {completionText(published.count)}
            </strong>
            {item.publishedResult && published.count !== item.log.length && (
              <small>В более ранней записи · {completionText(item.log.length)}</small>
            )}
            <small>Правки в плане не меняют публикации.</small>
            <b>Записи привычки · {item.publications.length}</b>
          </span>
          <ChevronRight size={19} aria-hidden="true" />
        </button>
      )}
      {item.inspiration && (
        <StartSharing
          shared={item.inspiration.shareStart}
          started={item.log.length > 0}
          busy={busy}
          change={sharing}
        />
      )}
      {item.gratitude && <ThankAuthor result={item.gratitude} busy={busy} review={thank} />}
      {state.space !== 'demo' && canShareResult(item) && (
        <>
          {laterMarks && (
            <small id="share-latest">
              В предпросмотре будет итог на сегодня · {completionText(item.log.length)}
            </small>
          )}
          <button
            className="text-button"
            disabled={busy}
            onClick={share}
            aria-describedby={laterMarks ? 'share-latest' : undefined}
          >
            <Send size={17} /> Поделиться достижением
          </button>
        </>
      )}
      {item.publishedResult && !published && (
        <small>Запись с этим числом выполнений уже есть в разделе «Мои записи».</small>
      )}
      {item.sharedChallenge && (
        <div className="participation">
          <small>
            {item.archived
              ? item.sharedChallenge.closed
                ? 'Можно продолжать в личном плане.'
                : 'При возвращении ваше имя снова увидят в списке участников.'
              : 'После выхода челлендж останется в архиве с отметками и очками.'}
          </small>
          <button className="text-button" disabled={busy} onClick={archive}>
            {item.archived
              ? item.sharedChallenge.closed
                ? 'Вернуть в план'
                : 'Вернуться в челлендж'
              : 'Выйти из челленджа'}
          </button>
        </div>
      )}
      {!item.challenge && (
        <div className="split">
          {!item.archived && (
            <button className="text-button" onClick={edit}>
              <PencilLine size={17} />
              Изменить
            </button>
          )}
          <button className="text-button muted" disabled={busy} onClick={archive}>
            {item.archived ? (
              <>
                <ArchiveRestore size={18} />
                Вернуть из архива
              </>
            ) : (
              <>
                <Archive size={18} />В архив
              </>
            )}
          </button>
        </div>
      )}
    </div>
  )
}

export function Stats({ state, ...actions }: { state: State } & ProgressActions) {
  const { total, count, level, xp, scores } = summary(state.items)
  const colors = ['#1b9476', '#8c7bd1', '#e9a23c', '#d97a96']
  let start = 0
  const stops = Object.values(scores).map((score, k) => {
    const from = start
    start += total ? (score * 100) / total : 0
    return colors[k] + ' ' + from + '% ' + start + '%'
  })
  const result = practiceSummary(state.items, state.today)
  return (
    <div className="cards stats">
      <Practice
        result={result}
        today={state.today}
        demo={state.space === 'demo'}
        upcoming={
          !result.days.size
            ? nextPlanned(
                state.items.filter((i) => i.kind === 'habit' || i.challenge),
                state.today,
              )
            : undefined
        }
        {...actions}
      />
      <section className="card stack">
        <div className="split">
          <h2>Уровень {level}</h2>
          <Award color="var(--primary)" />
        </div>
        <div>
          <p>
            Личный опыт · {xp} из {levelSize} очков
          </p>
          <Bar n={xp} total={levelSize} />
          <small className="level-hint">
            До следующего уровня ещё {levelSize - xp} {pointLabel(levelSize - xp)}
          </small>
        </div>
        <div className="facts">
          <span>
            Всего очков<b>{total}</b>
          </span>
          <span>
            Всего выполнений<b>{count}</b>
          </span>
          <span>
            Лучшая текущая серия<b>{result.current} дн.</b>
          </span>
        </div>
      </section>
      <Milestones result={result} today={state.today} open={actions.open} />
      <section className="card stack">
        <h2>Сферы жизни</h2>
        <div
          className="donut"
          style={{ background: total ? 'conic-gradient(' + stops.join(',') + ')' : '#e9eeeb' }}
        >
          <b>
            {total}
            <small>{pointLabel(total)}</small>
          </b>
        </div>
        <div className="facts">
          {(Object.keys(areas) as Area[]).map((a, k) => (
            <span key={a}>
              <i style={{ background: colors[k] }} />
              {areas[a]}
              <b>{scores[a]}</b>
            </span>
          ))}
        </div>
      </section>
      <section className="card stack">
        <h2>Последние отметки</h2>
        <div className="facts">
          {!count && <p>Здесь появятся выполненные дела.</p>}
          {state.recent.map((e) => {
            const item = state.items.find((i) => i.id === e.id)
            const n = item?.rules?.stages && entryOn(item, e.date)?.stage
            return (
              <span key={e.date + e.id}>
                <span className="grow">
                  {e.title}
                  {n && (
                    <small className="stage-hint">
                      Этап {n} · {item.rules?.stages?.[n - 1]}
                    </small>
                  )}
                  <small>{formatPlanDate(e.date, state.today)}</small>
                </span>
                <Points value={e.points} />
              </span>
            )
          })}
        </div>
      </section>
    </div>
  )
}
export function Profile({
  state,
  busy,
  failure,
  save,
  switchSpace,
  preview,
  logout,
}: {
  state: State
  busy: boolean
  failure?: ReactNode
  save: (a: Action, id: string) => void
  switchSpace: (s: Space) => void
  preview: () => void
  logout?: () => void
}) {
  const [previous] = useState(state.name)
  const [name, setName] = useState(previous)
  const [previousAvatar] = useState(state.avatar)
  const [avatar, setAvatar] = useState(previousAvatar)
  const [choosing, choose] = useState(false)
  const changed = name.trim() !== previous || avatar !== previousAvatar
  const [id] = useState(requestId)
  const error = useFieldError<'name'>()
  const { level, total } = summary(state.items)
  const demo = state.space === 'demo'
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (!name.trim()) return error.report('name', 'Введите имя')
        const change =
          avatar !== previousAvatar
            ? { previous: previousAvatar ?? null, value: avatar ?? null }
            : undefined
        save({ type: 'rename', name, previous, avatar: change }, id)
      }}
    >
      <InstallationNote />
      {demo && (
        <>
          <p>
            Здесь примеры дел и отметок. Ваши привычки и лента друзей доступны в личном плане.
            {!socialDemo && ' Оба плана сохранятся на Mac.'}
          </p>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => switchSpace('personal')}
          >
            Открыть личный план
          </button>
          <hr />
        </>
      )}
      {state.space.startsWith('user-') && (
        <small className="account-id">Профиль · {shortId(state.space)}</small>
      )}
      <div className="facts">
        <span>
          <Award size={19} />
          Уровень {level}
          <b>
            <Zap size={16} />
            {total} {pointLabel(total)}
          </b>
        </span>
      </div>
      <label>
        Имя
        <input
          required
          maxLength={32}
          value={name}
          {...error.props('name')}
          onChange={(e) => {
            setName(e.target.value)
            if (e.target.value.trim()) error.clear('name')
            else error.report('name', 'Введите имя')
          }}
        />
      </label>
      {error.hint('name')}
      {!demo && (
        <>
          <button
            type="button"
            className="split avatar-choice"
            aria-expanded={choosing}
            aria-label="Выбрать аватар"
            onClick={() => choose(!choosing)}
          >
            <Avatar avatar={avatar} name={name.trim() || previous} />
            <span className="grow left">
              Аватар<small>{avatar ? avatarNames[avatar] : 'Первая буква имени'}</small>
            </span>
            <ChevronDown size={18} />
          </button>
          {choosing && (
            <div role="group" aria-label="Ваш аватар" className="avatar-options">
              {[undefined, ...avatars].map((value) => (
                <button
                  type="button"
                  key={value ?? 'letter'}
                  aria-pressed={avatar === value}
                  aria-label={value ? avatarNames[value] : 'Первая буква имени'}
                  onClick={() => setAvatar(value)}
                >
                  <Avatar avatar={value} name={name.trim() || previous} />
                </button>
              ))}
            </div>
          )}
          <small>Имя и аватар видны участникам сообщества. Ваши дела останутся личными.</small>
        </>
      )}
      <SaveButton
        failure={failure}
        className={demo ? 'secondary' : 'primary'}
        disabled={busy || !name.trim() || !changed}
      >
        {busy ? 'Подождите…' : 'Сохранить'}
      </SaveButton>
      {!demo && !changed && (
        <button type="button" className="secondary" disabled={busy} onClick={preview}>
          <Eye size={18} /> Как меня видят
        </button>
      )}
      {state.space === 'personal' && (
        <>
          <hr />
          <p>
            {socialDemo
              ? 'Можно переключиться на примеры дел без ленты друзей.'
              : 'Личный план хранится на Mac отдельно от демопрофиля. При переключении оба плана сохранятся.'}
          </p>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => switchSpace('demo')}
          >
            Вернуться в демо
          </button>
        </>
      )}
      {logout && (
        <>
          <hr />
          <small>
            {!socialDemo && 'Дела и прогресс сохранятся на Mac. '}Для нового входа понадобится другой
            QR-код этого профиля.
          </small>
          <button type="button" className="secondary" disabled={busy} onClick={logout}>
            <LogOut size={18} /> Выйти
          </button>
        </>
      )}
    </form>
  )
}
const avatarNames: Record<AvatarName, string> = {
  plant: 'Росток',
  sun: 'Солнце',
  moon: 'Луна',
  heart: 'Сердце',
  bike: 'Велосипед',
  book: 'Книга',
  coffee: 'Кофе',
}
