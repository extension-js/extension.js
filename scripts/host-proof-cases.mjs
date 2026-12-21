#!/usr/bin/env node

import {execFileSync, spawn} from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

// Rules that only a real Windows or macOS host can prove: a project created
// on Windows, a pinned browser binary, the Firefox process a session adopts,
// and a warning Firefox prints in a tab. Each case runs the packed CLI and
// reads what the session wrote and which processes it left.

const WINDOWS = process.platform === 'win32'
export const SETS = ['create', 'pins', 'cleanup-warning', 'handoff']
const FIREFOX = WINDOWS
  ? 'C:\\Program Files\\Mozilla Firefox\\firefox.exe'
  : process.platform === 'darwin'
    ? '/Applications/Firefox.app/Contents/MacOS/firefox'
    : '/usr/bin/firefox'
// A program every host has that is not a browser.
const NOT_A_BROWSER = WINDOWS ? 'C:\\Windows\\System32\\whoami.exe' : '/bin/ls'
const BAD_PIN_CODES = ['E_BROWSER_BINARY_INVALID', 'E_BROWSER_LAUNCH']
// What a session prints when the browser it started is gone or was lost.
export const TORN_DOWN = [
  'without being asked to',
  'messaging channel closed unexpectedly',
  'debugging connection to Firefox closed unexpectedly',
  'so it was left running'
]
const READY_TEXT = 'ready for development'
const CLEANUP_CODE = 'W_CONTENT_SCRIPT_CLEANUP'
const AUTO_EXIT_MS = 40000

/** @type {{name: string, ok: boolean, detail: string}[]} */
const results = []

/**
 * @param {string} name
 * @param {unknown} ok
 * @param {string} [detail]
 */
function check(name, ok, detail = '') {
  results.push({name, ok: Boolean(ok), detail})
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail}` : ''}`
  )
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * @param {() => unknown} read
 * @param {number} ms
 */
async function waitFor(read, ms) {
  const end = Date.now() + ms

  while (Date.now() < end) {
    const value = await read()

    if (value) return value

    await sleep(500)
  }

  return undefined
}

/** @param {string} text */
function tail(text, size = 1500) {
  return text.length > size ? `...${text.slice(-size)}` : text
}

// Starts the CLI and collects what it prints.
/**
 * @param {string} cli
 * @param {string[]} args
 * @param {{cwd: string, env?: Record<string, string>}} options
 */
function start(cli, args, options) {
  const child = spawn(process.execPath, [cli, ...args], {
    cwd: options.cwd,
    env: {...process.env, ...options.env},
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const session = {
    child,
    out: '',
    /** @type {number | null | undefined} */
    code: undefined,
    ended: new Promise((resolve) => child.once('close', resolve))
  }

  child.stdout.on('data', (chunk) => (session.out += chunk))
  child.stderr.on('data', (chunk) => (session.out += chunk))
  child.once('close', (code) => (session.code = code ?? null))

  return session
}

// Runs the CLI to its end, or stops it at the time limit.
/**
 * @param {string} cli
 * @param {string[]} args
 * @param {{cwd: string, env?: Record<string, string>, ms: number, until?: (out: string) => boolean}} options
 */
async function run(cli, args, options) {
  const session = start(cli, args, options)
  const began = Date.now()
  const done = await waitFor(
    () => session.code !== undefined || options.until?.(session.out),
    options.ms
  )
  const exited = session.code !== undefined

  if (!exited) {
    session.child.kill()
    await Promise.race([session.ended, sleep(10000)])
  }

  return {
    out: session.out,
    code: session.code,
    exited,
    timedOut: !done,
    seconds: Math.round((Date.now() - began) / 1000)
  }
}

// The JSON frames among the lines of an output.
/**
 * @param {string} out
 */
export function frames(out) {
  /** @type {any[]} */
  const found = []

  for (const line of out.split('\n')) {
    const text = line.trim()

    if (!text.startsWith('{')) continue

    try {
      found.push(JSON.parse(text))
    } catch {
      // A line that only looks like a frame.
    }
  }

  return found
}

/**
 * @param {string} dir
 * @param {string} browser
 */
function readReady(dir, browser) {
  try {
    return JSON.parse(
      fs.readFileSync(
        path.join(dir, 'dist', 'extension-js', browser, 'ready.json'),
        'utf8'
      )
    )
  } catch {
    return undefined
  }
}

// The rows of `ps -axo pid=,ppid=,command=`.
/**
 * @param {string} text
 */
export function readPosixProcesses(text) {
  /** @type {{pid: number, ppid: number, command: string}[]} */
  const rows = []

  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)

    if (match) {
      rows.push({
        pid: Number(match[1]),
        ppid: Number(match[2]),
        command: match[3]
      })
    }
  }

  return rows
}

// The rows PowerShell prints for Win32_Process as JSON.
/**
 * @param {string} text
 */
export function readWindowsProcesses(text) {
  const parsed = JSON.parse(text || '[]')

  return (Array.isArray(parsed) ? parsed : [parsed]).map((row) => ({
    pid: Number(row.ProcessId),
    ppid: Number(row.ParentProcessId),
    command: String(row.CommandLine ?? row.Name ?? '')
  }))
}

function processes() {
  try {
    if (!WINDOWS) {
      return readPosixProcesses(
        execFileSync('ps', ['-axo', 'pid=,ppid=,command='], {
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024
        })
      )
    }

    return readWindowsProcesses(
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'
        ],
        {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}
      )
    )
  } catch {
    return []
  }
}

// The browser processes a session started for one project: their command
// line names a folder of the project, and this script is none of them.
/**
 * @param {{pid: number, ppid: number, command: string}[]} rows
 * @param {string} dir
 */
export function browserRows(rows, dir) {
  const marker = path.join(dir, 'dist').toLowerCase()

  return rows.filter(
    (row) =>
      row.command.toLowerCase().includes(marker) &&
      !/extension\.cjs|host-proof-cases/.test(row.command)
  )
}

// The pid a Firefox session says it adopted, when it says so.
/**
 * @param {string} out
 */
export function adoptedPid(out) {
  // A session can hand over more than once, and the last one is who it serves.
  const match = [
    ...out.matchAll(/handed the session to pid (\d+) \(launcher pid (\d+)\)/g)
  ].at(-1)

  return match ? {pid: Number(match[1]), launcher: Number(match[2])} : undefined
}

// The texts in a session's output that say its browser was torn down.
/**
 * @param {string} out
 */
export function tornDown(out) {
  return TORN_DOWN.filter((text) => out.includes(text))
}

/** @param {string} dir */
function freshDir(dir) {
  fs.rmSync(dir, {recursive: true, force: true})
  fs.mkdirSync(dir, {recursive: true})

  return dir
}

// A project with no dependency, so no case waits for an install.
/**
 * @param {string} dir
 */
function writeProject(dir) {
  freshDir(dir)
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({name: 'host-proof-case', version: '0.0.1', private: true})
  )

  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Host proof case',
      version: '0.0.1',
      content_scripts: [
        {matches: ['https://example.com/*'], js: ['content.js']}
      ]
    })
  )

  fs.writeFileSync(path.join(dir, 'content.js'), 'console.log("case")\n')
}

// Waits for a session to end by itself, then for its browser to be gone.
/**
 * @param {ReturnType<typeof start>} session
 * @param {string} dir
 * @param {string} name
 */
async function endsClean(session, dir, name) {
  const ended = await waitFor(
    () => session.code !== undefined,
    AUTO_EXIT_MS + 90000
  )

  if (!ended) {
    session.child.kill()
    await Promise.race([session.ended, sleep(10000)])
  }

  check(`${name}: the session ends by itself`, ended, tail(session.out, 600))

  const gone = await waitFor(
    () => browserRows(processes(), dir).length === 0,
    30000
  )

  check(
    `${name}: no browser process is left`,
    gone,
    browserRows(processes(), dir)
      .map((row) => `${row.pid} ${row.command.slice(0, 200)}`)
      .join('\n     ')
  )
}

/**
 * @param {string} cli
 * @param {string} work
 */
async function createCases(cli, work) {
  const folders = [path.join(work, 'plain'), path.join(work, 'with space')]

  for (const folder of folders) {
    freshDir(folder)

    const label = path.basename(folder)
    const made = await run(cli, ['create', 'made', '--output', 'json'], {
      cwd: folder,
      env: {EXTENSION_TELEMETRY_DEBUG: '1'},
      ms: 180000
    })
    const last = frames(made.out).at(-1)
    const project = path.join(folder, 'made')
    const manifest = ['manifest.json', path.join('src', 'manifest.json')].some(
      (file) => fs.existsSync(path.join(project, file))
    )

    check(
      `create in "${label}": exit 0 and an ok frame`,
      made.code === 0 && last?.ok === true,
      `exit ${made.code}\n     ${tail(made.out)}`
    )

    check(`create in "${label}": a manifest is written`, manifest, project)
    check(
      `create in "${label}": no E_INTERNAL`,
      !made.out.includes('E_INTERNAL'),
      tail(made.out)
    )

    const installed = await run(cli, ['create', 'installed', '--install'], {
      cwd: folder,
      env: {EXTENSION_TELEMETRY_DEBUG: '1'},
      ms: 600000
    })

    check(
      `create --install in "${label}": exit 0 with the dependencies in place`,
      installed.code === 0 &&
        fs.existsSync(path.join(folder, 'installed', 'node_modules')) &&
        !installed.out.includes('E_INTERNAL'),
      `exit ${installed.code}\n     ${tail(installed.out)}`
    )
  }
}

/**
 * @param {string} cli
 * @param {string} work
 * @param {string} firefox
 */
async function pinCases(cli, work, firefox) {
  const dir = path.join(work, 'pins')

  writeProject(dir)

  const missing = path.join(work, 'nope', WINDOWS ? 'chrome.exe' : 'chrome')
  const fake = path.join(dir, 'fake-browser.exe')

  fs.writeFileSync(fake, 'not a browser')

  const refusals = [
    {name: 'a pin that is not there', pin: ['--chromium-binary', missing]},
    {
      name: 'a pinned file that is not a program',
      pin: ['--chromium-binary', fake]
    },
    {
      name: 'a pinned program that is not a browser',
      pin: ['--gecko-binary', NOT_A_BROWSER]
    }
  ]

  for (const refusal of refusals) {
    const named = (/** @type {string} */ out) =>
      frames(out).some((frame) => frame?.error?.code)
    const ran = await run(
      cli,
      ['dev', '.', ...refusal.pin, '--output', 'json'],
      {
        cwd: dir,
        ms: 60000,
        until: named
      }
    )
    const error = frames(ran.out).find((frame) => frame?.error?.code)?.error

    check(
      `${refusal.name}: refused within 60 seconds with a browser code`,
      BAD_PIN_CODES.includes(error?.code),
      `code ${error?.code} after ${ran.seconds}s\n     ${tail(ran.out, 600)}`
    )

    check(
      `${refusal.name}: the message names the pinned path`,
      String(error?.message ?? '').includes(refusal.pin[1]),
      String(error?.message ?? '')
    )

    check(
      `${refusal.name}: no browser process is left`,
      await waitFor(() => browserRows(processes(), dir).length === 0, 20000)
    )
  }

  const launches = [
    {
      name: 'pinned Firefox',
      browser: 'firefox',
      args: ['--gecko-binary', firefox]
    },
    ...(WINDOWS ? [{name: 'Edge', browser: 'edge', args: []}] : [])
  ]

  for (const launch of launches) {
    const session = start(
      cli,
      ['dev', '.', '--browser', launch.browser, ...launch.args],
      {cwd: dir, env: {EXTENSION_AUTO_EXIT_MS: String(AUTO_EXIT_MS)}}
    )
    const ready = await waitFor(
      () =>
        readReady(dir, launch.browser)?.status === 'ready' &&
        session.code === undefined,
      120000
    )
    const rows = browserRows(processes(), dir)

    check(`${launch.name}: the session is ready`, ready, tail(session.out, 900))
    check(
      `${launch.name}: the browser runs on a profile inside the project`,
      rows.length > 0,
      `${rows.length} process rows name ${path.join(dir, 'dist')}`
    )

    check(
      `${launch.name}: no E_INTERNAL`,
      !session.out.includes('E_INTERNAL'),
      tail(session.out, 600)
    )

    await endsClean(session, dir, launch.name)
  }
}

const CLEANUP_BACKGROUND = `const done = new Set()
const rerun = (id) => {
  if (done.has(id)) return
  done.add(id)
  setTimeout(() => {
    for (const file of browser.runtime.getManifest().content_scripts[0].js) {
      browser.scripting
        .executeScript({target: {tabId: id}, files: [file]})
        .catch((error) => console.error('rerun failed', String(error)))
    }
  }, 4000)
}
const page = (url) => String(url).startsWith('http://127.0.0.1')
browser.tabs.onUpdated.addListener((id, info, tab) => {
  if (info.status === 'complete' && page(tab.url)) rerun(id)
})
browser.tabs.query({}).then((tabs) => {
  for (const tab of tabs) if (tab.status === 'complete' && page(tab.url)) rerun(tab.id)
})
`

// A content script whose cleanup throws, run a second time in the same tab:
// the only way the old cleanup is reached, since an edit reloads the add-on.
/**
 * @param {string} cli
 * @param {string} work
 * @param {string} firefox
 */
async function cleanupWarningCase(cli, work, firefox) {
  const dir = path.join(work, 'cleanup')

  freshDir(dir)
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'cleanup-warning-case',
      version: '0.0.1',
      private: true
    })
  )

  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Cleanup warning case',
      version: '1.0.0',
      permissions: ['scripting', 'tabs'],
      host_permissions: ['http://127.0.0.1/*'],
      background: {scripts: ['background.js']},
      browser_specific_settings: {
        gecko: {id: 'cleanup-warning-case@example.com'}
      },
      content_scripts: [{matches: ['http://127.0.0.1/*'], js: ['content.js']}]
    })
  )

  fs.writeFileSync(
    path.join(dir, 'content.js'),
    "export default function mount() {\n  document.body.dataset.proof = 'mounted'\n  return () => {\n    throw new Error('proof teardown')\n  }\n}\n"
  )

  fs.writeFileSync(path.join(dir, 'background.js'), CLEANUP_BACKGROUND)

  const server = http.createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><title>proof</title><body>proof</body>')
  })

  await new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(undefined))
  )

  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const session = start(
    cli,
    [
      'dev',
      '.',
      '--browser',
      'firefox',
      ...(fs.existsSync(firefox) ? ['--gecko-binary', firefox] : []),
      '--allow-eval',
      '--starting-url',
      `http://127.0.0.1:${port}/`
    ],
    {cwd: dir, env: {EXTENSION_AUTO_EXIT_MS: '90000'}}
  )
  const ready = await waitFor(
    () =>
      readReady(dir, 'firefox')?.status === 'ready' &&
      session.code === undefined,
    120000
  )

  check('cleanup warning: the session is ready', ready, tail(session.out, 900))

  const logs = async () =>
    (
      await run(
        cli,
        [
          'logs',
          '.',
          '--browser',
          'firefox',
          '--context',
          'content',
          '--output',
          'ndjson'
        ],
        {cwd: dir, ms: 30000}
      )
    ).out
  const seen = /** @type {string | undefined} */ (
    await waitFor(async () => {
      const text = await logs()

      return text.includes(CLEANUP_CODE) ? text : undefined
    }, 45000)
  )
  // A second copy of the warning would land right behind the first.
  await sleep(3000)

  const text = seen ? await logs() : ''
  const lines = text.split('\n').filter((line) => line.includes(CLEANUP_CODE))

  check(
    'cleanup warning: Firefox prints the warning once',
    lines.length === 1,
    `${lines.length} lines\n     ${tail(lines.join('\n') || (await logs()), 900)}`
  )

  check(
    'cleanup warning: it names the script and carries the error',
    lines.length > 0 &&
      lines[0].includes('content.js') &&
      text.includes('proof teardown'),
    tail(lines[0] ?? '', 600)
  )

  const mounted = await run(
    cli,
    [
      'eval',
      'document.body.dataset.proof',
      '.',
      '--browser',
      'firefox',
      '--context',
      'page',
      '--output',
      'json'
    ],
    {cwd: dir, ms: 30000}
  )

  check(
    'cleanup warning: the new mount still ran',
    frames(mounted.out).at(-1)?.value === 'mounted',
    tail(mounted.out, 600)
  )

  await endsClean(session, dir, 'cleanup warning')
  server.close()
}

/**
 * @param {string} cli
 * @param {string} work
 * @param {string} firefox
 * @param {number} runs
 */
async function handoffCases(cli, work, firefox, runs) {
  const dir = path.join(work, 'handoff')

  writeProject(dir)

  for (let turn = 1; turn <= runs; turn++) {
    const session = start(
      cli,
      ['dev', '.', '--browser', 'firefox', '--gecko-binary', firefox],
      {
        cwd: dir,
        env: {
          EXTENSION_DEBUG: '1',
          EXTENSION_AUTO_EXIT_MS: String(AUTO_EXIT_MS)
        }
      }
    )
    const ready = await waitFor(
      () => session.out.includes(READY_TEXT) || session.code !== undefined,
      120000
    )
    const isReady = Boolean(ready) && session.out.includes(READY_TEXT)

    check(
      `handoff run ${turn}: the session is ready`,
      isReady,
      tail(session.out, 900)
    )

    if (isReady) {
      // The adoption line follows the ready line by a few seconds at most.
      await sleep(5000)

      const rowOf = (/** @type {number | undefined} */ pid) =>
        pid === undefined
          ? undefined
          : processes().find((each) => each.pid === pid)
      let adopted = adoptedPid(session.out)
      let row = rowOf(adopted?.pid)

      // One late read can land on a pid the session has already moved on
      // from, so a miss is read again while the session is still running.
      for (let again = 0; adopted && !row && again < 6; again++) {
        if (session.code !== undefined) break

        await sleep(1000)
        adopted = adoptedPid(session.out)
        row = rowOf(adopted?.pid)
      }

      check(
        `handoff run ${turn}: the adopted process is the main browser`,
        !adopted || (row && !row.command.includes('-contentproc')),
        adopted
          ? `pid ${adopted.pid} (launcher ${adopted.launcher}): ${row?.command.slice(0, 240) ?? `not in the process table, session ${session.code === undefined ? 'running' : `ended with ${session.code}`}\n${tail(session.out, 1500)}`}`
          : 'no handoff, the launcher is the browser'
      )
    }

    await endsClean(session, dir, `handoff run ${turn}`)

    const torn = tornDown(session.out)

    check(
      `handoff run ${turn}: the browser was never torn down or lost`,
      torn.length === 0,
      torn.join(', ')
    )

    check(
      `handoff run ${turn}: ready.json does not end as browser_exited`,
      readReady(dir, 'firefox')?.readyCode !== 'browser_exited',
      JSON.stringify(readReady(dir, 'firefox') ?? {}).slice(0, 400)
    )
  }
}

/** @param {string} text */
function usage(text) {
  console.error(
    `${text}\nUsage: node scripts/host-proof-cases.mjs --set <${SETS.join('|')}> --cli <path to extension.cjs> [--firefox <binary>] [--runs <count>]`
  )

  process.exit(2)
}

async function main() {
  const args = process.argv.slice(2)

  const value = (/** @type {string} */ flag) => {
    const at = args.indexOf(flag)

    return at === -1 ? undefined : args[at + 1]
  }

  const set = value('--set') ?? ''
  const cli = path.resolve(value('--cli') ?? '')
  const firefox = value('--firefox') ?? FIREFOX
  const runs = Number(value('--runs') ?? 10)

  if (!SETS.includes(set)) usage(`Unknown set "${set}".`)
  if (!fs.existsSync(cli)) usage(`No CLI at "${cli}".`)

  if (set !== 'create' && !fs.existsSync(firefox)) {
    usage(`No Firefox at "${firefox}".`)
  }

  // A real path, so a process command line and this script spell it alike.
  const work = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'host-proofs-'))
  )

  console.log(
    `${os.type()} ${os.release()} ${os.arch()}, Node ${process.version}, set ${set}`
  )

  console.log(`work folder ${work}`)

  if (set === 'create') await createCases(cli, work)
  if (set === 'pins') await pinCases(cli, work, firefox)
  if (set === 'cleanup-warning') await cleanupWarningCase(cli, work, firefox)
  if (set === 'handoff') await handoffCases(cli, work, firefox, runs)

  const failed = results.filter((result) => !result.ok)

  console.log(
    `\n${results.length - failed.length} of ${results.length} checks passed`
  )

  for (const result of failed) console.log(`FAILED ${result.name}`)
  process.exit(failed.length ? 1 : 0)
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main()
}
