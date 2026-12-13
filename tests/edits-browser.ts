import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'

const tap = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).tap()
const title = (p: Page) => p.getByLabel('Название')
const time = (p: Page) => p.getByLabel('Время', { exact: true })
const name = (p: Page) => p.getByLabel('Имя', { exact: true })
const endpoint = /\/api\/state\?space=demo$/

async function delayedSave(p: Page, submit: string, fail = false) {
  let release!: () => void
  const pending = new Promise<void>((resolve) => (release = resolve))
  await p.route(endpoint, async (route) => {
    if (route.request().method() === 'POST') {
      await pending
      if (fail) return route.abort('failed')
    }
    return route.continue()
  })
  try {
    await tap(p, submit)
    await p.getByRole('button', { name: /Сохраняем…|Подождите…/ }).waitFor()
    assert.equal(await p.locator('dialog :is(button,input,textarea,select):enabled').count(), 0)
    await p.keyboard.press('Escape')
    assert.equal(await p.getByRole('dialog').getAttribute('aria-busy'), 'true')
    release()
    if (fail) {
      await p.getByRole('alert').waitFor()
      assert.ok(await title(p).isEditable())
      assert.ok(await p.getByRole('button', { name: submit }).isEnabled())
    } else await p.getByRole('dialog').waitFor({ state: 'hidden' })
  } finally {
    release()
    await p.unroute(endpoint)
  }
}

export async function checkEdits(
  browser: Browser,
  url: string,
  snap: (p: Page, name: string) => Promise<void>,
) {
  const context = await browser.newContext({
    viewport: { width: 375, height: 750 },
    hasTouch: true,
    isMobile: true,
    locale: 'ru-RU',
  })
  context.setDefaultTimeout(5000)
  const errors: string[] = []
  context.on('weberror', (e) => errors.push(e.error().message))
  try {
    const first = await context.newPage()
    const second = await context.newPage()
    await second.setViewportSize({ width: 430, height: 870 })
    for (const p of [first, second]) {
      await p.goto(url)
      await p.locator('.item-open').filter({ hasText: 'Читать 20 минут' }).tap()
      await tap(p, 'Изменить')
      await title(p).waitFor()
    }
    await title(first).fill('Читать 30 минут')
    await time(second).fill('14:45')
    await delayedSave(first, 'Сохранить')
    // Let the background refresh update the list underneath the still-open second form.
    await second.locator('[aria-label="Читать 30 минут"]').waitFor({ state: 'attached' })
    await tap(second, 'Сохранить')
    await second.getByRole('alert').filter({ hasText: 'Дело уже изменили' }).waitFor()
    assert.equal(await title(second).inputValue(), 'Читать 20 минут')
    assert.equal(await time(second).inputValue(), '14:45')
    await snap(second, 'edit-conflict-430')
    await tap(second, 'Сбросить мои правки')
    assert.equal(await title(second).inputValue(), 'Читать 30 минут')
    assert.equal(await time(second).inputValue(), '10:00')
    await time(second).fill('14:45')
    await tap(second, 'Сохранить')
    await first.locator('.item-open').filter({ hasText: 'Читать 30 минут' }).getByText('14:45').waitFor()

    for (const p of [first, second]) await tap(p, 'Мой профиль')
    await name(first).fill('Лена')
    await name(second).fill('Ирина')
    await delayedSave(second, 'Сохранить')
    await tap(first, 'Сохранить')
    await first.getByRole('alert').filter({ hasText: 'Имя уже изменили' }).waitFor()
    assert.equal(await name(first).inputValue(), 'Лена')
    await snap(first, 'name-conflict-375')
    await tap(first, 'Сбросить мои правки')
    assert.equal(await name(first).inputValue(), 'Ирина')
    await tap(first, 'Закрыть')
    await tap(first, 'Челленджи')
    await tap(first, 'Новый челлендж')
    await title(first).fill('До завтрака')
    await first.getByLabel('Условия').fill('Стакан воды')
    await delayedSave(first, 'Сохранить черновик', true)
    assert.equal(await first.getByLabel('Условия').inputValue(), 'Стакан воды')
    assert.deepEqual(errors, [])
    console.log(
      'OK: concurrent edits, explicit reset, slow submit and recovery after a failed draft save',
    )
  } finally {
    await context.close()
  }
}
