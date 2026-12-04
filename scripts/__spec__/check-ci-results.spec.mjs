import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'check-ci-results.sh'
)

const run = (results, env = {}) =>
  spawnSync('bash', [script, results], {
    encoding: 'utf8',
    env: {...process.env, SUITES: '', SUITE_RESULTS: '', ...env}
  })

test('passes when every job succeeded or was skipped', () => {
  const result = run('success success skipped success')
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('fails on the results a dropped runner queue reports', () => {
  const result = run(
    'abandoned abandoned abandoned abandoned success abandoned abandoned abandoned'
  )
  assert.equal(result.status, 1)
  assert.match(result.stdout, /ended as abandoned/)
})

for (const state of ['failure', 'cancelled', 'timed_out', 'unknown']) {
  test(`fails on a job that ended as ${state}`, () => {
    assert.equal(run(`success ${state} success`).status, 1)
  })
}

test('fails on no results at all', () => {
  assert.equal(run('').status, 1)
})

test('passes with every suite skipped when the change reaches none', () => {
  const result = run('success success skipped skipped', {
    SUITES: 'false',
    SUITE_RESULTS: 'skipped skipped'
  })
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('passes when the change reaches the suites and each one ran', () => {
  const result = run('success success skipped success success', {
    SUITES: 'true',
    SUITE_RESULTS: 'success success'
  })
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

for (const suites of ['true', '']) {
  test(`fails on a skipped suite when the change set said "${suites}"`, () => {
    const result = run('success success skipped success', {
      SUITES: suites,
      SUITE_RESULTS: 'success skipped'
    })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /a suite ended as skipped/)
  })
}

for (const state of ['failure', 'cancelled']) {
  test(`fails on a suite that ended as ${state} with the suites skipped`, () => {
    const result = run(`success ${state} skipped`, {
      SUITES: 'false',
      SUITE_RESULTS: `${state} skipped`
    })
    assert.equal(result.status, 1)
  })
}
