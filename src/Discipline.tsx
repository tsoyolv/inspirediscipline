import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  CalendarCheck,
  ChevronRight,
  EyeOff,
  Heart,
  HeartHandshake,
  LockKeyhole,
  RefreshCw,
  Sprout,
  Trophy,
  UsersRound,
} from 'lucide-react'
import {
  rankingWindow,
  standings,
  type Discipline,
  type Scope,
  type Score,
  type Visibility,
} from '../shared/discipline.js'
import type { Account } from '../shared/model.js'
import { call, PhoneAccessError } from './api.js'
import { shortId, watchForeground } from './session.js'
import { Avatar, formatPlanDate, Tabs } from './ui.js'
import './discipline.css'

export const progressTabs = { personal: 'Личное', ranking: 'Рейтинг', impact: 'Влияние' }
const circles = { friends: 'Друзья', everyone: 'Все' }
const plural = new Intl.PluralRules('ru')
const days = (n: number) =>
  n + (plural.select(n) === 'one' ? ' день' : plural.select(n) === 'few' ? ' дня' : ' дней')

function Identity({ score, self }: { score: Score; self?: boolean }) {
  return (
    <>
      <Avatar name={score.name} avatar={score.avatar} />
      <span className="grow">
        <strong>{score.name}</strong>
        <small>
          {self && 'Вы · '}
          {score.id === 'personal' ? 'Владелец Mac' : shortId(score.id)}
        </small>
      </span>
    </>
  )
}

function Participation({
  me,
  save,
  busy,
}: {
  me: Discipline['me']
  save: (v: Visibility) => void
  busy: boolean
}) {
  const [preview, setPreview] = useState(false)
  const prompt = useRef<HTMLHeadingElement>(null)
  const open = useRef<HTMLButtonElement>(null)
  const changed = useRef(false)
  useEffect(() => {
    if (!changed.current) return
    const target = preview ? prompt.current : open.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }, [preview])
  function showPreview(show: boolean) {
    changed.current = true
    setPreview(show)
  }
  if (me.visible)
    return (
      <div className="rank-status">
        <small>
          {me.days
            ? 'Вас видят все'
            : 'Вы участвуете. Ваше имя появится после первой отметки в чужом общем челлендже.'}
        </small>
        <button
          className="text-button"
          disabled={busy}
          onClick={() => save({ visible: false, version: me.version })}
        >
          <EyeOff size={17} /> Скрыть из рейтинга
        </button>
      </div>
    )
  if (!preview)
    return (
      <div className="rank-status">
        <small>
          <EyeOff size={16} /> Вы скрыты
        </small>
        <button ref={open} className="primary" disabled={busy} onClick={() => showPreview(true)}>
          Войти в рейтинг
        </button>
      </div>
    )
  return (
    <div className="rank-consent">
      <h3 ref={prompt} tabIndex={-1}>
        Что увидят другие
      </h3>
      <div className="post-author">
        <Identity score={me} />
        <b>{days(me.days)}</b>
      </div>
      <p>
        Все участники сообщества увидят имя, аватар, номер профиля и число дней с выполнениями. Считаем
        последние {rankingWindow} дней, в том числе до вступления в рейтинг. Сами даты остаются личными.
      </p>
      {!me.days && <p>Пока нет подходящих отметок, вас не будет в списке.</p>}
      <p>
        В маленьком кругу по изменению числа дней можно догадаться о выполнении. Скрыться можно в любой
        момент.
      </p>
      <button
        className="primary"
        disabled={busy}
        onClick={() => save({ visible: true, version: me.version })}
      >
        Показывать мой результат
      </button>
      <button className="text-button muted" disabled={busy} onClick={() => showPreview(false)}>
        Остаться скрытым
      </button>
    </div>
  )
}

type BoardActions = {
  scope: Scope
  select: (scope: Scope) => void
  visit: (id: Account, source: HTMLButtonElement) => void
  challenges: () => void
}

function Board({
  data,
  scope,
  select,
  visit,
  challenges,
  busy,
  save,
  refresh,
}: BoardActions & {
  data: Discipline
  busy: boolean
  save: (choice: Visibility) => void
  refresh: React.ReactNode
}) {
  const rows = standings(data, scope)
  const own = rows.find((p) => p.id === data.me.id)
  return (
    <>
      <section className="card rank-card" aria-label="Моя дисциплина">
        <div className="split">
          <div className="grow">
            <h2>Дисциплина</h2>
            <small>
              {formatPlanDate(data.from, data.today)} – {formatPlanDate(data.today, data.today)}
            </small>
          </div>
          {refresh}
        </div>
        <div className="rank-total">
          <CalendarCheck size={23} />
          <b>{days(data.me.days)}</b>
          <span>из {rankingWindow}</span>
          {own && <span className="rank-place">{own.place} место</span>}
        </div>
        <p>День с отметкой в общем челлендже другого автора засчитываем один раз.</p>
        <details>
          <summary>Как считается рейтинг</summary>
          <p>
            Берём последние четыре недели, включая сегодня по Стамбулу. Десять отметок за день дают тот
            же результат, что и одна. Отметки в разные дни складываются.
          </p>
          <p>
            Считаем только чужие опубликованные челленджи, в которых вы участвуете. Личные дела, свои
            челленджи, очки и реакции на место не влияют.
          </p>
          <p>
            Исправления отметок учитываются сразу. После выхода или снятия публикации её дни перестают
            учитываться. В личном плане история сохраняется.
          </p>
          <p>
            В списке друзей учитываются взаимные подписки. При равном результате место одно на всех.
            После двух первых мест идёт третье.
          </p>
        </details>
        <div aria-live="polite">
          <Participation key={data.me.version + '-' + data.today} me={data.me} save={save} busy={busy} />
        </div>
      </section>
      <section className="rank-board" aria-label="Рейтинг дисциплины">
        <Tabs labels={circles} value={scope} select={select} />
        {rows.length > 0 ? (
          <ol
            className="card rank-list"
            aria-label={scope === 'friends' ? 'Рейтинг друзей' : 'Общий рейтинг'}
          >
            {rows.map((row) => (
              <li key={row.id} value={row.place}>
                <button
                  className="left rank-row"
                  disabled={busy}
                  data-self={row.id === data.me.id}
                  id={'rank-' + row.id}
                  onClick={(event) => visit(row.id, event.currentTarget)}
                >
                  <span className="rank-number" aria-label={'Место ' + row.place}>
                    {row.place}
                  </span>
                  <Identity score={row} self={row.id === data.me.id} />
                  <b>{days(row.days)}</b>
                  <ChevronRight size={16} />
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <div className="card empty">
            <Trophy size={30} />
            <h3>{scope === 'friends' ? 'Здесь будут результаты друзей' : 'Пока нет участников'}</h3>
            <p>В списке появятся те, кто выбрал участие и сделал хотя бы одну подходящую отметку.</p>
          </div>
        )}
        <button className="secondary" disabled={busy} onClick={challenges}>
          Найти общий челлендж
          <ChevronRight size={17} />
        </button>
      </section>
    </>
  )
}

function Influence({
  impact,
  refresh,
  habits,
  challenges,
}: {
  impact: Discipline['impact']
  refresh: React.ReactNode
  habits: () => void
  challenges: () => void
}) {
  return (
    <section className="card influence" aria-label="Моё влияние">
      <div className="split">
        <div className="grow">
          <h2>Ваше влияние</h2>
          <small>
            <LockKeyhole size={14} /> Только вам · за всё время
          </small>
        </div>
        {refresh}
      </div>
      <div className="impact-stat">
        <span className="green">
          <Sprout size={22} />
        </span>
        <div>
          <h3>Стартов по вашему примеру</h3>
          <b>{impact.starts}</b>
          <p>
            Человек создал привычку по вашей записи, согласился учесть старт и сделал первую отметку.
            Один человек может начать по нескольким записям.
          </p>
        </div>
      </div>
      {impact.thanks > 0 && (
        <div className="impact-stat">
          <span className="yellow">
            <HeartHandshake size={22} />
          </span>
          <div>
            <h3>Благодарностей за пример</h3>
            <b>{impact.thanks}</b>
            <p>
              Люди продолжили привычку спустя неделю и сами решили вас поблагодарить. Отклики видны под
              вашими записями только вам.
            </p>
          </div>
        </div>
      )}
      <div className="impact-stat">
        <span className="blue">
          <UsersRound size={22} />
        </span>
        <div>
          <h3>Участников ваших челленджей</h3>
          <b>{impact.participants}</b>
          <p>
            Считаем других людей в ваших открытых челленджах. Даже если человек участвует в нескольких,
            учитываем его один раз.
          </p>
        </div>
      </div>
      <div className="impact-stat">
        <span className="pink">
          <Heart size={22} />
        </span>
        <div>
          <h3>Реакций на ваши достижения</h3>
          <b>{impact.reactions}</b>
          <p>
            Сумма реакций на опубликованные записи. Личные просьбы о поддержке остаются между друзьями.
          </p>
        </div>
      </div>
      <small>
        Цифры меняются при отзыве согласия, снятии отметок, выходе или удалении публикации. На рейтинг
        они не влияют.
      </small>
      <div className="impact-links">
        <button className="secondary" onClick={habits}>
          Мои привычки
        </button>
        <button className="secondary" onClick={challenges}>
          Мои челленджи
        </button>
      </div>
    </section>
  )
}

export function DisciplineView({
  ready,
  space,
  token,
  today,
  expired,
  impact,
  habits,
  mine,
  ...board
}: BoardActions & {
  ready?: () => void
  space: Account
  token?: string
  today: string
  expired?: () => void
  impact: boolean
  habits: () => void
  mine: () => void
}) {
  const [data, setData] = useState<Discipline>()
  useLayoutEffect(() => {
    if (data) ready?.()
  }, [data, ready])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const sequence = useRef(0)
  async function update(choice?: Visibility) {
    if (writing.current) return
    const id = ++sequence.current
    if (choice) {
      writing.current = true
      setBusy(true)
    }
    try {
      const current = await call<Discipline>('discipline?space=' + space, choice, token)
      if (sequence.current !== id) return
      setData(current)
      setError('')
    } catch (e) {
      if (sequence.current !== id) return
      if (e instanceof PhoneAccessError && expired) return expired()
      // A missing response does not tell us whether the visibility change committed.
      // Never display the old status as confirmed, or resubmit consent on reconnect.
      setData(undefined)
      setError((e as Error).message + (choice ? ' Обновите данные, чтобы проверить участие.' : ''))
    } finally {
      if (sequence.current === id && choice) {
        writing.current = false
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    setBusy(false)
    update()
    const watch = watchForeground(() => update())
    return () => {
      sequence.current++
      writing.current = false
      watch.stop()
    }
  }, [space, token, today])
  const refresh = (
    <button
      className="round"
      disabled={busy}
      aria-label={impact ? 'Обновить влияние' : 'Обновить рейтинг'}
      onClick={() => update()}
    >
      <RefreshCw size={17} />
    </button>
  )
  if (error)
    return (
      <div role="alert" className="alert">
        <span>{error}</span>
        <button className="retry" onClick={() => update()}>
          Обновить
        </button>
      </div>
    )
  if (!data) return <p role="status">Загружаем данные…</p>
  return (
    <div className="discipline-view" aria-busy={busy}>
      {impact ? (
        <Influence impact={data.impact} refresh={refresh} habits={habits} challenges={mine} />
      ) : (
        <Board {...board} data={data} busy={busy} save={update} refresh={refresh} />
      )}
    </div>
  )
}
