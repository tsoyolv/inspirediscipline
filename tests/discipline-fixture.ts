import { authorize, issue, login } from '../server/access.js'
import { community } from '../server/community.js'
import { discipline } from '../server/discipline.js'
import { execute } from '../server/service.js'
import type { Database } from '../server/db.js'
import { daily, shift, type Account, type Plan } from '../shared/model.js'

export const day = (offset = 0) => shift('2026-12-15', offset)
export const plan: Plan = {
  title: 'Читать рассказы',
  kind: 'habit',
  icon: 'book',
  area: 'learning',
  points: 9,
  date: day(-30),
  days: daily,
  time: '09:15',
}
async function invite(db: Database, name: string) {
  const ticket = await issue(db, ['http://192.168.1.3:4317/'], { name })
  return login(db, { token: new URL(ticket.links[0]).hash.slice(8) })
}
export async function participant(db: Database, name?: string) {
  const session = name ? await invite(db, name) : undefined
  const id: Account = session?.owner ?? 'personal'
  const access = session ? authorize('Bearer ' + session.token, session.owner) : 'personal'
  const act = (input?: unknown, offset = 0) => execute(db, day(offset), access, input)
  const read = (input?: unknown, offset = 0) => discipline(db, day(offset), access, input)
  const mark = (id: string, offset = 0, done = true) =>
    act({ type: 'mark', id, done, date: day(offset) })
  const social = (input?: unknown, author: string | null = null) =>
    community(db, access, input, author, day())
  const publish = async (title = plan.title, visible = true) => {
    const spec = { plan: { ...plan, title }, description: 'Каждый день', target: 31 }
    const id = (await act({ type: 'draft', spec }, -30)).createdId!
    await act({ type: visible ? 'publishPublic' : 'publish', id, version: 1 }, -30)
    return id
  }
  const join = async (challenge: string, visible = true) => {
    const next = await act({ type: visible ? 'joinPublic' : 'join', challenge }, -30)
    return next.items.find((i) => i.challenge === challenge)!.id
  }
  return { id, act, read, mark, social, publish, join }
}
