import { randomUUID } from 'node:crypto'
import { reactionKeys } from '../shared/community.js'
import { avatars, daily, shift, type Account, type ChallengeRules, type Plan } from '../shared/model.js'
import { connect, initialize, insert, type Query } from './db.js'

// Each person's first public result is a snapshot of a private habit.
type Person = [
  name: string,
  habit: string,
  icon: Plan['icon'],
  area: Plan['area'],
  total: number,
  daysAgo: number,
]
const people: Person[] = [
  ['Алиса Волкова', 'Записать три радости дня', 'pencil', 'learning', 14, 10],
  ['Вера Орлова', 'Ходить пешком до работы', 'walk', 'health', 20, 9],
  ['Илья Миронов', 'Десять минут на гитаре', 'music', 'learning', 30, 0],
  ['Нина Лебедева', 'Учить по пять новых слов', 'book', 'learning', 12, 1],
  ['Тимур Беляев', 'Встречать рассвет на улице', 'sun', 'health', 5, 2],
  ['Соня Левина', 'Рисовать в скетчбуке', 'pencil', 'learning', 21, 0],
  ['Максим Громов', 'Плавать до завтрака', 'sport', 'health', 8, 3],
  ['Лена Котова', 'Читать детям вслух', 'book', 'people', 15, 2],
  ['Данил Ветров', 'Ездить на работу на велосипеде', 'bike', 'health', 9, 6],
  ['Зоя Власова', 'Слушать подкаст на испанском', 'music', 'learning', 7, 4],
  ['Кирилл Осин', 'Планировать завтра с вечера', 'goal', 'work', 25, 1],
  ['Лиза Маркова', 'Ухаживать за растениями', 'plant', 'health', 21, 3],
  ['Артур Карпов', 'Разбирать по одной фотографии', 'pencil', 'learning', 10, 5],
  ['Даша Ким', 'Готовить обед дома', 'apple', 'health', 6, 0],
  ['Глеб Рощин', 'Делать паузу между встречами', 'coffee', 'work', 18, 3],
  ['Аня Морозова', 'Писать друзьям первой', 'heart', 'people', 5, 4],
  ['Юра Серов', 'Разминаться после пробуждения', 'sport', 'health', 21, 2],
  ['Оля Жукова', 'Откладывать телефон за ужином', 'phone', 'people', 7, 1],
  ['Марк Сафин', 'Пить воду после пробуждения', 'water', 'health', 14, 2],
  ['Полина Тихонова', 'Гулять с собакой в парке', 'walk', 'health', 10, 1],
]

type Example = {
  author: number
  title: string
  description: string
  icon: Plan['icon']
  area: Plan['area']
  time: string
  target: number
  rules?: ChallengeRules
  // Person index -> number of marks. A single mark left lets the reader try a finish.
  marks: Record<number, number>
}

function examples(today: string): Example[] {
  return [
    {
      author: 0,
      title: '10 страниц перед сном',
      icon: 'book',
      area: 'learning',
      time: '21:30',
      target: 21,
      description:
        'Выберите книгу, которую давно откладывали. Каждый вечер читайте хотя бы десять страниц.',
      marks: { 1: 9, 3: 16, 5: 12, 8: 3, 10: 13, 11: 19, 16: 7, 19: 4 },
    },
    {
      author: 1,
      title: 'Прогулка после обеда',
      icon: 'walk',
      area: 'health',
      time: '13:00',
      target: 14,
      description:
        'Выйдите на улицу хотя бы на 15 минут. Можно позвать коллегу или пройтись в одиночку.',
      marks: { 0: 8, 1: 11, 2: 10, 4: 6, 6: 3, 7: 14, 12: 2, 14: 13, 15: 5, 18: 7 },
    },
    {
      author: 2,
      title: 'Завтрак без экрана',
      icon: 'coffee',
      area: 'health',
      time: '08:30',
      target: 7,
      description: 'Оставьте телефон в другой комнате до конца завтрака. Отметьте семь таких утр.',
      marks: { 0: 6, 1: 5, 3: 3, 8: 6, 9: 2, 13: 4, 17: 7, 19: 2 },
    },
    {
      author: 7,
      title: 'Неделя добрых слов',
      icon: 'heart',
      area: 'people',
      time: '19:00',
      target: 7,
      description: 'Каждый день благодарите одного человека за что-то конкретное.',
      rules: { onMiss: 'keep', end: shift(today, 10) },
      marks: { 4: 3, 5: 6, 6: 5, 10: 2, 11: 5, 15: 3, 16: 7, 17: 3, 18: 4 },
    },
    {
      author: 10,
      title: '25 минут без уведомлений',
      icon: 'work',
      area: 'work',
      time: '10:00',
      target: 14,
      description:
        'Выберите одно важное дело и поставьте таймер на 25 минут. За пропуск отступаем на один шаг.',
      rules: { onMiss: 'stepBack' },
      marks: { 2: 6, 3: 5, 4: 8, 7: 6, 9: 12, 12: 8, 13: 11, 14: 9, 18: 3 },
    },
    {
      author: 12,
      title: 'Приготовить новое блюдо',
      icon: 'apple',
      area: 'health',
      time: '18:30',
      target: 1,
      description: 'Выберите незнакомый рецепт и приготовьте по нему ужин. Одного раза достаточно.',
      marks: { 0: 1, 2: 1, 6: 1, 8: 1, 11: 1, 16: 1 },
    },
    {
      author: 3,
      title: 'Увидеть город иначе',
      icon: 'sun',
      area: 'learning',
      time: '17:00',
      target: 3,
      description: 'Три прогулки с разными заданиями. Выполняйте по одному в день.',
      rules: {
        onMiss: 'keep',
        stages: [
          'Найдите незнакомую улицу',
          'Зарисуйте деталь старого дома',
          'Покажите любимое место другу',
        ],
      },
      marks: { 0: 1, 5: 2, 9: 1, 12: 3, 13: 2, 15: 1, 19: 2 },
    },
    {
      author: 19,
      title: 'Позвонить старому другу',
      icon: 'phone',
      area: 'people',
      time: '19:30',
      target: 1,
      description: 'Вспомните, с кем давно не говорили. Позвоните и узнайте, как у друга дела.',
      marks: { 3: 1, 6: 1, 7: 1, 14: 1, 17: 1 },
    },
  ]
}

// No external database handle or path is accepted, even when DATABASE_URL is set.
export async function createSocialDemo(today: string) {
  const db = await connect('memory://')
  try {
    await initialize(db, today)
    await db.transaction((q) => populate(q, today))
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}

async function populate(q: Query, today: string) {
  const ids = people.map((_, i): Account => (i ? `user-${randomUUID()}` : 'personal'))
  for (const [i, [name]] of people.entries()) {
    await q(
      `INSERT INTO yd_profiles (id,name,avatar) VALUES ($1,$2,$3)
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, avatar=EXCLUDED.avatar`,
      [ids[i], name, avatars[i % avatars.length]],
    )
    await q(
      `INSERT INTO yd_members (owner,rank_visible) VALUES ($1,true)
      ON CONFLICT (owner) DO UPDATE SET rank_visible=true`,
      [ids[i]],
    )
  }
  for (const [i, id] of ids.entries()) {
    // Six mutual friends, then a few one-way follows.
    const offsets = [-3, -2, -1, 1, 2, 3, 5, ...(i % 3 ? [7] : [])]
    const follows = offsets.map((n) => ids[(i + n + ids.length) % ids.length])
    await q('INSERT INTO yd_follows (follower,followed) SELECT $1,unnest($2::text[])', [id, follows])
  }
  await q('INSERT INTO yd_support (id,asker,friend,day) VALUES ($1,$2,$3,$4)', [
    randomUUID(),
    ids[2],
    ids[1],
    today,
  ])

  // Store the history itself. Progress, rank and influence use the regular queries.
  const day = (ago: number) => shift(today, -ago)
  async function log(
    person: number,
    plan: Plan,
    ages: number[],
    challenge?: { id: string; spec: Example },
  ) {
    const item = await insert(q, ids[person], plan, challenge?.id, challenge?.spec.target)
    await q(
      `INSERT INTO yd_entries (item,day,points,area,stage)
      SELECT $1,$2::date-age,$3,$4,CASE WHEN $5 THEN n::smallint END
      FROM unnest($6::int[]) WITH ORDINALITY AS history(age,n)`,
      [item, today, plan.points, plan.area, !!challenge?.spec.rules?.stages, ages],
    )
    return item
  }
  const sequence = (count: number, last: number) =>
    Array.from({ length: count }, (_, i) => last + count - i - 1)
  const posts = people.map(([, title, icon, area, total, ago], person) => {
    const ages = sequence(total, ago)
    for (let d = ago - 1; d > 0; d--) if ((d + person) % 4) ages.push(d)
    const plan: Plan = {
      title,
      icon,
      area,
      points: 3,
      kind: 'habit',
      days: daily,
      time: '',
      date: day(ages[0]),
    }
    return { id: randomUUID(), person, plan, ages, total, ago }
  })
  for (const { id, person, plan, ages, total, ago } of [...posts].sort((a, b) => b.ago - a.ago)) {
    const item = await log(person, plan, ages)
    await q(
      'INSERT INTO yd_posts (id,author,item,total,title,icon,published) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, ids[person], item, total, plan.title, plan.icon, day(ago)],
    )
    for (let n = 1; n <= 2 + (person % 5); n++) {
      const reader = ids[(person + n) % ids.length]
      await q('INSERT INTO yd_reactions (post,member,kind) VALUES ($1,$2,$3)', [
        id,
        reader,
        reactionKeys[(n + person) % reactionKeys.length],
      ])
    }
  }
  for (const [author, reader, ago, thanked] of [
    [0, 1, 9, true],
    [0, 3, 4, false],
    [1, 0, 8, false],
  ] as const) {
    const post = posts[author]
    const item = await log(reader, { ...post.plan, date: day(ago) }, sequence(ago, 1))
    await q(
      `INSERT INTO yd_inspirations (item,post,member,share_start,adopted_on,thanked)
      VALUES ($1,$2,$3,true,$4,$5)`,
      [item, post.id, ids[reader], day(ago), thanked],
    )
  }

  for (const spec of examples(today)) {
    const { title, icon, area, time, target, description, rules, author, marks } = spec
    const id = randomUUID()
    const plan: Plan = {
      title,
      icon,
      area,
      time,
      points: 6,
      date: day(24),
      kind: target === 1 ? 'task' : 'habit',
      days: target === 1 ? [] : daily,
    }
    await q(
      `INSERT INTO yd_challenges (id,owner,plan,description,target,published,audience,rules,version)
      VALUES ($1,$2,$3,$4,$5,true,'public',$6,2)`,
      [
        id,
        ids[author],
        JSON.stringify(plan),
        description,
        target,
        JSON.stringify(rules ?? { onMiss: 'keep' }),
      ],
    )
    for (const [index, count] of Object.entries(marks)) {
      const person = Number(index)
      const last = target === 1 ? 2 + (person % 5) : person > 1 && (person + author) % 3 === 0 ? 0 : 1
      const ages = sequence(count, last).map((age, n) => age + (count > 5 && n < 3 ? 1 : 0))
      await log(person, { ...plan, date: day(ages[0]) }, ages, { id, spec })
    }
  }
}
