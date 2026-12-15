import { useLayoutEffect, useRef, useState } from 'react'
import { HeartHandshake, LockKeyhole, Send } from 'lucide-react'
import {
  encouragement,
  type CommunityAction,
  type Encouragement,
  type Member,
  type PrivateSupport,
} from '../shared/community.js'
import { Avatar, keepInView } from './ui.js'
import { shortId } from './session.js'
import './support.css'

const requestText = 'Мне сегодня пригодится поддержка'
const label = (person: Member) => (person.id === 'personal' ? 'Владелец Mac' : shortId(person.id))
const choices = Object.keys(encouragement) as Encouragement[]
type SupportAction = Extract<CommunityAction, { day: string }>
export type SupportFailure = { action: SupportAction; message: string }

export function supportError(action: SupportAction) {
  const check =
    action.type === 'askSupport'
      ? 'дошла ли просьба'
      : action.type === 'closeSupport'
        ? 'удалена ли просьба'
        : action.reply
          ? 'дошёл ли ответ'
          : 'удалён ли ответ'
  return 'Нет связи с Mac. Обновите ленту, чтобы проверить, ' + check + '.'
}

function Verify({ message, refresh }: { message: string; refresh: () => Promise<boolean> }) {
  const alert = useRef<HTMLDivElement>(null)
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    if (alert.current) keepInView(alert.current, 'nearest')
  }, [])
  return (
    <div role="alert" className="alert" ref={alert}>
      <span>{failed ? 'Проверить пока не удалось. Проверьте Wi-Fi и обновите ленту.' : message}</span>
      <button
        className="retry"
        disabled={checking}
        onClick={async () => {
          setChecking(true)
          setFailed(!(await refresh()))
          setChecking(false)
        }}
      >
        {checking ? 'Проверяем…' : 'Обновить'}
      </button>
    </div>
  )
}

type Options = {
  support: PrivateSupport
  people: Member[]
  busy: boolean
  unchecked?: SupportFailure
  refresh: () => Promise<boolean>
  change: (action: SupportAction) => void
  findFriends: () => void
}

function Ask({ people, support, busy, change, findFriends, unchecked, refresh }: Options) {
  const pending = unchecked?.action.type === 'askSupport' ? unchecked.action : undefined
  const [expanded, setExpanded] = useState(!!pending)
  const [target, setTarget] = useState(pending?.target ?? '')
  const friends = people.filter((p) => p.following && p.followsYou)
  const friend = friends.find((p) => p.id === target)
  return (
    <div className="support-ask">
      {expanded ? (
        <div className="split support-heading">
          <h3 className="grow">Поддержка друга</h3>
          <button
            className="text-button muted"
            disabled={busy}
            onClick={() => {
              setExpanded(false)
              setTarget('')
            }}
          >
            Отмена
          </button>
        </div>
      ) : (
        <button className="text-button" disabled={busy} onClick={() => setExpanded(true)}>
          <HeartHandshake size={20} /> Попросить поддержки
        </button>
      )}
      {expanded &&
        (!friends.length ? (
          <>
            <p>Попросить поддержки можно у друга. Подпишитесь друг на друга, чтобы стать друзьями.</p>
            <button className="secondary" onClick={findFriends}>
              Найти друзей
            </button>
          </>
        ) : (
          <>
            <label>
              Кого попросить
              <select
                value={friend?.id ?? ''}
                disabled={busy}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option value="">Выберите друга</option>
                {friends.map((p) => (
                  <option key={p.id} value={p.id}>
                    {label(p)} · {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="support-preview">
              {friend && (
                <strong>
                  Получатель · {friend.name} · {label(friend)}
                </strong>
              )}
              <p>«{requestText}»</p>
            </div>
            <small>
              Просьбу увидит только выбранный друг в своей ленте. Личный план и отметки останутся у вас.
              Просьба и ответ видны до полуночи по Стамбулу.
            </small>
            {pending && unchecked ? (
              <Verify message={unchecked.message} refresh={refresh} />
            ) : (
              <button
                className="primary"
                disabled={!friend || busy}
                onClick={() =>
                  friend && change({ type: 'askSupport', day: support.day, target: friend.id })
                }
              >
                <Send size={17} />
                Отправить другу
              </button>
            )}
          </>
        ))}
    </div>
  )
}

export function Support(options: Options) {
  const { people, support, busy, unchecked } = options
  const { requests, day } = support
  const sent = requests.some((r) => r.sent)
  const section = useRef<HTMLElement>(null)
  const requested = useRef<SupportAction>(undefined)
  function change(action: SupportAction) {
    requested.current = action
    options.change(action)
  }
  async function refresh() {
    requested.current = unchecked?.action
    const updated = await options.refresh()
    if (!updated) requested.current = undefined
    return updated
  }
  // The confirmation can replace a tall form above the viewport. Only follow
  // an explicit action on this screen, never a routine background refresh.
  useLayoutEffect(() => {
    const action = requested.current
    requested.current = undefined
    if (!action || unchecked || !section.current) return
    const target = section.current.querySelector<HTMLElement>(
      action.type === 'replySupport'
        ? '#support-' + action.id + ' .support-choices'
        : '.support-mine, .support-ask .primary, .support-ask > .text-button',
    )
    if (target) keepInView(target, 'nearest')
  }, [support, unchecked])
  return (
    <section className="private-support" aria-label="Поддержка друзей" ref={section}>
      {requests.map(({ id, sent, peer, reply }) => {
        const person = people.find((p) => p.id === peer && p.following && p.followsYou)
        if (!person) return null
        return (
          <article
            className={sent ? 'support-message support-mine' : 'support-message'}
            id={'support-' + id}
            key={id}
            aria-label={sent ? 'Моя просьба' : 'Просьба друга'}
          >
            <div className="post-author">
              <Avatar name={person.name} avatar={person.avatar} />
              <div className="grow">
                <small>
                  {sent ? 'Ваша просьба' : 'Просьба друга'} · {label(person)}
                </small>
                <strong>{person.name}</strong>
              </div>
              <LockKeyhole aria-label="Личное" size={17} />
            </div>
            <p>«{requestText}»</p>
            {unchecked && 'id' in unchecked.action && unchecked.action.id === id ? (
              <Verify message={unchecked.message} refresh={refresh} />
            ) : sent ? (
              <>
                {reply && (
                  <strong className="support-response" role="status">
                    Ответ друга · {encouragement[reply]}
                  </strong>
                )}
                <div className="split">
                  <small>До полуночи по Стамбулу</small>
                  <button
                    disabled={busy}
                    className="text-button muted"
                    onClick={() => change({ type: 'closeSupport', id, day })}
                  >
                    Убрать просьбу
                  </button>
                </div>
              </>
            ) : (
              <>
                <small>
                  {reply
                    ? 'Ответ отправлен. Повторное нажатие уберёт его.'
                    : 'Выберите ответ. Его увидит только этот друг до полуночи по Стамбулу.'}
                </small>
                <div role="group" aria-label="Поддержать друга" className="support-choices">
                  {choices.map((value) => (
                    <button
                      key={value}
                      disabled={busy}
                      aria-pressed={reply === value}
                      onClick={() =>
                        change({ type: 'replySupport', id, day, reply: reply === value ? null : value })
                      }
                    >
                      {encouragement[value]}
                    </button>
                  ))}
                </div>
              </>
            )}
          </article>
        )
      })}
      {!sent && <Ask {...options} change={change} refresh={refresh} />}
    </section>
  )
}
