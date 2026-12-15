import assert from 'node:assert/strict'
import type { Browser, Locator, Page } from 'playwright-core'

async function checkIssue(p: Page, control: Locator, message: string) {
  const alert = p.getByRole('alert').filter({ hasText: message })
  await alert.waitFor()
  const field = p.locator('form [aria-invalid="true"]')
  assert.equal(await field.getAttribute('aria-describedby'), await alert.getAttribute('id'))
  assert.ok(await control.evaluate((item) => item === document.activeElement), message)
  for (const locator of [field, alert]) {
    const visible = await locator.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      const sheet = el.closest('dialog')!.getBoundingClientRect()
      return (
        rect.top >= sheet.top &&
        rect.bottom <= Math.min(sheet.bottom, innerHeight) &&
        el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      )
    })
    assert.ok(visible, 'Offscreen field or hint: ' + message)
  }
}

export async function checkValidation(
  browser: Browser,
  url: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  for (const width of [375, 430]) {
    const challenge = width === 430
    // The prompts must stay in Russian even with a different browser locale.
    const p = await browser.newPage({
      viewport: { width, height: challenge ? 880 : 750 },
      hasTouch: true,
      isMobile: true,
      locale: 'en-US',
    })
    p.setDefaultTimeout(5000)
    const errors: string[] = []
    let posts = 0
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (req) => {
      if (req.method() === 'POST') posts++
    })
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    const tap = (name: string) => button(name).tap()
    const submit = challenge ? 'Сохранить черновик' : 'Создать привычку'
    const noIssue = async () => {
      assert.equal(await p.getByRole('alert').count(), 0)
      assert.equal(await p.locator('[aria-invalid="true"]').count(), 0)
    }
    try {
      await p.goto(url)
      await tap('Мой профиль')
      const name = p.getByLabel('Имя', { exact: true })
      await name.fill('   ')
      await checkIssue(p, name, 'Введите имя')
      assert.ok(await button('Сохранить').isDisabled())
      await name.fill('Наташа')
      await noIssue()
      await tap('Закрыть')
      if (challenge) await tap('Челленджи')
      await tap(challenge ? 'Новый челлендж' : 'Добавить')
      if (challenge) await tap('Дополнительные настройки')
      const title = p.getByLabel('Название')
      const date = p.getByLabel('Начало')
      const time = p.getByLabel('Время', { exact: true })
      await tap('Снять выбор')
      await title.fill('   ')
      await title.press('Enter')
      await checkIssue(p, title, 'Введите название')
      await p.setViewportSize({ width, height: 365 })
      await p.waitForFunction(
        () => document.querySelector('dialog')!.getBoundingClientRect().height <= 365,
      )
      await checkIssue(p, title, 'Введите название')
      await title.fill('')
      await tap(submit)
      await checkIssue(p, title, 'Введите название')
      await snap(p, 'invalid-title-' + width)
      const text = 'Утренняя прогулка ' + width
      await title.fill(text)
      await noIssue()
      await tap(submit)
      const days = 'Выберите хотя бы один день недели'
      await checkIssue(p, button('Пн'), days)
      await snap(p, 'invalid-days-' + width)
      await tap('Средне +6')
      assert.equal(await p.getByRole('alert').innerText(), days)
      await tap(submit)
      await checkIssue(p, button('Пн'), days)
      await p.keyboard.press('Space')
      await noIssue()
      await date.fill('')
      await tap(submit)
      await checkIssue(p, date, 'Укажите дату начала')
      await date.fill('2200-01-01')
      await tap(submit)
      await checkIssue(p, date, 'Укажите дату с 01.01.1900 по 31.12.2199')
      await date.fill('2199-12-31')
      await tap(submit)
      await checkIssue(p, button('Пн'), 'Выберите день до конца 2199 года или более раннюю дату начала')
      await date.fill('2026-12-14')
      await noIssue()
      await time.fill('08:15:30')
      await tap(submit)
      await checkIssue(p, time, 'Укажите часы и минуты')
      await time.fill('08:15')
      await noIssue()
      if (challenge) {
        const target = p.getByLabel('Сколько раз')
        for (const value of ['', '0', '1.5', '366']) {
          await target.fill(value)
          await tap(submit)
          await checkIssue(p, target, 'Введите целое число от 1 до 365')
        }
        await snap(p, 'invalid-target-' + width)
        await tap('Разовое событие')
        await noIssue()
        await tap('Серия')
        await target.fill('14')
      }
      assert.equal(await title.inputValue(), text)
      assert.equal(await time.inputValue(), '08:15')
      assert.equal(await button('Пн').getAttribute('aria-pressed'), 'true')
      assert.equal(await button('Средне +6').getAttribute('aria-pressed'), 'true')
      assert.equal(posts, 0)
      await tap(submit)
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      await p.getByText(text, { exact: true }).waitFor()
      assert.equal(posts, 1)
      assert.deepEqual(errors, [])
    } finally {
      await p.close()
    }
  }
  console.log('OK: Russian field errors, focus, keyboard correction and a single valid submission')
}
