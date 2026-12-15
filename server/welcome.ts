import { publicName } from '../shared/community.js'
import {
  canStart,
  type Account,
  type AvatarName,
  type Profile,
  type PublicChallenge,
  type Welcome,
} from '../shared/model.js'
import type { Query } from './db.js'

// Pick from the same public snapshots as the feed. Never read a friend's
// personal plan, even when their published achievement is still available.
export async function welcome(
  q: Query,
  viewer: Account,
  today: string,
  challenges: PublicChallenge[],
): Promise<Welcome> {
  type Suggestion = Omit<NonNullable<Welcome['example']>, 'author'>
  const friends = await q<Profile & { avatar: AvatarName | null; example: Suggestion | null }>(
    `
    WITH mutual AS (
      SELECT a.followed AS id FROM yd_follows a
      JOIN yd_follows b ON b.follower=a.followed AND b.followed=a.follower
      WHERE a.follower=$1
    ), latest AS (
      SELECT p.id,p.author,p.title,p.icon,p.total FROM yd_posts p
      JOIN mutual m ON m.id=p.author ORDER BY p.seq DESC LIMIT 1
    )
    SELECT f.id,f.name,f.avatar,
      CASE WHEN l.id IS NOT NULL THEN json_build_object(
        'id',l.id,'title',l.title,'icon',l.icon,'count',l.total
      ) END AS example
      FROM mutual m JOIN yd_profiles f ON f.id=m.id
      LEFT JOIN latest l ON l.author=m.id`,
    [viewer],
  )
  const result: Welcome = {}
  for (const { id, name, avatar, example } of friends) {
    const author = { id, name: publicName(id, name) }
    if (id === 'personal') result.inviter = avatar ? { ...author, avatar } : author
    if (example) result.example = { ...example, author }
  }
  const mutual = new Set(friends.map((f) => f.id))
  const challenge = challenges.find((c) => mutual.has(c.author.id) && canStart(c, today))
  if (challenge) result.challengeId = challenge.id
  return result
}
