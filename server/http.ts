import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { EditConflict, istanbulDate } from '../shared/model.js'
import type { Database } from './db.js'
import { execute, Invalid } from './service.js'

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
}

async function body(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new Invalid('Ожидается JSON')
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > 16384) throw new Invalid('Слишком большой запрос')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new Invalid('Не удалось прочитать запрос')
  }
}

export interface Access {
  phone?: { address: string; key: string }
  links?: string[]
}

export function createApp(
  db: Database,
  access: Access = {},
  date = istanbulDate,
  root = path.resolve('dist/web'),
) {
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    res.setHeader('Cache-Control', 'no-store')
    const sendJson = (code: number, payload: string) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(payload)
    }
    const json = (code: number, data: unknown) => sendJson(code, JSON.stringify(data))
    try {
      const host = (req.headers.host || '').split(':')[0]
      const allowed = access.phone
        ? host === access.phone.address
        : ['127.0.0.1', 'localhost'].includes(host)
      if (!allowed) return json(403, { error: 'Только локальный доступ' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const route = url.pathname
      if (route === '/api/phone' && !access.phone && req.method === 'GET')
        return json(200, access.links || [])
      if (route === '/api/state') {
        if (access.phone && req.headers.authorization !== 'Bearer ' + access.phone.key) {
          return json(401, {
            error: 'На Mac нажмите «Открыть на телефоне» и отсканируйте новый QR-код.',
          })
        }
        if (req.method !== 'GET' && req.method !== 'POST')
          return json(405, { error: 'Метод не поддерживается' })
        const space = url.searchParams.get('space')
        if (space !== 'demo' && space !== 'personal') throw new Invalid('Выберите профиль')
        const input = req.method === 'POST' ? await body(req) : undefined
        const result = await execute(db, date(), space, input, req.headers['idempotency-key'])
        // The validator includes the profile and server day, but not a single write's receipt.
        const { markDelta, replayed, ...state } = result
        const payload = JSON.stringify(state)
        const tag = '"' + createHash('sha256').update(payload).digest('base64url') + '"'
        if (req.method === 'POST') {
          res.setHeader('X-State-ETag', tag)
          if (markDelta !== undefined || replayed !== undefined) return json(200, result)
        } else {
          res.setHeader('ETag', tag)
          const known = req.headers['if-none-match']?.split(',').map((v) => v.trim())
          if (known?.some((v) => v === tag || v === 'W/' + tag || v === '*')) {
            res.writeHead(304)
            return res.end()
          }
        }
        return sendJson(200, payload)
      }
      const file = route === '/' ? 'index.html' : route.slice(1)
      if (
        req.method === 'GET' &&
        /^(assets\/)?[a-zA-Z0-9._-]+$/.test(file) &&
        mime[path.extname(file)]
      ) {
        const bytes = await readFile(path.join(root, file))
        res.writeHead(200, { 'Content-Type': mime[path.extname(file)] })
        return res.end(bytes)
      }
      json(404, { error: 'Страница не найдена' })
    } catch (e) {
      if (e instanceof EditConflict) return json(409, { error: e.message, current: e.current })
      if (e instanceof Invalid) return json(400, { error: e.message })
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return json(404, { error: 'Файл не найден' })
      console.error(e)
      json(500, { error: 'Не удалось сохранить данные. Повторите попытку.' })
    }
  })
}
