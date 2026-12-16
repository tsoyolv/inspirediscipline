import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { constants, gzip } from 'node:zlib'
import { EditConflict, istanbulDate } from '../shared/model.js'
import type { Database } from './db.js'
import { execute, Invalid } from './service.js'
import { AccessDenied, authorize, directory, issue, login, revoke } from './access.js'
import { community } from './community.js'
import { discipline } from './discipline.js'

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
}

function prefersGzip(header = '') {
  const weights = new Map<string, number>()
  for (const entry of header.toLowerCase().split(',')) {
    const [name, weight = '1'] = entry.trim().split(/\s*;\s*q\s*=\s*/)
    weights.set(name, Number(weight))
  }
  // An explicit gzip;q=0 takes precedence over a wildcard.
  const quality = weights.get('gzip') ?? weights.get('*') ?? 0
  return quality > 0 && quality <= 1 && quality >= (weights.get('identity') ?? 0)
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
  phone?: { address: string }
  links?: string[]
}

export function createApp(
  db: Database,
  access: Access = {},
  date = istanbulDate,
  root = path.resolve('dist/web'),
) {
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Vary', 'Accept-Encoding')
    const send = (code: number, type: string, bytes: Buffer) => {
      res.statusCode = code
      res.setHeader('Content-Type', type)
      const text =
        type.startsWith('text/') || type.startsWith('application/json') || type === 'image/svg+xml'
      if (!text || bytes.length < 4096 || !prefersGzip(req.headers['accept-encoding']))
        return res.end(bytes)
      gzip(bytes, { level: constants.Z_BEST_SPEED }, (err, compressed) => {
        if (err || compressed.length >= bytes.length) return res.end(bytes)
        res.setHeader('Content-Encoding', 'gzip')
        res.end(compressed)
      })
    }
    const sendJson = (code: number, payload: string) =>
      send(code, 'application/json; charset=utf-8', Buffer.from(payload))
    const json = (code: number, data: unknown) => sendJson(code, JSON.stringify(data))
    try {
      const host = (req.headers.host || '').split(':')[0]
      const allowed = access.phone
        ? host === access.phone.address
        : ['127.0.0.1', 'localhost'].includes(host)
      if (!allowed) return json(403, { error: 'Только локальный доступ' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const route = url.pathname
      const auth = req.headers.authorization
      if (!access.phone) {
        if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
          return json(403, { error: 'Только локальный доступ' })
        if (route === '/api/phone' && req.method === 'GET')
          return json(200, {
            available: !!access.links?.length,
            ...(await directory(db, url.searchParams.get('invite'))),
          })
        if (route === '/api/invites' && req.method === 'POST')
          return json(200, await issue(db, access.links ?? [], await body(req)))
      } else if (req.method === 'POST') {
        if (route === '/api/login') return json(200, await login(db, await body(req), auth))
        if (route === '/api/logout') {
          await db.transaction((q) => revoke(q, auth))
          return json(200, { ok: true })
        }
      }
      if (route === '/api/state' || route === '/api/community' || route === '/api/discipline') {
        if (req.method !== 'GET' && req.method !== 'POST')
          return json(405, { error: 'Метод не поддерживается' })
        const requested = url.searchParams.get('space')
        const space = access.phone ? authorize(auth, requested) : requested
        if (typeof space !== 'function' && space !== 'demo' && space !== 'personal')
          throw new Invalid('Выберите профиль')
        const input = req.method === 'POST' ? await body(req) : undefined
        if (route === '/api/discipline') {
          if (space === 'demo') throw new Invalid('Откройте личный план для доступа к рейтингу.')
          return json(200, await discipline(db, date(), space, input))
        }
        if (route === '/api/community') {
          if (space === 'demo') throw new Invalid('Откройте личный план для доступа к сообществу.')
          return json(200, await community(db, space, input, url.searchParams.get('author'), date()))
        }
        const result = await execute(db, date(), space, input, req.headers['idempotency-key'])
        // The validator includes the profile and server day, but not a single write's receipt.
        const { markDelta, replayed, createdId, ...state } = result
        const payload = JSON.stringify(state)
        // Gzip and identity carry the same plan with different bytes.
        const digest = '"' + createHash('sha256').update(payload).digest('base64url') + '"'
        const tag = 'W/' + digest
        if (req.method === 'POST') {
          res.setHeader('X-State-ETag', tag)
          if (markDelta !== undefined || replayed || createdId) return json(200, result)
        } else {
          res.setHeader('ETag', tag)
          const known = req.headers['if-none-match']?.split(',').map((v) => v.trim())
          if (known?.some((v) => v === tag || v === digest || v === '*')) {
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
        return send(200, mime[path.extname(file)], bytes)
      }
      json(404, { error: 'Страница не найдена' })
    } catch (e) {
      if (e instanceof AccessDenied) return json(401, { error: e.message })
      if (e instanceof EditConflict) return json(409, { error: e.message, current: e.current })
      if (e instanceof Invalid) return json(400, { error: e.message })
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return json(404, { error: 'Файл не найден' })
      console.error(e)
      json(500, { error: 'Не удалось сохранить данные. Повторите попытку.' })
    }
  }

  const pending = new Set<Promise<void>>()
  const app = createServer((req, res) => {
    // A client can disconnect before a transaction commits, or receive a compressed
    // response after the handler returns. Wait for both before closing the database.
    const sent = new Promise<void>((done) => res.once('close', done))
    const work = handle(req, res).then(() => sent)
    pending.add(work)
    work.finally(() => pending.delete(work))
  })
  async function stop() {
    const closed = new Promise<void>((done) => app.close(() => done()))
    while (pending.size) await Promise.all(pending)
    // Browsers can open TCP connections without ever sending an HTTP request.
    app.closeAllConnections()
    await closed
  }
  return Object.assign(app, { stop })
}
