import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {
  browserWindows,
  CASE_SETS,
  CLASSIC_SNAP,
  classicBrowserSnaps,
  commandArgs,
  describeProcess,
  fromRegistry,
  judge,
  launcherOf,
  newWindowsBrowsers,
  PLACES,
  projectDir,
  readCodes,
  readWindowsProcesses,
  readWindowsWindows,
  readXWindows,
  SNAP_WRAPPERS,
  sessionTie,
  verdictOf
} from '../launch-host-cases.mjs'
import {job, readWorkflow, runText} from '../lib/workflow-yaml.mjs'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'launch-host-cases.mjs'
)
const lane = readWorkflow('launch-hosts.yml')
const all = Object.values(CASE_SETS).flat()
const HOSTS = ['wsl', 'wsl1', 'linux', 'snap']

/** @returns {import('../launch-host-cases.mjs').Seen} */
function seen(over = {}) {
  return {
    exitCode: null,
    codes: [],
    readyStatus: undefined,
    wasReady: false,
    listening: true,
    output: '',
    newWindowsBrowsers: [],
    strayWindowsBrowsers: [],
    commands: [],
    binaryPath: undefined,
    registryPackages: null,
    hostMisses: [],
    ...over
  }
}

/**
 * @param {string} name
 * @param {(entry: import('../launch-host-cases.mjs').Case) => unknown} match
 */
function has(name, match) {
  return CASE_SETS[name].some((entry) => Boolean(match(entry)))
}

/** @returns {import('../launch-host-cases.mjs').Case} */
function entryOf(over = {}) {
  return {id: 'a', command: 'dev', browser: 'chrome', expect: {}, ...over}
}

const processes = [
  {pid: 4, parent: 0, name: 'System', command: '', started: 10},
  {
    pid: 900,
    parent: 4,
    name: 'svchost.exe',
    command: 'svchost.exe -k netsvcs',
    started: 20
  },
  {
    pid: 1200,
    parent: 900,
    name: 'wsl.exe',
    command: 'wsl.exe -d Ubuntu',
    started: 30
  },
  {
    pid: 4716,
    parent: 900,
    name: 'msedge.exe',
    command: 'msedge.exe --no-startup-window --win-session-start',
    started: 40
  },
  {
    pid: 5000,
    parent: 1200,
    name: 'chrome.exe',
    command: 'chrome.exe --headless=new about:blank',
    started: 50
  },
  {
    pid: 5001,
    parent: 5000,
    name: 'chrome.exe',
    command: 'chrome.exe --type=renderer',
    started: 51
  },
  {
    pid: 6000,
    parent: 77777,
    name: 'firefox.exe',
    command: 'firefox.exe -profile \\\\wsl.localhost\\Ubuntu\\home\\dev\\p',
    started: 60
  },
  {
    pid: 7000,
    parent: 900,
    name: 'msedgewebview2.exe',
    command: 'webview',
    started: 70
  },
  // Its parent ended, and Windows gave that id to a WSL process started later.
  {
    pid: 8000,
    parent: 8500,
    name: 'firefox.exe',
    command: 'firefox.exe --backgroundtask defaultagent',
    started: 80
  },
  {
    pid: 8500,
    parent: 900,
    name: 'wslhost.exe',
    command: 'wslhost.exe',
    started: 90
  }
]

test('every case of a set has its own name and expects something', () => {
  for (const [name, cases] of Object.entries(CASE_SETS)) {
    const ids = cases.map((entry) => entry.id)

    assert.equal(new Set(ids).size, ids.length, name)

    for (const entry of cases) {
      assert.ok(Object.keys(entry.expect).length > 0, entry.id)
    }
  }
})

test('WSL2 holds every rule for Chrome, Edge and Firefox', () => {
  for (const browser of ['chrome', 'edge', 'firefox']) {
    assert.ok(
      has(
        'wsl-bare',
        (entry) =>
          entry.browser === browser &&
          entry.expect.code === 'E_BROWSER_NOT_FOUND' &&
          entry.expect.serving
      ),
      `${browser} with no Linux browser`
    )

    assert.ok(
      has(
        'wsl-bare',
        (entry) =>
          entry.browser === browser &&
          entry.pin?.[1].endsWith('.exe') &&
          entry.expect.code === 'E_BROWSER_BINARY_INVALID' &&
          entry.expect.exit === 1
      ),
      `${browser} pinned to a Windows binary`
    )

    for (const command of ['dev', 'start', 'preview']) {
      assert.ok(
        has(
          'wsl',
          (entry) =>
            entry.browser === browser &&
            entry.command === command &&
            entry.expect.code === 'E_NO_DISPLAY' &&
            (command === 'dev' ? entry.expect.serving : entry.expect.exit === 1)
        ),
        `${browser} ${command} with no display`
      )
    }

    assert.ok(
      has(
        'wsl',
        (entry) =>
          entry.browser === browser && entry.headless && entry.expect.ready
      ),
      `${browser} headless`
    )

    for (const display of ['xvfb', 'wslg']) {
      assert.ok(
        has(
          'wsl',
          (entry) =>
            entry.browser === browser &&
            entry.display === display &&
            !entry.headless &&
            entry.expect.ready
        ),
        `${browser} headed on ${display}`
      )
    }
  }
})

test('WSL1 ends Chrome and Edge with the upgrade command and lets Firefox reach ready', () => {
  for (const browser of ['chrome', 'edge']) {
    const headless = CASE_SETS.wsl1.find(
      (entry) => entry.browser === browser && entry.headless
    )

    assert.ok(headless, browser)
    assert.equal(headless.expect.notReady, true)
    assert.ok(headless.expect.says?.includes('wsl --set-version'))
    assert.ok(headless.expect.says?.some((text) => text.includes('WSL1')))
  }

  for (const browser of ['chrome', 'edge', 'firefox']) {
    assert.ok(
      has(
        'wsl1',
        (entry) =>
          entry.browser === browser &&
          entry.expect.code === 'E_BROWSER_BINARY_INVALID'
      ),
      `${browser} pinned as a Windows program`
    )

    for (const command of ['dev', 'start', 'preview']) {
      assert.ok(
        has(
          'wsl1',
          (entry) =>
            entry.browser === browser &&
            entry.command === command &&
            entry.expect.code === 'E_NO_DISPLAY'
        ),
        `${browser} ${command} with no display`
      )
    }
  }

  assert.ok(
    has(
      'wsl1',
      (entry) =>
        entry.browser === 'firefox' && entry.headless && entry.expect.ready
    )
  )

  assert.ok(
    has('wsl1', (entry) => entry.expect.code === 'E_BROWSER_BINARY_INVALID')
  )

  for (const command of ['dev', 'start', 'preview']) {
    assert.ok(
      has(
        'wsl1',
        (entry) =>
          entry.command === command && entry.expect.code === 'E_NO_DISPLAY'
      ),
      command
    )
  }
})

test('no WSL case lets the session start a Windows browser, and only a pinned path may be named', () => {
  for (const name of ['wsl-bare', 'wsl', 'wsl1']) {
    for (const entry of CASE_SETS[name]) {
      assert.equal(entry.expect.noWindowsBrowser, true, entry.id)

      const pinsWindowsPath = Boolean(entry.pin?.[1].startsWith('/mnt/c'))

      assert.equal(
        Boolean(entry.expect.noWindowsPath),
        !pinsWindowsPath,
        entry.id
      )
    }
  }
})

test('plain Linux refuses the Chromium family with no display and launches it with one', () => {
  for (const browser of ['chrome', 'edge']) {
    for (const command of ['dev', 'start', 'preview']) {
      assert.ok(
        has(
          'linux',
          (entry) =>
            entry.browser === browser &&
            entry.command === command &&
            entry.expect.code === 'E_NO_DISPLAY' &&
            (command === 'dev' ? entry.expect.serving : entry.expect.exit === 1)
        ),
        `${browser} ${command}`
      )
    }
  }

  for (const browser of ['chrome', 'edge', 'firefox']) {
    assert.ok(
      has(
        'linux',
        (entry) =>
          entry.browser === browser &&
          entry.display === 'xvfb' &&
          !entry.headless &&
          entry.expect.ready
      ),
      `${browser} headed on xvfb`
    )
  }
})

test('the branded Chrome alone is not taken on plain Linux, and the install is named', () => {
  for (const entry of CASE_SETS['linux-bare']) {
    assert.equal(entry.expect.code, 'E_BROWSER_NOT_FOUND', entry.id)
    assert.deepEqual(entry.needs, ['/usr/bin/google-chrome'], entry.id)
    assert.ok(entry.expect.says?.includes('extension install chrome'))
  }

  const linux = runText(job(lane, 'linux'))

  assert.ok(
    linux.indexOf('--set linux-bare') <
      linux.indexOf('extension.cjs" install chrome')
  )

  assert.ok(
    linux.indexOf('extension.cjs" install chrome') <
      linux.indexOf('--set linux ')
  )
})

test('the refusal for no display is still printed at --verbosity warn', () => {
  for (const name of ['wsl', 'linux']) {
    assert.ok(
      has(
        name,
        (entry) =>
          entry.args?.join(' ').includes('--verbosity warn') &&
          entry.expect.code === 'E_NO_DISPLAY' &&
          entry.expect.says?.length
      ),
      name
    )
  }
})

test('a confined Snap is refused before spawn everywhere it cannot read', () => {
  for (const place of ['outside', 'dot', 'tmp', 'srv']) {
    for (const browser of ['firefox', 'chromium']) {
      assert.ok(
        has(
          'snap',
          (entry) =>
            entry.place === place &&
            entry.browser === browser &&
            entry.expect.code === 'E_BROWSER_LAUNCH' &&
            entry.expect.notSpawned
        ),
        `a Snap ${browser} in a ${place} folder must be refused before spawn`
      )
    }
  }
})

test('a Snap launches in home, headless and headed, on a mount and through npx', () => {
  for (const browser of ['firefox', 'chromium']) {
    const ready = (
      /** @type {(entry: import('../launch-host-cases.mjs').Case) => unknown} */ match
    ) =>
      has(
        'snap',
        (entry) =>
          entry.browser === browser && entry.expect.ready && match(entry)
      )

    assert.ok(
      ready((entry) => !entry.place && entry.headless),
      browser
    )

    assert.ok(ready((entry) => entry.display === 'xvfb' && !entry.headless))
    assert.ok(
      ready((entry) => entry.launcher === 'npx' && entry.expect.fromPacks),
      `${browser} through npx`
    )

    assert.ok(
      has(
        'snap-mount-connected',
        (entry) =>
          entry.browser === browser &&
          entry.place === 'mnt' &&
          entry.expect.ready
      )
    )

    assert.ok(
      has(
        'snap-mount-disconnected',
        (entry) =>
          entry.browser === browser &&
          entry.place === 'mnt' &&
          !entry.knownDefect &&
          entry.expect.code === 'E_BROWSER_LAUNCH' &&
          entry.expect.says?.includes('removable-media') &&
          entry.expect.says?.includes('sudo snap connect')
      ),
      `${browser} on a mount with the plug disconnected is refused by name`
    )
  }
})

test('the script Ubuntu ships for a Snap browser is held to the Snap rules', () => {
  for (const browser of /** @type {const} */ (['firefox', 'chromium'])) {
    const wrapped = (
      /** @type {(entry: import('../launch-host-cases.mjs').Case) => unknown} */ match
    ) =>
      has(
        'snap',
        (entry) =>
          entry.browser === browser &&
          entry.pin?.[1] === SNAP_WRAPPERS[browser] &&
          match(entry)
      )

    assert.ok(
      wrapped((entry) => !entry.place && entry.expect.ready),
      `${browser} through its script launches in home`
    )

    assert.ok(
      wrapped(
        (entry) =>
          entry.place === 'outside' &&
          entry.expect.code === 'E_BROWSER_LAUNCH' &&
          entry.expect.notSpawned
      ),
      `${browser} through its script is refused outside home`
    )

    assert.ok(runText(job(lane, 'snap')).includes('launch-lane-$snap-wrapper'))
    assert.match(SNAP_WRAPPERS[browser], /^\/usr\/bin\/[^/]+$/)
  }
})

test('every download in the lane is asked again on a refused connection', () => {
  const downloads = fs
    .readFileSync(
      path.resolve(script, '../../.github/workflows/launch-hosts.yml'),
      'utf8'
    )
    .split('\n')
    .filter((line) => /\bcurl -/.test(line))

  assert.ok(downloads.length > 0)

  for (const line of downloads) {
    assert.match(line, /--retry 5 --retry-all-errors/, line.trim())
  }
})

test('a packaged browser and a classic Snap still launch outside home', () => {
  assert.ok(
    has(
      'snap',
      (entry) =>
        entry.place === 'outside' && entry.expect.ready && entry.expect.notFrom
    )
  )

  assert.ok(
    has(
      'snap',
      (entry) =>
        entry.place === 'outside' &&
        entry.expect.ready &&
        entry.pin?.[1] === `/snap/bin/${CLASSIC_SNAP}`
    )
  )
})

test('every headed launch must put a drawn browser window on its display', () => {
  const headed = all.filter((entry) => entry.display && entry.expect.ready)

  assert.equal(headed.length, 11)

  for (const entry of headed) {
    assert.equal(entry.expect.window, true, entry.id)
  }

  for (const entry of all.filter((each) => !each.display)) {
    assert.equal(entry.expect.window, undefined, entry.id)
  }
})

test('a case that expects ready has a display or runs headless', () => {
  for (const entry of all) {
    if (entry.expect.ready) {
      assert.ok(entry.headless || entry.display, entry.id)
    }
  }
})

test('a project lands in home, in a dot folder of home, or in a named place', () => {
  const at = (/** @type {string | undefined} */ place) =>
    projectDir(entryOf({place}), '/home/dev')

  assert.equal(at(undefined), path.join('/home/dev', 'launch-hosts', 'a'))
  assert.equal(at('dot'), path.join('/home/dev', '.launch-hosts', 'a'))

  for (const place of ['outside', 'tmp', 'srv', 'mnt']) {
    assert.equal(at(place), path.join(String(PLACES[place]), 'a'))
  }

  assert.ok(String(PLACES.tmp).startsWith('/tmp/'))
  assert.ok(String(PLACES.srv).startsWith('/srv/'))
  assert.ok(String(PLACES.mnt).startsWith('/mnt/'))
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

test('the Windows process list is read from one row or many', () => {
  assert.deepEqual(
    readWindowsProcesses(
      '{"ProcessId":7,"ParentProcessId":4,"Name":"chrome.exe","CommandLine":null,"CreationDate":"\\/Date(1796472000123)\\/"}'
    ),
    [
      {
        pid: 7,
        parent: 4,
        name: 'chrome.exe',
        command: '',
        started: 1796472000123
      }
    ]
  )

  assert.equal(
    readWindowsProcesses(
      '[{"ProcessId":7,"ParentProcessId":4,"Name":"a.exe","CommandLine":"a"},{"ProcessId":8,"ParentProcessId":7,"Name":"b.exe","CommandLine":"b"}]'
    ).length,
    2
  )
})

test('a browser is tied to the session by a WSL parent or by its command line', () => {
  const byPid = (/** @type {number} */ pid) =>
    /** @type {import('../launch-host-cases.mjs').WindowsProcess} */ (
      processes.find((process) => process.pid === pid)
    )

  assert.equal(sessionTie(byPid(4716), processes), null)
  assert.match(String(sessionTie(byPid(5000), processes)), /wsl\.exe pid 1200/)
  assert.match(String(sessionTie(byPid(5001), processes)), /wsl\.exe pid 1200/)
  assert.match(String(sessionTie(byPid(6000), processes)), /wsl\.localhost/)
  assert.equal(sessionTie(byPid(8000), processes), null)
})

test('a new browser the host started itself is reported and fails no case', () => {
  const before = processes.filter((process) => process.pid < 4000)
  const found = newWindowsBrowsers(before, processes)

  assert.deepEqual(found.tiedPids, [5000, 5001, 6000])
  assert.equal(found.stray.length, 2)
  assert.match(
    found.stray[0],
    /msedge\.exe pid 4716, command line \[msedge\.exe --no-startup-window --win-session-start\], parent pid 900, parents \[svchost\.exe pid 900 < System pid 4\]/
  )

  assert.match(found.tied[0], /tied to the session because it descends from/)
  assert.deepEqual(newWindowsBrowsers(processes, processes).tied, [])
  assert.match(
    describeProcess(processes[6], processes),
    /parent pid 77777, parents \[none still running\]/
  )
})

test('the X window tree is read into titles, owners and sizes', () => {
  const tree = [
    'xwininfo: Window id: 0x50d (the root window) (has no name)',
    '  Root window id: 0x50d (the root window) (has no name)',
    '     4 children:',
    '     0x200003 "Welcome to Extension.js - Google Chrome": ("google-chrome" "Google-chrome")  1280x800+0+0  +0+0',
    '     0x400001 (has no name): ()  10x10+10+10  +10+10',
    '     0x600002 "Mozilla Firefox": ("Navigator" "firefox")  1024x768+-5+12  +0+0',
    '     0x800001 "Chromium clipboard": ("chromium" "Chromium")  1x1+-100+-100  +-100+-100'
  ].join('\n')
  const windows = readXWindows(tree)

  assert.deepEqual(
    windows.map((each) => [each.id, each.title, each.width, each.height]),
    [
      ['0x200003', 'Welcome to Extension.js - Google Chrome', 1280, 800],
      ['0x600002', 'Mozilla Firefox', 1024, 768],
      ['0x800001', 'Chromium clipboard', 1, 1]
    ]
  )

  assert.equal(windows[0].owner, 'google-chrome Google-chrome')

  // A helper window of one pixel is no window a person sees.
  assert.deepEqual(
    browserWindows(windows).map((each) => each.id),
    ['0x200003', '0x600002']
  )
})

test('on Windows only a window WSLg shows counts as the browser on screen', () => {
  const read = readWindowsWindows(
    JSON.stringify({
      windows: [
        {
          handle: '1',
          title: 'Welcome to Extension.js - Google Chrome (Ubuntu-24.04)',
          owner: 'msrdc',
          width: 1040,
          height: 780
        },
        {
          handle: '2',
          title: 'Mozilla Firefox',
          owner: 'firefox',
          width: 900,
          height: 700
        },
        {
          handle: '3',
          title: 'Program Manager',
          owner: 'explorer',
          width: 9,
          height: 9
        }
      ],
      capture: {file: 'C:\\launch-lane\\captures\\a.png', colors: 412}
    })
  )

  assert.deepEqual(
    browserWindows(read.windows, 'msrdc').map((each) => each.id),
    ['1']
  )

  assert.deepEqual(read.capture, {
    file: 'C:\\launch-lane\\captures\\a.png',
    colors: 412
  })

  assert.equal(
    readWindowsWindows('{"windows":[],"capture":null}').capture,
    null
  )
})

test('a headed case fails with no window, no capture or a blank capture', () => {
  const ready = {readyStatus: 'ready', wasReady: true}
  const window = ['"Welcome - Google Chrome" 1280x800 of google-chrome']
  const expect = {ready: true, window: true}

  assert.deepEqual(
    judge(
      expect,
      seen({
        ...ready,
        browserWindows: window,
        capture: {file: 'a.png', colors: 900}
      })
    ),
    []
  )

  assert.match(
    judge(expect, seen({...ready, browserWindows: null})).join(),
    /could not be listed/
  )

  assert.match(
    judge(
      expect,
      seen({...ready, browserWindows: [], otherWindows: ['"xterm" 80x24']})
    ).join(),
    /no browser window is on the display \(it shows: "xterm" 80x24\)/
  )

  assert.match(
    judge(
      expect,
      seen({...ready, browserWindows: window, capture: null})
    ).join(),
    /could not be captured/
  )

  assert.match(
    judge(
      expect,
      seen({
        ...ready,
        browserWindows: window,
        capture: {file: 'a.png', colors: 1}
      })
    ).join(),
    /holds 1 colors, so nothing was drawn/
  )
})

test('a classic Snap is a browser by its name or its title, and tools are not', () => {
  const snap = (name, title = name) => ({name, title, summary: ''})

  assert.deepEqual(
    classicBrowserSnaps([
      snap('certbot'),
      snap('typescript'),
      snap('node'),
      snap('eks'),
      snap('intellij-idea'),
      snap('firefox-classic'),
      snap('thorium'),
      snap('nightwing', 'Nightwing Browser')
    ]).map((each) => each.name),
    ['firefox-classic', 'thorium', 'nightwing']
  )
})

test('a lockfile that took a package from a registry names it', () => {
  const lock = (/** @type {string} */ resolved) =>
    JSON.stringify({
      packages: {
        'node_modules/extension': {resolved: 'file:../packs/extension.tgz'},
        'node_modules/extension-create': {resolved: 'file:../packs/c.tgz'},
        'node_modules/extension-develop': {resolved},
        'node_modules/extension-install': {resolved: 'file:../packs/i.tgz'}
      }
    })

  assert.deepEqual(fromRegistry(lock('file:../packs/d.tgz')), [])
  assert.deepEqual(
    fromRegistry(lock('https://registry.npmjs.org/extension-develop/-/x.tgz')),
    ['extension-develop']
  )

  assert.equal(fromRegistry('not json').length, 4)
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

test('a session that was ready, or left a line unsaid, fails the case that forbids it', () => {
  assert.deepEqual(judge({notReady: true}, seen()), [])
  assert.equal(judge({notReady: true}, seen({wasReady: true})).length, 1)
  assert.deepEqual(
    judge(
      {says: ['wsl --set-version']},
      seen({output: 'run wsl --set-version Ubuntu 2'})
    ),
    []
  )

  assert.match(
    judge({says: ['wsl --set-version']}, seen({output: 'nothing'}))[0],
    /wsl --set-version/
  )
})

test('a Windows browser of the session, a Windows path or a spawned Snap fails the case', () => {
  assert.match(
    judge(
      {noWindowsBrowser: true},
      seen({newWindowsBrowsers: ['chrome.exe pid 4312, command line [x]']})
    )[0],
    /the session started a Windows browser: chrome\.exe pid 4312/
  )

  assert.deepEqual(
    judge(
      {noWindowsBrowser: true},
      seen({strayWindowsBrowsers: ['msedge.exe pid 4716']})
    ),
    []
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

test('an npx case fails when npx took a package from a registry or left no lockfile', () => {
  const expect = {fromPacks: true}

  assert.deepEqual(judge(expect, seen({registryPackages: []})), [])
  assert.match(
    judge(expect, seen({registryPackages: ['extension-develop']}))[0],
    /extension-develop/
  )

  assert.equal(judge(expect, seen({registryPackages: null})).length, 1)
})

test('what the host lacks is a miss of its own', () => {
  assert.deepEqual(judge({}, seen({hostMisses: ['no WSLg display']})), [
    'no WSLg display'
  ])
})

test('a known defect is recorded while it shows and fails once it is gone', () => {
  const marked = entryOf({knownDefect: 'hangs with no message'})

  assert.equal(verdictOf(entryOf(), []).verdict, 'pass')
  assert.equal(verdictOf(entryOf(), ['a miss']).verdict, 'FAIL')

  const open = verdictOf(marked, ['a miss'])

  assert.equal(open.verdict, 'known')
  assert.match(open.notes[0], /Known open defect: hangs with no message/)

  const gone = verdictOf(marked, [])

  assert.equal(gone.verdict, 'FAIL')
  assert.match(gone.notes[0], /remove its mark/)
})

test('a case runs the installed CLI, or npx with every tarball named', () => {
  const run = {cli: '/cli/extension.cjs', packs: ['/p/a.tgz', '/p/b.tgz']}

  assert.deepEqual(launcherOf(entryOf(), run), {
    file: process.execPath,
    lead: ['/cli/extension.cjs']
  })

  assert.deepEqual(launcherOf(entryOf({launcher: 'npx'}), run), {
    file: 'npx',
    lead: [
      '--yes',
      '--package',
      '/p/a.tgz',
      '--package',
      '/p/b.tgz',
      'extension'
    ]
  })
})

test('only dev takes a port, and a pin and extra flags follow the browser', () => {
  assert.deepEqual(
    commandArgs(
      entryOf({
        pin: ['--chromium-binary', '/x'],
        args: ['--verbosity', 'warn']
      }),
      8601
    ),
    [
      'dev',
      '--browser',
      'chrome',
      '--chromium-binary',
      '/x',
      '--verbosity',
      'warn',
      '--port',
      '8601'
    ]
  )

  assert.deepEqual(commandArgs(entryOf({command: 'preview'}), 8601), [
    'preview',
    '--browser',
    'chrome'
  ])
})

test('an unknown set or a missing CLI ends with a usage error', () => {
  const unknown = spawnSync(process.execPath, [script, '--set', 'nope'], {
    encoding: 'utf8'
  })

  assert.equal(unknown.status, 2)
  assert.ok(
    unknown.stderr.includes(
      `--set got "nope". Use ${Object.keys(CASE_SETS).join(', ')}.`
    )
  )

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

test('every host tests the tarballs this commit packs, never a release', () => {
  const build = runText(job(lane, 'build'))

  assert.match(build, /pnpm compile/)
  assert.match(build, /pack --pack-destination/)
  assert.match(build, /cp scripts\/launch-host-cases\.mjs/)

  for (const name of HOSTS) {
    const host = job(lane, name)
    const text = runText(host)

    assert.deepEqual([host.needs].flat(), ['build'], name)
    assert.match(text, /gh run download \S+ --repo \S+ -n launch-lane/, name)
    assert.match(text, /npm install --no-audit --no-fund \S+packs\/\*\.tgz/)
    assert.match(
      text,
      /--cli \S+\/cli\/node_modules\/extension\/bin\/extension\.cjs/
    )

    assert.doesNotMatch(text, /npm install (-g )?extension|npx extension/, name)
  }
})

test('each host runs its sets, and every set runs on some host', () => {
  const setsOf = (/** @type {string} */ name) =>
    [...runText(job(lane, name)).matchAll(/--set (\S+)/g)].map(
      (match) => match[1]
    )

  assert.deepEqual(setsOf('wsl'), ['wsl-bare', 'wsl'])
  assert.deepEqual(setsOf('wsl1'), ['wsl1'])
  assert.deepEqual(setsOf('linux'), ['linux-bare', 'linux'])
  assert.deepEqual(setsOf('snap'), [
    'snap',
    'snap-mount-connected',
    'snap-mount-disconnected'
  ])

  assert.deepEqual(HOSTS.flatMap(setsOf).sort(), Object.keys(CASE_SETS).sort())
})

test('the WSL jobs run on Windows, one on each WSL version, each tried twice', () => {
  for (const [name, version] of [
    ['wsl', 2],
    ['wsl1', 1]
  ]) {
    const host = job(lane, String(name))
    const setups = host.steps.filter((/** @type {{uses?: string}} */ step) =>
      step.uses?.startsWith('Vampire/setup-wsl@')
    )

    assert.equal(host['runs-on'], 'windows-latest')
    assert.equal(setups.length, 2)
    assert.equal(setups[0]['continue-on-error'], true)
    assert.match(setups[1].if, /outcome == 'failure'/)

    for (const setup of setups) {
      assert.equal(setup.with['wsl-version'], version)
    }

    // A lane that cannot see a Windows browser proves nothing about one.
    assert.match(runText(host), /--control-windows-browser/)
    assert.ok(
      runText(host).indexOf('--control-windows-browser') <
        runText(host).indexOf('--set ')
    )
  }
})

test('the bare WSL set runs before any Linux browser is installed', () => {
  const wsl = runText(job(lane, 'wsl'))

  assert.ok(wsl.indexOf('--set wsl-bare') < wsl.indexOf('google-chrome-stable'))
  assert.ok(wsl.indexOf('google-chrome-stable') < wsl.indexOf('--set wsl '))
  assert.match(wsl, /microsoft-edge-stable/)
  assert.match(wsl, /packages\.mozilla\.org/)
})

test('the Snap job installs both browsers, packs a classic Snap and moves the plug', () => {
  const snap = runText(job(lane, 'snap'))

  assert.equal(job(lane, 'snap')['runs-on'], 'ubuntu-latest')
  assert.match(snap, /snap install firefox/)
  assert.match(snap, /snap install chromium/)
  assert.ok(snap.includes(`name: ${CLASSIC_SNAP}`))
  assert.match(snap, /confinement: classic/)
  assert.match(snap, /snap install --dangerous --classic/)
  assert.match(snap, /--set snap --cli \S+ --packs/)

  // The store is asked before the lane packs a classic Snap of its own.
  assert.ok(
    snap.indexOf('--classic-snap-search') !== -1 &&
      snap.indexOf('--classic-snap-search') < snap.indexOf('snap pack classic')
  )

  const connect = snap.indexOf('snap connect firefox:removable-media')
  const disconnect = snap.indexOf('snap disconnect firefox:removable-media')

  assert.ok(connect !== -1 && disconnect !== -1)
  assert.ok(connect < snap.indexOf('--set snap-mount-connected'))
  assert.ok(snap.indexOf('--set snap-mount-connected') < disconnect)
  assert.ok(disconnect < snap.indexOf('--set snap-mount-disconnected'))
})

test('every host with a headed case keeps the pictures of its windows', () => {
  for (const [name, artifact] of [
    ['wsl', 'launch-lane-windows-wsl2'],
    ['linux', 'launch-lane-windows-linux'],
    ['snap', 'launch-lane-windows-snap']
  ]) {
    const host = job(lane, name)
    const upload = host.steps.find(
      (/** @type {{with?: {name?: string}}} */ step) =>
        step.with?.name === artifact
    )

    assert.ok(upload, artifact)
    assert.equal(upload.if, 'always()')
    assert.match(runText(host), /--captures \S+captures/, name)
    assert.match(runText(host), /x11-utils imagemagick/, name)
  }
})

test('the report job can be proven from a branch under a title of its own', () => {
  const prove = job(lane, 'prove')
  const report = job(lane, 'report')
  const choice = lane.on.workflow_dispatch.inputs['prove-report']

  assert.deepEqual(choice.options, ['off', 'red', 'green'])
  assert.equal(choice.default, 'off')
  assert.match(
    prove.if,
    /prove-report == 'red' \|\| inputs\.prove-report == 'green'/
  )

  // A proof runs no host: nothing is packed, so nothing that needs it runs.
  assert.match(job(lane, 'build').if, /prove-report != 'red'/)
  assert.match(report.if, /refs\/heads\/main/)
  assert.match(report.if, /needs\.prove\.result == 'failure'/)

  const tests = report.steps.filter(
    (/** @type {{env?: Record<string, string>}} */ step) =>
      step.env?.RED_LANE_ANY_REF
  )

  assert.equal(tests.length, 2)

  for (const step of tests) {
    assert.match(step.if, /^needs\.prove\.result == '(failure|success)'$/)
    assert.equal(
      step.env.RED_LANE_TITLE,
      'Launch lane report test, not a failure'
    )
  }

  // No real lane may act from a branch.
  for (const step of report.steps) {
    if (!step.env?.RED_LANE_ANY_REF) {
      assert.doesNotMatch(String(step.if || ''), /prove/, step.name)
    }
  }
})

test('a red run of main lands in the issue tracker, one lane per kind of host', () => {
  const report = job(lane, 'report')
  const text = runText(report)

  assert.deepEqual([...report.needs].sort(), [...HOSTS, 'prove'].sort())
  assert.equal(report.permissions.issues, 'write')

  for (const title of [
    'Launch under WSL',
    'Launch on Linux',
    'Launch with Snap browsers'
  ]) {
    assert.ok(text.includes(`report-red-lane.sh "${title}"`), title)
    assert.ok(text.includes(`close-red-lane.sh "${title}"`), title)
  }
})

test('the lane is advisory: CI and the release do not wait for it', () => {
  for (const file of ['ci.yml', 'publish-release.yml']) {
    assert.doesNotMatch(
      JSON.stringify(readWorkflow(file)),
      /launch-hosts|launch-host-cases/
    )
  }
})
