import type { Session, Space } from '../shared/model.js'

// Private browsing settings may block even reading the storage object.
function storage(name: 'localStorage' | 'sessionStorage', key: string, value?: string) {
  try {
    if (value === undefined) return window[name].getItem(key)
    window[name].setItem(key, value)
  } catch {
    // Keep this page usable in memory. The plans themselves live on the server.
  }
}

export const shortId = (id: string) => id.slice(-8)
export const local = ['127.0.0.1', 'localhost'].includes(location.hostname)
export function storedSession(): Session | undefined {
  try {
    const saved = JSON.parse(storage('sessionStorage', 'session') || 'null')
    if (
      typeof saved?.owner === 'string' &&
      typeof saved.token === 'string' &&
      Number.isFinite(saved.expires)
    )
      return saved
  } catch {
    // Invalid browser storage can be replaced by a new invitation.
  }
}

export function storeSession(session?: Session) {
  storage('sessionStorage', 'session', JSON.stringify(session ?? null))
}

// Scanning another code can navigate the same tab without reloading the document.
export function readPhoneLink() {
  if (local || !location.hash) return
  const hash = location.hash
  history.replaceState(null, '', location.pathname)
  return hash.startsWith('#invite=') ? hash.slice(8) : ''
}

// A new tab inherits the last choice. Reloading an existing tab keeps its own plan.
const chosen = storage('sessionStorage', 'space') ?? storage('localStorage', 'space')
export const initialSpace: Space = chosen === 'personal' ? 'personal' : 'demo'
storage('sessionStorage', 'space', initialSpace)

export function rememberSpace(space: Space) {
  storage('sessionStorage', 'space', space)
  storage('localStorage', 'space', space)
}

// A phone can report visibility, focus and connectivity together on wake.
export function watchForeground(update: () => void) {
  let frame = 0
  const refresh = () => {
    if (document.hidden || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (!document.hidden) update()
    })
  }
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) refresh()
  }
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('pageshow', restore)
  window.addEventListener('focus', refresh)
  window.addEventListener('online', refresh)
  const timer = setInterval(refresh, 30000)
  const stop = () => {
    cancelAnimationFrame(frame)
    clearInterval(timer)
    window.removeEventListener('pageshow', restore)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('online', refresh)
    document.removeEventListener('visibilitychange', refresh)
  }
  return { refresh, stop }
}
