import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {anyStep, job, readWorkflow} from '../lib/workflow-yaml.mjs'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'announcement-status.sh'
)
const release = readWorkflow('publish-release.yml')

// A stand-in gh that keeps commit statuses as files, one per sha and context,
// and logs every call. It writes only under the state folder it is given.
const STUB = `#!/usr/bin/env node
const fs = require('fs')
const path = require('path')
const args = process.argv.slice(2)
const state = process.env.STUB_STATE
fs.appendFileSync(path.join(state, 'calls'), args.join(' ') + '\\n')
const route = args.find((arg) => arg.startsWith('repos/'))
const field = (name) => {
  const at = args.findIndex((arg, i) => args[i - 1] === '-f' && arg.startsWith(name + '='))
  return at === -1 ? undefined : args[at].slice(name.length + 1)
}
const file = (sha, context) => path.join(state, sha + '-' + context.replace('/', '_'))
let match = route.match(/statuses\\/([0-9a-f]+)$/)
if (match) {
  fs.writeFileSync(file(match[1], field('context')), field('state'))
  process.exit(0)
}
match = route.match(/commits\\/([0-9a-f]+)\\/status/)
if (match) {
  const context = args[args.indexOf('--jq') + 1].match(/release\\/announce-[a-z]+/)[0]
  const target = file(match[1], context)
  if (fs.existsSync(target)) console.log(fs.readFileSync(target, 'utf8'))
  process.exit(0)
}
process.exit(2)
`

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'announce-status-'))
  const bin = path.join(dir, 'bin')
  const state = path.join(dir, 'state')
  const repo = path.join(dir, 'repo')

  fs.mkdirSync(bin)
  fs.mkdirSync(state)
  fs.mkdirSync(repo)
  fs.writeFileSync(path.join(state, 'calls'), '')
  fs.writeFileSync(path.join(bin, 'gh'), STUB, {mode: 0o755})

  const git = (...args) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      // The machine's git config may sign or annotate every tag.
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1'
      }
    }).trim()

  git('init', '-q')
  git(
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'Release stable v4.4.5'
  )

  git('tag', 'v4.4.5')
  git(
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'Move the changelog'
  )

  const sha = git('rev-parse', 'v4.4.5^{commit}')
  const status = (...args) =>
    spawnSync('bash', [script, ...args], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        GITHUB_REPOSITORY: 'owner/repo',
        STUB_STATE: state
      }
    })
  const calls = () =>
    fs
      .readFileSync(path.join(state, 'calls'), 'utf8')
      .split('\n')
      .filter(Boolean)

  return {sha, status, calls, done: () => fs.rmSync(dir, {recursive: true})}
}

test('a tagged release owes each channel on its tagged commit, not on HEAD', () => {
  const {sha, status, calls, done} = setup()

  try {
    const owe = status('owe', '4.4.5', 'discord', 'x')

    assert.equal(owe.status, 0, owe.stderr)
    assert.equal(calls().length, 2)

    for (const channel of ['discord', 'x']) {
      assert.ok(
        calls().some(
          (call) =>
            call.includes(`repos/owner/repo/statuses/${sha}`) &&
            call.includes('state=pending') &&
            call.includes(`context=release/announce-${channel}`)
        ),
        calls().join('\n')
      )
    }
  } finally {
    done()
  }
})

test('a resume posts what an earlier run never reached, and never twice', () => {
  const {status, done} = setup()

  try {
    status('owe', '4.4.5', 'discord', 'x')

    // The first run posted on Discord, then stopped before X.
    assert.equal(status('owed', '4.4.5', 'discord').stdout, 'true\n')
    assert.equal(status('record', '4.4.5', 'discord', 'Posted').status, 0)

    // The resume posts X alone, and a second resume posts nothing.
    assert.equal(status('owed', '4.4.5', 'discord').stdout, 'false\n')
    assert.equal(status('owed', '4.4.5', 'x').stdout, 'true\n')
    assert.equal(status('record', '4.4.5', 'x', 'Posted').status, 0)
    assert.equal(status('owed', '4.4.5', 'x').stdout, 'false\n')
  } finally {
    done()
  }
})

test('a release tagged before the record owes nothing', () => {
  const {status, done} = setup()

  try {
    const result = status('owed', '4.4.5', 'discord')

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, 'false\n')
  } finally {
    done()
  }
})

test('a version with no tag fails instead of reading another commit', () => {
  const {status, calls, done} = setup()

  try {
    assert.notEqual(status('owed', '9.9.9', 'discord').status, 0)
    assert.deepEqual(calls(), [])
  } finally {
    done()
  }
})

test('the release owes its announcements at the tag and records each one it posts', () => {
  const publish = job(release, 'publish')
  const names = publish.steps.map((entry) => entry.name)
  const order = [
    'Push the release commit and tag',
    'Mark the announcements of this stable release as owed',
    // Owed before the release exists, so a run that fails creating it is
    // still announced by the run that resumes it.
    'Create GitHub Release',
    'Publish extension [OIDC+provenance]',
    'Wait until every tarball downloads',
    'Read which announcements are owed',
    'Check Discord webhook secret for stable release',
    'Notify Discord for stable release',
    'Record the Discord announcement',
    'Announce on X (Twitter)',
    'Record the X announcement'
  ].map((name) => names.indexOf(name))

  assert.ok(
    order.every((at) => at !== -1),
    names.join('\n')
  )

  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b)
  )

  assert.equal(publish.permissions.statuses, 'write')

  const owe = anyStep(
    release,
    'Mark the announcements of this stable release as owed'
  )

  assert.match(owe.if, /steps\.validate\.outputs\.resume != 'true'/)
  assert.match(owe.run, /announcement-status\.sh owe "\$VERSION" discord x$/)

  // A resumed run reads the record, it never owes the release again.
  assert.doesNotMatch(
    anyStep(release, 'Read which announcements are owed').if,
    /resume/
  )

  assert.match(
    anyStep(release, 'Record the Discord announcement').if,
    /steps\.notify_discord\.outcome == 'success'/
  )

  assert.match(
    anyStep(release, 'Record the X announcement').if,
    /steps\.announce_x\.outcome == 'success'/
  )

  // A channel with no secret is recorded as skipped, or it would stay owed.
  assert.match(
    anyStep(release, 'Check Discord webhook secret for stable release').run,
    /announcement-status\.sh record "\$VERSION" discord "Skipped/
  )
})
