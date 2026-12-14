import assert from 'node:assert/strict'
import type { Browser, Locator, Page } from 'playwright-core'

// Model both a cutout and the region left visible after the browser pans to an input.
async function resize(p: Page, width: number, height: number, inset: number, keyboard = false) {
  await p.setViewportSize({ width, height })
  await p.evaluate(
    ({ inset, keyboard }) => {
      const wide = innerWidth > innerHeight
      const style = document.documentElement.style
      style.setProperty('--safe-top', wide ? '0px' : inset + 'px')
      style.setProperty('--safe-side', wide ? inset + 'px' : '0px')
      style.setProperty('--safe-bottom', wide ? '21px' : '34px')
      const view = visualViewport!
      for (const key of ['height', 'offsetTop']) Reflect.deleteProperty(view, key)
      if (keyboard) {
        Object.defineProperty(view, 'height', { configurable: true, value: 156 })
        Object.defineProperty(view, 'offsetTop', { configurable: true, value: 104 })
      }
      view.dispatchEvent(new Event('resize'))
      return new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
    },
    { inset, keyboard },
  )
}

async function visible(locator: Locator, focus = false) {
  const result = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const view = visualViewport!
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return {
      shown: r.top >= view.offsetTop && r.bottom <= view.offsetTop + view.height && el.contains(hit),
      focused: document.activeElement === el,
    }
  })
  assert.ok(result.shown, 'Control outside the visible viewport: ' + locator)
  if (focus) assert.ok(result.focused, 'Lost keyboard focus: ' + locator)
}

export async function checkRotation(
  browser: Browser,
  url: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  for (const [width, height, inset] of [
    [375, 667, 44],
    [430, 932, 59],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height },
      isMobile: true,
      hasTouch: true,
      locale: 'ru-RU',
    })
    p.setDefaultTimeout(5000)
    const portrait = () => resize(p, width, height, inset)
    const landscape = (keyboard = false) => resize(p, height, width, inset, keyboard)
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const add = button('Новый челлендж')
    const title = 'Прогулка после работы ' + width
    const conditions = 'От парка до набережной'
    const errors: string[] = []
    p.on('pageerror', (error) => errors.push(error.message))
    try {
      await p.goto(url)
      await button('Демо').waitFor()
      await p.evaluate(() => document.fonts.ready)
      await landscape()
      await snap(p, 'landscape-day-' + height)
      const nav = (await p.locator('nav').boundingBox())!
      const week = (await p.locator('.weekdays').boundingBox())!
      assert.ok(nav.x >= inset && nav.x + nav.width <= height - inset)
      assert.equal(nav.y + nav.height, width - 21)
      assert.ok(week.y + week.height <= nav.y)
      await button('Челленджи').tap()
      await portrait()
      await add.press('Enter')
      await p.getByLabel('Название').fill(title)
      await p.getByLabel('Условия').fill(conditions)
      const target = p.getByLabel('Сколько раз')
      await target.fill('0')
      await landscape()
      await visible(target, true)
      await landscape(true)
      await visible(p.getByRole('dialog'))
      await target.press('Enter')
      const hint = p.getByRole('alert')
      await hint.waitFor()
      await visible(target, true)
      await visible(hint)
      await portrait()
      await visible(target, true)
      await visible(hint)
      assert.equal(await p.getByLabel('Название').inputValue(), title)
      assert.equal(await p.getByLabel('Условия').inputValue(), conditions)
      await target.fill('14')
      const save = button('Сохранить черновик')
      await save.focus()
      await landscape()
      await visible(save, true)
      await snap(p, 'landscape-save-' + height)
      if (width === 375) await portrait()
      await visible(save, true)
      await p.keyboard.press('Enter')
      await p.getByRole('heading', { name: title }).waitFor()
      await visible(add, true)
      await portrait()
      await visible(add, true)
      assert.equal(await p.locator('article').filter({ hasText: title }).count(), 1)
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
    }
  }
  console.log('OK: rotation, side insets, panned keyboard, draft values and focus restoration')
}
