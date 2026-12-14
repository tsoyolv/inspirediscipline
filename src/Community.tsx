import { useEffect, useRef, useState } from 'react'
import { Search, UsersRound } from 'lucide-react'
import type { Account } from '../shared/model.js'
import type { CommunityAction, CommunityState, Member } from '../shared/community.js'
import { call, PhoneAccessError } from './api.js'
import { shortId, watchForeground } from './session.js'
import './community.css'

const groups = {
  Все: () => true,
  Друзья: (p: Member) => p.following && p.followsYou,
  Подписки: (p: Member) => p.following,
  Подписчики: (p: Member) => p.followsYou,
}

function relationship(person: Member) {
  if (groups.Друзья(person)) return 'Вы друзья'
  if (person.following) return 'Вы подписаны'
  if (person.followsYou) return 'Подписан на вас'
}

function People({
  people,
  busy,
  change,
}: {
  people: Member[]
  busy: boolean
  change: (action: CommunityAction) => void
}) {
  const [group, setGroup] = useState<keyof typeof groups>('Все')
  const [query, setQuery] = useState('')
  const value = query.trim().toLocaleLowerCase('ru')
  const matches = people
    .filter(groups[group])
    .filter(
      (person) =>
        person.name.toLocaleLowerCase('ru').includes(value) ||
        (person.id !== 'personal' && shortId(person.id).includes(value)),
    )

  if (!people.length)
    return (
      <div className="empty">
        <UsersRound size={32} />
        <h2>Пригласите первого друга</h2>
        <p>
          На Mac нажмите «Открыть на телефоне» и выберите «Новый пользователь». Когда друг войдёт по
          QR-коду, вы увидите его здесь.
        </p>
      </div>
    )
  return (
    <section className="community-people stack" aria-label="Люди">
      <div className="community-filters" role="group" aria-label="Показать людей">
        {(Object.keys(groups) as (keyof typeof groups)[]).map((label) => (
          <button key={label} aria-pressed={group === label} onClick={() => setGroup(label)}>
            <b>{people.filter(groups[label]).length}</b>
            {label}
          </button>
        ))}
      </div>
      <label className="community-search">
        <Search size={19} aria-hidden="true" />
        <input
          type="search"
          aria-label="Найти человека"
          placeholder="Имя или номер профиля"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {matches.length ? (
        <div className="community-list">
          {matches.map((person) => (
            <article key={person.id} aria-label={person.name}>
              <span aria-hidden="true" className="initial">
                {Array.from(person.name)[0]}
              </span>
              <div className="grow">
                <strong>{person.name}</strong>
                <small>{person.id === 'personal' ? 'Владелец Mac' : shortId(person.id)}</small>
                {relationship(person) && (
                  <small className="community-status">{relationship(person)}</small>
                )}
              </div>
              <button
                className={person.following ? 'secondary' : 'primary'}
                disabled={busy}
                onClick={() =>
                  change({ type: 'follow', target: person.id, following: !person.following })
                }
              >
                {person.following ? 'Отписаться' : 'Подписаться'}
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty">
          <h3>{value ? 'Никого не нашли' : 'Здесь пока пусто'}</h3>
          <button
            className="text-button"
            onClick={() => {
              setGroup('Все')
              setQuery('')
            }}
          >
            Показать всех
          </button>
        </div>
      )}
      <p>Взаимная подписка делает вас друзьями. Личные дела и история отметок видны только вам.</p>
    </section>
  )
}

export function Community({
  space,
  token,
  expired,
}: {
  space: Account
  token?: string
  expired?: () => void
}) {
  const [data, setData] = useState<CommunityState>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)
  const writing = useRef(false)

  async function update(action?: CommunityAction) {
    if (writing.current) return
    const id = ++sequence.current
    if (action) {
      writing.current = true
      setBusy(true)
    }
    try {
      const state = await call<CommunityState>('community?space=' + space, action, token)
      if (sequence.current !== id) return
      setData(state)
      setError('')
    } catch (e) {
      if (sequence.current !== id) return
      if (e instanceof PhoneAccessError && expired) return expired()
      setError((e as Error).message)
    } finally {
      if (sequence.current === id && action) {
        writing.current = false
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    setBusy(false)
    update()
    const watcher = watchForeground(() => update())
    return () => {
      sequence.current++
      writing.current = false
      watcher.stop()
    }
  }, [space, token])

  return (
    <div className="stack">
      {error && (
        <div role="alert" className="alert">
          <span>{error}</span>
          <button className="retry" disabled={busy} onClick={() => update()}>
            Обновить
          </button>
        </div>
      )}
      {data && <People people={data.people} busy={busy} change={update} />}
      {!data && !error && <p role="status">Загружаем участников…</p>}
    </div>
  )
}
