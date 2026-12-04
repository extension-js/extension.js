import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {
  CI_WORKFLOW,
  changedFiles,
  INERT_SCRIPTS,
  isInert,
  readChangeSet
} from '../ci-change-set.mjs'
import {expr, job, readWorkflow, runText, step} from '../lib/workflow-yaml.mjs'

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
)
const script = path.join(root, 'scripts', 'ci-change-set.mjs')

const SUITE_GATE = "needs.changes.outputs.suites == 'true'"
const GATED_JOBS = [
  'tests',
  'smoke-npx',
  'bundled-extensions',
  'deno-runtime',
  'bun-runtime',
  'tests-windows-develop',
  'tests-windows-cli'
]
const ALWAYS_JOBS = ['changes', 'quality', 'ci-passed']

const INERT_FILES = [
  'README.md',
  'CHANGELOG.md',
  'RELEASE_HIGHLIGHTS.md',
  'LICENSE',
  'docs/RELEASING.md',
  'docs/images/logo.png',
  '.github/FUNDING.yml',
  '.github/dependabot.yml',
  '.github/actions/setup/action.yml',
  '.github/workflows/publish-release.yml',
  '.github/workflows/e2e-smoke.yml',
  'scripts/__spec__/workflow-lanes.spec.mjs',
  'scripts/report-red-lane.sh',
  'scripts/generate-release-notes.mjs'
]

const LIVE_FILES = [
  CI_WORKFLOW,
  'package.json',
  'pnpm-lock.yaml',
  'turbo.json',
  '.gitignore',
  'programs/develop/index.ts',
  'programs/create/README.md',
  'programs/extension/package.json',
  'extensions/extension-js-devtools/manifest.json',
  'scripts/ci-change-set.mjs',
  'scripts/run-test.mjs',
  'scripts/smoke-npx.mjs',
  'scripts/lib/spec-temp-folder.mjs',
  'scripts/a-script-added-later.mjs'
]

for (const file of INERT_FILES) {
  test(`a change to ${file} reaches no suite`, () => {
    assert.equal(isInert(file), true)
    assert.equal(readChangeSet('pull_request', [file]).suites, false)
  })
}

for (const file of LIVE_FILES) {
  test(`a change to ${file} runs the suites`, () => {
    assert.equal(isInert(file), false)

    const read = readChangeSet('pull_request', ['README.md', file])
    assert.equal(read.suites, true)
    assert.match(read.reason, /1 of 2 changed files reach a suite/)
  })
}

for (const eventName of ['push', 'workflow_dispatch', 'schedule', 'local']) {
  test(`a ${eventName} run reads every suite whatever changed`, () => {
    assert.equal(readChangeSet(eventName, ['README.md']).suites, true)
    assert.equal(readChangeSet(eventName, []).suites, true)
  })
}

test('a pull request whose files cannot be read runs the suites', () => {
  assert.equal(readChangeSet('pull_request', null).suites, true)
  assert.equal(readChangeSet('pull_request', []).suites, true)
})

function repoWithPullRequest(files) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'change-set-'))
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=spec', '-c', 'user.email=spec@example.com', ...args],
      {cwd: repo, encoding: 'utf8', stdio: 'pipe'}
    )

  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), {recursive: true})
    fs.writeFileSync(path.join(repo, file), text)
  }

  git('init', '--quiet', '--initial-branch=main')
  write('README.md', 'base\n')
  write('programs/develop/index.ts', 'base\n')
  git('add', '.')
  git('commit', '--quiet', '--no-verify', '-m', 'base')
  git('checkout', '--quiet', '-b', 'change')

  for (const file of files) write(file, 'changed\n')

  git('add', '.')
  git('commit', '--quiet', '--no-verify', '--allow-empty', '-m', 'change')
  git('checkout', '--quiet', 'main')
  write('LICENSE', 'moved on\n')
  git('add', '.')
  git('commit', '--quiet', '--no-verify', '-m', 'main moved on')

  return {repo, git}
}

function runIn(repo, eventName) {
  const output = path.join(repo, `github-output-${eventName}.txt`)
  const result = spawnSync(process.execPath, [script], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: eventName,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: ''
    }
  })

  return {
    ...result,
    output: fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : ''
  }
}

test('the merge commit of a pull request names only what it changes', () => {
  const {repo, git} = repoWithPullRequest(['README.md', 'docs/guide.md'])

  try {
    git('merge', '--quiet', '--no-ff', '--no-verify', '-m', 'merge', 'change')

    assert.deepEqual(changedFiles(repo), ['README.md', 'docs/guide.md'])

    const result = runIn(repo, 'pull_request')
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.output, 'suites=false\n')
    assert.match(result.stdout, /^Suites are skipped: none of the 2 changed/)

    assert.equal(runIn(repo, 'push').output, 'suites=true\n')
  } finally {
    fs.rmSync(repo, {recursive: true, force: true})
  }
})

test('a pull request that touches a package runs the suites', () => {
  const {repo, git} = repoWithPullRequest([
    'README.md',
    'programs/develop/index.ts'
  ])

  try {
    git('merge', '--quiet', '--no-ff', '--no-verify', '-m', 'merge', 'change')

    const result = runIn(repo, 'pull_request')
    assert.equal(result.output, 'suites=true\n')
    assert.match(result.stdout, /programs\/develop\/index\.ts/)
  } finally {
    fs.rmSync(repo, {recursive: true, force: true})
  }
})

test('a file moved out of a package still runs the suites', () => {
  const {repo, git} = repoWithPullRequest([])

  try {
    git('checkout', '--quiet', 'change')
    fs.mkdirSync(path.join(repo, 'docs'))
    git('mv', 'programs/develop/index.ts', 'docs/index.ts')
    git('commit', '--quiet', '--no-verify', '-m', 'move')
    git('checkout', '--quiet', 'main')
    git('merge', '--quiet', '--no-ff', '--no-verify', '-m', 'merge', 'change')

    assert.deepEqual(changedFiles(repo), [
      'docs/index.ts',
      'programs/develop/index.ts'
    ])

    assert.equal(runIn(repo, 'pull_request').output, 'suites=true\n')
  } finally {
    fs.rmSync(repo, {recursive: true, force: true})
  }
})

test('a checkout that is not a merge commit runs the suites', () => {
  const {repo} = repoWithPullRequest(['README.md'])

  try {
    assert.equal(changedFiles(repo), null)
    assert.equal(runIn(repo, 'pull_request').output, 'suites=true\n')
  } finally {
    fs.rmSync(repo, {recursive: true, force: true})
  }
})

test('no file that a suite can read names an inert script', () => {
  const tracked = execFileSync('git', ['ls-files'], {
    cwd: root,
    encoding: 'utf8'
  })
    .split('\n')
    .filter(Boolean)

  for (const inert of INERT_SCRIPTS) {
    assert.ok(tracked.includes(inert), `${inert} is not a tracked file`)
  }

  const live = tracked.filter(
    (file) =>
      !isInert(file) &&
      file !== 'scripts/ci-change-set.mjs' &&
      file !== CI_WORKFLOW &&
      fs.statSync(path.join(root, file)).size < 1024 * 1024
  )
  const names = INERT_SCRIPTS.map((file) => path.basename(file))
  const offenders = []

  for (const file of live) {
    const text = fs.readFileSync(path.join(root, file), 'utf8')

    for (const name of names) {
      if (text.includes(name)) offenders.push(`${file} names ${name}`)
    }
  }

  const ci = readWorkflow('ci.yml')

  for (const id of [...GATED_JOBS, 'tests-node']) {
    const text = runText(job(ci, id))

    for (const name of names) {
      if (text.includes(name)) offenders.push(`CI job ${id} runs ${name}`)
    }
  }

  assert.deepEqual(offenders, [])
})

test('the change set job reads the merge commit with no outside action', () => {
  const ci = readWorkflow('ci.yml')
  const changes = job(ci, 'changes')

  assert.equal(changes.needs, undefined)
  assert.equal(changes.if, undefined)
  assert.equal(changes.outputs.suites, expr('steps.read.outputs.suites'))
  assert.deepEqual(
    changes.steps.map((entry) => entry.uses?.split('@')[0]).filter(Boolean),
    ['actions/checkout']
  )

  assert.equal(step(changes, 'Checkout').with['fetch-depth'], 2)

  const read = step(changes, 'Read which suites the change can break')
  assert.equal(read.id, 'read')
  assert.equal(read.run, 'node scripts/ci-change-set.mjs')
})

test('every suite waits on the change set and nothing else is gated', () => {
  const ci = readWorkflow('ci.yml')

  assert.deepEqual(
    Object.keys(ci.jobs).sort(),
    [...GATED_JOBS, ...ALWAYS_JOBS, 'tests-node'].sort()
  )

  for (const id of GATED_JOBS) {
    assert.equal(job(ci, id).needs, 'changes', id)
    assert.equal(job(ci, id).if, SUITE_GATE, id)
  }

  assert.equal(job(ci, 'quality').needs, undefined)
  assert.equal(job(ci, 'quality').if, undefined)
  assert.equal(job(ci, 'tests-node').if, "github.event_name != 'pull_request'")
  assert.equal(job(ci, 'tests-node').needs, undefined)
})

test('a pull request always starts CI and main keeps its ignored paths', () => {
  const ci = readWorkflow('ci.yml')

  assert.equal(ci.on.pull_request, null)
  assert.deepEqual(ci.on.push.branches, ['main'])

  for (const pattern of ci.on.push['paths-ignore']) {
    const sample = pattern.replaceAll('**', 'file.md').replaceAll('*', 'README')
    assert.equal(isInert(sample), true, pattern)
  }
})

test('the gate fails on a suite skipped by anything but the change set', () => {
  const ci = readWorkflow('ci.yml')
  const gate = job(ci, 'ci-passed')
  const check = step(gate, 'Check the result of every CI job')

  assert.equal(gate.if, 'always()')
  assert.ok(gate.needs.includes('changes'))
  assert.equal(check.env.SUITES, expr('needs.changes.outputs.suites'))
  assert.deepEqual(
    check.env.SUITE_RESULTS.split(/\s+(?=\$)/),
    GATED_JOBS.map((id) => expr(`needs.${id}.result`))
  )
})
