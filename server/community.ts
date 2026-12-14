import { z } from 'zod'
import {
  publicName,
  reactionKeys,
  type CommunityState,
  type Member,
  type Post,
} from '../shared/community.js'
import type { Account, Space } from '../shared/model.js'
import type { Database, Query } from './db.js'
import { Invalid } from './service.js'

const schema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('follow'),
    target: z.string().min(1).max(64),
    following: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('react'),
    post: z.uuid(),
    reaction: z.enum(reactionKeys).nullable(),
  }),
  z.strictObject({ type: z.literal('withdraw'), post: z.uuid() }),
])

async function change(q: Query, me: Account, input: unknown) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new Invalid('Проверьте выбранное действие.')
  const action = parsed.data
  if (action.type === 'follow') {
    const { target, following } = action
    if (target === me) throw new Invalid('Выберите другого участника.')
    const [person] = await q('SELECT owner FROM yd_members WHERE owner=$1', [target])
    if (!person) throw new Invalid('Участник не найден.')
    // Set the desired state so a repeated tap after a lost response is harmless.
    if (following)
      await q('INSERT INTO yd_follows (follower,followed) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
        me,
        target,
      ])
    else await q('DELETE FROM yd_follows WHERE follower=$1 AND followed=$2', [me, target])
    return
  }
  const [post] = await q<{ author: Account }>('SELECT author FROM yd_posts WHERE id=$1 FOR UPDATE', [
    action.post,
  ])
  if (action.type === 'withdraw') {
    if (!post) return
    if (post.author !== me) throw new Invalid('Можно убрать только свою запись.')
    await q('DELETE FROM yd_posts WHERE id=$1 AND author=$2', [action.post, me])
    return
  }
  if (!post) throw new Invalid('Запись уже удалена. Обновите ленту.')
  if (post.author === me) throw new Invalid('Реакцию можно оставить другому участнику.')
  if (action.reaction === null)
    await q('DELETE FROM yd_reactions WHERE post=$1 AND member=$2', [action.post, me])
  else
    await q(
      `INSERT INTO yd_reactions (post,member,kind) VALUES ($1,$2,$3)
      ON CONFLICT (post,member) DO UPDATE SET kind=EXCLUDED.kind`,
      [action.post, me, action.reaction],
    )
}

export function community(
  db: Database,
  access: 'personal' | ((q: Query) => Promise<Space>),
  input?: unknown,
  author: string | null = null,
): Promise<CommunityState> {
  return db.transaction(async (q) => {
    const me = typeof access === 'function' ? await access(q) : access
    if (me === 'demo') throw new Invalid('Откройте личный план для доступа к сообществу.')
    if (input !== undefined) await change(q, me, input)

    const people = await q<Member>(
      `SELECT p.id,p.name,
         f.followed IS NOT NULL AS following, r.follower IS NOT NULL AS "followsYou"
       FROM yd_members m JOIN yd_profiles p ON p.id=m.owner
       LEFT JOIN yd_follows f ON f.follower=$1 AND f.followed=m.owner
       LEFT JOIN yd_follows r ON r.followed=$1 AND r.follower=m.owner
       WHERE m.owner <> $1 ORDER BY name, p.id`,
      [me],
    )
    for (const person of people) person.name = publicName(person.id, person.name)
    if (author !== null && author !== me && !people.some((person) => person.id === author))
      throw new Invalid('Участник не найден.')
    // Only the explicit public projection leaves the server. No source id, dates of
    // completions, private metadata, or identities of people reacting to the post.
    const posts = await q<Post>(
      `SELECT p.id,p.author,p.title,p.icon,p.total AS count,p.published::text AS published,
         CASE WHEN p.author=$1 THEN (
           SELECT NULLIF(count(*),0)::int FROM yd_inspirations ins
           WHERE ins.post=p.id AND ins.share_start
             AND EXISTS (SELECT 1 FROM yd_entries e WHERE e.item=ins.item)
         ) END AS starts,
         json_build_object(
           'heart',count(*) FILTER (WHERE r.kind='heart'),
           'fire',count(*) FILTER (WHERE r.kind='fire'),
           'clap',count(*) FILTER (WHERE r.kind='clap'),
           'strong',count(*) FILTER (WHERE r.kind='strong')
         ) AS totals,
         max(r.kind) FILTER (WHERE r.member=$1) AS mine
       FROM yd_posts p LEFT JOIN yd_reactions r ON r.post=p.id
       WHERE CASE WHEN $2::text IS NULL
         THEN p.author=$1 OR EXISTS (SELECT 1 FROM yd_follows f WHERE f.follower=$1 AND f.followed=p.author)
         ELSE p.author=$2 END
       GROUP BY p.id ORDER BY p.seq DESC`,
      [me, author],
    )
    return { people, posts }
  })
}
