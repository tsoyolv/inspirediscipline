import { HeartHandshake, Undo2 } from 'lucide-react'
import { gratitudeText } from '../shared/community.js'
import type { Gratitude } from '../shared/model.js'
import { shortId } from './session.js'
import './gratitude.css'

export function ThankAuthor({
  result,
  busy,
  review,
}: {
  result: Gratitude
  busy: boolean
  review: () => void
}) {
  return (
    <div className="thanks-card">
      <strong>
        <HeartHandshake size={20} />
        {result.sent ? 'Благодарность отправлена' : 'Неделя с первого шага'}
      </strong>
      <p>
        {result.sent
          ? 'Автор видит благодарность без вашего имени.'
          : 'Вы продолжаете своё дело. Можно сказать спасибо за пример.'}
      </p>
      <button className="text-button" onClick={review} disabled={busy} aria-haspopup="dialog">
        {result.sent ? 'Посмотреть благодарность' : 'Поблагодарить автора'}
      </button>
    </div>
  )
}

export function ThanksPreview({
  version,
  current,
  uncertain,
  change,
  back,
}: {
  version: number
  current?: Gratitude
  uncertain: boolean
  change: () => void
  back: () => void
}) {
  if (!current || current.version !== version) {
    const message = current?.sent
      ? 'Благодарность уже отправлена.'
      : current
        ? 'Благодарность уже убрана.'
        : 'Благодарность недоступна. Личная привычка осталась у вас.'
    return (
      <div className="stack">
        <p role="status">{message}</p>
        <button className="secondary" onClick={back}>
          К привычке
        </button>
      </div>
    )
  }
  const { author, title, sent } = current
  return (
    <div className="stack thanks-preview">
      <div>
        <small>Автор записи · {author.id === 'personal' ? 'Владелец Mac' : shortId(author.id)}</small>
        <h3>{author.name}</h3>
        <p>«{title}»</p>
      </div>
      <div className="thanks-card">
        <strong>
          <HeartHandshake size={20} /> {sent ? 'Что видит автор' : 'Что увидит автор'}
        </strong>
        <p>{gratitudeText}</p>
      </div>
      <p>
        Только автор видит эту фразу и общее число благодарностей. Имя, даты и ваши отметки скрыты. В
        небольшом кругу можно догадаться, кто это.
      </p>
      {uncertain ? (
        <p>Изменение могло сохраниться. Повторите запрос или проверьте привычку после обновления.</p>
      ) : (
        <>
          <small>
            {sent
              ? 'Можно убрать благодарность у автора. Настройка учёта старта и ваша привычка сохранятся.'
              : 'Учёт старта не изменится. Благодарность можно убрать в этой привычке.'}
          </small>
          <button className={sent ? 'secondary' : 'primary'} onClick={change}>
            {sent ? (
              <>
                <Undo2 size={18} /> Убрать благодарность
              </>
            ) : (
              <>
                <HeartHandshake size={18} /> Отправить благодарность
              </>
            )}
          </button>
          <button className="text-button muted" onClick={back}>
            {sent ? 'К привычке' : 'Отмена'}
          </button>
        </>
      )}
    </div>
  )
}

export function ReceivedThanks({ count }: { count: number }) {
  return (
    <div className="thanks-card">
      <strong>
        <HeartHandshake size={19} /> Благодарностей за пример · {count}
      </strong>
      <p>«{gratitudeText}»</p>
      <small>Видно только вам</small>
    </div>
  )
}
