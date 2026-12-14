import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { request, type ClientRequest } from 'node:http'
import { createConnection, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const dir = await mkdtemp(join(tmpdir(), 'discipline-shutdown-'))
const title = 'Забрать заказ'
let port = 0
let item: string | undefined

async function check(signal: 'SIGINT' | 'SIGTERM') {
  const child = spawn(process.execPath, ['test-results/backend/server/index.js'], {
    env: { ...process.env, PORT: String(port), PHONE: '0', DATA_DIR: dir, DATABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const exited = once(child, 'exit')
  const output = createInterface({ input: child.stdout })
  const line = () => once(output, 'line', { signal: AbortSignal.timeout(15000) })
  let idle: Socket | undefined
  let write: ClientRequest | undefined
  try {
    const [ready] = await line()
    const bound = Number(ready.match(/127\.0\.0\.1:(\d+)/)?.[1])
    assert.ok(bound > 0)
    if (port) assert.equal(bound, port)
    port = bound
    // Leave a speculative browser connection open without sending any HTTP headers.
    idle = createConnection(port, '127.0.0.1')
    await once(idle, 'connect')
    const url = 'http://127.0.0.1:' + port + '/api/state?space=personal'
    const state = await (await fetch(url)).json()
    const stopping = line()
    if (signal === 'SIGINT') {
      assert.equal(state.items.length, 0)
      const body = JSON.stringify({
        type: 'create',
        plan: {
          title,
          kind: 'task',
          area: 'work',
          icon: 'goal',
          points: 6,
          days: [],
          date: state.today,
          time: '14:00',
        },
      })
      write = request(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Expect: '100-continue',
        },
      })
      // Start shutting down after the headers are accepted, before sending the body.
      const accepted = once(write, 'continue')
      write.flushHeaders()
      await accepted
      child.kill(signal)
      await stopping
      const response = once(write, 'response')
      write.end(body)
      const [res] = await response
      assert.equal(res.statusCode, 200)
      let payload = ''
      for await (const chunk of res) payload += chunk
      item = JSON.parse(payload).createdId
      assert.ok(item)
    } else {
      assert.equal(state.items.length, 1)
      assert.equal(state.items[0].id, item)
      assert.equal(state.items[0].title, title)
      child.kill(signal)
      await stopping
    }
    const exit = await Promise.race([exited, delay(3000, null, { ref: false })])
    assert.deepEqual(exit, [0, null], 'Сервер должен завершиться, пока клиент держит соединение')
  } finally {
    idle?.destroy()
    write?.destroy()
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await exited
  }
}

try {
  await check('SIGINT')
  await check('SIGTERM')
  console.log(
    'OK: compiled server drains a pending write, closes idle sockets and reopens the same database and port',
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}
