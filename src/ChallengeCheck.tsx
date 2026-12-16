import { useLayoutEffect, useRef, useState } from 'react'
import { CheckCircle2, RefreshCw, WifiOff } from 'lucide-react'
import { canStart, type Action, type Item, type LocalChallenge, type State } from '../shared/model.js'
import { revealField } from './ui.js'

// Keep the identity of the affected challenge, never the write to replay.
export type ChallengeCheck = {
  space: State['space']
  challenge: string
  title: string
  intent: 'join' | 'leave' | 'return' | 'publishPublic' | 'withdrawPublic'
  version?: number
  disconnected: boolean
}

export function isPublication(check: ChallengeCheck) {
  return check.intent === 'publishPublic' || check.intent === 'withdrawPublic'
}

export function checkLabel(check: ChallengeCheck) {
  return isPublication(check) ? 'Проверить публикацию' : 'Проверить участие'
}

export function challengeCheck(
  state: State | undefined,
  action: Action | undefined,
  disconnected: boolean,
): ChallengeCheck | undefined {
  if (!state || !action) return
  const space = state.space
  if (action.type === 'publishPublic' || action.type === 'withdrawPublic') {
    const draft = state.challenges.find((c) => c.id === action.id)
    if (draft)
      return {
        space,
        challenge: draft.id,
        title: draft.plan.title,
        version: draft.version,
        intent: action.type,
        disconnected,
      }
  }
  if (action.type === 'joinPublic') {
    const entry = state.publicChallenges.find((c) => c.id === action.challenge)
    if (entry)
      return { space, challenge: entry.id, title: entry.plan.title, intent: 'join', disconnected }
  }
  if (action.type === 'setParticipation') {
    const item = state.items.find((i) => i.id === action.id)
    if (item?.challenge && item.sharedChallenge)
      return {
        space,
        challenge: item.challenge,
        title: item.title,
        intent: action.active ? 'return' : 'leave',
        disconnected,
      }
  }
}

// A second phone can change the draft while its preview is still open.
export function outdatedPreview(state: State, draft: LocalChallenge): ChallengeCheck | undefined {
  const latest = state.challenges.find((c) => c.id === draft.id)
  if (latest?.published || latest?.version !== draft.version)
    return {
      space: state.space,
      challenge: draft.id,
      title: draft.plan.title,
      intent: 'publishPublic',
      version: draft.version,
      disconnected: false,
    }
}

const attempts = {
  publishPublic: 'Публикация не подтверждена.',
  withdrawPublic: 'Снятие не подтверждено.',
  join: 'Вступление пока не подтверждено.',
  leave: 'Выход пока не подтверждён.',
  return: 'Возвращение пока не подтверждено.',
}

type Options = {
  check: ChallengeCheck
  state: State
  open: (item: Item) => void
  conditions: () => void
  preview: (draft: LocalChallenge) => void
  edit: (draft: LocalChallenge) => void
  close: () => void
}

type Result = {
  status: string
  visibility: string
  note?: string
  label: string
  action: () => void
}

function publicationResult({ state, check, close, conditions, preview, edit }: Options): Result {
  const own = state.challenges.find((c) => c.id === check.challenge)
  const done = { label: 'Понятно', action: close }
  if (!own)
    return {
      ...done,
      status: 'Челлендж недоступен',
      visibility: 'Не удалось найти его в вашем профиле.',
    }
  if (!own.published) {
    const available = canStart(own, state.today)
    return {
      status: own.version === check.version ? 'Челлендж в черновиках' : 'Черновик изменился',
      visibility: 'В сообществе его нет. Черновик видите только вы.',
      note: available
        ? 'Перед публикацией ещё раз проверьте условия.'
        : 'Для старта нужно изменить расписание или цель.',
      label: available ? 'К предпросмотру' : 'Изменить черновик',
      action: () => (available ? preview(own) : edit(own)),
    }
  }
  if (own.audience === 'public')
    return {
      status: 'Опубликован для всех',
      visibility: 'Участники сообщества видят ваше имя и условия.',
      note: 'Чтобы снять публикацию, откройте «Условия и участники».',
      label: 'Условия и участники',
      action: conditions,
    }
  if (own.audience === 'private')
    return {
      ...done,
      status: 'Только для вас',
      visibility: 'Условия закреплены в вашем профиле. В сообществе этого челленджа нет.',
    }
  return {
    ...done,
    status: 'Челлендж снят с публикации',
    visibility: 'В ленте, поиске и профилях его больше нет. Вступить нельзя.',
    note: 'У тех, кто уже начал, сохранились планы и отметки.',
  }
}

function participationResult({ state, check, conditions, close, open }: Options): Result {
  const entry = state.publicChallenges.find((c) => c.id === check.challenge)
  const item = state.items.find((i) => i.challenge === check.challenge)
  const listed = entry?.participants.some((p) => p.id === state.space)
  const status = !entry ? 'Челлендж снят с публикации' : listed ? 'Вы участвуете' : 'Вы не участвуете'
  const visibility = !entry
    ? 'Общего списка участников больше нет.'
    : listed
      ? 'Ваше имя и номер профиля видны в списке участников. Отметки видите только вы.'
      : entry.author.id === state.space
        ? 'В списке участников вас нет. Ваше имя видно как имя автора.'
        : 'Вашего имени нет в списке участников.'

  return {
    status,
    visibility,
    note: item
      ? item.archived
        ? 'Челлендж в архиве. Отметки и очки сохранены.'
        : 'Челлендж в вашем личном плане.'
      : undefined,
    label: item
      ? item.archived
        ? 'Открыть в архиве'
        : 'Мой результат'
      : entry
        ? 'К условиям'
        : 'Понятно',
    action: item ? () => open(item) : entry ? conditions : close,
  }
}

function pendingVisibility({ check, state }: Options) {
  if (isPublication(check))
    return check.intent === 'withdrawPublic'
      ? 'Другие всё ещё могут видеть челлендж.'
      : 'Другие уже могут видеть челлендж.'
  const item = state.items.find((i) => i.challenge === check.challenge)
  return item?.sharedChallenge?.closed
    ? 'Челлендж снят с публикации. Общего списка участников больше нет.'
    : 'Ваше имя может быть видно в списке участников.'
}

export function VerifyChallenge(
  props: Options & {
    pending: boolean
    failed: boolean
    refresh: () => Promise<void>
  },
) {
  const { check, pending, failed, refresh, state } = props
  const [reading, setReading] = useState(false)
  const action = useRef<HTMLButtonElement>(null)
  const publication = isPublication(check)
  const result = pending
    ? undefined
    : publication
      ? publicationResult(props)
      : participationResult(props)
  const title =
    publication && !pending
      ? state.challenges.find((c) => c.id === check.challenge)?.plan.title
      : undefined

  useLayoutEffect(() => {
    if (reading) return
    const frame = requestAnimationFrame(() => {
      const button = action.current
      const dialog = button?.closest('dialog')
      if (!button || !dialog?.open) return
      button.focus({ preventScroll: true })
      revealField(dialog, button)
    })
    return () => cancelAnimationFrame(frame)
  }, [pending, reading])

  return (
    <div className="stack challenge-check">
      <h3>{title ?? check.title}</h3>
      {!result ? (
        <>
          <div className="check-result pending" role="alert">
            <strong>
              {check.disconnected && <WifiOff size={18} />}
              {attempts[check.intent]}
            </strong>
            <p>
              {failed
                ? 'Проверить пока не удалось. Проверьте Wi-Fi.'
                : check.disconnected
                  ? 'Нет ответа от Mac.'
                  : 'Условия или участие могли измениться.'}{' '}
              {pendingVisibility(props)}
            </p>
          </div>
          <div className="save-action">
            <small>
              {publication
                ? 'Проверка ничего не меняет.'
                : 'Проверка ничего не изменит в плане и списке участников.'}
            </small>
            <button
              type="button"
              className="primary"
              ref={action}
              disabled={reading}
              onClick={async () => {
                setReading(true)
                try {
                  await refresh()
                } finally {
                  setReading(false)
                }
              }}
            >
              <RefreshCw size={18} /> {reading ? 'Проверяем…' : checkLabel(check)}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="check-result" role="status">
            <strong>
              <CheckCircle2 size={18} />
              {result.status}
            </strong>
            <p>{result.visibility}</p>
            {result.note && <p>{result.note}</p>}
          </div>
          <button type="button" className="primary" ref={action} onClick={result.action}>
            {result.label}
          </button>
        </>
      )}
    </div>
  )
}
