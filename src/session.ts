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
export const phoneKey = local ? null : location.hash.slice(1) || storage('sessionStorage', 'key')
if (!local && location.hash.length > 1) {
  storage('sessionStorage', 'key', location.hash.slice(1))
  history.replaceState(null, '', location.pathname)
}

// A new tab inherits the last choice. Reloading an existing tab keeps its own plan.
const chosen = storage('sessionStorage', 'space') ?? storage('localStorage', 'space')
export const initialSpace: Space = chosen === 'personal' ? 'personal' : 'demo'
storage('sessionStorage', 'space', initialSpace)

export function rememberSpace(space: Space) {
  storage('sessionStorage', 'space', space)
  storage('localStorage', 'space', space)
}
