import EventEmitter from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {MAX_RESULT_BYTES} from '../../browsers-lib/eval-result-cap'
import {
  bigintForm,
  documentNotOpenMessage,
  evaluateExtensionDocument,
  evaluateThroughWatcher,
  extensionDocumentPagePath,
  inspectSnapshotExpression,
  installedBackgroundPagePath,
  isExtensionDocumentContext,
  POLL_EXPRESSION,
  pickDocumentFrame,
  readSettledSlot,
  startExpression,
  surfaceManifestKeys,
  surfaceNotDeclaredHint,
  surfaceNotDeclaredOutcome
} from '../../run-firefox/rdp/evaluate-extension-document'
import {MessagingClient} from '../../run-firefox/rdp/remote-firefox/messaging-client'

const ADDON_ID = 'repro@extension.js'
const UUID = 'moz-extension://6ce00885-f57b-408f-9c84-c69710a93bc1'

const BACKGROUND_FRAME = {
  url: `${UUID}/_generated_background_page.html`,
  consoleActor: 'console-background',
  isFallbackExtensionDocument: false
}

const BACKGROUND_PAGE_FRAME = {
  url: `${UUID}/background/index.html`,
  consoleActor: 'console-background-page',
  isFallbackExtensionDocument: false
}

const NEWTAB_FRAME = {
  url: `${UUID}/chrome_url_overrides/newtab.html`,
  consoleActor: 'console-newtab',
  isFallbackExtensionDocument: false
}

const FALLBACK_FRAME = {
  url: `resource://devtools-webextension-fallback/webextension-fallback.html#${ADDON_ID}`,
  consoleActor: 'console-fallback',
  isFallbackExtensionDocument: true
}

interface FakeClientOptions {
  addons?: Array<{actor?: unknown; id?: unknown}>
  watcher?: {actor?: unknown}
  frames?: Array<Record<string, unknown>>
  evaluate?: (consoleActor: string, expression: string) => Promise<unknown>
}

class FakeRdpClient extends EventEmitter {
  requests: Array<Record<string, unknown>> = []
  evaluated: Array<{consoleActor: string; expression: string}> = []
  private options: FakeClientOptions

  constructor(options: FakeClientOptions = {}) {
    super()
    this.options = options
  }

  async request(payload: Record<string, unknown>): Promise<unknown> {
    this.requests.push(payload)

    if (payload.type === 'listAddons') {
      return {
        addons: this.options.addons ?? [{actor: 'addon-actor', id: ADDON_ID}]
      }
    }

    if (payload.type === 'listTabs') {
      return {tabs: (this.options as {tabs?: unknown[]}).tabs ?? []}
    }

    if (payload.type === 'getWatcher') {
      return this.options.watcher ?? {actor: 'watcher-actor'}
    }

    if (payload.type === 'watchTargets') {
      for (const target of this.options.frames ?? []) {
        this.emit('message', {type: 'target-available-form', target})
      }

      return {from: 'watcher-actor'}
    }

    return {}
  }

  async evaluate(consoleActor: string, expression: string): Promise<unknown> {
    this.evaluated.push({consoleActor, expression})

    if (this.options.evaluate) {
      return await this.options.evaluate(consoleActor, expression)
    }

    return expression === POLL_EXPRESSION
      ? JSON.stringify({state: 'value', json: '2'})
      : 'started'
  }
}

const run = (client: FakeRdpClient, overrides: Record<string, unknown> = {}) =>
  evaluateThroughWatcher({
    client: client as never,
    extensionId: ADDON_ID,
    context: 'background',
    expression: '1 + 1',
    timeoutMs: 500,
    ...overrides
  })

describe('the Gecko extension-document evaluator', () => {
  it('drives the same surface the real RDP client exposes', () => {
    const real = MessagingClient.prototype as unknown as Record<string, unknown>

    for (const member of ['request', 'evaluate', 'connect', 'disconnect']) {
      expect(
        typeof real[member],
        `MessagingClient lost ${member}, the fake is stale`
      ).toBe('function')
    }

    expect(new FakeRdpClient()).toBeInstanceOf(EventEmitter)
    expect(MessagingClient.prototype).toBeInstanceOf(EventEmitter)
  })

  it('names every extension-document context and no tab context', () => {
    for (const context of [
      'background',
      'popup',
      'options',
      'sidebar',
      'devtools',
      'newtab',
      'history',
      'bookmarks'
    ]) {
      expect(isExtensionDocumentContext(context), context).toBe(true)
    }

    expect(isExtensionDocumentContext('content')).toBe(false)
    expect(isExtensionDocumentContext('page')).toBe(false)
  })

  it('reads each surface page out of the emitted manifest', () => {
    const manifest = {
      action: {default_popup: 'action/index.html'},
      options_ui: {page: 'options/index.html'},
      sidebar_action: {default_panel: './sidebar/index.html'},
      devtools_page: 'devtools/index.html',
      chrome_url_overrides: {
        newtab: 'chrome_url_overrides/newtab.html',
        history: 'chrome_url_overrides/history.html'
      }
    }

    expect(extensionDocumentPagePath(manifest, 'popup')).toBe(
      'action/index.html'
    )

    expect(extensionDocumentPagePath(manifest, 'options')).toBe(
      'options/index.html'
    )

    expect(extensionDocumentPagePath(manifest, 'sidebar')).toBe(
      'sidebar/index.html'
    )

    expect(extensionDocumentPagePath(manifest, 'devtools')).toBe(
      'devtools/index.html'
    )

    expect(extensionDocumentPagePath(manifest, 'newtab')).toBe(
      'chrome_url_overrides/newtab.html'
    )

    expect(extensionDocumentPagePath(manifest, 'bookmarks')).toBeUndefined()
    expect(extensionDocumentPagePath(manifest, 'background')).toBeUndefined()
  })

  it('reads a vendor-prefixed key and the MV2 spellings', () => {
    expect(
      extensionDocumentPagePath(
        {'gecko:browser_action': {default_popup: 'popup.html'}},
        'popup'
      )
    ).toBe('popup.html')

    expect(
      extensionDocumentPagePath({options_page: '/options.html'}, 'options')
    ).toBe('options.html')
  })

  // A tab on the popup page came first in the list and took the eval, so
  // the expression ran in the tab copy while the toolbar popup was open.
  describe('the popup page open in a tab next to the toolbar popup', () => {
    const TAB_COPY = {
      url: `${UUID}/popup/index.html`,
      consoleActor: 'console-tab-copy',
      browsingContextID: 40
    }
    const TOOLBAR_POPUP = {
      url: `${UUID}/popup/index.html`,
      consoleActor: 'console-toolbar-popup',
      browsingContextID: 52
    }
    const tabs = [{actor: 'tab-1', url: TAB_COPY.url, browsingContextID: 40}]

    it('picks the document that lives in no tab', () => {
      expect(
        pickDocumentFrame(
          [TAB_COPY, TOOLBAR_POPUP],
          'popup',
          'popup/index.html',
          new Set([40])
        )
      ).toBe('console-toolbar-popup')
    })

    it('evaluates once, in the toolbar popup, and names it', async () => {
      const client = new FakeRdpClient({
        frames: [TAB_COPY, TOOLBAR_POPUP],
        tabs
      } as never)

      const outcome = await run(client, {
        context: 'popup',
        pagePath: 'popup/index.html'
      })

      expect(outcome).toMatchObject({
        ok: true,
        document: {kind: 'popup', url: TOOLBAR_POPUP.url}
      })

      expect(
        new Set(client.evaluated.map((call) => call.consoleActor))
      ).toEqual(new Set(['console-toolbar-popup']))
    })

    it('with only the tab copy open, evaluates there and says it is a tab', async () => {
      const client = new FakeRdpClient({frames: [TAB_COPY], tabs} as never)

      expect(
        await run(client, {context: 'popup', pagePath: 'popup/index.html'})
      ).toMatchObject({ok: true, document: {kind: 'tab', url: TAB_COPY.url}})
    })
  })

  it('picks the background document and skips the devtools fallback', () => {
    expect(
      pickDocumentFrame([FALLBACK_FRAME, BACKGROUND_FRAME], 'background')
    ).toBe('console-background')

    expect(pickDocumentFrame([FALLBACK_FRAME], 'background')).toBeUndefined()

    expect(
      pickDocumentFrame(
        [{url: `${UUID}/background.html`, consoleActor: 'mv2'}],
        'background'
      )
    ).toBe('mv2')
  })

  it('reads the background page out of the manifest and nothing for scripts', () => {
    expect(
      extensionDocumentPagePath(
        {background: {page: './background/index.html'}},
        'background'
      )
    ).toBe('background/index.html')

    expect(
      extensionDocumentPagePath(
        {'firefox:background': {page: 'bg/index.html'}},
        'background'
      )
    ).toBe('bg/index.html')

    expect(
      extensionDocumentPagePath(
        {background: {scripts: ['background/scripts.js']}},
        'background'
      )
    ).toBeUndefined()

    expect(
      extensionDocumentPagePath(
        {
          background: {
            service_worker: 'background/service_worker.js',
            scripts: ['background/scripts.js']
          }
        },
        'background'
      )
    ).toBeUndefined()
  })

  it('picks a background page by the path the manifest names', () => {
    expect(
      pickDocumentFrame(
        [FALLBACK_FRAME, NEWTAB_FRAME, BACKGROUND_PAGE_FRAME],
        'background',
        'background/index.html'
      )
    ).toBe('console-background-page')

    expect(
      pickDocumentFrame(
        [{url: `${UUID}/bg/main.html?x=1#y`, consoleActor: 'named'}],
        'background',
        'bg/main.html'
      )
    ).toBe('named')

    expect(
      pickDocumentFrame([BACKGROUND_PAGE_FRAME], 'background')
    ).toBeUndefined()

    expect(
      pickDocumentFrame(
        [{url: `${UUID}/options/index.html`, consoleActor: 'options'}],
        'background',
        'background/index.html'
      )
    ).toBeUndefined()
  })

  it('still picks the generated background document when a page is named', () => {
    expect(
      pickDocumentFrame(
        [FALLBACK_FRAME, BACKGROUND_FRAME],
        'background',
        'background/index.html'
      )
    ).toBe('console-background')
  })

  it('reads the background page of an installed add-on folder', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-bg-page-'))

    try {
      expect(installedBackgroundPagePath(folder)).toBeUndefined()

      fs.writeFileSync(
        path.join(folder, 'manifest.json'),
        JSON.stringify({background: {page: 'background/index.html'}})
      )

      expect(installedBackgroundPagePath(folder)).toBe('background/index.html')

      fs.writeFileSync(
        path.join(folder, 'manifest.json'),
        JSON.stringify({background: {scripts: ['background/scripts.js']}})
      )

      expect(installedBackgroundPagePath(folder)).toBeUndefined()
      expect(installedBackgroundPagePath(undefined)).toBeUndefined()
    } finally {
      fs.rmSync(folder, {recursive: true, force: true})
    }
  })

  it('matches a surface document by its page path, query and hash aside', () => {
    expect(
      pickDocumentFrame(
        [BACKGROUND_FRAME, NEWTAB_FRAME],
        'newtab',
        'chrome_url_overrides/newtab.html'
      )
    ).toBe('console-newtab')

    expect(
      pickDocumentFrame(
        [{url: `${UUID}/options/index.html?x=1#y`, consoleActor: 'opt'}],
        'options',
        'options/index.html'
      )
    ).toBe('opt')

    expect(
      pickDocumentFrame([NEWTAB_FRAME], 'options', 'options/index.html')
    ).toBeUndefined()

    expect(pickDocumentFrame([NEWTAB_FRAME], 'options')).toBeUndefined()
  })

  it('never takes a page path as a suffix of a longer name', () => {
    expect(
      pickDocumentFrame(
        [{url: `${UUID}/not-options/index.html`, consoleActor: 'other'}],
        'options',
        'options/index.html'
      )
    ).toBeUndefined()
  })

  it('reads a settled slot into a value, an undefined, or a throw', () => {
    expect(
      readSettledSlot(JSON.stringify({state: 'value', json: '2'}))
    ).toEqual({ok: true, value: 2})

    expect(
      readSettledSlot(JSON.stringify({state: 'value', json: '{"a":[1,2]}'}))
    ).toEqual({ok: true, value: {a: [1, 2]}})

    expect(readSettledSlot(JSON.stringify({state: 'value'}))).toEqual({
      ok: true,
      value: undefined
    })

    expect(
      readSettledSlot(
        JSON.stringify({state: 'throw', message: 'x is not defined'})
      )
    ).toEqual({
      ok: false,
      error: {
        name: 'EvalError',
        message: 'x is not defined',
        engine: 'firefox'
      }
    })

    expect(readSettledSlot(JSON.stringify({state: 'pending'}))).toBeUndefined()
    expect(readSettledSlot('null')).toBeUndefined()
    expect(readSettledSlot('not json')).toBeUndefined()
    expect(readSettledSlot(2)).toBeUndefined()
  })

  it('wraps the expression so a promise is awaited and the value is JSON', () => {
    const source = startExpression('browser.runtime.getPlatformInfo()')

    expect(source).toContain(
      'Promise.resolve((browser.runtime.getPlatformInfo()))'
    )

    expect(source).toContain('JSON.stringify(value)')
    expect(POLL_EXPRESSION).toContain('JSON.stringify(slot)')
    expect(POLL_EXPRESSION).toContain('delete globalThis.__extjsRdpEval')
  })

  // JSON.stringify throws on a cycle, and the fallback answered the string
  // "[object Object]" with exit 0. Each repeat of an ancestor is null instead.
  it('encodes a circular value with the cycle nulled, never as a string', async () => {
    const context = vm.createContext({})

    const settle = async (expression: string) => {
      vm.runInContext(startExpression(expression), context)
      await new Promise((resolve) => setTimeout(resolve, 0))

      return readSettledSlot(vm.runInContext(POLL_EXPRESSION, context))
    }

    expect(
      await settle('(() => { const o = {a: 1}; o.self = o; return o })()')
    ).toEqual({ok: true, value: {a: 1, self: null}})

    expect(
      await settle(
        '(() => { const s = {x: 1}; const o = {p: s, q: s, list: []}; o.list.push(o); return o })()'
      )
    ).toEqual({ok: true, value: {p: {x: 1}, q: {x: 1}, list: [null]}})
  })

  // JSON.stringify throws on a BigInt too, and that fallback answered "10"
  // for 10n, "1" for [1n] and "[object Object]" for {a: 10n}.
  it('encodes a BigInt as a tagged object that keeps every digit', async () => {
    const context = vm.createContext({})

    const settle = async (expression: string) => {
      vm.runInContext(startExpression(expression), context)
      await new Promise((resolve) => setTimeout(resolve, 0))

      return readSettledSlot(vm.runInContext(POLL_EXPRESSION, context))
    }

    expect(await settle('10n')).toEqual({
      ok: true,
      value: {__type: 'bigint', value: '10'}
    })

    expect(await settle('({a: 10n})')).toEqual({
      ok: true,
      value: {a: {__type: 'bigint', value: '10'}}
    })

    expect(await settle('[1n]')).toEqual({
      ok: true,
      value: [{__type: 'bigint', value: '1'}]
    })

    expect(await settle('2n ** 70n')).toEqual({
      ok: true,
      value: {__type: 'bigint', value: '1180591620717411303424'}
    })

    expect(await settle('-5n')).toEqual({
      ok: true,
      value: {__type: 'bigint', value: '-5'}
    })

    expect(bigintForm('10')).toEqual({__type: 'bigint', value: '10'})
  })

  // The cycle walk tracks ancestors by the object each key sits on, and the
  // tagged object is one more of those, so a cycle after it is still nulled.
  it('nulls a cycle that follows a BigInt in the same value', async () => {
    const context = vm.createContext({})

    vm.runInContext(
      startExpression(
        '(() => { const o = {a: 1n, list: [2n, "x"], u: undefined}; o.self = o; o.list.push(o); return o })()'
      ),
      context
    )

    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(readSettledSlot(vm.runInContext(POLL_EXPRESSION, context))).toEqual({
      ok: true,
      value: {
        a: {__type: 'bigint', value: '1'},
        list: [{__type: 'bigint', value: '2'}, 'x', null],
        self: null
      }
    })
  })

  it('names the manifest key of a surface the manifest never declares', () => {
    expect(surfaceNotDeclaredOutcome('sidebar')).toEqual({
      ok: false,
      error: {
        name: 'Unsupported',
        code: 'surface_not_declared',
        message:
          'the manifest declares no sidebar page: it has no side_panel.default_path or sidebar_action.default_panel',
        engine: 'firefox'
      }
    })

    expect(surfaceManifestKeys('popup')).toContain('action.default_popup')
    expect(surfaceManifestKeys('options')).toBe(
      'options_ui.page or options_page'
    )

    expect(surfaceManifestKeys('devtools')).toBe('devtools_page')
    expect(surfaceManifestKeys('newtab')).toBe('chrome_url_overrides.newtab')
    expect(surfaceNotDeclaredHint('newtab', 'inspect')).toBe(
      'Add chrome_url_overrides.newtab to manifest.json and point it at the page, then run extension inspect --context newtab again.'
    )

    expect(
      extensionDocumentPagePath(
        {page_action: {default_popup: 'popup.html'}},
        'popup'
      )
    ).toBe('popup.html')
  })

  it('evaluates in the background document through the watcher', async () => {
    const client = new FakeRdpClient({frames: [BACKGROUND_FRAME]})
    const outcome = await run(client)

    expect(outcome).toMatchObject({ok: true, value: 2})
    expect(client.evaluated[0].consoleActor).toBe('console-background')
    expect(client.evaluated[0].expression).toContain('Promise.resolve((1 + 1))')
    expect(client.requests.map((r) => r.type)).toEqual([
      'listAddons',
      'getWatcher',
      'watchTargets',
      'unwatchTargets'
    ])
  })

  it('evaluates in a background page the manifest names', async () => {
    const client = new FakeRdpClient({
      frames: [FALLBACK_FRAME, BACKGROUND_PAGE_FRAME]
    })

    expect(
      await run(client, {pagePath: 'background/index.html'})
    ).toMatchObject({
      ok: true,
      value: 2
    })

    expect(client.evaluated[0].consoleActor).toBe('console-background-page')
  })

  it('evaluates in an open surface document by its page path', async () => {
    const client = new FakeRdpClient({
      frames: [BACKGROUND_FRAME, NEWTAB_FRAME],
      evaluate: async (_actor, expression) =>
        expression === POLL_EXPRESSION
          ? JSON.stringify({state: 'value', json: '"newtab-alive"'})
          : 'started'
    })

    const outcome = await run(client, {
      context: 'newtab',
      pagePath: 'chrome_url_overrides/newtab.html'
    })

    expect(outcome).toMatchObject({ok: true, value: 'newtab-alive'})
    expect(client.evaluated[0].consoleActor).toBe('console-newtab')
  })

  it('reports a throw inside the document as a guest error, not a refusal', async () => {
    const client = new FakeRdpClient({
      frames: [BACKGROUND_FRAME],
      evaluate: async (_actor, expression) =>
        expression === POLL_EXPRESSION
          ? JSON.stringify({state: 'throw', message: 'nope is not defined'})
          : 'started'
    })

    expect(await run(client)).toEqual({
      ok: false,
      error: {
        name: 'EvalError',
        message: 'nope is not defined',
        engine: 'firefox'
      }
    })
  })

  it('refuses when Firefox does not list the add-on', async () => {
    const client = new FakeRdpClient({addons: []})
    const outcome = await run(client)

    expect(outcome).toMatchObject({
      ok: false,
      error: {name: 'TargetNotFound'}
    })

    expect((outcome as {error: {message: string}}).error.message).toContain(
      ADDON_ID
    )
  })

  it('refuses when the build exposes no watcher actor', async () => {
    const client = new FakeRdpClient({watcher: {}})

    expect(await run(client)).toMatchObject({
      ok: false,
      error: {name: 'Unsupported'}
    })
  })

  it('refuses a document that is not open and names how to open it', async () => {
    const client = new FakeRdpClient({frames: [BACKGROUND_FRAME]})
    const outcome = await run(client, {
      context: 'options',
      pagePath: 'options/index.html'
    })

    expect(outcome).toMatchObject({ok: false, error: {name: 'TargetNotFound'}})
    expect((outcome as {error: {message: string}}).error.message).toContain(
      'extension open options'
    )
  })

  it('names DevTools, not extension open, for a closed devtools page', () => {
    const message = documentNotOpenMessage('devtools')

    expect(message).toContain('Open DevTools on a tab first')
    expect(message).toContain('--devtools added to EXTENSION_BROWSER_FLAGS')
    expect(message).not.toContain('extension open devtools')
    expect(documentNotOpenMessage('newtab')).not.toContain('extension open')
    expect(documentNotOpenMessage('popup')).toContain('extension open popup')
  })

  it('names the sidebar button, not extension open, for a closed sidebar', () => {
    const message = documentNotOpenMessage('sidebar')

    expect(message).toContain('the sidebar document is not open')
    expect(message).toContain('View > Sidebar')
    expect(message).not.toContain('extension open')
  })

  it('reports a slot that never settles as a timeout', async () => {
    const client = new FakeRdpClient({
      frames: [BACKGROUND_FRAME],
      evaluate: async (_actor, expression) =>
        expression === POLL_EXPRESSION
          ? JSON.stringify({state: 'pending'})
          : 'started'
    })

    const outcome = await run(client, {timeoutMs: 150})

    expect(outcome).toMatchObject({ok: false, error: {name: 'Timeout'}})
  })

  // The transport waits its own 30 s for a greeting. A command promised an
  // answer inside --timeout must not sit on a port that accepts and says
  // nothing, or on one that answers with something other than RDP.
  for (const [label, greet] of [
    ['never greets', (_socket: net.Socket) => {}],
    ['answers junk', (socket: net.Socket) => socket.write('not-rdp\n')]
  ] as const) {
    it(`reports a debugger port that ${label} as a timeout inside --timeout`, async () => {
      const sockets: net.Socket[] = []
      const server = net.createServer((socket) => {
        sockets.push(socket)
        greet(socket)
      })

      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
      )

      const port = (server.address() as net.AddressInfo).port

      try {
        const started = Date.now()
        const outcome = await evaluateExtensionDocument({
          rdpPort: port,
          extensionId: ADDON_ID,
          context: 'background',
          expression: '1 + 1',
          timeoutMs: 300
        })
        const elapsed = Date.now() - started

        expect(outcome).toMatchObject({
          ok: false,
          error: {
            name: 'Timeout',
            message: expect.stringContaining('within 300ms')
          }
        })

        expect(elapsed).toBeLessThan(5000)
      } finally {
        for (const socket of sockets) socket.destroy()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    })
  }

  // After the greeting each request has a 30 s clock of its own. A debugger
  // that greets and then stalls has to be named inside --timeout all the same.
  for (const [label, answers, request, actor] of [
    ['goes silent after the greeting', {}, 'listAddons', 'root'],
    [
      'lists the add-on and then goes silent',
      {listAddons: {addons: [{id: ADDON_ID, actor: 'addon7'}]}},
      'getWatcher',
      'addon7'
    ]
  ] as const) {
    it(`names the stalled request when the debugger ${label}`, async () => {
      const sockets: net.Socket[] = []

      const frame = (packet: unknown) => {
        const body = JSON.stringify(packet)

        return `${Buffer.byteLength(body)}:${body}`
      }

      const server = net.createServer((socket) => {
        sockets.push(socket)
        socket.write(
          frame({from: 'root', applicationType: 'browser', traits: {}})
        )

        socket.on('data', (chunk) => {
          const text = chunk.toString()
          const asked = JSON.parse(text.slice(text.indexOf(':') + 1)) as {
            to: string
            type: keyof typeof answers
          }
          const answer = answers[asked.type]

          if (answer) socket.write(frame({from: asked.to, ...answer}))
        })
      })

      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
      )

      const port = (server.address() as net.AddressInfo).port

      try {
        const started = Date.now()
        const outcome = await evaluateExtensionDocument({
          rdpPort: port,
          extensionId: ADDON_ID,
          context: 'background',
          expression: '1 + 1',
          timeoutMs: 400
        })
        const elapsed = Date.now() - started

        expect(outcome).toMatchObject({
          ok: false,
          error: {
            name: 'Timeout',
            message: `the Firefox debugger on port ${port} did not answer the "${request}" request to the actor "${actor}" within 400ms`
          }
        })

        expect(elapsed).toBeLessThan(3000)
      } finally {
        for (const socket of sockets) socket.destroy()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    })
  }
})

describe('the inspect snapshot built in the document', () => {
  function snapshotOf(markup: string, include: string[], maxBytes: number) {
    const none = {length: 0}
    const document = {
      title: 'big',
      documentElement: {outerHTML: markup},
      body: {children: none},
      querySelectorAll: () => none
    }

    return vm.runInNewContext(inspectSnapshotExpression(include, maxBytes), {
      document,
      location: {href: 'chrome-extension://id/sidebar/index.html'}
    }) as {
      html?: string
      htmlTruncated?: boolean
      summary: {htmlLength: number}
    }
  }

  // Quotes and newlines double under JSON escaping, like a page of style tags.
  const MARKUP = '<style>a{content:"x"}\n</style>'.repeat(12000)

  it('cuts html past the result cap to fit instead of losing all of it', () => {
    const snap = snapshotOf(MARKUP, ['html'], Number.NaN)

    expect(MARKUP.length).toBeGreaterThan(MAX_RESULT_BYTES)
    expect(JSON.stringify(snap).length).toBeLessThanOrEqual(MAX_RESULT_BYTES)
    expect(snap.htmlTruncated).toBe(true)
    expect(snap.html?.length).toBeGreaterThan(MAX_RESULT_BYTES / 2)
    expect(MARKUP.startsWith(String(snap.html))).toBe(true)
    expect(snap.summary.htmlLength).toBe(MARKUP.length)
  })

  it('fits the same way under a cap the transport cannot carry', () => {
    const snap = snapshotOf(MARKUP, ['html'], 2000000)

    expect(JSON.stringify(snap).length).toBeLessThanOrEqual(MAX_RESULT_BYTES)
    expect(snap.html?.length).toBeGreaterThan(MAX_RESULT_BYTES / 2)
  })

  it('leaves a small page and a smaller cap alone', () => {
    expect(snapshotOf('<html></html>', ['html'], Number.NaN)).toMatchObject({
      html: '<html></html>'
    })

    expect(
      snapshotOf('<html></html>', ['html'], Number.NaN).htmlTruncated
    ).toBeUndefined()

    expect(snapshotOf(MARKUP, ['html'], 1000).html).toHaveLength(1000)
    expect(snapshotOf(MARKUP, ['summary'], Number.NaN).html).toBeUndefined()
  })

  function outlined(include: string[], outlineExpression?: string) {
    const none = {length: 0}

    return vm.runInNewContext(
      inspectSnapshotExpression(include, Number.NaN, outlineExpression),
      {
        document: {
          title: 't',
          documentElement: {outerHTML: '<html></html>'},
          body: {children: none},
          querySelectorAll: () => none
        },
        location: {href: 'chrome-extension://id/popup.html'}
      }
    ) as {outline?: string; outlineLines?: number; summary: object}
  }

  it('adds the outline the engine built when it was asked for', () => {
    const made = '({outline: "[main]", outlineLines: 1})'

    expect(outlined(['summary', 'outline'], made)).toMatchObject({
      outline: '[main]',
      outlineLines: 1,
      summary: {}
    })

    expect(outlined(['summary'], made).outline).toBeUndefined()
    expect(outlined(['outline']).outline).toBeUndefined()
  })
})
