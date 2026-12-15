import type { Account, AvatarName, Plan, Profile, SymbolName } from './model.js'

export type Member = Profile & { avatar?: AvatarName; following: boolean; followsYou: boolean }
export type ChallengeLink = { id: string; plan: Pick<Plan, 'title' | 'icon'>; author: Profile }
export type PublicProfile = Profile & {
  avatar?: AvatarName
  friends: number
  following: number
  followers: number
  created: ChallengeLink[]
  participating: ChallengeLink[]
}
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
export const gratitudeText = 'Спасибо за пример! Прошла неделя, а я продолжаю.'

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
  /** Only a post's author can see a positive count of consenting starters. */
  starts: number | null
  /** Private author-only total. The sender does not appear on the post. */
  thanks?: number
}
export type Idea = Pick<Post, 'id' | 'title' | 'icon'> & { authorName: string }
export const encouragement = { here: 'Я рядом', believe: 'Верю в тебя', hug: 'Обнимаю' } as const
export type Encouragement = keyof typeof encouragement
export interface SupportRequest {
  id: string
  peer: Account
  sent: boolean
  reply: Encouragement | null
}
export type PrivateSupport = { day: string; requests: SupportRequest[] }
export type CommunityState = {
  people: Member[]
  posts: Post[]
  profile?: PublicProfile
  support?: PrivateSupport
}
export type CommunityAction =
  | { type: 'askSupport'; target: Account; day: string }
  | { type: 'replySupport'; id: string; day: string; reply: Encouragement | null }
  | { type: 'closeSupport'; id: string; day: string }
  | { type: 'follow'; target: Account; following: boolean }
  | { type: 'react'; post: string; reaction: Reaction | null }
  | { type: 'withdraw'; post: string }
