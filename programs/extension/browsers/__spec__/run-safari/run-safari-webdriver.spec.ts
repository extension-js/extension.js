import {type ChildProcess, spawn} from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import * as messages from '../../browsers-lib/messages'
import {
  closeSafariContainerApps,
  closeSafariWebDriverSessions,
  isAutomationSafariArgs,
  isContainerAppArgs,
  isRegularSafariArgs,
  openAppArgs,
  packageSafariExtension,
  stopWebDriverRequestWatchers
} from '../../run-safari/safari-launch'
import {
  describeSessionTimeout,
  openSafariWebDriverSession,
  WEBDRIVER_NOT_ASKED_YET,
  WEBDRIVER_SESSION_PENDING
} from '../../run-safari/safari-launch/webdriver'
import type {SafariPluginLike} from '../../run-safari/safari-types'
import {
  type FakeSafariTools,
  type FakeSafariToolsOptions,
  fakeSafariTools,
  writeStandInSafariApp
} from '../safari-fake-tools'

const FAKE_SAFARI = `
const fs = require('node:fs')
const at = process.argv.indexOf('--ready')
if (at > 1 && process.argv[at + 1]) {
  fs.writeFileSync(process.argv[at + 1], String(process.pid))
}
setInterval(() => {}, 1000)
`

const STAND_IN = `
const http = require('node:http')
const fs = require('node:fs')
const {spawn} = require('node:child_process')
const args = process.argv.slice(2)
const after = (flag) => args[args.indexOf(flag) + 1]
const port = Number(after('-p'))
const mode = after('--mode')
const log = after('--log')
const sessionId = after('--session-id')
const fakeSafari = after('--fake-safari')
const record = (line) => fs.appendFileSync(log, line + '\\n')
const raiseSafari = () => {
  const child = spawn(process.execPath, [fakeSafari, '--automation'], {
    stdio: 'ignore'
  })
  child.on('spawn', () => record('raised ' + child.pid))
  return child
}
http
  .createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      record(req.method + ' ' + req.url + ' ' + body)
      const send = (status, value) => {
        res.writeHead(status, {'Content-Type': 'application/json'})
        res.end(JSON.stringify({value}))
      }
      if (req.method === 'GET' && req.url === '/status') {
        return send(200, {ready: true, message: ''})
      }
      if (req.method === 'POST' && req.url === '/session') {
        if (mode === 'hang') return
        if (mode === 'hang-raise') {
          raiseSafari()
          return
        }
        if (mode === 'refuse') {
          return send(500, {
            error: 'session not created',
            message: 'Could not create a session: Allow Remote Automation is off'
          })
        }
        const asked = JSON.parse(body).capabilities.alwaysMatch.browserName
        if (mode === 'own-name' && asked !== 'Safari Technology Preview') {
          return send(500, {
            error: 'session not created',
            message:
              'Could not create a session: Browser name does not match (requested: ' +
              asked +
              '; available: Safari Technology Preview)'
          })
        }
        const child = raiseSafari()
        child.on('spawn', () =>
          send(200, {sessionId, capabilities: {browserName: 'Safari'}})
        )
        return
      }
      if (req.method === 'DELETE' && req.url === '/session/' + sessionId) {
        return send(200, null)
      }
      if (req.method === 'POST' && req.url === '/session/' + sessionId + '/url') {
        if (mode === 'refuse-url') {
          return send(500, {error: 'unknown error', message: 'Safari refused the page'})
        }
        return send(200, null)
      }
      send(404, {error: 'unknown command', message: req.url})
    })
  })
  .listen(port, '127.0.0.1', () => record('listening ' + port))
`

function processAlive(pid: number | undefined): boolean {
  if (!pid) return false

  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

function killIfAlive(pid: number | undefined): void {
  if (!pid) return

  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    return
  }
}

async function waitForExit(pid: number | undefined): Promise<boolean> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (!processAlive(pid)) return true

    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  return !processAlive(pid)
}

describe('safari dev session and its safaridriver', () => {
  let root: string
  let distDir: string
  let readyPath: string
  let standIn: string
  let fakeSafari: string
  let driverLog: string
  let sessionId: string
  let containerApp: string
  const siblings: ChildProcess[] = []

  const manifest = {
    name: 'MyExt',
    permissions: ['storage'],
    content_scripts: [{matches: ['<all_urls>'], js: ['content.js']}]
  }

  function readReady() {
    return JSON.parse(fs.readFileSync(readyPath, 'utf8'))
  }

  function standInTools(
    mode: 'ok' | 'refuse' | 'refuse-url' | 'hang' | 'hang-raise' | 'own-name',
    automationMatch?: string
  ) {
    return fakeSafariTools({
      webdriver: {
        command: process.execPath,
        args: [
          standIn,
          '--mode',
          mode,
          '--log',
          driverLog,
          '--session-id',
          sessionId,
          '--fake-safari',
          fakeSafari
        ]
      },
      automationMatch
    })
  }

  async function openSibling(flag: string | null): Promise<number> {
    const ready = path.join(root, `sibling-${siblings.length}.pid`)
    const child = spawn(
      process.execPath,
      [fakeSafari, ...(flag ? [flag] : []), '--ready', ready],
      {stdio: 'ignore'}
    )
    siblings.push(child)

    for (let attempt = 0; attempt < 50 && !fs.existsSync(ready); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    return Number(fs.readFileSync(ready, 'utf8'))
  }

  function raisedPid(): number | undefined {
    const line = fs
      .readFileSync(driverLog, 'utf8')
      .split('\n')
      .find((entry) => entry.startsWith('raised '))

    return line ? Number(line.slice('raised '.length)) : undefined
  }

  // No row here raises a container app after the open call returns, and the
  // five second wait for one is held on a fake clock in the pipeline spec.
  async function runDevPackage(
    tools: FakeSafariTools,
    given: Record<string, unknown> = {announceDevReady: true}
  ) {
    const host = {raiseWaitMs: 0, ...given}

    fs.mkdirSync(distDir, {recursive: true})
    fs.writeFileSync(
      path.join(distDir, 'manifest.json'),
      JSON.stringify(manifest)
    )

    const logs: string[] = []
    const record = (line: unknown) => logs.push(String(line))
    await packageSafariExtension(
      {
        extension: [distDir],
        browser: 'safari',
        tools,
        ...host
      } as SafariPluginLike,
      distDir,
      {info: record, warn: record, error: record, debug: () => {}},
      'full'
    )

    return logs
  }

  function driverRequests() {
    return fs.existsSync(driverLog)
      ? fs
          .readFileSync(driverLog, 'utf8')
          .split('\n')
          .filter(
            (line) =>
              line &&
              !line.startsWith('listening') &&
              !line.startsWith('raised')
          )
          .map((line) => line.split(' ').slice(0, 2).join(' '))
      : []
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-safari-wd-'))
    distDir = path.join(root, 'dist', 'safari')
    readyPath = path.join(root, 'dist', 'extension-js', 'safari', 'ready.json')
    standIn = path.join(root, 'safaridriver-stand-in.cjs')
    fakeSafari = path.join(root, 'Safari-stand-in.cjs')
    driverLog = path.join(root, 'safaridriver.log')
    sessionId = `standin-${crypto.randomBytes(6).toString('hex')}`
    containerApp = `--container-app-${crypto.randomBytes(6).toString('hex')}`
    fs.mkdirSync(path.dirname(readyPath), {recursive: true})
    fs.writeFileSync(standIn, STAND_IN)
    fs.writeFileSync(fakeSafari, FAKE_SAFARI)
    fs.writeFileSync(
      readyPath,
      JSON.stringify({
        status: 'ready',
        browser: 'safari',
        command: 'dev',
        runId: 'run-A'
      })
    )
  })

  afterEach(async () => {
    stopWebDriverRequestWatchers()
    await closeSafariWebDriverSessions()
    await closeSafariContainerApps()
    killIfAlive(fs.existsSync(driverLog) ? raisedPid() : undefined)

    for (const sibling of siblings.splice(0)) sibling.kill('SIGKILL')
    fs.rmSync(root, {recursive: true, force: true})
  })

  it('automation allowed: holds one session and stamps its port and id', async () => {
    const tools = standInTools('ok')
    const logs = await runDevPackage(tools)

    expect(tools.calls.webdriver).toHaveLength(1)
    const port = tools.calls.webdriver[0]
    expect(readReady()).toMatchObject({
      status: 'ready',
      runId: 'run-A',
      browserPid: 4242,
      webdriverPort: port,
      webdriverSessionId: sessionId
    })

    expect('webdriverUnavailableReason' in readReady()).toBe(false)
    expect(driverRequests()).toContain('POST /session')
    expect(driverRequests()).not.toContain(`DELETE /session/${sessionId}`)
    expect(logs).toContain(messages.safariWebDriverSession(port, sessionId))
    expect(logs).toContain(messages.safariRegistered('MyExt'))
    expect(processAlive(tools.webdriverProcesses[0]?.pid)).toBe(true)
  })

  it('records why there is no session at every step before safaridriver answers', async () => {
    const tools = standInTools('refuse')
    const seen: Record<string, unknown> = {}
    const pluginkitList = tools.pluginkitList
    const startWebDriver = tools.startWebDriver

    tools.pluginkitList = async () => {
      seen.atPluginkit = readReady().webdriverUnavailableReason

      return pluginkitList()
    }

    tools.startWebDriver = async (port) => {
      seen.atDriverStart = readReady().webdriverUnavailableReason

      return startWebDriver(port)
    }

    await runDevPackage(tools)

    expect(seen.atPluginkit).toBe(WEBDRIVER_NOT_ASKED_YET)
    expect(seen.atDriverStart).toBe(WEBDRIVER_SESSION_PENDING)
    expect(readReady().webdriverUnavailableReason).toBe(
      'Could not create a session: Allow Remote Automation is off'
    )

    expect('webdriverPort' in readReady()).toBe(false)
  })

  it('stamps no pending reason on a build run, which opens no session', async () => {
    const tools = standInTools('refuse')
    await runDevPackage(tools, {announceDevReady: false})

    expect('webdriverUnavailableReason' in readReady()).toBe(false)
    expect(tools.calls.webdriver).toHaveLength(0)
  })

  const STARTING_URL = 'http://127.0.0.1:8766/call.html'

  it('starting URL: opens it in the automation window and stamps that it did', async () => {
    const tools = standInTools('ok')
    const logs = await runDevPackage(tools, {
      announceDevReady: true,
      startingUrl: STARTING_URL
    })

    const navigation = fs
      .readFileSync(driverLog, 'utf8')
      .split('\n')
      .find((line) => line.startsWith(`POST /session/${sessionId}/url `))
    expect(
      navigation && JSON.parse(navigation.split(' ').slice(2).join(' '))
    ).toEqual({url: STARTING_URL})

    expect(readReady()).toMatchObject({
      startingUrl: STARTING_URL,
      startingUrlOpened: true
    })

    expect('startingUrlUnopenedReason' in readReady()).toBe(false)
    expect(logs).toContain(messages.safariStartingUrlOpened(STARTING_URL))
  })

  it('starting URL: says it was not opened when the run holds no session', async () => {
    const tools = standInTools('refuse')
    const logs = await runDevPackage(tools, {
      announceDevReady: true,
      startingUrl: STARTING_URL
    })

    expect(readReady()).toMatchObject({
      startingUrl: STARTING_URL,
      startingUrlOpened: false
    })

    expect(readReady().startingUrlUnopenedReason).toContain(
      'Allow Remote Automation is off'
    )

    expect(
      logs.some((line) => line.includes(`Did not open the starting URL`))
    ).toBe(true)
  })

  it('starting URL: carries the refusal when Safari will not load the page', async () => {
    const tools = standInTools('refuse-url')
    await runDevPackage(tools, {
      announceDevReady: true,
      startingUrl: STARTING_URL
    })

    expect(readReady()).toMatchObject({
      startingUrlOpened: false,
      startingUrlUnopenedReason: 'Safari refused the page'
    })
  })

  it('starting URL: --no-open opens nothing and stamps nothing', async () => {
    const tools = standInTools('ok')
    await runDevPackage(tools, {
      announceDevReady: true,
      noOpen: true,
      startingUrl: STARTING_URL
    })

    expect(driverRequests()).not.toContain(`POST /session/${sessionId}/url`)
    expect('startingUrl' in readReady()).toBe(false)
  })

  it('stop: deletes the session it opened and ends its safaridriver', async () => {
    const tools = standInTools('ok')
    await runDevPackage(tools)
    const pid = tools.webdriverProcesses[0]?.pid

    await closeSafariWebDriverSessions()

    const requests = driverRequests()
    expect(requests[0]).toBe('GET /status')
    expect(requests.filter((request) => request !== 'GET /status')).toEqual([
      'POST /session',
      `DELETE /session/${sessionId}`
    ])

    expect(await waitForExit(pid)).toBe(true)
  })

  // The quit finds and dates the raised Safari through ps, as its siblings do.
  it.skipIf(process.platform === 'win32')(
    'stop: quits the automation Safari the session raised and spares the rest',
    async () => {
      const openBefore = await openSibling('--automation')
      const userSafari = await openSibling(null)
      const tools = standInTools('ok', fakeSafari)
      await runDevPackage(tools)
      const raised = raisedPid()

      expect(raised).toBeGreaterThan(0)
      expect(processAlive(raised)).toBe(true)

      await closeSafariWebDriverSessions()

      expect(await waitForExit(raised)).toBe(true)
      expect(processAlive(openBefore)).toBe(true)
      expect(processAlive(userSafari)).toBe(true)
    }
  )

  it.skipIf(process.platform === 'win32')(
    'stop: quits the container app this run raised and spares one already open',
    async () => {
      const userApp = await openSibling(containerApp)
      const tools = fakeSafariTools({appMatch: containerApp})
      const raisedOnOpen: number[] = []

      tools.openApp = async () => {
        raisedOnOpen.push(await openSibling(containerApp))

        return {ok: true, code: 0, output: ''}
      }

      await runDevPackage(tools)
      const raised = raisedOnOpen[0]

      expect(raised).toBeGreaterThan(0)
      expect(processAlive(raised)).toBe(true)

      await closeSafariContainerApps()

      expect(await waitForExit(raised)).toBe(true)
      expect(processAlive(userApp)).toBe(true)
    }
  )

  it('build packaging: leaves the container app it opened running', async () => {
    const tools = fakeSafariTools({appMatch: containerApp})
    const raisedOnOpen: number[] = []

    tools.openApp = async () => {
      raisedOnOpen.push(await openSibling(containerApp))

      return {ok: true, code: 0, output: ''}
    }

    await runDevPackage(tools, {})

    await closeSafariContainerApps()

    expect(processAlive(raisedOnOpen[0])).toBe(true)
  })

  it('automation off: stamps the refusal as the reason and carries on', async () => {
    const tools = standInTools('refuse')
    const logs = await runDevPackage(tools)
    const pid = tools.webdriverProcesses[0]?.pid

    const ready = readReady()
    expect(ready.webdriverUnavailableReason).toBe(
      'Could not create a session: Allow Remote Automation is off'
    )

    expect('webdriverPort' in ready).toBe(false)
    expect('webdriverSessionId' in ready).toBe(false)
    expect(ready).toMatchObject({status: 'ready', browserPid: 4242})
    expect(logs).toContain(
      messages.safariWebDriverUnavailable(ready.webdriverUnavailableReason)
    )

    expect(logs).toContain(messages.safariRegistered('MyExt'))
    expect(driverRequests()).not.toContain(`DELETE /session/${sessionId}`)
    expect(await waitForExit(pid)).toBe(true)
  })

  it('opens a new session on request when the first one is gone', async () => {
    const tools = standInTools('ok', fakeSafari)
    await runDevPackage(tools)
    const first = readReady()

    expect(first.webdriverRequestPath).toBe(
      path.join(path.dirname(readyPath), 'webdriver-request.json')
    )

    expect(tools.calls.webdriver).toHaveLength(1)

    fs.writeFileSync(first.webdriverRequestPath, '{}')

    for (let i = 0; i < 60 && tools.calls.webdriver.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    for (
      let i = 0;
      i < 60 && readReady().webdriverPort !== tools.calls.webdriver[1];
      i += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    expect(tools.calls.webdriver).toHaveLength(2)
    expect(readReady().webdriverPort).toBe(tools.calls.webdriver[1])
    expect(readReady().webdriverSessionId).toBe(sessionId)
    expect(fs.existsSync(first.webdriverRequestPath)).toBe(false)
    expect(await waitForExit(tools.webdriverProcesses[0]?.pid)).toBe(true)
  })

  it('a session request held by an alert quotes it and does not ask again', async () => {
    const tools = standInTools('hang', fakeSafari)
    const blocker =
      'Safari shows an alert that waits for an answer ("the address is invalid", buttons OK), and it holds every step behind it: answer it in Safari, then run again'
    const outcome = await openSafariWebDriverSession(tools, {
      createMs: 400,
      readBlocker: async () => blocker
    })

    expect(outcome.reason).toBe(
      `the WebDriver session request failed: safaridriver did not answer the session request within 0.4 s. ${blocker}`
    )
  })

  it('a driver that answers to its own name only is asked again under it', async () => {
    const tools = standInTools('own-name', fakeSafari)
    const outcome = await openSafariWebDriverSession(tools, {createMs: 4000})

    expect(outcome.session?.sessionId).toBe(sessionId)

    const asked = fs
      .readFileSync(driverLog, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('POST /session '))
      .map((line) => JSON.parse(line.slice('POST /session '.length)))
      .map((sent) => sent.capabilities.alwaysMatch.browserName)

    expect(asked).toEqual(['safari', 'Safari Technology Preview'])
    await closeSafariWebDriverSessions()
  })

  it('a named Safari is asked under its own name first', async () => {
    const tools = standInTools('own-name', fakeSafari)
    const outcome = await openSafariWebDriverSession(tools, {
      createMs: 4000,
      browserName: 'Safari Technology Preview'
    })

    expect(outcome.session?.sessionId).toBe(sessionId)
    expect(
      fs
        .readFileSync(driverLog, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('POST /session ')).length
    ).toBe(1)

    await closeSafariWebDriverSessions()
  })

  it('a session request Safari never answers names why and asks once more', async () => {
    const tools = standInTools('hang', fakeSafari)
    const outcome = await openSafariWebDriverSession(tools, {createMs: 400})

    expect(outcome.session).toBeUndefined()
    expect(outcome.reason).toBe(
      'the WebDriver session request failed: safaridriver did not answer the session request within 0.4 s, and Safari never started its automation instance: Safari holds the request behind a window that waits for an answer (Safari Settings, a password prompt or a dialog). Close it in Safari, then run again (asked 2 times, 0.4 s each)'
    )

    expect(tools.calls.webdriver).toHaveLength(2)
    expect(
      driverRequests().filter((line) => line === 'POST /session')
    ).toHaveLength(2)

    for (const driver of tools.webdriverProcesses) {
      expect(await waitForExit(driver.pid)).toBe(true)
    }
  })

  it.skipIf(process.platform === 'win32')(
    'a session request held by another automation Safari is not asked again',
    async () => {
      const competitor = await openSibling('--automation')
      const tools = standInTools('hang', fakeSafari)
      const outcome = await openSafariWebDriverSession(tools, {createMs: 400})

      expect(outcome.reason).toContain(
        `Safari already runs an automation instance from another WebDriver session (pid ${competitor})`
      )

      expect(outcome.reason).not.toContain('asked 2 times')
      expect(tools.calls.webdriver).toHaveLength(1)
      expect(processAlive(competitor)).toBe(true)
    }
  )

  it.skipIf(process.platform === 'win32')(
    'names the automation Safari that started and never opened its window, and quits it',
    async () => {
      const tools = standInTools('hang-raise', fakeSafari)
      const outcome = await openSafariWebDriverSession(tools, {
        createMs: 1500,
        attempts: 1
      })
      const raised = raisedPid()

      expect(raised).toBeGreaterThan(0)
      expect(outcome.reason).toContain(
        `Safari started its automation instance (pid ${raised}) but did not open the automation window`
      )

      expect(await waitForExit(raised)).toBe(true)
    }
  )

  it('pinned Safari: asks its driver first and never opens a second window', async () => {
    const app = writeStandInSafariApp(root)
    const tools = standInTools('ok')
    const logs = await runDevPackage(tools, {
      announceDevReady: true,
      safariBinary: app.appPath
    })

    expect(tools.calls.openSafari).toEqual([])
    expect(tools.calls.resolvePid).toEqual([app.bundleId])
    expect(readReady()).toMatchObject({
      browserPid: 4242,
      binary: app.appPath,
      binaryProvenance: 'pinned',
      webdriverSessionId: sessionId
    })

    expect(logs).toContain(
      messages.safariPinnedApp({
        name: app.name,
        bundleId: app.bundleId,
        driver: app.driver
      })
    )

    expect(logs).not.toContain(messages.safariPidUnresolved('MyExt'))

    const steps = logs.find((line) => line.includes('One-time setup'))
    expect(steps).toContain(`${app.name} ▸ Settings ▸ Extensions`)
    expect(steps).not.toContain('Safari ▸ Settings')
  })

  it('pinned Safari, automation off: opens it the plain way and names its own switch', async () => {
    const app = writeStandInSafariApp(root)
    const tools = standInTools('refuse')
    const logs = await runDevPackage(tools, {
      announceDevReady: true,
      safariBinary: app.appPath
    })
    const steps = tools.events.filter(
      (event) => event === 'webdriver' || event === 'openSafari'
    )

    expect(steps).toEqual(['webdriver', 'openSafari'])
    expect(tools.calls.openSafari).toEqual([app.appPath])
    expect(tools.calls.resolvePid).toEqual([app.bundleId])
    expect(readReady()).toMatchObject({browserPid: 4242})

    const line = messages.safariWebDriverUnavailable(
      'Could not create a session: Allow Remote Automation is off',
      {name: app.name, driver: app.driver, pinned: true}
    )

    expect(logs).toContain(line)
    expect(line).toContain(`"${app.driver}" --enable`)
    expect(line).toContain(`${app.name} ▸ Settings ▸ Developer`)
    expect(await waitForExit(tools.webdriverProcesses[0]?.pid)).toBe(true)
  })

  it('a --safari-binary that names no app: says the system Safari is driven', async () => {
    const binary = path.join(root, 'bin', 'safari')
    const tools = standInTools('ok')
    const logs = await runDevPackage(tools, {
      announceDevReady: true,
      safariBinary: binary
    })
    const steps = tools.events.filter(
      (event) => event === 'webdriver' || event === 'openSafari'
    )

    expect(logs).toContain(messages.safariBinaryUnreadable(binary))
    expect(steps).toEqual(['openSafari', 'webdriver'])
    expect(tools.calls.resolvePid).toEqual(['com.apple.Safari'])
  })

  it('no safaridriver: names the spawn error as the reason and carries on', async () => {
    const tools = fakeSafariTools({
      webdriver: {spawnError: 'Error: spawn safaridriver ENOENT'}
    } satisfies FakeSafariToolsOptions)
    const logs = await runDevPackage(tools)

    expect(readReady().webdriverUnavailableReason).toBe(
      'safaridriver could not start: Error: spawn safaridriver ENOENT'
    )

    expect(tools.calls.openApp).toHaveLength(1)
    expect(logs).toContain(messages.safariRegistered('MyExt'))
  })

  it('build packaging: never starts a driver and stamps nothing about one', async () => {
    const tools = standInTools('ok')
    await runDevPackage(tools, {})

    expect(tools.calls.webdriver).toHaveLength(0)
    const ready = readReady()
    expect('webdriverPort' in ready).toBe(false)
    expect('webdriverUnavailableReason' in ready).toBe(false)
  })
})

describe('openAppArgs', () => {
  it('opens the container app in the background', () => {
    expect(openAppArgs('/tmp/My.app')).toEqual(['-g', '/tmp/My.app'])
  })
})

describe('isContainerAppArgs', () => {
  it('matches only the executable inside that app bundle', () => {
    expect(
      isContainerAppArgs('/tmp/My.app', '/tmp/My.app/Contents/MacOS/My')
    ).toBe(true)

    expect(
      isContainerAppArgs(
        '/tmp/My.app',
        '/Applications/Safari.app/Contents/MacOS/Safari --automation'
      )
    ).toBe(false)

    expect(isContainerAppArgs('/tmp/My.app', '/tmp/My.app.bak/x')).toBe(false)
  })
})

describe('isAutomationSafariArgs', () => {
  it('matches only a Safari executable raised with --automation', () => {
    expect(
      isAutomationSafariArgs(
        '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari -ApplePersistenceIgnoreStateQuietly YES --automation'
      )
    ).toBe(true)

    expect(
      isAutomationSafariArgs(
        '/Applications/Safari.app/Contents/MacOS/Safari -ApplePersistenceIgnoreStateQuietly YES'
      )
    ).toBe(false)

    expect(
      isAutomationSafariArgs('/usr/bin/safaridriver -p 64336 --automation')
    ).toBe(false)

    expect(isAutomationSafariArgs('Safari --automation')).toBe(true)
  })
})

describe('describeSessionTimeout', () => {
  it('names a regular Safari that is open and does not ask again', () => {
    expect(
      describeSessionTimeout({
        waitedMs: 30_000,
        before: [],
        after: [],
        regular: [83502]
      })
    ).toEqual({
      retry: false,
      reason:
        'safaridriver did not answer the session request within 30 s, and Safari never started its automation instance while a regular Safari was open (pid 83502). Safari 27 answers this request within seconds once no other Safari is open: quit Safari, then run again'
    })
  })

  it('tells a regular Safari from the automation one by its arguments', () => {
    const exe = '/Applications/Safari.app/Contents/MacOS/Safari'

    expect(isRegularSafariArgs(exe)).toBe(true)
    expect(isRegularSafariArgs(`${exe} --automation`)).toBe(false)
    expect(
      isRegularSafariArgs(
        '/Applications/Safari.app/Contents/XPCServices/com.apple.Safari.SandboxBroker.xpc/Contents/MacOS/com.apple.Safari.SandboxBroker'
      )
    ).toBe(false)
  })

  it('never blames Remote Automation, which safaridriver refuses at once', () => {
    for (const after of [[], [7]]) {
      const {reason} = describeSessionTimeout({
        waitedMs: 30_000,
        before: [],
        after
      })

      expect(reason).toMatch(
        /^safaridriver did not answer the session request within 30 s/
      )

      expect(reason).not.toMatch(/remote automation/i)
    }
  })
})
