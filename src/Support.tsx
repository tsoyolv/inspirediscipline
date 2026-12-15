import { useState } from 'react'
import { HeartHandshake, LockKeyhole, Send } from 'lucide-react'
import {
  encouragement,
  type CommunityAction,
  type Encouragement,
  type Member,
  type PrivateSupport,
} from '../shared/community.js'
import { Avatar } from './ui.js'
import { shortId } from './session.js'
import './support.css'

const requestText = 'Мне сегодня пригодится поддержка'
const label = (person: Member) => (person.id === 'personal' ? 'Владелец Mac' : shortId(person.id))
const choices = Object.keys(encouragement) as Encouragement[]
type Options = {
  support: PrivateSupport
  people: Member[]
  busy: boolean
  change: (action: CommunityAction) => void
  findFriends: () => void
}

function Ask({ people, support, busy, change, findFriends }: Options) {
  const [expanded, setExpanded] = useState(false)
  const [target, setTarget] = useState('')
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
          </>
        ))}
    </div>
  )
}

export function Support(options: Options) {
  const {
    people,
    support: { requests, day },
    busy,
    change,
  } = options
  const sent = requests.some((r) => r.sent)
  return (
    <section className="private-support" aria-label="Поддержка друзей">
      {requests.map(({ id, sent, peer, reply }) => {
        const person = people.find((p) => p.id === peer && p.following && p.followsYou)
        if (!person) return null
        return (
          <article
            className="support-message"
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
            {sent ? (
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
      {!sent && <Ask {...options} />}
    </section>
  )
}
