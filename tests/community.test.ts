import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, initialize, insert } from '../server/db.js'
import { AccessDenied, authorize, issue, login, revoke } from '../server/access.js'
import { community } from '../server/community.js'
import { execute, Invalid } from '../server/service.js'
import { EditConflict, type Invitation, type Plan, type Session } from '../shared/model.js'

const today = '2026-12-15'
const links = ['http://192.168.1.2:4317/']
const code = (invite: Invitation) => ({ token: new URL(invite.links[0]).hash.slice(8) })
const access = (user: Session) => authorize('Bearer ' + user.token, user.owner)
const follow = (target: string, following = true) => ({ type: 'follow', target, following })

const habit: Plan = {
  title: 'Читать перед сном',
  kind: 'habit',
  icon: 'book',
  area: 'learning',
  points: 6,
  date: '2026-12-13',
  days: [1, 2, 7],
  time: '23:45',
}

test('Публичный профиль показывает числа связей без чужих списков, имя и выбранный аватар', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const alice = await login(db, code(await issue(db, links, { name: 'Аня' })))
    const bob = await login(db, code(await issue(db, links, { name: 'Борис' })))
    const unclaimed = await issue(db, links, { name: 'Пока без входа' })
    const a = access(alice)
    const b = access(bob)
    for (const id of ['demo', '', unclaimed.profile.id, 'user-missing'])
      await assert.rejects(community(db, a, undefined, id), Invalid)
    const view = async () => await community(db, b, undefined, alice.owner)
    const empty = {
      id: alice.owner,
      name: 'Аня',
      friends: 1,
      following: 1,
      followers: 1,
      created: [],
      participating: [],
    }
    assert.deepEqual((await view()).profile, empty)
    assert.deepEqual(await community(db, a, undefined, alice.owner), {
      profile: empty,
      posts: [],
      people: [],
    })
    assert.equal((await community(db, a, undefined, 'personal')).profile?.name, 'Организатор')
    assert.equal((await community(db, a, undefined, 'personal')).profile?.friends, 2)
    const followed = await community(db, b, follow(alice.owner), alice.owner)
    assert.deepEqual(followed.profile, { ...empty, followers: 2 })
    assert.deepEqual(followed.people, [
      { id: alice.owner, name: 'Аня', following: true, followsYou: false },
    ])
    await community(db, a, follow(bob.owner))
    const rename = {
      type: 'rename',
      name: 'Аня',
      previous: 'Аня',
      avatar: { previous: null, value: 'sun' },
    }
    const key = '2'.repeat(32)
    assert.equal((await execute(db, today, a, rename, key)).avatar, 'sun')
    assert.equal((await execute(db, today, a, rename, key)).replayed, true)
    await assert.rejects(
      execute(db, today, a, { ...rename, avatar: { previous: null, value: 'plant' } }),
      EditConflict,
    )
    await assert.rejects(
      execute(db, today, a, { ...rename, avatar: { previous: 'sun', value: 'unknown' } }),
      Invalid,
    )
    await assert.rejects(execute(db, today, 'demo', { ...rename, previous: 'Олег' }), Invalid)
    const edited = await execute(db, today, a, { type: 'rename', name: 'Яна', previous: 'Аня' })
    assert.equal(edited.avatar, 'sun')
    await initialize(db, today)
    const visible = await view()
    assert.deepEqual(visible.profile, {
      ...empty,
      name: 'Яна',
      avatar: 'sun',
      friends: 2,
      following: 2,
      followers: 2,
    })
    assert.deepEqual(visible.profile, (await community(db, a, undefined, alice.owner)).profile)
    assert.deepEqual(visible.people, [
      { id: alice.owner, name: 'Яна', avatar: 'sun', following: true, followsYou: true },
    ])
    for (const hidden of [bob.owner, 'personal', unclaimed.profile.id, 'Олег', alice.token])
      assert.ok(!JSON.stringify(visible).includes(hidden))
    await execute(db, today, a, { ...rename, previous: 'Яна', avatar: { previous: 'sun', value: null } })
    assert.deepEqual((await community(db, b, follow(alice.owner, false), alice.owner)).profile, {
      ...empty,
      following: 2,
    })
  } finally {
    await db.close()
  }
})

test('Создание и участие в профиле относятся только к открытым челленджам. Вид владельца совпадает с публичным', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const alice = await login(db, code(await issue(db, links, { name: 'Лена' })))
    const bob = await login(db, code(await issue(db, links, { name: 'Лена' })))
    const a = access(alice)
    const b = access(bob)
    const view = async () => (await community(db, b, undefined, alice.owner)).profile!
    const author = { id: alice.owner, name: 'Лена' }
    const draft = (title: string) => ({
      type: 'draft',
      spec: { plan: { ...habit, title }, description: 'Правила', target: 3 },
    })
    const secret = (await execute(db, today, a, draft('Личный черновик'))).createdId!
    const local = (await execute(db, today, a, draft('Личная цель'))).createdId!
    await execute(db, today, a, { type: 'publish', id: local, version: 1 })
    await execute(db, today, a, { type: 'join', challenge: local })
    const own = (await execute(db, today, a, draft('Вместе читать'))).createdId!
    const shared = (await execute(db, today, 'personal', draft('Читать чаще'))).createdId!
    await execute(db, today, a, { type: 'publishPublic', id: own, version: 1 })
    await execute(db, today, 'personal', { type: 'publishPublic', id: shared, version: 1 })
    const mine = { id: own, plan: { title: 'Вместе читать', icon: 'book' }, author }
    const invitation = {
      id: shared,
      plan: { title: 'Читать чаще', icon: 'book' },
      author: { id: 'personal', name: 'Организатор' },
    }
    assert.deepEqual((await view()).created, [mine])
    assert.deepEqual((await view()).participating, [])
    await execute(db, today, a, { type: 'joinPublic', challenge: own })
    const joined = await execute(db, today, a, { type: 'joinPublic', challenge: shared })
    const item = joined.items.find((i) => i.challenge === shared)!
    const before = await view()
    assert.deepEqual(before.participating, [invitation, mine])
    assert.deepEqual(before, (await community(db, a, undefined, alice.owner)).profile)
    await execute(db, today, a, { type: 'mark', id: item.id, date: today, done: true })
    assert.deepEqual(await view(), before)
    const publicResponse = JSON.stringify(await community(db, b, undefined, alice.owner))
    for (const hidden of [
      secret,
      local,
      ...joined.items.map((i) => i.id),
      'Личная цель',
      'Личный черновик',
      today,
      habit.time,
      'days',
      'log',
      'points',
      'target',
      'time',
      'version',
    ])
      assert.ok(!publicResponse.includes(hidden), hidden)
    const toggle = { type: 'setParticipation', id: item.id, version: 1, active: false }
    await execute(db, today, a, toggle)
    assert.deepEqual((await view()).participating, [mine])
    await execute(db, today, a, { ...toggle, version: 2, active: true })
    assert.deepEqual(await view(), before)
    await execute(db, today, 'personal', { type: 'withdrawPublic', id: shared })
    assert.deepEqual((await view()).participating, [mine])
    await execute(db, today, a, { type: 'withdrawPublic', id: own })
    assert.deepEqual((await view()).participating, [])
    assert.deepEqual((await view()).created, [])
    assert.equal((await execute(db, today, a)).items.find((i) => i.id === item.id)!.log.length, 1)
  } finally {
    await db.close()
  }
})

test('Предпросмотр привязан к своей привычке и числу выполнений. Чужие данные, задачи и демо закрыты', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const user = await login(db, code(await issue(db, links, { name: 'Лена' })))
    const a = access(user)
    const id = await db.transaction((q) => insert(q, user.owner, habit))
    const share = { type: 'shareAchievement', id, version: 1, count: 1 }
    await assert.rejects(execute(db, today, a, share), Invalid)
    const mark = { type: 'mark', id, date: '2026-12-14', done: true }
    await execute(db, today, a, mark)
    await assert.rejects(execute(db, today, 'personal', share), Invalid)
    await assert.rejects(execute(db, today, a, { ...share, title: 'Подложное название' }), Invalid)
    await assert.rejects(execute(db, today, a, { ...share, count: 22 }), Invalid)
    const demo = (await execute(db, today, 'demo')).items.find(
      (item) => item.kind === 'habit' && item.log.length,
    )!
    await assert.rejects(
      execute(db, today, 'demo', { ...share, id: demo.id, count: demo.log.length }),
      Invalid,
    )
    const task = await db.transaction((q) => insert(q, user.owner, { ...habit, kind: 'task', days: [] }))
    await execute(db, today, a, { ...mark, id: task, date: habit.date })
    await assert.rejects(execute(db, today, a, { ...share, id: task }), Invalid)
    const challenge = await db.transaction((q) => insert(q, user.owner, habit, 'test-challenge'))
    await execute(db, today, a, { ...mark, id: challenge })
    await assert.rejects(execute(db, today, a, { ...share, id: challenge }), Invalid)
    await execute(db, today, a, {
      type: 'edit',
      id,
      version: 1,
      plan: { ...habit, title: 'Новое личное имя' },
    })
    await assert.rejects(execute(db, today, a, share), Invalid)
    const viewed = await community(db, 'personal', undefined, user.owner)
    assert.deepEqual(viewed.posts, [])
    assert.ok(!JSON.stringify(viewed).includes(habit.title))
    await execute(db, today, a, { type: 'archive', id, archived: true })
    await assert.rejects(execute(db, today, a, { ...share, version: 3 }), Invalid)
  } finally {
    await db.close()
  }
})

test('Запись отделена от личной истории, реакция одна, снятие записи защищено от повтора публикации', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const author = await login(db, code(await issue(db, links, { name: 'Лена' })))
    const reader = await login(db, code(await issue(db, links, { name: 'Юра' })))
    const a = access(author)
    const b = access(reader)
    const id = await db.transaction((q) => insert(q, author.owner, habit))
    const mark = { type: 'mark', id, date: '2026-12-14', done: true }
    await execute(db, today, a, mark)
    const share = { type: 'shareAchievement', id, version: 1, count: 1 }
    const key = 'c'.repeat(32)
    await execute(db, today, a, share, key)
    assert.equal((await execute(db, today, a, share, key)).replayed, true)
    await assert.rejects(execute(db, today, a, share, 'd'.repeat(32)), Invalid)
    await execute(db, today, a, {
      type: 'edit',
      id,
      version: 1,
      plan: { ...habit, title: 'Личная версия' },
    })
    await execute(db, today, a, { ...mark, date: today })
    await initialize(db, today)
    const own = (await community(db, a)).posts
    const [post] = own
    assert.notEqual(post.id, id)
    assert.deepEqual(own, [
      {
        id: post.id,
        author: author.owner,
        title: habit.title,
        icon: habit.icon,
        published: today,
        count: 1,
        totals: { heart: 0, fire: 0, clap: 0, strong: 0 },
        mine: null,
        starts: null,
      },
    ])
    assert.deepEqual((await community(db, 'personal')).posts, own)
    assert.deepEqual((await community(db, b)).posts, [])
    assert.deepEqual((await community(db, b, undefined, author.owner)).posts, own)
    assert.deepEqual((await community(db, b, follow(author.owner))).posts, own)
    const react = { type: 'react', post: post.id, reaction: 'heart' }
    const withdraw = { type: 'withdraw', post: post.id }
    await assert.rejects(community(db, a, react), Invalid)
    await assert.rejects(community(db, b, { ...react, reaction: 'unexpected' }), Invalid)
    await assert.rejects(community(db, b, withdraw), Invalid)
    await community(db, b, react)
    await community(db, b, react)
    const mine = (await community(db, b, { ...react, reaction: 'strong' })).posts[0]
    assert.equal(mine.mine, 'strong')
    assert.deepEqual(mine.totals, { heart: 0, fire: 0, clap: 0, strong: 1 })
    await community(db, 'personal', { ...react, reaction: 'strong' })
    const received = (await community(db, a)).posts[0]
    assert.equal(received.mine, null)
    assert.equal(received.totals.strong, 2)
    assert.ok(!JSON.stringify(received).includes(reader.owner))
    assert.equal((await community(db, b, { ...react, reaction: null })).posts[0].totals.strong, 1)
    assert.deepEqual((await community(db, b, follow(author.owner, false))).posts, [])
    await community(db, a, withdraw)
    await community(db, a, withdraw)
    await execute(db, today, a, share, key)
    assert.deepEqual((await community(db, b, undefined, author.owner)).posts, [])
    assert.deepEqual(await db.transaction((q) => q('SELECT * FROM yd_reactions')), [])
    await assert.rejects(community(db, b, react), Invalid)
    assert.equal((await execute(db, today, a)).items[0].log.length, 2)
  } finally {
    await db.close()
  }
})

test('Хочу так же. Только согласие и реальная отметка учитываются один раз и только у автора', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const author = await login(db, code(await issue(db, links, { name: 'Лена' })))
    const reader = await login(db, code(await issue(db, links, { name: 'Ира' })))
    const a = access(author)
    const b = access(reader)
    const id = await db.transaction((q) => insert(q, author.owner, habit))
    const mark = { type: 'mark', id, date: today, done: true }
    await execute(db, today, a, mark)
    await execute(db, today, a, { type: 'shareAchievement', id, version: 1, count: 1 })
    const [post] = (await community(db, a)).posts
    const check = async (starts: number | null) => {
      assert.deepEqual((await community(db, a)).posts, [{ ...post, starts }])
      assert.deepEqual((await community(db, a, undefined, author.owner)).posts, [post])
      assert.deepEqual((await community(db, b, undefined, author.owner)).posts, [post])
      assert.deepEqual((await community(db, 'personal')).posts, [post])
    }
    const source = { post: post.id, shareStart: false }
    const plan = { ...habit, title: 'Закрытый план', time: '10:25', days: [1, 2], points: 3 }
    const create = { type: 'create', plan, source }
    const key = 'f'.repeat(32)
    await assert.rejects(execute(db, today, a, create), Invalid)
    await assert.rejects(execute(db, today, 'demo', create), Invalid)
    await assert.rejects(
      execute(db, today, b, { ...create, plan: { ...plan, kind: 'task', days: [] } }),
      Invalid,
    )
    await assert.rejects(execute(db, today, b, { ...create, source: { post: post.id } }), Invalid)
    const created = await execute(db, today, b, create, key)
    const copy = created.items[0]
    assert.equal(copy.id, created.createdId)
    assert.notEqual(copy.id, id)
    assert.deepEqual(copy.inspiration, {
      ...source,
      version: 1,
      author: { id: author.owner, name: 'Лена' },
    })
    assert.deepEqual(copy.log, [])
    assert.equal(copy.challenge, null)
    assert.equal(copy.title, plan.title)
    assert.equal(copy.time, plan.time)
    assert.equal((await execute(db, today, b, create, key)).createdId, copy.id)
    await assert.rejects(
      execute(db, today, b, { ...create, source: { ...source, post: post.id.toUpperCase() } }),
      EditConflict,
    )
    const toggle = { type: 'setStartSharing', id: copy.id, shareStart: true, version: 1 }
    await assert.rejects(execute(db, today, a, toggle), Invalid)
    await assert.rejects(execute(db, today, a, { ...toggle, id }), Invalid)
    const first = { ...mark, id: copy.id }
    assert.equal((await execute(db, today, b, first)).markDelta, 3)
    await check(null)
    await execute(db, today, b, toggle)
    await check(1)
    await execute(db, today, b, { ...first, done: false })
    await check(null)
    await execute(db, today, b, first)
    await execute(db, today, b, { ...first, date: '2026-12-14' })
    await execute(db, today, b, {
      type: 'edit',
      id: copy.id,
      version: 1,
      plan: { ...plan, title: 'Своё название' },
    })
    await initialize(db, today)
    await check(1)
    const optedIn = { ...create, source: { ...source, shareStart: true } }
    const other = await execute(db, today, 'personal', optedIn)
    await check(1)
    await execute(db, today, 'personal', { ...mark, id: other.createdId })
    await check(2)
    await execute(db, today, b, { type: 'archive', id: copy.id, archived: true })
    await execute(db, today, b, { ...toggle, shareStart: false, version: 2 })
    await assert.rejects(execute(db, today, b, toggle), EditConflict)
    await check(1)
    await execute(db, today, a, { type: 'rename', previous: 'Лена', name: 'Елена' })
    assert.equal((await execute(db, today, b)).items[0].inspiration?.author.name, 'Елена')
    await community(db, a, { type: 'withdraw', post: post.id })
    const after = await execute(db, today, b, create, key)
    assert.equal(after.replayed, true)
    assert.equal(after.items.length, 1)
    assert.equal(after.items[0].inspiration, undefined)
    assert.equal(after.items[0].title, 'Своё название')
    assert.equal(after.items[0].log.length, 2)
    await assert.rejects(execute(db, today, b, optedIn, key), (e: unknown) => {
      assert.ok(e instanceof EditConflict)
      assert.equal(e.current.createdId, copy.id)
      assert.deepEqual(e.current.items, after.items)
      return true
    })
    assert.equal((await execute(db, today, a)).items[0].title, habit.title)
    await assert.rejects(execute(db, today, b, toggle), Invalid)
    // A form already open at the moment of withdrawal can still save privately.
    const late = await execute(db, today, b, optedIn)
    assert.equal(late.items[1].inspiration, undefined)
    assert.deepEqual(await db.transaction((q) => q('SELECT * FROM yd_inspirations')), [])
  } finally {
    await db.close()
  }
})

test('Друзья появляются при активации. Повторный вход и обновление базы сохраняют отписку', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const invitation = await issue(db, links, { name: 'Лена' })
    const hidden = await issue(db, links, { name: 'Нет входа' })
    assert.deepEqual((await community(db, 'personal')).people, [])
    await assert.rejects(community(db, 'personal', follow(hidden.profile.id)), Invalid)
    const lena = await login(db, code(invitation))
    const a = access(lena)
    const owner = { id: 'personal', name: 'Организатор', following: true, followsYou: true }
    assert.deepEqual((await community(db, a)).people, [owner])
    assert.deepEqual((await community(db, 'personal')).people, [
      { ...invitation.profile, following: true, followsYou: true },
    ])
    await community(db, a, follow('personal', false))
    await initialize(db, today)
    const again = await login(db, code(await issue(db, links, { owner: lena.owner })))
    assert.deepEqual((await community(db, access(again))).people, [{ ...owner, following: false }])
    assert.deepEqual((await community(db, 'personal')).people, [
      { ...invitation.profile, following: true, followsYou: false },
    ])
  } finally {
    await db.close()
  }
})

test('Подписки двух тёзок независимы. В сообществе нет личных дел или чужих прав', async () => {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    const a = await login(db, code(await issue(db, links, { name: 'Аня' })))
    const b = await login(db, code(await issue(db, links, { name: 'Аня' })))
    await db.transaction((q) =>
      insert(q, b.owner, {
        kind: 'habit',
        title: 'Личная заметка',
        date: today,
        time: '12:00',
        days: [2],
        icon: 'sport',
        area: 'health',
        points: 6,
      }),
    )
    const read = async (viewer: Session, other: Session) => {
      const state = await community(db, access(viewer))
      assert.ok(!JSON.stringify(state).includes('Личная заметка'))
      return state.people.find((p) => p.id === other.owner)
    }
    await assert.rejects(community(db, access(a), follow('demo')), Invalid)
    await assert.rejects(community(db, access(a), follow(a.owner)), Invalid)
    await assert.rejects(community(db, access(a), { ...follow(b.owner), owner: b.owner }), Invalid)
    await assert.rejects(
      community(db, authorize('Bearer ' + a.token, b.owner), follow('personal', false)),
      Invalid,
    )
    const person = { id: b.owner, name: 'Аня', following: false, followsYou: false }
    assert.deepEqual(await read(a, b), person)
    for (let i = 0; i < 2; i++) await community(db, access(a), follow(b.owner))
    assert.deepEqual(await read(a, b), { ...person, following: true })
    assert.deepEqual(await read(b, a), { ...person, id: a.owner, followsYou: true })
    await community(db, access(b), follow(a.owner))
    assert.deepEqual(await read(a, b), { ...person, following: true, followsYou: true })
    await db.transaction((q) => revoke(q, 'Bearer ' + a.token))
    await assert.rejects(community(db, access(a)), AccessDenied)
    await assert.rejects(community(db, access(a), follow(b.owner, false)), AccessDenied)
    assert.deepEqual(await read(b, a), { ...person, id: a.owner, following: true, followsYou: true })
  } finally {
    await db.close()
  }
})
