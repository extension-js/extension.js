import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
)

const BAD_GATEWAY = 'HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)'

// A stand-in gh that records every call and touches nothing on GitHub. It
// fails the first `failures` calls to `failOn`, then answers with issue 779.
function runWithStubGh(
  command,
  args,
  {
    ref = 'refs/heads/main',
    failures = 0,
    failOn = '',
    failText = BAD_GATEWAY,
    env = {}
  }
) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'red-lane-'))
  const calls = path.join(scratch, 'calls.log')
  const failed = path.join(scratch, 'failed.log')
  fs.writeFileSync(
    path.join(scratch, 'gh'),
    [
      '#!/usr/bin/env bash',
      `echo "$*" >> "${calls}"`,
      `if [[ "$1 $2" == "${failOn}"* ]]; then`,
      `  touch "${failed}"`,
      `  if [[ "$(wc -l < "${failed}")" -lt ${failures} ]]; then`,
      `    echo x >> "${failed}"`,
      `    echo "${failText}" >&2`,
      '    exit 1',
      '  fi',
      'fi',
      'if [[ "$1 $2" == "issue list" ]]; then echo 779; fi',
      `if [[ "$1" == "api" && "$*" == *jobs* ]]; then echo '[{"jobs":[]}]'; fi`,
      `if [[ "$1" == "api" && "$*" != *jobs* ]]; then echo '{"conclusion":"success","run_attempt":1}'; fi`,
      ''
    ].join('\n'),
    {mode: 0o755}
  )

  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${scratch}${path.delimiter}${process.env.PATH}`,
        GH_RETRY_DELAY: '0',
        GITHUB_REF: ref,
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'extension-js/extension.js',
        GITHUB_RUN_ID: '1',
        GITHUB_SHA: 'abc',
        RUN_ID: '1',
        ...env
      }
    })

    return {
      ...result,
      calls: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : ''
    }
  } finally {
    fs.rmSync(scratch, {recursive: true, force: true})
  }
}

const runScript = (script, options = {}) =>
  runWithStubGh(
    'bash',
    [path.join(root, 'scripts', script), 'Nightly edge'],
    options
  )

const runRetry = (options) =>
  runWithStubGh(
    'bash',
    [path.join(root, 'scripts', 'gh-retry.sh'), 'issue', 'list'],
    {failOn: 'issue list', ...options}
  )

const callsTo = (result, subcommand) =>
  result.calls.split('\n').filter((line) => line.startsWith(subcommand)).length

const ALWAYS = 99

for (const script of ['report-red-lane.sh', 'close-red-lane.sh']) {
  const act = script === 'report-red-lane.sh' ? 'issue comment' : 'issue close'

  test(`${script} leaves the issue alone on a run of another branch`, () => {
    const result = runScript(script, {
      ref: 'refs/heads/fix/nightly-edge-launch'
    })

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.calls, '')
    assert.match(result.stdout, /Not a run of main/)
  })

  test(`${script} acts from a branch only for a lane that tests the script`, () => {
    const result = runScript(script, {
      ref: 'refs/heads/prove-the-report',
      env: {
        RED_LANE_ANY_REF: '1',
        RED_LANE_TITLE: 'Launch lane report test, not a failure'
      }
    })

    assert.equal(result.status, 0, result.stderr)
    assert.match(
      result.calls,
      /^issue list .*"Launch lane report test, not a failure" in:title/m
    )

    assert.doesNotMatch(result.stdout, /Not a run of main/)
  })

  test(`${script} acts on a run of main`, () => {
    const result = runScript(script)

    assert.equal(result.status, 0, result.stderr)
    assert.match(result.calls, /^issue list /m)
    assert.match(result.calls, new RegExp(`^${act} 779 `, 'm'))
    assert.doesNotMatch(result.stdout, /::warning/)
  })

  for (const failOn of ['issue list', act]) {
    test(`${script} outlives two 502 answers to ${failOn}`, () => {
      const result = runScript(script, {failures: 2, failOn})

      assert.equal(result.status, 0, result.stderr)
      assert.equal(callsTo(result, failOn), 3)
      assert.match(result.calls, new RegExp(`^${act} 779 `, 'm'))
      assert.doesNotMatch(result.stdout, /::warning/)
    })

    test(`${script} warns and passes when ${failOn} never answers`, () => {
      const result = runScript(script, {failures: ALWAYS, failOn})

      assert.equal(result.status, 0, result.stderr)
      assert.equal(callsTo(result, failOn), 4)
      assert.match(
        result.stdout,
        /^::warning title=Red lane bookkeeping skipped::gh issue /m
      )

      assert.match(result.stderr, /HTTP 502/)
    })
  }

  test(`${script} warns and passes on an error no retry can fix`, () => {
    const result = runScript(script, {
      failures: ALWAYS,
      failOn: 'issue list',
      failText: 'HTTP 403: Resource not accessible by integration'
    })

    assert.equal(result.status, 0, result.stderr)
    assert.equal(callsTo(result, 'issue list'), 1)
    assert.match(
      result.stdout,
      /^::warning title=Red lane bookkeeping skipped::/m
    )
  })
}

test('gh-retry.sh prints the answer once after failed attempts', () => {
  const result = runRetry({failures: 3})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, '779\n')
  assert.equal(callsTo(result, 'issue list'), 4)
  assert.match(result.stderr, /failed on attempt 3 of 4/)
})

test('gh-retry.sh gives up with the exit code of gh', () => {
  const result = runRetry({failures: ALWAYS})

  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(callsTo(result, 'issue list'), 4)
})

for (const failText of [
  'HTTP 503: Service Unavailable',
  'Post "https://api.github.com/graphql": read tcp: connection reset by peer',
  'Post "https://api.github.com/graphql": net/http: TLS handshake timeout',
  'Get "https://api.github.com/repos": unexpected EOF',
  'HTTP 403: You have exceeded a secondary rate limit',
  'HTTP 429: Too Many Requests'
]) {
  test(`gh-retry.sh tries again on ${failText}`, () => {
    const result = runRetry({failures: 1, failText})

    assert.equal(result.status, 0, result.stderr)
    assert.equal(callsTo(result, 'issue list'), 2)
  })
}

for (const failText of [
  'HTTP 404: Not Found',
  'HTTP 403: Resource not accessible by integration',
  'HTTP 422: Validation Failed'
]) {
  test(`gh-retry.sh does not try again on ${failText}`, () => {
    const result = runRetry({failures: ALWAYS, failText})

    assert.equal(result.status, 1)
    assert.equal(callsTo(result, 'issue list'), 1)
  })
}

test('the re-run follower outlives a 502 while it reads the run', () => {
  const result = runWithStubGh(
    process.execPath,
    [path.join(root, 'scripts', 'rerun-unacquired-jobs.mjs')],
    {failures: 2, failOn: 'api repos'}
  )

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Run 1 attempt 1: run did not fail/)
  assert.equal(callsTo(result, 'api'), 4)
})
