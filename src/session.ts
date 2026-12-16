/// <reference types="vite/client" />
import type { Session, Space } from '../shared/model.js'
import { requestId } from './api.js'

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

export function openChannel(name: string) {
  try {
    return new BroadcastChannel(name)
  } catch {
    // Some browsers expose the constructor but restrict its use in private tabs.
    return null
  }
}

// Duplicated tabs inherit sessionStorage. Each separate QR login gets its own
// unrelated marker, so neither the bearer nor any profile identifier is shared.
export type TabSession = Session & { tabGroup: string }
const signedOut = 'discipline-signed-out'
const channel = local ? null : openChannel(signedOut)

export function notifySignOut(session: TabSession) {
  storage('localStorage', signedOut, session.tabGroup)
  channel?.postMessage(session.tabGroup)
}

export function watchSignOut(session: TabSession, clear: () => void) {
  const receive = (event: MessageEvent) => {
    if (event.data === session.tabGroup) clear()
  }
  const changed = (event: StorageEvent) => {
    if (event.key === signedOut && event.newValue === session.tabGroup) clear()
  }
  const restore = () => {
    if (storage('localStorage', signedOut) === session.tabGroup) clear()
  }
  channel?.addEventListener('message', receive)
  window.addEventListener('storage', changed)
  window.addEventListener('pageshow', restore)
  restore()
  return () => {
    channel?.removeEventListener('message', receive)
    window.removeEventListener('storage', changed)
    window.removeEventListener('pageshow', restore)
  }
}

export function storedSession(): TabSession | undefined {
  try {
    const saved = JSON.parse(storage('sessionStorage', 'session') || 'null')
    if (
      typeof saved?.owner === 'string' &&
      typeof saved.token === 'string' &&
      Number.isFinite(saved.expires)
    ) {
      // Upgrade sessions saved by the previous version once per tab.
      if (typeof saved.tabGroup !== 'string' || !/^[a-f0-9]{32}$/.test(saved.tabGroup)) {
        saved.tabGroup = requestId()
        storeSession(saved)
      }
      if (storage('localStorage', signedOut) === saved.tabGroup) {
        storeSession()
        return
      }
      return saved
    }
  } catch {
    // Invalid browser storage can be replaced by a new invitation.
  }
}

export function storeSession(session?: TabSession) {
  storage('sessionStorage', 'session', JSON.stringify(session ?? null))
}

// Scanning another code can navigate the same tab without reloading the document.
export function readPhoneLink() {
  if (local || !location.hash) return
  const hash = location.hash
  history.replaceState(null, '', location.pathname)
  return hash.startsWith('#invite=') ? hash.slice(8) : ''
}

// The Mac can show examples before opening personal data. A fresh owner QR
// opens the same personal plan as the Mac, even if the Mac is showing examples.
// An explicit choice still survives re-login in this tab.
export const socialDemo = import.meta.env.MODE === 'social-demo'
export const installationName = socialDemo
  ? 'Временное демо'
  : import.meta.env.MODE === 'trial'
    ? 'Тест с друзьями'
    : undefined
if (installationName) document.title = installationName + ' · Discipline'
const chosen =
  storage('sessionStorage', 'space') ??
  storage('localStorage', 'space') ??
  (local && !socialDemo ? 'demo' : 'personal')
export let ownerSpace: 'personal' | 'demo' = chosen === 'personal' ? 'personal' : 'demo'
storage('sessionStorage', 'space', ownerSpace)

export function rememberSpace(space: Space) {
  if (space !== 'personal' && space !== 'demo') return
  ownerSpace = space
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
