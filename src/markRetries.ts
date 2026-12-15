import { entryOn, type Action, type Space, type State } from '../shared/model.js'
import type { Write } from './api.js'

export type Mark = Extract<Action, { type: 'mark' }>
export type FailedMark = { space: Space; write: { action: Mark; id: string }; message: string }

export function confirmed(current: State, mark: Mark) {
  const item = current.items.find((i) => i.id === mark.id)
  if (!item) return false
  const entry = entryOn(item, mark.date)
  return mark.done ? !!entry && entry.stage === mark.stage : !entry
}

export function sameItemDay(a: Mark, b: Mark) {
  return a.id === b.id && a.date === b.date
}

// A tap on the original control can also retry a lost response. Never reuse
// the server receipt for a different assignment, direction or profile.
export function priorRequest(failed: FailedMark[], space: Space, mark: Mark) {
  return failed.find(
    ({ space: owner, write: { action } }) =>
      owner === space &&
      sameItemDay(action, mark) &&
      action.done === mark.done &&
      action.stage === mark.stage,
  )?.write.id
}

export function rememberMarks(failed: FailedMark[], space: Space, writes: Write[], message: string) {
  const next = writes.flatMap(({ id, action }) =>
    action.type === 'mark' ? [{ space, write: { id, action }, message }] : [],
  )
  const others = failed.filter(
    ({ space: owner, write }) =>
      owner !== space || !next.some((n) => sameItemDay(n.write.action, write.action)),
  )
  return [...others, ...next]
}
