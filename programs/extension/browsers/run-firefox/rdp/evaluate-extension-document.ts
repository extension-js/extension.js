// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {withoutPageUrlSuffix} from '../../../../develop/lib/manifest/page-url-suffix'
import {
  capEvalValue,
  MAX_RESULT_BYTES,
  TRUNCATED_PREVIEW_CHARS
} from '../../browsers-lib/eval-result-cap'
import {PageThrewError} from './remote-firefox/evaluate'
import {MessagingClient} from './remote-firefox/messaging-client'

const RESULT_SLOT = '__extjsRdpEval'
const FRAME_POLL_INTERVAL_MS = 100
const RESULT_POLL_INTERVAL_MS = 50
const FRAME_WAIT_MS = 2000

export const EXTENSION_DOCUMENT_CONTEXTS = [
  'background',
  'popup',
  'options',
  'sidebar',
  'devtools',
  'newtab',
  'history',
  'bookmarks'
] as const

export type ExtensionDocumentContext =
  (typeof EXTENSION_DOCUMENT_CONTEXTS)[number]

export function isExtensionDocumentContext(
  context: string
): context is ExtensionDocumentContext {
  return (EXTENSION_DOCUMENT_CONTEXTS as readonly string[]).includes(context)
}

export interface RdpDocumentFrame {
  url?: unknown
  consoleActor?: unknown
  isFallbackExtensionDocument?: unknown
  browsingContextID?: unknown
}

export interface RdpTabDescriptor {
  actor?: unknown
  url?: unknown
  browsingContextID?: unknown
}

// Where an evaluation ran: "tab" for a page shown in a tab, else the
// surface the document belongs to.
export interface RdpEvalDocument {
  kind: string
  url?: string
}

export type RdpEvalOutcome =
  | {ok: true; value: unknown; truncated?: true; document?: RdpEvalDocument}
  | {
      ok: false
      error: {name: string; message: string; engine: 'firefox'; code?: string}
    }

interface EvaluatingClient {
  request: (payload: Record<string, unknown>) => Promise<unknown>
  evaluate: (
    consoleActor: string,
    expression: string,
    extra?: Record<string, unknown>
  ) => Promise<unknown>
  on: (event: string, listener: (message: unknown) => void) => unknown
  off?: (event: string, listener: (message: unknown) => void) => unknown
  removeListener?: (
    event: string,
    listener: (message: unknown) => void
  ) => unknown
}

// The emitted manifest, not the source one: the dev build rewrites every page
// path (a popup.html at the root becomes action/index.html), and the url the
// browser reports is the emitted one.
export function extensionDocumentPagePath(
  manifest: Record<string, unknown>,
  context: string
): string | undefined {
  const read = (...keys: string[]): string | undefined => {
    for (const [key, value] of Object.entries(manifest)) {
      const plain = key.replace(/^[a-z-]+:/, '')
      if (plain !== keys[0]) continue

      if (keys.length === 1) {
        if (typeof value === 'string' && value.trim()) return value

        continue
      }

      const nested = (value as Record<string, unknown> | null)?.[keys[1]]
      if (typeof nested === 'string' && nested.trim()) return nested
    }

    return undefined
  }

  const candidates: Array<string | undefined> = []

  if (context === 'background') {
    candidates.push(read('background', 'page'))
  } else if (context === 'popup') {
    candidates.push(
      read('action', 'default_popup'),
      read('browser_action', 'default_popup'),
      read('page_action', 'default_popup')
    )
  } else if (context === 'options') {
    candidates.push(read('options_ui', 'page'), read('options_page'))
  } else if (context === 'sidebar') {
    candidates.push(
      read('side_panel', 'default_path'),
      read('sidebar_action', 'default_panel')
    )
  } else if (context === 'devtools') {
    candidates.push(read('devtools_page'))
  } else if (
    context === 'newtab' ||
    context === 'history' ||
    context === 'bookmarks'
  ) {
    candidates.push(read('chrome_url_overrides', context))
  }

  const page = candidates.find((value) => typeof value === 'string' && value)

  return page ? withoutPageUrlSuffix(page.replace(/^\.?\//, '')) : undefined
}

// The launcher holds the folder it installed, not a parsed manifest.
// Undefined for background.scripts, whose document Firefox names itself.
export function installedBackgroundPagePath(
  addonPath: string | undefined
): string | undefined {
  if (!addonPath) return undefined

  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(addonPath, 'manifest.json'), 'utf-8')
    )

    return extensionDocumentPagePath(manifest, 'background')
  } catch {
    return undefined
  }
}

// The manifest keys that declare a surface, as the refusal names them.
export function surfaceManifestKeys(context: string): string {
  if (context === 'popup') {
    return 'action.default_popup, browser_action.default_popup or page_action.default_popup'
  }

  if (context === 'options') return 'options_ui.page or options_page'

  if (context === 'sidebar') {
    return 'side_panel.default_path or sidebar_action.default_panel'
  }

  if (context === 'devtools') return 'devtools_page'

  return `chrome_url_overrides.${context}`
}

// A surface the manifest never declares has no page to open, so asking
// the caller to open it first would send them after nothing.
export function surfaceNotDeclaredOutcome(context: string): RdpEvalOutcome {
  return {
    ok: false,
    error: {
      name: 'Unsupported',
      code: 'surface_not_declared',
      message: `the manifest declares no ${context} page: it has no ${surfaceManifestKeys(context)}`,
      engine: 'firefox'
    }
  }
}

export function surfaceNotDeclaredHint(
  context: string,
  command: string
): string {
  return `Add ${surfaceManifestKeys(context)} to manifest.json and point it at the page, then run extension ${command} --context ${context} again.`
}

// extension open reaches the popup, options and sidebar only. A devtools
// page runs while DevTools is open on a tab, an override page in its tab.
export function documentNotOpenMessage(context: string): string {
  if (context === 'background') {
    return "the add-on's background document is not running, so there is nothing to evaluate in"
  }

  if (context === 'devtools') {
    return 'the devtools document is not open (the devtools page runs only while DevTools is open on a tab, and extension open cannot open DevTools. Open DevTools on a tab first, or start the session with --devtools added to EXTENSION_BROWSER_FLAGS)'
  }

  if (
    context === 'newtab' ||
    context === 'history' ||
    context === 'bookmarks'
  ) {
    return `the ${context} document is not open (open that page in a tab first)`
  }

  // Firefox opens a sidebar only on a user action, so the command is no help.
  if (context === 'sidebar') {
    return 'the sidebar document is not open (open it first: the sidebar button in the toolbar, or View > Sidebar)'
  }

  return `the ${context} document is not open (open it first: extension open ${context})`
}

// Firefox runs background.scripts in _generated_background_page.html, and a
// background.page in that page, whose path only the manifest can name.
const BACKGROUND_DOCUMENT = /\/(?:_generated_background_page|background)\.html$/

// Every open document that shows the context's page. The toolbar popup and
// a tab opened on the popup page both match the popup.
export function matchingDocumentFrames(
  frames: readonly RdpDocumentFrame[],
  context: string,
  pagePath?: string
): RdpDocumentFrame[] {
  const open = frames.filter(
    (frame) =>
      typeof frame.consoleActor === 'string' &&
      frame.consoleActor &&
      typeof frame.url === 'string' &&
      frame.isFallbackExtensionDocument !== true
  )

  return open.filter((frame) => {
    const url = String(frame.url).split(/[?#]/)[0]

    const isNamedPage = Boolean(pagePath) && url.endsWith(`/${pagePath}`)

    return context === 'background'
      ? isNamedPage || BACKGROUND_DOCUMENT.test(url)
      : isNamedPage
  })
}

function isTabFrame(
  frame: RdpDocumentFrame,
  tabContextIds: ReadonlySet<number>
): boolean {
  return (
    typeof frame.browsingContextID === 'number' &&
    tabContextIds.has(frame.browsingContextID)
  )
}

// With the ids of the open tabs, a surface is the match that lives in none
// of them, so the toolbar popup wins over a tab that shows its page.
export function pickDocumentFrameForm(
  frames: readonly RdpDocumentFrame[],
  context: string,
  pagePath?: string,
  tabContextIds?: ReadonlySet<number>
): RdpDocumentFrame | undefined {
  const matches = matchingDocumentFrames(frames, context, pagePath)

  if (context === 'background' || !tabContextIds) return matches[0]

  return (
    matches.find((frame) => !isTabFrame(frame, tabContextIds)) ?? matches[0]
  )
}

export function pickDocumentFrame(
  frames: readonly RdpDocumentFrame[],
  context: string,
  pagePath?: string,
  tabContextIds?: ReadonlySet<number>
): string | undefined {
  const match = pickDocumentFrameForm(frames, context, pagePath, tabContextIds)

  return match ? String(match.consoleActor) : undefined
}

export function tabContextIdsOf(
  tabs: readonly RdpTabDescriptor[]
): Set<number> {
  const ids = new Set<number>()

  for (const tab of tabs) {
    if (typeof tab.browsingContextID === 'number') {
      ids.add(tab.browsingContextID)
    }
  }

  return ids
}

// The snapshot the bridge's in-page inspect answers, built in the document
// over the debugger for a page the bridge cannot reach. The result cap counts
// the escaped JSON, so the html shrinks here until the whole snapshot fits.
export function inspectSnapshotExpression(
  include: readonly string[],
  maxBytes: number,
  outlineExpression?: string
): string {
  const wantHtml = include.includes('html')
  const outline =
    include.includes('outline') && outlineExpression
      ? `try { var made = ${outlineExpression}; for (var key in made) out[key] = made[key]; } catch (e) { out.outlineError = String((e && e.message) || e); }`
      : ''
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : 262144

  return `(function () {
  function countShadow(root) {
    var n = 0, els = root.querySelectorAll("*");
    for (var i = 0; i < els.length; i++) { if (els[i].shadowRoot) { n++; n += countShadow(els[i].shadowRoot); } }
    return n;
  }
  var doc = document;
  var out = {
    url: location.href,
    title: doc.title,
    summary: {
      htmlLength: doc.documentElement.outerHTML.length,
      scriptCount: doc.querySelectorAll("script").length,
      styleCount: doc.querySelectorAll("style,link[rel=stylesheet]").length,
      extensionRootCount: doc.querySelectorAll("#extension-root,[data-extension-root]").length,
      openShadowRoots: countShadow(doc),
      bodyChildCount: doc.body ? doc.body.children.length : 0
    }
  };
  if (${wantHtml}) {
    var html = doc.documentElement.outerHTML;
    if (html.length > ${cap}) { out.html = html.slice(0, ${cap}); out.htmlTruncated = true; }
    else { out.html = html; }
    var size = JSON.stringify(out).length;
    var cut = out.html.length;
    for (var attempt = 0; attempt < 40 && cut > 0 && size > ${MAX_RESULT_BYTES}; attempt++) {
      cut = Math.floor(cut * (${MAX_RESULT_BYTES} / size) * 0.98);
      out.html = html.slice(0, cut);
      out.htmlTruncated = true;
      size = JSON.stringify(out).length;
    }
    if (size > ${MAX_RESULT_BYTES}) { out.html = ""; out.htmlTruncated = true; }
  }
  ${outline}
  return out;
})()`
}

// JSON has no BigInt and a bare string would read as text, so the digits
// cross inside a tagged object, the shape a truncated value already takes.
export const BIGINT_TYPE = 'bigint'

export function bigintForm(digits: string): {__type: string; value: string} {
  return {__type: BIGINT_TYPE, value: digits}
}

// The value is JSON-encoded inside the document and read back as a string:
// a console actor answers an object with an actor grip, not a cloneable value,
// and never awaits a promise the expression returns.
export function startExpression(expression: string): string {
  return `(function () {
  var slot = {state: "pending"};
  globalThis.${RESULT_SLOT} = slot;
  function settle(next) { if (globalThis.${RESULT_SLOT} === slot) globalThis.${RESULT_SLOT} = next; }
  function encode(value) {
    var json;
    var stack = [];
    try { json = JSON.stringify(value); }
    catch (error) {
      try {
        json = JSON.stringify(value, function (_key, val) {
          while (stack.length && stack[stack.length - 1] !== this) stack.pop();
          if (typeof val === "bigint") val = {__type: ${JSON.stringify(BIGINT_TYPE)}, value: String(val)};
          if (val && typeof val === "object") {
            if (stack.indexOf(val) !== -1) return null;
            stack.push(val);
          }
          return val;
        });
      } catch (again) { json = JSON.stringify(String(value)); }
    }
    if (json === undefined) return {state: "value"};
    if (json.length > ${MAX_RESULT_BYTES}) {
      return {state: "value", truncated: true, json: JSON.stringify({__type: "truncated", preview: json.slice(0, ${TRUNCATED_PREVIEW_CHARS})})};
    }
    return {state: "value", json: json};
  }
  function thrown(error) {
    var message = (error && error.message) || String(error);
    var name = error && typeof error.name === "string" ? error.name : "";
    return {state: "throw", message: name && message.indexOf(name + ":") !== 0 ? name + ": " + message : message};
  }
  try {
    Promise.resolve((${expression})).then(
      function (value) { settle(encode(value)); },
      function (error) { settle(thrown(error)); }
    );
  } catch (error) {
    settle(thrown(error));
  }
  return "started";
})()`
}

export const POLL_EXPRESSION = `(function () {
  var slot = globalThis.${RESULT_SLOT} || null;
  if (slot && slot.state !== "pending") { try { delete globalThis.${RESULT_SLOT}; } catch (error) {} }
  return JSON.stringify(slot);
})()`

// A console actor compiles source text itself, outside the document's policy.
// The block keeps let and const out of the global scope, so an input runs twice.
export function statementBlock(source: string): string {
  return `{\n${source}\n}`
}

export function readSettledSlot(raw: unknown): RdpEvalOutcome | undefined {
  if (typeof raw !== 'string') return undefined

  let slot: {
    state?: unknown
    json?: unknown
    message?: unknown
    truncated?: unknown
  } | null

  try {
    slot = JSON.parse(raw)
  } catch {
    return undefined
  }

  if (!slot || typeof slot !== 'object') return undefined
  if (slot.state === 'pending') return undefined

  if (slot.state === 'throw') {
    return {
      ok: false,
      error: {
        name: 'EvalError',
        message:
          typeof slot.message === 'string' && slot.message
            ? slot.message
            : 'the expression threw inside the document',
        engine: 'firefox'
      }
    }
  }

  if (slot.state !== 'value') return undefined
  if (typeof slot.json !== 'string') return {ok: true, value: undefined}

  let value: unknown = slot.json

  try {
    value = JSON.parse(slot.json)
  } catch {
    // Ignore
  }

  return slot.truncated === true
    ? {ok: true, value, truncated: true}
    : {ok: true, value}
}

// Firefox answers a string past 10,000 characters as a longString grip that
// holds only its head, and the rest is read from the grip's own actor.
export async function readWholeString(
  client: Pick<EvaluatingClient, 'request'>,
  value: unknown,
  limit = Number.POSITIVE_INFINITY
): Promise<unknown> {
  const grip = value as {type?: unknown; actor?: unknown; length?: unknown}

  if (!grip || typeof grip !== 'object' || grip.type !== 'longString') {
    return value
  }

  const length = typeof grip.length === 'number' ? grip.length : 0
  const reply = (await client.request({
    to: String(grip.actor),
    type: 'substring',
    start: 0,
    end: Math.min(length, limit)
  })) as {substring?: unknown}

  if (typeof reply?.substring !== 'string') {
    throw new Error(
      `Firefox holds a ${length}-character result as a long string and did not hand it over`
    )
  }

  return reply.substring
}

function capped(value: unknown): RdpEvalOutcome {
  return capEvalValue(value)
}

// Each grip reads as what JSON.stringify makes of that value inside the
// document, so a statement list answers what the same expression would.
export function readCompletionValue(
  grip: unknown
): RdpEvalOutcome | {objectActor: string} {
  if (grip === null || typeof grip !== 'object') return capped(grip)

  const {type, actor, text} = grip as {
    type?: unknown
    actor?: unknown
    text?: unknown
  }

  if (type === 'object' && typeof actor === 'string') {
    return {objectActor: actor}
  }

  if (type === 'undefined' || type === 'symbol') {
    return {ok: true, value: undefined}
  }

  if (type === 'BigInt') return {ok: true, value: bigintForm(String(text))}
  if (type === '-0') return {ok: true, value: 0}

  if (
    type === 'null' ||
    type === 'NaN' ||
    type === 'Infinity' ||
    type === '-Infinity'
  ) {
    return {ok: true, value: null}
  }

  return refuse(
    'Unsupported',
    `Firefox answered a value of the kind "${String(type)}", which this route cannot read back. Wrap the statements in a function that returns the value`
  )
}

const sleep = (ms: number) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    ;(timer as {unref?: () => void}).unref?.()
  })

function refuse(name: string, message: string): RdpEvalOutcome {
  return {ok: false, error: {name, message, engine: 'firefox'}}
}

async function locateAddonWatcher(
  client: EvaluatingClient,
  extensionId: string
): Promise<{watcherActor: string} | RdpEvalOutcome> {
  const addons = (await client.request({to: 'root', type: 'listAddons'})) as {
    addons?: Array<{actor?: unknown; id?: unknown}>
  }
  const addon = (addons?.addons || []).find(
    (entry) => String(entry?.id || '') === extensionId
  )

  if (!addon || typeof addon.actor !== 'string') {
    return refuse(
      'TargetNotFound',
      `Firefox does not list an add-on with the id ${extensionId}, so there is no document to evaluate in`
    )
  }

  const watcher = (await client.request({
    to: addon.actor,
    type: 'getWatcher'
  })) as {actor?: unknown}

  if (typeof watcher?.actor !== 'string') {
    return refuse(
      'Unsupported',
      'this Firefox build exposes no watcher actor for an add-on, so its documents cannot be evaluated over the protocol'
    )
  }

  return {watcherActor: watcher.actor}
}

async function evaluateStatements(
  client: EvaluatingClient,
  consoleActor: string,
  source: string
): Promise<RdpEvalOutcome | {objectActor: string}> {
  let completion: unknown

  try {
    completion = await client.evaluate(consoleActor, statementBlock(source))
  } catch (error) {
    if (!(error instanceof PageThrewError)) throw error

    return refuse('EvalError', error.message)
  }

  return readCompletionValue(
    await readWholeString(client, completion, MAX_RESULT_BYTES + 1)
  )
}

// Firefox drops a document's actors when the document closes, and answers the
// next request to one of them this way.
export function isActorGone(error: unknown): boolean {
  const packet = error as {error?: unknown; message?: unknown} | undefined

  return (
    packet?.error === 'noSuchActor' ||
    /\bno such actor\b|\bnoSuchActor\b/i.test(String(packet?.message || ''))
  )
}

// Every actor an evaluation talks to belongs to the document it runs in, so
// a missing one means that document closed, often by the expression itself.
export async function evaluateInConsole(options: {
  client: EvaluatingClient
  consoleActor: string
  expression: string
  timeoutMs: number
  where: string
  pollIntervalMs?: number
}): Promise<RdpEvalOutcome> {
  try {
    return await evaluateInOpenConsole(options)
  } catch (error) {
    if (!isActorGone(error)) throw error

    return refuse(
      'TargetClosed',
      `${options.where} closed while the expression was running, so its result is unknown`
    )
  }
}

async function evaluateInOpenConsole(options: {
  client: EvaluatingClient
  consoleActor: string
  expression: string
  timeoutMs: number
  where: string
  pollIntervalMs?: number
}): Promise<RdpEvalOutcome> {
  const {client, consoleActor, expression, timeoutMs, where} = options
  const pollIntervalMs = options.pollIntervalMs ?? RESULT_POLL_INTERVAL_MS

  try {
    await client.evaluate(consoleActor, startExpression(expression))
  } catch (error) {
    if (!(error instanceof PageThrewError)) throw error

    // The wrapper catches whatever the input throws, so it fails to parse
    // only when the input is not one expression, before any of it has run.
    if (!/^SyntaxError\b/.test(error.message)) {
      return refuse('EvalError', error.message)
    }

    const completion = await evaluateStatements(
      client,
      consoleActor,
      expression
    )

    if ('ok' in completion) return completion

    // An object stays in the document as a grip. Binding it as _self lets the
    // same wrapper serialize it there and await it when it is a promise.
    await client.evaluate(consoleActor, startExpression('_self'), {
      selectedObjectActor: completion.objectActor
    })
  }

  const deadline = Date.now() + timeoutMs

  for (;;) {
    const settled = readSettledSlot(
      await readWholeString(
        client,
        await client.evaluate(consoleActor, POLL_EXPRESSION)
      )
    )

    if (settled) return settled

    if (Date.now() >= deadline) {
      return refuse(
        'Timeout',
        `the expression did not settle in ${where} within ${timeoutMs}ms`
      )
    }

    await sleep(pollIntervalMs)
  }
}

export interface WatchedDocument {
  consoleActor: string
  document: RdpEvalDocument
  release: () => void
}

// Finds one extension document through the add-on's watcher and keeps it,
// so several evaluations pay for the lookup once. Release it when done.
export async function watchExtensionDocument(options: {
  client: EvaluatingClient
  extensionId: string
  context: string
  pagePath?: string
  timeoutMs: number
}): Promise<WatchedDocument | RdpEvalOutcome> {
  const {client, extensionId, context, pagePath, timeoutMs} = options
  const located = await locateAddonWatcher(client, extensionId)
  if (!('watcherActor' in located)) return located

  const {watcherActor} = located
  const frames: RdpDocumentFrame[] = []

  const onMessage = (message: unknown) => {
    const packet = message as {type?: unknown; target?: RdpDocumentFrame}
    if (packet?.type !== 'target-available-form') return
    if (packet.target) frames.push(packet.target)
  }

  client.on('message', onMessage)

  let released = false

  const release = () => {
    if (released) return

    released = true

    if (typeof client.off === 'function') client.off('message', onMessage)
    else client.removeListener?.('message', onMessage)

    // Firefox sends no reply to unwatchTargets, so awaiting it burns the
    // transport's whole request timeout before the answer can be printed.
    void Promise.resolve()
      .then(() =>
        client.request({
          to: watcherActor,
          type: 'unwatchTargets',
          targetType: 'frame'
        })
      )
      .catch(() => {})
  }

  try {
    await client.request({
      to: watcherActor,
      type: 'watchTargets',
      targetType: 'frame'
    })

    const deadline = Date.now() + Math.min(timeoutMs, FRAME_WAIT_MS)
    let consoleActor = pickDocumentFrame(frames, context, pagePath)

    while (!consoleActor && Date.now() < deadline) {
      await sleep(FRAME_POLL_INTERVAL_MS)
      consoleActor = pickDocumentFrame(frames, context, pagePath)
    }

    if (!consoleActor) {
      release()

      return refuse('TargetNotFound', documentNotOpenMessage(context))
    }

    // One request more, and only for a surface: the open tabs tell the
    // toolbar popup from a tab that shows the same page.
    let tabContextIds = new Set<number>()

    if (context !== 'background') {
      try {
        const listed = (await client.request({
          to: 'root',
          type: 'listTabs'
        })) as {tabs?: RdpTabDescriptor[]}

        tabContextIds = tabContextIdsOf(listed?.tabs || [])
      } catch {
        // The first match stands when the tabs cannot be listed.
      }
    }

    const picked = pickDocumentFrameForm(
      frames,
      context,
      pagePath,
      tabContextIds
    )

    if (picked) consoleActor = String(picked.consoleActor)

    const document: RdpEvalDocument = {
      kind: picked && isTabFrame(picked, tabContextIds) ? 'tab' : context,
      ...(picked && typeof picked.url === 'string' ? {url: picked.url} : {})
    }

    return {consoleActor, document, release}
  } catch (error) {
    release()

    throw error
  }
}

export async function evaluateThroughWatcher(options: {
  client: EvaluatingClient
  extensionId: string
  context: string
  pagePath?: string
  expression: string
  timeoutMs: number
}): Promise<RdpEvalOutcome> {
  const {client, context, expression, timeoutMs} = options
  const watched = await watchExtensionDocument(options)
  if (!('consoleActor' in watched)) return watched

  try {
    const outcome = await evaluateInConsole({
      client,
      consoleActor: watched.consoleActor,
      expression,
      timeoutMs,
      where: `the ${context} document`
    })

    return outcome.ok ? {...outcome, document: watched.document} : outcome
  } finally {
    watched.release()
  }
}

// The transport waits its own fixed time for the greeting, so a port that
// accepts and never greets is bounded here by the command's --timeout
// instead: the caller was promised an answer inside it.
function connectWithin(
  client: MessagingClient,
  port: number,
  timeoutMs: number
): Promise<'connected' | 'timeout'> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve('timeout'), timeoutMs)

    client.connect(port).then(
      () => {
        clearTimeout(timer)
        resolve('connected')
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

async function withDebugger<Outcome>(
  rdpPort: number,
  timeoutMs: number,
  run: (client: EvaluatingClient) => Promise<Outcome>
): Promise<Outcome | RdpEvalOutcome> {
  const client = new MessagingClient()
  const deadline = Date.now() + timeoutMs

  try {
    const connected = await connectWithin(client, rdpPort, timeoutMs)

    if (connected === 'timeout') {
      client.disconnect()

      return refuse(
        'Timeout',
        `the Firefox debugger on port ${rdpPort} sent no RDP greeting within ${timeoutMs}ms`
      )
    }
  } catch (error) {
    client.disconnect()

    return refuse(
      'Unavailable',
      `could not reach the Firefox debugger on port ${rdpPort}: ${
        (error as Error | undefined)?.message || 'connection refused'
      }`
    )
  }

  const inFlight = trackRequests(client)
  let timer: ReturnType<typeof setTimeout> | undefined

  // Each request has a clock of its own, longer than most --timeout values,
  // so the steps after the greeting share what is left of this one.
  const outOfTime = new Promise<RdpEvalOutcome>((resolve) => {
    timer = setTimeout(
      () => resolve(debuggerStalled(rdpPort, timeoutMs, inFlight())),
      Math.max(0, deadline - Date.now())
    )
  })

  try {
    return await Promise.race([
      run(client as unknown as EvaluatingClient),
      outOfTime
    ])
  } catch (error) {
    return refuse(
      'Unavailable',
      (error as Error | undefined)?.message ||
        'the Firefox debugger connection failed mid-evaluation'
    )
  } finally {
    clearTimeout(timer)
    client.disconnect()
  }
}

interface SentRequest {
  to: string
  type: string
}

// The requests sent and not yet answered, oldest first.
function trackRequests(client: MessagingClient): () => SentRequest[] {
  const waiting = new Set<SentRequest>()
  const send = client.request.bind(client)

  client.request = async (payload) => {
    const asked =
      typeof payload === 'string'
        ? {type: payload}
        : ((payload ?? {}) as {to?: unknown; type?: unknown})
    const sent = {
      to: typeof asked.to === 'string' ? asked.to : 'root',
      type: String(asked.type ?? 'unknown')
    }

    waiting.add(sent)

    try {
      return await send(payload)
    } finally {
      waiting.delete(sent)
    }
  }

  return () => [...waiting]
}

function debuggerStalled(
  rdpPort: number,
  timeoutMs: number,
  waiting: SentRequest[]
): RdpEvalOutcome {
  const [oldest] = waiting

  return refuse(
    'Timeout',
    oldest
      ? `the Firefox debugger on port ${rdpPort} did not answer the "${oldest.type}" request to the actor "${oldest.to}" within ${timeoutMs}ms`
      : `the Firefox debugger on port ${rdpPort} did not finish within ${timeoutMs}ms`
  )
}

export async function evaluateExtensionDocument(options: {
  rdpPort: number
  extensionId: string
  context: string
  pagePath?: string
  expression: string
  timeoutMs: number
}): Promise<RdpEvalOutcome> {
  return await withDebugger(options.rdpPort, options.timeoutMs, (client) =>
    evaluateThroughWatcher({...options, client})
  )
}

// Firefox has no debugger request that starts a suspended event page, only
// extension events do. The parent process holds the extension object, and its
// wakeupBackground is what such an event calls before it is dispatched.
export function wakeBackgroundExpression(extensionId: string): string {
  return `(function () {
  var mod = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  var extension = mod.ExtensionParent.GlobalManager.getExtension(${JSON.stringify(extensionId)});
  if (!extension) return "no-extension";
  if (typeof extension.wakeupBackground !== "function") return "no-wakeup";
  Promise.resolve(extension.wakeupBackground()).catch(function () {});
  return "woken";
})()`
}

export async function wakeThroughParentProcess(options: {
  client: EvaluatingClient
  extensionId: string
}): Promise<boolean> {
  const {client, extensionId} = options
  const process = (await client.request({
    to: 'root',
    type: 'getProcess',
    id: 0
  })) as {processDescriptor?: {actor?: unknown}}
  const descriptor = process?.processDescriptor?.actor

  if (typeof descriptor !== 'string') return false

  const target = (await client.request({
    to: descriptor,
    type: 'getTarget'
  })) as {process?: {consoleActor?: unknown}; consoleActor?: unknown}
  const consoleActor = target?.process?.consoleActor ?? target?.consoleActor

  if (typeof consoleActor !== 'string' || !consoleActor) return false

  return (
    (await client.evaluate(
      consoleActor,
      wakeBackgroundExpression(extensionId)
    )) === 'woken'
  )
}

// False whenever the debugger, the parent process or the extension cannot be
// reached, so the caller keeps its own account of the absence.
export async function wakeExtensionBackground(options: {
  rdpPort: number
  extensionId: string
  timeoutMs: number
}): Promise<boolean> {
  const outcome = await withDebugger(
    options.rdpPort,
    options.timeoutMs,
    async (client) => ({
      woke: await wakeThroughParentProcess({
        client,
        extensionId: options.extensionId
      })
    })
  )

  return (outcome as {woke?: unknown}).woke === true
}

// Two tabs on one url cannot be told apart from here, and a guess would
// answer from a document the caller did not name.
export function pickTabDescriptor(
  tabs: readonly RdpTabDescriptor[],
  url: string
): string | undefined {
  const matches = tabs.filter(
    (tab) => typeof tab.actor === 'string' && tab.actor && tab.url === url
  )

  return matches.length === 1 ? String(matches[0].actor) : undefined
}

export async function evaluateThroughTab(options: {
  client: EvaluatingClient
  url: string
  expression: string
  timeoutMs: number
}): Promise<RdpEvalOutcome | undefined> {
  const {client, url, expression, timeoutMs} = options
  const listed = (await client.request({to: 'root', type: 'listTabs'})) as {
    tabs?: RdpTabDescriptor[]
  }
  const descriptor = pickTabDescriptor(listed?.tabs || [], url)

  if (!descriptor) return undefined

  const target = (await client.request({
    to: descriptor,
    type: 'getTarget'
  })) as {
    frame?: {consoleActor?: unknown}
  }
  const consoleActor = target?.frame?.consoleActor

  if (typeof consoleActor !== 'string' || !consoleActor) return undefined

  return await evaluateInConsole({
    client,
    consoleActor,
    expression,
    timeoutMs,
    where: 'the page'
  })
}

// Answers nothing when the debugger or the tab cannot be reached, so the
// caller keeps the page's own refusal, which is the truer account.
export async function evaluateTabDocument(options: {
  rdpPort: number
  url: string
  expression: string
  timeoutMs: number
}): Promise<RdpEvalOutcome | undefined> {
  const outcome = await withDebugger(
    options.rdpPort,
    options.timeoutMs,
    (client) => evaluateThroughTab({...options, client})
  )

  if (outcome && !outcome.ok && outcome.error.name === 'Unavailable') {
    return undefined
  }

  return outcome
}
