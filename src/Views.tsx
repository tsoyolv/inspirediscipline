import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Archive, ArchiveRestore, Award, Check, PencilLine, Plus, Trophy, Zap } from 'lucide-react'
import {
  areas,
  catalog,
  done,
  finished,
  levelSize,
  scheduled,
  shift,
  streak,
  summary,
  type Action,
  type Area,
  type Item,
  type Space,
  type State,
} from '../shared/model.js'
import { Bar, formatDay, Icon, Points, repeatLabel } from './ui.js'
import type { Actions } from './Dashboard.js'

export function Challenges({ state, busy, open, act }: Actions & { act: (a: Action) => void }) {
  const active = state.items.filter((i) => i.challenge && !finished(i))
  const complete = state.items.filter((i) => i.challenge && finished(i))
  const available = catalog.filter((c) => !state.items.some((i) => i.challenge === c.id))
  const group = (title: string, items: Item[]) =>
    items.length > 0 && (
      <section>
        <h2>{title}</h2>
        <div className="cards">
          {items.map((i) => (
            <button className="card stack left" key={i.id} onClick={() => open(i)}>
              <div className="split">
                <Icon name={i.icon} />
                <Points value={i.points} />
              </div>
              <h3>{i.title}</h3>
              <div>
                <p>
                  {i.log.length} из {i.target} дней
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
    <div className="sections">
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
                  <h3>{c.title}</h3>
                  <span className="meta">
                    {c.target} дней · {areas[c.area]}
                  </span>
                </div>
                <p className="grow">{c.description}</p>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => act({ type: 'join', challenge: c.id })}
                >
                  <Plus size={19} />
                  Принять
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {group('Завершённые', complete)}
    </div>
  )
}

export function Details({
  state,
  busy,
  mark,
  item,
  date,
  edit,
  archive,
}: Actions & {
  item: Item
  date: string
  edit: () => void
  archive: () => void
}) {
  const { today } = state
  const checked = done(item, date)
  const habit = item.kind === 'habit'
  const challenge = catalog.find((c) => c.id === item.challenge)
  const canMark =
    !item.archived &&
    date <= today &&
    scheduled(item, date) &&
    (!challenge || !finished(item) || checked)
  const from = date > today ? today : date
  const days = Array.from({ length: 14 }, (_, k) => shift(from, k - 13))
  return (
    <div className="stack">
      <div className="detail-title">
        <Icon name={item.icon} />
        <h3 className="grow">{item.title}</h3>
        <Points value={item.points} />
      </div>
      {challenge && <p>{challenge.description}</p>}
      <div className="facts">
        <span>
          Сфера<b>{areas[item.area]}</b>
        </span>
        <span>
          {habit ? 'Расписание' : 'Срок'}
          <b>
            {habit ? repeatLabel(item.days) : formatDay(item.date)} {item.time}
          </b>
        </span>
        {habit && (
          <span>
            Серия<b>{streak(item, today)} дн.</b>
          </span>
        )}
      </div>
      {habit && (
        <>
          <div>
            <div className="split">
              <strong>{finished(item) ? 'Цель достигнута' : 'До цели'}</strong>
              <b>
                {item.log.length} из {item.target}
              </b>
            </div>
            <Bar n={item.log.length} total={item.target} />
          </div>
          <div>
            <div className="split">
              <strong>История</strong>
              <small>По {formatDay(from)}</small>
            </div>
            <div className="history">
              {days.map((d) => (
                <span
                  key={d}
                  className={done(item, d) ? 'yes' : scheduled(item, d) ? 'due' : ''}
                  title={formatDay(d)}
                  aria-label={
                    formatDay(d) +
                    (done(item, d) ? ', выполнено' : scheduled(item, d) ? ', без отметки' : ', выходной')
                  }
                >
                  {Number(d.slice(-2))}
                </span>
              ))}
            </div>
            <small>Зелёный — выполнено, серый — без отметки</small>
          </div>
        </>
      )}
      {canMark && (
        <button
          className={checked ? 'secondary' : 'primary'}
          disabled={busy}
          onClick={() => mark(item, date)}
        >
          <Check size={19} />
          {checked ? 'Снять отметку' : 'Выполнить'}
          {date !== today ? ' · ' + formatDay(date) : ''}
        </button>
      )}
      {!canMark && !item.archived && !finished(item) && (
        <p>Откройте запланированный день в календаре, чтобы поставить отметку.</p>
      )}
      {!challenge && (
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

export function Stats({ state }: { state: State }) {
  const { total, count, level, xp, scores } = summary(state.items)
  const colors = ['#1b9476', '#8c7bd1', '#e9a23c', '#d97a96']
  let start = 0
  const stops = Object.values(scores).map((score, k) => {
    const from = start
    start += total ? (score * 100) / total : 0
    return colors[k] + ' ' + from + '% ' + start + '%'
  })
  const best = Math.max(0, ...state.items.filter((i) => !i.archived).map((i) => streak(i, state.today)))
  return (
    <div className="cards stats">
      <section className="card stack">
        <div className="split">
          <h2>Уровень {level}</h2>
          <Award color="var(--primary)" />
        </div>
        <div>
          <p>
            {xp} из {levelSize} очков до следующего уровня
          </p>
          <Bar n={xp} total={levelSize} />
        </div>
        <div className="facts">
          <span>
            Всего очков<b>{total}</b>
          </span>
          <span>
            Всего выполнений<b>{count}</b>
          </span>
          <span>
            Лучшая текущая серия<b>{best} дн.</b>
          </span>
        </div>
      </section>
      <section className="card stack">
        <h2>Сферы жизни</h2>
        <div
          className="donut"
          style={{ background: total ? 'conic-gradient(' + stops.join(',') + ')' : '#e9eeeb' }}
        >
          <b>
            {total}
            <small>очков</small>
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
          {state.items
            .flatMap((i) => i.log.map((e) => ({ ...e, title: i.title, id: i.id })))
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 8)
            .map((e) => (
              <span key={e.date + e.id}>
                <span className="grow">
                  {e.title}
                  <small>{formatDay(e.date)}</small>
                </span>
                <Points value={e.points} />
              </span>
            ))}
        </div>
      </section>
    </div>
  )
}
export function Profile({
  state,
  busy,
  save,
  switchSpace,
}: {
  state: State
  busy: boolean
  save: (a: Action) => void
  switchSpace: (s: Space) => void
}) {
  const [name, setName] = useState(state.name)
  const { level, total } = summary(state.items)
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        save({ type: 'rename', name })
      }}
    >
      <div className="facts">
        <span>
          <Award size={19} />
          Уровень {level}
          <b>
            <Zap size={16} />
            {total} очков
          </b>
        </span>
      </div>
      <label>
        Имя
        <input required maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <button className="primary" disabled={busy || !name.trim()}>
        Сохранить
      </button>
      <hr />
      <h3>{state.space === 'demo' ? 'Демопрофиль' : 'Личный профиль'}</h3>
      <p>
        {state.space === 'demo'
          ? 'Здесь есть примеры дел и отметок. Для своих привычек откройте отдельный личный план.'
          : 'Ваши дела хранятся на компьютере отдельно от демопрофиля.'}{' '}
        При переключении оба плана сохранятся.
      </p>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => switchSpace(state.space === 'demo' ? 'personal' : 'demo')}
      >
        {state.space === 'demo' ? 'Открыть личный план' : 'Вернуться в демо'}
      </button>
    </form>
  )
}

export function Phone() {
  const [links, setLinks] = useState<string[]>()
  useEffect(() => {
    fetch('/api/phone')
      .then((r) => r.json())
      .then(setLinks)
      .catch(() => setLinks([]))
  }, [])
  return (
    <div className="stack">
      <p>Подключите телефон к тому же Wi-Fi, что и Mac. Наведите камеру на код и откройте ссылку.</p>
      {links?.map((link) => (
        <div className="qr" key={link}>
          <QRCodeSVG value={link} size={210} level="M" marginSize={3} />
          {links.length > 1 && <small>{new URL(link).hostname}</small>}
        </div>
      ))}
      {!links && <p>Получаем код…</p>}
      {links?.length === 0 && (
        <p role="alert">
          Нет доступного сетевого адреса. Подключите Mac к Wi-Fi и перезапустите сервер.
        </p>
      )}
      <small>
        Код даёт доступ к обоим планам до перезапуска сервера. Используйте его только в доверенной сети и
        не пересылайте другим.
      </small>
    </div>
  )
}
