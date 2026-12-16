import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installation } from '../server/installation.js'

test('the trial cannot inherit the owner database, static build or port', () => {
  const shell = {
    PORT: '9000',
    DATA_DIR: 'some/current/plan',
    DATABASE_URL: 'postgres://example.invalid/db',
  }
  const standard = installation([], shell)
  const trial = installation(['--preview'], shell)
  assert.equal(standard.port, 9000)
  assert.equal(standard.dataDir, shell.DATA_DIR)
  assert.equal(standard.databaseUrl, shell.DATABASE_URL)
  assert.equal(installation([], {}).port, 4317)
  assert.equal(trial.port, 4319)
  assert.equal(trial.dataDir, '.data/preview-postgres')
  assert.equal(trial.databaseUrl, undefined)
  assert.equal(trial.root, '.data/preview/web')
  assert.notEqual(trial.root, standard.root)
})

test('both demo sites have independent web builds and only use memory', () => {
  const env = { PORT: '4317', DATA_DIR: '.data/postgres', DATABASE_URL: 'postgres://example.invalid/db' }
  const demo = installation(['--social-demo'], env)
  const trial = installation(['--social-demo', '--preview'], env)
  assert.deepEqual([demo.port, trial.port], [4318, 4320])
  assert.deepEqual([demo.root, trial.root], ['.data/social-web', '.data/preview/social-web'])
  for (const instance of [demo, trial]) {
    assert.equal(instance.socialDemo, true)
    assert.equal(instance.dataDir, 'memory://')
    assert.equal(instance.databaseUrl, undefined)
  }
})
