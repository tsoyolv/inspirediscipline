import { Activity, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { ChevronDown, QrCode, UserPlus } from 'lucide-react'
import type { Invitation, Profile, Session } from '../shared/model.js'
import { requestId } from './api.js'
import {
  notifySignOut,
  shortId,
  readPhoneLink,
  storedSession,
  storeSession,
  watchForeground,
  watchSignOut,
  type TabSession,
} from './session.js'

type Directory = { profiles: Profile[]; available: boolean; active: string[] }

class OfflineError extends Error {}

async function call<T>(path: string, body?: object, token?: string): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const headers: Record<string, string> = {}
    if (body) headers['Content-Type'] = 'application/json'
    if (token) headers.authorization = 'Bearer ' + token
    const response = await fetch('/api/' + path, {
      signal: controller.signal,
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Попробуйте ещё раз.')
    return result
  } catch (e) {
    if (e instanceof TypeError || e instanceof DOMException || e instanceof SyntaxError)
      throw new OfflineError('Нет связи с Mac. Проверьте Wi-Fi и повторите попытку.')
    throw e
  } finally {
    clearTimeout(timer)
  }
}

export function Phone() {
  const [directory, setDirectory] = useState<Directory>()
  const [choice, choose] = useState('personal')
  const [name, setName] = useState('')
  const pending = useRef<{ name: string; creationId: string } | null>(null)
  const [issue, setIssue] = useState<Invitation>()
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState('')
  const [ended, setEnded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const picker = useRef<HTMLSpanElement>(null)
  const firstCode = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // The submit button may have scrolled the recipient out of view with enlarged text.
    // On very short screens give the scannable code priority.
    if (!issue) return
    picker.current?.scrollIntoView({ block: 'nearest' })
    firstCode.current?.scrollIntoView({ block: 'nearest' })
  }, [issue])
  useEffect(() => {
    if (busy) return
    let current = true
    let version = 0
    const load = async () => {
      const n = ++version
      try {
        const data = await call<Directory>('phone')
        if (!current || version !== n) return
        setDirectory(data)
        setUnavailable('')
        if (issue && !data.active.includes(issue.id)) {
          setEnded(true)
          setIssue(undefined)
        }
      } catch (e) {
        if (current && version === n) setUnavailable((e as Error).message)
      }
    }
    load()
    const { stop } = watchForeground(load)
    const timer = issue
      ? window.setTimeout(
          () => {
            setEnded(true)
            setIssue(undefined)
          },
          Math.max(0, issue.expires - Date.now()),
        )
      : undefined
    const poll = issue
      ? window.setInterval(() => {
          if (!document.hidden) load()
        }, 3000)
      : undefined
    return () => {
      current = false
      stop()
      clearTimeout(timer)
      clearInterval(poll)
    }
  }, [busy, issue, reload])

  async function generate() {
    setBusy(true)
    setEnded(false)
    setIssue(undefined)
    setError('')
    try {
      if (choice === 'new' && pending.current?.name !== name.trim()) {
        pending.current = { name: name.trim(), creationId: crypto.randomUUID() }
      }
      const next = await call<Invitation>(
        'invites',
        choice === 'new' ? pending.current! : { owner: choice },
      )
      pending.current = null
      setIssue(next)
      choose(next.profile.id)
      setName('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const creating = choice === 'new'
  const profiles = directory?.profiles ?? []
  // A newly created account may not be in the directory until the next refresh.
  const recipients =
    issue && choice !== 'personal' && !profiles.some((p) => p.id === choice)
      ? [...profiles, issue.profile]
      : profiles
  const recipient = recipients.find((p) => p.id === choice)
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) generate()
      }}
    >
      {(error || unavailable) && <p role="alert">{error || unavailable}</p>}
      {!directory ? (
        unavailable ? (
          <button
            className="secondary"
            type="button"
            onClick={() => {
              setUnavailable('')
              setReload((v) => v + 1)
            }}
          >
            Повторить
          </button>
        ) : (
          <p>Получаем профили…</p>
        )
      ) : !directory.available ? (
        <p role="alert">Подключите Mac к Wi-Fi и перезапустите сервер.</p>
      ) : (
        <>
          <label>
            Для кого
            <span className="recipient-picker" ref={picker}>
              <span aria-hidden="true">
                <bdi>{recipient?.name ?? (creating ? 'Новый пользователь' : 'Мой телефон')}</bdi>
                {recipient && <small className="account-id">Профиль · {shortId(recipient.id)}</small>}
              </span>
              <ChevronDown size={19} aria-hidden="true" />
              <select
                value={choice}
                disabled={busy}
                onChange={(e) => {
                  setEnded(false)
                  setIssue(undefined)
                  setError('')
                  choose(e.target.value)
                }}
              >
                <option value="personal">Мой телефон</option>
                <option value="new">Новый пользователь</option>
                {recipients.map((p) => (
                  <option value={p.id} key={p.id}>
                    {shortId(p.id)} · {p.name}
                  </option>
                ))}
              </select>
            </span>
          </label>
          {creating && (
            <label>
              Имя пользователя
              <input
                autoComplete="off"
                maxLength={32}
                required
                disabled={busy}
                placeholder="Например, Лена"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          {!issue && (
            <p>
              {choice === 'personal'
                ? 'Код откроет ваш личный план и демо. Для другого человека выберите «Новый пользователь».'
                : creating
                  ? 'У нового пользователя будет свой пустой план. Для повторного входа выберите его имя в списке.'
                  : 'Сверьте номер профиля. Код откроет дела и прогресс выбранного пользователя.'}
            </p>
          )}
          {ended && (
            <p className="code-ended" role="status">
              Код больше не действует. Если вход не удался, получите новый код.
            </p>
          )}
          {issue && (
            <>
              {issue.links.map((link, index) => (
                <div className="qr" key={link} ref={index === 0 ? firstCode : undefined}>
                  <QRCodeSVG
                    value={link}
                    size={218}
                    level="M"
                    marginSize={4}
                    title={
                      recipient
                        ? 'QR-код для профиля ' + shortId(recipient.id)
                        : 'QR-код для моего телефона'
                    }
                  />
                  {issue.links.length > 1 && <small>{new URL(link).hostname}</small>}
                </div>
              ))}
              <p role="status">
                {recipient
                  ? 'Покажите код только владельцу профиля.'
                  : 'Код откроет ваш личный план и демо.'}{' '}
                Подключите телефон к тому же Wi-Fi и наведите камеру на код. Он действует один раз до{' '}
                {new Date(issue.expires).toLocaleTimeString('ru-RU', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                .
              </p>
            </>
          )}
          <button
            className={issue ? 'secondary' : 'primary'}
            disabled={busy || (creating && !name.trim())}
          >
            {creating ? <UserPlus size={19} /> : <QrCode size={19} />}
            {busy
              ? 'Готовим код…'
              : creating
                ? 'Создать приглашение'
                : issue
                  ? 'Обновить QR-код'
                  : 'Получить QR-код'}
          </button>
          {!issue && (
            <small>Код действует 10 минут. Новый код заменит предыдущий для этого профиля.</small>
          )}
        </>
      )}
    </form>
  )
}

type LoginProps = { children: (session: Session, expired: () => void, logout: () => void) => ReactNode }
export function PhoneLogin({ children }: LoginProps) {
  const [session, setSession] = useState(storedSession)
  const [locked, lock] = useState(!!location.hash)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState('')
  const [retry, setRetry] = useState<'logout' | 'login'>()
  const current = useRef(session)
  const pending = useRef<{ token: string; attempt: string } | undefined>(undefined)
  const sequence = useRef(0)
  function change(next?: TabSession) {
    current.current = next
    storeSession(next)
    setSession(next)
  }
  async function authenticate(action: 'login' | 'logout') {
    const n = ++sequence.current
    const previous = current.current
    lock(true)
    // A reload during a failed account switch must not reopen the previous plan.
    storeSession()
    if (action === 'logout') {
      if (previous) notifySignOut(previous)
      setSession(undefined)
    }
    setMessage('')
    setRetry(undefined)
    setBusy(action === 'login' ? 'Входим…' : 'Завершаем сеанс…')
    try {
      const next = await call<Session>(
        action,
        action === 'login' ? pending.current : {},
        previous?.token,
      )
      if (n !== sequence.current) return
      pending.current = undefined
      if (action === 'login') {
        // A successful replacement also revokes the old session on the server.
        if (previous) notifySignOut(previous)
        change({ ...next, tabGroup: requestId() })
        lock(false)
      } else {
        change()
        setMessage('Вы вышли из профиля. Дела и прогресс сохранены.')
      }
    } catch (e) {
      if (n !== sequence.current) return
      setMessage(e instanceof OfflineError ? 'Нет связи с Mac. Проверьте Wi-Fi.' : (e as Error).message)
      if (action === 'logout' || e instanceof OfflineError) setRetry(action)
    } finally {
      if (n === sequence.current) setBusy('')
    }
  }
  useEffect(() => {
    if (!session) return
    return watchSignOut(session, () => {
      if (current.current !== session) return
      change()
      lock(true)
      if (!pending.current) setMessage('Сеанс завершён в другой вкладке. Для входа нужен новый код.')
    })
  }, [session])
  useEffect(() => {
    function scan() {
      const link = readPhoneLink()
      if (link === undefined) return
      // Reuse the proof only for an interrupted exchange of this exact code in this tab.
      if (pending.current?.token !== link) pending.current = { token: link, attempt: requestId() }
      authenticate('login')
    }
    scan()
    window.addEventListener('hashchange', scan)
    return () => window.removeEventListener('hashchange', scan)
  }, [])
  function expired() {
    if (current.current !== session) return
    storeSession()
    lock(true)
    setMessage('Сеанс завершён. Для входа нужен новый код.')
  }
  useEffect(() => {
    if (!session || locked) return
    const timer = setTimeout(expired, Math.max(0, session.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [session, locked])
  return (
    <>
      {session && (
        <Activity mode={locked ? 'hidden' : 'visible'}>
          {children(session, expired, () => authenticate('logout'))}
        </Activity>
      )}
      {(!session || locked) && (
        <div className="loading sign-in">
          <img src="/mark.svg" width={60} alt="Дисциплина" />
          <h1>{busy || (retry === 'logout' ? 'Выход из профиля' : 'Вход по QR-коду')}</h1>
          {message && (
            <p id="access-message" role={retry || pending.current ? 'alert' : 'status'}>
              {message}
            </p>
          )}
          {retry ? (
            <>
              <p id="access-help">
                {retry === 'login'
                  ? 'Повторите вход в этой вкладке в течение двух минут. Не обновляйте страницу.'
                  : 'План скрыт. Повторите выход, чтобы завершить сеанс на Mac.'}
              </p>
              <button
                autoFocus
                aria-describedby="access-message access-help"
                className="primary"
                onClick={() => authenticate(retry)}
              >
                Повторить
              </button>
            </>
          ) : (
            !busy && (
              <>
                <p>
                  На Mac нажмите «Открыть на телефоне», выберите свой профиль и получите новый QR-код.
                </p>
                <p className="muted">
                  Подключитесь к той же сети Wi-Fi и наведите камеру телефона на код.
                </p>
              </>
            )
          )}
        </div>
      )}
    </>
  )
}
