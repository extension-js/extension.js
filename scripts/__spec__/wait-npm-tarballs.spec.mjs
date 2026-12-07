import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {anyStep, job, readWorkflow} from '../lib/workflow-yaml.mjs'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'wait-npm-tarballs.sh'
)
const release = readWorkflow('publish-release.yml')
const PACKAGES = {
  'programs/create': 'extension-create',
  'programs/develop': 'extension-develop',
  'programs/extension': 'extension',
  'programs/scoped': '@extension-js/scoped'
}

// A stand-in curl. It logs every URL it is asked for and answers 404 for a
// tarball whose file name is in STUB_MISSING until it was asked STUB_LATE
// times, and 404 forever for the plain URL of one in STUB_PLAIN_MISSING.
const STUB = `#!/usr/bin/env bash
url="\${@: -1}"
echo "$url" >> "$STUB_STATE/asked"
file="\${url##*/}"
file="\${file%%\\?*}"
count=$(grep -c "/$file" "$STUB_STATE/asked")
code=200
case " $STUB_MISSING " in *" $file "*) [ "$count" -le "$STUB_LATE" ] && code=404 ;; esac
case "$url" in *\\?*) ;; *)
  case " $STUB_PLAIN_MISSING " in *" $file "*) code=404 ;; esac
esac
printf '%s' "$code"
`

function run({
  dirs = Object.keys(PACKAGES),
  missing = '',
  late = '0',
  plainMissing = '',
  polls = '5'
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-tarballs-'))
  const bin = path.join(dir, 'bin')
  const state = path.join(dir, 'state')

  fs.mkdirSync(bin)
  fs.mkdirSync(state)
  fs.writeFileSync(path.join(state, 'asked'), '')
  fs.writeFileSync(path.join(bin, 'curl'), STUB, {mode: 0o755})

  for (const [folder, name] of Object.entries(PACKAGES)) {
    fs.mkdirSync(path.join(dir, folder), {recursive: true})
    fs.writeFileSync(
      path.join(dir, folder, 'package.json'),
      JSON.stringify({name, version: '4.4.4'})
    )
  }

  try {
    const result = spawnSync('bash', [script, ...dirs], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        NPM_TARBALL_REGISTRY: 'https://registry.test/',
        WAIT_TARBALL_POLLS: polls,
        WAIT_TARBALL_INTERVAL: '0',
        STUB_STATE: state,
        STUB_MISSING: missing,
        STUB_LATE: late,
        STUB_PLAIN_MISSING: plainMissing
      }
    })
    const asked = fs
      .readFileSync(path.join(state, 'asked'), 'utf8')
      .split('\n')
      .filter(Boolean)

    return {...result, asked}
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('asks each tarball at its plain URL and past the CDN cache', () => {
  const result = run()

  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /^All 4 tarballs download\.$/m)

  for (const url of [
    'https://registry.test/extension-create/-/extension-create-4.4.4.tgz',
    'https://registry.test/extension/-/extension-4.4.4.tgz',
    'https://registry.test/@extension-js/scoped/-/scoped-4.4.4.tgz'
  ]) {
    assert.ok(result.asked.includes(url), result.asked.join('\n'))
    assert.ok(
      result.asked.some((asked) => asked.startsWith(`${url}?cache-bust=`)),
      result.asked.join('\n')
    )
  }
})

test('waits for a tarball that answers 404 after its version is listed', () => {
  const result = run({missing: 'extension-develop-4.4.4.tgz', late: '4'})

  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(
    result.stdout,
    /^Waiting for 1 tarball\(s\) to download\.\.\. \(1\/5\)$/m
  )

  assert.match(
    result.stdout,
    /^extension-develop@4\.4\.4 tarball downloads\.$/m
  )

  // A served tarball is not asked again while another one is awaited.
  assert.equal(
    result.asked.filter((url) => url.includes('extension-create-4.4.4.tgz'))
      .length,
    2
  )
})

test('a plain URL the CDN still answers 404 keeps the wait going', () => {
  const result = run({plainMissing: 'extension-4.4.4.tgz', polls: '3'})

  assert.equal(result.status, 1, result.stdout)
  assert.match(
    result.stderr,
    /^::error::extension@4\.4\.4 is listed on npm but its tarball still does not download \(registry 200, plain URL 404\): https:\/\/registry\.test\/extension\/-\/extension-4\.4\.4\.tgz\./m
  )

  assert.doesNotMatch(result.stderr, /extension-create/)
})

test('a package folder without package.json fails at once', () => {
  const result = run({dirs: ['programs/create', 'programs/missing']})

  assert.equal(result.status, 1)
  assert.match(result.stderr, /programs\/missing has no package\.json/)
  assert.deepEqual(result.asked, [])
})

test('the release waits for the tarballs before extension and before the job ends', () => {
  const names = job(release, 'publish').steps.map((entry) => entry.name)
  const order = [
    'Verify publish (extension-create, extension-develop, extension-install)',
    'Wait until the tarballs of extension-create, extension-develop and extension-install download',
    'Publish extension [OIDC+provenance]',
    'Verify publish (extension)',
    'Wait until every tarball downloads',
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

  // A resumed run skips the publish of a package that exists, never the wait.
  const deps = anyStep(
    release,
    'Wait until the tarballs of extension-create, extension-develop and extension-install download'
  )
  const all = anyStep(release, 'Wait until every tarball downloads')

  assert.equal(deps.if, undefined)
  assert.equal(all.if, undefined)
  assert.match(
    deps.run,
    /wait-npm-tarballs\.sh programs\/create programs\/develop programs\/install$/
  )

  assert.match(
    all.run,
    /wait-npm-tarballs\.sh programs\/create programs\/develop programs\/install programs\/extension$/
  )

  // The checks that install the release start only after the publish job.
  for (const name of ['corpus-published', 'templates-published']) {
    assert.equal(job(release, name).needs, 'publish')
  }
})

test('the release is announced only after every tarball downloads', () => {
  const names = job(release, 'publish').steps.map((entry) => entry.name)
  const order = [
    'Publish extension [OIDC+provenance]',
    'Wait until every tarball downloads',
    'Verify the published tarball carries the shipped invariants',
    'Check Discord webhook secret for stable release',
    'Notify Discord for stable release',
    'Announce on X (Twitter)'
  ].map((name) => names.indexOf(name))

  assert.ok(
    order.every((at) => at !== -1),
    names.join('\n')
  )

  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b)
  )

  // A channel posts while the release commit marks it owed, so a resumed run
  // posts what an earlier run never reached, and the Discord link falls back
  // to the tag when this run made no release.
  for (const [name, channel] of [
    ['Check Discord webhook secret for stable release', 'discord'],
    ['Notify Discord for stable release', 'discord'],
    ['Announce on X (Twitter)', 'x']
  ]) {
    const step = anyStep(release, name)

    assert.ok(
      step.if.includes(`steps.owed.outputs.${channel} == 'true'`),
      step.if
    )

    assert.doesNotMatch(step.if, /resume|check_cli/)
  }

  assert.match(
    anyStep(release, 'Notify Discord for stable release').env.RELEASE_URL,
    /steps\.create_release\.outputs\.url \|\| format\('https:\/\/github\.com\/\{0\}\/releases\/tag\/v\{1\}'/
  )
})
