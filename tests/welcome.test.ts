import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize } from '../server/db.js'
import { execute } from '../server/service.js'
import { day, participant, plan } from './discipline-fixture.js'

const follow = (target: string, following = true) => ({ type: 'follow', target, following })
async function post(who: Awaited<ReturnType<typeof participant>>, title: string) {
  const id = (await who.act({ type: 'create', plan: { ...plan, title } })).createdId!
  await who.mark(id)
  await who.act({ type: 'shareAchievement', id, count: 1, version: 1 })
  const published = (await who.social()).posts[0]
  return { id, post: published.id }
}

test('Первый план показывает только действующую дружбу. Архив, демо и план с черновиком не запускают знакомство', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const guest = await participant(db, 'Даша')
    assert.ok(!('welcome' in (await execute(db, day(), 'demo'))))
    assert.deepEqual((await host.act()).welcome, {})
    assert.deepEqual((await guest.act()).welcome, { inviter: { id: 'personal', name: 'Организатор' } })
    await host.act({
      type: 'rename',
      name: 'Иван',
      previous: 'Мой профиль',
      avatar: { previous: null, value: 'sun' },
    })
    const inviter = { id: 'personal', name: 'Иван', avatar: 'sun' }
    assert.deepEqual((await guest.act()).welcome, { inviter })
    await guest.social(follow(host.id, false))
    assert.deepEqual((await guest.act()).welcome, {})
    await guest.social(follow(host.id))
    await host.social(follow(guest.id, false))
    assert.deepEqual((await guest.act()).welcome, {})
    await host.social(follow(guest.id))
    assert.deepEqual((await guest.act()).welcome, { inviter })
    const task = { ...plan, date: day(4), kind: 'task', days: [] }
    const created = await guest.act({ type: 'create', plan: task })
    assert.ok(!('welcome' in created))
    const archived = await guest.act({ type: 'archive', id: created.createdId, archived: true })
    assert.ok(!('welcome' in archived))
    const draft = await host.act({ type: 'draft', spec: { plan, description: '', target: 2 } })
    assert.ok(!('welcome' in draft))
  } finally {
    await db.close()
  }
})

test('Пример друга берётся из снимка публикации. Чужой журнал, личные правки и просьбы на экране старта отсутствуют', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const guest = await participant(db, 'Даша')
    const kate = await participant(db, 'Катя')
    const first = await post(host, 'Читать по 10 минут')
    await host.act({ type: 'edit', id: first.id, version: 1, plan: { ...plan, title: 'Личная правка' } })
    await host.mark(first.id, -1)
    await host.act({ type: 'create', plan: { ...plan, title: 'Секрет' } })
    await host.social({ type: 'askSupport', target: guest.id, day: day() })
    const next = await post(kate, 'Разминка')
    const prior = {
      inviter: { id: 'personal', name: 'Организатор' },
      example: {
        author: { id: 'personal', name: 'Организатор' },
        id: first.post,
        title: 'Читать по 10 минут',
        icon: plan.icon,
        count: 1,
      },
    }
    const firstRead = await guest.act()
    assert.deepEqual(firstRead.welcome, prior)
    for (const hidden of [
      first.id,
      next.id,
      next.post,
      day(-1),
      plan.time,
      'Секрет',
      'Личная правка',
      'support',
      'starts',
      'requests',
    ])
      assert.ok(!JSON.stringify(firstRead).includes(hidden), hidden)
    await guest.social(follow(kate.id))
    assert.deepEqual((await guest.act()).welcome, prior)
    await kate.social(follow(guest.id))
    assert.deepEqual((await guest.act()).welcome?.example, {
      author: { id: kate.id, name: 'Катя' },
      id: next.post,
      title: 'Разминка',
      icon: plan.icon,
      count: 1,
    })
    await kate.social({ type: 'withdraw', post: next.post })
    assert.deepEqual((await guest.act()).welcome, prior)
    await host.social({ type: 'withdraw', post: first.post })
    assert.deepEqual((await guest.act()).welcome, { inviter: prior.inviter })
    const result = await guest.act({
      type: 'create',
      plan,
      source: { post: first.post, shareStart: true },
    })
    assert.equal(result.items.length, 1)
    assert.ok(!result.items[0].inspiration)
    assert.ok(!result.welcome)
    assert.equal((await host.read()).impact.starts, 0)
  } finally {
    await db.close()
  }
})

test('На первом экране предлагается открытый челлендж друга с достижимым сроком. После выхода приветствие не возвращается', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const guest = await participant(db, 'Даша')
    const other = await participant(db, 'Андрей')
    const first = await host.publish('Прогулка')
    await host.publish('Личный', false)
    const spec = {
      plan: { ...plan, date: day() },
      target: 2,
      rules: { onMiss: 'keep', end: day(1) },
      description: '',
    }
    const fixed = (await host.act({ type: 'draft', spec })).createdId!
    await host.act({ type: 'publishPublic', id: fixed, version: 1 })
    await other.publish('Новое')
    const before = await guest.act()
    assert.equal(before.welcome?.challengeId, fixed)
    assert.equal(before.publicChallenges.length, 3)
    assert.equal((await guest.act(undefined, 1)).welcome?.challengeId, first)
    await host.act({ type: 'withdrawPublic', id: fixed })
    assert.equal((await guest.act()).welcome?.challengeId, first)
    await host.social(follow(guest.id, false))
    assert.deepEqual((await guest.act()).welcome, {})
    await host.social(follow(guest.id))
    const joined = await guest.act({ type: 'joinPublic', challenge: first })
    assert.ok(!joined.welcome)
    const exit = await guest.act({
      type: 'setParticipation',
      id: joined.items[0].id,
      active: false,
      version: 1,
    })
    assert.ok(!exit.welcome)
    assert.ok(!JSON.stringify(exit).includes('Личный'))
  } finally {
    await db.close()
  }
})
