import { useLayoutEffect, useRef, useState } from 'react'
import { CheckCircle2, RefreshCw, WifiOff } from 'lucide-react'
import type { Action, Item, State } from '../shared/model.js'
import { revealField } from './ui.js'

// Keep the identity of the affected challenge, never the write to replay.
export type ParticipationCheck = {
  space: State['space']
  challenge: string
  title: string
  intent: 'join' | 'leave' | 'return'
  disconnected: boolean
}

export function participationCheck(
  state: State | undefined,
  action: Action | undefined,
  disconnected: boolean,
): ParticipationCheck | undefined {
  if (!state || !action) return
  const space = state.space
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

const attempts = {
  join: 'Вступление пока не подтверждено.',
  leave: 'Выход пока не подтверждён.',
  return: 'Возвращение пока не подтверждено.',
}

export function Participation({
  check,
  state,
  pending,
  failed,
  refresh,
  open,
  conditions,
  close,
}: {
  check: ParticipationCheck
  state: State
  pending: boolean
  failed: boolean
  refresh: () => Promise<void>
  open: (item: Item) => void
  conditions: () => void
  close: () => void
}) {
  const [reading, setReading] = useState(false)
  const action = useRef<HTMLButtonElement>(null)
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
    <div className="stack participation-check">
      <h3>{check.title}</h3>
      {pending ? (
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
              {item?.sharedChallenge?.closed
                ? 'Челлендж снят с публикации. Общего списка участников больше нет.'
                : 'Ваше имя может быть видно в списке участников.'}
            </p>
          </div>
          <div className="save-action">
            <small>Проверка ничего не изменит в плане и списке участников.</small>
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
              <RefreshCw size={18} /> {reading ? 'Проверяем…' : 'Проверить участие'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="check-result" role="status">
            <strong>
              <CheckCircle2 size={18} />
              {status}
            </strong>
            <p>{visibility}</p>
            {item && (
              <p>
                {item.archived
                  ? 'Челлендж в архиве. Отметки и очки сохранены.'
                  : 'Челлендж в вашем личном плане.'}
              </p>
            )}
          </div>
          <button
            type="button"
            className="primary"
            ref={action}
            onClick={item ? () => open(item) : entry ? conditions : close}
          >
            {item
              ? item.archived
                ? 'Открыть в архиве'
                : 'Мой результат'
              : entry
                ? 'К условиям'
                : 'Понятно'}
          </button>
        </>
      )}
    </div>
  )
}
