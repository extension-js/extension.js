#!/usr/bin/env node

import {execFileSync, spawn} from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

// Launch rules that only a real host can prove: a session inside WSL and a
// browser confined by Snap. Each case starts the built CLI on a small project
// and reads what the session wrote. Every case runs with no display.

const WINDOWS_BROWSERS = ['chrome.exe', 'msedge.exe', 'firefox.exe']
const CHROME_EXE = '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe'
const FIREFOX_EXE = '/mnt/c/Program Files/Mozilla Firefox/firefox.exe'
const SNAP_FIREFOX = ['--gecko-binary', '/snap/bin/firefox']
const SNAP_CHROMIUM = ['--chromium-binary', '/snap/bin/chromium']

/**
 * @typedef {object} Expectation
 * @property {boolean} [ready] ready.json reads "ready" while the session lives
 * @property {string} [code] the error code the session must report
 * @property {number} [exit] the exit code the command must end with
 * @property {boolean} [serving] the session is alive and its port answers
 * @property {boolean} [noWindowsBrowser] no Windows browser process appeared
 * @property {boolean} [noWindowsPath] the output names no /mnt/c path
 * @property {string} [notSpawned] no process whose command holds this text
 * @property {string} [notFrom] the binary must not resolve under this folder
 */

/**
 * @typedef {object} Case
 * @property {string} id
 * @property {'dev' | 'start'} command
 * @property {string} browser
 * @property {string[]} [pin] the binary flag and its path
 * @property {'home' | 'outside' | 'dot'} [place] where the project lives
 * @property {boolean} [headless]
 * @property {Expectation} expect
 */

const wslRefusal = {noWindowsBrowser: true, noWindowsPath: true}

/** @type {Record<string, Case[]>} */
export const CASE_SETS = {
  // WSL2 before any Linux browser is installed in the distribution.
  'wsl-bare': [
    {
      id: 'no-browser-chrome',
      command: 'dev',
      browser: 'chrome',
      expect: {code: 'E_BROWSER_NOT_FOUND', serving: true, ...wslRefusal}
    },
    {
      id: 'no-browser-firefox',
      command: 'dev',
      browser: 'firefox',
      expect: {code: 'E_BROWSER_NOT_FOUND', serving: true, ...wslRefusal}
    },
    // The refusal repeats the path the user passed, so the path check is off.
    {
      id: 'pinned-chrome-exe',
      command: 'dev',
      browser: 'chrome',
      pin: ['--chromium-binary', CHROME_EXE],
      expect: {
        code: 'E_BROWSER_BINARY_INVALID',
        exit: 1,
        noWindowsBrowser: true
      }
    },
    {
      id: 'pinned-firefox-exe',
      command: 'dev',
      browser: 'firefox',
      pin: ['--gecko-binary', FIREFOX_EXE],
      expect: {
        code: 'E_BROWSER_BINARY_INVALID',
        exit: 1,
        noWindowsBrowser: true
      }
    }
  ],
  // WSL2 with a Linux Chrome and Firefox installed.
  wsl: [
    {
      id: 'no-display-dev-chrome',
      command: 'dev',
      browser: 'chrome',
      expect: {code: 'E_NO_DISPLAY', serving: true, ...wslRefusal}
    },
    {
      id: 'no-display-dev-firefox',
      command: 'dev',
      browser: 'firefox',
      expect: {code: 'E_NO_DISPLAY', serving: true, ...wslRefusal}
    },
    {
      id: 'no-display-start-chrome',
      command: 'start',
      browser: 'chrome',
      expect: {code: 'E_NO_DISPLAY', exit: 1, ...wslRefusal}
    },
    {
      id: 'headless-chrome',
      command: 'dev',
      browser: 'chrome',
      headless: true,
      expect: {ready: true, serving: true, ...wslRefusal}
    },
    {
      id: 'headless-firefox',
      command: 'dev',
      browser: 'firefox',
      headless: true,
      expect: {ready: true, serving: true, ...wslRefusal}
    }
  ],
  // A Linux host with the Snap Firefox and Chromium.
  snap: [
    {
      id: 'snap-home-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: SNAP_FIREFOX,
      headless: true,
      expect: {ready: true, serving: true}
    },
    {
      id: 'snap-home-chromium',
      command: 'dev',
      browser: 'chromium',
      pin: SNAP_CHROMIUM,
      headless: true,
      expect: {ready: true, serving: true}
    },
    {
      id: 'snap-outside-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: SNAP_FIREFOX,
      place: 'outside',
      headless: true,
      expect: {code: 'E_BROWSER_LAUNCH', notSpawned: '/snap/firefox/'}
    },
    {
      id: 'snap-outside-chromium',
      command: 'dev',
      browser: 'chromium',
      pin: SNAP_CHROMIUM,
      place: 'outside',
      headless: true,
      expect: {code: 'E_BROWSER_LAUNCH', notSpawned: '/snap/chromium/'}
    },
    {
      id: 'snap-dot-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: SNAP_FIREFOX,
      place: 'dot',
      headless: true,
      expect: {code: 'E_BROWSER_LAUNCH', notSpawned: '/snap/firefox/'}
    },
    {
      id: 'snap-dot-chromium',
      command: 'dev',
      browser: 'chromium',
      pin: SNAP_CHROMIUM,
      place: 'dot',
      headless: true,
      expect: {code: 'E_BROWSER_LAUNCH', notSpawned: '/snap/chromium/'}
    },
    // The refusal is for a Snap alone: a packaged browser reads any folder.
    {
      id: 'packaged-outside-firefox',
      command: 'dev',
      browser: 'firefox',
      pin: ['--gecko-binary', '/usr/bin/firefox'],
      place: 'outside',
      headless: true,
      expect: {ready: true, serving: true, notFrom: '/snap/'}
    }
  ]
}

// Where a case keeps its project. A Snap reads the first and not the others.
/**
 * @param {Case} entry
 * @param {{home: string, outside: string}} roots
 */
export function projectDir(entry, roots) {
  if (entry.place === 'outside') return path.join(roots.outside, entry.id)

  if (entry.place === 'dot') {
    return path.join(roots.home, '.launch-hosts', entry.id)
  }

  return path.join(roots.home, 'launch-hosts', entry.id)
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

// The process ids of the Windows browsers in `tasklist /FO CSV /NH` output.
/** @param {string} csv */
export function windowsBrowserPids(csv) {
  const pids = []

  for (const line of csv.split(/\r?\n/)) {
    const cells = line.split('","').map((cell) => cell.replace(/"/g, ''))

    if (WINDOWS_BROWSERS.includes((cells[0] || '').toLowerCase())) {
      pids.push(cells[1])
    }
  }

  return pids
}

/**
 * @typedef {object} Seen
 * @property {number | null} exitCode null while the command is still running
 * @property {string[]} codes
 * @property {string | undefined} readyStatus read while the session lived
 * @property {boolean} listening
 * @property {string} output
 * @property {string[] | null} newWindowsBrowsers null when they were not read
 * @property {string[]} commands the command lines running at the reading
 * @property {string | undefined} binaryPath the pinned binary, resolved
 */

// Every way a reading falls short of what the case expects, in words.
/**
 * @param {Expectation} expect
 * @param {Seen} seen
 */
export function judge(expect, seen) {
  const misses = []

  if (expect.ready && seen.readyStatus !== 'ready') {
    misses.push(
      `ready.json read ${JSON.stringify(seen.readyStatus)} while the session lived, not "ready"`
    )
  }

  if (expect.code && !seen.codes.includes(expect.code)) {
    misses.push(
      `no ${expect.code} in the output or the session files (saw ${seen.codes.join(', ') || 'no code'})`
    )
  }

  if (expect.ready && seen.codes.length > 0) {
    misses.push(`a ready session reported ${seen.codes.join(', ')}`)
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
      misses.push(
        `a Windows browser was started (pid ${seen.newWindowsBrowsers.join(', ')})`
      )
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

  return misses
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

function windowsBrowsers() {
  if (!fs.existsSync('/mnt/c/Windows/System32/tasklist.exe')) return null

  try {
    return windowsBrowserPids(
      execFileSync(
        '/mnt/c/Windows/System32/tasklist.exe',
        ['/FO', 'CSV', '/NH'],
        {cwd: '/mnt/c', encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}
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

/**
 * @param {Case} entry
 * @param {{cli: string, port: number, roots: {home: string, outside: string}}} run
 */
async function runCase(entry, run) {
  const dir = projectDir(entry, run.roots)

  writeProject(dir)

  /** @type {NodeJS.ProcessEnv} */
  const env = {
    ...process.env,
    EXTENSION_TELEMETRY_DISABLED: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0'
  }

  delete env.DISPLAY
  delete env.WAYLAND_DISPLAY
  delete env.EXTENSION_BROWSER_FLAGS
  delete env.EXTENSION_HEADLESS

  if (entry.headless) env.EXTENSION_HEADLESS = '1'

  const before = windowsBrowsers()
  const args = [run.cli, entry.command, '--browser', entry.browser]

  if (entry.pin) args.push(...entry.pin)
  if (entry.command === 'dev') args.push('--port', String(run.port))

  let output = ''
  /** @type {number | null} */
  let exitCode = null
  const child = spawn(process.execPath, args, {
    cwd: dir,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (output += chunk))
  child.on('exit', (code, signal) => (exitCode = code ?? (signal ? 128 : 1)))

  // A session is read once it shows what the case waits for, or has ended.
  const deadline = Date.now() + 180_000
  let files = sessionFiles(dir)

  while (Date.now() < deadline && exitCode === null) {
    files = sessionFiles(dir)

    if (entry.expect.ready && files.ready?.status === 'ready') break

    if (
      entry.expect.code &&
      entry.expect.exit === undefined &&
      readCodes([output, ...files.texts]).includes(entry.expect.code)
    ) {
      break
    }

    await sleep(1000)
  }

  // A refusal that takes the server down a moment later is not "serving".
  if (exitCode === null) await sleep(3000)

  files = sessionFiles(dir)

  const after = windowsBrowsers()
  /** @type {Seen} */
  const seen = {
    exitCode,
    codes: readCodes([output, ...files.texts]),
    readyStatus: files.ready?.status,
    listening: exitCode === null ? await answers(run.port) : false,
    output,
    newWindowsBrowsers:
      before && after ? after.filter((pid) => !before.includes(pid)) : null,
    commands: runningCommands(),
    binaryPath: undefined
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

async function main() {
  const flag = (/** @type {string} */ name) => {
    const at = process.argv.indexOf(name)

    return at === -1 ? undefined : process.argv[at + 1]
  }

  const setName = flag('--set') || ''
  const cases = CASE_SETS[setName]
  const cli = path.resolve(flag('--cli') || '')

  if (!cases) {
    console.error(
      `--set got "${setName}". Use ${Object.keys(CASE_SETS).join(', ')}.`
    )

    process.exit(2)
  }

  if (!fs.existsSync(cli)) {
    console.error(`--cli got "${cli}", which is not a file.`)
    process.exit(2)
  }

  const roots = {
    home: os.homedir(),
    outside: flag('--outside') || '/opt/launch-hosts'
  }
  const rows = []
  let failed = 0
  let port = 8600

  for (const entry of cases) {
    port += 1

    const started = Date.now()
    const {seen, misses} = await runCase(entry, {cli, port, roots})
    const seconds = Math.round((Date.now() - started) / 1000)
    const verdict = misses.length === 0 ? 'pass' : 'FAIL'

    console.log(
      `${verdict} ${entry.id} (${seconds} s): exit ${seen.exitCode ?? 'running'}, ready ${seen.readyStatus ?? 'none'}, codes ${seen.codes.join(', ') || 'none'}`
    )

    rows.push(
      `| ${entry.id} | ${verdict} | ${seconds} s | ${misses.join('. ')} |`
    )

    if (misses.length > 0) {
      failed += 1

      for (const miss of misses) console.log(`  ${miss}`)

      console.log('  The output of the command, last 60 lines:')

      for (const line of seen.output.trimEnd().split('\n').slice(-60)) {
        console.log(`    ${line}`)
      }
    }
  }

  const summary = [
    `### Launch on this host: ${setName}`,
    '',
    '| Case | Result | Time | What fell short |',
    '| --- | --- | --- | --- |',
    ...rows,
    ''
  ].join('\n')

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  }

  console.log(
    failed === 0
      ? `All ${cases.length} cases of "${setName}" passed.`
      : `${failed} of ${cases.length} cases of "${setName}" failed.`
  )

  process.exit(failed === 0 ? 0 : 1)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main()
