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
// A local Snap the lane packs itself: classic confinement around the
// packaged Firefox, since no browser ships as a classic Snap.
export const CLASSIC_SNAP = 'launch-lane-firefox'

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
          expect: {ready: true, serving: true, ...wslRefusal}
        },
        {
          id: `wslg-${browser}`,
          command: 'dev',
          browser,
          display: 'wslg',
          expect: {ready: true, serving: true, ...wslRefusal}
        }
      ]
    )
  ],
  // WSL1 with a Linux Chrome and Firefox installed. Chromium traps at startup
  // there, which is not ours to fix, so the case holds the CLI to naming it.
  wsl1: [
    pinnedExeCase('chrome'),
    pinnedExeCase('firefox'),
    ...noDisplayCases('chrome', wslRefusal),
    ...noDisplayCases('firefox', wslRefusal),
    {
      id: 'wsl1-headless-chrome',
      command: 'dev',
      browser: 'chrome',
      headless: true,
      waitSeconds: 90,
      expect: {
        notReady: true,
        says: ["can't run under WSL1", 'wsl --set-version'],
        ...wslRefusal
      }
    },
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
          expect: {ready: true, serving: true}
        }
      ]
    ),
    {
      id: 'xvfb-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: PACKAGED_FIREFOX,
      display: 'xvfb',
      expect: {ready: true, serving: true, notFrom: '/snap/'}
    }
  ],
  // A Linux host with the Snap Firefox and Chromium.
  snap: [
    ...snapReady('snap-home', {headless: true}),
    ...snapReady('snap-home-xvfb', {display: 'xvfb'}),
    ...snapRefusals('outside'),
    ...snapRefusals('dot'),
    ...snapRefusals('tmp'),
    ...snapRefusals('srv'),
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
  // The same with the plug disconnected: the Snap cannot read the project.
  // The Snap starts, cannot write its profile under /mnt and exits. The CLI
  // then blames the pinned binary and never names the plug.
  'snap-mount-disconnected': snapRefusals('mnt').map((entry) => ({
    ...entry,
    id: entry.id.replace('snap-mnt', 'snap-mnt-disconnected'),
    waitSeconds: 30,
    knownDefect:
      'with the removable-media plug disconnected the Snap is started, exits, and the CLI says the pinned binary "may not be a browser", with no error code and no word about the plug',
    expect: {...entry.expect, says: ['removable-media']}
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

/**
 * @param {Case} entry
 * @param {{cli: string, packs: string[], port: number, home: string}} run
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

  if (entry.display === 'xvfb') env.DISPLAY = ':99'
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
    hostMisses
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

async function main() {
  const flag = (/** @type {string} */ name) => {
    const at = process.argv.indexOf(name)

    return at === -1 ? undefined : process.argv[at + 1]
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

  /** @type {import('node:child_process').ChildProcess | undefined} */
  let xvfb

  if (cases.some((entry) => entry.display === 'xvfb')) {
    xvfb = spawn(
      'Xvfb',
      [':99', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'],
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
      home: os.homedir()
    })
    const seconds = Math.round((Date.now() - started) / 1000)
    const {verdict, notes} = verdictOf(entry, misses)

    console.log(
      `${verdict} ${entry.id} (${seconds} s): exit ${seen.exitCode ?? 'running'}, ready ${seen.readyStatus ?? 'none'}, codes ${seen.codes.join(', ') || 'none'}`
    )

    rows.push(
      `| ${entry.id} | ${verdict} | ${seconds} s | ${notes.join('. ')} |`
    )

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
