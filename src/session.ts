import type { Space } from '../shared/model.js'

// Private browsing settings may block even reading the storage object.
function storage(name: 'localStorage' | 'sessionStorage', key: string, value?: string) {
  try {
    if (value === undefined) return window[name].getItem(key)
    window[name].setItem(key, value)
  } catch {
    // Keep this page usable in memory. The plans themselves live on the server.
  }
}

export const local = ['127.0.0.1', 'localhost'].includes(location.hostname)
export let phoneKey = local ? null : storage('sessionStorage', 'key')

// Scanning another code can navigate the same tab without reloading the document.
export function readPhoneLink() {
  if (local || !location.hash) return false
  const key = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  if (!/^[\w-]+$/.test(key)) return false
  phoneKey = key
  storage('sessionStorage', 'key', key)
  return true
}
readPhoneLink()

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
