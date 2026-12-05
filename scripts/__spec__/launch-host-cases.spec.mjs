import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {
  CASE_SETS,
  judge,
  projectDir,
  readCodes,
  windowsBrowserPids
} from '../launch-host-cases.mjs'
import {job, readWorkflow, runText} from '../lib/workflow-yaml.mjs'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'launch-host-cases.mjs'
)
const lane = readWorkflow('launch-hosts.yml')
const all = Object.values(CASE_SETS).flat()

/** @returns {import('../launch-host-cases.mjs').Seen} */
function seen(over = {}) {
  return {
    exitCode: null,
    codes: [],
    readyStatus: undefined,
    listening: true,
    output: '',
    newWindowsBrowsers: [],
    commands: [],
    binaryPath: undefined,
    ...over
  }
}

test('every case has its own name and expects something', () => {
  const ids = all.map((entry) => entry.id)

  assert.equal(new Set(ids).size, ids.length)

  for (const entry of all) {
    assert.ok(Object.keys(entry.expect).length > 0, entry.id)
  }
})

test('the sets cover the rules the launch code holds for WSL and Snap', () => {
  const codes = (name) =>
    CASE_SETS[name].map((entry) => entry.expect.code).filter(Boolean)

  assert.ok(codes('wsl-bare').includes('E_BROWSER_NOT_FOUND'))
  assert.ok(codes('wsl-bare').includes('E_BROWSER_BINARY_INVALID'))
  assert.ok(codes('wsl').includes('E_NO_DISPLAY'))
  assert.ok(codes('snap').includes('E_BROWSER_LAUNCH'))

  for (const browser of ['chrome', 'firefox']) {
    assert.ok(
      CASE_SETS.wsl.some(
        (entry) => entry.browser === browser && entry.expect.ready
      ),
      `${browser} must reach ready under WSL`
    )
  }

  assert.ok(
    CASE_SETS.wsl.some(
      (entry) => entry.command === 'start' && entry.expect.exit === 1
    )
  )

  for (const place of ['outside', 'dot']) {
    for (const browser of ['firefox', 'chromium']) {
      assert.ok(
        CASE_SETS.snap.some(
          (entry) =>
            entry.place === place &&
            entry.browser === browser &&
            entry.expect.notSpawned
        ),
        `a Snap ${browser} in a ${place} folder must be refused before spawn`
      )
    }
  }

  assert.ok(
    CASE_SETS.snap.some(
      (entry) =>
        entry.place === 'outside' && entry.expect.ready && entry.expect.notFrom
    ),
    'a browser that is not a Snap must still launch outside home'
  )
})

test('no WSL case lets a Windows browser start, and only a pinned path may be named', () => {
  for (const entry of [...CASE_SETS['wsl-bare'], ...CASE_SETS.wsl]) {
    assert.equal(entry.expect.noWindowsBrowser, true, entry.id)

    const pinsWindowsPath = Boolean(entry.pin?.[1].startsWith('/mnt/c'))

    assert.equal(
      Boolean(entry.expect.noWindowsPath),
      !pinsWindowsPath,
      entry.id
    )
  }
})

test('a case that expects ready runs headless, since no case has a display', () => {
  for (const entry of all) {
    if (entry.expect.ready) assert.equal(entry.headless, true, entry.id)
  }
})

test('a project lands in home, in a dot folder of home, or outside it', () => {
  const roots = {home: '/home/dev', outside: '/opt/launch-hosts'}
  const at = (place) =>
    projectDir(
      {id: 'a', command: 'dev', browser: 'x', place, expect: {}},
      roots
    )

  assert.equal(at(undefined), path.join('/home/dev', 'launch-hosts', 'a'))
  assert.equal(at('dot'), path.join('/home/dev', '.launch-hosts', 'a'))
  assert.equal(at('outside'), path.join('/opt/launch-hosts', 'a'))
})

test('codes are read from every text, once each', () => {
  assert.deepEqual(
    readCodes([
      'ERROR E_NO_DISPLAY no display',
      '{"code":"E_NO_DISPLAY"}\n{"code":"E_BROWSER_LAUNCH"}',
      'FILE_NOT_A_CODE and E_ alone'
    ]),
    ['E_BROWSER_LAUNCH', 'E_NO_DISPLAY']
  )
})

test('only browsers are read from the Windows process list', () => {
  const csv = [
    '"System Idle Process","0","Services","0","8 K"',
    '"chrome.exe","4312","Console","1","120,000 K"',
    '"MsEdge.exe","980","Console","1","90,000 K"',
    '"msedgewebview2.exe","77","Console","1","9,000 K"',
    '"firefox.exe","51","Console","1","9,000 K"',
    ''
  ].join('\r\n')

  assert.deepEqual(windowsBrowserPids(csv), ['4312', '980', '51'])
})

test('a ready session passes, and one that is not ready says what it read', () => {
  const expect = {ready: true, serving: true}

  assert.deepEqual(judge(expect, seen({readyStatus: 'ready'})), [])
  assert.match(
    judge(expect, seen({readyStatus: 'starting'}))[0],
    /read "starting"/
  )

  assert.match(
    judge(expect, seen({readyStatus: 'ready', exitCode: 1}))[0],
    /exit 1/
  )

  assert.match(
    judge(expect, seen({readyStatus: 'ready', listening: false}))[0],
    /port did not answer/
  )

  assert.match(
    judge(expect, seen({readyStatus: 'ready', codes: ['E_BROWSER_LAUNCH']}))[0],
    /reported E_BROWSER_LAUNCH/
  )
})

test('a refusal needs its code and, where asked, its exit code', () => {
  const expect = {code: 'E_NO_DISPLAY', exit: 1}

  assert.deepEqual(
    judge(expect, seen({codes: ['E_NO_DISPLAY'], exitCode: 1})),
    []
  )

  assert.match(
    judge(expect, seen({codes: ['E_BROWSER_NOT_FOUND'], exitCode: 1}))[0],
    /no E_NO_DISPLAY .*saw E_BROWSER_NOT_FOUND/
  )

  assert.match(
    judge(expect, seen({codes: ['E_NO_DISPLAY']}))[0],
    /still running/
  )

  assert.match(
    judge(expect, seen({codes: ['E_NO_DISPLAY'], exitCode: 0}))[0],
    /exited 0, expected 1/
  )
})

test('a Windows browser, a Windows path or a spawned Snap fails the case', () => {
  assert.match(
    judge({noWindowsBrowser: true}, seen({newWindowsBrowsers: ['4312']}))[0],
    /pid 4312/
  )

  assert.match(
    judge({noWindowsBrowser: true}, seen({newWindowsBrowsers: null}))[0],
    /could not be read/
  )

  assert.match(
    judge(
      {noWindowsPath: true},
      seen({output: 'try --chromium-binary /mnt/c/x'})
    )[0],
    /\/mnt\/c/
  )

  assert.match(
    judge(
      {notSpawned: '/snap/firefox/'},
      seen({commands: ['/snap/firefox/123/usr/lib/firefox/firefox -profile x']})
    )[0],
    /was started/
  )

  assert.deepEqual(
    judge({notSpawned: '/snap/firefox/'}, seen({commands: ['node cli dev']})),
    []
  )
})

test('a case about a packaged browser fails when the binary is a Snap or absent', () => {
  const expect = {notFrom: '/snap/'}

  assert.deepEqual(
    judge(expect, seen({binaryPath: '/usr/lib/firefox/firefox.sh'})),
    []
  )

  assert.match(
    judge(expect, seen({binaryPath: '/snap/bin/firefox'}))[0],
    /under \/snap\//
  )

  assert.match(judge(expect, seen())[0], /does not exist/)
})

test('an unknown set or a missing CLI ends with a usage error', () => {
  const unknown = spawnSync(process.execPath, [script, '--set', 'nope'], {
    encoding: 'utf8'
  })

  assert.equal(unknown.status, 2)
  assert.match(unknown.stderr, /--set got "nope"\. Use wsl-bare, wsl, snap\./)

  const noCli = spawnSync(
    process.execPath,
    [script, '--set', 'snap', '--cli', path.join(script, 'missing')],
    {encoding: 'utf8'}
  )

  assert.equal(noCli.status, 2)
  assert.match(noCli.stderr, /is not a file/)
})

test('the lane runs nightly, on request, and for a change to the browser code', () => {
  assert.ok(lane.on.schedule.length === 1)
  assert.ok('workflow_dispatch' in lane.on)
  assert.ok(
    lane.on.pull_request.paths.includes('programs/extension/browsers/**')
  )

  assert.ok(
    lane.on.pull_request.paths.includes('scripts/launch-host-cases.mjs')
  )

  assert.equal(lane.on.push, undefined)
})

test('both hosts run every set against the CLI built from the checkout', () => {
  const wsl = runText(job(lane, 'wsl'))
  const snap = runText(job(lane, 'snap'))

  assert.equal(job(lane, 'wsl')['runs-on'], 'windows-latest')
  assert.equal(job(lane, 'snap')['runs-on'], 'ubuntu-latest')

  for (const text of [wsl, snap]) {
    assert.match(text, /pnpm compile/)
    assert.match(text, /--cli \S*programs\/extension\/bin\/extension\.cjs/)
    assert.doesNotMatch(text, /npx|npm install extension/)
  }

  const wslSets = [...wsl.matchAll(/--set (\S+)/g)].map((match) => match[1])

  // The bare set must run before the step that installs the Linux browsers.
  assert.deepEqual(wslSets, ['wsl-bare', 'wsl'])
  assert.ok(wsl.indexOf('--set wsl-bare') < wsl.indexOf('google-chrome-stable'))
  assert.ok(wsl.indexOf('google-chrome-stable') < wsl.indexOf('--set wsl '))
  assert.deepEqual(
    [...snap.matchAll(/--set (\S+)/g)].map((match) => match[1]),
    ['snap']
  )

  assert.match(snap, /snap install firefox/)
  assert.match(snap, /snap install chromium/)
})

test('a red run of main lands in the issue tracker, one lane per host', () => {
  const report = job(lane, 'report')
  const text = runText(report)

  assert.deepEqual(report.needs, ['wsl', 'snap'])
  assert.equal(report.permissions.issues, 'write')
  assert.match(text, /report-red-lane\.sh "Launch under WSL"/)
  assert.match(text, /close-red-lane\.sh "Launch under WSL"/)
  assert.match(text, /report-red-lane\.sh "Launch with Snap browsers"/)
  assert.match(text, /close-red-lane\.sh "Launch with Snap browsers"/)
})

test('the lane is advisory: CI and the release do not wait for it', () => {
  for (const file of ['ci.yml', 'publish-release.yml']) {
    assert.doesNotMatch(
      JSON.stringify(readWorkflow(file)),
      /launch-hosts|launch-host-cases/
    )
  }
})
