import { ChevronRight, LockKeyhole, Plus, Sprout, Trophy, UsersRound } from 'lucide-react'
import type { Idea } from '../shared/community.js'
import type { Account, Plan, PublicChallenge, Welcome } from '../shared/model.js'
import { Avatar, completionText, Icon } from './ui.js'
import './welcome.css'

export type WelcomeActions = {
  add: (kind: Plan['kind']) => void
  feed: () => void
  explore: () => void
  visit: (id: Account, source: HTMLButtonElement) => void
  openIdea: (idea: Idea) => void
  showChallenge: (id: string, source: HTMLButtonElement) => void
}

export function WelcomePlan({ add }: Pick<WelcomeActions, 'add'>) {
  return (
    <div className="welcome-plan">
      <h2>Пока нет дел</h2>
      <p>Привычки и задачи видите только вы.</p>
      <div className="welcome-actions">
        <button className="primary" aria-label="Добавить привычку" onClick={() => add('habit')}>
          <Plus size={18} /> Привычка
        </button>
        <button className="secondary" aria-label="Добавить задачу" onClick={() => add('task')}>
          <Plus size={18} /> Задача
        </button>
      </div>
    </div>
  )
}

export function WelcomeHeader({ name }: { name: string }) {
  return (
    <section className="hero welcome-header">
      <div className="hero-copy">
        <span className="hero-label">
          <LockKeyhole size={15} /> Личный план
        </span>
        <h2>
          {name === 'Мой профиль' || name.length > 18 ? 'С чего начать?' : 'Привет, ' + name + '!'}
        </h2>
      </div>
    </section>
  )
}

export function WelcomeCommunity({
  welcome,
  owner,
  challenges,
  actions,
}: {
  welcome: Welcome
  owner: boolean
  challenges: PublicChallenge[]
  actions: WelcomeActions
}) {
  const { inviter, example } = welcome
  const challenge = challenges.find((c) => c.id === welcome.challengeId)
  return (
    <section className="card welcome-community" aria-label="Начать вместе">
      <div className="split">
        <h2>Сообщество</h2>
        <button className="text-button" onClick={actions.feed}>
          <UsersRound size={18} /> Открыть ленту <ChevronRight size={16} />
        </button>
      </div>
      {inviter && (
        <button
          className="welcome-friend left"
          id={'inviter-' + inviter.id}
          onClick={(event) => actions.visit(inviter.id, event.currentTarget)}
          aria-label={'Профиль · ' + inviter.name}
          aria-describedby="welcome-inviter welcome-friendship"
        >
          <Avatar name={inviter.name} avatar={inviter.avatar} />
          <span className="grow">
            <small id="welcome-inviter">Кто вас пригласил</small>
            <strong>
              <bdi>{inviter.name}</bdi>
            </strong>
            <small id="welcome-friendship">Владелец Mac · Вы уже друзья</small>
          </span>
          <ChevronRight size={18} />
        </button>
      )}
      <p>
        Всем видны ваше имя, аватар и {owner ? 'пометка «Владелец Mac»' : 'номер профиля'}. Вы решаете,
        чем поделиться.
      </p>
      {example && (
        <article className="welcome-example" aria-label="Пример друга">
          <div className="welcome-title">
            <Icon name={example.icon} />
            <div className="grow">
              <small>
                {example.author.name} · {completionText(example.count)}
              </small>
              <h3>{example.title}</h3>
            </div>
          </div>
          <button
            className="secondary"
            onClick={() =>
              actions.openIdea({
                id: example.id,
                title: example.title,
                icon: example.icon,
                authorName: example.author.name,
              })
            }
          >
            <Sprout size={18} /> Хочу так же
          </button>
        </article>
      )}
      {challenge && (
        <article className="welcome-example" aria-label="Челлендж друга">
          <div className="welcome-title">
            <Icon name={challenge.plan.icon} />
            <div className="grow">
              <small>Челлендж · {challenge.author.name}</small>
              <h3>{challenge.plan.title}</h3>
            </div>
          </div>
          <button
            className="secondary"
            id={'suggestion-' + challenge.id}
            onClick={(event) => actions.showChallenge(challenge.id, event.currentTarget)}
          >
            Условия и участники <ChevronRight size={16} />
          </button>
        </article>
      )}
      <button className={challenge ? 'text-button' : 'secondary'} onClick={actions.explore}>
        <Trophy size={18} /> {challenge ? 'Все общие челленджи' : 'Найти общий челлендж'}
      </button>
    </section>
  )
}
