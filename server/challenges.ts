import { publicName } from '../shared/community.js'
import type { Account, PublicChallenge } from '../shared/model.js'
import type { Query } from './db.js'

// Only the explicitly shared rules and names enter the catalog. In particular
// the dates, progress and identifiers of participants' own items stay private.
export async function publicChallenges(q: Query, viewer: Account) {
  const entries = await q<PublicChallenge & { following: boolean }>(
    `SELECT c.id, c.description, c.target, c.rules,
       EXISTS (SELECT 1 FROM yd_follows WHERE follower=$1 AND followed=c.owner) AS following,
       json_build_object(
         'title', c.plan->'title', 'kind', c.plan->'kind', 'icon', c.plan->'icon',
         'area', c.plan->'area', 'points', c.plan->'points', 'days', c.plan->'days',
         'date', c.plan->'date', 'time', c.plan->'time'
       ) AS plan,
       json_build_object('id', a.id, 'name', a.name) AS author,
       COALESCE((
         SELECT json_agg(json_build_object('id', p.id, 'name', p.name) ORDER BY p.name, p.id)
         FROM yd_items i JOIN yd_members m ON m.owner=i.owner
         JOIN yd_profiles p ON p.id=m.owner
         WHERE i.challenge=c.id::text AND NOT i.archived
       ), '[]'::json) AS participants
     FROM yd_challenges c JOIN yd_members m ON m.owner=c.owner
     JOIN yd_profiles a ON a.id=m.owner
     WHERE c.published AND c.audience='public'
     ORDER BY c.seq DESC`,
    [viewer],
  )
  const authors = new Set<Account>()
  const publicChallenges = entries.map(({ following, ...c }) => {
    if (following) authors.add(c.author.id)
    if (!c.rules) delete c.rules
    c.author.name = publicName(c.author.id, c.author.name)
    for (const p of c.participants) p.name = publicName(p.id, p.name)
    return c
  })
  return { publicChallenges, ...(authors.size ? { followedAuthors: [...authors] } : {}) }
}
