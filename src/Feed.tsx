import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, Heart, Send, Sprout, Trash2 } from 'lucide-react'
import { canShareResult, type Account, type AvatarName, type Item } from '../shared/model.js'
import {
  publicName,
  reactionKeys,
  reactions,
  type Achievement,
  type CommunityAction,
  type CommunityState,
  type Idea,
  type Post,
  type Reaction,
} from '../shared/community.js'
import { Avatar, completionText, formatPlanDate, Icon, keepInView, VerifyChange } from './ui.js'
import { ReceivedThanks } from './Gratitude.js'
import { FeedList, type FeedEntry } from './FeedList.js'

export interface Ideas {
  has: (post: string) => boolean
  open: (idea: Idea) => void
}

export function StartSharing({
  shared,
  started = false,
  busy,
  change,
}: {
  shared: boolean
  started?: boolean
  busy: boolean
  change: (next: boolean) => void
}) {
  return (
    <label className="start-sharing">
      <input
        type="checkbox"
        checked={shared}
        disabled={busy}
        onChange={(e) => change(e.target.checked)}
        aria-label="Учесть мой старт у автора"
        aria-describedby="start-sharing-hint"
      />
      <span>
        Учесть мой старт у автора
        <small id="start-sharing-hint">
          {shared
            ? started
              ? 'Старт учтён. Автор видит только общее число начавших.'
              : 'После первой отметки автор увидит только общее число начавших.'
            : started
              ? 'Старт не учтён. Если включить, автор увидит только число начавших.'
              : 'Если включить, ваш старт войдёт в общий счётчик без имени.'}{' '}
          В небольшом кругу можно догадаться, кто начал.
        </small>
      </span>
    </label>
  )
}

function Starts({ count }: { count: number }) {
  const form = new Intl.PluralRules('ru').select(count)
  return (
    <div className="post-starts">
      <Sprout size={19} />
      <span>
        По вашему примеру {form === 'one' ? 'начал' : 'начали'} {count}{' '}
        {form === 'few' ? 'человека' : 'человек'}
      </span>
    </div>
  )
}

function Result({ value }: { value: Achievement }) {
  return (
    <div className="achievement">
      <Icon name={value.icon} />
      <div className="grow">
        <h3>{value.title}</h3>
        <b>{completionText(value.count)}</b>
      </div>
    </div>
  )
}

export function ChooseResult({ items, choose }: { items: Item[]; choose: (item: Item) => void }) {
  return (
    <div className="stack">
      {!items.length ? (
        <p role="status">Список изменился. Новых результатов для публикации пока нет.</p>
      ) : (
        <>
          <p>Список видите только вы. Выберите одну привычку для предпросмотра записи.</p>
          {items.map((item) => (
            <button key={item.id} className="left result-choice" onClick={() => choose(item)}>
              <Icon name={item.icon} />
              <span className="grow">
                <strong>{item.title}</strong>
                <small>{completionText(item.log.length)}</small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </>
      )}
    </div>
  )
}

export function SharePreview({
  space,
  name,
  item,
  current,
  chooseAgain,
  close,
  publish,
}: {
  space: Account
  name: string
  item: Item
  current?: Item
  chooseAgain?: () => void
  close: () => void
  publish: () => void
}) {
  if (
    !current ||
    !canShareResult(current) ||
    current.version !== item.version ||
    current.log.length !== item.log.length
  )
    return (
      <div className="stack">
        <p role="status">
          {current?.publishedResult && current.log.length === item.log.length
            ? 'Этот результат уже опубликован. Проверьте раздел «Мои записи».'
            : 'Привычка изменилась. Откройте её заново и проверьте результат.'}
        </p>
        <button className="secondary" onClick={close}>
          Понятно
        </button>
      </div>
    )
  return (
    <div className="stack">
      <p>Все участники сообщества смогут увидеть эту запись. Подписчики увидят её в ленте.</p>
      <article className="card post">
        <strong className="grow">{publicName(space, name)}</strong>
        <Result value={{ title: item.title, icon: item.icon, count: item.log.length }} />
      </article>
      <p>
        Расписание и история останутся личными. Изменения привычки не обновят эту запись. Убрать её можно
        в разделе «Мои записи».
      </p>
      <button className="primary" onClick={publish}>
        <Send size={18} />
        Опубликовать для всех
      </button>
      <button className="text-button muted" onClick={close}>
        Оставить личным
      </button>
      {chooseAgain && (
        <button className="text-button" onClick={chooseAgain}>
          Выбрать другую привычку
        </button>
      )}
    </div>
  )
}

export type PostFailure =
  { type: 'react'; key: Reaction; message: string } | { type: 'withdraw'; message: string }
export type PostInteraction = (
  post: Post,
  source: HTMLButtonElement,
  action?: Extract<CommunityAction, { post: string }>,
) => Promise<boolean>

function PostActions({
  post,
  own,
  preview,
  busy,
  change,
  failure,
}: {
  post: Post
  own: boolean
  preview: boolean
  busy: boolean
  change: PostInteraction
  failure?: PostFailure
}) {
  const [confirming, confirm] = useState(false)
  const prompt = useRef<HTMLDivElement>(null)
  const remove = useRef<HTMLButtonElement>(null)
  const cancelled = useRef(false)
  useLayoutEffect(() => {
    const target = confirming ? prompt.current : cancelled.current ? remove.current : null
    cancelled.current = false
    if (!target) return
    target.focus({ preventScroll: true })
    keepInView(target, 'nearest')
  }, [confirming])
  const cancel = () => {
    cancelled.current = true
    confirm(false)
  }
  const id = (key: Reaction) => 'reaction-' + post.id + '-' + key
  if (failure && !preview)
    return (
      <VerifyChange
        message={failure.message}
        buttonId={failure.type === 'react' ? id(failure.key) : undefined}
        refresh={(button) => change(post, button)}
        busy={busy}
      />
    )
  if (own) {
    if (confirming)
      return (
        <div
          className="post-confirm"
          ref={prompt}
          tabIndex={-1}
          role="group"
          aria-label={'Убрать запись «' + post.title + '»?'}
          aria-describedby={'removal-' + post.id}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !busy) cancel()
          }}
        >
          <p id={'removal-' + post.id}>
            Убрать запись, реакции, благодарности и число стартов? Личные привычки и отметки сохранятся у
            всех.
          </p>
          <div className="split">
            <button className="text-button muted" disabled={busy} onClick={cancel}>
              Отмена
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={(event) => {
                confirm(false)
                change(post, event.currentTarget, { type: 'withdraw', post: post.id })
              }}
            >
              Убрать запись
            </button>
          </div>
        </div>
      )
    const active = reactionKeys.filter((key) => post.totals[key] > 0)
    return (
      <div className="split post-bottom">
        <div className="reactions" aria-live="polite">
          {active.map((key) => (
            <span key={key} aria-label={reactions[key][1] + ' ' + post.totals[key]}>
              {reactions[key][0]} <b>{post.totals[key]}</b>
            </span>
          ))}
          {!active.length && <small>Запись видят все участники</small>}
        </div>
        {!preview && (
          <button
            className="text-button muted"
            ref={remove}
            disabled={busy}
            onClick={() => confirm(true)}
          >
            <Trash2 size={16} />
            Убрать
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="reactions" role="group" aria-label="Поддержать автора">
      {reactionKeys.map((key) => {
        const [emoji, label] = reactions[key]
        const selected = key === post.mine
        return (
          <button
            key={key}
            id={id(key)}
            disabled={busy}
            aria-label={label}
            aria-description={'Всего таких реакций — ' + post.totals[key]}
            aria-pressed={selected}
            title={label}
            onClick={(event) =>
              change(post, event.currentTarget, {
                type: 'react',
                post: post.id,
                reaction: selected ? null : key,
              })
            }
          >
            {emoji}
            {post.totals[key] > 0 && <b>{post.totals[key]}</b>}
          </button>
        )
      })}
    </div>
  )
}

export function Feed({
  data,
  entries,
  unverified,
  space,
  name,
  avatar,
  today,
  author,
  busy,
  change,
  open,
  habits,
  share,
  people,
  ideas,
}: {
  data: CommunityState
  entries?: FeedEntry[]
  unverified: Record<string, PostFailure>
  space: Account
  name: string
  avatar?: AvatarName
  today: string
  author?: Account
  busy: boolean
  change: PostInteraction
  open: (id: Account, source: HTMLButtonElement) => void
  habits: () => void
  share?: () => void
  people: () => void
  ideas: Ideas
}) {
  if (!data.posts.length) {
    if (author && author !== space) return <p>У участника пока нет публикаций.</p>
    return (
      <div className="card empty">
        {author ? <Sprout size={34} /> : <Heart size={32} />}
        <h2>{author ? 'Поделитесь первым достижением' : 'Здесь будут ваши успехи и успехи друзей'}</h2>
        {share ? (
          <>
            <p>Можно показать один результат. Перед публикацией вы увидите, что узнают другие.</p>
            <button className="secondary" disabled={busy} onClick={share}>
              <Send size={17} /> Поделиться достижением
            </button>
          </>
        ) : (
          <>
            <p>
              Откройте привычку с хотя бы одной отметкой и нажмите «Поделиться достижением». Вы сами
              выбираете, что опубликовать.
            </p>
            <button className="secondary" onClick={habits}>
              Мои привычки
            </button>
          </>
        )}
        {!author && (
          <button className="text-button" onClick={people}>
            Найти людей
          </button>
        )}
      </div>
    )
  }
  const preview = data.profile?.id === space
  const peopleById = new Map(data.people.map((person) => [person.id, person]))
  return (
    <FeedList entries={entries}>
      {data.posts.map((post) => {
        const own = post.author === space
        const person =
          data.profile ?? (own ? { name: publicName(space, name), avatar } : peopleById.get(post.author))
        const authorName = person?.name ?? 'Участник'
        const heading = (
          <>
            <Avatar name={authorName} avatar={person?.avatar} />
            <span className="grow">
              <strong>{authorName}</strong>
              {own && !preview && <small>Вы</small>}
            </span>
          </>
        )
        return (
          <article
            className="card post"
            key={post.id}
            id={'publication-' + post.id}
            tabIndex={-1}
            aria-label={post.title}
          >
            <div className="split">
              {author ? (
                <div className="post-author grow">{heading}</div>
              ) : (
                <button
                  className="post-author grow left"
                  aria-label={'Профиль · ' + authorName}
                  id={'post-' + post.id}
                  onClick={(event) => open(post.author, event.currentTarget)}
                >
                  {heading}
                </button>
              )}
              <small>
                {post.published === today ? 'Сегодня' : formatPlanDate(post.published, today)}
              </small>
            </div>
            <Result value={post} />
            {own && !preview && post.starts !== null && <Starts count={post.starts} />}
            {own && !preview && post.thanks && <ReceivedThanks count={post.thanks} />}
            <PostActions
              post={post}
              own={own}
              preview={preview}
              busy={busy}
              change={change}
              failure={unverified[post.id]}
            />
            {!own && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  ideas.open({ id: post.id, title: post.title, icon: post.icon, authorName })
                }
              >
                <Sprout size={18} />
                {ideas.has(post.id) ? 'Открыть мою привычку' : 'Хочу так же'}
              </button>
            )}
          </article>
        )
      })}
    </FeedList>
  )
}
