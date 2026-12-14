import {
  EditConflict,
  type Action,
  type Space,
  type State,
  type StateResponse,
} from '../shared/model.js'

export type Write = { action: Action; id: string }
export type Snapshot = StateResponse & { etag?: string }
export class ConnectionError extends Error {}
export class PhoneAccessError extends Error {}

export function requestId() {
  // randomUUID is unavailable on the phone's plain HTTP LAN connection.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}

export async function request(
  space: Space,
  { write, known, token }: { write?: Write; known?: Snapshot; token?: string },
): Promise<Snapshot> {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = 'Bearer ' + token
  if (write) {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = write.id
  } else if (known?.space === space && known.etag) headers['If-None-Match'] = known.etag
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  let response: Response
  let result: StateResponse | { error: string; current?: State }
  try {
    response = await fetch('/api/state?space=' + space, {
      method: write ? 'POST' : 'GET',
      headers,
      cache: 'no-store',
      signal: controller.signal,
      body: write ? JSON.stringify(write.action) : undefined,
    })
    if (response.status === 304 && known && headers['If-None-Match'] === response.headers.get('etag'))
      return known
    result = await response.json()
  } catch {
    throw new ConnectionError(
      !write
        ? 'Сервер недоступен. Проверьте Wi-Fi и соединение с компьютером.'
        : ['create', 'edit', 'draft', 'rename'].includes(write.action.type)
          ? 'Нет ответа от Mac. Проверьте Wi-Fi и повторите сохранение.'
          : 'Нет ответа от Mac. Проверьте Wi-Fi.',
    )
  } finally {
    clearTimeout(timer)
  }
  if ('error' in result) {
    if (response.status === 401) throw new PhoneAccessError(result.error)
    if (response.status === 409 && result.current) throw new EditConflict(result.error, result.current)
    throw new Error(result.error)
  }
  if (!response.ok) throw new Error('Не удалось загрузить данные')
  return { ...result, etag: response.headers.get(write ? 'x-state-etag' : 'etag') ?? undefined }
}

export class OfflineError extends Error {}

export async function call<T>(path: string, body?: object, token?: string): Promise<T> {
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
    if (response.status === 401) throw new PhoneAccessError(result.error)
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
