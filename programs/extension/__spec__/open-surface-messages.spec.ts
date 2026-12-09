import fs from 'node:fs'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi
} from 'vitest'
import {WebSocketServer} from 'ws'

// Two refusals that used to send the reader somewhere useless.
//
// `open sidebar` reached the browser and only then learned that Chromium opens
// the side panel on a click alone. The CLI now says so before dialing
// anything. `open popup` and `open action` send the toolbar click itself over
// the debugger. And a 4003 close used to answer "is the session started with
// --allow-control?" to a caller who had passed it, when the code means the
// session itself has control off.
const bridge = {
  ready: {controlPort: 9123, instanceId: 'inst-1'} as unknown,
  document: null as Record<string, unknown> | null,
  connectError: null as Error | null,
  result: {ok: true, value: 'v'} as Record<string, unknown>,
  controllers: [] as Array<{opts: unknown; closed: boolean}>,
  commands: [] as Array<Record<string, unknown>>
}

import {BridgeController} from '../../develop/dev-server/control-bridge/controller-client'
import {registerActCommands} from '../commands/act'
import {makeProgram, runCli, stubProcessExit} from './command-harness'
import {bridgeStandIn} from './helpers/engine-stand-ins'

const click = {
  calls: [] as Array<Record<string, unknown>>,
  outcome: {ok: true, tabUrl: 'https://example.com/'} as
    | {
        ok: true
        tabUrl: string
        page?: {url: string; kind?: 'popup' | 'sidebar'}
        closedSidebarUrl?: string
        closedPopupUrl?: string
        popupAlreadyOpen?: true
      }
    | {ok: false; reason: string; browserTooOld?: boolean}
}

const triggerAction = async (options: Record<string, unknown>) => {
  click.calls.push(options)

  return click.outcome
}

const loadBridge = async () =>
  bridgeStandIn({
    readReadyContract: () => bridge.ready,
    readReadyContractDocument: () => bridge.document,
    readControlToken: () => 'tok-1',
    BridgeController: class {
      opts: unknown
      closed = false
      constructor(opts: unknown) {
        this.opts = opts
        bridge.controllers.push(this)
      }
      async connect() {
        if (bridge.connectError) throw bridge.connectError
      }
      async command(payload: Record<string, unknown>) {
        bridge.commands.push(payload)

        return bridge.result
      }
      close() {
        this.closed = true
      }
    }
  })

let logSpy: MockInstance<typeof console.log>
let errorSpy: MockInstance<typeof console.error>
const stdout: string[] = []

beforeEach(() => {
  stubProcessExit()
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  // fail() writes its json frame straight to fd 1.
  stdout.length = 0
  vi.spyOn(fs, 'writeSync').mockImplementation(((_fd: number, text: string) => {
    stdout.push(String(text))

    return text.length
  }) as never)

  bridge.ready = {controlPort: 9123, instanceId: 'inst-1'}
  bridge.document = null
  bridge.connectError = null
  bridge.result = {ok: true, value: 'v'}
  bridge.controllers = []
  bridge.commands = []
  click.calls = []
  click.outcome = {ok: true, tabUrl: 'https://example.com/'}
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function run(argv: string[]) {
  return runCli(
    makeProgram((program) =>
      registerActCommands(program, {
        loadBridge,
        triggerAction: triggerAction as never
      })
    ),
    argv
  )
}

function stderr(): string {
  return errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
}

function frame(): Record<string, unknown> {
  expect(stdout).toHaveLength(1)

  return JSON.parse(stdout[0])
}

function projectWithManifest(manifest: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-open-'))
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))

  return dir
}

describe('a refusal names the engine once', () => {
  const mentions = (text: string) => text.match(/firefox/gi)?.length ?? 0

  it('open sidebar on Firefox does not repeat an engine the message ends with', async () => {
    bridge.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message: 'sidePanel not available (engine: firefox)',
        engine: 'firefox',
        code: 'api_unavailable'
      }
    }

    expect(await run(['open', 'sidebar', '--browser', 'firefox'])).toBe(1)
    const reason = stderr()
      .split('\n')
      .find((line) => line.includes('REASON'))
    expect(mentions(String(reason))).toBe(1)
  })

  it('open sidebar on Firefox prints the bridge hint under the reason', async () => {
    bridge.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message:
          'the sidebar comes from sidebar_action here and opens only on a user action, so the CLI cannot open it',
        engine: 'firefox',
        code: 'api_unavailable',
        hint: 'Open it from the Firefox sidebar button, or View > Sidebar.'
      }
    }

    expect(await run(['open', 'sidebar', '--browser', 'firefox'])).toBe(1)
    const lines = stderr().split('\n')
    const reason = String(lines.find((line) => line.includes('REASON')))
    expect(reason).toContain('sidebar_action')
    expect(reason).toContain('(engine firefox)')
    expect(mentions(reason)).toBe(1)
    expect(lines[lines.length - 1]).toContain('Firefox sidebar button')
  })

  it('still appends the engine to a reason that never names it', async () => {
    bridge.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message: 'no chrome.commands.onCommand listener registered',
        engine: 'firefox'
      }
    }

    expect(await run(['open', 'command', '--browser', 'firefox'])).toBe(1)
    expect(stderr()).toContain('listener registered (engine firefox)')
  })
})

describe('open names the surface and its state as the browser does', () => {
  const stdoutLines = () =>
    logSpy.mock.calls.map((call) => String(call[0])).join('\n')

  it('a refused sidebar is a sidebar on Firefox and a side panel on Chromium', async () => {
    bridge.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message: 'the sidebar comes from sidebar_action here',
        engine: 'firefox',
        code: 'api_unavailable'
      }
    }

    expect(await run(['open', 'sidebar', '--browser', 'firefox'])).toBe(1)
    expect(stderr()).toContain("Can't open the sidebar.")
    expect(stderr()).not.toContain('side panel')

    errorSpy.mockClear()
    expect(await run(['open', 'sidebar', '--browser', 'chrome'])).toBe(1)
    expect(stderr()).toContain('opens the side panel only')
  })

  it('a popup that was already open is a success that says so', async () => {
    bridge.result = {ok: true, value: {opened: 'popup', alreadyOpen: true}}

    expect(await run(['open', 'popup', '--browser', 'firefox'])).toBe(0)
    expect(stdoutLines()).toContain('The popup is already open.')
    expect(stdoutLines()).not.toContain('Opened')
  })

  it('an action popup that was already open is a success that says so', async () => {
    bridge.result = {
      ok: true,
      value: {triggered: 'popup', manifestKey: 'action', alreadyOpen: true}
    }

    expect(await run(['open', 'action', '--browser', 'firefox'])).toBe(0)
    expect(stdoutLines()).toContain('The action popup is already open.')
  })

  it('another panel in the way is a named refusal, not "not implemented"', async () => {
    bridge.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message:
          'another panel is open in the browser window, and one panel shows at a time (openPopup() cannot be called while another panel is open)',
        engine: 'firefox',
        code: 'panel_already_open',
        hint: 'Close the open panel, then run extension open popup again.'
      }
    }

    expect(
      await run(['open', 'popup', '--browser', 'firefox', '--output', 'json'])
    ).toBe(1)

    const envelope = JSON.parse(String(logSpy.mock.calls[0][0]))
    expect(envelope.error.code).toBe('E_COMMAND_UNSUPPORTED_FOR_TARGET')
    expect(envelope.error.hint).toContain('extension open popup')
  })
})

describe('open refuses gesture-gated surfaces before connecting', () => {
  it('sidebar on Chromium is refused with the rule and the manual step', async () => {
    expect(await run(['open', 'sidebar'])).toBe(1)
    expect(bridge.controllers).toHaveLength(0)
    expect(bridge.commands).toHaveLength(0)
    const text = stderr()
    expect(text).toContain(
      'Chromium opens the side panel only in response to a user gesture'
    )

    expect(text).toContain('toolbar entry')
    expect(text).not.toContain(
      'may only be called in response to a user gesture'
    )
  })

  it('sidebar on Chromium answers a json envelope with the gesture code and a hint', async () => {
    expect(await run(['open', 'sidebar', '--output', 'json'])).toBe(1)
    expect(bridge.controllers).toHaveLength(0)
    const envelope = frame()
    expect(envelope).toMatchObject({
      schema: 1,
      ok: false,
      command: 'open',
      status: 'failed',
      value: null
    })

    const error = envelope.error as Record<string, unknown>
    expect(error.code).toBe('E_USER_GESTURE_REQUIRED')
    expect(error.name).toBe('CliError')
    expect(String(error.message)).toContain('user gesture')
    // The envelope copy carries no terminal glyph or color.
    expect(String(error.message)).not.toContain('⏵')
    expect(String(error.message)).not.toContain('[')
    expect(String(error.hint)).toContain('toolbar entry')
  })

  it('the refusal wins even when no session is up', async () => {
    bridge.ready = null
    expect(await run(['open', 'sidebar'])).toBe(1)
    expect(stderr()).toContain('user gesture')
    expect(stderr()).not.toContain('No active control channel')
  })

  it('edge and chrome are Chromium too', async () => {
    expect(await run(['open', 'sidebar', '--browser', 'edge'])).toBe(1)
    expect(await run(['open', 'sidebar', '--browser', 'chrome'])).toBe(1)
    expect(bridge.controllers).toHaveLength(0)
  })

  it('action with a popup is refused only when the click cannot be sent', async () => {
    const withPopup = projectWithManifest({
      manifest_version: 3,
      action: {default_popup: 'popup.html'}
    })
    const withoutPopup = projectWithManifest({manifest_version: 3, action: {}})
    const prefixed = projectWithManifest({
      manifest_version: 3,
      'chromium:action': {default_popup: 'popup.html'}
    })

    try {
      // The session names no debugger port, so no click can be sent.
      expect(await run(['open', 'action', withPopup])).toBe(1)
      expect(stderr()).toContain('action popup')
      expect(stderr()).toContain('names no browser debugger port')
      expect(bridge.commands).toHaveLength(0)

      expect(await run(['open', 'action', prefixed])).toBe(1)
      expect(bridge.commands).toHaveLength(0)

      // Without a popup the verb replays onClicked, which no gesture guards.
      expect(await run(['open', 'action', withoutPopup])).toBe(0)
      expect(bridge.commands[0]).toMatchObject({
        op: 'open',
        target: {context: 'background'},
        args: {surface: 'action'}
      })
    } finally {
      for (const dir of [withPopup, withoutPopup, prefixed]) {
        fs.rmSync(dir, {recursive: true, force: true})
      }
    }
  })

  it('action on MV2 is refused when browser_action or page_action declares a popup', async () => {
    const browserAction = projectWithManifest({
      manifest_version: 2,
      browser_action: {default_popup: 'popup.html'}
    })
    const pageAction = projectWithManifest({
      manifest_version: 2,
      page_action: {default_popup: 'page.html'}
    })
    const pageActionNoPopup = projectWithManifest({
      manifest_version: 2,
      page_action: {}
    })

    try {
      expect(await run(['open', 'action', browserAction])).toBe(1)
      expect(await run(['open', 'action', pageAction])).toBe(1)
      expect(bridge.commands).toHaveLength(0)

      expect(await run(['open', 'action', pageActionNoPopup])).toBe(0)
      expect(bridge.commands[0]).toMatchObject({args: {surface: 'action'}})
    } finally {
      for (const dir of [browserAction, pageAction, pageActionNoPopup]) {
        fs.rmSync(dir, {recursive: true, force: true})
      }
    }
  })

  it('action reads the emitted manifest the session names first', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-open-dist-'))
    const project = projectWithManifest({manifest_version: 3, action: {}})
    fs.writeFileSync(
      path.join(dist, 'manifest.json'),
      JSON.stringify({manifest_version: 3, action: {default_popup: 'p.html'}})
    )

    bridge.document = {distPath: dist}

    try {
      expect(await run(['open', 'action', project])).toBe(1)
      expect(stderr()).toContain('user gesture')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
      fs.rmSync(project, {recursive: true, force: true})
    }
  })

  it('options and command need no gesture and still connect', async () => {
    expect(await run(['open', 'options'])).toBe(0)
    expect(await run(['open', 'command', '--name', 'toggle'])).toBe(0)
    expect(bridge.controllers).toHaveLength(2)
  })

  it('a gesture refusal from the engine still carries the manual step', async () => {
    bridge.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message: 'sidePanel.open: needs a user gesture',
        code: 'needs_user_gesture',
        engine: 'chromium'
      }
    }

    expect(
      await run(['open', 'sidebar', '--browser', 'firefox', '--output', 'json'])
    ).toBe(1)

    const printed = JSON.parse(String(logSpy.mock.calls[0][0]))
    expect(printed.error.code).toBe('E_USER_GESTURE_REQUIRED')
    expect(printed.error.hint).toContain('toolbar')
  })
})

describe('a 4003 close names the real cause', () => {
  const refusal =
    'control channel refused the controller (code 4003: control channel not available). control is off in the session that answered.'

  it('open against a session with control off says so, without blaming a flag', async () => {
    bridge.connectError = Object.assign(new Error(refusal), {closeCode: 4003})
    expect(await run(['open', 'options'])).toBe(1)
    const text = stderr()
    expect(text).toContain('control is off in that session')
    expect(text).toContain('port 9123')
    expect(text).toContain('extension doctor')
    expect(text).not.toContain('is the session started with')
    expect(text).not.toContain('not started with')
    expect(bridge.controllers[0].closed).toBe(true)
  })

  it('the json envelope carries the denial code and the plain copy', async () => {
    bridge.connectError = Object.assign(new Error(refusal), {closeCode: 4003})
    expect(await run(['open', 'options', '--output', 'json'])).toBe(1)
    const envelope = frame()
    expect(envelope).toMatchObject({
      ok: false,
      command: 'open',
      status: 'denied'
    })

    const error = envelope.error as Record<string, unknown>
    expect(error.code).toBe('E_CONTROL_DENIED')
    expect(String(error.message)).toContain('control is off in that session')
    expect(String(error.message)).toContain('--allow-control')
    expect(String(error.message)).not.toContain('[')
  })

  it('an older client without closeCode is recognised by the code in its message', async () => {
    bridge.connectError = new Error(refusal)
    expect(await run(['storage', 'get'])).toBe(1)
    expect(stderr()).toContain('control is off in that session')
  })

  it('eval names --allow-eval as the flag that turns control on', async () => {
    bridge.connectError = Object.assign(new Error(refusal), {closeCode: 4003})
    expect(await run(['eval', '1+1'])).toBe(1)
    expect(stderr()).toContain('--allow-eval')
    expect(stderr()).not.toContain('--allow-control')
  })

  it('other close codes keep their own cause', async () => {
    bridge.connectError = Object.assign(
      new Error(
        'control channel refused the controller (code 4001: instanceId mismatch). the session that wrote ready.json has been replaced.'
      ),
      {closeCode: 4001}
    )

    expect(await run(['open', 'options', '--output', 'json'])).toBe(1)
    // The frame is the whole answer under json, so the cause lives there.
    expect(stderr()).toBe('')

    const error = frame().error as Record<string, unknown>
    expect(String(error.message)).toContain('has been replaced')
    expect(String(error.message)).not.toContain('control is off')
    expect(error.code).toBe('E_CONTROL_DENIED')
  })
})

describe('the controller client states each close code as a cause', () => {
  async function listen(): Promise<{server: WebSocketServer; port: number}> {
    const server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      path: '/extjs-control'
    })
    await new Promise<void>((resolve) => server.once('listening', resolve))

    return {server, port: (server.address() as {port: number}).port}
  }

  async function refuse(
    code: number,
    reason: string
  ): Promise<Error & {closeCode?: number}> {
    const {server, port} = await listen()
    const hellos: Array<Record<string, unknown>> = []
    server.on('connection', (socket) => {
      socket.once('message', (data) => {
        hellos.push(JSON.parse(String(data)))
        socket.close(code, reason)
      })
    })

    const controller = new BridgeController({
      controlPort: port,
      instanceId: 'inst-1',
      connectTimeoutMs: 2000
    })

    try {
      await controller.connect()

      throw new Error('connect resolved')
    } catch (err) {
      expect(hellos).toMatchObject([
        {type: 'hello', role: 'controller', instanceId: 'inst-1'}
      ])

      return err as Error & {closeCode?: number}
    } finally {
      controller.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }

  it('no second listener can answer on the port the controller dials', async () => {
    const {server, port} = await listen()
    const rival = net.createServer()

    try {
      const outcome = await new Promise<string>((resolve) => {
        rival.once('error', (err: NodeJS.ErrnoException) =>
          resolve(String(err.code))
        )

        rival.listen(port, '127.0.0.1', () => resolve('listening'))
      })

      expect(outcome).toBe('EADDRINUSE')
    } finally {
      rival.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('4003 says control is off in the session, and tags the code', async () => {
    const err = await refuse(4003, 'control channel not available')
    expect(err.closeCode).toBe(4003)
    expect(err.message).toContain('code 4003')
    expect(err.message).toContain('control is off in the session that answered')
    expect(err.message).toContain('extension doctor')
    expect(err.message).not.toContain('is the session started with')
    expect(err.message).not.toContain(';')
  })

  it('4001 says the session was replaced', async () => {
    const err = await refuse(4001, 'instanceId mismatch')
    expect(err.closeCode).toBe(4001)
    expect(err.message).toContain('has been replaced')
    expect(err.message).not.toContain('--allow-control')
  })
})

describe('open popup on Chromium sends a simulated toolbar click', () => {
  const session = (manifest: Record<string, unknown>) => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-open-click-'))
    fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest))
    bridge.document = {
      distPath: dist,
      cdpPort: 9222,
      extensionId: 'cjkdemgecilcgjlalbpknmcgmlocljhg'
    }

    return dist
  }

  const POPUP =
    'chrome-extension://cjkdemgecilcgjlalbpknmcgmlocljhg/action/index.html'
  const activeTab = {
    ok: true,
    value: [{id: 7, windowId: 3, url: 'https://example.com/', active: true}]
  }
  const printed = () =>
    logSpy.mock.calls.map((call) => String(call[0])).join('\n')

  it('opens the popup on the active tab and says activeTab was granted', async () => {
    const dist = session({
      manifest_version: 3,
      permissions: ['activeTab', 'scripting'],
      action: {default_popup: 'popup.html'}
    })
    bridge.result = activeTab
    click.outcome = {
      ok: true,
      tabUrl: 'https://example.com/',
      page: {url: POPUP, kind: 'popup'}
    }

    try {
      expect(await run(['open', 'popup', '--output', 'json'])).toBe(0)
      expect(bridge.commands).toEqual([
        expect.objectContaining({
          op: 'tabs.query',
          args: {active: true, lastFocusedWindow: true}
        })
      ])

      expect(click.calls[0]).toMatchObject({
        cdpPort: 9222,
        extensionId: 'cjkdemgecilcgjlalbpknmcgmlocljhg',
        tabUrl: 'https://example.com/'
      })

      const envelope = JSON.parse(String(logSpy.mock.calls[0][0]))
      expect(envelope).toMatchObject({ok: true, command: 'open'})
      expect(envelope.value).toEqual({
        via: 'trigger_action',
        gesture: true,
        // Two tabs on one URL: the ids say which one took the click.
        tab: {url: 'https://example.com/', id: 7, windowId: 3},
        manifestKey: 'action',
        activeTabGranted: true,
        popupUrl: POPUP,
        opened: 'popup'
      })

      logSpy.mockClear()
      expect(await run(['open', 'popup'])).toBe(0)
      expect(printed()).toContain('simulated toolbar click')
      expect(printed()).toContain('https://example.com/')
      expect(printed()).toContain('granted activeTab on that tab')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('says the click fired action.onClicked when the action has no popup', async () => {
    const dist = session({manifest_version: 3, action: {}})
    bridge.result = activeTab

    try {
      expect(await run(['open', 'popup'])).toBe(0)
      expect(printed()).toContain('fired')
      expect(printed()).toContain('action.onClicked')
      expect(printed()).toContain('no popup opened')
      expect(printed()).not.toContain('Opened')
      // No activeTab in the manifest, so no grant is claimed.
      expect(printed()).not.toContain('activeTab')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  const declaredPopup = {
    manifest_version: 3,
    action: {default_popup: 'popup.html'}
  }

  it('open popup fails when the declared popup never showed, and never says onClicked', async () => {
    const dist = session(declaredPopup)
    bridge.result = activeTab
    click.outcome = {ok: true, tabUrl: 'https://example.com/'}

    try {
      expect(await run(['open', 'popup', '--output', 'json'])).toBe(1)

      const envelope = JSON.parse(String(logSpy.mock.calls[0][0]))
      expect(envelope).toMatchObject({
        ok: false,
        error: {code: 'E_TARGET_NOT_FOUND'}
      })

      expect(envelope.error.message).toContain(
        'the popup the manifest declares did not appear within 4 seconds'
      )

      expect(envelope.error.hint).toContain('a second one would close a popup')
      expect(JSON.stringify(envelope)).not.toContain('onClicked')
      // The declared popup gets the longer wait before it is called unseen.
      expect(click.calls.at(-1)).toMatchObject({popupWaitMs: 4000})
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('open action says the click was sent and the declared popup was not seen', async () => {
    const dist = session(declaredPopup)
    bridge.result = activeTab
    click.outcome = {ok: true, tabUrl: 'https://example.com/'}

    try {
      expect(await run(['open', 'action', '--output', 'json'])).toBe(0)
      expect(JSON.parse(String(logSpy.mock.calls[0][0])).value).toMatchObject({
        via: 'trigger_action',
        triggered: 'click',
        popupObserved: false,
        waitedMs: 4000
      })

      logSpy.mockClear()
      expect(await run(['open', 'action'])).toBe(0)
      expect(printed()).toContain('did not appear within 4 seconds')
      expect(printed()).not.toContain('onClicked')
      expect(printed()).not.toContain('Opened')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('names a popup the click closed, and one it left open', async () => {
    const dist = session(declaredPopup)
    bridge.result = activeTab

    try {
      click.outcome = {
        ok: true,
        tabUrl: 'https://example.com/',
        closedPopupUrl: POPUP
      }

      expect(await run(['open', 'popup', '--output', 'json'])).toBe(0)
      expect(JSON.parse(String(logSpy.mock.calls[0][0])).value).toMatchObject({
        popupUrl: POPUP,
        triggered: 'popup',
        closed: true
      })

      logSpy.mockClear()
      expect(await run(['open', 'popup'])).toBe(0)
      expect(printed()).toContain('closed the popup, which was already open')

      click.outcome = {
        ok: true,
        tabUrl: 'https://example.com/',
        page: {url: POPUP, kind: 'popup'},
        popupAlreadyOpen: true
      }

      logSpy.mockClear()
      expect(await run(['open', 'popup', '--output', 'json'])).toBe(0)
      expect(JSON.parse(String(logSpy.mock.calls[0][0])).value).toMatchObject({
        popupUrl: POPUP,
        opened: 'popup',
        alreadyOpen: true
      })

      logSpy.mockClear()
      expect(await run(['open', 'popup'])).toBe(0)
      expect(printed()).toContain('The popup was already open')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  const PANEL =
    'chrome-extension://cjkdemgecilcgjlalbpknmcgmlocljhg/sidebar/index.html'

  const answer = async (surface: string) => {
    logSpy.mockClear()
    expect(await run(['open', surface, '--output', 'json'])).toBe(0)

    return JSON.parse(String(logSpy.mock.calls[0][0])).value
  }

  it.each([
    'action',
    'popup'
  ])('open %s names the side panel the click opened, and claims no popup', async (surface) => {
    const dist = session({manifest_version: 3, action: {}})
    bridge.result = activeTab
    click.outcome = {
      ok: true,
      tabUrl: 'https://example.com/',
      page: {url: PANEL, kind: 'sidebar'}
    }

    try {
      expect(await answer(surface)).toEqual({
        via: 'trigger_action',
        gesture: true,
        tab: {url: 'https://example.com/', id: 7, windowId: 3},
        manifestKey: 'action',
        sidebarUrl: PANEL,
        triggered: 'sidebar'
      })

      logSpy.mockClear()
      expect(await run(['open', surface])).toBe(0)
      expect(printed()).toContain('opened the side panel')
      expect(printed()).toContain('No popup opened')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('says the click closed a side panel that was open', async () => {
    const dist = session({manifest_version: 3, action: {}})
    bridge.result = activeTab
    click.outcome = {
      ok: true,
      tabUrl: 'https://example.com/',
      closedSidebarUrl: PANEL
    }

    try {
      expect(await answer('action')).toMatchObject({
        triggered: 'sidebar',
        sidebarUrl: PANEL,
        closed: true
      })

      logSpy.mockClear()
      expect(await run(['open', 'action'])).toBe(0)
      expect(printed()).toContain('closed the side panel')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it.each([
    [{side_panel: {default_path: 'p.html'}, action: {}}, 'sidebar'],
    [
      {
        side_panel: {default_path: 'p.html'},
        action: {default_popup: 'popup.html'}
      },
      'popup'
    ],
    [
      {
        side_panel: {default_path: 'sidebar/index.html'},
        action: {default_popup: 'popup.html'}
      },
      'sidebar'
    ],
    [{action: {}}, 'popup']
  ])('reads the manifest %j when the page did not say what it is', async (manifest, triggered) => {
    const dist = session({manifest_version: 3, ...manifest})
    bridge.result = activeTab
    click.outcome = {
      ok: true,
      tabUrl: 'https://example.com/',
      page: {url: PANEL}
    }

    try {
      expect((await answer('action')).triggered).toBe(triggered)
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('points at Chrome when the browser is too old for the click', async () => {
    const dist = session({
      manifest_version: 3,
      action: {default_popup: 'popup.html'}
    })
    bridge.result = activeTab
    click.outcome = {
      ok: false,
      browserTooOld: true,
      reason:
        'the browser refused Extensions.triggerAction (Method not allowed). This session runs Chromium 146.0.7670.0, and the simulated toolbar click needs Chromium 149 or later over the debugging port'
    } as typeof click.outcome

    try {
      expect(await run(['open', 'popup', '--output', 'json'])).toBe(1)
      const envelope = JSON.parse(String(logSpy.mock.calls[0][0]))
      expect(envelope.error.code).toBe('E_USER_GESTURE_REQUIRED')
      expect(envelope.error.message).toContain('Chromium 146.0.7670.0')
      expect(envelope.error.message).toContain('Chromium 149 or later')
      expect(envelope.error.hint).toContain('--browser=chrome')
      expect(envelope.error.hint).toContain('extension install chrome')
      expect(click.calls[0]).toMatchObject({browser: 'chromium'})
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('keeps the gesture refusal and adds the reason when the click fails', async () => {
    const dist = session({
      manifest_version: 3,
      action: {default_popup: 'popup.html'}
    })
    bridge.result = activeTab
    click.outcome = {
      ok: false,
      reason:
        "the browser refused Extensions.triggerAction ('Extensions.triggerAction' wasn't found)"
    }

    try {
      expect(await run(['open', 'popup', '--output', 'json'])).toBe(1)
      const envelope = JSON.parse(String(logSpy.mock.calls[0][0]))
      expect(envelope.error.code).toBe('E_USER_GESTURE_REQUIRED')
      expect(envelope.error.message).toContain('user gesture')
      expect(envelope.error.message).toContain(
        "'Extensions.triggerAction' wasn't found"
      )

      expect(envelope.error.hint).toContain('toolbar entry')
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('an action with no popup replays onClicked when the click fails', async () => {
    const dist = session({manifest_version: 3, action: {}})
    bridge.result = activeTab
    click.outcome = {ok: false, reason: 'no tab'}

    try {
      expect(await run(['open', 'action'])).toBe(0)
      expect(bridge.commands.map((command) => command.op)).toEqual([
        'tabs.query',
        'open'
      ])
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('an action with no popup keeps the refused click when the replay finds no listener', async () => {
    const dist = session({
      manifest_version: 3,
      action: {},
      side_panel: {default_path: 'sidebar.html'}
    })
    bridge.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message:
          'action has no popup and no action.onClicked listener registered'
      }
    }

    click.outcome = {
      ok: false,
      reason:
        'the browser refused Extensions.triggerAction (Method not allowed)'
    }

    try {
      expect(await run(['open', 'action', '--output', 'json'])).toBe(1)
      const envelope = JSON.parse(String(logSpy.mock.calls[0][0]))
      expect(envelope.error.code).toBe('E_USER_GESTURE_REQUIRED')
      expect(envelope.error.message).toContain('Method not allowed')
      expect(envelope.error.message).not.toContain('no popup')
      expect(bridge.commands.map((command) => command.op)).toEqual([
        'tabs.query',
        'open'
      ])
    } finally {
      fs.rmSync(dist, {recursive: true, force: true})
    }
  })

  it('Firefox never sends the click', async () => {
    bridge.document = {cdpPort: 9222, extensionId: 'x'}
    expect(await run(['open', 'popup', '--browser', 'firefox'])).toBe(0)
    expect(click.calls).toHaveLength(0)
    expect(bridge.commands[0]).toMatchObject({op: 'open'})
  })
})
