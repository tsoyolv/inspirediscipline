import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'

async function checkWidths(p: Page) {
  const wide = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        'html, nav, nav button, .tabs, .weekdays, dialog, .conditions, .hero-copy',
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className || el.tagName),
  )
  assert.deepEqual(wide, [], 'Horizontal overflow with large text: ' + wide.join(', '))
}

export async function checkText(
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
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    const tap = (name: string) => p.getByRole('button', { name, exact: true }).tap()
    const initial = width === 375 ? '👩🏽‍💻' : 'Е\u0308'
    const name = initial.padEnd(32, 'я')
    const title = ('Прогулка' + width).padEnd(96, 'Ш')
    const description = 'Каждое утро\n'.padEnd(360, 'п')
    try {
      await p.goto(url)
      await tap('Демо')
      await tap('Открыть личный план')
      const avatar = p.locator('.mobile-profile .initial')
      await avatar.waitFor()
      await tap('Мой профиль')
      await p.getByLabel('Имя', { exact: true }).fill(name)
      await tap('Сохранить')
      await p.locator('dialog').waitFor({ state: 'hidden' })
      await p.reload()
      assert.equal(await avatar.textContent(), initial)

      for (const scale of [150, 200]) {
        await p.evaluate((value) => {
          document.documentElement.style.fontSize = value + '%'
        }, scale)
        await snap(p, 'large-text-' + width + '-' + scale)
        await checkWidths(p)
        const label = p.locator('.hero-label')
        assert.equal(
          await label.evaluate((el) => getComputedStyle(el).fontSize),
          scale === 150 ? '21px' : '28px',
        )
        assert.ok(
          await p.locator('.hero').evaluate((el) => {
            const box = el.getBoundingClientRect()
            return [...el.querySelectorAll('.hero-copy > *')].every((child) => {
              const r = child.getBoundingClientRect()
              return r.height > 0 && r.top >= box.top && r.bottom <= box.bottom
            })
          }),
        )
      }

      await tap('Челленджи')
      await tap('Новый челлендж')
      await p.getByLabel('Название').fill(title)
      await p.getByLabel('Условия').fill(description)
      await p.getByLabel('Сколько раз').fill('1')
      await checkWidths(p)
      await tap('Сохранить черновик')
      const card = p.locator('article').filter({ hasText: title })
      assert.equal(await card.locator('.conditions').textContent(), description)
      await checkWidths(p)
      await card.getByRole('button', { name: 'Только себе' }).tap()
      const join = card.getByRole('button', { name: 'Принять' })
      const action = (await join.boundingBox())!
      const notice = (await p.getByRole('status').boundingBox())!
      assert.ok(action.y >= 0 && action.y + action.height <= notice.y)
      await snap(p, 'large-text-published-' + width)
      await join.tap()
      const row = p.locator('.item-open').filter({ hasText: title })
      const check = (await p.getByRole('checkbox', { name: title }).boundingBox())!
      const toast = (await p.getByRole('status').boundingBox())!
      assert.ok(check.y >= 0 && check.y + check.height <= toast.y)
      await snap(p, 'large-text-check-' + width)
      await row.tap()
      assert.equal(await p.locator('dialog .conditions').textContent(), description)
      await checkWidths(p)
      await tap('Выполнить')
      await p.getByRole('checkbox', { name: title, checked: true }).waitFor()
      await tap('Мои дела')
      await row.waitFor()
      await checkWidths(p)
      await tap('Прогресс')
      await p.locator('.stats .facts').getByText(title).waitFor()
      await checkWidths(p)
      await tap('Челленджи')
      const result = p.locator('.challenges button.card').filter({ hasText: title })
      for (const complete of [false, true, false]) {
        await result.press('Enter')
        await tap(complete ? 'Выполнить' : 'Снять отметку')
        await p.getByRole('dialog').waitFor({ state: 'hidden' })
        const label = result.getByText(complete ? 'Посмотреть результат' : 'Открыть')
        const bounds = (await label.boundingBox())!
        assert.ok(
          bounds.y >= 0 && bounds.y + bounds.height <= (await p.getByRole('status').boundingBox())!.y,
        )
        await checkWidths(p)
      }
      await snap(p, 'large-text-result-undo-' + width)
      await tap('Сегодня')
      await tap('Мой профиль')
      assert.equal(await p.getByLabel('Имя', { exact: true }).inputValue(), name)
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
    }
  }
  console.log(
    'OK: 150–200% text, long names, grapheme initials, full challenge conditions and navigation',
  )
}
