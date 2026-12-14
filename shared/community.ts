import type { Account, Profile, SymbolName } from './model.js'

export type Member = Profile & { following: boolean; followsYou: boolean }
export function publicName(id: Account, name: string) {
  return id === 'personal' && name === 'Мой профиль' ? 'Организатор' : name
}

export const reactions = {
  heart: ['❤️', 'Поддерживаю'],
  fire: ['🔥', 'Огонь'],
  clap: ['👏', 'Браво'],
  strong: ['💪', 'Так держать'],
} as const
export type Reaction = keyof typeof reactions
export const reactionKeys = Object.keys(reactions) as [Reaction, ...Reaction[]]

export interface Achievement {
  title: string
  icon: SymbolName
  count: number
}
export interface Post extends Achievement {
  id: string
  author: Account
  published: string
  totals: Record<Reaction, number>
  mine: Reaction | null
}
export type CommunityState = { people: Member[]; posts: Post[] }
export type CommunityAction =
  | { type: 'follow'; target: Account; following: boolean }
  | { type: 'react'; post: string; reaction: Reaction | null }
  | { type: 'withdraw'; post: string }
