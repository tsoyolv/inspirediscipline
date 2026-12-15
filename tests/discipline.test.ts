import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connect, initialize } from '../server/db.js'
import { discipline } from '../server/discipline.js'
import { Invalid } from '../server/service.js'
import { standings } from '../shared/discipline.js'
import { catalog } from '../shared/model.js'
import { day, participant, plan } from './discipline-fixture.js'

const optIn = { visible: true, version: 1 }

test('Переход со старой схемы сохраняет участников и скрывает их рейтинг', async () => {
  const db = await connect('memory://')
  try {
    await db.transaction(async (q) => {
      await q('CREATE TABLE yd_profiles (id text PRIMARY KEY, name text NOT NULL)')
      await q(
        "CREATE TABLE yd_members (owner text PRIMARY KEY REFERENCES yd_profiles CHECK (owner <> 'demo'))",
      )
      await q("INSERT INTO yd_profiles VALUES ('personal', 'Оля'), ('old-member', 'Павел')")
      await q('INSERT INTO yd_members SELECT id FROM yd_profiles')
    })
    await initialize(db, day())
    const host = await participant(db)
    assert.deepEqual((await host.read()).me, {
      id: 'personal',
      name: 'Оля',
      days: 0,
      visible: false,
      version: 1,
    })
    const members = await db.transaction((q) =>
      q('SELECT owner,rank_visible,rank_version FROM yd_members ORDER BY owner'),
    )
    assert.deepEqual(members, [
      { owner: 'old-member', rank_visible: false, rank_version: 1 },
      { owner: 'personal', rank_visible: false, rank_version: 1 },
    ])
    const other = await participant(db, 'Даша')
    await host.read(optIn)
    assert.deepEqual((await other.read()).people, [])
    const id = await host.join(await other.publish())
    await host.mark(id)
    assert.equal((await other.read()).people[0].days, 1)
    await host.mark(id, 0, false)
    assert.deepEqual((await other.read()).people, [])
    assert.equal((await host.read()).me.visible, true)
  } finally {
    await db.close()
  }
})

test('Один день в десяти челленджах уступает регулярной практике. Равное число дней даёт одно место', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const anna = await participant(db, 'Анна')
    const boris = await participant(db, 'Борис')
    const vera = await participant(db, 'Вера')
    const shared = await host.publish()
    const b = await boris.join(shared)
    const v = await vera.join(shared)
    for (const n of [-2, -1, 0]) {
      await boris.mark(b, n)
      await vera.mark(v, n)
    }
    for (let n = 0; n < 10; n++) {
      const id = n === 0 ? shared : await host.publish('Прогулка ' + n)
      await anna.mark(await anna.join(id))
    }
    assert.equal((await anna.read()).me.days, 1)
    assert.deepEqual((await host.read()).people, [])
    await anna.read(optIn)
    await boris.read(optIn)
    await vera.read(optIn)
    const global = await host.read()
    const order = standings(global, 'everyone').map((p) => [p.name, p.days, p.place])
    assert.deepEqual(order, [
      ['Борис', 3, 1],
      ['Вера', 3, 1],
      ['Анна', 1, 3],
    ])
    assert.deepEqual(standings(global, 'friends'), standings(global, 'everyone'))
    assert.equal(global.impact.participants, 3)
    assert.deepEqual(
      standings(await anna.read(), 'friends').map((p) => p.id),
      [anna.id],
    )
    const follow = (target: string, following = true) => ({ type: 'follow', target, following })
    await boris.social(follow(anna.id))
    assert.equal(standings(await anna.read(), 'friends').length, 1)
    await anna.social(follow(boris.id))
    assert.deepEqual(
      standings(await anna.read(), 'friends').map((p) => [p.id, p.place]),
      [
        [boris.id, 1],
        [anna.id, 2],
      ],
    )
    await anna.social(follow(boris.id, false))
    assert.equal(standings(await anna.read(), 'friends').length, 1)
    assert.equal(standings(await anna.read(), 'everyone').length, 3)
  } finally {
    await db.close()
  }
})

test('Рейтинг скрыт до согласия. Повтор и устаревшие настройки не могут отменить более поздний выход', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const a = await participant(db, 'Лена')
    const other = await participant(db, 'Вера')
    const challenge = await host.publish('Челлендж друга')
    const item = await a.join(challenge)
    await a.mark(item, -1)
    assert.deepEqual((await a.read()).me, {
      id: a.id,
      name: 'Лена',
      days: 1,
      visible: false,
      version: 1,
    })
    assert.equal((await a.read()).from, day(-27))
    assert.deepEqual((await host.read()).people, [])
    for (const input of [
      null,
      {},
      { visible: true },
      { ...optIn, member: other.id },
      { ...optIn, days: 10 },
      { ...optIn, version: 0 },
    ])
      await assert.rejects(a.read(input), Invalid)
    await assert.rejects(
      discipline(db, day(), async () => 'demo'),
      Invalid,
    )
    const enabled = await a.read(optIn)
    assert.equal(enabled.me.version, 2)
    assert.deepEqual(await a.read(optIn), enabled)
    await initialize(db, day())
    assert.deepEqual(await a.read(), enabled)
    const publicView = await other.read()
    assert.deepEqual(publicView.people, [{ id: a.id, name: 'Лена', friend: false, days: 1 }])
    for (const secret of [
      item,
      challenge,
      'Челлендж друга',
      day(-1),
      plan.time,
      'points',
      'entries',
      'logged',
      'rank_version',
    ])
      assert.ok(!JSON.stringify(publicView).includes(secret), secret)
    assert.equal((await other.read(optIn)).me.days, 0)
    assert.equal((await host.read()).people.length, 1)
    const hide = { visible: false, version: 2 }
    const hidden = await a.read(hide)
    assert.equal(hidden.me.days, 1)
    assert.equal(hidden.me.visible, false)
    assert.deepEqual(await a.read(hide), hidden)
    await assert.rejects(a.read(optIn), Invalid)
    assert.deepEqual((await host.read()).people, [])
    assert.deepEqual((await other.read()).people, [])
    assert.equal((await a.act()).items[0].log.length, 1)
    assert.ok(!JSON.stringify(await other.social(undefined, a.id)).includes('rank'))
  } finally {
    await db.close()
  }
})

test('Только чужие общие челленджи за последние 28 дней. Выход, возврат, исправление и снятие учитываются сразу', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const host = await participant(db)
    const a = await participant(db, 'Лена')
    const own = await a.publish()
    await a.mark(await a.join(own), -8)
    const local = await a.publish('Личное', false)
    await a.mark(await a.join(local, false), -7)
    await a.mark(await a.join(catalog[0].id, false), -6)
    await a.mark((await a.act({ type: 'create', plan })).createdId!, -5)
    const task = { ...plan, kind: 'task', days: [], date: day(-4) }
    await a.mark((await a.act({ type: 'create', plan: task })).createdId!, -4)
    assert.equal((await a.read(optIn)).me.days, 0)
    assert.equal((await a.read()).impact.participants, 0)
    const challenge = await host.publish()
    const id = await a.join(challenge)
    for (const n of [-28, -27, -1, 0]) await a.mark(id, n)
    assert.equal((await a.read()).me.days, 3)
    assert.equal((await a.read(undefined, 1)).me.days, 2)
    assert.equal((await a.read(undefined, 28)).me.days, 0)
    assert.equal((await a.read(undefined, -1)).me.days, 3)
    await a.mark(id, -1, false)
    assert.equal((await host.read()).people[0].days, 2)
    const leave = { type: 'setParticipation', id, version: 1, active: false }
    await a.act(leave)
    assert.deepEqual((await host.read()).people, [])
    assert.equal((await host.read()).impact.participants, 0)
    await a.act({ ...leave, active: true, version: 2 })
    assert.equal((await host.read()).people[0].days, 2)
    await host.act({ type: 'withdrawPublic', id: challenge })
    assert.equal((await a.read()).me.days, 0)
    assert.equal((await host.read()).impact.participants, 0)
    assert.equal((await a.act()).items.find((i) => i.id === id)!.log.length, 3)
  } finally {
    await db.close()
  }
})

test('Автор видит лишь подтверждённые старты по своим записям. Удаление, отмена и отзыв согласия пересчитывают итог', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, day())
    const writer = await participant(db)
    const reader = await participant(db, 'Друг')
    const habit = (await writer.act({ type: 'create', plan })).createdId!
    await writer.mark(habit)
    await writer.act({ type: 'shareAchievement', id: habit, count: 1, version: 1 })
    const post = (await writer.social()).posts[0].id
    const id = (await reader.act({ type: 'create', plan, source: { post, shareStart: false } }))
      .createdId!
    await reader.mark(id)
    await reader.social({ type: 'react', post, reaction: 'heart' })
    assert.deepEqual((await writer.read()).impact, {
      starts: 0,
      thanks: 0,
      participants: 0,
      reactions: 1,
    })
    const consent = { type: 'setStartSharing', id, shareStart: true, version: 1 }
    await reader.act(consent)
    await reader.mark(id, -1)
    await reader.social({ type: 'react', post, reaction: 'fire' })
    const data = await writer.read()
    assert.deepEqual(data.impact, { starts: 1, thanks: 0, participants: 0, reactions: 1 })
    assert.ok(!JSON.stringify(data).includes(reader.id))
    assert.deepEqual((await reader.read()).impact, {
      starts: 0,
      thanks: 0,
      participants: 0,
      reactions: 0,
    })
    await reader.act({ ...consent, shareStart: false, version: 2 })
    assert.equal((await writer.read()).impact.starts, 0)
    await reader.act({ ...consent, version: 3 })
    await reader.mark(id, 0, false)
    await reader.mark(id, -1, false)
    assert.equal((await writer.read()).impact.starts, 0)
    await reader.mark(id)
    await writer.social({ type: 'withdraw', post })
    assert.deepEqual((await writer.read()).impact, {
      starts: 0,
      thanks: 0,
      participants: 0,
      reactions: 0,
    })
  } finally {
    await db.close()
  }
})
