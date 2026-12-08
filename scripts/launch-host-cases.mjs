#!/usr/bin/env node

import {execFileSync, spawn, spawnSync} from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

// Launch rules that only a real host can prove: a session inside WSL, a
// browser confined by Snap, a Linux session with and without a display. Each
// case starts the packed CLI on a small project and reads what the session
// wrote.

const WINDOWS_BROWSERS = ['chrome.exe', 'msedge.exe', 'firefox.exe']
// A Windows process started from inside a distribution descends from one of
// these, and one that names the session's folders was started for it.
const WSL_PARENTS = ['wsl.exe', 'wslhost.exe', 'wslservice.exe']
const SESSION_HINTS = ['launch-hosts', 'wsl.localhost', 'wsl$', 'extension-js']
const POWERSHELL =
  '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
const PACKAGES = [
  'extension',
  'extension-create',
  'extension-develop',
  'extension-install'
]
const CHROME_EXE = '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe'
const EDGE_EXE =
  '/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const FIREFOX_EXE = '/mnt/c/Program Files/Mozilla Firefox/firefox.exe'
const SNAP_FIREFOX = ['--gecko-binary', '/snap/bin/firefox']
const SNAP_CHROMIUM = ['--chromium-binary', '/snap/bin/chromium']
// Stock Ubuntu ships /usr/bin/firefox and /usr/bin/chromium-browser as scripts
// that hand over to the Snap. The lane plants the same scripts under these names.
export const SNAP_WRAPPERS = {
  firefox: '/usr/bin/launch-lane-firefox-wrapper',
  chromium: '/usr/bin/launch-lane-chromium-wrapper'
}
// A local Snap the lane packs itself: classic confinement around the
// packaged Firefox, since no browser ships as a classic Snap.
export const CLASSIC_SNAP = 'launch-lane-firefox'
// A window counts as the browser's when its title names a browser or the
// welcome page, and as on screen when it is at least this wide and tall.
const BROWSER_TITLE =
  /chrome|chromium|edge|firefox|mozilla|extension\.js|welcome/i
const WINDOW_MIN = 200
// A capture of a drawn window holds many colors, a blank one holds one.
const CAPTURE_MIN_COLORS = 16
// WSLg shows each Linux window through this Windows program.
const WSLG_OWNER = 'msrdc'
const XVFB_DISPLAY = ':99'
// What the Snap store is asked for, to find a browser under classic
// confinement: the lane packs its own only while the store has none.
const STORE_TERMS = [
  'browser',
  'web browser',
  'firefox',
  'chromium',
  'chrome',
  'brave',
  'opera',
  'vivaldi',
  'edge'
]
const BROWSER_SNAP_NAME =
  /(^|-)(firefox|chromium|chrome|brave|opera|vivaldi|edge|msedge|librewolf|waterfox|floorp|falkon|epiphany|midori|palemoon|icecat|thorium|zen|browser)(-|$)/

// Where a case keeps its project. A confined Snap reads `home` alone, and
// `mnt` once its removable-media plug is connected.
/** @type {Record<string, string | undefined>} */
export const PLACES = {
  home: undefined,
  dot: undefined,
  outside: '/opt/launch-hosts',
  tmp: '/tmp/launch-hosts',
  srv: '/srv/launch-hosts',
  mnt: '/mnt/launch-hosts'
}

/**
 * @typedef {object} Expectation
 * @property {boolean} [ready] ready.json reads "ready" while the session lives
 * @property {string} [code] the error code the session must report
 * @property {number} [exit] the exit code the command must end with
 * @property {boolean} [serving] the session is alive and its port answers
 * @property {boolean} [notReady] ready.json never read "ready"
 * @property {string[]} [says] texts the output must hold
 * @property {boolean} [noWindowsBrowser] no Windows browser process appeared
 * @property {boolean} [noWindowsPath] the output names no /mnt/c path
 * @property {string} [notSpawned] no process whose command holds this text
 * @property {string} [notFrom] the binary must not resolve under this folder
 * @property {boolean} [fromPacks] npx installed every package from its tarball
 * @property {boolean} [window] a browser window is on the display, and its capture is not blank
 */

/**
 * @typedef {object} Case
 * @property {string} id
 * @property {'dev' | 'start' | 'preview'} command
 * @property {string} browser
 * @property {string[]} [pin] the binary flag and its path
 * @property {string[]} [args] more arguments for the command
 * @property {string} [place] a key of PLACES, home by default
 * @property {boolean} [headless]
 * @property {'xvfb' | 'wslg'} [display] no display unless one is named
 * @property {'npx'} [launcher] run through npx from the packed tarballs
 * @property {string[]} [needs] files the host must have for the case to count
 * @property {number} [waitSeconds] how long a session may take to show itself
 * @property {string} [knownDefect] an open defect this case records until fixed
 * @property {Expectation} expect
 */

const wslRefusal = {noWindowsBrowser: true, noWindowsPath: true}
const WSL_FAMILY = ['chrome', 'edge', 'firefox']
const LINUX_FAMILY = ['chrome', 'edge']
const PACKAGED_FIREFOX = ['--gecko-binary', '/usr/bin/firefox']
const NO_DISPLAY_TEXT = 'this session has no display'

/**
 * @param {string} browser
 * @returns {string[]}
 */
function pinnedExe(browser) {
  if (browser === 'firefox') return ['--gecko-binary', FIREFOX_EXE]

  return ['--chromium-binary', browser === 'edge' ? EDGE_EXE : CHROME_EXE]
}

// The refusal repeats the path the user passed, so the path check is off.
/**
 * @param {string} browser
 * @returns {Case}
 */
function pinnedExeCase(browser) {
  return {
    id: `pinned-${browser}-exe`,
    command: 'dev',
    browser,
    pin: pinnedExe(browser),
    expect: {code: 'E_BROWSER_BINARY_INVALID', exit: 1, noWindowsBrowser: true}
  }
}

// What a session with no display must do, for one browser on one host.
/**
 * @param {string} browser
 * @param {Expectation} more
 * @returns {Case[]}
 */
function noDisplayCases(browser, more) {
  return [
    {
      id: `no-display-dev-${browser}`,
      command: 'dev',
      browser,
      expect: {code: 'E_NO_DISPLAY', serving: true, ...more}
    },
    {
      id: `no-display-start-${browser}`,
      command: 'start',
      browser,
      expect: {code: 'E_NO_DISPLAY', exit: 1, ...more}
    },
    {
      id: `no-display-preview-${browser}`,
      command: 'preview',
      browser,
      expect: {code: 'E_NO_DISPLAY', exit: 1, ...more}
    }
  ]
}

// The refusal is a warning a person must act on, so `warn` keeps its text.
/**
 * @param {string} browser
 * @param {Expectation} more
 * @returns {Case}
 */
function quietRefusalCase(browser, more) {
  return {
    id: `no-display-warn-${browser}`,
    command: 'dev',
    browser,
    args: ['--verbosity', 'warn'],
    expect: {
      code: 'E_NO_DISPLAY',
      serving: true,
      says: [NO_DISPLAY_TEXT],
      ...more
    }
  }
}

/**
 * @param {string} place
 * @returns {Case[]}
 */
function snapRefusals(place) {
  return [
    {
      id: `snap-${place}-firefox`,
      command: 'dev',
      browser: 'firefox',
      pin: SNAP_FIREFOX,
      place,
      headless: true,
      expect: {code: 'E_BROWSER_LAUNCH', notSpawned: '/snap/firefox/'}
    },
    {
      id: `snap-${place}-chromium`,
      command: 'dev',
      browser: 'chromium',
      pin: SNAP_CHROMIUM,
      place,
      headless: true,
      expect: {code: 'E_BROWSER_LAUNCH', notSpawned: '/snap/chromium/'}
    }
  ]
}

/**
 * @param {Case[]} cases
 * @returns {Case[]}
 */
function throughWrapper(cases) {
  return cases.map((entry) => ({
    ...entry,
    id: entry.id.replace(/^snap-/, 'snap-wrapper-'),
    pin: [
      String(entry.pin?.[0]),
      SNAP_WRAPPERS[/** @type {'firefox' | 'chromium'} */ (entry.browser)]
    ]
  }))
}

/**
 * @param {string} id
 * @param {Partial<Case>} more
 * @returns {Case[]}
 */
function snapReady(id, more) {
  return [
    {
      id: `${id}-firefox`,
      command: 'dev',
      browser: 'firefox',
      pin: SNAP_FIREFOX,
      expect: {ready: true, serving: true},
      ...more
    },
    {
      id: `${id}-chromium`,
      command: 'dev',
      browser: 'chromium',
      pin: SNAP_CHROMIUM,
      expect: {ready: true, serving: true},
      ...more
    }
  ]
}

/** @type {Record<string, Case[]>} */
export const CASE_SETS = {
  // WSL2 before any Linux browser is installed in the distribution.
  'wsl-bare': [
    ...WSL_FAMILY.map(
      /** @returns {Case} */ (browser) => ({
        id: `no-browser-${browser}`,
        command: 'dev',
        browser,
        expect: {code: 'E_BROWSER_NOT_FOUND', serving: true, ...wslRefusal}
      })
    ),
    ...WSL_FAMILY.map(pinnedExeCase)
  ],
  // WSL2 with a Linux Chrome, Edge and Firefox installed.
  wsl: [
    ...WSL_FAMILY.flatMap((browser) => noDisplayCases(browser, wslRefusal)),
    quietRefusalCase('chrome', wslRefusal),
    ...WSL_FAMILY.flatMap(
      /** @returns {Case[]} */ (browser) => [
        {
          id: `headless-${browser}`,
          command: 'dev',
          browser,
          headless: true,
          expect: {ready: true, serving: true, ...wslRefusal}
        },
        {
          id: `xvfb-${browser}`,
          command: 'dev',
          browser,
          display: 'xvfb',
          expect: {ready: true, serving: true, window: true, ...wslRefusal}
        },
        {
          id: `wslg-${browser}`,
          command: 'dev',
          browser,
          display: 'wslg',
          expect: {ready: true, serving: true, window: true, ...wslRefusal}
        }
      ]
    )
  ],
  // WSL1 with a Linux Chrome and Firefox installed. Chromium traps at startup
  // there, which is not ours to fix, so the case holds the CLI to naming it.
  wsl1: [
    ...WSL_FAMILY.map(pinnedExeCase),
    ...WSL_FAMILY.flatMap((browser) => noDisplayCases(browser, wslRefusal)),
    ...LINUX_FAMILY.map(
      /** @returns {Case} */ (browser) => ({
        id: `wsl1-headless-${browser}`,
        command: 'dev',
        browser,
        headless: true,
        waitSeconds: 90,
        expect: {
          notReady: true,
          says: ["can't run under WSL1", 'wsl --set-version'],
          ...wslRefusal
        }
      })
    ),
    {
      id: 'wsl1-headless-firefox',
      command: 'dev',
      browser: 'firefox',
      headless: true,
      expect: {ready: true, serving: true, ...wslRefusal}
    }
  ],
  // A Linux host with the branded Chrome and no Chrome for Testing. Outside
  // WSL the branded Chrome is not taken, and the CLI names the install.
  'linux-bare': [
    {
      id: 'branded-chrome-dev',
      command: 'dev',
      browser: 'chrome',
      headless: true,
      needs: ['/usr/bin/google-chrome'],
      expect: {
        code: 'E_BROWSER_NOT_FOUND',
        serving: true,
        says: ['extension install chrome']
      }
    },
    {
      id: 'branded-chrome-start',
      command: 'start',
      browser: 'chrome',
      headless: true,
      needs: ['/usr/bin/google-chrome'],
      expect: {
        code: 'E_BROWSER_NOT_FOUND',
        exit: 1,
        says: ['extension install chrome']
      }
    }
  ],
  // The same host with Chrome for Testing installed by the CLI, a packaged
  // Edge and a packaged Firefox, and no Snap in play.
  linux: [
    ...LINUX_FAMILY.flatMap((browser) => noDisplayCases(browser, {})),
    quietRefusalCase('chrome', {}),
    {
      id: 'no-display-dev-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: PACKAGED_FIREFOX,
      expect: {code: 'E_NO_DISPLAY', serving: true, notFrom: '/snap/'}
    },
    ...LINUX_FAMILY.flatMap(
      /** @returns {Case[]} */ (browser) => [
        {
          id: `headless-${browser}`,
          command: 'dev',
          browser,
          headless: true,
          expect: {ready: true, serving: true}
        },
        {
          id: `xvfb-${browser}`,
          command: 'dev',
          browser,
          display: 'xvfb',
          expect: {ready: true, serving: true, window: true}
        }
      ]
    ),
    {
      id: 'xvfb-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: PACKAGED_FIREFOX,
      display: 'xvfb',
      expect: {ready: true, serving: true, window: true, notFrom: '/snap/'}
    }
  ],
  // A Linux host with the Snap Firefox and Chromium.
  snap: [
    ...snapReady('snap-home', {headless: true}),
    ...snapReady('snap-home-xvfb', {
      display: 'xvfb',
      expect: {ready: true, serving: true, window: true}
    }),
    ...snapRefusals('outside'),
    ...snapRefusals('dot'),
    ...snapRefusals('tmp'),
    ...snapRefusals('srv'),
    ...throughWrapper(snapReady('snap-home', {headless: true})),
    ...throughWrapper(snapRefusals('outside')),
    // The refusal is for a confined Snap alone. A packaged browser and a
    // classic Snap read any folder.
    {
      id: 'packaged-outside-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: PACKAGED_FIREFOX,
      place: 'outside',
      headless: true,
      expect: {ready: true, serving: true, notFrom: '/snap/'}
    },
    {
      id: 'classic-snap-outside-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: ['--gecko-binary', `/snap/bin/${CLASSIC_SNAP}`],
      place: 'outside',
      headless: true,
      expect: {ready: true, serving: true}
    },
    // npx keeps the CLI and its companion extensions under ~/.npm/_npx, a dot
    // folder the Snap cannot read.
    ...snapReady('snap-npx', {
      headless: true,
      launcher: 'npx',
      waitSeconds: 420,
      expect: {ready: true, serving: true, fromPacks: true}
    })
  ],
  // A project on a mount, with the Snap's removable-media plug connected.
  'snap-mount-connected': snapReady('snap-mnt-connected', {
    place: 'mnt',
    headless: true
  }),
  // The same with the plug disconnected: the Snap cannot read the project,
  // so the launch is refused before it starts and the message names the plug.
  'snap-mount-disconnected': snapRefusals('mnt').map((entry) => ({
    ...entry,
    id: entry.id.replace('snap-mnt', 'snap-mnt-disconnected'),
    waitSeconds: 30,
    expect: {
      ...entry.expect,
      says: ['removable-media', 'sudo snap connect']
    }
  }))
}

/**
 * @param {Pick<Case, 'id' | 'place'>} entry
 * @param {string} home
 */
export function projectDir(entry, home) {
  const place = entry.place || 'home'

  if (place === 'home') return path.join(home, 'launch-hosts', entry.id)
  if (place === 'dot') return path.join(home, '.launch-hosts', entry.id)

  return path.join(String(PLACES[place]), entry.id)
}

/** @param {string[]} texts */
export function readCodes(texts) {
  const found = new Set()

  for (const text of texts) {
    for (const match of text.matchAll(/\bE_[A-Z][A-Z_]+[A-Z]\b/g)) {
      found.add(match[0])
    }
  }

  return [...found].sort()
}

/**
 * @typedef {object} WindowsProcess
 * @property {number} pid
 * @property {number} parent
 * @property {string} name the image name, such as msedge.exe
 * @property {string} command the command line, empty when Windows hides it
 * @property {number} started when it was created, in milliseconds, 0 if unknown
 */

// The Windows processes in the JSON that Get-CimInstance Win32_Process gives.
/**
 * @param {string} json
 * @returns {WindowsProcess[]}
 */
export function readWindowsProcesses(json) {
  const rows = JSON.parse(json)

  return (Array.isArray(rows) ? rows : [rows]).map((row) => ({
    pid: Number(row.ProcessId),
    parent: Number(row.ParentProcessId),
    name: String(row.Name || ''),
    command: String(row.CommandLine || ''),
    started: Number(/\d+/.exec(String(row.CreationDate || ''))?.[0] || 0)
  }))
}

// The parents of a process, nearest first, as far as they still run.
/**
 * @param {WindowsProcess} process
 * @param {WindowsProcess[]} all
 */
function ancestors(process, all) {
  const chain = []
  let current = process

  while (chain.length < 12) {
    const parent = all.find((other) => other.pid === current.parent)

    if (!parent || parent === process || chain.includes(parent)) break
    // Windows hands the id of a parent that ended to a later process, and
    // that one is no parent: it started after its supposed child.
    if (parent.started > current.started && current.started > 0) break

    chain.push(parent)
    current = parent
  }

  return chain
}

// What ties a Windows process to the session under test, or null when
// nothing does: the runner starts browsers of its own, updaters among them.
/**
 * @param {WindowsProcess} process
 * @param {WindowsProcess[]} all
 */
export function sessionTie(process, all) {
  const parent = ancestors(process, all).find((other) =>
    WSL_PARENTS.includes(other.name.toLowerCase())
  )

  if (parent) return `it descends from ${parent.name} pid ${parent.pid}`

  const command = process.command.toLowerCase()
  const hint = SESSION_HINTS.find((text) => command.includes(text))

  return hint ? `its command line names "${hint}"` : null
}

// A process in words: image name, pid, command line and parents.
/**
 * @param {WindowsProcess} process
 * @param {WindowsProcess[]} all
 */
export function describeProcess(process, all) {
  const chain = ancestors(process, all)
    .map((other) => `${other.name} pid ${other.pid}`)
    .join(' < ')

  return `${process.name} pid ${process.pid}, command line [${process.command || 'not readable'}], parent pid ${process.parent}, parents [${chain || 'none still running'}]`
}

// The Windows browsers that appeared between two readings: the ones tied to
// the session, which fail a case, and the strays, which are only reported.
/**
 * @param {WindowsProcess[]} before
 * @param {WindowsProcess[]} after
 */
export function newWindowsBrowsers(before, after) {
  /** @type {string[]} */
  const tied = []
  /** @type {string[]} */
  const stray = []
  /** @type {number[]} */
  const tiedPids = []

  for (const process of after) {
    if (!WINDOWS_BROWSERS.includes(process.name.toLowerCase())) continue
    if (before.some((other) => other.pid === process.pid)) continue

    const tie = sessionTie(process, after)
    const text = describeProcess(process, after)

    if (tie) {
      tied.push(`${text}, tied to the session because ${tie}`)
      tiedPids.push(process.pid)
    } else {
      stray.push(text)
    }
  }

  return {tied, stray, tiedPids}
}

/**
 * @typedef {object} ScreenWindow
 * @property {string} id the window id on its display
 * @property {string} title
 * @property {string} owner the program that owns it, where the display says
 * @property {number} width
 * @property {number} height
 */

// The windows in the tree `xwininfo -root -tree` prints.
/**
 * @param {string} tree
 * @returns {ScreenWindow[]}
 */
export function readXWindows(tree) {
  /** @type {ScreenWindow[]} */
  const found = []

  for (const line of tree.split('\n')) {
    const match = /^\s+(0x[0-9a-f]+) "(.*)": \((.*?)\)\s+(\d+)x(\d+)[+-]/.exec(
      line
    )

    if (!match) continue

    found.push({
      id: match[1],
      title: match[2],
      owner: match[3].replace(/"/g, ''),
      width: Number(match[4]),
      height: Number(match[5])
    })
  }

  return found
}

// The visible Windows windows in the JSON the window script prints.
/**
 * @param {string} json
 * @returns {{windows: ScreenWindow[], capture: {file: string, colors: number, how?: string} | null}}
 */
export function readWindowsWindows(json) {
  const read = JSON.parse(json)
  const rows = Array.isArray(read.windows) ? read.windows : []

  return {
    windows: rows.map((/** @type {any} */ row) => ({
      id: String(row.handle),
      title: String(row.title || ''),
      owner: String(row.owner || ''),
      width: Number(row.width) || 0,
      height: Number(row.height) || 0
    })),
    capture: read.capture
      ? {
          file: String(read.capture.file),
          colors: Number(read.capture.colors),
          ...(read.capture.how ? {how: String(read.capture.how)} : {})
        }
      : null
  }
}

// The windows that are a browser on screen: titled like one, and of a size
// a person would see. On Windows only the ones WSLg itself shows count.
/**
 * @param {ScreenWindow[]} windows
 * @param {string} [owner]
 */
export function browserWindows(windows, owner) {
  return windows.filter(
    (each) =>
      BROWSER_TITLE.test(each.title) &&
      each.width >= WINDOW_MIN &&
      each.height >= WINDOW_MIN &&
      (!owner || each.owner.toLowerCase() === owner)
  )
}

/** @param {ScreenWindow} each */
function describeWindow(each) {
  return `"${each.title}" ${each.width}x${each.height} of ${each.owner || 'an unnamed program'}`
}

/**
 * @typedef {object} StoreSnap
 * @property {string} name
 * @property {string} title
 * @property {string} summary
 */

// The classic Snaps of a store answer that are a web browser by their name.
/**
 * @param {StoreSnap[]} snaps
 */
export function classicBrowserSnaps(snaps) {
  return snaps.filter(
    (each) =>
      BROWSER_SNAP_NAME.test(each.name.toLowerCase()) ||
      /\bbrowser\b/i.test(each.title)
  )
}

// The CLI packages a lockfile took from a registry and not from a tarball,
// or every package when the lockfile cannot be read.
/** @param {string} lockText */
export function fromRegistry(lockText) {
  /** @type {Record<string, {resolved?: string}>} */
  let packages = {}

  try {
    packages = JSON.parse(lockText).packages || {}
  } catch {
    return [...PACKAGES]
  }

  return PACKAGES.filter((name) => {
    const resolved = packages[`node_modules/${name}`]?.resolved

    return !resolved || !resolved.startsWith('file:')
  })
}

/**
 * @typedef {object} Seen
 * @property {number | null} exitCode null while the command is still running
 * @property {string[]} codes
 * @property {string | undefined} readyStatus read while the session lived
 * @property {boolean} wasReady ready.json read "ready" at any reading
 * @property {boolean} listening
 * @property {string} output
 * @property {string[] | null} newWindowsBrowsers the ones tied to the session, null when the process list was not read
 * @property {string[]} strayWindowsBrowsers the ones the host started itself
 * @property {string[]} commands the command lines running at the reading
 * @property {string | undefined} binaryPath the pinned binary, resolved
 * @property {string[] | null} registryPackages null when npx left no lockfile
 * @property {string[]} hostMisses what the host lacks for the case to mean anything
 * @property {string[] | null} [browserWindows] the browser windows on the display, null when it could not be listed
 * @property {string[]} [otherWindows] every other window the display listed
 * @property {{file: string, colors: number, how?: string} | null} [capture] the picture of the window, and how many colors it holds
 */

// Every way a reading falls short of what the case expects, in words.
/**
 * @param {Expectation} expect
 * @param {Seen} seen
 */
export function judge(expect, seen) {
  const misses = [...seen.hostMisses]

  if (expect.ready && seen.readyStatus !== 'ready') {
    misses.push(
      `ready.json read ${JSON.stringify(seen.readyStatus)} while the session lived, not "ready"`
    )
  }

  if (expect.notReady && seen.wasReady) {
    misses.push('ready.json read "ready"')
  }

  if (expect.code && !seen.codes.includes(expect.code)) {
    misses.push(
      `no ${expect.code} in the output or the session files (saw ${seen.codes.join(', ') || 'no code'})`
    )
  }

  if (expect.ready && seen.codes.length > 0) {
    misses.push(`a ready session reported ${seen.codes.join(', ')}`)
  }

  for (const text of expect.says || []) {
    if (!seen.output.includes(text)) {
      misses.push(`the output does not say "${text}"`)
    }
  }

  if (expect.exit !== undefined && seen.exitCode !== expect.exit) {
    misses.push(
      seen.exitCode === null
        ? `the command was still running, expected exit ${expect.exit}`
        : `the command exited ${seen.exitCode}, expected ${expect.exit}`
    )
  }

  if (expect.serving) {
    if (seen.exitCode !== null) {
      misses.push(`the session ended with exit ${seen.exitCode}`)
    } else if (!seen.listening) {
      misses.push('the dev server port did not answer')
    }
  }

  if (expect.noWindowsBrowser) {
    if (seen.newWindowsBrowsers === null) {
      misses.push('the Windows process list could not be read')
    } else if (seen.newWindowsBrowsers.length > 0) {
      for (const text of seen.newWindowsBrowsers) {
        misses.push(`the session started a Windows browser: ${text}`)
      }
    }
  }

  if (expect.noWindowsPath && seen.output.includes('/mnt/c')) {
    misses.push('the output names a /mnt/c path')
  }

  if (expect.notSpawned) {
    const spawned = seen.commands.filter((line) =>
      line.includes(String(expect.notSpawned))
    )

    if (spawned.length > 0) {
      misses.push(`the browser was started: ${spawned[0].slice(0, 160)}`)
    }
  }

  if (expect.notFrom) {
    if (!seen.binaryPath) {
      misses.push('the pinned binary does not exist on this host')
    } else if (seen.binaryPath.includes(expect.notFrom)) {
      misses.push(
        `the pinned binary resolves to ${seen.binaryPath}, under ${expect.notFrom}`
      )
    }
  }

  if (expect.window) {
    if (!seen.browserWindows) {
      misses.push('the windows of the display could not be listed')
    } else if (seen.browserWindows.length === 0) {
      misses.push(
        `no browser window is on the display (it shows: ${(seen.otherWindows || []).slice(0, 12).join(', ') || 'no window'})`
      )
    } else if (!seen.capture) {
      misses.push('the browser window could not be captured')
    } else if (seen.capture.colors < CAPTURE_MIN_COLORS) {
      misses.push(
        `the capture of the browser window holds ${seen.capture.colors} colors, so nothing was drawn`
      )
    }
  }

  if (expect.fromPacks) {
    if (seen.registryPackages === null) {
      misses.push('npx left no lockfile that names the packed CLI')
    } else if (seen.registryPackages.length > 0) {
      misses.push(
        `npx took ${seen.registryPackages.join(', ')} from a registry, not from the tarballs`
      )
    }
  }

  return misses
}

// A case that records an open defect does not fail the lane while the defect
// shows, and fails it the day the defect stops showing, so the mark is removed.
/**
 * @param {Pick<Case, 'knownDefect'>} entry
 * @param {string[]} misses
 * @returns {{verdict: 'pass' | 'FAIL' | 'known', notes: string[]}}
 */
export function verdictOf(entry, misses) {
  if (!entry.knownDefect) {
    return {verdict: misses.length === 0 ? 'pass' : 'FAIL', notes: misses}
  }

  if (misses.length > 0) {
    return {
      verdict: 'known',
      notes: [`Known open defect: ${entry.knownDefect}`, ...misses]
    }
  }

  return {
    verdict: 'FAIL',
    notes: [
      `The known defect no longer shows, so remove its mark from this case: ${entry.knownDefect}`
    ]
  }
}

// How a case reaches the CLI: the installed copy, or npx over the tarballs.
/**
 * @param {Pick<Case, 'launcher'>} entry
 * @param {{cli: string, packs: string[]}} run
 * @returns {{file: string, lead: string[]}}
 */
export function launcherOf(entry, run) {
  if (entry.launcher === 'npx') {
    return {
      file: 'npx',
      lead: [
        '--yes',
        ...run.packs.flatMap((pack) => ['--package', pack]),
        'extension'
      ]
    }
  }

  return {file: process.execPath, lead: [run.cli]}
}

/**
 * @param {Case} entry
 * @param {number} port
 */
export function commandArgs(entry, port) {
  const args = [entry.command, '--browser', entry.browser]

  if (entry.pin) args.push(...entry.pin)
  if (entry.args) args.push(...entry.args)
  if (entry.command === 'dev') args.push('--port', String(port))

  return args
}

/** @param {string} dir */
function writeProject(dir) {
  fs.rmSync(dir, {recursive: true, force: true})
  fs.mkdirSync(dir, {recursive: true})
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({name: 'launch-host-case', version: '0.0.1', private: true})
  )

  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Launch host case',
      version: '0.0.1',
      content_scripts: [
        {matches: ['https://example.com/*'], js: ['content.js']}
      ]
    })
  )

  fs.writeFileSync(path.join(dir, 'content.js'), 'console.log("case")\n')
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** @param {number} port */
function answers(port) {
  return new Promise((resolve) => {
    const socket = net.connect({host: '127.0.0.1', port})

    const done = (/** @type {boolean} */ value) => {
      socket.destroy()
      resolve(value)
    }

    socket.setTimeout(2000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

// The session files of a project, one folder per browser.
/** @param {string} dir */
function sessionFiles(dir) {
  const root = path.join(dir, 'dist', 'extension-js')
  /** @type {{ready: any, texts: string[]}} */
  const found = {ready: undefined, texts: []}
  /** @type {string[]} */
  let folders = []

  try {
    folders = fs.readdirSync(root)
  } catch {
    return found
  }

  for (const folder of folders) {
    for (const name of ['ready.json', 'events.ndjson']) {
      try {
        const text = fs.readFileSync(path.join(root, folder, name), 'utf8')

        found.texts.push(text)

        if (name === 'ready.json') found.ready = JSON.parse(text)
      } catch {
        // Not written yet, or caught between two writes.
      }
    }
  }

  return found
}

// Every Windows process, or null where there is no Windows to ask.
function windowsProcesses() {
  if (!fs.existsSync(POWERSHELL)) return null

  try {
    return readWindowsProcesses(
      execFileSync(
        POWERSHELL,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,CreationDate | ConvertTo-Json -Compress'
        ],
        {
          cwd: '/mnt/c',
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore']
        }
      )
    )
  } catch {
    return null
  }
}

function runningCommands() {
  try {
    return execFileSync('ps', ['-eo', 'args'], {encoding: 'utf8'}).split('\n')
  } catch {
    return []
  }
}

/** @param {number | undefined} pid */
function alive(pid) {
  if (!pid) return false

  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

// What npx took from a registry, read from the lockfile of the install that
// holds the packed CLI.
/** @param {string} home */
function npxRegistryPackages(home) {
  const root = path.join(home, '.npm', '_npx')
  /** @type {string[]} */
  let installs = []

  try {
    installs = fs.readdirSync(root)
  } catch {
    return null
  }

  for (const install of installs) {
    try {
      const text = fs.readFileSync(
        path.join(root, install, 'package-lock.json'),
        'utf8'
      )

      if (text.includes('node_modules/extension-develop')) {
        return fromRegistry(text)
      }
    } catch {
      // An install with no lockfile is not the one.
    }
  }

  return null
}

// Lists the visible Windows windows and, asked to, saves a picture of the one
// WSLg shows for the browser. PrintWindow reads the window, not the screen.
const WINDOW_SCRIPT = `param([string]$Capture = '', [string]$Owner = '', [string]$Title = '.')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
public class LaneWindow { public long Handle; public string Title; public string Class; public uint Pid; public int W; public int H; }
public static class LaneWindows {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  public static List<LaneWindow> All() {
    var found = new List<LaneWindow>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var title = new StringBuilder(512); GetWindowText(h, title, 512);
      var cls = new StringBuilder(256); GetClassName(h, cls, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r; GetWindowRect(h, out r);
      found.Add(new LaneWindow { Handle = h.ToInt64(), Title = title.ToString(), Class = cls.ToString(), Pid = pid, W = r.R - r.L, H = r.B - r.T });
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static int Colors(Bitmap bitmap) {
    var colors = new HashSet<int>();
    for (int y = 0; y < bitmap.Height; y += 8) for (int x = 0; x < bitmap.Width; x += 8) colors.Add(bitmap.GetPixel(x, y).ToArgb());
    return colors.Count;
  }
  public static int Capture(long handle, int w, int h, string file) {
    using (var bitmap = new Bitmap(w, h)) {
      using (var g = Graphics.FromImage(bitmap)) {
        IntPtr dc = g.GetHdc();
        bool ok = PrintWindow(new IntPtr(handle), dc, 2);
        g.ReleaseHdc(dc);
        if (!ok) return -1;
      }
      bitmap.Save(file, System.Drawing.Imaging.ImageFormat.Png);
      return Colors(bitmap);
    }
  }
  public static int CaptureScreen(long handle, string file) {
    SetForegroundWindow(new IntPtr(handle));
    System.Threading.Thread.Sleep(700);
    RECT r; GetWindowRect(new IntPtr(handle), out r);
    using (var bitmap = new Bitmap(r.R - r.L, r.B - r.T)) {
      using (var g = Graphics.FromImage(bitmap)) g.CopyFromScreen(r.L, r.T, 0, 0, bitmap.Size);
      bitmap.Save(file, System.Drawing.Imaging.ImageFormat.Png);
      return Colors(bitmap);
    }
  }
}
'@
$names = @{}
Get-Process | ForEach-Object { $names[[string]$_.Id] = $_.ProcessName }
$windows = @([LaneWindows]::All() | ForEach-Object { [pscustomobject]@{ handle = [string]$_.Handle; title = $_.Title; class = $_.Class; pid = $_.Pid; owner = [string]$names[[string]$_.Pid]; width = $_.W; height = $_.H } })
$result = @{ windows = $windows; capture = $null }
if ($Capture) {
  $target = $windows | Where-Object { $_.owner -eq $Owner -and $_.title -match $Title -and $_.width -ge 200 -and $_.height -ge 200 } | Select-Object -First 1
  if ($target) {
    $colors = [LaneWindows]::Capture([long]$target.handle, $target.width, $target.height, $Capture)
    $how = 'window'
    if ($colors -lt 16) {
      try {
        $onScreen = [LaneWindows]::CaptureScreen([long]$target.handle, $Capture)
        if ($onScreen -gt $colors) { $colors = $onScreen; $how = 'screen' }
      } catch { $how = "window, the screen could not be read: $($_.Exception.Message)" }
    }
    $result.capture = @{ file = $Capture; colors = $colors; how = $how }
  }
}
$result | ConvertTo-Json -Depth 4 -Compress
`

// The windows WSLg shows on the Windows side, with a picture of the browser's
// when a file is named. Null when Windows could not be asked.
/** @param {string} [captureFile] a Linux path under /mnt/c */
function windowsWindows(captureFile) {
  if (!fs.existsSync(POWERSHELL)) return null

  try {
    const script = '/mnt/c/launch-lane/lane-windows.ps1'

    fs.mkdirSync(path.dirname(script), {recursive: true})
    fs.writeFileSync(script, WINDOW_SCRIPT)

    const windowsPath = (/** @type {string} */ file) =>
      execFileSync('wslpath', ['-w', file], {encoding: 'utf8'}).trim()
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      windowsPath(script)
    ]

    if (captureFile) {
      fs.mkdirSync(path.dirname(captureFile), {recursive: true})
      args.push(
        '-Capture',
        `${windowsPath(path.dirname(captureFile))}\\${path.basename(captureFile)}`,
        '-Owner',
        WSLG_OWNER,
        '-Title',
        BROWSER_TITLE.source
      )
    }

    return readWindowsWindows(
      execFileSync(POWERSHELL, args, {
        cwd: '/mnt/c',
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 60_000,
        stdio: ['ignore', 'pipe', 'ignore']
      })
    )
  } catch {
    return null
  }
}

// The windows of an X display, mapped ones only. Null when it has no answer.
/** @param {string} display */
function xWindows(display) {
  const env = {...process.env, DISPLAY: display}

  try {
    return readXWindows(
      execFileSync('xwininfo', ['-root', '-tree'], {
        env,
        encoding: 'utf8',
        timeout: 15_000,
        stdio: ['ignore', 'pipe', 'ignore']
      })
    ).filter((each) => {
      try {
        return execFileSync('xwininfo', ['-id', each.id, '-stats'], {
          env,
          encoding: 'utf8',
          timeout: 15_000,
          stdio: ['ignore', 'pipe', 'ignore']
        }).includes('IsViewable')
      } catch {
        return false
      }
    })
  } catch {
    return null
  }
}

// A picture of one window of an X display, or of all of it, and its colors.
/**
 * @param {string} display
 * @param {string} window an id, or "root"
 * @param {string} file
 */
function captureX(display, window, file) {
  const env = {...process.env, DISPLAY: display}

  try {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    execFileSync('import', ['-window', window, file], {
      env,
      timeout: 30_000,
      stdio: 'ignore'
    })

    return {
      file,
      colors: Number(
        execFileSync('identify', ['-format', '%k', file], {
          encoding: 'utf8',
          timeout: 30_000
        })
      )
    }
  } catch {
    return null
  }
}

// The browser window of a display case, looked for until it shows, and a
// picture of it. Xvfb holds this session alone, so its whole display is the
// window. WSLg is read on the Windows side, where a person would see it, and
// through its X display when Windows shows no such window.
/**
 * @param {Case} entry
 * @param {string | undefined} wslgDisplay
 * @param {string} captures the folder pictures are saved in
 */
async function readBrowserWindow(entry, wslgDisplay, captures) {
  const file = path.join(captures, `${entry.id}.png`)
  /** @type {{browserWindows: string[] | null, otherWindows: string[], capture: {file: string, colors: number, how?: string} | null}} */
  const read = {browserWindows: null, otherWindows: [], capture: null}
  // A window is mapped before its first paint, so a flat picture is read again.
  const drew = () => (read.capture?.colors || 0) >= CAPTURE_MIN_COLORS

  for (let waited = 0; waited < 10; waited++) {
    if (entry.display === 'xvfb') {
      const all = xWindows(XVFB_DISPLAY)

      if (all) {
        const browsers = browserWindows(all)

        read.browserWindows = browsers.map(describeWindow)
        read.otherWindows = all.map(describeWindow)

        if (browsers.length > 0) {
          read.capture = captureX(XVFB_DISPLAY, 'root', file)

          if (drew()) return read
        }
      }
    } else {
      const onWindows = windowsWindows(file)
      const onX = wslgDisplay ? xWindows(wslgDisplay) : null

      if (onWindows || onX) {
        const shown = browserWindows(onWindows?.windows || [], WSLG_OWNER)
        const drawn = browserWindows(onX || [])

        read.otherWindows = [
          ...(onWindows?.windows || []).map(
            (each) => `Windows: ${describeWindow(each)}`
          ),
          ...(onX || []).map((each) => `X: ${describeWindow(each)}`)
        ]

        read.browserWindows = [
          ...shown.map((each) => `Windows: ${describeWindow(each)}`),
          ...drawn.map((each) => `X: ${describeWindow(each)}`)
        ]

        if (shown.length > 0 && onWindows?.capture) {
          read.capture = onWindows.capture

          if (drew()) return read
        } else if (drawn.length > 0 && wslgDisplay) {
          read.capture = captureX(wslgDisplay, drawn[0].id, file)

          if (drew()) return read
        }
      }
    }

    await sleep(3000)
  }

  return read
}

/**
 * @param {Case} entry
 * @param {{cli: string, packs: string[], port: number, home: string, captures: string}} run
 */
async function runCase(entry, run) {
  const dir = projectDir(entry, run.home)

  writeProject(dir)

  /** @type {NodeJS.ProcessEnv} */
  const env = {
    ...process.env,
    EXTENSION_TELEMETRY_DISABLED: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0'
  }
  /** @type {string[]} */
  const hostMisses = []

  delete env.EXTENSION_BROWSER_FLAGS
  delete env.EXTENSION_HEADLESS
  delete env.EXTENSION_VERBOSITY

  if (entry.display === 'wslg') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) {
      hostMisses.push('this session has no WSLg display to launch on')
    }
  } else {
    delete env.DISPLAY
    delete env.WAYLAND_DISPLAY
  }

  for (const file of entry.needs || []) {
    if (!fs.existsSync(file)) hostMisses.push(`this host has no ${file}`)
  }

  const wslgDisplay = entry.display === 'wslg' ? env.DISPLAY : undefined

  if (entry.display === 'xvfb') env.DISPLAY = XVFB_DISPLAY
  if (entry.headless) env.EXTENSION_HEADLESS = '1'

  const {file, lead} = launcherOf(entry, run)

  // `preview` runs what `build` wrote, so the build comes first.
  if (entry.command === 'preview') {
    spawnSync(file, [...lead, 'build', '--browser', entry.browser], {
      cwd: dir,
      env,
      stdio: 'ignore',
      timeout: 180_000
    })
  }

  const before = windowsProcesses()
  let output = ''
  /** @type {number | null} */
  let exitCode = null
  const child = spawn(file, [...lead, ...commandArgs(entry, run.port)], {
    cwd: dir,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (output += chunk))
  child.on('error', (error) => {
    output += `\n${error.message}\n`
    exitCode = 127
  })

  child.on('exit', (code, signal) => (exitCode = code ?? (signal ? 128 : 1)))

  // A session is read once it shows what the case waits for, or has ended.
  const deadline = Date.now() + (entry.waitSeconds || 180) * 1000
  let files = sessionFiles(dir)
  let wasReady = false
  let settled = 0

  while (Date.now() < deadline && exitCode === null) {
    files = sessionFiles(dir)
    wasReady ||= files.ready?.status === 'ready'

    if (entry.expect.ready && wasReady) break

    const shown =
      (entry.expect.code || entry.expect.says) &&
      (!entry.expect.code ||
        readCodes([output, ...files.texts]).includes(entry.expect.code)) &&
      (entry.expect.says || []).every((text) => output.includes(text))

    if (shown && entry.expect.exit === undefined) break

    // A session that wrote "error" has said all it will, so a case that
    // waits for something else is read now and not at the deadline.
    if (files.ready?.status === 'error') settled += 1
    if (settled > 10) break

    await sleep(1000)
  }

  // A refusal that takes the server down a moment later is not "serving".
  if (exitCode === null) await sleep(3000)

  files = sessionFiles(dir)
  wasReady ||= files.ready?.status === 'ready'

  const onScreen =
    entry.expect.window && wasReady && exitCode === null
      ? await readBrowserWindow(entry, wslgDisplay, run.captures)
      : null
  const after = windowsProcesses()
  const windows = before && after ? newWindowsBrowsers(before, after) : null
  /** @type {Seen} */
  const seen = {
    exitCode,
    codes: readCodes([output, ...files.texts]),
    readyStatus: files.ready?.status,
    wasReady,
    listening: exitCode === null ? Boolean(await answers(run.port)) : false,
    output,
    newWindowsBrowsers: windows ? windows.tied : null,
    strayWindowsBrowsers: windows ? windows.stray : [],
    commands: runningCommands(),
    binaryPath: undefined,
    registryPackages:
      entry.launcher === 'npx' ? npxRegistryPackages(run.home) : null,
    hostMisses,
    browserWindows: onScreen ? onScreen.browserWindows : null,
    otherWindows: onScreen ? onScreen.otherWindows : [],
    capture: onScreen ? onScreen.capture : null
  }

  if (entry.pin) {
    try {
      seen.binaryPath = fs.realpathSync(entry.pin[1])
    } catch {
      // Left undefined: the binary is not on this host.
    }
  }

  // Ctrl+C first, as a user would, then the group, then a browser left over.
  if (exitCode === null && child.pid) {
    try {
      process.kill(-child.pid, 'SIGINT')
    } catch {
      // Already gone.
    }

    for (let waited = 0; waited < 20 && exitCode === null; waited++) {
      await sleep(1000)
    }

    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }

  const browserPid = Number(files.ready?.browserPid) || undefined

  if (alive(browserPid)) process.kill(Number(browserPid), 'SIGKILL')

  return {seen, misses: judge(entry.expect, seen)}
}

/**
 * @param {string} text
 * @returns {never}
 */
function usage(text) {
  console.error(text)
  process.exit(2)
}

// The check that no case starts a Windows browser is only worth something
// if it sees one: this starts a Windows Chrome from here and expects a miss.
async function controlWindowsBrowser() {
  const before = windowsProcesses()

  if (!before) usage('The Windows process list could not be read.')
  if (!fs.existsSync(CHROME_EXE)) usage(`${CHROME_EXE} is not on this host.`)

  const child = spawn(
    CHROME_EXE,
    [
      '--headless=new',
      '--no-first-run',
      '--user-data-dir=C:\\launch-lane\\control-profile',
      'about:blank'
    ],
    {cwd: '/mnt/c', detached: true, stdio: 'ignore'}
  )

  child.on('error', () => {})
  child.unref()

  let found = newWindowsBrowsers(before, before)

  for (let waited = 0; waited < 10 && found.tied.length === 0; waited++) {
    await sleep(3000)

    const after = windowsProcesses()

    if (after) found = newWindowsBrowsers(before, after)
  }

  // Only the browser this started is ended, never another one on the host.
  for (const pid of found.tiedPids) {
    spawnSync(
      '/mnt/c/Windows/System32/taskkill.exe',
      ['/F', '/T', '/PID', String(pid)],
      {cwd: '/mnt/c', stdio: 'ignore'}
    )
  }

  for (const text of found.tied) console.log(`seen: ${text}`)
  for (const text of found.stray) console.log(`not tied: ${text}`)

  if (found.tied.length === 0) {
    console.log(
      'FAIL a Windows Chrome started from this distribution was not seen as tied to the session.'
    )

    process.exit(1)
  }

  console.log('pass a Windows browser started from this distribution is seen.')
  process.exit(0)
}

// The lane packs its own classic Snap because the store has no browser
// under classic confinement. This asks the store on every run, prints what it
// answered, and fails the day one exists, so the lane moves to the real one.
async function searchClassicBrowserSnaps() {
  /** @type {Map<string, StoreSnap>} */
  const classic = new Map()

  for (const term of STORE_TERMS) {
    const url = `https://api.snapcraft.io/v2/snaps/find?q=${encodeURIComponent(term)}&confinement=classic&fields=title,summary`

    try {
      const answer = await fetch(url, {
        headers: {'Snap-Device-Series': '16'},
        signal: AbortSignal.timeout(20_000)
      })
      const body = /** @type {{results?: any[]}} */ (await answer.json())
      const results = body.results

      if (!Array.isArray(results)) throw new Error(`HTTP ${answer.status}`)

      console.log(
        `store: "${term}" under classic confinement: ${results.length} Snaps`
      )

      for (const each of results) {
        classic.set(each.name, {
          name: String(each.name),
          title: String(each.snap?.title || ''),
          summary: String(each.snap?.summary || '')
        })
      }
    } catch (error) {
      console.log(
        `::warning title=Snap store not read::"${term}" could not be searched (${error instanceof Error ? error.message : error}), so this run does not show that no classic Snap browser exists.`
      )
    }
  }

  for (const each of classic.values()) {
    console.log(`  classic: ${each.name} | ${each.title} | ${each.summary}`)
  }

  const browsers = classicBrowserSnaps([...classic.values()])

  if (browsers.length > 0) {
    console.log(
      `FAIL the store has a browser under classic confinement: ${browsers.map((each) => each.name).join(', ')}. Test the classic case with it and drop the local ${CLASSIC_SNAP}.`
    )

    process.exit(1)
  }

  console.log(
    `pass none of the ${classic.size} classic Snaps the store named is a web browser, so the local ${CLASSIC_SNAP} stands in.`
  )

  process.exit(0)
}

async function main() {
  const flag = (/** @type {string} */ name) => {
    const at = process.argv.indexOf(name)

    return at === -1 ? undefined : process.argv[at + 1]
  }

  if (process.argv.includes('--classic-snap-search')) {
    await searchClassicBrowserSnaps()
  }

  if (process.argv.includes('--control-windows-browser')) {
    await controlWindowsBrowser()
  }

  const setName = flag('--set') || ''
  const cases = CASE_SETS[setName]
  const cli = path.resolve(flag('--cli') || '')
  const packsDir = flag('--packs')

  if (!cases) {
    usage(`--set got "${setName}". Use ${Object.keys(CASE_SETS).join(', ')}.`)
  }

  if (!fs.existsSync(cli)) usage(`--cli got "${cli}", which is not a file.`)

  // The CLI under test is the one this commit packs. An install that took a
  // package from the registry would test the last release instead.
  const lock = path.resolve(cli, '..', '..', '..', '..', 'package-lock.json')

  if (fs.existsSync(lock)) {
    const strays = fromRegistry(fs.readFileSync(lock, 'utf8'))

    if (strays.length > 0) {
      usage(
        `${lock} took ${strays.join(', ')} from a registry, not from the tarballs of this commit.`
      )
    }
  }

  const packs = packsDir
    ? fs
        .readdirSync(packsDir)
        .filter((name) => name.endsWith('.tgz'))
        .map((name) => path.resolve(packsDir, name))
    : []

  if (cases.some((entry) => entry.launcher === 'npx') && packs.length < 4) {
    usage('--packs must name the folder of the four packed tarballs.')
  }

  const captures = path.resolve(
    flag('--captures') || path.join(os.tmpdir(), 'launch-lane-captures')
  )
  /** @type {import('node:child_process').ChildProcess | undefined} */
  let xvfb

  if (cases.some((entry) => entry.display === 'xvfb')) {
    xvfb = spawn(
      'Xvfb',
      [XVFB_DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'],
      {stdio: 'ignore'}
    )

    xvfb.on('error', () => usage('Xvfb is not installed on this host.'))
    await sleep(3000)
  }

  const rows = []
  let failed = 0
  let known = 0
  let port = 8600

  for (const entry of cases) {
    port += 1

    const started = Date.now()
    const {seen, misses} = await runCase(entry, {
      cli,
      packs,
      port,
      home: os.homedir(),
      captures
    })
    const seconds = Math.round((Date.now() - started) / 1000)
    const {verdict, notes} = verdictOf(entry, misses)

    console.log(
      `${verdict} ${entry.id} (${seconds} s): exit ${seen.exitCode ?? 'running'}, ready ${seen.readyStatus ?? 'none'}, codes ${seen.codes.join(', ') || 'none'}`
    )

    rows.push(
      `| ${entry.id} | ${verdict} | ${seconds} s | ${notes.join('. ')} |`
    )

    if (seen.capture) {
      console.log(
        `  window: ${(seen.browserWindows || [])[0]}, capture ${path.basename(seen.capture.file)} holds ${seen.capture.colors} colors${seen.capture.how ? ` (read from the ${seen.capture.how})` : ''}`
      )
    }

    for (const text of seen.strayWindowsBrowsers) {
      console.log(`  note: Windows started a browser of its own: ${text}`)
    }

    if (verdict === 'known') known += 1
    if (verdict === 'FAIL') failed += 1

    if (verdict !== 'pass') {
      for (const note of notes) console.log(`  ${note}`)

      console.log('  The output of the command, last 60 lines:')

      for (const text of seen.output.trimEnd().split('\n').slice(-60)) {
        console.log(`    ${text}`)
      }
    }
  }

  xvfb?.kill('SIGKILL')

  const summary = [
    `### Launch on this host: ${setName}`,
    '',
    '| Case | Result | Time | Notes |',
    '| --- | --- | --- | --- |',
    ...rows,
    ''
  ].join('\n')

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  }

  const knownNote =
    known > 0 ? `, ${known} recorded as a known open defect` : ''

  console.log(
    failed === 0
      ? `All ${cases.length} cases of "${setName}" passed${knownNote}.`
      : `${failed} of ${cases.length} cases of "${setName}" failed${knownNote}.`
  )

  process.exit(failed === 0 ? 0 : 1)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main()
