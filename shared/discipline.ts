import type { AvatarName, Profile } from './model.js'

export const rankingWindow = 28
export type Scope = 'friends' | 'everyone'
export type Score = Profile & { avatar?: AvatarName; days: number }
export type Visibility = { visible: boolean; version: number }
export interface Discipline {
  from: string
  today: string
  me: Score & Visibility
  people: (Score & { friend: boolean })[]
  impact: { starts: number; thanks: number; participants: number; reactions: number }
}

// Filter before assigning positions. Equal scores share a place, so e.g.
// two people in first place are followed by third place in either scope.
export function standings(data: Discipline, scope: Scope) {
  const rows: Score[] = data.people.filter((p) => scope === 'everyone' || p.friend)
  if (data.me.visible && data.me.days > 0) rows.push(data.me)
  rows.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id))
  let place = 0
  return rows.map((row, index) => {
    if (row.days !== rows[index - 1]?.days) place = index + 1
    return { ...row, place }
  })
}
