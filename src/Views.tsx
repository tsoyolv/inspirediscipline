import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Archive, ArchiveRestore, Award, Check, PencilLine, Zap } from 'lucide-react'
import {
  areas,
  catalog,
  done,
  entryOn,
  finished,
  levelSize,
  progressThrough,
  scheduleAt,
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
import { Bar, formatDay, Icon, Points, repeatLabel, useFieldError } from './ui.js'
import type { Actions } from './Dashboard.js'
import { requestId } from './api.js'
import { watchForeground } from './session.js'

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
  const entry = entryOn(item, date)
  const checked = !!entry
  const rule = scheduleAt(item, date)
  const habit = item.kind === 'habit'
  const challenge =
    catalog.find((c) => c.id === item.challenge) ?? state.challenges.find((c) => c.id === item.challenge)
  const canMark =
    !item.archived &&
    date <= today &&
    scheduled(item, date) &&
    (!item.challenge || !finished(item) || checked)
  const from = date > today ? today : date
  const progress = progressThrough(item, from)
  const days = Array.from({ length: 14 }, (_, k) => shift(from, k - 13))
  return (
    <div className="stack">
      <div className="detail-title">
        <Icon name={item.icon} />
        <h3 className="grow">{item.title}</h3>
        <Points value={entry?.points ?? rule.points} />
      </div>
      {challenge?.description && <p className="conditions">{challenge.description}</p>}
      <div className="facts">
        <span>
          Сфера<b>{areas[entry?.area ?? rule.area]}</b>
        </span>
        <span>
          {habit ? 'Расписание' : 'Срок'}
          <b>
            {habit ? repeatLabel(rule.days) : formatDay(item.date)} {rule.time}
          </b>
        </span>
        {habit && (
          <span>
            Серия<b>{streak(item, from, today)} дн.</b>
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
          <div>
            <div className="split">
              <strong>{progress >= item.target ? 'Цель достигнута' : 'Выполнено'}</strong>
              <b>
                {progress} из {item.target}
              </b>
            </div>
            <Bar n={progress} total={item.target} />
          </div>
          <div>
            <div className="split">
              <strong>История</strong>
              <small>По {formatDay(from)}</small>
            </div>
            <div className="history">
              {days.map((d) => {
                const status = done(item, d) ? 'yes' : scheduled(item, d) ? 'due' : 'off'
                const description = { yes: 'выполнено', due: 'без отметки', off: 'вне плана' }[status]
                const label = formatDay(d) + ', ' + description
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

function pointLabel(total: number) {
  const form = new Intl.PluralRules('ru').select(total)
  return form === 'one' ? 'очко' : form === 'few' ? 'очка' : 'очков'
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
          {state.items
            .flatMap((i) => i.log.slice(-8).map((e) => ({ ...e, title: i.title, id: i.id })))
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
  save: (a: Action, id: string) => void
  switchSpace: (s: Space) => void
}) {
  const [previous] = useState(state.name)
  const [name, setName] = useState(previous)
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
        save({ type: 'rename', name, previous }, id)
      }}
    >
      {demo && (
        <>
          <p>
            Здесь собраны примеры дел и отметок. Для своих привычек откройте личный план. Оба плана
            сохранятся на Mac.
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
      <button
        className={demo ? 'secondary' : 'primary'}
        disabled={busy || !name.trim() || name.trim() === previous}
      >
        {busy ? 'Подождите…' : 'Сохранить'}
      </button>
      {!demo && (
        <>
          <hr />
          <p>
            Личный план хранится на Mac отдельно от демопрофиля. При переключении оба плана сохранятся.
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
    </form>
  )
}

export function Phone() {
  const [links, setLinks] = useState<string[] | null>()
  useEffect(() => {
    // The Mac may restart the server while this dialog is still open.
    let active: AbortController | undefined
    const load = async () => {
      active?.abort()
      active = new AbortController()
      const { signal } = active
      try {
        const response = await fetch('/api/phone', { signal })
        const codes = response.ok ? await response.json() : null
        if (!signal.aborted) setLinks(codes)
      } catch {
        if (!signal.aborted) setLinks(null)
      }
    }
    load()
    const { stop } = watchForeground(load)
    return () => {
      stop()
      active?.abort()
    }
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
      {links === undefined && <p>Получаем код…</p>}
      {links === null && <p role="alert">Нет связи с сервером. Проверьте, запущен ли он на Mac.</p>}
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
