// ██████╗ ███████╗██╗   ██╗      ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗
// ██╔══██╗██╔════╝██║   ██║      ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝╚════╝╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗
// ██████╔╝███████╗ ╚████╔╝       ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║
// ╚═════╝ ╚══════╝  ╚═══╝        ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {browserConsoleCodeOf} from '../../lib/browser-console-codes'
import {isExtensionOrigin} from '../cors'
import {isSameWebOrigin, normalizeWebOrigin} from '../emulator-lane'
import {type ActionRecord, type ActionsSink, fnv1aHex} from './actions-file'
import {
  type AnyFrame,
  type BootRegistrationsFrame,
  type BootRegistrationsOutcome,
  type BridgeEngine,
  type BridgeRefusalCode,
  type BridgeRole,
  type BridgeTarget,
  CLOSE_BAD_HELLO,
  CLOSE_BAD_INSTANCE,
  CLOSE_CONTROL_UNAVAILABLE,
  CLOSE_TOKEN_REQUIRED,
  CONTROL_ENVELOPE_VERSION,
  type CommandFrame,
  type CommandOp,
  type DevReloadKind,
  type HelloFrame,
  type IncomingLogEvent,
  type LateReloadRestart,
  REFUSAL_EXTENSION_LOAD_REFUSED,
  REFUSAL_NO_BACKGROUND,
  type ReadyFrame,
  type ReloadAckFrame,
  type ReloadAckOutcome,
  type ReloadFrame,
  type ReloadRestartOutcome,
  type ResultFrame,
  type ServerFrame
} from './contracts'
import type {LogsFileWriter} from './logs-file'
import {isLoopbackAddress} from './loopback'
import {LogRingBuffer} from './ring-buffer'

export interface BridgeConnection {
  readonly id: string
  readonly origin?: string
  // The peer's address as the socket saw it. Absent only for an in-process
  // connection, which has no socket to read it from.
  readonly remoteAddress?: string
  // True only when the frame reached an open socket. An adapter that drops it
  // silently must say so, or a reload nothing received counts as delivered.
  send(frame: ServerFrame | CommandFrame): boolean
  close(code?: number, reason?: string): void
}

// The producer's own origin: Safari's per-install safari-web-extension://<uuid>
// is the one place the extension's page base is known before any page logs.
interface ExecutorAttachInfo {
  origin?: string
}

interface BridgeBrokerOptions {
  instanceId: string
  runId: string
  engine?: BridgeEngine
  viewerOrigin?: string | null
  ring?: LogRingBuffer
  file?: LogsFileWriter
  allowControl?: boolean
  allowEval?: boolean
  controlToken?: string
  actions?: ActionsSink
  authorMode?: boolean
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
  // Called once when the extension's SW first connects over the control channel;
  // stamps a distinct "runtime attached" signal into ready.json.
  onExecutorAttached?: (attached?: ExecutorAttachInfo) => void
  onExecutorDetached?: () => void
  // Asks the browser to start the extension's background again. Firefox
  // suspends an idle event page and its producer leaves with it.
  wakeExecutor?: () => Promise<boolean>
  // A reload dev applied after a compile, for the session to stamp.
  onReloadApplied?: (kind: string, label?: string) => void
  // A registration landed after the first page was let go without one.
  onLateBootRegistration?: (afterMs?: number) => void
  // Two backgrounds of the extension stayed connected at once. True when the
  // broker asked the newer one to restart the extension.
  onDuplicateBackground?: (restarted: boolean) => void
  // The reason the browser gave for refusing the extension, read off the
  // ready contract at the time of asking. Null while no refusal stands.
  readLoadRefusal?: () => string | null
  // The command that owns this session, so an answer that says to restart
  // names it. A start or preview session is not a dev session.
  sessionCommand?: BridgeSessionCommand
}

type BridgeSessionCommand = 'dev' | 'start' | 'preview'

// How an answer names the session it came from and the command to run again.
function sessionNoun(command: BridgeSessionCommand): string {
  return command === 'dev' ? 'dev session' : `extension ${command} session`
}

// Defined with the wire constants in ./contracts, re-exported here because
// every caller that closes a connection already imports the broker.
export {
  CLOSE_BAD_HELLO,
  CLOSE_BAD_INSTANCE,
  CLOSE_CONTROL_UNAVAILABLE,
  CLOSE_SLOW_CONSUMER,
  CLOSE_TOKEN_REQUIRED
} from './contracts'

import {debugLine} from '../../lib/messaging'

const DEFAULT_CMD_TIMEOUT_MS = 5000
const MAX_CMD_TIMEOUT_MS = 30_000
// How long a verb waits for a woken background's producer to say hello.
const WAKE_HELLO_WAIT_MS = 5000
// How many log ids the broker remembers to tell a repeated line apart.
const RECENT_LOG_IDS = 2000
// A restart hands over from one worker to the next within this long. Two
// backgrounds still connected after it are two workers, not a handover.
const DUPLICATE_BACKGROUND_GRACE_MS = 2500

// How long a producer that negotiated the ack protocol has to confirm a
// reload. The ack is sent from the frame handler itself, so a receipt that
// has not arrived by now means the worker never processed the broadcast.
export const RELOAD_ACK_TIMEOUT_MS = 3000

// How long the extension has to say hello again after it acked a reload that
// restarts it. The ack is sent before the restart, so it proves the frame was
// processed and says nothing about the worker coming back.
export const RELOAD_RESTART_TIMEOUT_MS = 15000

const CONTROL_OPS: ReadonlySet<CommandOp> = new Set([
  'eval',
  'storage.get',
  'storage.set',
  'storage.remove',
  'storage.clear',
  'reload',
  'open',
  'tabs.query',
  'tabs.navigate',
  'inspect'
])

// Why a controller's eval is (or isn't) permitted, decided once at hello;
// each denial names its specific cause instead of a catch-all.
type EvalGate = 'ok' | 'eval-disabled' | 'no-token' | 'token-mismatch'

const EVAL_DENIED: Record<
  Exclude<EvalGate, 'ok'>,
  (command: BridgeSessionCommand) => string
> = {
  'eval-disabled': (command) =>
    `eval is disabled for this session: restart the ${sessionNoun(command)} with --allow-eval`,
  'no-token': (command) =>
    'eval session token missing from the hello: the controller could not ' +
    'read the session token under .extension-js/, run the command against ' +
    `the same project root the ${sessionNoun(command)} was started in`,
  'token-mismatch': (command) =>
    'eval session token mismatch: the token on disk belongs to another ' +
    `session, reconnect the controller, or restart the ${sessionNoun(command)}`
}

// The gate survives to the wire as the error name, so the CLI maps it to a
// code without sniffing the denial prose.
const EVAL_DENIED_NAME: Record<Exclude<EvalGate, 'ok'>, string> = {
  'eval-disabled': 'EvalDisabled',
  'no-token': 'EvalTokenMissing',
  'token-mismatch': 'EvalTokenMismatch'
}

// Why no executor is connected, in priority order; each cause has a different
// remediation. The 'no executor connected' prefix is load-bearing for specs.
type ExecutorAbsence =
  | 'no-control-port'
  | 'stale-resync-pending'
  | 'never-connected'
  | 'recently-disconnected'
  | 'suspended-event-page'
  | 'browser-exited'
  | 'no-background'
  | 'static-theme'

// What runs the executor, as the engine names it. Firefox has no extension
// service worker: its background is a page.
function backgroundNoun(engine?: BridgeEngine): string {
  return engine === 'firefox' ? 'background page' : 'service worker'
}

const EXECUTOR_ABSENT: Record<
  ExecutorAbsence,
  (
    secs?: number,
    engine?: BridgeEngine,
    command?: BridgeSessionCommand
  ) => string
> = {
  // Nothing can connect without a port to dial, so neither the worker nor the
  // page is at fault and no retry helps.
  'no-control-port': (_secs, _engine, command = 'dev') =>
    `no executor connected: this ${sessionNoun(command)} has no control port, so the ` +
    'extension was built with no port to dial and nothing can connect. ' +
    `Restart extension ${command}`,
  // The loaded build has no background, so it carries no producer at all:
  // waiting for a browser that is already up would never end.
  'no-background': (_secs, _engine, command = 'dev') =>
    'no executor connected: the build this session loaded has no ' +
    'background this browser runs, so nothing in it dials the control ' +
    'channel and no retry changes that. Declare background.service_worker ' +
    '(Chromium) or background.scripts (Firefox) in the manifest, build ' +
    `again and restart extension ${command}`,
  // A static theme runs no code, and a background would stop it being one.
  'static-theme': (_secs, _engine, command = 'dev') =>
    `no executor connected: this extension ${command} session loaded a static ` +
    'theme, which runs no code, so nothing in it dials the control channel ' +
    'and no retry changes that. The browser still applies the theme',
  'stale-resync-pending': (secs, engine, command = 'dev') =>
    `no executor connected: a ${backgroundNoun(engine)} from a previous ${sessionNoun(command)} ` +
    `dialed in ${secs}s ago and was told to full-reload; the resynced ` +
    `${engine === 'firefox' ? 'page' : 'worker'} should connect shortly, retry in a few seconds`,
  'never-connected': (_secs, engine, command = 'dev') =>
    `no executor connected: no extension ${backgroundNoun(engine)} has connected since ` +
    `this ${sessionNoun(command)} started. The browser may still be launching, the ` +
    `profile's cached ${backgroundNoun(engine)} may predate this session, or the ` +
    'session runs with --no-browser; check ready.json status and retry',
  'suspended-event-page': (secs, _engine, command = 'dev') =>
    "no executor connected: Firefox suspended the extension's idle " +
    `background event page${secs != null ? ` ${secs}s ago` : ''}, and a ` +
    'suspended page does not reconnect on its own: only an extension event ' +
    'wakes it, and waking it over the debugger brought nothing back. Click ' +
    "the extension's toolbar button or open one of its pages in the browser, " +
    `then retry; if it stays down, restart extension ${command}`,
  'recently-disconnected': (secs, _engine, command = 'dev') =>
    "no executor connected: the extension's service worker disconnected" +
    `${secs != null ? ` ${secs}s ago` : ''}, MV3 workers idle out and ` +
    'reconnect on their own, or the browser may have exited (see ' +
    'browserExitedAt in dist/extension-js/<browser>/ready.json); retry, and ' +
    `if it persists reload the extension or restart the ${sessionNoun(command)}`,
  // The launcher stamped an exit nobody asked for. No worker reconnects until
  // a new session relaunches the browser, so the idle-worker story and
  // its "retry" would send the caller in circles.
  'browser-exited': (_secs, _engine, command = 'dev') =>
    'no executor connected: the browser exited and nothing reconnects on ' +
    `its own. Restart extension ${command} to relaunch it`
}

// The browser turned the extension away, so no background exists to dial
// in. A dev session tries the load again per build, the others are run again.
function executorAbsentLoadRefused(
  reason: string,
  engine: BridgeEngine | undefined,
  command: BridgeSessionCommand
): string {
  const said = reason.trim()
  const next =
    command === 'dev'
      ? 'Fix what it names and save, the dev session tries the load again ' +
        'on the next build. If it stays refused, restart extension dev'
      : `Fix what it names, build again and restart extension ${command}`

  return (
    'no executor connected: the browser refused to load this extension, so ' +
    `no ${backgroundNoun(engine)} runs and no retry changes that. ` +
    (said
      ? `The browser said: ${/[.!?]$/.test(said) ? said : `${said}.`} `
      : '') +
    next
  )
}

function executorAbsentNoControlPort(
  reason: string,
  command: BridgeSessionCommand
): string {
  if (!reason) {
    return EXECUTOR_ABSENT['no-control-port'](undefined, undefined, command)
  }

  return (
    `no executor connected: this ${sessionNoun(command)} has no control port, the ` +
    `control bridge could not bind (${reason}), so the extension was built ` +
    `with no port to dial and nothing can connect. Restart extension ${command}`
  )
}

// The bind failure, not the worker: the one line that must not send the user
// looking at their page or their profile.
function undeliveredReloadWarnNoControlPort(reason: string): string {
  const named = reason ? ` (${reason})` : ''

  return (
    'No control port, your edit compiled but this dev session has no ' +
    `transport to deliver it. The control bridge could not bind${named}, so ` +
    'the extension was built with no port to dial. Restart extension dev to ' +
    'try again.'
  )
}

function executorAbsentBrowserExited(
  at: string,
  how: string | null,
  command: BridgeSessionCommand
): string {
  return (
    `no executor connected: the browser exited at ${at}` +
    `${how ? ` (${how})` : ''} and nothing reconnects on its own. ` +
    `Restart extension ${command} to relaunch it`
  )
}

const STALE_RESYNC_HINT_MS = 30_000

// How long after session start to stay quiet about a reload that reached zero
// producers: during startup that's expected; past it, surface once.
const UNDELIVERED_RELOAD_GRACE_MS = 10_000

// Operator-facing warnings for a dev-loop reload that reached no page, keyed
// by why no producer is attached. The dev server prints; the broker decides.
const UNDELIVERED_RELOAD_WARN: Record<
  'never-connected' | 'recently-disconnected',
  string
> = {
  'never-connected':
    'SW not attached, your edit compiled but no page received it. The ' +
    "extension's service worker has not connected to the dev server this " +
    'session (a heavy ad/bot-laden page, an auth wall, or a profile-cached ' +
    'worker can prevent it). Reloads resume automatically once it connects.',
  'recently-disconnected':
    'SW not attached, your edit compiled but no page received it. The ' +
    "extension's service worker disconnected (MV3 workers idle out, or the " +
    'browser may have exited). Reloads resume automatically once it reconnects.'
}

// Safari keeps a freshly installed extension off until the user turns it on,
// so a producer that never connected there is a switch, not a heavy page.
const UNDELIVERED_RELOAD_WARN_WEBKIT_NEVER_CONNECTED =
  'Extension not connected, your edit compiled but no page received it. The ' +
  'extension has not connected to the dev server this session. Open ' +
  'Safari > Settings > Extensions and turn it on. Safari restarts the ' +
  'extension itself once it is enabled, and reloads resume automatically.'

const UNDELIVERED_RELOAD_WARN_EMULATOR: Record<
  'never-connected' | 'recently-disconnected',
  string
> = {
  'never-connected':
    'No emulated Chromium page is connected, your edit compiled but no page ' +
    'received it. Open the emulated Chromium URL the dev server printed; ' +
    'reloads resume automatically once the page connects.',
  'recently-disconnected':
    'The emulated Chromium page disconnected, your edit compiled but no page ' +
    'received it. Reopen the emulated Chromium URL the dev server printed; ' +
    'reloads resume automatically once the page reconnects.'
}

interface Pending {
  controller: BridgeConnection
  executor: BridgeConnection
  op: CommandOp
  target: BridgeTarget
  issuedAt: number
  timer: ReturnType<typeof setTimeout>
  principal: string
  exprHash?: string
  expr?: string
}

// Only a reload whose whole effect is the worker restarting is settled by a
// worker that names the same build. Anything it must also do is still sent.
export function alreadyRunsLatchedBuild(
  hello: HelloFrame,
  frame: ReloadFrame
): boolean {
  return (
    frame.reloadType === 'service-worker' &&
    typeof frame.build === 'string' &&
    frame.build !== '' &&
    hello.build === frame.build &&
    !frame.changedContentScriptEntries?.length &&
    !frame.changedScriptFiles?.length &&
    !frame.refreshedStylesheets?.length &&
    !frame.standalonePages?.length
  )
}

export class BridgeBroker {
  private readonly instanceId: string
  private readonly runId: string
  private readonly engine?: BridgeEngine
  private readonly viewerOrigin: string | null
  private viewerEverConnected = false
  private readonly ring: LogRingBuffer
  private readonly file?: LogsFileWriter
  private readonly roles = new Map<BridgeConnection, BridgeRole>()
  // Extension origins that said hello with this session's instance id. The
  // dev server reflects allow-origin for these and for no other extension.
  private readonly sessionExtensionOrigins = new Set<string>()

  private readonly allowControl: boolean
  private readonly allowEval: boolean
  private readonly controlToken?: string
  private readonly actions?: ActionsSink
  private readonly authorMode: boolean
  private readonly now: () => number
  private readonly setTimer: (
    fn: () => void,
    ms: number
  ) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void
  private readonly evalGate = new Map<BridgeConnection, EvalGate>()
  private readonly pending = new Map<string, Pending>()
  private staleResyncTimes: number[] = []
  private producerEverConnected = false
  // Broker clock at session start, the anchor for the startup grace window.
  private readonly sessionStartedAt: number
  // Dedup: the absence kind last warned about for an undelivered reload.
  // Cleared on producer attach so warnings fire once per attach transition.
  private lastUndeliveredWarnKind:
    | 'no-control-port'
    | 'never-connected'
    | 'recently-disconnected'
    | null = null
  // Why the dev server has no control port, once it has told the broker. No
  // producer can ever dial in, so this outranks every other absence cause.
  private controlPortUnavailable: string | null = null
  private readonly onExecutorAttached?: (attached?: ExecutorAttachInfo) => void
  private readonly onExecutorDetached?: () => void
  private readonly wakeExecutor?: () => Promise<boolean>
  // The first background to report on its boot, and what it said.
  private bootRegistrations:
    | {conn: BridgeConnection; outcome: BootRegistrationsOutcome}
    | undefined
  private bootRegistrationsAwaited = false
  private lateBootRegistrationSaid = false
  private readonly bootRegistrationWaiters = new Set<
    (outcome: BootRegistrationsOutcome) => void
  >()
  private readonly onLateBootRegistration?: (afterMs?: number) => void
  private readonly onDuplicateBackground?: (restarted: boolean) => void
  private duplicateBackgroundHandled = false
  private readonly incognitoProducers = new Set<BridgeConnection>()
  private readonly readLoadRefusal?: () => string | null
  // Verbs held while a woken background starts, answered on its hello.
  private readonly executorWaiters = new Set<() => void>()
  private readonly waking = new Set<string>()
  private readonly onReloadApplied?: (kind: string, label?: string) => void
  private readonly sessionCommand: BridgeSessionCommand
  // Set once the session learns the build it loaded carries no producer.
  private producerless = false
  private staticTheme = false
  private lastProducerDisconnectedAt: number | null = null
  // The launcher's exit stamp, once the dev server has read it off ready.json.
  // Cleared by a producer hello, since a worker that talks means a browser
  // that runs (Firefox can hand the session to a fresh process).
  private browserExitedAt: string | null = null
  private browserExitHow: string | null = null
  // When the last stale-instance producer hello arrived; diagnosis state,
  // stamped even for rate-limited hellos (unlike staleResyncTimes).
  private lastStaleHelloAt: number | null = null
  // Latest reload broadcast not yet provably delivered. Latched until a producer
  // confirms (reload-ack for content scripts) or the next producer hello.
  private pendingReload?: ReloadFrame
  private replayedTabs = 0
  // The latched frame the last producer hello took with it.
  private latchedReloadDelivered?: ReloadFrame
  // Producers that negotiated the ack protocol at hello. A worker cached from
  // an older build is absent here and stays ack-exempt, so its reloads are
  // never reported as unapplied.
  private readonly ackingProducers = new Set<BridgeConnection>()
  // The build each connected producer said its background runs.
  private readonly sessionBuilds = new Set<string>()
  private readonly producerBuilds = new Map<BridgeConnection, string>()
  private readonly recentLogIds = new Set<string>()
  private readonly recentLogIdOrder: string[] = []
  private reloadSeq = 0
  private reloadAck: {
    reloadId: string
    build?: string
    outcome: Promise<ReloadAckOutcome>
    settle: (outcome: ReloadAckOutcome) => void
  } | null = null
  private reloadRestart: {
    reloadId: string
    outcome: Promise<ReloadRestartOutcome>
    late: Promise<LateReloadRestart | null>
    settle: (outcome: ReloadRestartOutcome, helloBuild?: string) => void
  } | null = null

  constructor(options: BridgeBrokerOptions) {
    this.instanceId = options.instanceId
    this.runId = options.runId
    this.engine = options.engine
    this.viewerOrigin = normalizeWebOrigin(options.viewerOrigin)
    this.ring = options.ring ?? new LogRingBuffer()
    this.file = options.file
    // allowEval implies allowControl: the eval denial names --allow-eval as
    // the whole remedy, so eval-only sessions must still admit controllers.
    this.allowEval = options.allowEval ?? false
    this.allowControl = (options.allowControl ?? false) || this.allowEval
    this.controlToken = options.controlToken
    this.actions = options.actions
    this.authorMode = options.authorMode ?? false
    this.onExecutorAttached = options.onExecutorAttached
    this.onExecutorDetached = options.onExecutorDetached
    this.wakeExecutor = options.wakeExecutor
    this.onReloadApplied = options.onReloadApplied
    this.onLateBootRegistration = options.onLateBootRegistration
    this.onDuplicateBackground = options.onDuplicateBackground
    this.readLoadRefusal = options.readLoadRefusal
    this.sessionCommand = options.sessionCommand ?? 'dev'
    this.now = options.now ?? (() => Date.now())
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h))
    this.sessionStartedAt = this.now()
  }

  get consumerCount(): number {
    return this.countRole('consumer')
  }

  get producerCount(): number {
    return this.countRole('producer')
  }

  get controllerCount(): number {
    return this.countRole('controller')
  }

  get viewerCount(): number {
    return this.countRole('viewer')
  }

  get pendingCount(): number {
    return this.pending.size
  }

  onFrame(conn: BridgeConnection, frame: AnyFrame): void {
    switch (frame.type) {
      case 'hello':
        this.onHello(conn, frame)

        return
      case 'log':
        if (this.roles.get(conn) === 'producer') {
          this.ingestLog(frame.event)
        }

        return
      case 'command':
        if (this.roles.get(conn) === 'controller') {
          this.onCommand(conn, frame)
        }

        return
      case 'result':
        // Only the executor (a producer connection) resolves commands.
        if (this.roles.get(conn) === 'producer') {
          this.onResult(frame)
        }

        return
      case 'boot-registrations':
        if (this.roles.get(conn) === 'producer') {
          this.onBootRegistrations(conn, frame)
        }

        return
      case 'reload-ack':
        // The SW provably processed the broadcast: release the delivery latch
        // so the next producer hello doesn't replay an applied reload, and
        // resolve the receipt the dispatch is waiting on.
        if (this.isReloadReceiver(this.roles.get(conn))) {
          this.onReloadAck(frame)
        }

        return
      default:
        return
    }
  }

  onClose(conn: BridgeConnection): void {
    const role = this.roles.get(conn)
    this.roles.delete(conn)
    this.evalGate.delete(conn)
    this.ackingProducers.delete(conn)
    this.producerBuilds.delete(conn)
    this.incognitoProducers.delete(conn)

    if (role === 'producer') {
      this.lastProducerDisconnectedAt = this.now()
      // A command this socket was running can never be answered now; waiting
      // for the timer would report a timeout for an executor that is gone.
      this.failCommandsOf(conn)
      // Only the LAST producer leaving means the extension stopped answering.
      const stillConnected = [...this.roles.values()].some(
        (r) => r === 'producer'
      )
      if (!stillConnected) this.onExecutorDetached?.()
    }

    // Drop any commands this controller was awaiting (no result to route).
    for (const [cmdId, p] of this.pending) {
      if (p.controller === conn) {
        this.clearTimer(p.timer)
        this.pending.delete(cmdId)
      }
    }
  }

  private failCommandsOf(executor: BridgeConnection): void {
    for (const [cmdId, p] of this.pending) {
      if (p.executor !== executor) continue

      this.clearTimer(p.timer)
      this.pending.delete(cmdId)
      this.settle(cmdId, p, this.absentExecutorError())
    }
  }

  private settle(
    cmdId: string,
    p: Pending,
    error: NonNullable<ResultFrame['error']>
  ): void {
    const result: ResultFrame = {type: 'result', cmdId, ok: false, error}
    p.controller.send(result)

    this.audit({
      cmdId,
      op: p.op,
      target: p.target,
      ok: false,
      durationMs: this.now() - p.issuedAt,
      principal: p.principal,
      exprHash: p.exprHash,
      expr: p.expr,
      errorName: error.name
    })
  }

  // Dev-loop reload broadcast for the controller-less (--no-browser) path. NOT
  // gated on allowControl; returns the number of producers notified.
  broadcastReload(instruction: {
    type: DevReloadKind
    changedContentScriptEntries?: string[]
    label?: string
    changedFiles?: string[]
    changedScriptFiles?: string[]
    refreshedStylesheets?: {file: string; digest: string}[]
    standalonePages?: string[]
    build?: string
  }): number {
    const receivers: BridgeConnection[] = []

    for (const [conn, role] of this.roles) {
      if (this.isReloadReceiver(role)) receivers.push(conn)
    }

    // Only mint a correlation id when someone can echo it: a receiver from an
    // older build would see an unknown field and never ack it.
    const expectsAck = receivers.some((conn) => this.ackingProducers.has(conn))
    const frame: ReloadFrame = {
      type: 'reload',
      reloadType: instruction.type,
      ...(expectsAck ? {reloadId: `r${++this.reloadSeq}`} : {}),
      changedContentScriptEntries: instruction.changedContentScriptEntries,
      label: instruction.label,
      changedFiles: instruction.changedFiles,
      ...(instruction.changedScriptFiles?.length
        ? {changedScriptFiles: instruction.changedScriptFiles}
        : {}),
      ...(instruction.refreshedStylesheets?.length
        ? {refreshedStylesheets: instruction.refreshedStylesheets}
        : {}),
      ...(instruction.standalonePages?.length
        ? {standalonePages: instruction.standalonePages}
        : {}),
      ...(instruction.build ? {build: instruction.build} : {})
    }

    let notified = 0
    let awaitingAck = 0

    for (const conn of receivers) {
      try {
        if (!conn.send(frame)) continue

        notified++
        if (this.ackingProducers.has(conn)) awaitingAck++
      } catch {
        // A failing producer socket must not break the broadcast; the adapter
        // tears down dead sockets on error/close.
      }
    }

    // Latch the newest instruction so the next producer hello still applies it.
    // Content-scripts reloads stay latched until reload-ack; full/SW clear on
    // a confirmed send, so an unconfirmed one keeps its re-delivery.
    this.pendingReload =
      notified === 0 || frame.reloadType === 'content-scripts'
        ? frame
        : undefined

    this.armReloadAck(awaitingAck > 0 ? frame : undefined)

    return notified
  }

  // True when a background is connected and every connected one named this
  // build in its hello, so restarting it would only run the same code again.
  runsBuild(build: string): boolean {
    if (!build) return false

    let producers = 0

    for (const [conn, role] of this.roles) {
      if (role !== 'producer') continue
      if (this.producerBuilds.get(conn) !== build) return false

      producers++
    }

    return producers > 0
  }

  // Resolves once the newest broadcast is provably applied, once its ack
  // window closes unanswered, or at once when no receiver acks at all.
  noteReloadApplied(kind: string, label?: string): void {
    try {
      this.onReloadApplied?.(kind, label)
    } catch {
      // A stamp must never fail the reload it records.
    }
  }

  awaitReloadAck(): Promise<ReloadAckOutcome> {
    return this.reloadAck?.outcome ?? Promise.resolve('not-expected')
  }

  // The open tabs the newest acked reload ran its edited files in again.
  reloadReplayedTabs(): number {
    return this.replayedTabs
  }

  private armReloadAck(frame?: ReloadFrame): void {
    // A newer broadcast supersedes the receipt the last one was waiting for:
    // its caller must not warn about an edit this one already replaced.
    this.reloadAck?.settle('not-expected')
    this.reloadAck = null
    this.replayedTabs = 0
    this.reloadRestart?.settle('not-expected')
    this.reloadRestart = null

    const reloadId = frame?.reloadId
    if (!reloadId) return

    let settled = false
    let resolve: (outcome: ReloadAckOutcome) => void = () => undefined
    const outcome = new Promise<ReloadAckOutcome>((r) => {
      resolve = r
    })
    const timer = this.setTimer(() => {
      if (settled) return

      settled = true
      resolve('unacked')
    }, RELOAD_ACK_TIMEOUT_MS)

    this.reloadAck = {
      reloadId,
      ...(frame?.build ? {build: frame.build} : {}),
      outcome,
      settle: (next) => {
        if (settled) return

        settled = true
        this.clearTimer(timer)
        resolve(next)
      }
    }
  }

  private onReloadAck(frame: ReloadAckFrame): void {
    const pending = this.pendingReload
    const confirmsPending = pending
      ? frame.reloadId
        ? pending.reloadId === frame.reloadId
        : pending.reloadType === frame.reloadType
      : false

    if (confirmsPending) this.pendingReload = undefined

    // The id is required to settle the receipt: an id-less ack comes from a
    // producer the broadcast never expected one from.
    if (frame.reloadId && this.reloadAck?.reloadId === frame.reloadId) {
      const tabs = Number(frame.replayedTabs)

      this.replayedTabs = Number.isInteger(tabs) && tabs > 0 ? tabs : 0
      this.reloadAck.settle('acked')

      if (
        frame.reloadType === 'full' ||
        frame.reloadType === 'service-worker'
      ) {
        this.armReloadRestart(frame.reloadId, this.reloadAck.build)
      }
    }
  }

  // Resolves once a background says the registry calls it made as it started
  // have answered, or with 'timeout' when none says so inside the window.
  awaitBootRegistrations(timeoutMs: number): Promise<BootRegistrationsOutcome> {
    this.bootRegistrationsAwaited = true

    if (this.bootRegistrations) {
      return Promise.resolve(this.bootRegistrations.outcome)
    }

    return new Promise<BootRegistrationsOutcome>((resolve) => {
      const release = (outcome: BootRegistrationsOutcome) => {
        this.clearTimer(timer)
        this.bootRegistrationWaiters.delete(release)
        resolve(outcome)
      }

      const timer = this.setTimer(() => {
        this.bootRegistrationWaiters.delete(release)
        resolve('timeout')
      }, timeoutMs)

      // The wait never keeps a finished dev server alive.
      ;(timer as {unref?: () => void}).unref?.()

      this.bootRegistrationWaiters.add(release)
    })
  }

  private onBootRegistrations(
    conn: BridgeConnection,
    frame: BootRegistrationsFrame
  ): void {
    if (frame.late) {
      // Only the background a page was held for, and only once: a later
      // start of the background has no first page behind it.
      if (
        this.bootRegistrations?.conn !== conn ||
        this.bootRegistrations.outcome !== 'settled' ||
        !this.bootRegistrationsAwaited ||
        this.lateBootRegistrationSaid
      ) {
        return
      }

      this.lateBootRegistrationSaid = true

      try {
        this.onLateBootRegistration?.(
          typeof frame.afterMs === 'number' ? frame.afterMs : undefined
        )
      } catch {
        // A line that failed to print never disturbs the bridge.
      }

      return
    }

    if (this.bootRegistrations) return

    const outcome = frame.pending ? 'timeout' : 'settled'

    this.bootRegistrations = {conn, outcome}

    for (const release of [...this.bootRegistrationWaiters]) release(outcome)
  }

  // Resolves once a producer says hello after the acked reload restarted the
  // extension, or once the window closes with none.
  awaitReloadRestart(): Promise<ReloadRestartOutcome> {
    return this.reloadRestart?.outcome ?? Promise.resolve('not-expected')
  }

  // Resolves when a producer says hello after the window closed on the newest
  // acked reload, and with null when that reload was in time or superseded.
  awaitLateReloadRestart(): Promise<LateReloadRestart | null> {
    return this.reloadRestart?.late ?? Promise.resolve(null)
  }

  private armReloadRestart(reloadId: string, build?: string): void {
    const armedAt = this.now()
    let settled = false
    let overdue = false
    let resolve: (outcome: ReloadRestartOutcome) => void = () => undefined
    let resolveLate: (late: LateReloadRestart | null) => void = () => undefined
    const outcome = new Promise<ReloadRestartOutcome>((r) => {
      resolve = r
    })
    const late = new Promise<LateReloadRestart | null>((r) => {
      resolveLate = r
    })
    const timer = this.setTimer(() => {
      if (settled) return

      settled = true

      // A browser that exited is already reported, and has nothing to wake.
      if (this.browserExitedAt !== null) {
        resolve('not-expected')
        resolveLate(null)

        return
      }

      // A background the browser suspended can still be woken. The reload is
      // never replayed, since a wedged worker would restart in a loop.
      void this.wakeExecutor?.().catch(() => false)
      overdue = true
      resolve('not-restarted')
    }, RELOAD_RESTART_TIMEOUT_MS)

    // The watch never keeps a finished dev server alive.
    ;(timer as {unref?: () => void}).unref?.()

    this.reloadRestart = {
      reloadId,
      outcome,
      late,
      settle: (next, helloBuild) => {
        if (!settled) {
          settled = true
          this.clearTimer(timer)
          resolve(next)
          resolveLate(null)

          return
        }

        if (!overdue) return

        // The verdict was already printed, so a late hello takes it back and
        // a newer reload drops the wait.
        overdue = false
        resolveLate(
          next === 'restarted'
            ? {
                afterMs: this.now() - armedAt,
                runsBuild: !this.compiledBefore(helloBuild, build)
              }
            : null
        )
      }
    }
  }

  // A broadcast that reached nobody stays latched for the next hello. A
  // background the browser suspended never says it unasked, so it is started.
  async deliverLatchedReload(): Promise<boolean> {
    const frame = this.pendingReload
    if (!frame || !this.canWakeExecutor()) return false

    let woke = false

    try {
      woke = (await this.wakeExecutor?.()) === true
    } catch {
      woke = false
    }

    if (!woke) return false

    if (this.pendingReload === frame) {
      await this.waitForExecutor(WAKE_HELLO_WAIT_MS)
    }

    return this.latchedReloadDelivered === frame
  }

  // After a broadcast reached zero producers, decide whether to warn once that
  // the edit isn't reaching any page (grace-gated, deduped per attach state).
  undeliveredReloadWarning(options?: {
    producerRestartExpected?: boolean
  }): string | null {
    const now = this.now()

    // No transport at all: this is not the startup race the grace window waits
    // out, and nothing the user does to the page or the worker can fix it.
    if (this.controlPortUnavailable != null) {
      if (this.lastUndeliveredWarnKind === 'no-control-port') return null

      this.lastUndeliveredWarnKind = 'no-control-port'

      return undeliveredReloadWarnNoControlPort(this.controlPortUnavailable)
    }

    // Cold start: the browser may still be launching and the SW connecting, so
    // a zero-delivery edit is expected. Stay quiet until the grace window ends.
    if (now - this.sessionStartedAt < UNDELIVERED_RELOAD_GRACE_MS) return null

    // A stale producer just resynced; the restarted worker reconnects in seconds
    // and picks up the latched edit, so warning now would cry wolf.
    if (
      this.lastStaleHelloAt != null &&
      now - this.lastStaleHelloAt < STALE_RESYNC_HINT_MS
    ) {
      return null
    }

    const kind =
      this.producerEverConnected || this.viewerEverConnected
        ? 'recently-disconnected'
        : 'never-connected'

    // The caller took the extension down itself to ship this build, so a producer
    // that was here and left is expected and the latch applies on reconnect.
    if (options?.producerRestartExpected && kind === 'recently-disconnected') {
      return null
    }

    // One warning per attach-state transition, not once per save.
    if (this.lastUndeliveredWarnKind === kind) return null

    this.lastUndeliveredWarnKind = kind

    // Safari has no service worker to blame here: the extension is off until
    // the user enables it, and that is the one step this line has to name.
    if (kind === 'never-connected' && this.engine === 'webkit') {
      return UNDELIVERED_RELOAD_WARN_WEBKIT_NEVER_CONNECTED
    }

    if (this.engine === 'emulator') {
      return UNDELIVERED_RELOAD_WARN_EMULATOR[kind]
    }

    return UNDELIVERED_RELOAD_WARN[kind]
  }

  // MV3 SW keepalive: any WebSocket message resets its ~30s idle timer, so ping
  // on a shorter interval or reload broadcasts reach nothing between edits.
  pingProducers(): number {
    let pinged = 0

    for (const [conn, role] of this.roles) {
      if (role !== 'producer') continue

      try {
        conn.send({type: 'ping'})
        pinged++
      } catch {
        // Dead sockets are torn down by the adapter on error/close.
      }
    }

    return pinged
  }

  ingestLog(incoming: IncomingLogEvent): void {
    // One console call is one record, whichever way its line arrives twice:
    // a parked copy two workers both ship, or a relay that sent it again.
    if (this.seenLogId(incoming.id)) return

    // Producers stamp the only id the SW knows (its instanceId); the server owns
    // the session identity, so rows are normalized to ready.json's runId here.
    const code = incoming.code ?? browserConsoleCodeOf(incoming.messageParts)
    const event = this.ring.push({
      ...incoming,
      ...(code ? {code} : {}),
      runId: this.runId
    })
    this.file?.write(event)
    // Ring eviction only shortens the replay a later consumer gets; a live
    // consumer already holds every event, so it is told in the ready frame.
    this.fanOut({type: 'log', event})
  }

  // Another live background of the same extension, in the same kind of
  // window. A split incognito extension runs one per kind, which is not this.
  private twinBackgroundOf(conn: BridgeConnection): BridgeConnection | null {
    for (const [other, role] of this.roles) {
      if (role !== 'producer' || other === conn) continue
      if (conn.origin && other.origin && conn.origin !== other.origin) continue

      if (
        this.incognitoProducers.has(conn) !== this.incognitoProducers.has(other)
      ) {
        continue
      }

      return other
    }

    return null
  }

  // A relaunch on a kept profile can leave two service workers at the
  // background URL, and then the background's chrome.* calls throw. One
  // restart of the extension, once per session, leaves a single worker.
  private watchForDuplicateBackground(conn: BridgeConnection): void {
    if (this.duplicateBackgroundHandled || !this.twinBackgroundOf(conn)) return

    this.setTimer(() => {
      if (this.duplicateBackgroundHandled) return
      if (this.roles.get(conn) !== 'producer') return
      if (!this.twinBackgroundOf(conn)) return

      this.duplicateBackgroundHandled = true

      const restarted = conn.send({
        type: 'reload',
        reloadType: 'full',
        label: 'extension (two background workers were running)'
      })

      try {
        this.onDuplicateBackground?.(restarted)
      } catch {
        // The line is best-effort and never disturbs the bridge
      }
    }, DUPLICATE_BACKGROUND_GRACE_MS)
  }

  private seenLogId(id: unknown): boolean {
    if (typeof id !== 'string' || !id) return false
    if (this.recentLogIds.has(id)) return true

    this.recentLogIds.add(id)
    this.recentLogIdOrder.push(id)

    if (this.recentLogIdOrder.length > RECENT_LOG_IDS) {
      const dropped = this.recentLogIdOrder.shift()

      if (dropped !== undefined) this.recentLogIds.delete(dropped)
    }

    return false
  }

  private allowStaleProducerResync(): boolean {
    const now = this.now()
    this.staleResyncTimes = this.staleResyncTimes.filter(
      (t) => now - t < 60_000
    )

    if (this.staleResyncTimes.length >= 3) return false

    this.staleResyncTimes.push(now)

    return true
  }

  // Every build this session compiled. A background that names another one
  // was written by an earlier session and cached by the browser.
  noteSessionBuild(build: string): void {
    if (!build) return

    const first = this.sessionBuilds.size === 0

    this.sessionBuilds.add(build)

    if (!first) return

    // A background that was already running reconnected before the first
    // compile finished, when nothing could be told about its build yet.
    for (const [conn, role] of [...this.roles]) {
      if (role !== 'producer') continue

      const running = this.producerBuilds.get(conn)

      if (running && !this.sessionBuilds.has(running)) {
        this.resyncEarlierSessionProducer(conn, running)
      }
    }
  }

  // True only when both builds are known to this session and the first was
  // compiled ahead of the second.
  private compiledBefore(build?: string, than?: string): boolean {
    if (!build || !than) return false

    const order = [...this.sessionBuilds]
    const at = order.indexOf(build)

    return at !== -1 && at < order.indexOf(than)
  }

  private runsEarlierSessionBuild(hello: HelloFrame): boolean {
    return (
      typeof hello.build === 'string' &&
      hello.build !== '' &&
      this.sessionBuilds.size > 0 &&
      !this.sessionBuilds.has(hello.build)
    )
  }

  private resyncEarlierSessionProducer(
    conn: BridgeConnection,
    build: string
  ): void {
    this.lastStaleHelloAt = this.now()

    if (this.allowStaleProducerResync()) {
      if (this.authorMode) {
        debugLine(
          `[control-bridge] stale producer (build ${build}) → full-reload resync`
        )
      }

      conn.send({
        type: 'reload',
        reloadType: 'full',
        label: 'extension (resyncing previous dev session)'
      })
    }

    conn.close(CLOSE_BAD_INSTANCE, 'build from an earlier session')
  }

  private onHello(conn: BridgeConnection, hello: HelloFrame): void {
    if (hello.v !== CONTROL_ENVELOPE_VERSION) {
      conn.close(CLOSE_BAD_HELLO, 'unsupported envelope version')

      return
    }

    const fromViewerOrigin = isSameWebOrigin(conn.origin, this.viewerOrigin)

    if (hello.role === 'viewer' && !fromViewerOrigin) {
      conn.close(CLOSE_BAD_HELLO, 'viewer not allowed from this origin')

      return
    }

    if (fromViewerOrigin && hello.role !== 'viewer') {
      conn.close(
        CLOSE_BAD_HELLO,
        'only the viewer role is allowed from a web origin'
      )

      return
    }

    if (hello.role === 'viewer') {
      if (hello.instanceId !== this.instanceId) {
        conn.close(CLOSE_BAD_INSTANCE, 'instanceId mismatch')

        return
      }

      this.roles.set(conn, 'viewer')
      this.viewerEverConnected = true
      this.lastUndeliveredWarnKind = null
      conn.send({
        type: 'ready',
        runId: this.runId,
        engine: this.engine
      })

      if (this.pendingReload) {
        const frame = this.pendingReload
        this.pendingReload = undefined
        conn.send(frame)
      }

      return
    }

    if (hello.instanceId !== this.instanceId) {
      // A stale instanceId is a live SW from a PREVIOUS session (Chrome caches SW
      // scripts); tell it to full-reload so it re-reads the fresh bundle. Storm-guarded.
      if (hello.role === 'producer') {
        // Diagnosis state, stamped even when the resync below is rate-limited:
        // a stale hello explains a later "no executor connected" either way.
        this.lastStaleHelloAt = this.now()

        if (this.allowStaleProducerResync()) {
          if (this.authorMode) {
            debugLine(
              `[control-bridge] stale producer (instance ${hello.instanceId}) → full-reload resync`
            )
          }

          conn.send({
            type: 'reload',
            reloadType: 'full',
            label: 'extension (resyncing previous dev session)'
          })
        }
      }

      conn.close(CLOSE_BAD_INSTANCE, 'instanceId mismatch')

      return
    }

    // The background reads the instance id from disk, so one a kept profile
    // cached in an earlier session passes the check above with old code.
    if (hello.role === 'producer' && this.runsEarlierSessionBuild(hello)) {
      this.resyncEarlierSessionProducer(conn, String(hello.build))

      return
    }

    // A peer beyond loopback sits on the network --host opened, and the
    // bundle it can fetch there names the instance id. Reading or steering
    // the session from there takes the token only this machine holds.
    if (hello.role !== 'producer' && this.isRemotePeer(conn)) {
      if (!this.controlToken || hello.token !== this.controlToken) {
        conn.close(
          CLOSE_TOKEN_REQUIRED,
          'session token required from beyond loopback'
        )

        return
      }
    }

    if (isExtensionOrigin(conn.origin)) {
      this.sessionExtensionOrigins.add(String(conn.origin).trim())
    }

    if (hello.role === 'controller') {
      if (!this.allowControl) {
        // Control was not enabled this session (no --allow-control).
        // Refuse cleanly so the client can detect availability
        conn.close(CLOSE_CONTROL_UNAVAILABLE, 'control channel not available')

        return
      }

      this.roles.set(conn, 'controller')

      // eval is gated independently: --allow-eval AND a token match; the failing leg
      // is recorded per connection so a later denial names the actual cause.
      this.evalGate.set(conn, this.gateEval(hello.token))
      conn.send(this.controllerReady())

      return
    }

    if (hello.role !== 'producer' && hello.role !== 'consumer') {
      conn.close(CLOSE_BAD_HELLO, 'unknown role')

      return
    }

    this.roles.set(conn, hello.role)

    if (hello.role === 'producer') {
      this.producerEverConnected = true
      if (hello.acksReloads) this.ackingProducers.add(conn)

      if (typeof hello.build === 'string' && hello.build) {
        this.producerBuilds.set(conn, hello.build)
      }

      if (hello.incognito === true) this.incognitoProducers.add(conn)

      this.watchForDuplicateBackground(conn)

      // The extension is back after the reload that restarted it.
      this.reloadRestart?.settle(
        'restarted',
        typeof hello.build === 'string' ? hello.build : undefined
      )

      // A producer is back: clear the undelivered-reload dedup so a later detach
      // can warn again (the attach state genuinely transitioned).
      this.lastUndeliveredWarnKind = null
      // A worker that talks means a browser that runs, whatever was stamped.
      this.browserExitedAt = null
      this.browserExitHow = null

      // Stamp ready.json's runtime signal on EVERY producer hello: idempotent, and
      // firing each time closes the startup race where the callback wasn't wired yet.
      try {
        this.onExecutorAttached?.({origin: conn.origin})
      } catch {
        // best-effort stamp; never let it disturb the hello path
      }
    }

    if (hello.role === 'producer') {
      for (const release of [...this.executorWaiters]) release()
    }

    if (hello.role === 'producer' && this.pendingReload) {
      // An edit landed while no SW was connected (idle-stopped or not yet
      // started). Deliver the latched instruction so that edit still applies.
      const frame = this.pendingReload
      this.pendingReload = undefined

      // A worker that restarted for an earlier save may have read this very
      // build from disk. Reloading it again would only run the same code twice.
      if (alreadyRunsLatchedBuild(hello, frame)) {
        this.latchedReloadDelivered = frame
      } else if (conn.send(frame)) {
        this.latchedReloadDelivered = frame
      }
    }

    if (hello.role === 'consumer') {
      const ready: ReadyFrame = {
        type: 'ready',
        runId: this.runId,
        bufferedFrom: this.ring.bufferedFrom,
        evicted: this.ring.evicted,
        engine: this.engine
      }

      conn.send(ready)

      // Replay the retained ring so a mid-session consumer sees recent history.
      for (const event of this.ring.snapshot()) {
        conn.send({type: 'log', event})
      }
    }
  }

  // The control bridge never bound, so from here on every absence names the
  // bind failure instead of a worker that was never given a port to dial.
  // A production build with no background has nothing that could dial in.
  noteNoBackground(staticTheme = false): void {
    this.producerless = true
    this.staticTheme = staticTheme
  }

  noteControlPortUnavailable(reason?: string | null): void {
    this.controlPortUnavailable = String(reason ?? '')
  }

  // The dev server read the launcher's exit stamp: from here on every denial
  // names the exit and the restart, never a worker that might come back.
  noteBrowserExited(at: string, how?: string | null): void {
    this.browserExitedAt = at
    this.browserExitHow = how ?? null
  }

  // A reader that throws is a contract nobody can read, not a refusal.
  private loadRefusal(): string | null {
    try {
      return this.readLoadRefusal?.() ?? null
    } catch {
      return null
    }
  }

  // What a verb with no executor is answered with. A refused extension has
  // a code of its own, below a missing control port and a browser that exited.
  private absentExecutorError(): NonNullable<ResultFrame['error']> {
    const refusal =
      this.controlPortUnavailable == null && !this.browserExitedAt
        ? this.loadRefusal()
        : null

    if (refusal != null) {
      return {
        name: 'Unavailable',
        message: executorAbsentLoadRefused(
          refusal,
          this.engine,
          this.sessionCommand
        ),
        code: REFUSAL_EXTENSION_LOAD_REFUSED
      }
    }

    const message = this.diagnoseExecutorAbsence()

    // Named so a reader can tell an absence no wait ends from a slow launch.
    return this.absentForNoBackground()
      ? {name: 'Unavailable', message, code: REFUSAL_NO_BACKGROUND}
      : {name: 'Unavailable', message}
  }

  private absentForNoBackground(): boolean {
    return (
      this.controlPortUnavailable == null &&
      !this.browserExitedAt &&
      this.producerless &&
      !this.producerEverConnected
    )
  }

  // Name WHY no producer is connected: no control port > the browser exited >
  // fresh stale-instance hello > nothing ever connected > a producer was here
  // and left.
  private diagnoseExecutorAbsence(): string {
    const now = this.now()

    if (this.controlPortUnavailable != null) {
      return executorAbsentNoControlPort(
        this.controlPortUnavailable,
        this.sessionCommand
      )
    }

    if (this.browserExitedAt) {
      return executorAbsentBrowserExited(
        this.browserExitedAt,
        this.browserExitHow,
        this.sessionCommand
      )
    }

    if (this.absentForNoBackground()) {
      return EXECUTOR_ABSENT[
        this.staticTheme ? 'static-theme' : 'no-background'
      ](undefined, this.engine, this.sessionCommand)
    }

    if (
      this.lastStaleHelloAt != null &&
      now - this.lastStaleHelloAt < STALE_RESYNC_HINT_MS
    ) {
      return EXECUTOR_ABSENT['stale-resync-pending'](
        Math.round((now - this.lastStaleHelloAt) / 1000),
        this.engine,
        this.sessionCommand
      )
    }

    if (!this.producerEverConnected) {
      return EXECUTOR_ABSENT['never-connected'](
        undefined,
        this.engine,
        this.sessionCommand
      )
    }

    if (this.engine === 'firefox') {
      return EXECUTOR_ABSENT['suspended-event-page'](
        this.lastProducerDisconnectedAt != null
          ? Math.round((now - this.lastProducerDisconnectedAt) / 1000)
          : undefined,
        this.engine,
        this.sessionCommand
      )
    }

    return EXECUTOR_ABSENT['recently-disconnected'](
      this.lastProducerDisconnectedAt != null
        ? Math.round((now - this.lastProducerDisconnectedAt) / 1000)
        : undefined,
      this.engine,
      this.sessionCommand
    )
  }

  isSessionExtensionOrigin(origin: unknown): boolean {
    return this.sessionExtensionOrigins.has(String(origin ?? '').trim())
  }

  private isRemotePeer(conn: BridgeConnection): boolean {
    return (
      conn.remoteAddress !== undefined && !isLoopbackAddress(conn.remoteAddress)
    )
  }

  private gateEval(token: string | undefined): EvalGate {
    if (!this.allowEval) return 'eval-disabled'
    if (!token) return 'no-token'

    // No server-side token with --allow-eval set shouldn't happen; treat as a
    // mismatch since no presented token can be valid.
    if (!this.controlToken || token !== this.controlToken) {
      return 'token-mismatch'
    }

    return 'ok'
  }

  private controllerReady(): ReadyFrame {
    const isFirefox = this.engine === 'firefox'

    return {
      type: 'ready',
      runId: this.runId,
      bufferedFrom: this.ring.bufferedFrom,
      engine: this.engine,
      capabilities: {
        eval: this.allowEval,
        storage: this.allowControl,
        reload: this.allowControl,
        open: this.allowControl
          ? isFirefox
            ? ['popup', 'options', 'action', 'command']
            : ['popup', 'options', 'sidebar', 'action', 'command']
          : [],
        deepDom: this.engine === 'chromium'
      }
    }
  }

  private onCommand(controller: BridgeConnection, cmd: CommandFrame): void {
    const principal = 'controller'
    const isEval = cmd.op === 'eval'
    const exprHash =
      isEval && typeof cmd.args?.expression === 'string'
        ? fnv1aHex(cmd.args.expression as string)
        : undefined
    const expr =
      isEval && this.authorMode && typeof cmd.args?.expression === 'string'
        ? (cmd.args.expression as string)
        : undefined

    const deny = (name: string, message: string, code?: BridgeRefusalCode) => {
      const result: ResultFrame = {
        type: 'result',
        cmdId: cmd.cmdId,
        ok: false,
        error: {name, message, ...(code ? {code} : {})}
      }
      controller.send(result)
      this.audit({
        cmdId: cmd.cmdId,
        op: cmd.op,
        target: cmd.target,
        ok: false,
        durationMs: 0,
        principal,
        exprHash,
        expr,
        errorName: name
      })
    }

    if (!CONTROL_OPS.has(cmd.op)) {
      deny('BadRequest', `unknown op: ${String(cmd.op)}`)

      return
    }

    const evalGate = this.evalGate.get(controller) ?? 'eval-disabled'

    if (isEval && evalGate !== 'ok') {
      deny(
        EVAL_DENIED_NAME[evalGate],
        EVAL_DENIED[evalGate](this.sessionCommand)
      )

      return
    }

    // The id is client-chosen; letting a second one replace the entry would
    // orphan the first caller's timer and route its answer to the newcomer.
    if (this.pending.has(cmd.cmdId) || this.waking.has(cmd.cmdId)) {
      deny(
        'BadRequest',
        `cmdId ${cmd.cmdId} is still pending for another command, ` +
          'send a fresh id'
      )

      return
    }

    const executor = this.firstExecutor()

    if (!executor && this.canWakeExecutor()) {
      void this.wakeThenRoute(controller, cmd, deny, {
        principal,
        exprHash,
        expr
      })

      return
    }

    if (!executor) {
      const absent = this.absentExecutorError()
      deny(absent.name, absent.message, absent.code)

      return
    }

    this.routeCommand(controller, executor, cmd, {principal, exprHash, expr})
  }

  // A producer was here and left while the browser still runs: the shape of
  // a suspended Firefox event page, which the launcher can start again.
  private canWakeExecutor(): boolean {
    return (
      Boolean(this.wakeExecutor) &&
      this.producerEverConnected &&
      this.browserExitedAt == null &&
      this.controlPortUnavailable == null
    )
  }

  private async wakeThenRoute(
    controller: BridgeConnection,
    cmd: CommandFrame,
    deny: (name: string, message: string, code?: BridgeRefusalCode) => void,
    audit: {principal: string; exprHash?: string; expr?: string}
  ): Promise<void> {
    this.waking.add(cmd.cmdId)

    let woke = false

    try {
      woke = (await this.wakeExecutor?.()) === true
    } catch {
      woke = false
    }

    const executor = woke
      ? await this.waitForExecutor(
          Math.min(cmd.timeoutMs ?? WAKE_HELLO_WAIT_MS, WAKE_HELLO_WAIT_MS)
        )
      : null

    this.waking.delete(cmd.cmdId)

    // The caller hung up while the page started: nobody is left to answer.
    if (!this.roles.has(controller)) return

    if (!executor) {
      const absent = this.absentExecutorError()
      deny(absent.name, absent.message, absent.code)

      return
    }

    this.routeCommand(controller, executor, cmd, audit)
  }

  private waitForExecutor(ms: number): Promise<BridgeConnection | null> {
    const ready = this.firstExecutor()
    if (ready) return Promise.resolve(ready)

    return new Promise((resolve) => {
      const release = () => {
        this.executorWaiters.delete(release)
        this.clearTimer(timer)
        resolve(this.firstExecutor())
      }

      const timer = this.setTimer(release, Math.max(ms, 1))

      this.executorWaiters.add(release)
    })
  }

  private routeCommand(
    controller: BridgeConnection,
    executor: BridgeConnection,
    cmd: CommandFrame,
    audit: {principal: string; exprHash?: string; expr?: string}
  ): void {
    const {principal, exprHash, expr} = audit
    const timeoutMs = Math.min(
      Math.max(cmd.timeoutMs ?? DEFAULT_CMD_TIMEOUT_MS, 1),
      MAX_CMD_TIMEOUT_MS
    )
    const timer = this.setTimer(() => this.onTimeout(cmd.cmdId), timeoutMs)
    this.pending.set(cmd.cmdId, {
      controller,
      executor,
      op: cmd.op,
      target: cmd.target,
      issuedAt: this.now(),
      timer,
      principal,
      exprHash,
      expr
    })

    executor.send({
      type: 'command',
      cmdId: cmd.cmdId,
      op: cmd.op,
      target: cmd.target,
      args: cmd.args,
      timeoutMs
    })
  }

  private onResult(result: ResultFrame): void {
    const p = this.pending.get(result.cmdId)

    // Ignore unknown/duplicate/late
    if (!p) {
      return
    }

    this.clearTimer(p.timer)

    this.pending.delete(result.cmdId)

    p.controller.send(result)

    this.audit({
      cmdId: result.cmdId,
      op: p.op,
      target: p.target,
      ok: result.ok,
      durationMs: result.durationMs ?? this.now() - p.issuedAt,
      principal: p.principal,
      exprHash: p.exprHash,
      expr: p.expr,
      errorName: result.ok ? undefined : result.error?.name
    })
  }

  private onTimeout(cmdId: string): void {
    const p = this.pending.get(cmdId)
    if (!p) return

    this.pending.delete(cmdId)
    this.settle(cmdId, p, {name: 'Timeout', message: 'command timed out'})
  }

  private firstExecutor(): BridgeConnection | null {
    for (const [conn, role] of this.roles) {
      if (role === 'producer') return conn
    }

    return null
  }

  private audit(record: Omit<ActionRecord, 'v' | 'ts'>): void {
    if (!this.actions) return

    const line: ActionRecord = {
      v: 1,
      ts: new Date(this.now()).toISOString(),
      ...record
    }
    // Drop undefined optionals so the line stays schema-clean.
    if (line.exprHash === undefined) delete line.exprHash
    if (line.expr === undefined) delete line.expr
    if (line.errorName === undefined) delete line.errorName
    if (line.durationMs === undefined) delete line.durationMs

    this.actions.write(line)
  }

  private fanOut(frame: ServerFrame): void {
    for (const [conn, role] of this.roles) {
      if (role !== 'consumer') continue

      try {
        conn.send(frame)
      } catch {
        // A failing consumer must not break fan-out to the others.
        // The adapter is responsible for tearing down a dead socket
      }
    }
  }

  private isReloadReceiver(role: BridgeRole | undefined): boolean {
    return role === 'producer' || role === 'viewer'
  }

  private countRole(role: BridgeRole): number {
    let n = 0

    for (const r of this.roles.values()) if (r === role) n++

    return n
  }
}
