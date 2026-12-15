import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, Eye, RefreshCw, Search, Send, UsersRound } from 'lucide-react'
import { msToMidnight, type Account, type AvatarName, type PublicChallenge } from '../shared/model.js'
import {
  reactions,
  type CommunityAction,
  type CommunityState,
  type Member,
  type PublicProfile,
} from '../shared/community.js'
import { call, OfflineError, PhoneAccessError } from './api.js'
import { shortId, watchForeground } from './session.js'
import { Avatar, Tabs, keepInView, rememberPlace, restorePlace, type BrowsePlace } from './ui.js'
import { Feed, type Ideas, type PostFailure, type PostInteraction } from './Feed.js'
import { ChallengeAnnouncements } from './PublicChallenges.js'
import { Support, supportError, type SupportFailure } from './Support.js'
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

type Changes = { busy: boolean; change: (action: CommunityAction) => void }

const identity = (id: Account) => (id === 'personal' ? 'Владелец Mac' : shortId(id))

function Follow({ person, busy, change }: Changes & { person: Member }) {
  return (
    <button
      className={person.following ? 'secondary' : 'primary'}
      aria-description={person.name + ' · ' + identity(person.id)}
      disabled={busy}
      onClick={() => change({ type: 'follow', target: person.id, following: !person.following })}
    >
      {person.following ? 'Отписаться' : 'Подписаться'}
    </button>
  )
}

function MemberCard({ info, person, busy, change }: Changes & { info: PublicProfile; person?: Member }) {
  return (
    <section className="card member-card" aria-label="Публичный профиль">
      <div className="post-author">
        <Avatar name={info.name} avatar={info.avatar} />
        <div className="grow">
          <h2>{info.name}</h2>
          <small>{identity(info.id)}</small>
          {person && relationship(person) && (
            <small className="community-status">{relationship(person)}</small>
          )}
        </div>
      </div>
      <dl className="member-counts">
        <div>
          <dt>Друзья</dt>
          <dd>{info.friends}</dd>
        </div>
        <div>
          <dt>Подписки</dt>
          <dd>{info.following}</dd>
        </div>
        <div>
          <dt>Подписчики</dt>
          <dd>{info.followers}</dd>
        </div>
      </dl>
      {person ? (
        <Follow person={person} busy={busy} change={change} />
      ) : (
        <small className="preview-hint">
          <Eye size={18} />
          <span>Публичный вид. Личный план, история и очки видны только вам.</span>
        </small>
      )}
    </section>
  )
}

function Person({
  person,
  open,
  busy,
  change,
}: Changes & { person: Member; open: (id: Account, source: HTMLButtonElement) => void }) {
  return (
    <article aria-label={person.name}>
      <button
        className="post-author grow left"
        aria-label={'Профиль · ' + person.name}
        aria-description={identity(person.id)}
        id={'person-' + person.id}
        onClick={(event) => open(person.id, event.currentTarget)}
      >
        <Avatar name={person.name} avatar={person.avatar} />
        <span className="grow">
          <strong>{person.name}</strong>
          <small>{identity(person.id)}</small>
          {relationship(person) && <small className="community-status">{relationship(person)}</small>}
        </span>
      </button>
      <Follow person={person} busy={busy} change={change} />
    </article>
  )
}

function MyNumber({ number }: { number: string }) {
  const code = useRef<HTMLElement>(null)
  const [message, setMessage] = useState('')
  const canCopy = window.isSecureContext && 'clipboard' in navigator
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 4500)
    return () => clearTimeout(timer)
  }, [message])
  async function copy() {
    // On the Mac's HTTP network a phone may only support manual selection.
    if (canCopy) {
      try {
        await navigator.clipboard.writeText(number)
        setMessage('Номер скопирован')
        return
      } catch {
        // The page can also be denied clipboard access in a secure context.
      }
    }
    const selection = window.getSelection()
    if (selection && code.current) {
      const range = document.createRange()
      range.selectNodeContents(code.current)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    setMessage('Удерживайте номер, чтобы скопировать его вручную.')
  }
  const action = canCopy ? 'Скопировать' : 'Выделить'
  return (
    <div className="my-number">
      <div className="split">
        <span>
          Мой номер · <code ref={code}>{number}</code>
        </span>
        <button className="text-button" aria-label={action + ' номер профиля'} onClick={copy}>
          <Copy size={16} aria-hidden="true" />
          <span>{action}</span>
        </button>
      </div>
      {message && <small role="status">{message}</small>}
    </div>
  )
}

function People({
  space,
  people,
  busy,
  change,
  open,
}: Changes & {
  space: Account
  people: Member[]
  open: (id: Account, source: HTMLButtonElement) => void
}) {
  const [group, setGroup] = useState<keyof typeof groups>('Все')
  const [query, setQuery] = useState('')
  const value = query.trim().toLocaleLowerCase('ru')
  const mine = space !== 'personal' ? shortId(space) : undefined
  // Accept the line copied from the account sheet or a number read aloud in two parts.
  const code = value
    .replace(/\s+/g, '')
    .replace(/^(?:профиль|мойномер|номерпрофиля)[·:]?/, '')
    .replace(/^[№#]/, '')
  const number = /^[a-f0-9]{4}-?[a-f0-9]{4}$/.test(code) ? code.replace('-', '') : undefined
  const found = people.filter((p) =>
    number
      ? p.id !== 'personal' && shortId(p.id) === number
      : p.name.toLocaleLowerCase('ru').includes(value) ||
        identity(p.id).toLocaleLowerCase('ru').includes(value),
  )
  const matches = found.filter(groups[group])
  const outside = value && found.length > 0 && !matches.length
  const one = value && matches.length === 1 ? matches[0] : undefined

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
      <div>
        <label className="community-search">
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            aria-label="Найти человека"
            placeholder="Имя или номер профиля"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              const first = e.currentTarget
                .closest('.community-people')
                ?.querySelector<HTMLElement>('.community-list article, .empty')
              e.currentTarget.blur()
              if (first) keepInView(first, 'nearest')
            }}
          />
        </label>
        {mine && <MyNumber number={mine} />}
      </div>
      {matches.length ? (
        <div className="community-list">
          {matches.map((person) => (
            <Person key={person.id} person={person} busy={busy} change={change} open={open} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <h3>
            {outside
              ? 'В разделе «' + group + '» совпадений нет'
              : number && number === mine
                ? 'Это ваш номер'
                : value
                  ? 'Никого не нашли'
                  : 'Здесь пока пусто'}
          </h3>
          <button
            className="text-button"
            onClick={() => {
              setGroup('Все')
              if (!outside) setQuery('')
            }}
          >
            {outside ? 'Искать среди всех' : 'Показать всех'}
          </button>
        </div>
      )}
      <p>
        {one?.followsYou && !one.following
          ? 'Подпишитесь в ответ, и вы станете друзьями.'
          : one?.following && !one.followsYou
            ? 'Публикации этого человека появятся в вашей ленте. Взаимная подписка делает вас друзьями.'
            : 'Взаимная подписка делает вас друзьями.'}{' '}
        Личные дела и история отметок видны только вам.
      </p>
    </section>
  )
}

const sections = { feed: 'Лента', people: 'Люди', mine: 'Мои записи' }
type Snapshot = CommunityState & { supportUntil: number }
export function Community({
  ready,
  returningTo,
  space,
  profile,
  visit,
  ranking,
  challenges,
  invitations,
  browseInvitations,
  showChallenge,
  refreshPlan,
  notify,
  share,
  ideas,
  name,
  avatar,
  today,
  habits,
  token,
  expired,
}: {
  space: Account
  profile?: Account
  ready?: () => void
  returningTo?: string
  visit: (id?: Account, source?: HTMLButtonElement) => void
  ranking: () => void
  challenges: PublicChallenge[]
  invitations: PublicChallenge[]
  browseInvitations: () => void
  showChallenge: (id: string, source: HTMLButtonElement) => void
  refreshPlan: () => void
  notify: (message: string) => void
  share?: () => void
  ideas: Ideas
  name: string
  avatar?: AvatarName
  today: string
  habits: () => void
  token?: string
  expired?: () => void
}) {
  const [section, select] = useState<keyof typeof sections>('feed')
  const author = profile ?? (section === 'mine' ? space : undefined)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const current = snapshot?.profile?.id === profile ? snapshot : undefined
  const data =
    current && !profile && section === 'mine'
      ? { ...current, posts: current.posts.filter((post) => post.author === space) }
      : current
  const info = data?.profile
  const person = data?.people.find((p) => p.id === profile)
  const announcements =
    info?.created ?? (author ? challenges.filter((c) => c.author.id === author) : invitations)
  const support =
    !profile && section === 'feed' && data?.support?.day === today && data.supportUntil > Date.now()
      ? data.support
      : undefined
  const [error, setError] = useState<{ message: string; refresh: boolean }>()
  const [unchecked, setUnchecked] = useState<SupportFailure>()
  const [unverified, setUnverified] = useState<Record<string, PostFailure>>({})
  const postPlace = useRef<BrowsePlace>(undefined)
  const checkPublications = useRef(false)
  const inlineCheck =
    (unchecked && support) ||
    ((profile || section !== 'people') && data?.posts.some((post) => unverified[post.id]))
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)
  const writing = useRef(false)

  useLayoutEffect(() => {
    if (data) ready?.()
  }, [data, ready])

  useLayoutEffect(() => {
    restorePlace(postPlace.current)
    postPlace.current = undefined
  }, [snapshot])

  const changePost: PostInteraction = async (post, button, action) => {
    const own = post.author === space
    // On removal focus the neighbouring article, never its delete button.
    const place = rememberPlace(own ? button.closest('article') : action ? undefined : button)
    postPlace.current = place
    const state = await update(action)
    if (!state && postPlace.current === place) postPlace.current = undefined
    if (state && own)
      notify(
        state.posts.some((p) => p.id === post.id)
          ? 'Запись по-прежнему видна'
          : 'Запись убрана. Привычки сохранены',
      )
    return !!state
  }

  // The phone may be offline or asleep when the server day changes. Drop the
  // private part of this snapshot even if neither refresh can reach the Mac.
  useEffect(() => {
    if (!snapshot?.support) return
    const clear = () => {
      setSnapshot((s) => (s === snapshot ? { ...s, support: undefined } : s))
    }
    const wake = () => {
      if (Date.now() >= snapshot.supportUntil) clear()
    }
    const timer = window.setTimeout(clear, Math.max(0, snapshot.supportUntil - Date.now()))
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('pageshow', wake)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('pageshow', wake)
    }
  }, [snapshot])

  function open(id?: Account, source?: HTMLButtonElement) {
    if (busy) return
    visit(id, source)
  }

  async function update(action?: CommunityAction) {
    if (writing.current) return
    const id = ++sequence.current
    if (action) {
      writing.current = true
      setBusy(true)
    }
    try {
      const path = 'community?space=' + space + (profile ? '&author=' + encodeURIComponent(profile) : '')
      const start = new Date()
      const supportUntil = start.getTime() + msToMidnight(start)
      const state = await call<CommunityState>(path, action, token)
      const changedPlan = action?.type === 'withdraw' || action?.type === 'follow'
      if (changedPlan) refreshPlan()
      if (sequence.current !== id) return
      if (!changedPlan && (checkPublications.current || (state.support && state.support.day !== today)))
        refreshPlan()
      checkPublications.current = false
      setSnapshot({ ...state, supportUntil })
      setUnchecked(undefined)
      setUnverified({})
      setError(undefined)
      return state
    } catch (e) {
      if (sequence.current !== id) return
      if (e instanceof PhoneAccessError && expired) return expired()
      if (action?.type === 'withdraw') {
        // A lost response can leave the plan's publishedResult flag stale.
        // The next successful read also refreshes eligibility to share.
        checkPublications.current = true
        const message =
          e instanceof OfflineError
            ? 'Нет связи с Mac. Запись может быть видна другим. Обновите ленту для проверки.'
            : (e as Error).message
        setUnverified((prev) => ({ ...prev, [action.post]: { type: 'withdraw', message } }))
        setError(undefined)
        return
      }
      if (action?.type === 'react') {
        const key = action.reaction ?? data?.posts.find((p) => p.id === action.post)?.mine
        if (key) {
          const check = action.reaction ? 'сохранилась ли' : 'снята ли'
          const message =
            e instanceof OfflineError
              ? 'Нет связи с Mac. Проверьте, ' + check + ' реакция «' + reactions[key][1] + '».'
              : (e as Error).message
          setUnverified((prev) => ({ ...prev, [action.post]: { type: 'react', key, message } }))
          setError(undefined)
          return
        }
      }
      if (action && 'day' in action) {
        setUnchecked({
          action,
          message: e instanceof OfflineError ? supportError(action) : (e as Error).message,
        })
        setError(undefined)
        return
      }
      setError({ message: (e as Error).message, refresh: !action })
    } finally {
      if (sequence.current === id && action) {
        writing.current = false
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    setBusy(false)
    setError(undefined)
    setUnchecked(undefined)
    update()
    const watcher = watchForeground(() => update())
    return () => {
      sequence.current++
      writing.current = false
      watcher.stop()
    }
  }, [space, token, profile, today])
  // A local edit (e.g. withdrawing a challenge from a participant's page)
  // updates the plan immediately. Re-read the public projection as well.
  useEffect(() => {
    if (profile && info) update()
  }, [challenges])

  return (
    <div className="stack">
      <div className="split community-nav">
        {profile ? (
          <button className="text-button" disabled={busy} onClick={() => open()}>
            <ArrowLeft size={17} />
            Назад
          </button>
        ) : (
          <Tabs
            labels={sections}
            value={section}
            select={(next) => {
              if (!busy) select(next)
            }}
          />
        )}
        <button
          className="round"
          disabled={busy}
          aria-label="Обновить сообщество"
          onClick={() => {
            update()
            refreshPlan()
          }}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      {error && !(error.refresh && inlineCheck) && (
        <div role="alert" className="alert">
          <span>{error.message}</span>
          <button className="retry" disabled={busy} onClick={() => update()}>
            Обновить
          </button>
        </div>
      )}
      {!profile && section === 'mine' && (
        <button className="secondary" disabled={busy} onClick={() => open(space)}>
          <Eye size={18} />
          Как меня видят
        </button>
      )}
      {!profile &&
        section === 'mine' &&
        data &&
        (data.posts.length > 0 || announcements.length > 0) &&
        share && (
          <button className="text-button" disabled={busy} onClick={share}>
            <Send size={17} /> Поделиться достижением
          </button>
        )}
      {info && <MemberCard info={info} person={person} busy={busy} change={update} />}
      {data && support && (
        <Support
          key={today}
          people={data.people}
          support={support}
          busy={busy || !!unchecked}
          unchecked={unchecked}
          refresh={async () => !!(await update())}
          change={update}
          findFriends={() => select('people')}
        />
      )}
      {snapshot && section === 'people' && (
        <div hidden={!!profile || !data}>
          <People space={space} people={snapshot.people} busy={busy} change={update} open={open} />
          <button className="secondary rank-link" onClick={ranking}>
            Рейтинг дисциплины
          </button>
        </div>
      )}
      {data && (section !== 'people' || profile) && (
        <>
          {announcements.length > 0 && (
            <ChallengeAnnouncements
              key={'created-' + (profile ?? section)}
              returningTo={returningTo}
              entries={announcements}
              title={info ? 'Созданные челленджи' : section === 'mine' ? 'Мои челленджи' : undefined}
              browse={!info && section === 'feed' ? browseInvitations : undefined}
              show={profile === space ? undefined : showChallenge}
            />
          )}
          {info && info.participating.length > 0 && (
            <ChallengeAnnouncements
              key={'joined-' + profile}
              group="joined"
              returningTo={returningTo}
              title="Участие в челленджах"
              entries={info.participating}
              show={profile === space ? undefined : showChallenge}
            />
          )}
          {info && !data.posts.length && !announcements.length && !info.participating.length && (
            <p className="card">Пока нет открытых публикаций или общих челленджей.</p>
          )}
          {info && data.posts.length > 0 && <h3>Достижения · {data.posts.length}</h3>}
          {(data.posts.length > 0 || (!info && !announcements.length)) && (
            <Feed
              key={profile ?? section}
              data={data}
              unverified={unverified}
              ideas={ideas}
              busy={busy}
              change={changePost}
              open={open}
              space={space}
              author={author}
              name={name}
              avatar={avatar}
              today={today}
              habits={habits}
              share={profile ? undefined : share}
              people={() => select('people')}
            />
          )}
        </>
      )}
      {!data && !error && <p role="status">Загружаем сообщество…</p>}
    </div>
  )
}
