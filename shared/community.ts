import type { Account, Profile } from './model.js'

export type Member = Profile & { following: boolean; followsYou: boolean }
export type CommunityState = { people: Member[] }
export type CommunityAction = { type: 'follow'; target: Account; following: boolean }
