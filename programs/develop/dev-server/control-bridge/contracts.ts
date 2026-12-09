// ██████╗ ███████╗██╗   ██╗      ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗
// ██╔══██╗██╔════╝██║   ██║      ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝╚════╝╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗
// ██████╔╝███████╗ ╚████╔╝       ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║
// ╚═════╝ ╚══════╝  ╚═══╝        ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

export const LOG_EVENT_VERSION = 1 as const
export const CONTROL_ENVELOPE_VERSION = 1 as const

export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'trace'

// Every context a log event can carry or a filter can name. One list, so
// `dev --log-context`, `logs --context`, the query and the type agree.
export const LOG_CONTEXTS = [
  'background',
  'content',
  'page',
  'popup',
  'options',
  'sidebar',
  'devtools',
  'newtab',
  'history',
  'bookmarks'
] as const

export type LogContext = (typeof LOG_CONTEXTS)[number]

export type LogEventType = 'log' | 'dx.signal'
export type DxSignalStatus = 'ok' | 'warn' | 'fail'

export interface LogEvent {
  v: typeof LOG_EVENT_VERSION
  id: string
  seq: number
  timestamp: number
  level: LogLevel
  context: LogContext
  messageParts: unknown[]
  eventType?: LogEventType
  code?: string
  status?: DxSignalStatus
  remediation?: string
  data?: Record<string, unknown>
  url?: string
  hostname?: string
  tabId?: number
  frameId?: number
  windowId?: number
  title?: string
  stack?: string
  errorName?: string
  sourceExtensionId?: string
  incognito?: boolean
  // The session identity, equal to ready.json's `runId` (the broker normalizes
  // producer-stamped ids on ingest) so consumers can join rows to the contract.
  runId: string
  repeat?: number
}

export type IncomingLogEvent = Omit<LogEvent, 'seq'> & {seq?: number}

export type BridgeRole = 'producer' | 'consumer' | 'controller' | 'viewer'

export type BridgeEngine = 'chromium' | 'firefox' | 'webkit' | 'emulator'

export interface BridgeTarget {
  context: LogContext
  url?: string
  tabId?: number
}

export type CommandOp =
  | 'eval'
  | 'storage.get'
  | 'storage.set'
  | 'storage.remove'
  | 'storage.clear'
  | 'reload'
  | 'open'
  | 'tabs.query'
  | 'tabs.navigate'
  | 'inspect'

/**
 * Granularity of a dev-loop reload. Mirrors `ReloadType` in
 * plugin-reload/classify-reload.ts: the launched-browser path feeds this
 * decision to the CDP controller; the `--no-browser` path feeds the same
 * decision to the broker, which broadcasts a {@link ReloadFrame} to the SW
 * producer.
 */
export type ReloadType = 'full' | 'service-worker' | 'content-scripts'

/**
 * Everything a {@link ReloadFrame} can carry in `reloadType`: the extension
 * reload granularities plus `'page'`, a notify-only signal for page-only
 * edits (popup/options/sidebar/devtools/newtab). For `'page'` the producer
 * performs NO reload (livereload owns the refresh); it only forwards the
 * announcement so the devtools pill mirrors the dev loop.
 */
export type DevReloadKind = ReloadType | 'page'

export type GapReason =
  | 'ring_overflow'
  | 'rate_limit'
  | 'disk_slow'
  | 'slow_consumer'

export interface HelloFrame {
  type: 'hello'
  v: typeof CONTROL_ENVELOPE_VERSION
  role: BridgeRole
  instanceId: string
  token?: string
  // A producer built with the reload-ack protocol. Absent from a
  // profile-cached worker of an older build, which is then ack-exempt: the
  // broker must never ask it for a receipt it cannot send.
  acksReloads?: boolean
  // The build whose background this producer runs, as its bundle names it.
  build?: string
  // A background of the incognito half of a split extension.
  incognito?: boolean
}

export interface ReadyFrame {
  type: 'ready'
  runId: string
  bufferedFrom?: number
  // Events the ring evicted before this replay; a consumer joining late reads
  // its history as partial from here, never from a per-event gap frame.
  evicted?: number
  engine?: BridgeEngine
  capabilities?: {
    eval?: boolean
    storage?: boolean
    reload?: boolean
    open?: Array<'popup' | 'options' | 'sidebar' | 'action' | 'command'>
    deepDom?: boolean
  }
}

export interface LogFrame {
  type: 'log'
  event: LogEvent
}

export interface GapFrame {
  type: 'gap'
  dropped: number
  reason: GapReason
  sinceSeq: number
}

export interface CommandFrame {
  type: 'command'
  cmdId: string
  op: CommandOp
  target: BridgeTarget
  args?: Record<string, unknown>
  timeoutMs?: number
}

// Machine names for a refused command. The guest sets one beside the
// browser's own sentence so a consumer branches on it, never on the prose.
export const REFUSAL_NEEDS_HEADED_WINDOW = 'needs_headed_window'
export const REFUSAL_NEEDS_USER_GESTURE = 'needs_user_gesture'
export const REFUSAL_SURFACE_NOT_OPEN = 'surface_not_open'
// The surface was open and ran the op, but its reply never reached the
// background (an engine that could not clone it, a channel that closed).
export const REFUSAL_SURFACE_REPLY_FAILED = 'surface_reply_failed'
export const REFUSAL_API_UNAVAILABLE = 'api_unavailable'
// The engine refuses the url itself (Gecko's "Illegal URL" for a privileged
// about:, chrome:, file:, data: or javascript: url): the caller's input, not
// a fault in the bridge.
export const REFUSAL_URL_REFUSED = 'url_refused'
// No open tab carries the id or matches the url filter the caller gave.
export const REFUSAL_TAB_NOT_FOUND = 'tab_not_found'
// The manifest never declares the surface (options with no options_ui), so
// there is nothing to open, unlike a declared surface that is closed.
export const REFUSAL_SURFACE_NOT_DECLARED = 'surface_not_declared'
// Set by the broker, not the guest: the browser turned the extension away,
// so there is no guest. The same id the ready contract stamps.
export const REFUSAL_EXTENSION_LOAD_REFUSED = 'extension_load_refused'
// Set by the broker: the loaded build has no background this browser runs,
// so no executor ever dials in and waiting for one changes nothing.
export const REFUSAL_NO_BACKGROUND = 'no_background'
// A remove named one of the dev runtime's own __extjs* storage keys, which
// the session needs to keep working.
export const REFUSAL_INTERNAL_STORAGE_KEY = 'internal_storage_key'

export type BridgeRefusalCode =
  | typeof REFUSAL_NEEDS_HEADED_WINDOW
  | typeof REFUSAL_NEEDS_USER_GESTURE
  | typeof REFUSAL_SURFACE_NOT_OPEN
  | typeof REFUSAL_SURFACE_REPLY_FAILED
  | typeof REFUSAL_API_UNAVAILABLE
  | typeof REFUSAL_URL_REFUSED
  | typeof REFUSAL_TAB_NOT_FOUND
  | typeof REFUSAL_SURFACE_NOT_DECLARED
  | typeof REFUSAL_EXTENSION_LOAD_REFUSED
  | typeof REFUSAL_NO_BACKGROUND
  | typeof REFUSAL_INTERNAL_STORAGE_KEY

export interface ResultDocument {
  // "tab" for a web page or an extension page shown in a tab, else the
  // surface the view belongs to, such as "popup" or "sidebar".
  kind: string
  url?: string
  tabId?: number
}

export interface ResultFrame {
  type: 'result'
  cmdId: string
  ok: boolean
  value?: unknown
  truncated?: boolean
  durationMs?: number
  // Where an eval or inspect ran: a tab, or the view of a surface.
  document?: ResultDocument
  error?: {
    name: string
    message: string
    stack?: string
    engine?: string
    code?: BridgeRefusalCode
    // What the caller can do next, when the guest knows it.
    hint?: string
  }
}

/**
 * Dev-loop reload broadcast, server → producer. Sent by the broker on a compile
 * that completed without a CDP controller (`--no-browser`, headless/CI, remote)
 * so the service-worker producer can self-reload. Unlike a `reload` CommandFrame
 * (a controller-issued, `--allow-control`-gated act verb that expects a result),
 * this is a fire-and-forget dev-server signal, no cmdId, no result.
 */
export interface ReloadFrame {
  type: 'reload'
  reloadType: DevReloadKind
  // Correlation id for the receipt, present only when a connected producer
  // negotiated the ack protocol. An ack naming it confirms THIS broadcast.
  reloadId?: string
  changedContentScriptEntries?: string[]
  /**
   * Server-built human context label, e.g. "content_script (content/scripts.tsx)".
   * Shown VERBATIM by every announcement surface (CLI stdout, the page's
   * devtools console line, the devtools-extension pill) so the three can
   * never disagree about what is reloading.
   */
  label?: string
  /** Project-relative source files that triggered this reload. */
  changedFiles?: string[]
  /** Emitted scripts/ bundles the SW should replay its executeScript calls for. */
  changedScriptFiles?: string[]
  /** Declared stylesheets rewritten under the same name, to swap on open tabs. */
  refreshedStylesheets?: {file: string; digest: string}[]
  /** Pages shipped as written, with no dev client, whose open tabs reload. */
  standalonePages?: string[]
  /** The build this reload ships, compared with the one a returning worker runs. */
  build?: string
}

// Producer-to-server receipt confirmation for a ReloadFrame: a socket write
// proves nothing when the SW is wedged; the broker latches cs reloads until this ack.
export interface ReloadAckFrame {
  type: 'reload-ack'
  reloadType: DevReloadKind
  // Echoed from the ReloadFrame when it carried one, so a late ack cannot
  // confirm a newer reload the producer never saw.
  reloadId?: string
  label?: string
  // The open tabs an edited file was run in again, named only by a reload
  // that reloads nothing itself, so the terminal can say what was done.
  replayedTabs?: number
}

// A background says the registry calls it made as it started have answered,
// so the first page of the session can open and find them.
export interface BootRegistrationsFrame {
  type: 'boot-registrations'
  // How many registry calls the author's code had made by then.
  calls?: number
  // Whether a registration was there when it reported.
  landed?: boolean
  // The background gave up on a call that never answered.
  pending?: boolean
  // A registration answered after the report said there was none.
  late?: boolean
  // How long after the background's first line that registration answered.
  afterMs?: number
}

export type BootRegistrationsOutcome = 'settled' | 'timeout'

// What became of the receipt for the newest reload broadcast: the worker
// confirmed it, the ack window closed unanswered, or no connected producer
// acks at all and delivery is the only claim the dev server can make.
export type ReloadAckOutcome = 'acked' | 'unacked' | 'not-expected'

// What became of the restart an acked full or service-worker reload starts:
// a producer said hello again, none did inside the window, or the reload was
// of a kind that restarts nothing.
export type ReloadRestartOutcome =
  | 'restarted'
  | 'not-restarted'
  | 'not-expected'

// A producer that said hello after the restart window had closed: how long
// the restart took, and whether it named the build the reload carried.
export interface LateReloadRestart {
  afterMs: number
  runsBuild: boolean
}

/**
 * Server → producer keepalive. An MV3 service worker idles out after ~30s
 * without events, and a stopped SW holds no control socket, reload
 * broadcasts would reach zero producers and silently apply to nothing
 * (quiet extensions lost SW/manifest reloads once >30s passed between
 * edits). Receiving any WebSocket message resets the SW idle timer
 * (Chrome 116+), so a periodic ping keeps the dev extension's SW
 * responsive for the whole dev session. Producers ignore the frame.
 */
export interface PingFrame {
  type: 'ping'
}

export type ClientFrame =
  | HelloFrame
  | LogFrame
  | CommandFrame
  | ReloadAckFrame
  | BootRegistrationsFrame
export type ServerFrame =
  | ReadyFrame
  | LogFrame
  | GapFrame
  | ResultFrame
  | ReloadFrame
  | PingFrame
export type AnyFrame = ClientFrame | ServerFrame

export const CONTROL_WS_PATH = '/extjs-control'

// Why the server hung up. These live with the wire constants rather than in
// the broker so a client can name a refusal without importing the server, and
// so it never has to spell 4002 in its own source. A close in this range is
// always a deliberate refusal, never a transport failure.

/** The hello named an instanceId from a previous dev session. */
export const CLOSE_BAD_INSTANCE = 4001
/** The hello was malformed: wrong envelope version, or an unknown role. */
export const CLOSE_BAD_HELLO = 4002
/** A controller dialed a session started without `--allow-control`. */
export const CLOSE_CONTROL_UNAVAILABLE = 4003
/** A consumer or controller beyond loopback sent no session token, or the wrong one. */
export const CLOSE_TOKEN_REQUIRED = 4004
/** The socket fell far enough behind that it was dropped to protect the broker. */
export const CLOSE_SLOW_CONSUMER = 4008
