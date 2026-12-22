import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ownExtensionPageBase, registerActCommands} from '../commands/act'
import {makeProgram, runCli, stubProcessExit} from './command-harness'
import {bridgeStandIn} from './helpers/engine-stand-ins'

const CHROME_ID = 'fddgkoildhakngagamnhmeehkmadmpaj'
const CHROME_DEMO = `chrome-extension://${CHROME_ID}/pages/demo.html`
const FIREFOX_BASE = 'moz-extension://305a8e3f-2f12-4c62-8198-89ee682bd857/'
const FIREFOX_DEMO = `${FIREFOX_BASE}pages/demo.html`

const session = {
  result: {ok: false, error: {}} as unknown,
  readyDocument: {} as Record<string, unknown> | null,
  tabs: [] as Array<Record<string, unknown>>
}

const bridgeCommands: Array<{op?: string}> = []
const cdpCalls: Array<Record<string, unknown>> = []
const rdpCalls: Array<Record<string, unknown>> = []
let cdpOutcome: unknown
let rdpOutcome: unknown
let controllerCloses = 0

const loadBridge = async () =>
  bridgeStandIn({
    readReadyContract: () => session.readyDocument,
    readReadyContractDocument: () => session.readyDocument,
    readControlToken: () => 'tok-1',
    pageOutlineExpression: (options: unknown) =>
      `outlineOf(${JSON.stringify(options)})`,
    BridgeController: class {
      async connect() {}
      async command(command: {op?: string}) {
        bridgeCommands.push(command)

        return command.op === 'tabs.query'
          ? {ok: true, value: session.tabs}
          : session.result
      }
      close() {
        controllerCloses++
      }
    }
  })

// Stand-ins for the two debugger reads of a tab, which need a live browser.
const evaluateChromiumTab = (async (options: Record<string, unknown>) => {
  cdpCalls.push(options)
  expect(controllerCloses, 'the controller closed too early').toBe(0)

  return cdpOutcome
}) as never
const evaluateGeckoTab = (async (options: Record<string, unknown>) => {
  rdpCalls.push(options)

  return rdpOutcome
}) as never

const CHROMIUM_REFUSAL = {
  ok: false,
  error: {
    name: 'InjectionRefused',
    message: `Cannot access contents of url "${CHROME_DEMO}". Extension manifest must request permission to access this host.`,
    engine: 'chromium',
    code: 'injection_refused'
  }
}

const FIREFOX_REFUSAL = {
  ok: false,
  error: {
    name: 'InjectionRefused',
    message: 'Missing host permission for the tab',
    engine: 'firefox',
    code: 'injection_refused'
  }
}

const SNAPSHOT = {
  url: CHROME_DEMO,
  title: 'Probe Demo',
  summary: {htmlLength: 196, scriptCount: 1, styleCount: 0}
}

let logSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  stubProcessExit()
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  bridgeCommands.length = 0
  cdpCalls.length = 0
  rdpCalls.length = 0
  cdpOutcome = {ok: true, value: SNAPSHOT}
  rdpOutcome = {ok: true, value: 'Probe Demo'}
  controllerCloses = 0
  // The command writes its hint onto the frame, so each run gets its own.
  session.result = structuredClone(CHROMIUM_REFUSAL)
  session.readyDocument = {
    controlPort: 9123,
    instanceId: 'inst-1',
    cdpPort: 9222,
    extensionId: CHROME_ID
  }

  session.tabs = [
    {id: 5, url: 'chrome://extensions/', active: false},
    {id: 6, url: CHROME_DEMO, active: true}
  ]
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const run = (argv: string[]) =>
  runCli(
    makeProgram((program) =>
      registerActCommands(program, {
        loadBridge,
        evaluateChromiumTab,
        evaluateGeckoTab
      })
    ),
    argv
  )

const frame = () => JSON.parse(String(logSpy.mock.calls[0][0]))

describe("a tab on the extension's own page, on Chromium", () => {
  it('is inspected over the debugger port when injection is refused', async () => {
    expect(
      await run([
        'inspect',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(0)

    expect(frame().ok).toBe(true)
    expect(frame().value).toEqual(SNAPSHOT)
    expect(bridgeCommands.map((command) => command.op)).toEqual([
      'inspect',
      'tabs.query'
    ])

    expect(cdpCalls).toHaveLength(1)
    expect(cdpCalls[0].cdpPort).toBe(9222)
    expect(cdpCalls[0].url).toBe(CHROME_DEMO)
    expect(String(cdpCalls[0].expression)).toContain('htmlLength')
  })

  it('builds the outline there too, with its cap and its root', async () => {
    expect(
      await run([
        'inspect',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--include',
        'outline',
        '--max-chars',
        '900',
        '--root',
        '@e4',
        '--output',
        'json'
      ])
    ).toBe(0)

    expect(String(cdpCalls[0].expression)).toContain(
      'outlineOf({"maxChars":900,"root":"@e4"})'
    )
  })

  it('answers a stale --root there with the code the bridge gives it', async () => {
    cdpOutcome = {
      ok: true,
      value: {
        url: CHROME_DEMO,
        outlineError:
          'no element holds the reference @e4 in this document. Take the outline again without --root to get current references.'
      }
    }

    const code = await run([
      'inspect',
      '--browser',
      'chrome',
      '--context',
      'page',
      '--include',
      'outline',
      '--root',
      '@e4',
      '--output',
      'json'
    ])
    const answer = frame()

    expect(code).not.toBe(0)
    expect(answer.ok).toBe(false)
    expect(answer.error.code).toBe('E_TARGET_NOT_FOUND')
    expect(answer.error.message).toContain('@e4')
    expect(String(cdpCalls[0].expression)).toContain('out.outlineError')
  })

  it('builds no outline there when none was asked for', async () => {
    await run(['inspect', '--browser', 'chrome', '--context', 'page'])

    expect(String(cdpCalls[0].expression)).not.toContain('outlineOf')
  })

  it('evaluates the expression there, addressed by tab id', async () => {
    cdpOutcome = {ok: true, value: 'Probe Demo'}
    session.tabs = [
      {id: 5, url: 'https://example.com/', active: true},
      {id: 6, url: CHROME_DEMO, active: false}
    ]

    expect(
      await run([
        'eval',
        'document.title',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--tab',
        '6',
        '--output',
        'json'
      ])
    ).toBe(0)

    expect(frame().value).toBe('Probe Demo')
    expect(cdpCalls[0].expression).toBe('document.title')
    expect(cdpCalls[0].url).toBe(CHROME_DEMO)
  })

  it('evaluates there when the build has no scripting permission to inject with', async () => {
    cdpOutcome = {ok: true, value: 'Probe Demo'}
    session.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message:
          'cannot inject into tab 6: this MV3 build\'s manifest has no "scripting" permission, so chrome.scripting is missing',
        engine: 'chromium',
        code: 'scripting_unavailable'
      }
    }

    expect(
      await run([
        'eval',
        'document.title',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--url',
        'demo',
        '--output',
        'json'
      ])
    ).toBe(0)

    expect(frame().ok).toBe(true)
    expect(frame().value).toBe('Probe Demo')
    expect(cdpCalls[0].url).toBe(CHROME_DEMO)
  })

  it('leaves a missing scripting permission on a web page alone', async () => {
    session.result = {
      ok: false,
      error: {
        name: 'Unsupported',
        message: 'cannot inject into tab 5',
        engine: 'chromium',
        code: 'scripting_unavailable'
      }
    }

    session.tabs = [{id: 5, url: 'https://example.com/', active: true}]

    expect(
      await run([
        'eval',
        '1',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(cdpCalls).toHaveLength(0)
    expect(frame().error.hint).toBeUndefined()
  })

  it('reports what the expression threw there as an eval failure', async () => {
    cdpOutcome = {
      ok: false,
      error: {
        name: 'ReferenceError',
        message: 'nope is not defined',
        engine: 'chromium'
      }
    }

    expect(
      await run([
        'eval',
        'nope',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(frame().error.code).toBe('E_EVAL')
    expect(frame().error.message).toBe('nope is not defined')
  })

  it('keeps the refusal and says why when the contract has no debugger port', async () => {
    session.readyDocument = {
      controlPort: 9123,
      instanceId: 'inst-1',
      extensionId: CHROME_ID
    }

    expect(
      await run([
        'inspect',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(cdpCalls).toHaveLength(0)
    expect(frame().error.code).toBe('E_COMMAND_UNSUPPORTED_FOR_TARGET')
    expect(frame().error.message).toContain('must request permission')
    expect(frame().error.hint).toContain('debugger port')
    expect(frame().error.hint).toContain('--context options')
  })

  it('does not read a page of another extension', async () => {
    session.tabs = [
      {
        id: 6,
        url: 'chrome-extension://kgdaecdpfkikjncaalnmmnjjfpofkcbl/pages/welcome.html',
        active: true
      }
    ]

    expect(
      await run([
        'inspect',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(cdpCalls).toHaveLength(0)
    expect(frame().error.hint).toContain('another extension')
  })

  it('names the page context when the content world was asked for', async () => {
    expect(
      await run([
        'inspect',
        '--browser',
        'chrome',
        '--context',
        'content',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(cdpCalls).toHaveLength(0)
    expect(frame().error.hint).toContain('--context page')
  })

  it('leaves a refusal on a web page alone', async () => {
    session.tabs = [{id: 6, url: 'https://example.com/', active: true}]

    expect(
      await run([
        'inspect',
        '--browser',
        'chrome',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(cdpCalls).toHaveLength(0)
    expect(frame().error.hint).toBeUndefined()
  })
})

describe("a tab on the extension's own page, on Firefox", () => {
  beforeEach(() => {
    session.result = structuredClone(FIREFOX_REFUSAL)
    session.readyDocument = {
      controlPort: 9123,
      instanceId: 'inst-1',
      rdpPort: 6000,
      extensionId: 'probe@temporary-addon',
      extensionBaseUrl: FIREFOX_BASE
    }

    session.tabs = [
      {id: 1, url: 'about:blank', active: false},
      {id: 3, url: FIREFOX_DEMO, active: true}
    ]
  })

  it('is evaluated through the tab console actor', async () => {
    expect(
      await run([
        'eval',
        'document.title',
        '--browser',
        'firefox',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(0)

    expect(frame().value).toBe('Probe Demo')
    expect(cdpCalls).toHaveLength(0)
    expect(rdpCalls).toHaveLength(1)
    expect(rdpCalls[0].rdpPort).toBe(6000)
    expect(rdpCalls[0].url).toBe(FIREFOX_DEMO)
    expect(rdpCalls[0].expression).toBe('document.title')
  })

  it('is inspected with the snapshot the bridge would have answered', async () => {
    rdpOutcome = {ok: true, value: {...SNAPSHOT, url: FIREFOX_DEMO}}

    expect(
      await run([
        'inspect',
        '--browser',
        'firefox',
        '--context',
        'page',
        '--include',
        'html,summary',
        '--output',
        'json'
      ])
    ).toBe(0)

    expect(frame().value.url).toBe(FIREFOX_DEMO)
    expect(String(rdpCalls[0].expression)).toContain('outerHTML')
  })

  it('keeps the refusal when the contract carries no base url', async () => {
    delete (session.readyDocument as Record<string, unknown>).extensionBaseUrl

    expect(
      await run([
        'inspect',
        '--browser',
        'firefox',
        '--context',
        'page',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(rdpCalls).toHaveLength(0)
    expect(frame().error.message).toContain('Missing host permission')
    expect(frame().error.hint).toContain('extension address')
  })
})

describe('ownExtensionPageBase', () => {
  it('builds the Chromium base from the id on the contract', () => {
    expect(ownExtensionPageBase({extensionId: CHROME_ID}, 'chrome')).toBe(
      `chrome-extension://${CHROME_ID}/`
    )

    expect(ownExtensionPageBase({extensionId: 'not-an-id'}, 'chrome')).toBe(
      undefined
    )
  })

  it('takes the Firefox base only as the browser stamped it', () => {
    expect(
      ownExtensionPageBase(
        {extensionId: 'probe@temporary-addon', extensionBaseUrl: FIREFOX_BASE},
        'firefox'
      )
    ).toBe(FIREFOX_BASE)

    expect(
      ownExtensionPageBase({extensionId: 'probe@temporary-addon'}, 'firefox')
    ).toBe(undefined)

    expect(ownExtensionPageBase(null, 'firefox')).toBe(undefined)
  })
})
