import { z } from 'zod'
import type { CommunityState, Member } from '../shared/community.js'
import type { Space } from '../shared/model.js'
import type { Database, Query } from './db.js'
import { Invalid } from './service.js'

const follow = z.strictObject({
  type: z.literal('follow'),
  target: z.string().min(1).max(64),
  following: z.boolean(),
})

export function community(
  db: Database,
  access: 'personal' | ((q: Query) => Promise<Space>),
  input?: unknown,
): Promise<CommunityState> {
  return db.transaction(async (q) => {
    const me = typeof access === 'function' ? await access(q) : access
    if (me === 'demo') throw new Invalid('Откройте личный план для доступа к сообществу.')
    if (input !== undefined) {
      const action = follow.safeParse(input)
      if (!action.success || action.data.target === me) throw new Invalid('Выберите другого участника.')
      const { target, following } = action.data
      const [person] = await q('SELECT owner FROM yd_members WHERE owner=$1', [target])
      if (!person) throw new Invalid('Участник не найден.')
      // Set the desired state so a repeated tap after a lost response is harmless.
      if (following)
        await q('INSERT INTO yd_follows (follower,followed) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
          me,
          target,
        ])
      else await q('DELETE FROM yd_follows WHERE follower=$1 AND followed=$2', [me, target])
    }

    const people = await q<Member>(
      `SELECT p.id,
         CASE WHEN p.id='personal' AND p.name='Мой профиль' THEN 'Организатор' ELSE p.name END AS name,
         f.followed IS NOT NULL AS following, r.follower IS NOT NULL AS "followsYou"
       FROM yd_members m JOIN yd_profiles p ON p.id=m.owner
       LEFT JOIN yd_follows f ON f.follower=$1 AND f.followed=m.owner
       LEFT JOIN yd_follows r ON r.followed=$1 AND r.follower=m.owner
       WHERE m.owner <> $1 ORDER BY name, p.id`,
      [me],
    )
    return { people }
  })
}
