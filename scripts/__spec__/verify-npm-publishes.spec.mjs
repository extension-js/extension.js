import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {anyStep, expr, job, readWorkflow} from '../lib/workflow-yaml.mjs'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'verify-npm-publishes.sh'
)
const release = readWorkflow('publish-release.yml')
const PACKAGES = {
  'programs/create': 'extension-create',
  'programs/develop': 'extension-develop',
  'programs/install': 'extension-install'
}

// A stand-in npm. `view` marks its package as looked at, then answers visible
// only once every package in STUB_TOGETHER was looked at, which a serial wait
// can never reach. A package named in STUB_HIDDEN is never visible, and its
// second publish answers 409. It writes only under the state folder it is given.
const STUB = `#!/usr/bin/env bash
if [ "$1" = "view" ]; then
  name="\${2%%@*}"
  : > "$STUB_STATE/seen-$name"
  case " $STUB_HIDDEN " in *" $name "*) exit 1 ;; esac
  for other in $STUB_TOGETHER; do
    [ -f "$STUB_STATE/seen-$other" ] || exit 1
  done
  echo 1.0.0-canary.1
  exit 0
fi
if [ "$1" = "publish" ]; then
  echo 'npm error 409 Conflict - Cannot publish over previously staged version "1.0.0-canary.1".'
  exit 1
fi
if [ "$1" = "stage" ]; then
  echo '[{"id":"stg_9","version":"1.0.0-canary.1"}]'
  exit 0
fi
exit 2
`

function run({dirs = Object.keys(PACKAGES), hidden = '', polls = '40'} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-publishes-'))
  const bin = path.join(dir, 'bin')
  const state = path.join(dir, 'state')

  fs.mkdirSync(bin)
  fs.mkdirSync(state)
  fs.writeFileSync(path.join(bin, 'npm'), STUB, {mode: 0o755})

  for (const [folder, name] of Object.entries(PACKAGES)) {
    fs.mkdirSync(path.join(dir, folder), {recursive: true})
    fs.writeFileSync(
      path.join(dir, folder, 'package.json'),
      JSON.stringify({name, version: '1.0.0-canary.1'})
    )
  }

  try {
    return spawnSync('bash', [script, 'canary', ...dirs], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        VERIFY_NPM_POLLS: polls,
        VERIFY_NPM_INTERVAL: '0.1',
        STUB_STATE: state,
        STUB_HIDDEN: hidden,
        STUB_TOGETHER: dirs.map((folder) => PACKAGES[folder]).join(' ')
      }
    })
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('waits for every package at once and names each one it verified', () => {
  const result = run()

  assert.equal(result.status, 0, result.stdout + result.stderr)

  for (const [folder, name] of Object.entries(PACKAGES)) {
    assert.match(
      result.stdout,
      new RegExp(
        `^\\[${folder}\\] Found ${name}@1\\.0\\.0-canary\\.1 on npm\\.$`,
        'm'
      )
    )

    assert.match(
      result.stdout,
      new RegExp(`^\\[${folder}\\] verified\\.$`, 'm')
    )
  }

  assert.match(result.stdout, /^All 3 packages are visible on npm\.$/m)
})

test('one package npm holds fails the step and the others are still verified', () => {
  const result = run({hidden: 'extension-develop', polls: '3'})

  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /^\[programs\/create\] verified\.$/m)
  assert.match(result.stdout, /^\[programs\/install\] verified\.$/m)
  assert.doesNotMatch(result.stdout, /^\[programs\/develop\] verified\.$/m)
  assert.match(result.stderr, /^1 of 3 packages were not verified on npm\.$/m)
})

test('a failed package prints its log again in a group with its annotation bare', () => {
  const result = run({hidden: 'extension-develop', polls: '3'})
  const group = result.stdout.slice(
    result.stdout.indexOf('::group::programs/develop was not verified'),
    result.stdout.indexOf('::endgroup::')
  )

  assert.match(
    group,
    /^::error::npm is holding extension-develop@1\.0\.0-canary\.1 for approval as stage stg_9\./m
  )

  assert.match(
    group,
    /^Verifying extension-develop@1\.0\.0-canary\.1 is visible on npm\.\.\.$/m
  )

  assert.doesNotMatch(group, /extension-create/)
})

test('no package to verify passes without a wait', () => {
  const result = run({dirs: []})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'No package to verify.\n')
})

test('a folder that does not exist fails the step', () => {
  const result = run({dirs: ['programs/create', 'programs/missing']})

  assert.equal(result.status, 1)
  assert.match(result.stderr, /^1 of 2 packages were not verified on npm\.$/m)
})

// The release step's shell with the verify script as a stand-in that prints
// the folders it was handed.
function verifyStep(exists) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-step-'))

  fs.mkdirSync(path.join(dir, 'scripts'))
  fs.writeFileSync(
    path.join(dir, 'scripts', 'verify-npm-publishes.sh'),
    '#!/bin/bash\necho "$#:$*"\n'
  )

  fs.writeFileSync(
    path.join(dir, 'step.sh'),
    anyStep(
      release,
      'Verify publish (extension-create, extension-develop, extension-install)'
    ).run
  )

  try {
    return spawnSync('bash', ['-e', 'step.sh'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        TAG: 'canary',
        CREATE_EXISTS: exists.create,
        DEVELOP_EXISTS: exists.develop,
        INSTALL_EXISTS: exists.install
      }
    })
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('the release verifies only the packages this run published', () => {
  const all = verifyStep({create: 'false', develop: 'false', install: 'false'})

  assert.equal(all.status, 0, all.stderr)
  assert.equal(
    all.stdout,
    '4:canary programs/create programs/develop programs/install\n'
  )

  const resumed = verifyStep({
    create: 'true',
    develop: 'false',
    install: 'true'
  })

  assert.equal(resumed.stdout, '2:canary programs/develop\n')

  const none = verifyStep({create: 'true', develop: 'true', install: 'true'})

  assert.equal(none.status, 0, none.stderr)
  assert.equal(none.stdout, '1:canary\n')
})

test('extension is published only after npm serves the three it depends on', () => {
  const names = job(release, 'publish').steps.map((entry) => entry.name)
  const order = [
    'Publish extension-create [OIDC+provenance]',
    'Publish extension-develop [OIDC+provenance]',
    'Publish extension-install [OIDC+provenance]',
    'Verify publish (extension-create, extension-develop, extension-install)',
    'Publish extension [OIDC+provenance]',
    'Verify publish (extension)',
    'Verify the published tarball carries the shipped invariants'
  ].map((name) => names.indexOf(name))

  assert.ok(
    order.every((at) => at !== -1),
    names.join('\n')
  )

  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b)
  )

  assert.equal(
    names.filter((name) => name.startsWith('Verify publish (')).length,
    2
  )

  const step = anyStep(
    release,
    'Verify publish (extension-create, extension-develop, extension-install)'
  )

  assert.equal(step.if, undefined)
  assert.deepEqual(step.env, {
    TAG: expr('steps.validate.outputs.tag'),
    CREATE_EXISTS: expr('steps.check_create.outputs.exists'),
    DEVELOP_EXISTS: expr('steps.check_develop.outputs.exists'),
    INSTALL_EXISTS: expr('steps.check_install.outputs.exists')
  })
})
