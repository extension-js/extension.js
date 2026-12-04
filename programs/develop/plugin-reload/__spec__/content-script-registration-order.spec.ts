import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  DEV_CONTENT_SCRIPT_REGISTRY_ASSET,
  DEV_CONTENT_SCRIPTS_RUNTIME_SOURCE
} from '../reload-lib/dev-content-scripts'
import {buildDevProducerSource} from '../reload-lib/producer-reload'

interface Registration {
  id: string
  js?: string[]
}

// A registration API whose answers the test releases by hand, newest first,
// the way a busy browser can answer overlapping calls.
function heldRegistrations(registered: Registration[] = []) {
  const registrations = registered.map((r) => ({...r}))
  const held: Array<() => void> = []
  let reads = 0

  const apply = (list: Registration[]) => {
    for (const next of list) {
      const current = registrations.find((r) => r.id === next.id)
      if (current) Object.assign(current, next)
      else registrations.push({...next})
    }
  }

  return {
    registrations,
    held,
    reads: () => reads,
    // Answers every held call, the most recent one first, until none is left.
    async releaseNewestFirst() {
      for (let round = 0; round < 50; round++) {
        await new Promise((r) => setTimeout(r, 5))
        const answer = held.pop()
        if (answer) answer()
        else if (round > 5) return
      }
    },
    scripting: {
      getRegisteredContentScripts: (cb: (list: Registration[]) => void) => {
        reads++
        held.push(() => cb(registrations.map((r) => ({...r}))))
      },
      registerContentScripts: (list: Registration[], cb?: () => void) => {
        apply(list)
        cb?.()
      },
      updateContentScripts: (list: Registration[], cb?: () => void) => {
        apply(list)
        cb?.()
      },
      unregisterContentScripts: (_filter: unknown, cb?: () => void) => cb?.(),
      executeScript: (_o: unknown, cb?: (r: unknown[]) => void) => cb?.([]),
      insertCSS: (_o: unknown, cb?: () => void) => cb?.()
    }
  }
}

function registryNaming(file: string) {
  return {
    version: 1,
    entries: [
      {
        id: 'extjs-dev-cs-0',
        entry: 'content_scripts/content-0',
        matches: ['https://a.test/*'],
        js: [file],
        css: [],
        runAt: 'document_idle',
        allFrames: false,
        world: 'ISOLATED',
        stubOnly: false
      }
    ]
  }
}

interface DevContentScriptHooks {
  reload(entries: string[] | undefined, done: (handled: boolean) => void): void
}

function devRuntime(api: ReturnType<typeof heldRegistrations>) {
  const disk = {registry: registryNaming('content_scripts/content-0.v1.js')}
  const g: Record<string, unknown> = {
    chrome: {
      runtime: {
        getURL: (p: string) => `chrome-extension://abc/${p}`,
        reload: () => {},
        onMessage: {addListener: () => {}}
      },
      scripting: api.scripting,
      tabs: {
        query: (_q: unknown, cb: (t: unknown[]) => void) => cb([]),
        reload: () => {}
      }
    },
    console: {warn: () => {}},
    fetch: (url: string) => {
      const body = disk.registry

      return Promise.resolve({
        ok: url.endsWith(DEV_CONTENT_SCRIPT_REGISTRY_ASSET),
        json: () => Promise.resolve(body)
      })
    }
  }
  new Function('globalThis', DEV_CONTENT_SCRIPTS_RUNTIME_SOURCE)(g)

  return {
    disk,
    hooks: () => g.__extjsDevContentScripts as DevContentScriptHooks,
    write(file: string) {
      disk.registry = registryNaming(file)
    }
  }
}

describe('dev content script registrations that overlap', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('the newest registry is the one registered last when the browser answers out of order', async () => {
    const api = heldRegistrations()
    const w = devRuntime(api)
    await api.releaseNewestFirst()

    const handled: boolean[] = []
    w.write('content_scripts/content-0.v2.js')
    w.hooks().reload(undefined, (h) => handled.push(h))
    await new Promise((r) => setTimeout(r, 5))
    w.write('content_scripts/content-0.v3.js')
    w.hooks().reload(undefined, (h) => handled.push(h))
    await api.releaseNewestFirst()

    expect(api.registrations.map((r) => r.js)).toEqual([
      ['content_scripts/content-0.v3.js']
    ])

    expect(handled).toEqual([true, true])
  })

  it('reloads that arrive during a run share the one run that follows it, and each is answered', async () => {
    const api = heldRegistrations()
    const w = devRuntime(api)
    await api.releaseNewestFirst()
    const readsAtBoot = api.reads()

    const handled: string[] = []

    for (const version of ['v2', 'v3', 'v4', 'v5']) {
      w.write(`content_scripts/content-0.${version}.js`)
      w.hooks().reload(undefined, () => handled.push(version))
      await new Promise((r) => setTimeout(r, 5))
    }

    await api.releaseNewestFirst()

    expect(api.reads() - readsAtBoot).toBe(2)
    expect(handled).toEqual(['v2', 'v3', 'v4', 'v5'])
    expect(api.registrations[0].js).toEqual(['content_scripts/content-0.v5.js'])
  })

  it('a reload whose answer throws does not hold back the next one', async () => {
    const api = heldRegistrations()
    const w = devRuntime(api)
    await api.releaseNewestFirst()

    let later: boolean | undefined
    w.write('content_scripts/content-0.v2.js')
    w.hooks().reload(undefined, () => {
      throw new Error('the caller failed')
    })

    w.write('content_scripts/content-0.v3.js')
    w.hooks().reload(undefined, (h) => {
      later = h
    })

    await api.releaseNewestFirst()

    expect(later).toBe(true)
    expect(api.registrations[0].js).toEqual(['content_scripts/content-0.v3.js'])
  })

  it('a browser call that never answers reports the reload unhandled and lets the next one run', async () => {
    vi.useFakeTimers()
    const api = heldRegistrations()
    const w = devRuntime(api)
    await vi.advanceTimersByTimeAsync(10)
    api.held.pop()?.()
    await vi.advanceTimersByTimeAsync(10)

    const handled: boolean[] = []
    w.write('content_scripts/content-0.v2.js')
    w.hooks().reload(undefined, (h) => handled.push(h))
    await vi.advanceTimersByTimeAsync(10)
    // The browser drops this read and never answers it.
    api.held.pop()
    w.write('content_scripts/content-0.v3.js')
    w.hooks().reload(undefined, (h) => handled.push(h))
    await vi.advanceTimersByTimeAsync(6000)
    api.held.pop()?.()
    await vi.advanceTimersByTimeAsync(10)

    expect(handled).toEqual([false, true])
    expect(api.registrations[0].js).toEqual(['content_scripts/content-0.v3.js'])
  })
})

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: {data: string}) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }

  send() {}

  close() {
    this.onclose?.()
  }
}

const BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/'

function manifestNaming(file: string) {
  return {
    content_scripts: [{matches: ['https://a.test/*'], js: [file]}]
  }
}

// A background with no dev registry: an edit re-reads the manifest and
// registers its content scripts at the fresh files.
function producer(api: ReturnType<typeof heldRegistrations>) {
  const manifestReads: Array<(body: unknown) => void> = []
  const fakeGlobal: Record<string, unknown> = {
    WebSocket: FakeWebSocket,
    console: {
      log() {},
      info() {},
      warn() {},
      error() {},
      debug() {},
      trace() {}
    },
    chrome: {
      runtime: {
        lastError: undefined,
        reload: () => {},
        getURL: (file: string) => `${BASE}${file}`,
        getManifest: () => ({}),
        onMessage: {addListener: () => {}}
      },
      tabs: {
        query: (_q: unknown, cb: (list: unknown[]) => void) => cb([]),
        reload: () => {}
      },
      scripting: api.scripting,
      storage: {
        local: {
          get: (_key: string, cb: (res: Record<string, unknown>) => void) =>
            cb({}),
          set: (_items: unknown, cb?: () => void) => cb?.(),
          remove: (_key: string, cb?: () => void) => cb?.()
        }
      }
    },
    fetch: () =>
      new Promise((resolve) => {
        manifestReads.push((body) =>
          resolve({json: () => Promise.resolve(body)})
        )
      }),
    navigator: {userAgent: 'x'}
  }

  vi.stubGlobal('location', {protocol: 'chrome-extension:'})
  FakeWebSocket.instances = []
  new Function(
    'globalThis',
    buildDevProducerSource({
      session: {controlPort: 9999, instanceId: 'inst-O', connectableHost: ''},
      context: 'background'
    })
  )(fakeGlobal)

  const ws = FakeWebSocket.instances[0]
  ws.onopen?.()

  return {
    manifestReads,
    edit() {
      ws.onmessage?.({
        data: JSON.stringify({
          type: 'reload',
          reloadType: 'content-scripts',
          label: 'content script (content/scripts.js)'
        })
      })
    }
  }
}

describe('manifest content script registrations that overlap', () => {
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function drain(api: ReturnType<typeof heldRegistrations>) {
    for (let round = 0; round < 10; round++) {
      await vi.advanceTimersByTimeAsync(10)
      api.held.pop()?.()
    }
  }

  it('the newest files are the ones registered last when the browser answers out of order', async () => {
    const api = heldRegistrations()
    const p = producer(api)
    await vi.advanceTimersByTimeAsync(2000)
    p.manifestReads.length = 0
    api.held.length = 0

    p.edit()
    await vi.advanceTimersByTimeAsync(10)
    p.manifestReads.shift()?.(manifestNaming('content_scripts/content-0.v2.js'))
    await vi.advanceTimersByTimeAsync(10)
    p.edit()
    await vi.advanceTimersByTimeAsync(10)
    p.manifestReads.shift()?.(manifestNaming('content_scripts/content-0.v3.js'))
    await drain(api)

    expect(api.registrations.map((r) => r.js)).toEqual([
      ['content_scripts/content-0.v3.js']
    ])
  })

  it('a manifest read that a newer one overtook registers nothing', async () => {
    const api = heldRegistrations()
    const p = producer(api)
    await vi.advanceTimersByTimeAsync(2000)
    p.manifestReads.length = 0
    api.held.length = 0

    p.edit()
    p.edit()
    await vi.advanceTimersByTimeAsync(10)
    const [older, newer] = p.manifestReads
    newer(manifestNaming('content_scripts/content-0.v3.js'))
    await drain(api)
    older(manifestNaming('content_scripts/content-0.v2.js'))
    await drain(api)

    expect(api.registrations.map((r) => r.js)).toEqual([
      ['content_scripts/content-0.v3.js']
    ])
  })
})
