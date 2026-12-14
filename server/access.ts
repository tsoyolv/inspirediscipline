import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Account, Invitation, Profile, Session, Space } from '../shared/model.js'
import type { Database, Query } from './db.js'
import { Invalid } from './service.js'

const invitation = z.union([
  z.strictObject({ name: z.string().trim().min(1).max(32), creationId: z.uuid().optional() }),
  z.strictObject({ owner: z.union([z.literal('personal'), z.string().regex(/^user-[0-9a-f-]{36}$/)]) }),
])
const secret = () => randomBytes(32).toString('base64url')
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const bearer = (header?: string) => header?.match(/^Bearer ([\w-]{43})$/)?.[1]

export class AccessDenied extends Error {}

export function directory(db: Database) {
  return db.transaction(async (q) => ({
    profiles: await q<Profile>(
      "SELECT id,name FROM yd_profiles WHERE id LIKE 'user-%' ORDER BY name,id",
    ),
    active: (await q<{ id: string }>('SELECT id FROM yd_invites WHERE expires > $1', [Date.now()])).map(
      (r) => r.id,
    ),
  }))
}

export async function issue(db: Database, links: string[], input: unknown): Promise<Invitation> {
  const request = invitation.safeParse(input)
  if (!request.success) throw new Invalid('Выберите профиль или введите имя')
  if (!links.length) throw new Invalid('Подключите Mac к Wi-Fi и перезапустите сервер.')
  const data = request.data
  return db.transaction(async (q) => {
    const owner = 'name' in data ? 'user-' + (data.creationId ?? randomUUID()) : data.owner
    // A lost response must replace the invitation, without creating a second empty plan.
    if ('name' in data) {
      await q('INSERT INTO yd_profiles (id,name) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING', [
        owner,
        data.name,
      ])
    }
    const [profile] = await q<Profile>('SELECT id,name FROM yd_profiles WHERE id=$1', [owner])
    if (!profile) throw new Invalid('Профиль не найден. Откройте список заново.')
    if ('name' in data && data.name !== profile.name)
      throw new Invalid('Имя профиля изменилось. Выберите его в списке заново.')
    const token = secret()
    const id = randomUUID()
    const now = Date.now()
    const expires = now + 10 * 60_000
    await q('DELETE FROM yd_sessions WHERE expires <= $1', [now])
    await q('DELETE FROM yd_invites WHERE expires <= $1', [now])
    // All network addresses share one ticket. Reissuing only replaces this profile's ticket.
    await q(
      `INSERT INTO yd_invites (digest,id,owner,expires) VALUES ($1,$2,$3,$4)
      ON CONFLICT (owner) DO UPDATE SET digest=EXCLUDED.digest, id=EXCLUDED.id, expires=EXCLUDED.expires`,
      [digest(token), id, profile.id, expires],
    )
    return { profile, id, expires, links: links.map((link) => link + '#invite=' + token) }
  })
}

export function revoke(q: Query, header?: string) {
  return q('DELETE FROM yd_sessions WHERE digest=$1', [digest(bearer(header) ?? '')])
}

export async function login(db: Database, input: unknown, previous?: string): Promise<Session> {
  const provided = z.object({ token: z.string().regex(/^[\w-]{43}$/) }).safeParse(input)
  const invalid = 'Срок действия кода истёк или код уже использован.'
  if (!provided.success) throw new AccessDenied(invalid)
  return db.transaction(async (q) => {
    const now = Date.now()
    const [ticket] = await q<{ owner: Account }>(
      'DELETE FROM yd_invites WHERE digest=$1 AND expires>$2 RETURNING owner',
      [digest(provided.data.token), now],
    )
    if (!ticket) throw new AccessDenied(invalid)
    if (previous) await revoke(q, previous)
    const token = secret()
    const expires = now + 7 * 86400_000
    await q('INSERT INTO yd_sessions (digest,owner,expires) VALUES ($1,$2,$3)', [
      digest(token),
      ticket.owner,
      expires,
    ])
    return { owner: ticket.owner, token, expires }
  })
}

export function authorize(header: string | undefined, requested: string | null) {
  return async (q: Query): Promise<Space> => {
    const token = bearer(header)
    // Keep the session locked through the plan transaction, including any queued write.
    const [session] = token
      ? await q<{ owner: Account }>(
          'SELECT owner FROM yd_sessions WHERE digest=$1 AND expires>$2 FOR SHARE',
          [digest(token), Date.now()],
        )
      : []
    if (!session) throw new AccessDenied('Сеанс завершён. Откройте новый QR-код на Mac.')
    if (session.owner === 'personal' && requested === 'demo') return 'demo'
    if (requested !== session.owner) throw new Invalid('Этот план недоступен')
    return session.owner
  }
}
