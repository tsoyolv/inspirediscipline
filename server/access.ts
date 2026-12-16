import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Account, Invitation, InviteOutcome, Profile, Session, Space } from '../shared/model.js'
import { activateMember, type Database, type Query } from './db.js'
import { Invalid } from './service.js'

const invitationRequest = z.union([
  z.strictObject({ name: z.string().trim().min(1).max(32), creationId: z.uuid().optional() }),
  z.strictObject({ owner: z.union([z.literal('personal'), z.string().regex(/^user-[0-9a-f-]{36}$/)]) }),
])
const secret = () => randomBytes(32).toString('base64url')
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const bearer = (header?: string) => header?.match(/^Bearer ([\w-]{43})$/)?.[1]

export class AccessDenied extends Error {}

const inviteLifetime = 10 * 60_000

export function directory(db: Database, watching?: string | null) {
  return db.transaction(async (q) => {
    const now = Date.now()
    const profiles = await q<Profile>(
      "SELECT id,name FROM yd_profiles WHERE id LIKE 'user-%' ORDER BY name,id",
    )
    const active = (await q<{ id: string }>('SELECT id FROM yd_invites WHERE expires > $1', [now])).map(
      (r) => r.id,
    )
    if (!watching || active.includes(watching.toLowerCase())) return { profiles, active }
    if (!z.uuid().safeParse(watching).success) throw new Invalid('Неверный номер приглашения')
    // A code can disappear on redemption, expiry cleanup or replacement.
    // Preserve the actual outcome even when the Mac tab wakes after expiry.
    const [status] = await q<{ outcome: InviteOutcome }>(
      `SELECT COALESCE(s.outcome, CASE WHEN i.id IS NULL THEN 'replaced' ELSE 'expired' END) AS outcome
       FROM yd_invite_status s LEFT JOIN yd_invites i ON i.id=s.id
       WHERE s.id=$1 AND s.expires > $2`,
      [watching, now - inviteLifetime],
    )
    return { profiles, active, outcome: status?.outcome ?? 'unknown' }
  })
}

export async function issue(db: Database, links: string[], input: unknown): Promise<Invitation> {
  const request = invitationRequest.safeParse(input)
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
    const expires = now + inviteLifetime
    await q('DELETE FROM yd_sessions WHERE expires <= $1', [now])
    await q('DELETE FROM yd_invite_status WHERE expires <= $1', [now - inviteLifetime])
    await q(
      `WITH expired AS (DELETE FROM yd_invites WHERE expires <= $1 RETURNING id)
       UPDATE yd_invite_status SET outcome='expired' WHERE id IN (SELECT id FROM expired)`,
      [now],
    )
    // All network addresses share one ticket. Reissuing only replaces this profile's ticket.
    await q(
      `INSERT INTO yd_invites (digest,id,owner,expires) VALUES ($1,$2,$3,$4)
      ON CONFLICT (owner) DO UPDATE SET digest=EXCLUDED.digest, id=EXCLUDED.id, expires=EXCLUDED.expires`,
      [digest(token), id, profile.id, expires],
    )
    await q('INSERT INTO yd_invite_status (id,expires) VALUES ($1,$2)', [id, expires])
    return { profile, id, expires, links: links.map((link) => link + '#invite=' + token) }
  })
}

export function revoke(q: Query, header?: string) {
  return q('DELETE FROM yd_sessions WHERE digest=$1', [digest(bearer(header) ?? '')])
}

export async function login(db: Database, input: unknown, previous?: string): Promise<Session> {
  const provided = z
    .object({
      token: z.string().regex(/^[\w-]{43}$/),
      attempt: z
        .string()
        .regex(/^[a-f0-9]{32}$/)
        .optional(),
    })
    .safeParse(input)
  const invalid = 'Срок действия кода истёк или код уже использован.'
  if (!provided.success) throw new AccessDenied(invalid)
  // The random attempt belongs to this tab. The QR alone can never recover a login.
  const { token: invitation, attempt } = provided.data
  const recovery = attempt ? digest(invitation + ':' + attempt) : null
  return db.transaction(async (q) => {
    const now = Date.now()
    const token = secret()
    const [ticket] = await q<{ owner: Account; id: string }>(
      'DELETE FROM yd_invites WHERE digest=$1 AND expires>$2 RETURNING owner,id',
      [digest(invitation), now],
    )
    if (!ticket) {
      if (!recovery) throw new AccessDenied(invalid)
      // Rotate the undelivered bearer in place. Do not extend either deadline.
      const [pending] = await q<{ owner: Account; expires: string | number }>(
        `UPDATE yd_sessions SET digest=$1
         WHERE recovery_digest=$2 AND recovery_until>$3 AND expires>$3
         RETURNING owner,expires`,
        [digest(token), recovery, now],
      )
      if (!pending) throw new AccessDenied(invalid)
      return { owner: pending.owner, token, expires: Number(pending.expires) }
    }
    await q("UPDATE yd_invite_status SET outcome='used' WHERE id=$1", [ticket.id])
    if (previous) await revoke(q, previous)
    await activateMember(q, ticket.owner)
    const expires = now + 7 * 86400_000
    await q(
      `INSERT INTO yd_sessions (digest,owner,expires,recovery_digest,recovery_until)
      VALUES ($1,$2,$3,$4,$5)`,
      [digest(token), ticket.owner, expires, recovery, recovery ? now + 120_000 : null],
    )
    return { owner: ticket.owner, token, expires }
  })
}

export function authorize(header: string | undefined, requested: string | null) {
  return async (q: Query): Promise<Space> => {
    const token = bearer(header)
    const expired = 'Сеанс завершён. Откройте новый QR-код на Mac.'
    if (!token) throw new AccessDenied(expired)
    const key = digest(token)
    // Keep the session locked through the plan transaction, including any queued write.
    const [session] = await q<{ owner: Account; recovery_digest: string | null }>(
      'SELECT owner,recovery_digest FROM yd_sessions WHERE digest=$1 AND expires>$2 FOR UPDATE',
      [key, Date.now()],
    )
    if (!session) throw new AccessDenied(expired)
    const demo = session.owner === 'personal' && requested === 'demo'
    if (!demo && requested !== session.owner) throw new Invalid('Этот план недоступен')
    // The first successful plan transaction confirms delivery of the login response.
    if (session.recovery_digest)
      await q('UPDATE yd_sessions SET recovery_digest=NULL,recovery_until=NULL WHERE digest=$1', [key])
    return demo ? 'demo' : session.owner
  }
}
