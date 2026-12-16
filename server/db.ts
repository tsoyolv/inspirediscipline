import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { catalog, daily, shift, type Account, type Plan, type Space } from '../shared/model.js'

export interface Query {
  <T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>
}
export interface Database {
  transaction: <T>(fn: (query: Query) => Promise<T>) => Promise<T>
  close: () => Promise<void>
}

export async function connect(dataDir: string, url?: string): Promise<Database> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url })
    return {
      async transaction(fn) {
        const c = await pool.connect()
        try {
          await c.query('BEGIN')
          const result = await fn(async (sql, params) => (await c.query(sql, params)).rows)
          await c.query('COMMIT')
          return result
        } catch (e) {
          await c.query('ROLLBACK')
          throw e
        } finally {
          c.release()
        }
      },
      close: () => pool.end(),
    }
  }
  if (dataDir !== 'memory://') await mkdir(dataDir, { recursive: true })
  const db = new PGlite(dataDir)
  await db.waitReady
  return {
    transaction: (fn) =>
      db.transaction((tx) =>
        fn(async <T>(sql: string, params?: unknown[]) => (await tx.query<T>(sql, params)).rows),
      ),
    close: () => db.close(),
  }
}

export async function insert(
  q: Query,
  space: Space,
  plan: Plan,
  challenge: string | null = null,
  target = 21,
) {
  const id = randomUUID()
  await q(
    `INSERT INTO yd_items
    (id,owner,title,kind,icon,area,points,days,start_day,at_time,challenge,target)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id,
      space,
      plan.title,
      plan.kind,
      plan.icon,
      plan.area,
      plan.points,
      plan.days,
      plan.date,
      plan.time,
      challenge,
      plan.kind === 'task' ? 1 : target,
    ],
  )
  return id
}

async function seed(q: Query, today: string) {
  const demo: [string, Plan['icon'], Plan['area'], Plan['points'], string, number[]][] = [
    ['Стакан воды', 'water', 'health', 3, '07:30', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ['Утренняя зарядка', 'sport', 'health', 6, '08:00', [0, 1, 2, 3, 5, 6, 7, 9]],
    ['Читать 20 минут', 'book', 'learning', 6, '10:00', [1, 2, 3, 4, 5, 6, 8, 9]],
    ['Составить план на неделю', 'work', 'work', 6, '14:00', []],
    [catalog[0].title, 'walk', 'health', 9, '18:00', [1, 2, 3, 4, 5, 6, 7]],
    ['Позвонить родителям', 'phone', 'people', 3, '20:00', []],
  ]
  for (const [title, icon, area, points, time, history] of demo) {
    const challenge = icon === 'walk' ? catalog[0] : null
    const id = await insert(
      q,
      'demo',
      {
        title,
        icon,
        area,
        points,
        time,
        kind: history.length ? 'habit' : 'task',
        days: history.length ? daily : [],
        date: shift(today, -(history.at(-1) ?? 0)),
      },
      challenge?.id,
      challenge?.target,
    )
    for (const offset of history) {
      await q('INSERT INTO yd_entries (item,day,points,area) VALUES ($1,$2,$3,$4)', [
        id,
        shift(today, -offset),
        points,
        area,
      ])
    }
  }
}

// A profile is reserved at QR creation. Only a redeemed invitation makes it discoverable.
export async function activateMember(q: Query, account: Account) {
  const added = await q(
    'INSERT INTO yd_members (owner) VALUES ($1) ON CONFLICT DO NOTHING RETURNING owner',
    [account],
  )
  if (added.length && account !== 'personal')
    await q(
      `INSERT INTO yd_follows (follower,followed)
       VALUES ('personal',$1),($1,'personal')`,
      [account],
    )
}

export async function initialize(db: Database, today: string) {
  await db.transaction(async (q) => {
    await q(`CREATE TABLE IF NOT EXISTS yd_profiles (
      id text PRIMARY KEY, name text NOT NULL
    )`)
    await q('ALTER TABLE yd_profiles ADD COLUMN IF NOT EXISTS avatar text')
    await q(`CREATE TABLE IF NOT EXISTS yd_invites (
      digest text PRIMARY KEY, id uuid NOT NULL UNIQUE,
      owner text NOT NULL UNIQUE REFERENCES yd_profiles, expires bigint NOT NULL
    )`)
    // Short-lived Mac feedback only. No account, token or session data.
    await q(`CREATE TABLE IF NOT EXISTS yd_invite_status (
      id uuid PRIMARY KEY, expires bigint NOT NULL,
      outcome text CHECK (outcome IN ('used','expired'))
    )`)
    await q(`CREATE TABLE IF NOT EXISTS yd_sessions (
      digest text PRIMARY KEY, owner text NOT NULL REFERENCES yd_profiles, expires bigint NOT NULL
    )`)
    await q('ALTER TABLE yd_sessions ADD COLUMN IF NOT EXISTS recovery_digest text')
    await q('ALTER TABLE yd_sessions ADD COLUMN IF NOT EXISTS recovery_until bigint')
    await q(`CREATE TABLE IF NOT EXISTS yd_requests (
      owner text NOT NULL REFERENCES yd_profiles, id text NOT NULL, digest text NOT NULL,
      PRIMARY KEY (owner, id)
    )`)
    await q('ALTER TABLE yd_requests ADD COLUMN IF NOT EXISTS created_item uuid')
    await q(`CREATE TABLE IF NOT EXISTS yd_items (
      id uuid PRIMARY KEY, owner text NOT NULL REFERENCES yd_profiles,
      title text NOT NULL, kind text NOT NULL CHECK (kind IN ('task','habit')),
      icon text NOT NULL, area text NOT NULL, points int NOT NULL CHECK (points IN (3,6,9)),
      days int[] NOT NULL, start_day date NOT NULL, at_time text NOT NULL,
      challenge text, target int NOT NULL CHECK (target > 0),
      archived boolean NOT NULL DEFAULT false, seq bigserial, UNIQUE (owner,challenge)
    )`)
    await q('ALTER TABLE yd_items ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1')
    await q(`CREATE TABLE IF NOT EXISTS yd_entries (
      item uuid REFERENCES yd_items, day date NOT NULL,
      points int NOT NULL CHECK (points IN (3,6,9)), area text NOT NULL,
      PRIMARY KEY (item,day)
    )`)
    // Older entries have no recorded order. Set the default only for future inserts.
    await q('ALTER TABLE yd_entries ADD COLUMN IF NOT EXISTS marked_seq bigint')
    await q('ALTER TABLE yd_entries ADD COLUMN IF NOT EXISTS stage smallint')
    await q(`CREATE UNIQUE INDEX IF NOT EXISTS yd_unique_stage ON yd_entries (item,stage)
      WHERE stage IS NOT NULL`)
    await q('CREATE SEQUENCE IF NOT EXISTS yd_mark_order OWNED BY yd_entries.marked_seq')
    await q("ALTER TABLE yd_entries ALTER COLUMN marked_seq SET DEFAULT nextval('yd_mark_order')")
    await q(`CREATE TABLE IF NOT EXISTS yd_schedule_history (
      seq bigserial PRIMARY KEY, item uuid NOT NULL REFERENCES yd_items,
      changed_on date NOT NULL, start_day date NOT NULL, at_time text NOT NULL,
      days int[] NOT NULL, points int NOT NULL, area text NOT NULL, archived boolean NOT NULL
    )`)
    await q(`CREATE TABLE IF NOT EXISTS yd_challenges (
      id uuid PRIMARY KEY, owner text NOT NULL REFERENCES yd_profiles,
      plan jsonb NOT NULL, description text NOT NULL, target int NOT NULL CHECK (target BETWEEN 1 AND 365),
      published boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1, seq bigserial
    )`)
    // Older "published" records were locked to their original profile.
    await q(`ALTER TABLE yd_challenges ADD COLUMN IF NOT EXISTS audience text NOT NULL
      DEFAULT 'private' CHECK (audience IN ('private','public','withdrawn'))`)
    await q('ALTER TABLE yd_challenges ADD COLUMN IF NOT EXISTS rules jsonb')
    await q(
      'CREATE INDEX IF NOT EXISTS yd_challenge_roster ON yd_items (challenge) WHERE challenge IS NOT NULL',
    )
    await q(
      "INSERT INTO yd_profiles (id,name) VALUES ('personal', 'Мой профиль') ON CONFLICT DO NOTHING",
    )
    await q(`CREATE TABLE IF NOT EXISTS yd_members (
      owner text PRIMARY KEY REFERENCES yd_profiles CHECK (owner <> 'demo')
    )`)
    // Both existing and new members start outside the voluntary ranking.
    await q(
      'ALTER TABLE yd_members ADD COLUMN IF NOT EXISTS rank_visible boolean NOT NULL DEFAULT false',
    )
    await q('ALTER TABLE yd_members ADD COLUMN IF NOT EXISTS rank_version integer NOT NULL DEFAULT 1')
    await q(`CREATE TABLE IF NOT EXISTS yd_follows (
      follower text NOT NULL REFERENCES yd_members, followed text NOT NULL REFERENCES yd_members,
      PRIMARY KEY (follower,followed), CHECK (follower <> followed)
    )`)
    await q('CREATE INDEX IF NOT EXISTS yd_followers ON yd_follows (followed, follower)')
    // Both directions of friendship are required. Ending either subscription
    // removes the private request and its response, even if they reconnect.
    await q(`CREATE TABLE IF NOT EXISTS yd_support (
      id uuid PRIMARY KEY, asker text NOT NULL UNIQUE, friend text NOT NULL, day date NOT NULL,
      reply text CHECK (reply IN ('here','believe','hug')),
      FOREIGN KEY (asker,friend) REFERENCES yd_follows (follower,followed) ON DELETE CASCADE,
      FOREIGN KEY (friend,asker) REFERENCES yd_follows (follower,followed) ON DELETE CASCADE
    )`)
    await q('CREATE INDEX IF NOT EXISTS yd_support_incoming ON yd_support (friend, day)')
    // The item reference is private. A post is an immutable snapshot, not a live join to a plan.
    await q(`CREATE TABLE IF NOT EXISTS yd_posts (
      id uuid PRIMARY KEY, author text NOT NULL REFERENCES yd_members,
      item uuid NOT NULL REFERENCES yd_items, total int NOT NULL CHECK (total > 0),
      title text NOT NULL, icon text NOT NULL, published date NOT NULL, seq bigserial,
      UNIQUE (item,total)
    )`)
    await q('CREATE INDEX IF NOT EXISTS yd_posts_by_author ON yd_posts (author, seq DESC)')
    await q(`CREATE TABLE IF NOT EXISTS yd_reactions (
      post uuid NOT NULL REFERENCES yd_posts ON DELETE CASCADE,
      member text NOT NULL REFERENCES yd_members, kind text NOT NULL,
      PRIMARY KEY (post,member)
    )`)
    // Withdrawing a post severs attribution but never touches the reader's habit.
    await q(`CREATE TABLE IF NOT EXISTS yd_inspirations (
      item uuid PRIMARY KEY REFERENCES yd_items ON DELETE CASCADE,
      post uuid NOT NULL REFERENCES yd_posts ON DELETE CASCADE,
      member text NOT NULL REFERENCES yd_members, share_start boolean NOT NULL DEFAULT false,
      UNIQUE (post,member)
    )`)
    await q('ALTER TABLE yd_inspirations ADD COLUMN IF NOT EXISTS adopted_on date')
    await q(
      'ALTER TABLE yd_inspirations ADD COLUMN IF NOT EXISTS start_version integer NOT NULL DEFAULT 1',
    )
    await q(
      'ALTER TABLE yd_inspirations ADD COLUMN IF NOT EXISTS thanked boolean NOT NULL DEFAULT false',
    )
    await q(
      'ALTER TABLE yd_inspirations ADD COLUMN IF NOT EXISTS thanks_version integer NOT NULL DEFAULT 1',
    )
    // Older copies lack a reliable adoption date. Don't credit pre-adoption history.
    await q('UPDATE yd_inspirations SET adopted_on=$1 WHERE adopted_on IS NULL', [today])
    await activateMember(q, 'personal')
    // Include people already signed in when the community feature was installed.
    const active = await q<{ owner: Account }>(
      `SELECT DISTINCT s.owner FROM yd_sessions s LEFT JOIN yd_members m ON m.owner=s.owner
       WHERE s.expires > $1 AND m.owner IS NULL`,
      [Date.now()],
    )
    for (const { owner } of active) await activateMember(q, owner)
    const created = await q(
      "INSERT INTO yd_profiles (id,name) VALUES ('demo','Олег') ON CONFLICT DO NOTHING RETURNING id",
    )
    if (created.length) await seed(q, today)
  })
}
