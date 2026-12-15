import assert from 'node:assert/strict'
import { test } from 'node:test'
import { priorRequest, rememberMarks, type Mark } from '../src/markRetries.js'

const mark: Mark = { type: 'mark', id: 'book', date: '2026-12-15', done: true, stage: 1 }
const pending = rememberMarks([], 'personal', [{ id: 'original', action: mark }], 'Нет ответа')

test('Повтор использует прежний запрос только для того же профиля, дела, дня, действия и этапа', () => {
  assert.equal(priorRequest(pending, 'personal', { ...mark }), 'original')
  assert.equal(priorRequest(pending, 'demo', mark), undefined)
  for (const change of [{ id: 'walk' }, { date: '2026-12-16' }, { done: false }, { stage: 2 }]) {
    assert.equal(priorRequest(pending, 'personal', { ...mark, ...change }), undefined)
  }
})

test('Новая попытка меняет только одно дело за выбранную дату в текущем профиле', () => {
  const tomorrow = { ...mark, date: '2026-12-16' }
  const second = { ...mark, stage: 2 }
  const demo = rememberMarks(pending, 'demo', [{ id: 'other', action: mark }], 'Нет ответа')
  const both = rememberMarks(demo, 'personal', [{ id: 'later', action: tomorrow }], 'Нет ответа')
  const next = rememberMarks(both, 'personal', [{ id: 'changed', action: second }], 'Нет ответа')
  assert.equal(next.length, 3)
  assert.equal(priorRequest(next, 'personal', mark), undefined)
  assert.equal(priorRequest(next, 'personal', second), 'changed')
  assert.equal(priorRequest(next, 'personal', tomorrow), 'later')
  assert.equal(priorRequest(next, 'demo', mark), 'other')
  assert.equal(priorRequest(pending, 'personal', mark), 'original')
})
