import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function channels(color: string) {
  assert.match(color, /^rgba?\(/)
  return color.match(/[\d.]+/g)!.map(Number)
}

export async function checkContrast(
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
    })
    p.setDefaultTimeout(5000)
    const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
    const failures = new Set<string>()
    // Sample visible controls on flat backgrounds, excluding the illustrated progress card.
    async function check(
      selector: string,
      minimum = 4.5,
      property: 'color' | 'borderTopColor' | 'placeholder' = 'color',
    ) {
      const samples = await p.locator(selector).evaluateAll(
        (els, property) =>
          els
            .filter((el) => el.getClientRects().length)
            .map((el) => {
              const style = getComputedStyle(el, property === 'placeholder' ? '::placeholder' : null)
              let bg = el
              while (bg.parentElement && getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)')
                bg = bg.parentElement
              return {
                name: el.getAttribute('class') || el.tagName,
                front: property === 'borderTopColor' ? style.borderTopColor : style.color,
                opacity: Number(style.opacity),
                back: getComputedStyle(bg).backgroundColor,
              }
            }),
        property,
      )
      assert.ok(samples.length, 'No visible matches for ' + selector)
      for (const { name, front, opacity, back } of samples) {
        const bg = channels(back)
        const fg = channels(front)
        const alpha = opacity * (fg[3] ?? 1)
        const a = luminance(bg.slice(0, 3).map((v, i) => v + alpha * (fg[i] - v)))
        const b = luminance(bg)
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        if (ratio < minimum)
          failures.add(name + ' ' + front + ' on ' + back + ' = ' + ratio.toFixed(2) + ' < ' + minimum)
      }
    }

    try {
      await p.goto(url)
      await p.getByRole('checkbox', { name: 'Стакан воды', checked: true }).waitFor()
      await check('nav button, .calendar, .weekdays button, .num b, .tabs button')
      await check('.complete strong, .meta, .points, .level')
      await check('.check-button[aria-checked=false] > span', 3, 'borderTopColor')
      await check('.complete .check-button > span, .meta svg, .points svg', 3)
      await p.locator('.item-open').filter({ hasText: 'Читать 20 минут' }).tap()
      await check('.history span, .sheet small, .sheet .text-button, .sheet .primary')
      await check('.history .due', 3, 'borderTopColor')
      const history = p.locator('.history')
      assert.equal(await history.getByRole('img', { name: /выполнено/ }).count(), 8)
      assert.equal(await history.getByRole('img', { name: /без отметки/ }).count(), 2)
      assert.equal(await history.getByRole('img', { name: /вне плана/ }).count(), 4)
      await snap(p, 'history-contrast-' + width)
      await tap('Закрыть')
      await tap('Добавить')
      await tap('Снять выбор')
      await tap('Пн')
      await check('.sheet .picker button, .picker b, .sheet .tabs button, .sheet .text-button')
      await check('.sheet input, .sheet select', 3, 'borderTopColor')
      await check('.sheet input[placeholder]', 4.5, 'placeholder')
      const time = p.getByLabel('Время', { exact: true })
      const empty = p.getByText('Не задано', { exact: true })
      assert.equal(await time.inputValue(), '')
      await empty.waitFor()
      await check('.time-field span')
      await time.fill('00:00')
      await time.blur()
      assert.equal(await time.inputValue(), '00:00')
      assert.equal(await empty.count(), 0)
      await time.fill('')
      await time.blur()
      await empty.waitFor()
      await tap('Выбрать значок')
      await check('.palette .icon', 3)
      await snap(p, 'palette-contrast-' + width)
      await tap('Закрыть')
      await p.getByLabel('Выбрать дату').fill('2026-12-14')
      const future = p.getByRole('checkbox', { name: 'Стакан воды' })
      assert.ok(await future.isDisabled())
      assert.equal(
        await future.locator('span').evaluate((el) => getComputedStyle(el).borderStyle),
        'dashed',
      )
      await check('.check-button:disabled > span', 3, 'borderTopColor')
      await tap('Демо')
      await check('.sheet .secondary:disabled')
      await tap('Открыть личный план')
      await p.locator('.mobile-profile .initial').waitFor()
      await check('.mobile-profile .initial')
      assert.deepEqual([...failures], [])
    } finally {
      await p.close()
    }
  }
  console.log('OK: contrast of mobile labels, history, completion states, icons and form controls')
}
