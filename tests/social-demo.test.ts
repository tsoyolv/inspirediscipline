import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authorize, directory, issue, login } from '../server/access.js'
import { community } from '../server/community.js'
import { discipline } from '../server/discipline.js'
import { execute } from '../server/service.js'
import { createSocialDemo } from '../server/social-demo.js'
import { discover, invitations } from '../shared/discovery.js'
import { finished } from '../shared/model.js'

test('social demo has a working invitation, varied plans and real cross-profile interactions', async (t) => {
  const today = '2027-01-03'
  const db = await createSocialDemo(today)
  t.after(() => db.close())
  const list = await directory(db)
  assert.equal(list.profiles.length, 19)
  assert.deepEqual(list.active, [])
  const me = await execute(db, today, 'personal')
  assert.equal(me.name, 'Алиса Волкова')
  assert.equal(me.publicChallenges.length, 8)
  assert.equal(me.items.filter((i) => i.challenge && !finished(i)).length, 3)
  assert.equal(me.items.filter((i) => i.challenge && finished(i)).length, 1)
  assert.ok(discover(me, invitations).length > 0)
  const group = await community(db, 'personal', undefined, null, today)
  assert.equal(group.people.length, 19)
  assert.equal(group.people.filter((p) => p.followsYou && p.following).length, 6)
  assert.equal(group.posts.length, 8)
  const rank = await discipline(db, today, 'personal')
  assert.equal(rank.people.length, 19)
  assert.equal(rank.impact.starts, 2)
  assert.equal(rank.impact.thanks, 1)
  for (const profile of list.profiles) {
    const ticket = await issue(db, ['http://192.168.1.3:4318/'], { owner: profile.id })
    const session = await login(db, { token: new URL(ticket.links[0]).hash.slice(8) })
    const access = authorize('Bearer ' + session.token, session.owner)
    const state = await execute(db, today, access)
    assert.equal(state.name, profile.name)
    assert.ok(state.items.filter((i) => i.challenge).length >= 2, profile.name)
    assert.ok(state.items.some((i) => !i.challenge && i.log.length > 0))
    if (profile.name !== 'Вера Орлова') continue
    const feed = await community(db, access, undefined, null, today)
    const post = feed.posts.find((p) => p.author === 'personal')!
    assert.equal(post.starts, null)
    assert.equal(post.thanks, undefined)
    assert.equal(feed.support?.requests.length, 1)
    await community(db, access, { type: 'react', post: post.id, reaction: 'heart' }, null, today)
    const updated = await community(db, 'personal', undefined, null, today)
    assert.equal(updated.posts.find((p) => p.id === post.id)?.totals.heart, post.totals.heart + 1)
  }
})
