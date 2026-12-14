import {
  EditConflict,
  type Action,
  type Space,
  type State,
  type StateResponse,
} from '../shared/model.js'
import { phoneKey } from './session.js'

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
  { write, known }: { write?: Write; known?: Snapshot },
): Promise<Snapshot> {
  const headers: Record<string, string> = {}
  if (phoneKey) headers.authorization = 'Bearer ' + phoneKey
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
