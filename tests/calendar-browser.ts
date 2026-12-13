import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'

export async function checkCalendar(
  browser: Browser,
  url: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  for (const width of [375, 430]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 375 ? 750 : 900 },
      hasTouch: true,
      isMobile: true,
      locale: 'ru-RU',
      timezoneId: width === 375 ? 'America/New_York' : 'Pacific/Auckland',
    })
    p.setDefaultTimeout(5000)
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const picker = p.getByLabel('Выбрать дату')
    const strip = p.locator('.weekdays')
    const selected = strip.locator('[aria-pressed=true]')
    const expectDate = async (date: string) => {
      assert.equal(await picker.inputValue(), date)
      assert.equal(await selected.locator('b').textContent(), String(Number(date.slice(-2))))
    }

    // Playwright's cross-browser touchscreen API only supports taps.
    const gesture = async (dx: number, dy = 0, pinch = false) => {
      const point = (identifier: number, clientX: number, clientY: number) => ({
        identifier,
        clientX,
        clientY,
      })
      const send = (type: string, touches: object[], changedTouches: object[]) =>
        strip.evaluate(
          (el, { type, touches, changedTouches }) =>
            el.dispatchEvent(
              Object.assign(new Event(type, { bubbles: true }), { touches, changedTouches }),
            ),
          { type, touches, changedTouches },
        )
      const a = point(0, 180, 300)
      const b = point(1, 230, 300)
      await send('touchstart', [a], [a])
      if (pinch) {
        await send('touchstart', [a, b], [b])
        await send('touchend', [a], [point(1, 230 + dx, 300 + dy)])
        await send('touchend', [], [a])
      } else {
        await send('touchend', [], [point(0, 180 + dx, 300 + dy)])
      }
    }
    try {
      await p.goto(url)
      await p.getByRole('heading', { name: 'Сегодня' }).waitFor()
      await expectDate('2026-12-13')
      await picker.fill('2026-12-31')
      await expectDate('2026-12-31')
      const jan = strip.getByRole('button', { name: /1 января 2027/ })
      await jan.tap()
      await expectDate('2027-01-01')
      assert.match(await p.locator('.calendar').innerText(), /пятница, 2027/i)
      await snap(p, 'calendar-january-' + width)
      await gesture(120)
      await expectDate('2026-12-25')
      await gesture(-120)
      await expectDate('2027-01-01')
      await gesture(70, 120)
      await expectDate('2027-01-01')
      await gesture(90, 0, true)
      await expectDate('2027-01-01')
      await p.locator('.date-nav button').tap()
      await expectDate('2026-12-13')
      assert.equal(await selected.getAttribute('aria-current'), 'date')
      await picker.fill('2028-02-29')
      await expectDate('2028-02-29')
      await gesture(-120)
      await expectDate('2028-03-07')

      const top = (await strip.boundingBox())!.y
      await picker.fill('2027-09-30')
      await snap(p, 'calendar-september-' + width)
      assert.equal((await strip.boundingBox())!.y, top, 'Date header wrapped')
      await picker.fill('2200-01-01')
      await expectDate('2027-09-30')
      await picker.fill('1900-01-01')
      await gesture(120)
      await expectDate('1900-01-01')
      await picker.fill('2199-12-29')
      await gesture(-120)
      await expectDate('2199-12-31')
      assert.equal(await strip.locator('button:disabled').count(), 5)
      await gesture(-120)
      await expectDate('2199-12-31')
      await p.locator('nav').getByRole('button', { name: 'Сегодня' }).tap()
      await expectDate('2026-12-13')
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
    }
  }
  console.log('OK: week gestures, year boundary, leap day, date limits and return to today')
}
