import assert from 'node:assert/strict'
import { once } from 'node:events'
import { get, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { gunzipSync } from 'node:zlib'
import type { Browser, Page } from 'playwright-core'
import { connect, initialize, insert } from '../server/db.js'
import { createApp } from '../server/http.js'
import { daily, shift } from '../shared/model.js'

const today = '2026-12-13'
const areas = ['health', 'learning', 'work', 'people'] as const
const points = [3, 6, 9] as const

async function checkTransfer(url: string) {
  // Read the wire bytes directly. Fetch would transparently decompress them.
  const read = async (accept: string) => {
    const request = get(url, { headers: { 'Accept-Encoding': accept } })
    const [response] = (await once(request, 'response')) as [IncomingMessage]
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers.vary, 'Accept-Encoding')
    return { headers: response.headers, bytes: await buffer(response) }
  }
  const compressed = await read('br, GZip;q=0.8')
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.match(compressed.headers.etag!, /^W\//)
  const plan = gunzipSync(compressed.bytes)
  assert.ok(compressed.bytes.length < plan.length / 4)
  for (const accept of ['identity', 'gzip;q=0, *;q=1', 'br', 'identity;q=1, gzip;q=0.5']) {
    const plain = await read(accept)
    assert.equal(plain.headers['content-encoding'], undefined)
    assert.equal(plain.headers.etag, compressed.headers.etag)
    assert.deepEqual(plain.bytes, plan)
  }
}

export async function checkHistory(browser: Browser, snap: (p: Page, name: string) => Promise<void>) {
  const db = await connect('memory://')
  const server = createApp(db, {}, () => today, 'test-results/web')
  // WebKit's Playwright response event can report 200 when fetch and the server both see 304.
  const reads: number[] = []
  server.on('request', (req, res) => {
    if (req.method === 'GET' && req.url === '/api/state?space=personal')
      res.on('finish', () => reads.push(res.statusCode))
  })
  const errors: string[] = []
  try {
    await initialize(db, today)
    await db.transaction(async (q) => {
      // Three years of daily entries, with only the first habit still open today.
      for (let n = 0; n < 24; n++) {
        const id = await insert(q, 'personal', {
          title: 'Привычка ' + (n + 1),
          kind: 'habit',
          icon: 'plant',
          area: areas[n % 4],
          points: points[n % 3],
          days: daily,
          time: '',
          date: shift(today, -1095),
        })
        await q(
          `INSERT INTO yd_entries (item,day,points,area)
           SELECT id, $2::date - n, points, area FROM yd_items
           CROSS JOIN generate_series($3::int,1095) n WHERE id=$1`,
          [id, today, n ? 0 : 1],
        )
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const endpoint = url + '/api/state?space=personal'
    await checkTransfer(endpoint)
    for (const width of [375, 430]) {
      const p = await browser.newPage({
        viewport: { width, height: width === 375 ? 750 : 900 },
        hasTouch: true,
        isMobile: true,
        locale: 'ru-RU',
      })
      p.setDefaultTimeout(7500)
      p.on('pageerror', (e) => errors.push(e.message))
      const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
      const choose = (date: number) =>
        p
          .locator('.weekdays button')
          .filter({ hasText: String(date) })
          .tap()
      const first = p.locator('.plan .item').first()
      const transfer = (method: string) =>
        p.waitForResponse((r) => r.url() === endpoint && r.request().method() === method)
      const toggle = async (checked: boolean) => {
        const saved = transfer('POST')
        await first.getByRole('checkbox', { checked: !checked }).tap()
        assert.equal((await saved).headers()['content-encoding'], 'gzip')
        await first.getByRole('checkbox', { checked }).waitFor()
      }
      const refresh = async () => {
        const response = transfer('GET')
        await p.evaluate(() => window.dispatchEvent(new Event('focus')))
        const r = await response
        await r.finished()
        assert.equal(reads.at(-1), 304)
        const tag = r.headers().etag
        assert.ok(tag)
        assert.equal(r.headers()['cache-control'], 'no-store')
        assert.equal(await r.request().headerValue('if-none-match'), tag)
        return tag
      }
      await p.goto(url)
      await tap('Демо')
      const opened = transfer('GET')
      await tap('Открыть личный план')
      assert.equal((await opened).headers()['content-encoding'], 'gzip')
      await p.locator('.hero-value').filter({ hasText: '23 из 24' }).waitFor()
      const tag = await refresh()
      const unchanged = await fetch(endpoint, {
        headers: { 'If-None-Match': tag, 'Accept-Encoding': 'identity' },
      })
      assert.equal(unchanged.status, 304)
      assert.equal(unchanged.headers.get('vary'), 'Accept-Encoding')
      assert.equal(unchanged.headers.get('content-encoding'), null)
      assert.equal((await unchanged.arrayBuffer()).byteLength, 0)
      assert.equal(await first.locator('.flame').textContent(), '1095')
      assert.equal(await p.locator('.earned').textContent(), '+141 за день')
      await choose(12)
      assert.equal(await p.locator('.hero-value').textContent(), '24 из 24')
      assert.equal(await p.locator('.earned').textContent(), '+144 за день')
      await toggle(false)
      assert.notEqual(await refresh(), tag)
      assert.equal(await p.getByRole('alert').count(), 0)
      await choose(13)
      assert.equal(await first.locator('.flame').count(), 0)
      await choose(12)
      await toggle(true)
      await choose(13)
      assert.equal(await first.locator('.flame').textContent(), '1095')
      assert.deepEqual(await p.locator('.week-summary b').allTextContents(), ['167', '1005'])
      await tap('Прогресс')
      const facts = p.locator('.stats .facts')
      assert.deepEqual(await facts.first().locator('b').allTextContents(), [
        '157821',
        '26303',
        '1096 дн.',
      ])
      assert.deepEqual(await facts.nth(1).locator('b').allTextContents(), [
        '39453',
        '39456',
        '39456',
        '39456',
      ])
      const recent = facts.last()
      const titles = () =>
        recent.locator('.grow').evaluateAll((rows) => rows.map((row) => row.firstChild!.textContent))
      const latest = Array.from({ length: 8 }, (_, n) => 'Привычка ' + (24 - n))
      // Reinstating yesterday's mark must not displace any of today's eight newest marks.
      assert.deepEqual(await titles(), latest)
      assert.deepEqual(await recent.locator('small').allTextContents(), Array(8).fill('13 декабря'))
      await p.evaluate(() => {
        document.documentElement.style.fontSize = '200%'
      })
      const donut = p.locator('.donut')
      await donut.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await snap(p, 'history-stats-' + width)
      assert.ok(
        await donut
          .locator('b')
          .evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
      )
      await p.evaluate(() => {
        document.documentElement.style.removeProperty('font-size')
      })
      await tap('Сегодня')
      await toggle(true)
      await p.reload()
      await tap('Прогресс')
      assert.deepEqual(await titles(), ['Привычка 1', ...latest.slice(0, 7)])
      await recent.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await snap(p, 'recent-marks-' + width)
      await tap('Сегодня')
      await toggle(false)
      await tap('Прогресс')
      assert.deepEqual(await titles(), latest)
      await p.close()
    }
    assert.deepEqual(errors, [])
    console.log(
      'OK: 26,303 entries, gzip and identity, bodyless refresh, undo, streak, totals, 200% score and recent marks',
    )
  } finally {
    server.close()
    await db.close()
  }
}
