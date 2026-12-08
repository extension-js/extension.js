import {beforeEach, describe, expect, it} from 'vitest'
import {
  makeFakeIndexedDb,
  settleFakeIndexedDb
} from '../../../lib/__spec__/helpers/fake-indexeddb'
import {DEV_ENGINE_STORE_DATABASE} from '../../../lib/dev-engine-store'
import {
  buildBridgeProducerSource,
  buildBridgeRelaySource
} from '../producer-runtime'

// An extension that listens to storage.onChanged must not hear the dev
// runtime's own bookkeeping, and one console call is one record.

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: {data: string}) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.onclose?.()
  }
}

type Console = Record<string, (...args: unknown[]) => void>
type Listener = (...args: unknown[]) => void

function makeConsole(): Console {
  const console: Console = {}

  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
    console[level] = () => {}
  }

  return console
}

function makeStorageArea(data: Record<string, unknown> = {}) {
  const changed: string[][] = []
  const area = {
    get: (key: string | string[] | null, cb: (res: unknown) => void) => {
      const names =
        key == null ? Object.keys(data) : typeof key === 'string' ? [key] : key

      cb(
        Object.fromEntries(
          names.filter((k) => k in data).map((k) => [k, data[k]])
        )
      )
    },
    set: (items: Record<string, unknown>, cb?: () => void) => {
      changed.push(Object.keys(items))
      Object.assign(data, items)
      cb?.()
    },
    remove: (keys: string | string[], cb?: () => void) => {
      const names = (typeof keys === 'string' ? [keys] : keys).filter(
        (k) => k in data
      )

      if (names.length) changed.push(names)

      for (const name of names) delete data[name]
      cb?.()
    }
  }

  return {data, changed, area}
}

function startBackground(globals: Record<string, unknown>) {
  const console = makeConsole()
  const connectListeners: Listener[] = []
  const fakeGlobal: Record<string, unknown> = {
    WebSocket: FakeWebSocket,
    console,
    addEventListener: () => {},
    ...globals
  }
  const chrome = fakeGlobal.chrome as Record<string, unknown>

  chrome.runtime = {
    lastError: undefined,
    onConnect: {addListener: (fn: Listener) => connectListeners.push(fn)}
  }

  // eslint-disable-next-line no-new-func
  new Function(
    'globalThis',
    buildBridgeProducerSource({
      controlPort: 9500,
      instanceId: 'inst-S',
      context: 'background'
    })
  )(fakeGlobal)

  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]

  return {ws, console, connectListeners}
}

const framesOf = (ws: FakeWebSocket) => ws.sent.map((s) => JSON.parse(s))

describe('bridge producer runtime, records kept out of extension storage', () => {
  beforeEach(() => {
    FakeWebSocket.instances = []
  })

  it('parks lines in its own database and writes nothing to storage.local', async () => {
    const idb = makeFakeIndexedDb()
    const storage = makeStorageArea({own: 1})
    const globals = () => ({
      indexedDB: idb.indexedDB,
      location: {protocol: 'chrome-extension:'},
      chrome: {storage: {local: storage.area}}
    })

    const dead = startBackground(globals())
    await settleFakeIndexedDb()
    dead.console.log('wake 1: background running')
    dead.console.error('wake 1: failed')
    await settleFakeIndexedDb()

    expect(storage.changed).toEqual([])
    expect(storage.data).toEqual({own: 1})
    expect(
      (
        idb.recordsOf(DEV_ENGINE_STORE_DATABASE).__extjsPendingErrors as Array<{
          event: {messageParts: unknown[]}
        }>
      ).map((frame) => frame.event.messageParts[0])
    ).toEqual(['wake 1: background running', 'wake 1: failed'])

    const live = startBackground(globals())
    await settleFakeIndexedDb()
    live.ws.onopen?.()
    await settleFakeIndexedDb()

    expect(
      framesOf(live.ws)
        .filter((frame) => frame.type === 'log')
        .map((frame) => frame.event.messageParts[0])
    ).toEqual(['wake 1: background running', 'wake 1: failed'])

    expect(storage.changed).toEqual([])
    expect(idb.recordsOf(DEV_ENGINE_STORE_DATABASE)).toEqual({})
  })

  it('storage.clear keeps the dev runtime keys when the frame names a key', async () => {
    const storage = makeStorageArea({
      __extjsDevSheetOverrides: {a: 1},
      own: 1,
      other: 2
    })
    const {ws} = startBackground({chrome: {storage: {local: storage.area}}})
    ws.onopen?.()
    ws.sent = []

    ws.onmessage?.({
      data: JSON.stringify({
        type: 'command',
        cmdId: 'c1',
        op: 'storage.clear',
        target: {context: 'background'},
        args: {area: 'local', key: 'own'}
      })
    })

    await settleFakeIndexedDb()

    expect(framesOf(ws).find((frame) => frame.cmdId === 'c1')).toMatchObject({
      ok: true,
      value: {removed: ['own', 'other']}
    })

    expect(storage.data).toEqual({__extjsDevSheetOverrides: {a: 1}})
  })

  it('gives a relayed line the id its page gave it, on every delivery', () => {
    const {ws, connectListeners} = startBackground({
      chrome: {storage: {local: makeStorageArea().area}}
    })
    ws.onopen?.()
    ws.sent = []

    const messageListeners: Listener[] = []
    connectListeners[0]({
      name: '__extjs-bridge-log__',
      sender: {tab: {id: 4}, frameId: 0},
      onMessage: {addListener: (fn: Listener) => messageListeners.push(fn)}
    })

    const line = {
      level: 'log',
      context: 'popup',
      messageParts: ['hi'],
      lid: 'doc1-1'
    }
    messageListeners[0]({__extjsBridgeLog: line})
    messageListeners[0]({__extjsBridgeLog: line})
    messageListeners[0]({
      __extjsBridgeLog: {
        level: 'log',
        context: 'popup',
        messageParts: ['old relay']
      }
    })

    const ids = framesOf(ws)
      .filter((frame) => frame.type === 'log')
      .map((frame) => frame.event.id)

    expect(ids.slice(0, 2)).toEqual(['rdoc1-1', 'rdoc1-1'])
    expect(ids[2]).not.toBe('rdoc1-1')
    expect(ids[2]).toBeTruthy()
  })

  it('stamps each console call of a page with an id of its own', () => {
    const posted: Array<{__extjsBridgeLog: {lid: string}}> = []
    const console = makeConsole()
    const fakeGlobal = {
      console,
      addEventListener: () => {},
      location: {href: 'chrome-extension://abc/action/index.html'},
      chrome: {
        runtime: {
          connect: () => ({
            onDisconnect: {addListener: () => {}},
            postMessage: (msg: {__extjsBridgeLog: {lid: string}}) =>
              posted.push(msg)
          }),
          sendMessage: () => {},
          onMessage: {addListener: () => {}}
        }
      }
    }

    // eslint-disable-next-line no-new-func
    new Function('globalThis', buildBridgeRelaySource({context: 'popup'}))(
      fakeGlobal
    )

    console.log('one')
    console.log('two')

    const ids = posted.map((msg) => msg.__extjsBridgeLog.lid)

    expect(ids).toHaveLength(2)
    expect(ids[0]).toMatch(/-1$/)
    expect(ids[1]).toMatch(/-2$/)
    expect(ids[0].split('-')[0]).toBe(ids[1].split('-')[0])
  })
})
