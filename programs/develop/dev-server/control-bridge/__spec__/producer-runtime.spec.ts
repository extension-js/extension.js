import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {defined} from '../../../__spec__/helpers/defined'
// The producer a dev background runs: this bridge with the reload executor.
import {buildDevProducerSource} from '../../../plugin-reload/reload-lib/producer-reload'
import {buildBridgeRelaySource} from '../producer-runtime'

// A fixed sleep asserts that the state arrived within one budget, which a
// loaded machine misses. Wait for the state instead, with a ceiling well
// above the retry windows under test so a slow run waits rather than fails.
const WAIT_CEILING_MS = 10_000
const WAIT_STEP_MS = 10

async function waitFor(
  predicate: () => boolean,
  label: string,
  ceilingMs = WAIT_CEILING_MS
): Promise<void> {
  if (vi.isFakeTimers()) {
    for (let waited = 0; waited <= ceilingMs; waited += WAIT_STEP_MS) {
      if (predicate()) return

      await vi.advanceTimersByTimeAsync(WAIT_STEP_MS)
    }

    throw new Error(
      `timed out after ${ceilingMs} ms of fake time waiting for ${label}`
    )
  }

  const deadline = Date.now() + ceilingMs

  while (Date.now() < deadline) {
    if (predicate()) return

    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS))
  }

  throw new Error(`timed out after ${ceilingMs} ms waiting for ${label}`)
}

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  url: string
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: {data: string}) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.onclose?.()
  }
  triggerOpen() {
    this.onopen?.()
  }
  triggerMessage(obj: unknown) {
    this.onmessage?.({data: JSON.stringify(obj)})
  }
}

function makeGlobal() {
  const calls: Array<{level: string; args: unknown[]}> = []
  const console: Record<string, (...a: unknown[]) => void> = {}

  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
    console[level] = (...args: unknown[]) => calls.push({level, args})
  }

  return {
    fakeGlobal: {WebSocket: FakeWebSocket, console} as Record<string, unknown>,
    originalCalls: calls
  }
}

type FakeConsole = Record<string, (...args: unknown[]) => void>
type Reply = (response: unknown) => void
type Listener = (...args: unknown[]) => unknown
type RelayListener = (msg: unknown, sender: unknown, respond: Reply) => unknown

interface FakeEvent {
  addListener(fn: Listener): void
}

interface LogEvent {
  messageParts: unknown[]
  [field: string]: unknown
}

interface BridgeLogMessage {
  __extjsBridgeLog: LogEvent
}

interface ParkedFrame {
  type: string
  event: LogEvent
}

interface SurfaceRequest {
  __extjsEvalRequest?: boolean
  target: {context: string}
}

interface Registration {
  id: string
  [field: string]: unknown
}

// The relay answers through the respond callback, and the spec reads the
// fields of whatever reply it kept.
interface RelayReply {
  ok: boolean
  value: {summary: {bodyChildCount: number}}
  error: {name: string; code?: string; message: string}
}

function asReply(reply: unknown) {
  return reply as RelayReply
}

function consoleOf(fakeGlobal: Record<string, unknown>) {
  return fakeGlobal.console as FakeConsole
}

function fakeEvent(): FakeEvent {
  return {addListener() {}}
}

function run(src: string, fakeGlobal: Record<string, unknown>) {
  // The IIFE reads `globalThis` first; pass our fake as that parameter.
  // eslint-disable-next-line no-new-func
  new Function('globalThis', src)(fakeGlobal)
}

// The source a dev background gets for a session that names these values.
function buildBridgeProducerSource(named: {
  controlPort: number | null
  instanceId: string
  host?: string
  context?: string
  sessionFromFile?: boolean
}): string {
  return buildDevProducerSource({
    session: {
      controlPort: named.controlPort,
      instanceId: named.instanceId,
      connectableHost: named.host ?? ''
    },
    context: named.context,
    sessionFromFile: named.sessionFromFile
  })
}

describe('bridge producer runtime', () => {
  it('returns empty source when the control bridge is unavailable', () => {
    expect(
      buildBridgeProducerSource({controlPort: null, instanceId: 'x'})
    ).toBe('')

    expect(buildBridgeProducerSource({controlPort: 0, instanceId: 'x'})).toBe(
      ''
    )
  })

  it('bakes port, instanceId, and context with no placeholders left', () => {
    const src = buildBridgeProducerSource({
      controlPort: 8147,
      instanceId: 'inst-T',
      context: 'background'
    })
    expect(src).toContain('8147')
    expect(src).toContain('inst-T')
    expect(src).not.toContain('__EXTJS_CONTROL_PORT__')
    expect(src).not.toContain('__EXTJS_INSTANCE_ID__')
    expect(src).not.toContain('__EXTJS_CONTEXT__')
  })

  it('bakes a connectable host into the control WS URL (defaults to loopback)', () => {
    const local = buildBridgeProducerSource({
      controlPort: 8147,
      instanceId: 'inst-T'
    })
    expect(local).not.toContain('__EXTJS_CONTROL_HOST__')
    expect(local).toContain('var HOST = "127.0.0.1"')

    const remote = buildBridgeProducerSource({
      controlPort: 8147,
      instanceId: 'inst-T',
      host: 'devbox.local'
    })
    expect(remote).toContain('var HOST = "devbox.local"')
  })

  it('connects to the baked host:port (not hardcoded 127.0.0.1)', () => {
    FakeWebSocket.instances = []
    const {fakeGlobal} = makeGlobal()
    run(
      buildBridgeProducerSource({
        controlPort: 9100,
        instanceId: 'i',
        host: '10.1.2.3'
      }),
      fakeGlobal
    )

    expect(FakeWebSocket.instances[0].url).toBe(
      'ws://10.1.2.3:9100/extjs-control'
    )
  })

  it('keeps the dev server HMR chatter out of the log frames', () => {
    FakeWebSocket.instances = []
    const {fakeGlobal, originalCalls} = makeGlobal()
    run(
      buildBridgeProducerSource({
        controlPort: 9999,
        instanceId: 'inst-H',
        context: 'background'
      }),
      fakeGlobal
    )

    const con = consoleOf(fakeGlobal)
    con.log('[HMR] Waiting for update signal from WDS...')
    con.info('[webpack-dev-server] Hot Module Replacement enabled.')
    con.warn('[HMR] Cannot apply update. Need to do a full reload!')
    con.log('extension says hi')

    const ws = FakeWebSocket.instances[0]
    ws.triggerOpen()
    const logs = ws.sent
      .map((s) => JSON.parse(s))
      .filter((f) => f.type === 'log')
      .map((f) => f.event.messageParts[0])

    expect(logs).toEqual([
      '[HMR] Cannot apply update. Need to do a full reload!',
      'extension says hi'
    ])

    // The browser console still prints the line, only the agent log skips it.
    expect(originalCalls).toContainEqual({
      level: 'log',
      args: ['[HMR] Waiting for update signal from WDS...']
    })
  })

  it('sends a producer hello on open and forwards console as log frames', () => {
    FakeWebSocket.instances = []
    const {fakeGlobal, originalCalls} = makeGlobal()
    const src = buildBridgeProducerSource({
      controlPort: 9999,
      instanceId: 'inst-T',
      context: 'background'
    })
    run(src, fakeGlobal)

    consoleOf(fakeGlobal).error('boom', {a: 1})

    const ws = FakeWebSocket.instances[0]
    expect(ws.url).toBe('ws://127.0.0.1:9999/extjs-control')
    ws.triggerOpen()

    const frames = ws.sent.map((s) => JSON.parse(s))
    expect(frames[0]).toMatchObject({
      type: 'hello',
      v: 1,
      role: 'producer',
      instanceId: 'inst-T',
      acksReloads: true
    })

    const log = frames.find((f) => f.type === 'log')
    expect(log.event).toMatchObject({
      v: 1,
      level: 'error',
      context: 'background',
      runId: 'inst-T'
    })

    expect(log.event.messageParts).toEqual(['boom', '{"a":1}'])
    expect(typeof log.event.id).toBe('string')

    expect(originalCalls).toContainEqual({
      level: 'error',
      args: ['boom', {a: 1}]
    })
  })

  it('installs only once per global', () => {
    FakeWebSocket.instances = []
    const {fakeGlobal} = makeGlobal()
    const src = buildBridgeProducerSource({controlPort: 9999, instanceId: 'i'})
    run(src, fakeGlobal)
    run(src, fakeGlobal)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('does nothing when WebSocket is unavailable', () => {
    FakeWebSocket.instances = []
    const fakeGlobal: Record<string, unknown> = {console: {log() {}}}
    const src = buildBridgeProducerSource({controlPort: 9999, instanceId: 'i'})
    expect(() => run(src, fakeGlobal)).not.toThrow()
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it('reinjects content scripts once on install/reload (zombie-tab healing)', async () => {
    const {fakeGlobal} = makeGlobal()
    let installedListener: (() => void) | undefined
    const fetched: string[] = []

    fakeGlobal.fetch = (url: string) => {
      fetched.push(String(url))

      return Promise.resolve({
        json: () => Promise.resolve({content_scripts: []})
      })
    }

    fakeGlobal.chrome = {
      runtime: {
        id: 'test',
        getURL: (p: string) => `chrome-extension://test/${p}`,
        onInstalled: {
          addListener: (fn: () => void) => {
            installedListener = fn
          }
        },
        onMessage: {addListener: () => {}},
        sendMessage: () => {}
      },
      scripting: {},
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    }

    const src = buildBridgeProducerSource({
      controlPort: 4004,
      instanceId: 'zombie-test'
    })
    run(src, fakeGlobal)

    expect(installedListener).toBeTypeOf('function')
    expect(fetched).toHaveLength(0)

    defined(installedListener, 'the installed listener')()
    await waitFor(
      () => fetched.length > 0,
      'the boot heal to read the manifest'
    )

    expect(fetched).toContain('chrome-extension://test/manifest.json')
  })

  // Firefox injects declared content scripts into open tabs on a reload by
  // itself, so a heal there would run each script twice.
  it('skips the boot reinject on Firefox, which injects open tabs itself', async () => {
    const {fakeGlobal} = makeGlobal()
    let installedListener: (() => void) | undefined
    const fetched: string[] = []
    let pendingRead: ((res: Record<string, unknown>) => void) | undefined

    fakeGlobal.fetch = (url: string) => {
      fetched.push(String(url))

      return Promise.resolve({
        json: () => Promise.resolve({content_scripts: []})
      })
    }

    fakeGlobal.chrome = {
      runtime: {
        id: 'test',
        getURL: (p: string) => `moz-extension://test/${p}`,
        onInstalled: {
          addListener: (fn: () => void) => {
            installedListener = fn
          }
        },
        onMessage: {addListener: () => {}},
        sendMessage: () => {}
      },
      storage: {
        local: {
          get: (_key: string, cb: (res: Record<string, unknown>) => void) => {
            pendingRead = cb
          },
          remove: () => {}
        }
      },
      scripting: {},
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    }

    vi.stubGlobal('location', {protocol: 'moz-extension:'})

    try {
      run(
        buildBridgeProducerSource({
          controlPort: 4004,
          instanceId: 'firefox-heal'
        }),
        fakeGlobal
      )

      defined(installedListener, 'the installed listener')()
      pendingRead?.({__extjsDevPendingReinject: Date.now()})
      await new Promise((resolve) => setTimeout(resolve, 600))

      expect(fetched).not.toContain('moz-extension://test/manifest.json')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('honors exclude_matches on the boot reinject and registers no dynamic copy of a fresh static manifest', async () => {
    const {fakeGlobal} = makeGlobal()
    let installedListener: (() => void) | undefined
    fakeGlobal.fetch = () =>
      Promise.resolve({
        json: () =>
          Promise.resolve({
            content_scripts: [
              {
                matches: ['<all_urls>'],
                exclude_matches: ['*://*/_screenrecording*'],
                js: ['content_scripts/content-0.js']
              }
            ]
          })
      })

    const executed: Array<{target: {tabId: number}}> = []
    const registered: Array<Record<string, unknown>> = []
    fakeGlobal.chrome = {
      runtime: {
        id: 'test',
        getURL: (p: string) => `chrome-extension://test/${p}`,
        onInstalled: {
          addListener: (fn: () => void) => {
            installedListener = fn
          }
        },
        onMessage: {addListener: () => {}},
        sendMessage: () => {}
      },
      scripting: {
        executeScript: (opts: {target: {tabId: number}}, cb?: () => void) => {
          executed.push(opts)
          cb?.()
        },
        insertCSS: (_o: unknown, cb?: () => void) => cb?.(),
        registerContentScripts: (
          scripts: Array<Record<string, unknown>>,
          cb?: () => void
        ) => {
          registered.push(...scripts)
          cb?.()
        },
        getRegisteredContentScripts: (cb: (s: unknown[]) => void) => cb([]),
        updateContentScripts: (_s: unknown, cb?: () => void) => cb?.()
      },
      tabs: {
        query: (
          q: {url?: string[]},
          cb: (t: Array<{id: number; url: string}>) => void
        ) => {
          const urls = Array.isArray(q.url) ? q.url : []

          if (urls.includes('*://*/_screenrecording*')) {
            cb([{id: 7, url: 'http://127.0.0.1:5151/_screenrecording/boot'}])
          } else {
            cb([
              {id: 1, url: 'http://127.0.0.1:5151/probe.html'},
              {id: 7, url: 'http://127.0.0.1:5151/_screenrecording/boot'}
            ])
          }
        }
      }
    }

    const src = buildBridgeProducerSource({
      controlPort: 4004,
      instanceId: 'exclude-test'
    })
    run(src, fakeGlobal)
    expect(installedListener).toBeTypeOf('function')
    defined(installedListener, 'the installed listener')()
    await waitFor(() => executed.length > 0, 'the boot reinject to run')

    expect(executed).toHaveLength(1)
    expect(executed[0].target.tabId).toBe(1)
    expect(registered).toHaveLength(0)
  })

  it('re-reads the shipped port file after repeated connect failures and dials the new port', async () => {
    FakeWebSocket.instances = []
    const {fakeGlobal} = makeGlobal()
    const fetched: string[] = []

    fakeGlobal.fetch = (url: string) => {
      fetched.push(String(url))

      return Promise.resolve({json: () => Promise.resolve({port: 9200})})
    }

    fakeGlobal.chrome = {
      runtime: {getURL: (p: string) => `chrome-extension://abc/${p}`}
    }

    run(
      buildBridgeProducerSource({controlPort: 9100, instanceId: 'i'}),
      fakeGlobal
    )

    expect(FakeWebSocket.instances[0].url).toBe(
      'ws://127.0.0.1:9100/extjs-control'
    )

    // Failure 1: the baked port is retried as-is (no disk read yet).
    FakeWebSocket.instances[0].close()
    await waitFor(
      () => FakeWebSocket.instances.length >= 2,
      'the baked port to be retried'
    )

    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(FakeWebSocket.instances[1].url).toContain(':9100')
    expect(fetched).toHaveLength(0)

    // Failure 2: the port file is re-read and the NEW port dialed.
    FakeWebSocket.instances[1].close()
    await waitFor(
      () =>
        fetched.length > 0 &&
        FakeWebSocket.instances[
          FakeWebSocket.instances.length - 1
        ].url.includes(':9200'),
      'the port file to be re-read and the new port dialed'
    )

    expect(fetched).toContain(
      'chrome-extension://abc/extension-js-control.json'
    )

    const last = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
    expect(last.url).toBe('ws://127.0.0.1:9200/extjs-control')
  })

  it('keeps retrying the baked port when the port file cannot be read', async () => {
    FakeWebSocket.instances = []
    const {fakeGlobal} = makeGlobal()
    fakeGlobal.fetch = () => Promise.reject(new Error('no such file'))
    fakeGlobal.chrome = {
      runtime: {getURL: (p: string) => `chrome-extension://abc/${p}`}
    }

    run(
      buildBridgeProducerSource({controlPort: 9100, instanceId: 'i'}),
      fakeGlobal
    )

    FakeWebSocket.instances[0].close()
    await waitFor(
      () => FakeWebSocket.instances.length >= 2,
      'the baked port to be retried'
    )

    FakeWebSocket.instances[1].close()
    await waitFor(
      () => FakeWebSocket.instances.length >= 3,
      'the retry after the unreadable port file'
    )

    const last = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
    expect(FakeWebSocket.instances.length).toBeGreaterThanOrEqual(3)
    expect(last.url).toBe('ws://127.0.0.1:9100/extjs-control')
  })
})

describe('bridge producer runtime, executor (Slice 2)', () => {
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(
    chromeApi: Record<string, unknown>,
    extraGlobals: Record<string, unknown> = {}
  ) {
    FakeWebSocket.instances = []
    const {fakeGlobal} = makeGlobal()
    fakeGlobal.chrome = chromeApi
    fakeGlobal.navigator = {userAgent: 'Chrome'}
    Object.assign(fakeGlobal, extraGlobals)
    const src = buildBridgeProducerSource({
      controlPort: 9999,
      instanceId: 'inst-E',
      context: 'background'
    })
    run(src, fakeGlobal)
    const ws = FakeWebSocket.instances[0]
    ws.triggerOpen()
    ws.sent = []

    return ws
  }

  const results = (ws: FakeWebSocket) =>
    ws.sent.map((s) => JSON.parse(s)).filter((f) => f.type === 'result')

  it('storage.set then storage.get round-trips via chrome.storage', async () => {
    const store: Record<string, unknown> = {}
    const area = {
      get: (key: string | null) =>
        Promise.resolve(key == null ? {...store} : {[key]: store[key]}),
      set: (items: Record<string, unknown>) => {
        Object.assign(store, items)

        return Promise.resolve()
      }
    }
    const ws = setup({storage: {local: area}})

    ws.triggerMessage({
      type: 'command',
      cmdId: 's1',
      op: 'storage.set',
      target: {context: 'background'},
      args: {area: 'local', items: {hello: 'world'}}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(store.hello).toBe('world')

    ws.triggerMessage({
      type: 'command',
      cmdId: 's2',
      op: 'storage.get',
      target: {context: 'background'},
      args: {area: 'local', key: 'hello'}
    })

    await Promise.resolve()
    await Promise.resolve()
    const r = results(ws).find((f) => f.cmdId === 's2')
    expect(r).toMatchObject({ok: true, value: {hello: 'world'}})
  })

  it('storage.get of a whole area leaves out the dev runtime keys', async () => {
    const store: Record<string, unknown> = {
      __extjsDevStaticBundles: {},
      __extjsPendingErrors: [],
      theme: 'dark'
    }
    const area = {
      get: (key: string | null) =>
        Promise.resolve(key == null ? {...store} : {[key]: store[key]}),
      set: () => Promise.resolve()
    }
    const ws = setup({storage: {local: area}})

    ws.triggerMessage({
      type: 'command',
      cmdId: 'sw',
      op: 'storage.get',
      target: {context: 'background'},
      args: {area: 'local'}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 'sk',
      op: 'storage.get',
      target: {context: 'background'},
      args: {area: 'local', key: '__extjsDevStaticBundles'}
    })

    await Promise.resolve()
    await Promise.resolve()
    const whole = results(ws).find((f) => f.cmdId === 'sw')
    expect(whole).toMatchObject({ok: true})
    expect(whole.value).toEqual({theme: 'dark'})
    // A key asked for by name is still answered as is.
    expect(results(ws).find((f) => f.cmdId === 'sk')).toMatchObject({
      ok: true,
      value: {__extjsDevStaticBundles: {}}
    })
  })

  it('storage.remove deletes the named keys and storage.clear keeps the dev runtime keys', async () => {
    const store: Record<string, unknown> = {
      __extjsPendingErrors: [],
      a: 1,
      b: 2,
      c: 3
    }
    const area = {
      get: (key: string | null) =>
        Promise.resolve(key == null ? {...store} : {[key]: store[key]}),
      set: () => Promise.resolve(),
      remove: (keys: string[]) => {
        for (const key of keys) delete store[key]

        return Promise.resolve()
      },
      clear: () => {
        throw new Error('clear() would wipe the runtime keys')
      }
    }
    const ws = setup({storage: {local: area}})

    const flush = async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve()
    }

    ws.triggerMessage({
      type: 'command',
      cmdId: 'r1',
      op: 'storage.remove',
      target: {context: 'background'},
      args: {area: 'local', keys: ['a', 'b']}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'r1')).toMatchObject({
      ok: true,
      value: {removed: ['a', 'b']}
    })

    expect(Object.keys(store).sort()).toEqual(['__extjsPendingErrors', 'c'])

    ws.triggerMessage({
      type: 'command',
      cmdId: 'c1',
      op: 'storage.clear',
      target: {context: 'background'},
      args: {area: 'local'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'c1')).toMatchObject({
      ok: true,
      value: {removed: ['c']}
    })

    expect(Object.keys(store)).toEqual(['__extjsPendingErrors'])
  })

  it('storage.remove refuses a dev runtime key by name and removes nothing', async () => {
    const store: Record<string, unknown> = {__extjsPendingErrors: [], a: 1}
    let removeCalls = 0
    const area = {
      get: () => Promise.resolve({...store}),
      remove: () => {
        removeCalls++

        return Promise.resolve()
      }
    }
    const ws = setup({storage: {local: area}})

    ws.triggerMessage({
      type: 'command',
      cmdId: 'r2',
      op: 'storage.remove',
      target: {context: 'background'},
      args: {area: 'local', keys: ['a', '__extjsPendingErrors']}
    })

    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 'r2')).toMatchObject({
      ok: false,
      error: {name: 'BadRequest', code: 'internal_storage_key'}
    })

    expect(removeCalls).toBe(0)
  })

  it('eval evaluates an expression in the background context', async () => {
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e1',
      op: 'eval',
      target: {context: 'background'},
      args: {expression: '1 + 2'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 'e1')).toMatchObject({
      ok: true,
      value: 3
    })
  })

  const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  }

  it('eval background names the extension CSP when Gecko blocks the executor', async () => {
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-gecko-csp',
      op: 'eval',
      target: {context: 'background'},
      args: {
        expression:
          '(function () { var e = new Error("call to eval() blocked by CSP"); e.name = "EvalError"; throw e; })()'
      }
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-gecko-csp')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'csp_blocks_eval'}
    })

    expect(r.error.message).toContain('content_security_policy')
  })

  it('eval content resolves --url to the matching tab id (#51)', async () => {
    const executed: Array<{target: {tabId: number}}> = []
    const ws = setup({
      scripting: {
        executeScript: (opts: {
          target: {tabId: number}
          func: (...a: unknown[]) => unknown
          args?: unknown[]
        }) => {
          executed.push(opts)

          // The browser settles the injected function before it answers.
          return Promise.resolve(opts.func(...(opts.args || []))).then(
            (result) => [{result}]
          )
        }
      },
      tabs: {
        query: (
          q: {url?: string; active?: boolean},
          cb: (t: unknown[]) => void
        ) => {
          if (q?.url) cb([{id: 9, url: 'https://example.com/'}])
          else cb([])
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-url',
      op: 'eval',
      target: {context: 'content', url: 'https://example.com/*'},
      args: {expression: '40 + 2'}
    })

    await flush()
    expect(executed).toHaveLength(1)
    expect(executed[0].target.tabId).toBe(9)
    expect(results(ws).find((f) => f.cmdId === 'e-url')).toMatchObject({
      ok: true,
      value: 42
    })
  })

  it('eval content with no --tab/--url defaults to the active tab (#51)', async () => {
    const executed: Array<{target: {tabId: number}}> = []
    const ws = setup({
      scripting: {
        executeScript: (opts: {
          target: {tabId: number}
          func: (...a: unknown[]) => unknown
          args?: unknown[]
        }) => {
          executed.push(opts)

          // The browser settles the injected function before it answers.
          return Promise.resolve(opts.func(...(opts.args || []))).then(
            (result) => [{result}]
          )
        }
      },
      tabs: {
        query: (
          q: {url?: string; active?: boolean},
          cb: (t: unknown[]) => void
        ) => {
          if (q?.active) cb([{id: 5, url: 'https://active.test/'}])
          else cb([])
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-active',
      op: 'eval',
      target: {context: 'content'},
      args: {expression: '1'}
    })

    await flush()
    expect(executed).toHaveLength(1)
    expect(executed[0].target.tabId).toBe(5)
  })

  it('eval content with no matching tab reports TargetNotFound, not a silent hang (#51)', async () => {
    const ws = setup({
      scripting: {executeScript: () => Promise.resolve([{result: 1}])},
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-none',
      op: 'eval',
      target: {context: 'content', url: 'https://nope.test/'},
      args: {expression: '1'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'e-none')).toMatchObject({
      ok: false,
      error: {name: 'TargetNotFound', code: 'tab_not_found'}
    })
  })

  it('eval content: a null injection result is an error, never ok:true null', async () => {
    const ws = setup({
      scripting: {executeScript: () => Promise.resolve([{result: null}])},
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-null',
      op: 'eval',
      target: {context: 'content', tabId: 7},
      args: {expression: '1'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-null')
    expect(r).toMatchObject({ok: false, error: {name: 'TargetNotFound'}})
    expect(r.error.message).toContain('never executed')
  })

  it('eval content: a rejected injection reports TargetNotFound, not a guest throw', async () => {
    const ws = setup({
      scripting: {
        executeScript: () => Promise.reject(new Error('No tab with id: 404.'))
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-gone',
      op: 'eval',
      target: {context: 'content', tabId: 404},
      args: {expression: '1'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-gone')
    expect(r).toMatchObject({ok: false, error: {name: 'TargetNotFound'}})
    expect(r.error.message).toContain('No tab with id: 404')
  })

  // Firefox cannot clone a promise that sits inside the returned object, so
  // the in-tab function has to settle it before it hands the value back.
  it('eval page: the in-tab function awaits a promise the expression returns', async () => {
    let injected: {func: (src: string) => unknown} | undefined
    const ws = setup({
      scripting: {
        executeScript: async (details: {
          func: (src: string) => unknown
          args: string[]
        }) => {
          injected = details

          return [{result: await details.func(details.args[0])}]
        }
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-promise',
      op: 'eval',
      target: {context: 'page', tabId: 7},
      args: {expression: 'Promise.resolve(41 + 1)'}
    })

    await flush()
    await flush()

    expect(injected?.func('Promise.resolve(1)')).toBeInstanceOf(Promise)
    expect(results(ws).find((f) => f.cmdId === 'e-promise')).toMatchObject({
      ok: true,
      value: 42
    })
  })

  // The caller asked by context, so only the answer can say which tab ran it.
  it('eval page: the result names the tab the expression ran in', async () => {
    vi.stubGlobal('location', {href: 'https://example.com/a'})
    const ws = setup({
      scripting: {
        executeScript: async (details: {
          func: (src: string) => unknown
          args: string[]
        }) => [{result: await details.func(details.args[0])}]
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-where',
      op: 'eval',
      target: {context: 'page', tabId: 7},
      args: {expression: '1 + 1'}
    })

    await flush()
    await flush()

    expect(results(ws).find((f) => f.cmdId === 'e-where')).toMatchObject({
      ok: true,
      value: 2,
      document: {kind: 'tab', tabId: 7, url: 'https://example.com/a'}
    })
  })

  it('eval popup: the result carries the document the relay answered from', async () => {
    const ws = setup({
      runtime: {
        sendMessage: (_msg: unknown, cb: Reply) =>
          cb({
            ok: true,
            value: 7,
            document: {kind: 'popup', url: 'moz-extension://x/popup.html'}
          } as never),
        lastError: undefined
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-doc',
      op: 'eval',
      target: {context: 'popup'},
      args: {expression: '3 + 4'}
    })

    await flush()

    expect(results(ws).find((f) => f.cmdId === 'e-doc')).toMatchObject({
      ok: true,
      document: {kind: 'popup', url: 'moz-extension://x/popup.html'}
    })
  })

  // Chrome logs "WebSocket is already in CLOSING or CLOSED state." for such
  // a send and throws nothing, and that line reached the extension's errors.
  it.each([
    2, 3
  ])('sends no result on a socket in readyState %i', async (state) => {
    const ws = setup({})
    const socket = ws as unknown as {readyState?: number}

    socket.readyState = state
    ws.triggerMessage({
      type: 'command',
      cmdId: 'closing',
      op: 'no-such-op',
      target: {context: 'background'},
      args: {}
    })

    await flush()

    expect(ws.sent).toEqual([])

    socket.readyState = 1
    ws.triggerMessage({
      type: 'command',
      cmdId: 'open-again',
      op: 'no-such-op',
      target: {context: 'background'},
      args: {}
    })

    await flush()

    expect(results(ws).map((f) => f.cmdId)).toEqual(['open-again'])
  })

  // The tab was there: the browser refused to hand back what ran in it. The
  // MCP reads this text as E_EVAL_NOT_CLONEABLE, so it stays verbatim.
  it('eval page: a clone failure in a tab that exists is not TargetNotFound', async () => {
    const ws = setup({
      scripting: {
        executeScript: () =>
          Promise.reject(new Error('result is non-structured-clonable data'))
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-clone',
      op: 'eval',
      target: {context: 'page', tabId: 7},
      args: {expression: 'document.body'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-clone')
    expect(r.ok).toBe(false)
    expect(r.error.name).not.toBe('TargetNotFound')
    expect(r.error.message).toBe('result is non-structured-clonable data')
  })

  // Firefox refuses to script another extension's moz-extension:// page, and
  // its own pages without host access, though the tab is right there.
  for (const op of ['inspect', 'eval'] as const) {
    it(`${op} page: a refused injection in a tab that exists gets its own error`, async () => {
      const ws = setup({
        scripting: {
          executeScript: () =>
            Promise.reject(new Error('Missing host permission for the tab'))
        },
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
      })
      ws.triggerMessage({
        type: 'command',
        cmdId: `refused-${op}`,
        op,
        target: {context: 'page', tabId: 8},
        args: op === 'eval' ? {expression: 'document.title'} : {}
      })

      await flush()
      const r = results(ws).find((f) => f.cmdId === `refused-${op}`)
      expect(r.ok).toBe(false)
      expect(r.error).toMatchObject({
        name: 'InjectionRefused',
        code: 'injection_refused',
        message: 'Missing host permission for the tab'
      })
    })
  }

  it('eval content: a CSP-blocked eval inside the tab reports Unsupported with the MAIN-world alternative', async () => {
    const ws = setup({
      scripting: {
        executeScript: () =>
          Promise.resolve([
            {
              result: {
                __extjsEval: 1,
                ok: false,
                name: 'EvalError',
                message:
                  "Refused to evaluate a string of JavaScript because 'unsafe-eval' is not allowed"
              }
            }
          ])
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-csp',
      op: 'eval',
      target: {context: 'content', tabId: 7},
      args: {expression: 'console.log("x")'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-csp')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'csp_blocks_eval'}
    })

    expect(r.error.message).toContain('--context page')
  })

  it('eval content keeps a guest throw off the CSP refusal code', async () => {
    const ws = setup({
      scripting: {
        executeScript: () =>
          Promise.resolve([
            {
              result: {
                __extjsEval: 1,
                ok: false,
                name: 'ReferenceError',
                message: 'x is not defined'
              }
            }
          ])
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-throw',
      op: 'eval',
      target: {context: 'content', tabId: 7},
      args: {expression: 'x'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-throw')
    expect(r.error.code).toBeUndefined()
    expect(r.error.message).toContain('x is not defined')
  })

  it('eval popup forwards the relay CSP refusal code instead of flattening it', async () => {
    const ws = setup({
      runtime: {
        sendMessage: (_msg: unknown, cb: Reply) =>
          cb({
            ok: false,
            error: {
              name: 'Unsupported',
              code: 'csp_blocks_eval',
              message:
                "eval of a string is blocked in the popup page by the extension's content_security_policy"
            }
          }),
        lastError: undefined
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-popup-csp',
      op: 'eval',
      target: {context: 'popup'},
      args: {expression: '1 + 1'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'e-popup-csp')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'csp_blocks_eval'}
    })
  })

  it('eval popup routes through the surface relay, mirroring inspect', async () => {
    const sent: SurfaceRequest[] = []
    const ws = setup({
      runtime: {
        sendMessage: (msg: SurfaceRequest, cb: Reply) => {
          sent.push(msg)
          cb({ok: true, value: 7})
        },
        lastError: undefined
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-popup',
      op: 'eval',
      target: {context: 'popup'},
      args: {expression: '3 + 4'}
    })

    await flush()
    expect(sent).toHaveLength(1)
    expect(sent[0].__extjsEvalRequest).toBe(true)
    expect(sent[0].target.context).toBe('popup')
    expect(results(ws).find((f) => f.cmdId === 'e-popup')).toMatchObject({
      ok: true,
      value: 7
    })
  })

  it('eval popup with the surface closed reports Unsupported, not a tabId demand', async () => {
    const ws = setup({
      runtime: {
        sendMessage: (_msg: unknown, cb: Reply) => cb(undefined),
        lastError: undefined
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-closed',
      op: 'eval',
      target: {context: 'sidebar'},
      args: {expression: '1'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-closed')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_not_open'}
    })

    expect(r.error.message).toContain('not open')
    expect(r.error.message).not.toContain('tabId')
  })

  // Firefox drops a reply it cannot clone and hands the background a
  // lastError, which used to read as "surface is not open" while the page had
  // run the expression to the end. Only a missing receiver means closed.
  // A surface the manifest never declares has no page to open, so "open it
  // first" would send the caller after nothing.
  it('eval and inspect name the manifest key for a surface it never declares', async () => {
    const sent: unknown[] = []
    const ws = setup({
      runtime: {
        sendMessage: (msg: unknown, cb: (r: unknown) => void) => {
          sent.push(msg)
          cb(undefined)
        },
        lastError: undefined,
        getManifest: () => ({
          action: {default_popup: 'action/index.html'},
          chrome_url_overrides: {newtab: 'newtab.html'}
        })
      }
    })
    const keys: Record<string, string> = {
      sidebar: 'side_panel.default_path or sidebar_action.default_panel',
      options: 'options_ui.page or options_page',
      devtools: 'devtools_page',
      history: 'chrome_url_overrides.history',
      bookmarks: 'chrome_url_overrides.bookmarks'
    }

    for (const op of ['eval', 'inspect']) {
      for (const context of Object.keys(keys)) {
        ws.triggerMessage({
          type: 'command',
          cmdId: `${op}-${context}`,
          op,
          target: {context},
          args: {expression: '1'}
        })
      }
    }

    await flush()

    for (const op of ['eval', 'inspect']) {
      for (const [context, key] of Object.entries(keys)) {
        const r = results(ws).find((f) => f.cmdId === `${op}-${context}`)

        expect(r, `${op} ${context}`).toMatchObject({
          ok: false,
          error: {name: 'Unsupported', code: 'surface_not_declared'}
        })

        expect(r.error.message).toBe(
          `the manifest declares no ${context} page: it has no ${key}`
        )
      }
    }

    expect(sent).toHaveLength(0)

    // A declared surface that is closed keeps the open-it-first refusal.
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-declared',
      op: 'eval',
      target: {context: 'newtab'},
      args: {expression: '1'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'e-declared')).toMatchObject({
      ok: false,
      error: {code: 'surface_not_open'}
    })
  })

  // Firefox refuses to clone a cycle out of a tab, which read as a throw.
  // The value takes its JSON form in the tab, a cycle nulled as on Chromium.
  it('eval page answers a circular value with the cycle nulled', async () => {
    const ws = setup({
      scripting: {
        executeScript: (opts: {
          func: (...a: unknown[]) => unknown
          args?: unknown[]
        }) =>
          Promise.resolve(opts.func(...(opts.args || []))).then((result) => {
            // The engine clones the result out of the tab.
            return [{result: structuredClone(result)}]
          })
      }
    })
    const cases: Record<string, [string, unknown]> = {
      cycle: [
        '(() => { const o = {a: 1}; o.self = o; return o })()',
        {a: 1, self: null}
      ],
      deep: [
        '(() => { const o = {list: [{}]}; o.list[0].up = o; o.list.push(o.list); return o })()',
        {list: [{up: null}, null]}
      ],
      shared: [
        '(() => { const s = {x: 1}; return {p: s, q: s} })()',
        {p: {x: 1}, q: {x: 1}}
      ],
      date: ['({d: new Date(0), f() {}})', {d: '1970-01-01T00:00:00.000Z'}]
    }

    for (const [name, [expression]] of Object.entries(cases)) {
      ws.triggerMessage({
        type: 'command',
        cmdId: `p-${name}`,
        op: 'eval',
        target: {context: 'page', tabId: 3},
        args: {expression}
      })
    }

    await flush()

    for (const [name, [, value]] of Object.entries(cases)) {
      const r = results(ws).find((f) => f.cmdId === `p-${name}`)

      expect(r, name).toMatchObject({ok: true})
      expect(r.value, name).toEqual(value)
    }
  })

  // Chromium answered null for a BigInt returned from a tab and Firefox an
  // unserializable placeholder. Both now carry the digits in a tagged object.
  it('eval page answers a BigInt as a tagged object that keeps every digit', async () => {
    const ws = setup({
      scripting: {
        executeScript: (opts: {
          func: (...a: unknown[]) => unknown
          args?: unknown[]
        }) =>
          Promise.resolve(opts.func(...(opts.args || []))).then((result) => {
            return [{result: structuredClone(result)}]
          })
      }
    })
    const big = (digits: string) => ({__type: 'bigint', value: digits})
    const cases: Record<string, [string, unknown]> = {
      bare: ['10n', big('10')],
      keyed: ['({a: 10n})', {a: big('10')}],
      listed: ['[1n]', [big('1')]],
      wide: ['2n ** 70n', big('1180591620717411303424')],
      cycle: [
        '(() => { const o = {a: 1n, list: [2n]}; o.self = o; return o })()',
        {a: big('1'), list: [big('2')], self: null}
      ]
    }

    for (const [name, [expression]] of Object.entries(cases)) {
      ws.triggerMessage({
        type: 'command',
        cmdId: `big-${name}`,
        op: 'eval',
        target: {context: 'page', tabId: 3},
        args: {expression}
      })
    }

    await flush()

    for (const [name, [, value]] of Object.entries(cases)) {
      const r = results(ws).find((f) => f.cmdId === `big-${name}`)

      expect(r, name).toMatchObject({ok: true})
      expect(r.value, name).toEqual(value)
    }
  })

  it('eval background answers a BigInt as the same tagged object', async () => {
    const ws = setup({})
    const cases: Record<string, [string, unknown]> = {
      bare: ['10n', {__type: 'bigint', value: '10'}],
      keyed: ['({a: 10n})', {a: {__type: 'bigint', value: '10'}}],
      listed: ['[1n]', [{__type: 'bigint', value: '1'}]]
    }

    for (const [name, [expression]] of Object.entries(cases)) {
      ws.triggerMessage({
        type: 'command',
        cmdId: `bg-big-${name}`,
        op: 'eval',
        target: {context: 'background'},
        args: {expression}
      })
    }

    await flush()

    for (const [name, [, value]] of Object.entries(cases)) {
      const r = results(ws).find((f) => f.cmdId === `bg-big-${name}`)

      expect(r, name).toMatchObject({ok: true})
      expect(r.value, name).toEqual(value)
    }
  })

  it('eval background answers a circular value with the cycle nulled', async () => {
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'bg-cycle',
      op: 'eval',
      target: {context: 'background'},
      args: {
        expression: '(() => { const o = {a: 1}; o.self = o; return o })()'
      }
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'bg-cycle')

    expect(r).toMatchObject({ok: true})
    expect(r.value).toEqual({a: 1, self: null})
  })

  it('eval popup quotes a delivery failure instead of claiming the surface is closed', async () => {
    const ws = setup({
      runtime: {
        sendMessage: (_msg: unknown, cb: Reply) => cb(undefined),
        lastError: {message: 'Promise rejected while sending the response'}
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-clone',
      op: 'eval',
      target: {context: 'newtab'},
      args: {expression: '1'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-clone')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_reply_failed'}
    })

    expect(r.error.message).toContain('Promise rejected while sending')
    expect(r.error.message).not.toContain('not open')
  })

  // Chrome closes the port with the same sentence when a bystander page (the
  // options page, a new tab override) received the message and passed, so
  // the engine's open-context list decides between "not open" and "lost".
  it('eval popup asks the engine whether the surface is open before blaming a lost reply', async () => {
    const chromeApi = (contexts: unknown[] | null) => ({
      runtime: {
        sendMessage: (_msg: unknown, cb: Reply) => cb(undefined),
        lastError: {
          message: 'The message port closed before a response was received.'
        },
        getManifest: () => ({action: {default_popup: './popup.html'}}),
        getURL: (p: string) => `chrome-extension://abc/${p}`,
        ...(contexts ? {getContexts: () => Promise.resolve(contexts)} : {})
      }
    })
    const send = (ws: FakeWebSocket, cmdId: string) =>
      ws.triggerMessage({
        type: 'command',
        cmdId,
        op: 'eval',
        target: {context: 'popup'},
        args: {expression: '1'}
      })

    // Only the options page is open: the popup is closed.
    const closed = setup(
      chromeApi([{documentUrl: 'chrome-extension://abc/options.html'}])
    )
    send(closed, 'e-bystander')
    await flush()
    expect(
      results(closed).find((f) => f.cmdId === 'e-bystander')
    ).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_not_open'}
    })

    // The popup is open (query string and all) and still lost its reply.
    const open = setup(
      chromeApi([{documentUrl: 'chrome-extension://abc/popup.html?x=1'}])
    )
    send(open, 'e-lost')
    await flush()
    expect(results(open).find((f) => f.cmdId === 'e-lost')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_reply_failed'}
    })

    // No getContexts on this engine: the plain classification stands.
    const older = setup(chromeApi(null))
    send(older, 'e-older')
    await flush()
    expect(results(older).find((f) => f.cmdId === 'e-older')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_reply_failed'}
    })
  })

  it('eval popup still reports not open when the engine says no receiver exists', async () => {
    const ws = setup({
      runtime: {
        sendMessage: (_msg: unknown, cb: Reply) => cb(undefined),
        lastError: {
          message:
            'Could not establish connection. Receiving end does not exist.'
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-gone',
      op: 'eval',
      target: {context: 'popup'},
      args: {expression: '1'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'e-gone')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_not_open'}
    })
  })

  describe('advice a refusal gives is one the engine lets the author follow', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    const closedSurface = async (context: string, op = 'eval') => {
      const ws = setup({
        runtime: {
          sendMessage: (_msg: unknown, cb: Reply) => cb(undefined),
          lastError: {
            message:
              'Could not establish connection. Receiving end does not exist.'
          }
        }
      })
      ws.triggerMessage({
        type: 'command',
        cmdId: `closed-${op}-${context}`,
        op,
        target: {context},
        args: op === 'eval' ? {expression: '1'} : {}
      })

      await flush()
      const frame = results(ws).find(
        (f) => f.cmdId === `closed-${op}-${context}`
      )
      expect(frame).toMatchObject({
        ok: false,
        error: {name: 'Unsupported', code: 'surface_not_open'}
      })

      return String(frame.error.message)
    }

    for (const op of ['eval', 'inspect']) {
      for (const context of ['popup', 'sidebar']) {
        it(`${op} of a closed ${context} on Chromium names the click, not extension open`, async () => {
          const message = await closedSurface(context, op)

          expect(message).toContain(`surface '${context}' is not open`)
          expect(message).toContain("click the extension's toolbar entry")
          expect(message).not.toContain('extension open')
          expect(message).not.toMatch(/chromium|engine/i)
        })
      }
    }

    it('a closed options page on Chromium keeps extension open options', async () => {
      expect(await closedSurface('options')).toContain(
        'open it first: extension open options'
      )
    })

    it('a closed sidebar on Firefox names the sidebar button, not extension open', async () => {
      vi.stubGlobal('location', {protocol: 'moz-extension:'})
      const message = await closedSurface('sidebar')

      expect(message).toContain('View > Sidebar')
      expect(message).not.toContain('extension open')
    })

    it('a closed popup on Firefox keeps extension open popup', async () => {
      vi.stubGlobal('location', {protocol: 'moz-extension:'})

      expect(await closedSurface('popup')).toContain(
        'open it first: extension open popup'
      )
    })

    const mv3CopyWithoutScripting = (tabsGet?: (id: number) => unknown) => ({
      runtime: {
        getManifest: () => ({manifest_version: 3, permissions: ['storage']})
      },
      tabs: {
        query: () => Promise.resolve([]),
        ...(tabsGet ? {get: tabsGet} : {})
      }
    })

    const inject = async (
      chromeApi: Record<string, unknown>,
      op: string,
      tabId: number
    ) => {
      const ws = setup(chromeApi)
      ws.triggerMessage({
        type: 'command',
        cmdId: `inject-${op}`,
        op,
        target: {context: 'page', tabId},
        args: op === 'eval' ? {expression: '1'} : {}
      })

      await flush()

      return results(ws).find((f) => f.cmdId === `inject-${op}`)
    }

    for (const op of ['eval', 'inspect']) {
      it(`${op} with no scripting permission names Firefox only on Firefox`, async () => {
        const onChromium = await inject(
          mv3CopyWithoutScripting(() => Promise.resolve({id: 7})),
          op,
          7
        )
        expect(onChromium.error.code).toBe('scripting_unavailable')
        expect(onChromium.error.message).toContain(
          'has no "scripting" permission, so chrome.scripting is missing. Add'
        )

        expect(onChromium.error.message).not.toMatch(/firefox/i)

        vi.stubGlobal('location', {protocol: 'moz-extension:'})
        const onFirefox = await inject(
          mv3CopyWithoutScripting(() => Promise.resolve({id: 7})),
          op,
          7
        )
        expect(onFirefox.error.code).toBe('scripting_unavailable')
        expect(onFirefox.error.message).toContain(
          '(Firefox exposes it only with that permission)'
        )
      })

      for (const sentence of [
        'No tab with id: 999999.',
        'Invalid tab ID: 999999'
      ]) {
        it(`${op} with no scripting permission answers not found for a tab nobody has (${sentence})`, async () => {
          const frame = await inject(
            mv3CopyWithoutScripting(() => Promise.reject(new Error(sentence))),
            op,
            999999
          )

          expect(frame).toMatchObject({
            ok: false,
            error: {
              name: 'TargetNotFound',
              code: 'tab_not_found',
              message: sentence
            }
          })
        })
      }
    }

    it('inspect of the background speaks of a service worker only on Chromium', async () => {
      const ask = async () => {
        const ws = setup({})
        ws.triggerMessage({
          type: 'command',
          cmdId: 'inspect-bg',
          op: 'inspect',
          target: {context: 'background'},
          args: {}
        })

        await flush()

        return String(
          results(ws).find((f) => f.cmdId === 'inspect-bg').error.message
        )
      }

      expect(await ask()).toContain('the service worker has no DOM')
      vi.stubGlobal('location', {protocol: 'moz-extension:'})
      expect(await ask()).not.toContain('service worker')
    })

    const panelOpen = 'openPopup() cannot be called while another panel is open'
    const firefoxWithPanelOpen = (views: unknown[]) => ({
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb('popup.html'),
        openPopup: () => Promise.reject(new Error(panelOpen)),
        onClicked: {addListener() {}}
      },
      extension: {getViews: () => views}
    })

    const open = async (
      chromeApi: Record<string, unknown>,
      surface: string
    ) => {
      vi.stubGlobal('location', {protocol: 'moz-extension:'})
      const ws = setup(chromeApi)
      ws.triggerMessage({
        type: 'command',
        cmdId: `open-${surface}`,
        op: 'open',
        target: {context: surface === 'popup' ? 'popup' : 'background'},
        args: {surface}
      })

      await flush()

      return results(ws).find((f) => f.cmdId === `open-${surface}`)
    }

    it('open popup on a popup that is already open is an ok answer that says so', async () => {
      expect(await open(firefoxWithPanelOpen([{}]), 'popup')).toMatchObject({
        ok: true,
        value: {opened: 'popup', alreadyOpen: true}
      })
    })

    it('an already open popup is named, with the refusal the browser gave', async () => {
      const view = {location: {href: 'moz-extension://x/popup.html'}}

      expect(await open(firefoxWithPanelOpen([view]), 'popup')).toMatchObject({
        ok: true,
        value: {
          opened: 'popup',
          alreadyOpen: true,
          alreadyOpenView: {
            kind: 'popup',
            views: 1,
            url: 'moz-extension://x/popup.html'
          },
          openPopup: `refused: ${panelOpen}`
        }
      })
    })

    it('open action on a popup that is already open is an ok answer that says so', async () => {
      expect(await open(firefoxWithPanelOpen([{}]), 'action')).toMatchObject({
        ok: true,
        value: {triggered: 'popup', manifestKey: 'action', alreadyOpen: true}
      })
    })

    it('open popup while some other panel is open is a named refusal with a next step', async () => {
      const frame = await open(firefoxWithPanelOpen([]), 'popup')

      expect(frame).toMatchObject({
        ok: false,
        error: {name: 'Unsupported', code: 'panel_already_open'}
      })

      expect(frame.error.message).toContain(panelOpen)
      expect(frame.error.hint).toContain('extension open popup')
    })
  })

  // extension open has no devtools surface, and with DevTools closed a
  // bystander page closes the port the way a lost reply does.
  it('eval devtools names DevTools, not extension open, when its page is closed', async () => {
    const ws = setup({
      runtime: {
        sendMessage: (_msg: unknown, cb: Reply) => cb(undefined),
        lastError: {
          message: 'The message port closed before a response was received.'
        },
        getManifest: () => ({devtools_page: 'devtools/index.html'}),
        getURL: (p: string) => `chrome-extension://abc/${p}`,
        getContexts: () =>
          Promise.resolve([
            {documentUrl: 'chrome-extension://abc/options/index.html'}
          ])
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-devtools',
      op: 'eval',
      target: {context: 'devtools'},
      args: {expression: '1'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'e-devtools')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_not_open'}
    })

    expect(r.error.message).toContain('Open DevTools on a tab first')
    expect(r.error.message).toContain('EXTENSION_BROWSER_FLAGS')
    expect(r.error.message).not.toContain('extension open devtools')
  })

  it('eval in an unknown context is BadRequest, not a tabId demand', async () => {
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-unknown',
      op: 'eval',
      target: {context: 'frob'},
      args: {expression: '1'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'e-unknown')).toMatchObject({
      ok: false,
      error: {name: 'BadRequest'}
    })
  })

  const firefoxCopyWithout = (manifest: Record<string, unknown>) => ({
    runtime: {getManifest: () => manifest},
    tabs: {query: () => Promise.resolve([])}
  })

  for (const op of ['eval', 'inspect'] as const) {
    for (const context of ['content', 'page'] as const) {
      it(`${op} ${context} on an MV3 copy with no scripting permission names the permission, not MV2 or a tabId`, async () => {
        const ws = setup(
          firefoxCopyWithout({
            manifest_version: 3,
            permissions: ['storage', 'tabs']
          }),
          {navigator: {userAgent: 'Mozilla/5.0 Firefox/160.0'}}
        )
        ws.triggerMessage({
          type: 'command',
          cmdId: `no-scripting-${op}-${context}`,
          op,
          target: {context, tabId: 7},
          args: op === 'eval' ? {expression: '1'} : {}
        })

        await flush()
        const frame = results(ws).find(
          (f) => f.cmdId === `no-scripting-${op}-${context}`
        )
        expect(frame).toMatchObject({
          ok: false,
          error: {name: 'Unsupported', code: 'scripting_unavailable'}
        })

        expect(frame.error.message).toContain(
          'this MV3 build\'s manifest has no "scripting" permission'
        )

        expect(frame.error.message).toContain('tab 7')
        expect(frame.error.message).toContain('use a dev session')
        expect(frame.error.message).not.toContain('MV2')
        expect(frame.error.message).not.toContain('requires a tabId')
      })
    }
  }

  it('eval content on an MV2 copy keeps the MV2 reason', async () => {
    const ws = setup(firefoxCopyWithout({manifest_version: 2, permissions: []}))
    ws.triggerMessage({
      type: 'command',
      cmdId: 'mv2-eval',
      op: 'eval',
      target: {context: 'content', tabId: 7},
      args: {expression: '1'}
    })

    await flush()
    const frame = results(ws).find((f) => f.cmdId === 'mv2-eval')
    expect(frame.error.message).toContain('MV2 has no scripting API')
  })

  it('tabs.query works on a callback-only chrome.* (Gecko MV2)', async () => {
    const ws = setup({
      tabs: {
        query: (_q: unknown, cb?: (t: unknown[]) => void) => {
          if (typeof cb !== 'function') return undefined

          cb([
            {
              id: 4,
              url: 'https://a.test/',
              title: 'A',
              active: true,
              windowId: 1
            }
          ])

          return undefined
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 't-cb',
      op: 'tabs.query',
      target: {context: 'background'},
      args: {}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 't-cb')).toMatchObject({
      ok: true,
      value: [{id: 4, url: 'https://a.test/', title: 'A'}]
    })
  })

  it('tabs.query names the url of an own page the browser hides', async () => {
    const ws = setup({
      runtime: {
        getContexts: () =>
          Promise.resolve([
            {tabId: -1, documentUrl: 'chrome-extension://abc/bg.html'},
            {tabId: 7, documentUrl: 'chrome-extension://abc/pages/plain.html'}
          ])
      },
      tabs: {
        query: (_q: unknown, cb?: (t: unknown[]) => void) => {
          cb?.([
            {id: 7, active: true, windowId: 1},
            {id: 8, active: false, windowId: 1}
          ])

          return undefined
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 't-own',
      op: 'tabs.query',
      target: {context: 'background'},
      args: {}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 't-own').value).toEqual([
      {
        id: 7,
        url: 'chrome-extension://abc/pages/plain.html',
        active: true,
        windowId: 1
      },
      {id: 8, active: false, windowId: 1}
    ])
  })

  it('tabs.query prefers the promisified browser.* namespace when present', async () => {
    let browserUsed = false
    const ws = setup(
      {
        tabs: {
          query: () => {
            throw new Error(
              'chrome.* path must not be used when browser.* exists'
            )
          }
        }
      },
      {
        browser: {
          tabs: {
            query: () => {
              browserUsed = true

              return Promise.resolve([
                {
                  id: 9,
                  url: 'https://b.test/',
                  title: 'B',
                  active: false,
                  windowId: 2
                }
              ])
            }
          }
        }
      }
    )
    ws.triggerMessage({
      type: 'command',
      cmdId: 't-browser',
      op: 'tabs.query',
      target: {context: 'background'},
      args: {}
    })

    await flush()
    expect(browserUsed).toBe(true)
    expect(results(ws).find((f) => f.cmdId === 't-browser')).toMatchObject({
      ok: true,
      value: [{id: 9}]
    })
  })

  it('tabs.navigate reuses the active tab through a static tabs.update', async () => {
    const updates: unknown[][] = []
    const ws = setup({
      tabs: {
        query: (_q: unknown, cb?: (t: unknown[]) => void) => {
          cb?.([{id: 7, url: 'https://old.test/', active: true, windowId: 1}])

          return undefined
        },
        update: (id: number, props: unknown, cb?: (t: unknown) => void) => {
          updates.push([id, props])
          cb?.({id, url: (props as {url: string}).url})

          return undefined
        },
        create: () => {
          throw new Error('create must not run when an active tab exists')
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-active',
      op: 'tabs.navigate',
      target: {context: 'background'},
      args: {url: 'https://new.test/page'}
    })

    await flush()
    expect(updates).toEqual([[7, {url: 'https://new.test/page'}]])
    expect(results(ws).find((f) => f.cmdId === 'n-active')).toMatchObject({
      ok: true,
      value: {tabId: 7, url: 'https://new.test/page', created: false}
    })
  })

  it('tabs.navigate opens a tab when none is active, and on newTab', async () => {
    const created: unknown[] = []
    const ws = setup({
      tabs: {
        query: (_q: unknown, cb?: (t: unknown[]) => void) => {
          cb?.([])

          return undefined
        },
        update: () => {
          throw new Error('update must not run without a tab')
        },
        create: (props: unknown, cb?: (t: unknown) => void) => {
          created.push(props)
          cb?.({id: 11, url: (props as {url: string}).url})

          return undefined
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-none',
      op: 'tabs.navigate',
      target: {context: 'background'},
      args: {url: 'https://a.test/'}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-new',
      op: 'tabs.navigate',
      target: {context: 'background'},
      args: {url: 'https://b.test/', newTab: true, active: false}
    })

    await flush()
    expect(created).toEqual([
      {url: 'https://a.test/'},
      {url: 'https://b.test/', active: false}
    ])

    expect(results(ws).find((f) => f.cmdId === 'n-none')).toMatchObject({
      ok: true,
      value: {tabId: 11, created: true}
    })

    expect(results(ws).find((f) => f.cmdId === 'n-new')).toMatchObject({
      ok: true,
      value: {tabId: 11, created: true}
    })
  })

  it('tabs.navigate targets a given tabId and refuses a missing url', async () => {
    const updates: unknown[][] = []
    const ws = setup({
      tabs: {
        query: () => {
          throw new Error('query must not run with a tabId')
        },
        update: (id: number, props: unknown, cb?: (t: unknown) => void) => {
          updates.push([id, props])
          cb?.({id})

          return undefined
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-tab',
      op: 'tabs.navigate',
      target: {context: 'background', tabId: 3},
      args: {url: 'https://c.test/'}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-nourl',
      op: 'tabs.navigate',
      target: {context: 'background'},
      args: {}
    })

    await flush()
    expect(updates).toEqual([[3, {url: 'https://c.test/'}]])
    expect(results(ws).find((f) => f.cmdId === 'n-tab')).toMatchObject({
      ok: true,
      value: {tabId: 3, created: false}
    })

    expect(results(ws).find((f) => f.cmdId === 'n-nourl')).toMatchObject({
      ok: false,
      error: {name: 'BadRequest'}
    })
  })

  it('tabs.navigate names a url the engine refuses as a bad request, not a fault', async () => {
    // Gecko refuses privileged about: urls from tabs.create by design and
    // says "Illegal URL". Any other tabs failure keeps its TabsError name.
    // The engine name reads the page's own scheme off the real `location`
    // global, not the fake one, so it is stubbed for this test alone.
    vi.stubGlobal('location', {protocol: 'moz-extension:'})
    const ws = setup({
      tabs: {
        create: (props: {url: string}) =>
          props.url === 'about:newtab'
            ? Promise.reject(new Error('Illegal URL: about:newtab'))
            : Promise.reject(new Error('Tab is being dragged'))
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-illegal',
      op: 'tabs.navigate',
      target: {context: 'background'},
      args: {url: 'about:newtab', newTab: true}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-other',
      op: 'tabs.navigate',
      target: {context: 'background'},
      args: {url: 'https://d.test/', newTab: true}
    })

    await flush()
    vi.unstubAllGlobals()
    expect(results(ws).find((f) => f.cmdId === 'n-illegal')).toMatchObject({
      ok: false,
      error: {
        name: 'BadRequest',
        code: 'url_refused',
        engine: 'firefox',
        message:
          "firefox refuses to open about:newtab from the extension's tabs API (Illegal URL: about:newtab)"
      }
    })

    expect(results(ws).find((f) => f.cmdId === 'n-other')).toMatchObject({
      ok: false,
      error: {name: 'TabsError', message: 'Tab is being dragged'}
    })

    expect(
      results(ws).find((f) => f.cmdId === 'n-other')?.error
    ).not.toHaveProperty('code')
  })

  it('tabs.navigate and reload name a missing tab TargetNotFound on both engines', async () => {
    // Chrome says "No tab with id", Gecko says "Invalid tab ID". Both are the
    // caller's id, so neither is a TabsError or ReloadError of ours.
    const ws = setup({
      tabs: {
        update: () => Promise.reject(new Error('No tab with id: 999999.')),
        reload: () => Promise.reject(new Error('Invalid tab ID: 999999'))
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-missing',
      op: 'tabs.navigate',
      target: {context: 'background', tabId: 999999},
      args: {url: 'https://e.test/'}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 'r-missing',
      op: 'reload',
      target: {context: 'content', tabId: 999999}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'n-missing')).toMatchObject({
      ok: false,
      error: {
        name: 'TargetNotFound',
        code: 'tab_not_found',
        message: 'No tab with id: 999999.'
      }
    })

    expect(results(ws).find((f) => f.cmdId === 'r-missing')).toMatchObject({
      ok: false,
      error: {
        name: 'TargetNotFound',
        code: 'tab_not_found',
        message: 'Invalid tab ID: 999999'
      }
    })
  })

  it("tabs.navigate names Chromium's javascript: ban url_refused", async () => {
    const ws = setup({
      tabs: {
        query: (_q: unknown, cb?: (t: unknown[]) => void) => {
          cb?.([{id: 7, active: true}])

          return undefined
        },
        update: () =>
          Promise.reject(
            new Error(
              'JavaScript URLs are not allowed in API based extension navigations. Use chrome.scripting.executeScript instead.'
            )
          )
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'n-js',
      op: 'tabs.navigate',
      target: {context: 'background'},
      args: {url: 'javascript:alert(1)'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'n-js')).toMatchObject({
      ok: false,
      error: {
        name: 'BadRequest',
        code: 'url_refused',
        message:
          "chromium refuses to open javascript:alert(1) from the extension's tabs API (JavaScript URLs are not allowed in API based extension navigations. Use chrome.scripting.executeScript instead.)"
      }
    })
  })

  it('eval with a --url filter that matches no tab is TargetNotFound, not Unsupported', async () => {
    const ws = setup({
      tabs: {
        query: (_q: unknown, cb?: (t: unknown[]) => void) => {
          cb?.([])

          return undefined
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-nomatch',
      op: 'eval',
      target: {context: 'content', url: '*nomatch*'},
      args: {expression: '1 + 1'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'e-nomatch')).toMatchObject({
      ok: false,
      error: {
        name: 'TargetNotFound',
        code: 'tab_not_found',
        message: 'no open tab matches url: *nomatch*'
      }
    })
  })

  it('finds the extension own page by its context when tab urls are hidden', async () => {
    const injected: number[] = []
    const ws = setup({
      runtime: {
        getManifest: () => ({manifest_version: 3, permissions: ['scripting']}),
        getContexts: (filter: {contextTypes: string[]}) =>
          Promise.resolve(
            filter.contextTypes[0] === 'TAB'
              ? [
                  {tabId: -1, documentUrl: 'chrome-extension://abc/bg.html'},
                  {
                    tabId: 77,
                    documentUrl: 'chrome-extension://abc/pages/plain.html'
                  }
                ]
              : []
          )
      },
      tabs: {
        // The shape Chromium answers with when the tabs permission is absent.
        query: (q: {url?: string}, cb?: (t: unknown[]) => void) => {
          cb?.(q.url ? [] : [{id: 77}, {id: 78}])

          return undefined
        }
      },
      scripting: {
        executeScript: (details: {target: {tabId: number}}) => {
          injected.push(details.target.tabId)

          return Promise.resolve([
            {result: {__extjsEval: 1, ok: true, value: 'PLAIN PAGE'}}
          ])
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'e-own',
      op: 'eval',
      target: {context: 'page', url: 'pages/plain.html'},
      args: {expression: 'document.title'}
    })

    await flush()
    expect(injected).toEqual([77])
    expect(results(ws).find((f) => f.cmdId === 'e-own')).toMatchObject({
      ok: true,
      value: 'PLAIN PAGE'
    })
  })

  it('says tab urls are hidden when no tab matches and tabs is not granted', async () => {
    const tabs = {
      query: (q: {url?: string}, cb?: (t: unknown[]) => void) => {
        cb?.(q.url ? [] : [{id: 5}])

        return undefined
      }
    }

    const ask = (permissions: string[]) => {
      const ws = setup({
        runtime: {
          getManifest: () => ({manifest_version: 3, permissions}),
          getContexts: () => Promise.resolve([])
        },
        tabs
      })
      ws.triggerMessage({
        type: 'command',
        cmdId: 'e-hidden',
        op: 'eval',
        target: {context: 'page', url: 'example.com'},
        args: {expression: '1'}
      })

      return ws
    }

    const without = ask(['storage'])

    await flush()

    const withTabs = ask(['tabs'])

    await flush()

    expect(
      results(without).find((f) => f.cmdId === 'e-hidden').error
    ).toMatchObject({
      name: 'TargetNotFound',
      code: 'tab_not_found',
      message:
        'no open tab matches url: example.com. This build\'s manifest has no "tabs" permission, so the browser hides the url of a tab the extension has no host access to; pass --tab <id>, or use a dev session (extension dev), which adds the permission'
    })

    expect(
      results(withTabs).find((f) => f.cmdId === 'e-hidden').error.message
    ).toBe('no open tab matches url: example.com')
  })

  it('reload content resolves --url and the active tab the way eval does', async () => {
    const reloaded: number[] = []
    const ws = setup({
      tabs: {
        query: (
          q: {url?: string; active?: boolean},
          cb?: (t: unknown[]) => void
        ) => {
          cb?.(
            q.url === '*shop*'
              ? [{id: 21, url: 'https://shop.test/'}]
              : q.active
                ? [{id: 5, url: 'https://active.test/'}]
                : []
          )

          return undefined
        },
        reload: (id: number) => {
          reloaded.push(id)

          return Promise.resolve()
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'r-url',
      op: 'reload',
      target: {context: 'content', url: '*shop*'}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 'r-active',
      op: 'reload',
      target: {context: 'content'}
    })

    await flush()
    expect(reloaded).toEqual([21, 5])
    expect(results(ws).find((f) => f.cmdId === 'r-url')).toMatchObject({
      ok: true,
      value: {reloaded: 21}
    })

    expect(results(ws).find((f) => f.cmdId === 'r-active')).toMatchObject({
      ok: true,
      value: {reloaded: 5}
    })
  })

  it('tab reload works on a callback-only chrome.* (Gecko MV2)', async () => {
    const reloaded: number[] = []
    const ws = setup({
      tabs: {
        reload: (id: number, cb?: () => void) => {
          reloaded.push(id)
          if (typeof cb === 'function') cb()

          return undefined
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'r-cb',
      op: 'reload',
      target: {context: 'content', tabId: 12}
    })

    await flush()
    expect(reloaded).toEqual([12])
    expect(results(ws).find((f) => f.cmdId === 'r-cb')).toMatchObject({
      ok: true,
      value: {reloaded: 12}
    })
  })

  it('inspect content resolves --url to a tab and snapshots it (#51)', async () => {
    const executed: Array<{target: {tabId: number}}> = []
    const ws = setup({
      scripting: {
        executeScript: (opts: {target: {tabId: number}}) => {
          executed.push(opts)

          return Promise.resolve([{result: {url: 'https://example.com/'}}])
        }
      },
      tabs: {
        query: (q: {url?: string}, cb: (t: unknown[]) => void) => {
          if (q?.url) cb([{id: 3, url: 'https://example.com/'}])
          else cb([])
        }
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'i-url',
      op: 'inspect',
      target: {context: 'content', url: 'https://example.com/*'},
      args: {include: ['summary']}
    })

    await flush()
    expect(executed).toHaveLength(1)
    expect(executed[0].target.tabId).toBe(3)
    expect(results(ws).find((f) => f.cmdId === 'i-url')).toMatchObject({
      ok: true,
      document: {kind: 'tab', tabId: 3, url: 'https://example.com/'}
    })
  })

  it('reload acks immediately then calls chrome.runtime.reload', async () => {
    let reloaded = false
    const ws = setup({runtime: {reload: () => (reloaded = true)}})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'r1',
      op: 'reload',
      target: {context: 'background'}
    })

    expect(results(ws).find((f) => f.cmdId === 'r1')).toMatchObject({
      ok: true,
      value: {reloading: true}
    })

    expect(reloaded).toBe(false)
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(49)
    expect(reloaded).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    expect(reloaded).toBe(true)
  })

  // A newtab override extension with two stock-url override tabs, a web tab
  // and a Gecko-style about: tab that must never be recorded.
  function overrideChrome(stored: Record<string, unknown>, reloads: number[]) {
    return {
      runtime: {
        getManifest: () => ({
          chrome_url_overrides: {newtab: 'newtab/index.html'}
        }),
        reload: () => reloads.push(Date.now())
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([
            {id: 1, url: 'chrome://newtab/'},
            {id: 2, url: 'https://example.com/'},
            {id: 3, url: 'edge://newtab'},
            {id: 4, url: 'about:newtab'},
            {id: 5, url: 'chrome://history/'}
          ])
      },
      storage: {
        local: {
          set: (items: Record<string, unknown>, cb?: () => void) => {
            Object.assign(stored, items)
            cb?.()
          }
        }
      }
    }
  }

  it('reload background records the override tabs, names them in the answer, then restarts', async () => {
    const stored: Record<string, unknown> = {}
    const reloads: number[] = []
    const ws = setup(overrideChrome(stored, reloads))
    ws.triggerMessage({
      type: 'command',
      cmdId: 'r-ov',
      op: 'reload',
      target: {context: 'background'}
    })

    expect(results(ws).find((f) => f.cmdId === 'r-ov')).toMatchObject({
      ok: true,
      value: {
        reloading: true,
        reloaded: ['background'],
        restoring: [
          {tabId: 1, surface: 'newtab'},
          {tabId: 3, surface: 'newtab'}
        ]
      }
    })

    expect(stored.__extjsDevOverrideTabs).toMatchObject({
      tabs: [
        {tabId: 1, surface: 'newtab', url: 'chrome://newtab/'},
        {tabId: 3, surface: 'newtab', url: 'edge://newtab'}
      ]
    })

    // The control reload flags the next generation's tab heal too.
    expect(typeof stored.__extjsDevPendingReinject).toBe('number')

    expect(reloads).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(50)
    expect(reloads).toHaveLength(1)
    // The no-answer guard is cleared once the tabs were recorded.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a service-worker reload broadcast records the override tabs before restarting', async () => {
    const stored: Record<string, unknown> = {}
    const reloads: number[] = []
    const ws = setup(overrideChrome(stored, reloads))
    ws.triggerMessage({type: 'reload', reloadType: 'service-worker'})

    expect(typeof stored.__extjsDevPendingReinject).toBe('number')
    expect(stored.__extjsDevOverrideTabs).toMatchObject({
      tabs: [{tabId: 1}, {tabId: 3}]
    })

    expect(reloads).toHaveLength(0)
    await waitFor(() => reloads.length === 1, 'the extension restart')
  })

  it('a silent tabs.query never blocks the background reload', async () => {
    const reloads: number[] = []
    const chromeApi = overrideChrome({}, reloads)

    chromeApi.tabs.query = () => {}

    const ws = setup(chromeApi)
    ws.triggerMessage({
      type: 'command',
      cmdId: 'r-silent',
      op: 'reload',
      target: {context: 'background'}
    })

    await waitFor(() => reloads.length === 1, 'the guarded restart')
    const answer = results(ws).find((f) => f.cmdId === 'r-silent')
    expect(answer).toMatchObject({ok: true, value: {reloading: true}})
    expect(answer.value.restoring).toBeUndefined()
  })

  it('the next generation sends recorded override tabs back to their browser url, once', async () => {
    const updated: Array<[number, unknown]> = []
    const removed: string[] = []
    const now = Date.now()
    const tabUrls: Record<number, string> = {
      1: 'chrome://newtab/',
      3: 'https://example.com/'
    }
    setup({
      runtime: {
        getManifest: () => ({
          chrome_url_overrides: {newtab: 'newtab/index.html'}
        })
      },
      tabs: {
        get: (id: number, cb: (t: unknown) => void) =>
          cb(tabUrls[id] ? {id, url: tabUrls[id]} : undefined),
        update: (id: number, props: unknown) => updated.push([id, props])
      },
      storage: {
        local: {
          get: (key: string, cb: (res: Record<string, unknown>) => void) =>
            cb(
              key === '__extjsDevOverrideTabs'
                ? {
                    [key]: {
                      at: now,
                      tabs: [
                        {tabId: 1, surface: 'newtab', url: 'chrome://newtab/'},
                        {tabId: 3, surface: 'newtab', url: 'chrome://newtab/'},
                        {tabId: 9, surface: 'newtab', url: 'chrome://newtab/'}
                      ]
                    }
                  }
                : {}
            ),
          remove: (key: string, cb?: () => void) => {
            removed.push(key)
            cb?.()
          }
        }
      }
    })

    expect(removed).toEqual(['__extjsDevOverrideTabs'])
    await vi.advanceTimersByTimeAsync(250)
    // Tab 3 navigated away and tab 9 is gone: only tab 1 is restored.
    expect(updated).toEqual([[1, {url: 'chrome://newtab/'}]])
  })

  it('a stale override record is dropped without touching any tab', async () => {
    const updated: number[] = []
    const removed: string[] = []
    setup({
      runtime: {
        getManifest: () => ({
          chrome_url_overrides: {newtab: 'newtab/index.html'}
        })
      },
      tabs: {update: (id: number) => updated.push(id)},
      storage: {
        local: {
          get: (key: string, cb: (res: Record<string, unknown>) => void) =>
            cb({
              [key]: {
                at: Date.now() - 60_000,
                tabs: [{tabId: 1, surface: 'newtab', url: 'chrome://newtab/'}]
              }
            }),
          remove: (key: string) => removed.push(key)
        }
      }
    })

    await vi.advanceTimersByTimeAsync(1000)
    expect(removed).toContain('__extjsDevOverrideTabs')
    expect(updated).toEqual([])
  })

  it('a reload frame with changedScriptFiles hands them to the scripts-replay shim once', async () => {
    const replayed: string[][] = []
    const ws = setup(
      {runtime: {reload: () => {}}},
      {
        __extjsScriptsReplay: (files: string[]) => {
          replayed.push(files)

          return Promise.resolve([])
        }
      }
    )

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'page',
      label: 'page (scripts/widget.ts)',
      changedFiles: ['scripts/widget.ts'],
      changedScriptFiles: ['scripts/widget.js']
    })

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'page',
      label: 'popup page (popup/popup.js)',
      changedFiles: ['popup/popup.js']
    })

    await vi.advanceTimersByTimeAsync(0)

    expect(replayed).toEqual([['scripts/widget.js']])
  })

  it('a reload frame with changedScriptFiles stays harmless without the shim installed', async () => {
    let reloaded = false
    const ws = setup({runtime: {reload: () => (reloaded = true)}})

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'page',
      changedFiles: ['scripts/widget.ts'],
      changedScriptFiles: ['scripts/widget.js']
    })

    await vi.advanceTimersByTimeAsync(0)

    // Notify-only page frames never reload, with or without a replay.
    expect(reloaded).toBe(false)
    expect(
      ws.sent.map((s) => JSON.parse(s)).filter((f) => f.type === 'reload-ack')
    ).toEqual([{type: 'reload-ack', reloadType: 'page', label: ''}])
  })

  it('open action: opens the popup when the action has a default_popup', async () => {
    let opened = false
    const ws = setup({
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb('popup.html'),
        openPopup: () => {
          opened = true

          return Promise.resolve()
        },
        onClicked: {addListener() {}}
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act1',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(opened).toBe(true)
    expect(results(ws).find((f) => f.cmdId === 'act1')).toMatchObject({
      ok: true,
      value: {triggered: 'popup'}
    })
  })

  it('open action: fires captured onClicked listeners when there is no popup', async () => {
    const fired: unknown[] = []
    const chromeApi = {
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        openPopup: () => Promise.resolve(),
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 7, active: true}])
      }
    }
    const ws = setup(chromeApi)
    chromeApi.action.onClicked.addListener((tab: unknown) => fired.push(tab))
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act2',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(fired).toEqual([{id: 7, active: true}])
    expect(results(ws).find((f) => f.cmdId === 'act2')).toMatchObject({
      ok: true,
      value: {triggered: 'onClicked', listeners: 1, gesture: false}
    })
  })

  it('open action: warns when the manifest declares activeTab (no gesture grant)', async () => {
    const chromeApi = {
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        openPopup: () => Promise.resolve(),
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 1, active: true}])
      },
      runtime: {getManifest: () => ({permissions: ['activeTab', 'storage']})}
    }
    const ws = setup(chromeApi)
    chromeApi.action.onClicked.addListener(() => {})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-warn',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await Promise.resolve()
    await Promise.resolve()
    const r = results(ws).find((f) => f.cmdId === 'act-warn')
    expect(r).toMatchObject({ok: true, value: {gesture: false}})
    expect(typeof r.value.warning).toBe('string')
    expect(r.value.warning).toMatch(/activeTab/)
  })

  it('open action: fires onClicked listeners registered via a distinct browser.* namespace (Gecko)', async () => {
    const fired: unknown[] = []
    // Real Firefox: browser.* events are DISTINCT wrapper objects, user code
    // registers through them, and chrome.* stays untouched.
    const browserApi = {
      action: {onClicked: fakeEvent()},
      commands: {onCommand: fakeEvent()}
    }
    const chromeApi = {
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        openPopup: () => Promise.resolve(),
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 3, active: true}])
      }
    }
    const ws = setup(chromeApi, {browser: browserApi})
    browserApi.action.onClicked.addListener((tab: unknown) => fired.push(tab))
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-gecko',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(fired).toEqual([{id: 3, active: true}])
    expect(results(ws).find((f) => f.cmdId === 'act-gecko')).toMatchObject({
      ok: true,
      value: {triggered: 'onClicked', listeners: 1}
    })
  })

  it('open action: replays browserAction.onClicked on an MV2 browser_action (Gecko)', async () => {
    const fired: unknown[] = []
    // Real Firefox MV2: no action namespace, browserAction on both globals,
    // and browser.* events are distinct wrappers.
    const browserApi = {
      browserAction: {
        getPopup: () => Promise.resolve(''),
        openPopup: () => Promise.resolve(),
        onClicked: fakeEvent()
      }
    }
    const chromeApi = {
      browserAction: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        openPopup: () => Promise.resolve(),
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 4, active: true}])
      },
      runtime: {
        getManifest: () => ({
          manifest_version: 2,
          browser_action: {default_title: 'Go'}
        })
      }
    }
    const ws = setup(chromeApi, {browser: browserApi})
    browserApi.browserAction.onClicked.addListener((tab: unknown) =>
      fired.push(tab)
    )

    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-ba',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()
    expect(fired).toEqual([{id: 4, active: true}])
    expect(results(ws).find((f) => f.cmdId === 'act-ba')).toMatchObject({
      ok: true,
      value: {
        triggered: 'onClicked',
        listeners: 1,
        gesture: false,
        manifestKey: 'browser_action'
      }
    })
  })

  it('open action: replays browserAction.onClicked on an MV2 Chromium build', async () => {
    const fired: unknown[] = []
    const chromeApi = {
      browserAction: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 6, active: true}])
      },
      runtime: {
        getManifest: () => ({manifest_version: 2, browser_action: {}})
      }
    }
    const ws = setup(chromeApi)
    chromeApi.browserAction.onClicked.addListener((tab: unknown) =>
      fired.push(tab)
    )

    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-ba-cr',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()
    expect(fired).toEqual([{id: 6, active: true}])
    expect(results(ws).find((f) => f.cmdId === 'act-ba-cr')).toMatchObject({
      ok: true,
      value: {triggered: 'onClicked', manifestKey: 'browser_action'}
    })
  })

  it('open action: opens an MV2 browser_action popup through browserAction.openPopup', async () => {
    let opened = false
    const chromeApi = {
      browserAction: {
        getPopup: (_d: unknown, cb: (p: string) => void) =>
          cb('moz-extension://x/action/index.html'),
        openPopup: () => {
          opened = true

          return Promise.resolve()
        },
        onClicked: fakeEvent()
      },
      runtime: {
        getManifest: () => ({
          manifest_version: 2,
          browser_action: {default_popup: 'action/index.html'}
        })
      }
    }
    const ws = setup(chromeApi)
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-ba-pop',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()
    expect(opened).toBe(true)
    expect(results(ws).find((f) => f.cmdId === 'act-ba-pop')).toMatchObject({
      ok: true,
      value: {triggered: 'popup', manifestKey: 'browser_action'}
    })
  })

  it('open action: replays pageAction.onClicked on an MV2 page_action, asking the popup for the tab', async () => {
    const fired: unknown[] = []
    const asked: unknown[] = []
    const chromeApi = {
      pageAction: {
        // Both engines require a tabId for a page action's popup.
        getPopup: (d: {tabId?: number}, cb: (p: string) => void) => {
          asked.push(d)
          if (typeof d?.tabId !== 'number') throw new Error('tabId required')

          cb('')
        },
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 12, active: true}])
      },
      runtime: {
        getManifest: () => ({manifest_version: 2, page_action: {}})
      }
    }
    const ws = setup(chromeApi)
    chromeApi.pageAction.onClicked.addListener((tab: unknown) =>
      fired.push(tab)
    )

    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-pa',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()
    expect(asked).toEqual([{tabId: 12}])
    expect(fired).toEqual([{id: 12, active: true}])
    expect(results(ws).find((f) => f.cmdId === 'act-pa')).toMatchObject({
      ok: true,
      value: {triggered: 'onClicked', listeners: 1, manifestKey: 'page_action'}
    })
  })

  it('open action: opens an MV2 page_action popup through pageAction.openPopup', async () => {
    let opened = false
    const chromeApi = {
      pageAction: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb('page.html'),
        openPopup: () => {
          opened = true

          return Promise.resolve()
        },
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 2, active: true}])
      },
      runtime: {
        getManifest: () => ({
          manifest_version: 2,
          page_action: {default_popup: 'page.html'}
        })
      }
    }
    const ws = setup(chromeApi)
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-pa-pop',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()
    expect(opened).toBe(true)
    expect(results(ws).find((f) => f.cmdId === 'act-pa-pop')).toMatchObject({
      ok: true,
      value: {triggered: 'popup', manifestKey: 'page_action'}
    })
  })

  it('open action: an MV3 action names its key and leaves pageAction listeners alone', async () => {
    const fired: string[] = []
    // Firefox MV3 still exposes pageAction next to action.
    const chromeApi = {
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        onClicked: fakeEvent()
      },
      pageAction: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 5, active: true}])
      },
      runtime: {
        getManifest: () => ({manifest_version: 3, action: {}})
      }
    }
    const ws = setup(chromeApi)
    chromeApi.action.onClicked.addListener(() => fired.push('action'))
    chromeApi.pageAction.onClicked.addListener(() => fired.push('page'))
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-v3',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()
    expect(fired).toEqual(['action'])
    expect(results(ws).find((f) => f.cmdId === 'act-v3')).toMatchObject({
      ok: true,
      value: {triggered: 'onClicked', listeners: 1, manifestKey: 'action'}
    })
  })

  it('open action: names the missing keys when the manifest declares no action', async () => {
    const ws = setup({
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
      runtime: {getManifest: () => ({manifest_version: 2})}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-none',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'act-none')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_not_declared'}
    })

    expect(r.error.message).toMatch(/action, browser_action or page_action/)
  })

  it('open popup: names the missing keys when the manifest declares no action', async () => {
    const ws = setup({
      action: {openPopup: (cb: () => void) => cb()},
      runtime: {getManifest: () => ({manifest_version: 3})}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'popup-none',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'popup'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'popup-none')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_not_declared'}
    })

    expect(r.error.message).toMatch(/action, browser_action or page_action/)
  })

  it('open command: replays an onCommand listener registered via browser.* only', async () => {
    const got: Array<[unknown, unknown]> = []
    const browserApi = {
      commands: {onCommand: fakeEvent()}
    }
    const chromeApi = {
      commands: {onCommand: fakeEvent()},
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 9, active: true}])
      }
    }
    const ws = setup(chromeApi, {browser: browserApi})
    browserApi.commands.onCommand.addListener((name: unknown, tab: unknown) =>
      got.push([name, tab])
    )

    ws.triggerMessage({
      type: 'command',
      cmdId: 'cmd-gecko',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'command', name: 'do-thing'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(got).toEqual([['do-thing', {id: 9, active: true}]])
    expect(results(ws).find((f) => f.cmdId === 'cmd-gecko')).toMatchObject({
      ok: true,
      value: {triggered: 'command', listeners: 1}
    })
  })

  it('open action: a polyfill-shared event object registers each listener once', async () => {
    const fired: unknown[] = []
    // Polyfill case: chrome.* and browser.* expose the SAME event object, so
    // wrapping both namespaces must not double-capture (or double-fire).
    const sharedOnClicked = fakeEvent()
    const chromeApi = {
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        openPopup: () => Promise.resolve(),
        onClicked: sharedOnClicked
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 5, active: true}])
      }
    }
    const ws = setup(chromeApi, {
      browser: {action: {onClicked: sharedOnClicked}}
    })
    chromeApi.action.onClicked.addListener((tab: unknown) => fired.push(tab))
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-shared',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(fired).toEqual([{id: 5, active: true}])
    expect(results(ws).find((f) => f.cmdId === 'act-shared')).toMatchObject({
      ok: true,
      value: {triggered: 'onClicked', listeners: 1}
    })
  })

  it('open action: one callback registered via both namespaces fires once', async () => {
    const fired: unknown[] = []
    const browserApi = {
      action: {onClicked: fakeEvent()}
    }
    const chromeApi = {
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        openPopup: () => Promise.resolve(),
        onClicked: fakeEvent()
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 6, active: true}])
      }
    }
    const ws = setup(chromeApi, {browser: browserApi})
    // Gecko shares ONE underlying registration across namespaces, so the
    // replay sink must dedupe the callback identity too.
    const listener = (tab: unknown) => fired.push(tab)
    chromeApi.action.onClicked.addListener(listener)
    browserApi.action.onClicked.addListener(listener)
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act-dual',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(fired).toEqual([{id: 6, active: true}])
    expect(results(ws).find((f) => f.cmdId === 'act-dual')).toMatchObject({
      ok: true,
      value: {triggered: 'onClicked', listeners: 1}
    })
  })

  it('open command: replays a captured chrome.commands.onCommand listener', async () => {
    const got: Array<[unknown, unknown]> = []
    const chromeApi = {
      commands: {onCommand: fakeEvent()},
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 9, active: true}])
      }
    }
    const ws = setup(chromeApi)
    chromeApi.commands.onCommand.addListener((name: unknown, tab: unknown) =>
      got.push([name, tab])
    )

    ws.triggerMessage({
      type: 'command',
      cmdId: 'cmd1',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'command', name: 'do-thing'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(got).toEqual([['do-thing', {id: 9, active: true}]])
    expect(results(ws).find((f) => f.cmdId === 'cmd1')).toMatchObject({
      ok: true,
      value: {
        triggered: 'command',
        command: 'do-thing',
        listeners: 1,
        gesture: false
      }
    })
  })

  it('open command: Unsupported when no onCommand listener is registered', async () => {
    const ws = setup({commands: {onCommand: {addListener() {}}}})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'cmd2',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'command', name: 'noop'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 'cmd2')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported'}
    })
  })

  it('open action: Unsupported when the action has neither popup nor listener', async () => {
    const ws = setup({
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb(''),
        openPopup: () => Promise.resolve(),
        onClicked: {addListener() {}}
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'act3',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 'act3')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported'}
    })
  })

  it('open popup: names a missing-window refusal on error.code', async () => {
    const ws = setup({
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb('popup.html'),
        openPopup: () =>
          Promise.reject(new Error('Could not find an active browser window.')),
        onClicked: {addListener() {}}
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-hw',
      op: 'open',
      target: {context: 'popup'},
      args: {surface: 'popup'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'op-hw')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'needs_headed_window'}
    })

    expect(r.error.message).toContain(
      'Could not find an active browser window.'
    )
  })

  it('open sidebar: names a user-gesture refusal on error.code', async () => {
    const ws = setup({
      sidePanel: {
        open: () =>
          Promise.reject(
            new Error(
              'sidePanel.open() may only be called in response to a user gesture.'
            )
          )
      },
      windows: {getCurrent: (cb: (w: {id: number}) => void) => cb({id: 1})}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-ug',
      op: 'open',
      target: {context: 'sidebar'},
      args: {surface: 'sidebar'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'op-ug')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'needs_user_gesture'}
    })
  })

  it('open popup: names a missing API on error.code', async () => {
    const ws = setup({action: {}})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-api',
      op: 'open',
      target: {context: 'popup'},
      args: {surface: 'popup'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'op-api')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'api_unavailable'}
    })
  })

  it('open sidebar: names a missing sidePanel API on error.code', async () => {
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-side-api',
      op: 'open',
      target: {context: 'sidebar'},
      args: {surface: 'sidebar'}
    })

    await flush()
    expect(results(ws).find((f) => f.cmdId === 'op-side-api')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'api_unavailable'}
    })
  })

  it('open sidebar on Firefox names sidebar_action and a next step, not sidePanel', async () => {
    vi.stubGlobal('location', {protocol: 'moz-extension:'})
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-side-gecko',
      op: 'open',
      target: {context: 'sidebar'},
      args: {surface: 'sidebar'}
    })

    await flush()
    vi.unstubAllGlobals()
    const r = results(ws).find((f) => f.cmdId === 'op-side-gecko')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'api_unavailable', engine: 'firefox'}
    })

    expect(r.error.message).toContain('sidebar_action')
    expect(r.error.message).not.toContain('sidePanel')
    // error.engine already names the engine, so the sentence does not.
    expect(r.error.message).not.toMatch(/engine|firefox/i)
    expect(r.error.hint).toContain('extension eval --context sidebar')
    expect(r.error.hint).toContain('extension inspect --context sidebar')
  })

  it('open refusals leave the engine to error.engine', async () => {
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-side-plain',
      op: 'open',
      target: {context: 'sidebar'},
      args: {surface: 'sidebar'}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-action-plain',
      op: 'open',
      target: {context: 'background'},
      args: {surface: 'action'}
    })

    await flush()

    for (const cmdId of ['op-side-plain', 'op-action-plain']) {
      const r = results(ws).find((f) => f.cmdId === cmdId)
      expect(r.ok).toBe(false)
      expect(typeof r.error.engine).toBe('string')
      expect(r.error.message).not.toContain('(engine')
    }
  })

  it('open options: a lastError on the callback is a refusal, not an ok', async () => {
    const runtime: Record<string, unknown> = {
      lastError: undefined,
      openOptionsPage: (cb: () => void) => {
        runtime.lastError = {message: 'Could not create an options page.'}
        cb()
        runtime.lastError = undefined
      }
    }
    const ws = setup({runtime})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-opt-none',
      op: 'open',
      target: {context: 'options'},
      args: {surface: 'options'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'op-opt-none')
    expect(r).toMatchObject({
      ok: false,
      error: {name: 'Unsupported', code: 'surface_not_declared'}
    })

    expect(r.error.message).toContain('options_ui')
  })

  it('open popup: an unclassified engine sentence carries no error.code', async () => {
    const ws = setup({
      action: {
        getPopup: (_d: unknown, cb: (p: string) => void) => cb('popup.html'),
        openPopup: () => Promise.reject(new Error('something else went wrong')),
        onClicked: {addListener() {}}
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'op-none',
      op: 'open',
      target: {context: 'popup'},
      args: {surface: 'popup'}
    })

    await flush()
    const r = results(ws).find((f) => f.cmdId === 'op-none')
    expect(r).toMatchObject({ok: false, error: {name: 'Unsupported'}})
    expect(r.error.code).toBeUndefined()
  })

  it('the relay answers a surface inspect request for its own context', () => {
    const listeners: RelayListener[] = []
    const fakeDoc = {
      title: 'Popup',
      documentElement: {outerHTML: '<html><body><p>popup</p></body></html>'},
      body: {children: {length: 1}},
      querySelectorAll: () => [] as unknown[]
    }
    const fakeGlobal: Record<string, unknown> = {
      console: {log: () => {}},
      document: fakeDoc,
      location: {href: 'chrome-extension://abc/popup.html'},
      chrome: {
        runtime: {
          sendMessage: () => {},
          lastError: undefined,
          onMessage: {addListener: (fn: RelayListener) => listeners.push(fn)}
        }
      }
    }
    run(buildBridgeRelaySource({context: 'popup'}), fakeGlobal)
    expect(listeners.length).toBe(2)

    const dispatch = (msg: unknown, respond: Reply) => {
      for (const fn of listeners) fn(msg, {}, respond)
    }

    let responded: unknown = 'NONE'
    dispatch(
      {__extjsInspectRequest: true, target: {context: 'options'}},
      (r: unknown) => (responded = r)
    )

    expect(responded).toBe('NONE')

    dispatch(
      {
        __extjsInspectRequest: true,
        target: {context: 'popup'},
        args: {include: ['summary']}
      },
      (r: unknown) => (responded = r)
    )

    expect(responded).toMatchObject({
      ok: true,
      value: {context: 'popup', title: 'Popup'}
    })

    expect(asReply(responded).value.summary.bodyChildCount).toBe(1)
  })

  // A tab that shows the popup page ran the expression too, and its reply
  // could win, so a side effect ran twice and the answer came from the tab.
  describe('the popup page open in a tab next to the toolbar popup', () => {
    const relayIn = (views: {popup: unknown[]; tab: unknown[]}) => {
      const listeners: RelayListener[] = []
      const fakeGlobal: Record<string, unknown> = {
        console: {log: () => {}},
        location: {href: 'moz-extension://x/popup.html'},
        document: {
          title: 'Popup',
          documentElement: {outerHTML: '<html></html>'},
          body: {children: []},
          querySelectorAll: () => []
        },
        chrome: {
          runtime: {
            sendMessage: () => {},
            lastError: undefined,
            onMessage: {addListener: (fn: RelayListener) => listeners.push(fn)}
          },
          extension: {
            getViews: (query: {type: 'popup' | 'tab'}) =>
              views[query.type].map((view) =>
                view === 'self' ? fakeGlobal : view
              )
          }
        }
      }

      run(buildBridgeRelaySource({context: 'popup'}), fakeGlobal)

      return (msg: Record<string, unknown>) => {
        let responded: unknown = 'NONE'

        for (const fn of listeners) {
          fn({...msg, target: {context: 'popup'}}, {}, (r: unknown) => {
            responded = r
          })
        }

        return responded
      }
    }

    const evalRequest = {__extjsEvalRequest: true, args: {expression: '1 + 1'}}
    const inspectRequest = {
      __extjsInspectRequest: true,
      args: {include: ['summary']}
    }

    it('the tab copy stays silent for eval and inspect', () => {
      const ask = relayIn({popup: [{}], tab: ['self']})

      expect(ask(evalRequest)).toBe('NONE')
      expect(ask(inspectRequest)).toBe('NONE')
    })

    it('the toolbar popup answers and says it is the popup', () => {
      const ask = relayIn({popup: ['self'], tab: [{}]})

      expect(ask(evalRequest)).toMatchObject({
        ok: true,
        value: 2,
        document: {kind: 'popup', url: 'moz-extension://x/popup.html'}
      })

      expect(ask(inspectRequest)).toMatchObject({
        ok: true,
        document: {kind: 'popup'}
      })
    })

    it('with no toolbar popup open the tab copy answers and says it is a tab', () => {
      const ask = relayIn({popup: [], tab: ['self']})

      expect(ask(evalRequest)).toMatchObject({
        ok: true,
        value: 2,
        document: {kind: 'tab', url: 'moz-extension://x/popup.html'}
      })
    })
  })

  it('the relay answers a surface eval request for its own context', () => {
    const listeners: RelayListener[] = []
    const fakeGlobal: Record<string, unknown> = {
      console: {log: () => {}},
      location: {href: 'chrome-extension://abc/popup.html'},
      chrome: {
        runtime: {
          sendMessage: () => {},
          lastError: undefined,
          onMessage: {addListener: (fn: RelayListener) => listeners.push(fn)}
        }
      }
    }
    run(buildBridgeRelaySource({context: 'popup'}), fakeGlobal)

    const dispatch = (msg: unknown, respond: Reply) => {
      for (const fn of listeners) fn(msg, {}, respond)
    }

    let responded: unknown = 'NONE'
    dispatch(
      {
        __extjsEvalRequest: true,
        target: {context: 'options'},
        args: {expression: '1'}
      },
      (r: unknown) => (responded = r)
    )

    expect(responded).toBe('NONE')

    dispatch(
      {
        __extjsEvalRequest: true,
        target: {context: 'popup'},
        args: {expression: '20 + 3'}
      },
      (r: unknown) => (responded = r)
    )

    expect(responded).toMatchObject({ok: true, value: 23})

    dispatch(
      {
        __extjsEvalRequest: true,
        target: {context: 'popup'},
        args: {expression: 'nope.nope'}
      },
      (r: unknown) => (responded = r)
    )

    expect(asReply(responded).ok).toBe(false)
    expect(asReply(responded).error.name).toBeTruthy()

    dispatch(
      {
        __extjsEvalRequest: true,
        target: {context: 'popup'},
        args: {
          expression:
            '(function () { var e = new Error("call to eval() blocked by CSP"); e.name = "EvalError"; throw e; })()'
        }
      },
      (r: unknown) => (responded = r)
    )

    expect(asReply(responded).error.code).toBe('csp_blocks_eval')
    expect(asReply(responded).error.message).toContain(
      'content_security_policy'
    )
  })

  // A promise is not structured-cloneable, so the relay settles it before
  // replying; the reply then carries the value, or the rejection as an error.
  it('the relay answers a circular value with the cycle nulled', () => {
    const listeners: RelayListener[] = []
    const fakeGlobal: Record<string, unknown> = {
      console: {log: () => {}},
      location: {href: 'chrome-extension://abc/popup.html'},
      chrome: {
        runtime: {
          sendMessage: () => {},
          lastError: undefined,
          onMessage: {addListener: (fn: RelayListener) => listeners.push(fn)}
        }
      }
    }
    run(buildBridgeRelaySource({context: 'popup'}), fakeGlobal)

    let responded: unknown = 'NONE'

    for (const fn of listeners) {
      fn(
        {
          __extjsEvalRequest: true,
          target: {context: 'popup'},
          args: {
            expression: '(() => { const o = {a: 1}; o.self = o; return o })()'
          }
        },
        {},
        (r: unknown) => (responded = r)
      )
    }

    expect(responded).toMatchObject({ok: true, value: {a: 1, self: null}})
  })

  it('the relay answers a BigInt as a tagged object that keeps every digit', () => {
    const listeners: RelayListener[] = []
    const fakeGlobal: Record<string, unknown> = {
      console: {log: () => {}},
      location: {href: 'chrome-extension://abc/popup.html'},
      chrome: {
        runtime: {
          sendMessage: () => {},
          lastError: undefined,
          onMessage: {addListener: (fn: RelayListener) => listeners.push(fn)}
        }
      }
    }
    run(buildBridgeRelaySource({context: 'popup'}), fakeGlobal)

    const answer = (expression: string) => {
      let responded: unknown = 'NONE'

      for (const fn of listeners) {
        fn(
          {
            __extjsEvalRequest: true,
            target: {context: 'popup'},
            args: {expression}
          },
          {},
          (r: unknown) => (responded = r)
        )
      }

      return responded
    }

    expect(answer('10n')).toMatchObject({
      ok: true,
      value: {__type: 'bigint', value: '10'}
    })

    expect(answer('({a: 10n, list: [1n]})')).toMatchObject({
      ok: true,
      value: {
        a: {__type: 'bigint', value: '10'},
        list: [{__type: 'bigint', value: '1'}]
      }
    })
  })

  it('the relay settles a promise-valued expression before replying', async () => {
    const listeners: RelayListener[] = []
    const fakeGlobal: Record<string, unknown> = {
      console: {log: () => {}},
      location: {href: 'chrome-extension://abc/newtab.html'},
      chrome: {
        runtime: {
          sendMessage: () => {},
          lastError: undefined,
          onMessage: {addListener: (fn: RelayListener) => listeners.push(fn)}
        }
      }
    }
    run(buildBridgeRelaySource({context: 'newtab'}), fakeGlobal)

    const dispatch = (msg: unknown, respond: Reply) => {
      // Several relays listen (eval, inspect); only the one that owns the
      // message keeps the channel open.
      let keepOpen: unknown = false
      for (const fn of listeners) keepOpen = fn(msg, {}, respond) || keepOpen

      return keepOpen
    }

    let responded: unknown = 'NONE'
    const keepOpen = dispatch(
      {
        __extjsEvalRequest: true,
        target: {context: 'newtab'},
        args: {expression: 'Promise.resolve(40 + 2)'}
      },
      (r: unknown) => (responded = r)
    )

    // The channel stays open and the reply lands once the promise settles.
    expect(keepOpen).toBe(true)
    expect(responded).toBe('NONE')
    await waitFor(
      () => responded !== 'NONE',
      'the relay to reply with the settled value'
    )

    expect(responded).toMatchObject({ok: true, value: 42})

    dispatch(
      {
        __extjsEvalRequest: true,
        target: {context: 'newtab'},
        args: {expression: 'Promise.reject(new Error("boom"))'}
      },
      (r: unknown) => (responded = r)
    )

    await waitFor(
      () => asReply(responded).ok === false,
      'the relay to reply with the rejection'
    )

    expect(responded).toMatchObject({
      ok: false,
      error: {name: 'Error', message: 'boom'}
    })
  })

  it('the relay keeps the dev server HMR chatter out of the log', () => {
    const sent: BridgeLogMessage[] = []
    const fakeGlobal: Record<string, unknown> = {
      console: {log: () => {}},
      location: {href: 'chrome-extension://abc/options.html'},
      chrome: {
        runtime: {
          connect: () => ({
            postMessage: (msg: BridgeLogMessage) => sent.push(msg),
            onDisconnect: {addListener: () => {}}
          }),
          sendMessage: () => {},
          lastError: undefined
        }
      }
    }
    run(buildBridgeRelaySource({context: 'options'}), fakeGlobal)
    consoleOf(fakeGlobal).log('[HMR] Waiting for update signal from WDS...')
    consoleOf(fakeGlobal).log('options ready')

    expect(sent.map((m) => m.__extjsBridgeLog.messageParts[0])).toEqual([
      'options ready'
    ])
  })

  it('the relay (content) forwards console over a NAMED runtime.Port, never sendMessage (echo-SW loop guard)', () => {
    const sent: BridgeLogMessage[] = []
    const sendMessageCalls: BridgeLogMessage[] = []
    let connectedName: string | null = null
    const fakeGlobal: Record<string, unknown> = {
      console: {warn: () => {}},
      location: {href: 'https://shop.example/checkout'},
      chrome: {
        runtime: {
          connect: (opts?: {name?: string}) => {
            connectedName = opts?.name || null

            return {
              postMessage: (msg: BridgeLogMessage) => sent.push(msg),
              onDisconnect: {addListener: () => {}}
            }
          },
          sendMessage: (msg: BridgeLogMessage, _cb: unknown) =>
            sendMessageCalls.push(msg),
          lastError: undefined
        }
      }
    }
    const src = buildBridgeRelaySource({context: 'content'})
    expect(src).not.toContain('__EXTJS_CONTEXT__')
    run(src, fakeGlobal)
    consoleOf(fakeGlobal).warn('hello from content', {a: 1})
    expect(sendMessageCalls).toHaveLength(0)
    expect(connectedName).toBe('__extjs-bridge-log__')
    expect(sent).toHaveLength(1)
    expect(sent[0].__extjsBridgeLog).toMatchObject({
      level: 'warn',
      context: 'content',
      url: 'https://shop.example/checkout'
    })

    expect(sent[0].__extjsBridgeLog.messageParts).toEqual([
      'hello from content',
      '{"a":1}'
    ])
  })

  // A devtools page connects without a sender.tab, which is how a devtools
  // extension knows its own devtools port. Ours must never join that queue.
  it('the relay (devtools) sends messages and opens NO runtime.Port', () => {
    const sendMessageCalls: BridgeLogMessage[] = []
    let connects = 0
    const fakeGlobal: Record<string, unknown> = {
      console: {warn: () => {}},
      location: {href: 'chrome-extension://abc/devtools/index.html'},
      chrome: {
        runtime: {
          connect: () => {
            connects += 1

            return {
              postMessage: () => {},
              onDisconnect: {addListener: () => {}}
            }
          },
          sendMessage: (msg: BridgeLogMessage, cb: unknown) => {
            sendMessageCalls.push(msg)
            if (typeof cb === 'function') cb()
          },
          lastError: undefined
        }
      }
    }

    run(buildBridgeRelaySource({context: 'devtools'}), fakeGlobal)
    consoleOf(fakeGlobal).warn('hello from devtools')

    expect(connects).toBe(0)
    expect(sendMessageCalls).toHaveLength(1)
    expect(sendMessageCalls[0].__extjsBridgeLog).toMatchObject({
      level: 'warn',
      context: 'devtools',
      url: 'chrome-extension://abc/devtools/index.html'
    })
  })

  it('the relay redials the port once when a stale port throws (SW restarted)', () => {
    const sent: BridgeLogMessage[] = []
    let connects = 0
    const fakeGlobal: Record<string, unknown> = {
      console: {log: () => {}},
      location: {href: 'https://x.test/'},
      chrome: {
        runtime: {
          connect: () => {
            connects++
            const stale = connects === 1

            return {
              postMessage: (msg: BridgeLogMessage) => {
                if (stale) {
                  throw new Error(
                    'Attempting to use a disconnected port object'
                  )
                }

                sent.push(msg)
              },
              onDisconnect: {addListener: () => {}}
            }
          },
          lastError: undefined
        }
      }
    }
    run(buildBridgeRelaySource({context: 'content'}), fakeGlobal)
    consoleOf(fakeGlobal).log('after sw restart')
    expect(connects).toBe(2)
    expect(sent).toHaveLength(1)
    expect(sent[0].__extjsBridgeLog.messageParts).toEqual(['after sw restart'])
  })

  it('replies BadRequest for an unknown op', () => {
    const ws = setup({})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'x1',
      op: 'frob',
      target: {context: 'background'}
    })

    expect(results(ws).find((f) => f.cmdId === 'x1')).toMatchObject({
      ok: false,
      error: {name: 'BadRequest'}
    })
  })

  it('inspect of the background SW is Unsupported (no DOM)', () => {
    const ws = setup({scripting: {}})
    ws.triggerMessage({
      type: 'command',
      cmdId: 'i0',
      op: 'inspect',
      target: {context: 'background'}
    })

    expect(results(ws).find((f) => f.cmdId === 'i0')).toMatchObject({
      ok: false,
      error: {name: 'Unsupported'}
    })
  })

  it('SW ships port-relayed content logs over the WS, stamping tabId from the port sender', () => {
    const connectListeners: Array<(port: unknown) => void> = []
    const ws = setup({
      runtime: {
        onConnect: {
          addListener: (fn: (port: unknown) => void) =>
            connectListeners.push(fn)
        },
        onMessage: {addListener: () => {}}
      }
    })
    expect(connectListeners.length).toBe(1)
    const portMessageListeners: Array<(msg: unknown) => void> = []
    connectListeners[0]({
      name: '__extjs-bridge-log__',
      sender: {tab: {id: 7}, frameId: 2, url: 'https://y.test/'},
      onMessage: {
        addListener: (fn: (msg: unknown) => void) =>
          portMessageListeners.push(fn)
      }
    })

    expect(portMessageListeners.length).toBe(1)
    portMessageListeners[0]({
      __extjsBridgeLog: {
        level: 'log',
        context: 'content',
        messageParts: ['ported'],
        url: 'https://y.test/'
      }
    })

    const log = ws.sent.map((s) => JSON.parse(s)).find((f) => f.type === 'log')
    expect(log.event).toMatchObject({
      level: 'log',
      context: 'content',
      tabId: 7,
      frameId: 2,
      url: 'https://y.test/',
      messageParts: ['ported']
    })

    const before = ws.sent.length
    connectListeners[0]({
      name: 'someone-elses-port',
      onMessage: {
        addListener: () => {
          throw new Error('must not listen on foreign ports')
        }
      }
    })

    expect(ws.sent.length).toBe(before)
  })

  it('SW relays a forwarded content-script log over the WS, stamping tabId from the sender', () => {
    const listeners: Array<(msg: unknown, sender: unknown) => void> = []
    const ws = setup({
      runtime: {
        onMessage: {
          addListener: (fn: (msg: unknown, sender: unknown) => void) =>
            listeners.push(fn)
        }
      }
    })
    expect(listeners.length).toBe(1)
    listeners[0](
      {
        __extjsBridgeLog: {
          level: 'warn',
          context: 'content',
          messageParts: ['from content'],
          url: 'https://x.test/'
        }
      },
      {tab: {id: 42}, frameId: 0, url: 'https://x.test/'}
    )

    const log = ws.sent.map((s) => JSON.parse(s)).find((f) => f.type === 'log')
    expect(log.event).toMatchObject({
      level: 'warn',
      context: 'content',
      tabId: 42,
      url: 'https://x.test/',
      messageParts: ['from content']
    })
  })

  it('reload broadcast (content-scripts): re-injects the fresh script into open tabs in place (no extension restart)', async () => {
    const injected: Array<{tabId?: number; files: string[]; world?: string}> =
      []
    const announced: Array<{tabId?: number; args?: unknown[]}> = []
    let runtimeReloaded = false
    const diskManifest = {
      content_scripts: [
        {
          matches: ['https://x.test/*'],
          js: ['content_scripts/content-0.NEWHASH.js'],
          css: []
        }
      ]
    }
    const ws = setup(
      {
        runtime: {
          reload: () => {
            runtimeReloaded = true
          },
          getURL: (p: string) => `chrome-extension://abc/${p}`,
          lastError: undefined
        },
        tabs: {
          query: (_q: unknown, cb: (t: unknown[]) => void) =>
            cb([
              {id: 11, url: 'https://x.test/a'},
              {id: 12, url: 'https://x.test/b'},
              {id: 99, url: 'about:blank'}
            ])
        },
        scripting: {
          executeScript: (
            opts: {
              target: {tabId: number}
              files?: string[]
              world?: string
              func?: unknown
              args?: unknown[]
            },
            cb?: () => void
          ) => {
            if (opts.files) {
              injected.push({
                tabId: opts.target.tabId,
                files: opts.files,
                world: opts.world
              })
            } else {
              announced.push({tabId: opts.target.tabId, args: opts.args})
            }

            cb?.()
          }
        }
      },
      {
        fetch: (_url: string) =>
          Promise.resolve({json: () => Promise.resolve(diskManifest)})
      }
    )

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'content-scripts',
      label: 'content_script (src/content/scripts.ts)'
    })

    await waitFor(() => injected.length > 0, 'the open tabs to be re-injected')

    expect(injected.map((i) => i.tabId).sort()).toEqual([11, 12])
    expect(injected[0].files).toEqual(['content_scripts/content-0.NEWHASH.js'])
    expect(injected[0].world).toBe('ISOLATED')
    expect(announced.map((a) => a.tabId).sort()).toEqual([11, 12])
    expect(announced[0].args).toEqual([
      '[Extension.js] Reloading content_script (src/content/scripts.ts)…'
    ])

    expect(runtimeReloaded).toBe(false)
    expect(results(ws)).toHaveLength(0)
  })

  it('reload broadcast (content-scripts): acks receipt over the WS so the broker releases its delivery latch (bug 27)', async () => {
    const ws = setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`,
          lastError: undefined
        },
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
        scripting: {executeScript: (_o: unknown, cb?: () => void) => cb?.()}
      },
      {
        fetch: (_url: string) =>
          Promise.resolve({
            json: () => Promise.resolve({content_scripts: []})
          })
      }
    )

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'content-scripts',
      label: 'content_script (src/content/scripts.ts)'
    })

    await waitFor(
      () => ws.sent.some((s) => JSON.parse(s).type === 'reload-ack'),
      'the reload ack'
    )

    const ack = ws.sent
      .map((s) => JSON.parse(s))
      .find((f) => f.type === 'reload-ack')
    expect(ack).toMatchObject({
      type: 'reload-ack',
      reloadType: 'content-scripts',
      label: 'content_script (src/content/scripts.ts)'
    })
  })

  it('reload broadcast (page): notify-only, still acks the receipt', async () => {
    const ws = setup({
      runtime: {lastError: undefined},
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'page',
      reloadId: 'r7',
      label: 'popup page (src/popup/index.tsx)'
    })

    await waitFor(
      () => ws.sent.some((s) => JSON.parse(s).type === 'reload-ack'),
      'the reload ack'
    )

    const ack = ws.sent
      .map((s) => JSON.parse(s))
      .find((f) => f.type === 'reload-ack')
    expect(ack).toMatchObject({
      type: 'reload-ack',
      reloadType: 'page',
      reloadId: 'r7'
    })
  })

  it('reload broadcast (full): acks the reload id BEFORE restarting the worker', async () => {
    let reloadedAt = -1
    const ws = setup({
      runtime: {
        lastError: undefined,
        reload: () => {
          reloadedAt = ws.sent.length
        }
      },
      storage: {local: {set: (_i: unknown, cb?: () => void) => cb?.()}},
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'full',
      reloadId: 'r9',
      label: 'extension'
    })

    await waitFor(() => reloadedAt >= 0, 'the worker restart')

    const sent = ws.sent.map((s) => JSON.parse(s))
    const ackIndex = sent.findIndex((f) => f.type === 'reload-ack')
    expect(sent[ackIndex]).toMatchObject({
      type: 'reload-ack',
      reloadType: 'full',
      reloadId: 'r9'
    })

    expect(reloadedAt).toBeGreaterThan(ackIndex)
  })

  it('reload broadcast (content-scripts): re-registers dynamic content scripts so NEW tabs get the fresh build', async () => {
    const registered: Registration[] = []
    const updated: Registration[] = []
    let existing: Array<{id: string}> = []
    const diskManifest = {
      content_scripts: [
        {
          matches: ['https://x.test/*'],
          js: ['content_scripts/content-0.NEWHASH.js'],
          css: [],
          run_at: 'document_idle'
        }
      ]
    }
    const ws = setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`,
          lastError: undefined
        },
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
        scripting: {
          executeScript: (_o: unknown, cb?: () => void) => cb?.(),
          getRegisteredContentScripts: (cb: (s: unknown[]) => void) =>
            cb(existing),
          registerContentScripts: (s: Registration[], cb?: () => void) => {
            registered.push(...s)
            cb?.()
          },
          updateContentScripts: (s: Registration[], cb?: () => void) => {
            updated.push(...s)
            cb?.()
          }
        }
      },
      {
        fetch: (_url: string) =>
          Promise.resolve({json: () => Promise.resolve(diskManifest)})
      }
    )

    ws.triggerMessage({type: 'reload', reloadType: 'content-scripts'})
    await waitFor(() => registered.length > 0, 'the dynamic registration')
    expect(updated).toHaveLength(0)
    expect(registered).toHaveLength(1)
    expect(registered[0]).toMatchObject({
      id: 'extjs-dev-cs-0',
      matches: ['https://x.test/*'],
      excludeMatches: [],
      js: ['content_scripts/content-0.NEWHASH.js'],
      css: [],
      world: 'ISOLATED',
      runAt: 'document_idle',
      matchOriginAsFallback: false,
      persistAcrossSessions: false
    })

    expect(registered[0].id.startsWith('_')).toBe(false)

    existing = [{id: 'extjs-dev-cs-0'}]
    ws.triggerMessage({type: 'reload', reloadType: 'content-scripts'})
    await waitFor(() => updated.length > 0, 'the registration update')
    expect(registered).toHaveLength(1)
    expect(updated).toHaveLength(1)
    expect(updated[0].id).toBe('extjs-dev-cs-0')
  })

  it('reload broadcast (content-scripts): hands the frame to the dev content-script runtime and never re-injects when it handled it', async () => {
    const reloads: unknown[] = []
    const fetched: string[] = []
    const ws = setup(
      {
        runtime: {getURL: (p: string) => `chrome-extension://abc/${p}`},
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
        scripting: {executeScript: (_o: unknown, cb?: () => void) => cb?.()}
      },
      {
        __extjsDevContentScripts: {
          reload: (names: unknown, done: (h: boolean) => void) => {
            reloads.push(names)
            done(true)
          }
        },
        fetch: (url: string) => {
          fetched.push(url)

          return Promise.resolve({
            json: () => Promise.resolve({content_scripts: []})
          })
        }
      }
    )

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'content-scripts',
      changedContentScriptEntries: ['content_scripts/content-1']
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(reloads).toEqual([['content_scripts/content-1']])
    expect(fetched).toEqual([])
  })

  it('reload broadcast (content-scripts): falls back to the manifest re-inject when the runtime has no registry', async () => {
    const fetched: string[] = []
    const ws = setup(
      {
        runtime: {getURL: (p: string) => `chrome-extension://abc/${p}`},
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
        scripting: {executeScript: (_o: unknown, cb?: () => void) => cb?.()}
      },
      {
        __extjsDevContentScripts: {
          reload: (_names: unknown, done: (h: boolean) => void) => done(false)
        },
        fetch: (url: string) => {
          fetched.push(url)

          return Promise.resolve({
            json: () => Promise.resolve({content_scripts: []})
          })
        }
      }
    )

    ws.triggerMessage({type: 'reload', reloadType: 'content-scripts'})
    await waitFor(
      () => fetched.length > 0,
      'the manifest re-inject to read the manifest'
    )

    expect(fetched).toEqual(['chrome-extension://abc/manifest.json'])
  })

  it('producer boot hands the heal to the dev content-script runtime when it is installed', async () => {
    let heals = 0
    const fetched: string[] = []
    setup(
      {
        runtime: {getURL: (p: string) => `chrome-extension://abc/${p}`},
        storage: {
          local: {
            get: (key: string, cb: (res: Record<string, unknown>) => void) =>
              cb({[key]: Date.now()}),
            remove: (_key: string, cb?: () => void) => cb?.()
          }
        },
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
        scripting: {}
      },
      {
        __extjsDevContentScripts: {
          heal: () => {
            heals++
          }
        },
        fetch: (url: string) => {
          fetched.push(url)

          return Promise.resolve({
            json: () => Promise.resolve({content_scripts: []})
          })
        }
      }
    )

    await waitFor(() => heals > 0, 'the boot heal to reach the dev runtime')
    expect(heals).toBe(1)
    expect(fetched).toEqual([])
  })

  it('reload broadcast (full): restarts the extension via chrome.runtime.reload', async () => {
    let runtimeReloaded = false
    const ws = setup({
      runtime: {
        reload: () => {
          runtimeReloaded = true
        }
      }
    })

    ws.triggerMessage({type: 'reload', reloadType: 'full'})

    expect(runtimeReloaded).toBe(false)
    await waitFor(() => runtimeReloaded, 'the extension restart')
    expect(runtimeReloaded).toBe(true)
  })

  it('reload broadcast (service-worker): stamps the pending-reinject flag BEFORE restarting', async () => {
    let runtimeReloaded = false
    const stored: Record<string, unknown> = {}
    const ws = setup({
      runtime: {
        reload: () => {
          runtimeReloaded = true
        }
      },
      storage: {
        local: {
          set: (items: Record<string, unknown>, cb?: () => void) => {
            Object.assign(stored, items)
            cb?.()
          }
        }
      }
    })

    ws.triggerMessage({type: 'reload', reloadType: 'service-worker'})

    expect(typeof stored.__extjsDevPendingReinject).toBe('number')
    expect(runtimeReloaded).toBe(false)
    await waitFor(() => runtimeReloaded, 'the extension restart')
    expect(runtimeReloaded).toBe(true)
  })

  it('producer boot consumes a fresh pending-reinject flag and heals open tabs', async () => {
    const removed: string[] = []
    const fetched: string[] = []
    setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`
        },
        storage: {
          local: {
            get: (key: string, cb: (res: Record<string, unknown>) => void) =>
              cb({[key]: Date.now()}),
            remove: (key: string, cb?: () => void) => {
              removed.push(key)
              cb?.()
            }
          }
        },
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
        scripting: {}
      },
      {
        fetch: (url: string) => {
          fetched.push(String(url))

          return Promise.resolve({
            json: () => Promise.resolve({content_scripts: []})
          })
        }
      }
    )

    await waitFor(
      () => fetched.length > 0,
      'the boot heal to read the manifest'
    )

    expect(removed).toEqual(['__extjsDevPendingReinject'])
    expect(fetched).toContain('chrome-extension://abc/manifest.json')
  })

  it('producer boot heals open tabs ONCE when onInstalled and the pending flag both fire (reload-oracle R4-service-worker)', async () => {
    let installedListener: (() => void) | undefined
    const executed: unknown[] = []
    const registered: unknown[] = []
    setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`,
          onInstalled: {
            addListener: (fn: () => void) => {
              installedListener = fn
            }
          }
        },
        storage: {
          local: {
            get: (key: string, cb: (res: Record<string, unknown>) => void) =>
              cb({[key]: Date.now()}),
            remove: (_key: string, cb?: () => void) => cb?.()
          }
        },
        tabs: {
          query: (_q: unknown, cb: (t: unknown[]) => void) =>
            cb([{id: 1, url: 'https://x.test/a'}])
        },
        scripting: {
          executeScript: (o: unknown, cb?: () => void) => {
            executed.push(o)
            cb?.()
          },
          getRegisteredContentScripts: (cb: (s: unknown[]) => void) => cb([]),
          registerContentScripts: (s: unknown[], cb?: () => void) => {
            registered.push(...s)
            cb?.()
          },
          unregisterContentScripts: (_f: unknown, cb?: () => void) => cb?.(),
          updateContentScripts: (_s: unknown, cb?: () => void) => cb?.()
        }
      },
      {
        fetch: () =>
          Promise.resolve({
            json: () =>
              Promise.resolve({
                content_scripts: [
                  {matches: ['https://x.test/*'], js: ['content_scripts/c.js']}
                ]
              })
          })
      }
    )

    expect(installedListener).toBeTypeOf('function')
    defined(installedListener, 'the installed listener')()
    await vi.advanceTimersByTimeAsync(250)
    await waitFor(() => executed.length > 0, 'the boot heal to inject')
    expect(executed).toHaveLength(1)
    expect(registered).toHaveLength(0)
  })

  it('producer boot skips the heal on the first install and skips tabs still loading on a reload (reload-oracle navigation-time double)', async () => {
    let installedListener: ((d?: {reason: string}) => void) | undefined
    const executed: Array<{target: {tabId: number}}> = []
    setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`,
          onInstalled: {
            addListener: (fn: (d?: {reason: string}) => void) => {
              installedListener = fn
            }
          }
        },
        storage: {
          local: {
            get: (_key: string, cb: (res: Record<string, unknown>) => void) =>
              cb({}),
            remove: (_key: string, cb?: () => void) => cb?.()
          }
        },
        tabs: {
          query: (_q: unknown, cb: (t: unknown[]) => void) =>
            cb([
              {id: 1, url: 'https://x.test/a', status: 'loading'},
              {id: 2, url: 'https://x.test/b', status: 'complete'},
              {id: 3, url: 'https://x.test/c'}
            ])
        },
        scripting: {
          executeScript: (o: {target: {tabId: number}}, cb?: () => void) => {
            executed.push(o)
            cb?.()
          },
          getRegisteredContentScripts: (cb: (s: unknown[]) => void) => cb([]),
          unregisterContentScripts: (_f: unknown, cb?: () => void) => cb?.()
        }
      },
      {
        fetch: () =>
          Promise.resolve({
            json: () =>
              Promise.resolve({
                content_scripts: [
                  {matches: ['https://x.test/*'], js: ['content_scripts/c.js']}
                ]
              })
          })
      }
    )

    defined(installedListener, 'the installed listener')({reason: 'install'})
    await vi.advanceTimersByTimeAsync(250)
    expect(executed).toHaveLength(0)

    defined(installedListener, 'the installed listener')({reason: 'update'})
    await waitFor(
      () => executed.length > 0,
      'the heal after an update to inject'
    )

    expect(executed.map((o) => o.target.tabId)).toEqual([2, 3])
  })

  it('producer boot drops the dev registrations a previous generation left behind, and only those', async () => {
    const unregistered: string[][] = []
    const order: string[] = []
    setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`
        },
        storage: {
          local: {
            get: (key: string, cb: (res: Record<string, unknown>) => void) =>
              cb({[key]: Date.now()}),
            remove: (_key: string, cb?: () => void) => cb?.()
          }
        },
        tabs: {
          query: (_q: unknown, cb: (t: unknown[]) => void) =>
            cb([{id: 1, url: 'https://x.test/a'}])
        },
        scripting: {
          executeScript: (_o: unknown, cb?: () => void) => {
            order.push('execute')
            cb?.()
          },
          getRegisteredContentScripts: (cb: (s: unknown[]) => void) =>
            cb([
              {id: 'extjs-dev-cs-0'},
              {id: 'user-owned'},
              {id: 'extjs-dev-cs-1'}
            ]),
          registerContentScripts: (_s: unknown[], cb?: () => void) => cb?.(),
          unregisterContentScripts: (f: {ids: string[]}, cb?: () => void) => {
            order.push('unregister')
            unregistered.push(f.ids)
            cb?.()
          },
          updateContentScripts: (_s: unknown, cb?: () => void) => cb?.()
        }
      },
      {
        fetch: () =>
          Promise.resolve({
            json: () =>
              Promise.resolve({
                content_scripts: [
                  {matches: ['https://x.test/*'], js: ['content_scripts/c.js']}
                ]
              })
          })
      }
    )

    await waitFor(() => order.includes('execute'), 'the boot heal to inject')
    expect(unregistered).toEqual([['extjs-dev-cs-0', 'extjs-dev-cs-1']])
    expect(order).toEqual(['unregister', 'execute'])
  })

  it('producer boot drops a STALE pending-reinject flag without reinjecting', async () => {
    const removed: string[] = []
    const fetched: string[] = []
    setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`
        },
        storage: {
          local: {
            get: (key: string, cb: (res: Record<string, unknown>) => void) =>
              cb({[key]: Date.now() - 60_000}),
            remove: (key: string, cb?: () => void) => {
              removed.push(key)
              cb?.()
            }
          }
        },
        tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])},
        scripting: {}
      },
      {
        fetch: (url: string) => {
          fetched.push(String(url))

          return Promise.resolve({
            json: () => Promise.resolve({content_scripts: []})
          })
        }
      }
    )

    await vi.advanceTimersByTimeAsync(250)
    expect(removed).toEqual(['__extjsDevPendingReinject'])
    expect(fetched).toHaveLength(0)
  })

  it('reload broadcast (content-scripts): falls back to a full reload when chrome.scripting is unavailable', async () => {
    let runtimeReloaded = false
    const ws = setup({
      runtime: {
        reload: () => {
          runtimeReloaded = true
        }
      },
      tabs: {query: (_q: unknown, cb: (t: unknown[]) => void) => cb([])}
    })

    ws.triggerMessage({type: 'reload', reloadType: 'content-scripts'})

    await waitFor(() => runtimeReloaded, 'the full reload fallback to run')
    expect(runtimeReloaded).toBe(true)
  })

  it('reload broadcast (page): notify-only, no extension reload, no tab console line, no message to other extensions', async () => {
    const external: Array<{id: string; msg: unknown}> = []
    const execCalls: unknown[] = []
    let runtimeReloaded = false
    const ws = setup({
      runtime: {
        reload: () => {
          runtimeReloaded = true
        },
        sendMessage: (id: string, msg: unknown, cb?: () => void) => {
          external.push({id, msg})
          cb?.()
        },
        lastError: undefined
      },
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) =>
          cb([{id: 1, url: 'https://x.test/'}])
      },
      scripting: {
        executeScript: (opts: unknown, cb?: () => void) => {
          execCalls.push(opts)
          cb?.()
        }
      }
    })

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'page',
      label: 'sidebar page (src/sidebar/index.tsx)'
    })

    await vi.advanceTimersByTimeAsync(150)

    expect(runtimeReloaded).toBe(false)
    expect(execCalls).toHaveLength(0)
    // The reload state used to be pushed to the bundled companion; the
    // producer now talks to no other extension.
    expect(external).toHaveLength(0)
  })

  it('reload broadcast (content-scripts): messages no other extension after reinjection', async () => {
    const external: Array<{id: string; msg: unknown}> = []
    const queries: Array<{url?: unknown}> = []
    const diskManifest = {
      content_scripts: [
        {
          matches: ['https://x.test/*'],
          js: ['content_scripts/content-0.NEWHASH.js'],
          css: []
        }
      ]
    }
    const ws = setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`,
          sendMessage: (id: string, msg: unknown, cb?: () => void) => {
            external.push({id, msg})
            cb?.()
          },
          lastError: undefined
        },
        tabs: {
          query: (q: {url?: unknown}, cb: (t: unknown[]) => void) => {
            queries.push(q)
            cb([])
          }
        },
        scripting: {
          executeScript: (_o: unknown, cb?: () => void) => cb?.()
        }
      },
      {
        fetch: (_url: string) =>
          Promise.resolve({json: () => Promise.resolve(diskManifest)})
      }
    )

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'content-scripts',
      label: 'content_script (src/content/scripts.ts)'
    })

    await waitFor(
      () => queries.some((q) => q.url !== undefined),
      'the reinjection to look for matching tabs'
    )

    expect(external).toEqual([])
  })

  it('reload broadcast (content-scripts): honors include_globs and exclude_globs and registers no globbed copy', async () => {
    const executed: number[] = []
    const registered: Array<{id: string}> = []
    const diskManifest = {
      content_scripts: [
        {
          matches: ['https://*/*'],
          include_globs: ['https://x.test/keep*'],
          exclude_globs: ['*skip*'],
          js: ['content_scripts/content-0.NEWHASH.js']
        },
        {
          matches: ['https://plain.test/*'],
          js: ['content_scripts/content-1.NEWHASH.js']
        }
      ]
    }
    const tabs = [
      {id: 1, url: 'https://x.test/keep-me', status: 'complete'},
      {id: 2, url: 'https://x.test/keep-skip', status: 'complete'},
      {id: 3, url: 'https://y.test/other', status: 'complete'},
      {id: 4, url: 'https://x.test/k?ep', status: 'complete'}
    ]
    const ws = setup(
      {
        runtime: {
          getURL: (p: string) => `chrome-extension://abc/${p}`,
          sendMessage: () => {},
          lastError: undefined
        },
        tabs: {
          query: (q: {url?: string[]}, cb: (t: unknown[]) => void) => {
            const urls = q.url || []
            cb(urls.includes('https://plain.test/*') ? [] : tabs)
          }
        },
        scripting: {
          executeScript: (
            opts: {target: {tabId: number}; files?: string[]},
            cb?: () => void
          ) => {
            if (opts.files) executed.push(opts.target.tabId)

            cb?.()
          },
          registerContentScripts: (
            scripts: Array<{id: string}>,
            cb?: () => void
          ) => {
            registered.push(...scripts)
            cb?.()
          },
          getRegisteredContentScripts: (cb: (s: unknown[]) => void) => cb([]),
          updateContentScripts: (_s: unknown, cb?: () => void) => cb?.()
        }
      },
      {
        fetch: (_url: string) =>
          Promise.resolve({json: () => Promise.resolve(diskManifest)})
      }
    )

    ws.triggerMessage({
      type: 'reload',
      reloadType: 'content-scripts',
      label: 'content_script (src/content/scripts.ts)'
    })

    await waitFor(() => registered.length > 0, 'the plain entry to register')

    expect(executed).toEqual([1])
    expect(registered.map((script) => script.id)).toEqual(['extjs-dev-cs-1'])
  })

  it('inspect fits markup that grows under JSON escaping inside the transport cap', async () => {
    const html = `<p title="q">${'"'.repeat(262_144)}</p>`
    const ws = setup({
      scripting: {
        executeScript: () =>
          Promise.resolve([
            {
              result: {
                url: 'https://x.test/',
                title: 'X',
                summary: {extensionRootCount: 0},
                html: html.slice(0, 262_144),
                htmlTruncated: true
              }
            }
          ])
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'i-big',
      op: 'inspect',
      target: {context: 'content', tabId: 5},
      args: {include: ['html']}
    })

    await Promise.resolve()
    await Promise.resolve()
    const r = results(ws).find((f) => f.cmdId === 'i-big')

    expect(r?.ok).toBe(true)
    expect(r.value.__type).toBeUndefined()
    expect(typeof r.value.html).toBe('string')
    expect(r.value.html.length).toBeGreaterThan(0)
    expect(r.value.htmlTruncated).toBe(true)
    expect(html.startsWith(r.value.html)).toBe(true)
    expect(JSON.stringify(r.value).length).toBeLessThanOrEqual(256 * 1024)
  })

  it('inspect of a content tab extracts a DOM snapshot via chrome.scripting', async () => {
    const ws = setup({
      scripting: {
        executeScript: () =>
          Promise.resolve([
            {
              result: {
                url: 'https://x.test/',
                title: 'X',
                summary: {extensionRootCount: 1, openShadowRoots: 0}
              }
            }
          ])
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'i1',
      op: 'inspect',
      target: {context: 'content', tabId: 5},
      args: {include: ['summary']}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 'i1')).toMatchObject({
      ok: true,
      value: {url: 'https://x.test/', summary: {extensionRootCount: 1}}
    })
  })

  it('inspect content: a null snapshot reports TargetNotFound, not InspectError', async () => {
    const ws = setup({
      scripting: {executeScript: () => Promise.resolve([{result: null}])}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'i-null',
      op: 'inspect',
      target: {context: 'content', tabId: 9},
      args: {include: ['summary']}
    })

    await Promise.resolve()
    await Promise.resolve()
    const r = results(ws).find((f) => f.cmdId === 'i-null')
    expect(r).toMatchObject({ok: false, error: {name: 'TargetNotFound'}})
    expect(r.error.message).toContain('no injectable frame')
  })

  it('inspect content: a rejected injection reports TargetNotFound', async () => {
    const ws = setup({
      scripting: {
        executeScript: () => Promise.reject(new Error('No tab with id: 404.'))
      }
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 'i-gone',
      op: 'inspect',
      target: {context: 'content', tabId: 404},
      args: {include: ['summary']}
    })

    await Promise.resolve()
    await Promise.resolve()
    const r = results(ws).find((f) => f.cmdId === 'i-gone')
    expect(r).toMatchObject({ok: false, error: {name: 'TargetNotFound'}})
    expect(r.error.message).toContain('No tab with id: 404')
  })
})

describe('bridge producer runtime, storage on callback-only engines (#54)', () => {
  function setup(
    chromeApi: Record<string, unknown>,
    extra: Record<string, unknown> = {}
  ) {
    FakeWebSocket.instances = []
    const {fakeGlobal} = makeGlobal()
    fakeGlobal.chrome = chromeApi
    fakeGlobal.navigator = {userAgent: 'Firefox'}
    Object.assign(fakeGlobal, extra)
    run(
      buildBridgeProducerSource({
        controlPort: 9999,
        instanceId: 'inst-S',
        context: 'background'
      }),
      fakeGlobal
    )

    const ws = FakeWebSocket.instances[0]
    ws.triggerOpen()
    ws.sent = []

    return ws
  }

  const results = (ws: FakeWebSocket) =>
    ws.sent.map((s) => JSON.parse(s)).filter((f) => f.type === 'result')

  it('storage.set then storage.get round-trip via a callback-only stub', async () => {
    const store: Record<string, unknown> = {}
    const callbackOnly = {
      get: (key: string | null, cb?: (r: Record<string, unknown>) => void) => {
        if (typeof cb === 'function') {
          cb(key == null ? {...store} : {[key]: store[key]})
        }

        return undefined
      },
      set: (items: Record<string, unknown>, cb?: () => void) => {
        if (typeof cb === 'function') {
          Object.assign(store, items)
          cb()
        }

        return undefined
      }
    }
    const ws = setup({storage: {local: callbackOnly}, runtime: {}})

    ws.triggerMessage({
      type: 'command',
      cmdId: 's1',
      op: 'storage.set',
      target: {context: 'background'},
      args: {area: 'local', items: {hello: 'world'}}
    })

    await Promise.resolve()
    expect(store.hello).toBe('world')
    expect(results(ws).find((f) => f.cmdId === 's1')).toMatchObject({
      ok: true,
      value: {set: ['hello']}
    })

    ws.triggerMessage({
      type: 'command',
      cmdId: 's2',
      op: 'storage.get',
      target: {context: 'background'},
      args: {area: 'local', key: 'hello'}
    })

    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 's2')).toMatchObject({
      ok: true,
      value: {hello: 'world'}
    })
  })

  it('storage.clear works on a callback-only area', async () => {
    const store: Record<string, unknown> = {
      __extjsDevStaticBundles: {},
      x: 1
    }
    const callbackOnly = {
      get: (_key: string | null, cb?: (r: Record<string, unknown>) => void) => {
        if (typeof cb === 'function') cb({...store})

        return undefined
      },
      remove: (keys: string[], cb?: () => void) => {
        if (typeof cb === 'function') {
          for (const key of keys) delete store[key]
          cb()
        }

        return undefined
      }
    }
    const ws = setup({storage: {local: callbackOnly}, runtime: {}})

    ws.triggerMessage({
      type: 'command',
      cmdId: 'cc',
      op: 'storage.clear',
      target: {context: 'background'},
      args: {area: 'local'}
    })

    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 'cc')).toMatchObject({
      ok: true,
      value: {removed: ['x']}
    })

    expect(Object.keys(store)).toEqual(['__extjsDevStaticBundles'])
  })

  it('storage.get surfaces runtime.lastError as a StorageError on the callback path', async () => {
    const callbackOnly = {
      get: (_key: string | null, cb?: (r: unknown) => void) => {
        if (typeof cb === 'function') cb(undefined)

        return undefined
      }
    }
    const ws = setup({
      storage: {local: callbackOnly},
      runtime: {lastError: {message: 'quota exceeded'}}
    })
    ws.triggerMessage({
      type: 'command',
      cmdId: 's-err',
      op: 'storage.get',
      target: {context: 'background'},
      args: {area: 'local', key: 'k'}
    })

    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 's-err')).toMatchObject({
      ok: false,
      error: {name: 'StorageError'}
    })
  })

  it('prefers the promisified browser.* namespace when present (Firefox)', async () => {
    const store: Record<string, unknown> = {}
    let chromeGetCalls = 0
    const chromeArea = {
      get: (_k: string | null, cb?: (r: unknown) => void) => {
        chromeGetCalls++
        if (cb) cb({})

        return undefined
      }
    }
    const browserArea = {
      get: (key: string | null) =>
        Promise.resolve(key == null ? {...store} : {[key]: store[key]}),
      set: (items: Record<string, unknown>) => {
        Object.assign(store, items)

        return Promise.resolve()
      }
    }
    const ws = setup(
      {storage: {local: chromeArea}, runtime: {}},
      {browser: {storage: {local: browserArea}}}
    )
    chromeGetCalls = 0
    ws.triggerMessage({
      type: 'command',
      cmdId: 'b1',
      op: 'storage.set',
      target: {context: 'background'},
      args: {area: 'local', items: {a: 1}}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(store.a).toBe(1)
    ws.triggerMessage({
      type: 'command',
      cmdId: 'b2',
      op: 'storage.get',
      target: {context: 'background'},
      args: {area: 'local', key: 'a'}
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(results(ws).find((f) => f.cmdId === 'b2')).toMatchObject({
      ok: true,
      value: {a: 1}
    })

    expect(chromeGetCalls).toBe(0)
  })
})

describe('bridge producer runtime, uncaught error capture (#55)', () => {
  function setup(chromeApi: Record<string, unknown> = {}) {
    FakeWebSocket.instances = []
    const {fakeGlobal} = makeGlobal()
    fakeGlobal.chrome = chromeApi
    fakeGlobal.navigator = {userAgent: 'Chrome'}
    const handlers: Record<string, Array<(ev: unknown) => void>> = {}

    fakeGlobal.addEventListener = (type: string, fn: (ev: unknown) => void) => {
      ;(handlers[type] || (handlers[type] = [])).push(fn)
    }

    run(
      buildBridgeProducerSource({
        controlPort: 9999,
        instanceId: 'inst-U',
        context: 'background'
      }),
      fakeGlobal
    )

    const ws = FakeWebSocket.instances[0]
    ws.triggerOpen()
    ws.sent = []

    return {ws, handlers, fakeGlobal}
  }

  const errorLogs = (ws: FakeWebSocket) =>
    ws.sent
      .map((s) => JSON.parse(s))
      .filter((f) => f.type === 'log' && f.event.level === 'error')

  it('forwards an uncaught error event as a single level:error log', () => {
    const {ws, handlers} = setup()
    expect(handlers.error).toHaveLength(1)
    handlers.error[0]({
      error: new Error('boom in SW'),
      message: 'boom in SW',
      filename: 'background.js'
    })

    const logs = errorLogs(ws)
    expect(logs).toHaveLength(1)
    expect(logs[0].event).toMatchObject({
      level: 'error',
      context: 'background',
      runId: 'inst-U'
    })

    expect(logs[0].event.messageParts[0]).toContain('boom in SW')
  })

  it('forwards an unhandled promise rejection as a single level:error log', () => {
    const {ws, handlers} = setup()
    expect(handlers.unhandledrejection).toHaveLength(1)
    handlers.unhandledrejection[0]({reason: new Error('rejected!')})
    const logs = errorLogs(ws)
    expect(logs).toHaveLength(1)
    expect(logs[0].event.messageParts[0]).toContain(
      'Unhandled promise rejection'
    )

    expect(logs[0].event.messageParts[0]).toContain('rejected!')
  })

  it('does not double-emit a throw already logged via console.error', () => {
    const {ws, handlers, fakeGlobal} = setup()
    const err = new Error('logged then thrown')
    consoleOf(fakeGlobal).error(err)
    handlers.error[0]({error: err, message: err.message})
    const logs = errorLogs(ws)
    expect(logs).toHaveLength(1)
  })
})

describe('bridge relay runtime, uncaught error capture (#55)', () => {
  it('forwards a page/content uncaught error over the log port as level:error', () => {
    const sent: BridgeLogMessage[] = []
    const handlers: Record<string, Array<(ev: unknown) => void>> = {}
    const fakeGlobal: Record<string, unknown> = {
      console: {error: () => {}},
      location: {href: 'https://shop.example/checkout'},
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        ;(handlers[type] || (handlers[type] = [])).push(fn)
      },
      chrome: {
        runtime: {
          connect: () => ({
            postMessage: (msg: BridgeLogMessage) => sent.push(msg),
            onDisconnect: {addListener: () => {}}
          }),
          lastError: undefined
        }
      }
    }
    run(buildBridgeRelaySource({context: 'content'}), fakeGlobal)
    expect(handlers.error).toHaveLength(1)
    handlers.error[0]({
      error: new Error('page blew up'),
      message: 'page blew up',
      filename: 'https://shop.example/app.js'
    })

    expect(sent).toHaveLength(1)
    expect(sent[0].__extjsBridgeLog).toMatchObject({
      level: 'error',
      context: 'content'
    })

    expect(sent[0].__extjsBridgeLog.messageParts[0]).toContain('page blew up')
  })
})

describe('bridge producer runtime, parked errors (#375)', () => {
  function makeStore() {
    const data: Record<string, unknown> = {}
    const clone = (v: unknown) => JSON.parse(JSON.stringify(v))
    const area = {
      get: (key: string, cb: (res: Record<string, unknown>) => void) => {
        const res: Record<string, unknown> = {}
        if (key in data) res[key] = clone(data[key])

        cb(res)
      },
      set: (items: Record<string, unknown>, cb?: () => void) => {
        for (const key of Object.keys(items)) data[key] = clone(items[key])
        cb?.()
      },
      remove: (key: string, cb?: () => void) => {
        delete data[key]
        cb?.()
      }
    }

    return {data, area}
  }

  // One extension context: the producer installs, its socket exists but stays
  // closed until the test opens it, exactly like a background that throws
  // before the WebSocket handshake completes.
  function startContext(area: unknown, instanceId = 'inst-P') {
    const {fakeGlobal} = makeGlobal()
    const handlers: Record<string, Array<(ev: unknown) => void>> = {}

    fakeGlobal.addEventListener = (type: string, fn: (ev: unknown) => void) => {
      ;(handlers[type] || (handlers[type] = [])).push(fn)
    }

    fakeGlobal.chrome = {
      storage: {local: area},
      runtime: {lastError: undefined}
    }

    run(
      buildBridgeProducerSource({
        controlPort: 9500,
        instanceId,
        context: 'background'
      }),
      fakeGlobal
    )

    const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]

    return {ws, handlers}
  }

  const throwAt = (
    handlers: Record<string, Array<(ev: unknown) => void>>,
    message: string
  ) =>
    handlers.error[0]({
      error: new Error(message),
      message,
      filename: 'background/service_worker.js'
    })

  const parkedOf = (data: Record<string, unknown>) =>
    (data.__extjsPendingErrors as ParkedFrame[] | undefined) || []

  it('parks an uncaught error the closed socket could not send', () => {
    const {data, area} = makeStore()
    const {ws, handlers} = startContext(area)

    throwAt(handlers, 'boom at line one')

    expect(ws.sent).toHaveLength(0)
    const parked = parkedOf(data)
    expect(parked).toHaveLength(1)
    expect(parked[0]).toMatchObject({type: 'log'})
    expect(parked[0].event).toMatchObject({
      level: 'error',
      context: 'background',
      runId: 'inst-P'
    })

    expect(parked[0].event.messageParts[0]).toContain('boom at line one')
  })

  it('ships what a dead context parked once a later context connects', () => {
    const {data, area} = makeStore()
    const dead = startContext(area)
    throwAt(dead.handlers, 'boom at line one')
    const parkedTimestamp = parkedOf(data)[0].event.timestamp

    const live = startContext(area)
    live.ws.triggerOpen()

    const frames = live.ws.sent.map((s) => JSON.parse(s))
    expect(frames[0]).toMatchObject({type: 'hello', role: 'producer'})
    const logs = frames.filter((f) => f.type === 'log')
    expect(logs).toHaveLength(1)
    expect(logs[0].event.level).toBe('error')
    expect(logs[0].event.messageParts[0]).toContain('boom at line one')
    // The original moment, not the moment of the replay.
    expect(logs[0].event.timestamp).toBe(parkedTimestamp)
    // Read once: a second context must not report the same failure again.
    expect(data.__extjsPendingErrors).toBeUndefined()
  })

  it('reports its own parked error exactly once when it does connect', () => {
    const {data, area} = makeStore()
    const {ws, handlers} = startContext(area)
    throwAt(handlers, 'late but alive')

    ws.triggerOpen()

    const logs = ws.sent
      .map((s) => JSON.parse(s))
      .filter((f) => f.type === 'log')
    expect(logs).toHaveLength(1)
    expect(logs[0].event.messageParts[0]).toContain('late but alive')
    expect(data.__extjsPendingErrors).toBeUndefined()
  })

  it('drops an entry parked by another build', () => {
    const {data, area} = makeStore()
    const dead = startContext(area, 'inst-OLD')
    throwAt(dead.handlers, 'from a previous build')

    const live = startContext(area, 'inst-NEW')
    live.ws.triggerOpen()

    const logs = live.ws.sent
      .map((s) => JSON.parse(s))
      .filter((f) => f.type === 'log')
    expect(logs).toHaveLength(0)
    expect(data.__extjsPendingErrors).toBeUndefined()
  })

  it('drops an entry older than the replay window', () => {
    const {data, area} = makeStore()
    data.__extjsPendingErrors = [
      {
        type: 'log',
        event: {
          v: 1,
          id: 'stale-1',
          timestamp: Date.now() - 600000,
          level: 'error',
          context: 'background',
          messageParts: ['yesterday'],
          runId: 'inst-P'
        }
      }
    ]

    const live = startContext(area)
    live.ws.triggerOpen()

    const logs = live.ws.sent
      .map((s) => JSON.parse(s))
      .filter((f) => f.type === 'log')
    expect(logs).toHaveLength(0)
    expect(data.__extjsPendingErrors).toBeUndefined()
  })

  it('caps the parked list and keeps the newest errors', () => {
    const {data, area} = makeStore()
    const {handlers} = startContext(area)

    for (let i = 0; i < 105; i++) throwAt(handlers, `boom ${i}`)

    const parked = parkedOf(data)
    expect(parked).toHaveLength(100)
    expect(parked[0].event.messageParts[0]).toContain('boom 5')
    expect(parked[99].event.messageParts[0]).toContain('boom 104')
  })

  it('stays silent when the context has no extension storage', () => {
    const {fakeGlobal} = makeGlobal()
    const handlers: Record<string, Array<(ev: unknown) => void>> = {}

    fakeGlobal.addEventListener = (type: string, fn: (ev: unknown) => void) => {
      ;(handlers[type] || (handlers[type] = [])).push(fn)
    }

    run(
      buildBridgeProducerSource({
        controlPort: 9500,
        instanceId: 'inst-P',
        context: 'background'
      }),
      fakeGlobal
    )

    const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]

    expect(() => throwAt(handlers, 'no storage here')).not.toThrow()
    ws.triggerOpen()
    const logs = ws.sent
      .map((s) => JSON.parse(s))
      .filter((f) => f.type === 'log')
    expect(logs).toHaveLength(1)
  })
})
