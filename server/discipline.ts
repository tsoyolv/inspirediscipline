import { z } from 'zod'
import { publicName } from '../shared/community.js'
import { rankingWindow, type Discipline, type Score, type Visibility } from '../shared/discipline.js'
import { shift, type Space } from '../shared/model.js'
import type { Database, Query } from './db.js'
import { Invalid } from './service.js'

const choice = z.strictObject({ visible: z.boolean(), version: z.number().int().positive() })

export function discipline(
  db: Database,
  today: string,
  access: 'personal' | ((q: Query) => Promise<Space>),
  input?: unknown,
): Promise<Discipline> {
  return db.transaction(async (q) => {
    const me = typeof access === 'function' ? await access(q) : access
    if (me === 'demo') throw new Invalid('Откройте личный план для доступа к рейтингу.')
    if (input !== undefined) {
      const request = choice.safeParse(input)
      if (!request.success) throw new Invalid('Проверьте настройку участия в рейтинге.')
      const { visible, version } = request.data
      // Repeating the same choice is safe. A delayed request to opt in cannot
      // undo a newer decision to hide the score on another device.
      const [current] = await q<Visibility>(
        'SELECT rank_visible AS visible, rank_version AS version FROM yd_members WHERE owner=$1 FOR UPDATE',
        [me],
      )
      if (!current) throw new Invalid('Участник не найден.')
      if (current.visible !== visible) {
        if (current.version !== version)
          throw new Invalid('Участие изменено на другом устройстве. Обновите рейтинг.')
        await q('UPDATE yd_members SET rank_visible=$2,rank_version=rank_version+1 WHERE owner=$1', [
          me,
          visible,
        ])
      }
    }

    const from = shift(today, 1 - rankingWindow)
    // Only the aggregate leaves this query. The sole private result belongs
    // to the requester and lets them review the score before opting in.
    const rows = await q<Score & Visibility & { friend: boolean }>(
      `
      WITH scores AS (
        SELECT i.owner, count(DISTINCT e.day)::int AS days
        FROM yd_items i JOIN yd_members m ON m.owner=i.owner
        JOIN yd_challenges c ON c.id::text=i.challenge AND c.owner<>i.owner
        JOIN yd_entries e ON e.item=i.id
        WHERE (m.rank_visible OR m.owner=$1) AND NOT i.archived
          AND c.published AND c.audience='public' AND e.day BETWEEN $2 AND $3
        GROUP BY i.owner
      )
      SELECT p.id,p.name,p.avatar,COALESCE(s.days,0) AS days,
        m.rank_visible AS visible,m.rank_version AS version,
        EXISTS(SELECT 1 FROM yd_follows a JOIN yd_follows b
          ON b.follower=a.followed AND b.followed=a.follower
          WHERE a.follower=$1 AND a.followed=m.owner) AS friend
      FROM yd_members m JOIN yd_profiles p ON p.id=m.owner
      LEFT JOIN scores s ON s.owner=m.owner
      WHERE m.owner=$1 OR (m.rank_visible AND s.days>0)
      ORDER BY p.id`,
      [me, from, today],
    )
    let self: Discipline['me'] | undefined
    const people: Discipline['people'] = []
    for (const { id, name, avatar, days, friend, visible, version } of rows) {
      const score: Score = { id, name: publicName(id, name), days }
      if (avatar) score.avatar = avatar
      if (id === me) self = { ...score, visible, version }
      else people.push({ ...score, friend })
    }
    if (!self) throw new Invalid('Участник не найден.')
    // No names, dates or individual results. Count starts once per reader
    // and post, following the same consent rules as the private post counter.
    const [impact] = await q<Discipline['impact']>(
      `
      SELECT
        (SELECT count(*)::int FROM yd_posts p JOIN yd_inspirations ins ON ins.post=p.id
          WHERE p.author=$1 AND ins.share_start
            AND EXISTS (SELECT 1 FROM yd_entries e WHERE e.item=ins.item)) AS starts,
        (SELECT count(*)::int FROM yd_posts p JOIN yd_inspirations ins ON ins.post=p.id
          WHERE p.author=$1 AND ins.thanked) AS thanks,
        (SELECT count(DISTINCT i.owner)::int FROM yd_challenges c
          JOIN yd_items i ON i.challenge=c.id::text AND i.owner<>c.owner AND NOT i.archived
          JOIN yd_members m ON m.owner=i.owner
          WHERE c.owner=$1 AND c.published AND c.audience='public') AS participants,
        (SELECT count(*)::int FROM yd_posts p JOIN yd_reactions r ON r.post=p.id
          WHERE p.author=$1) AS reactions`,
      [me],
    )
    return { from, today, me: self, people, impact }
  })
}
