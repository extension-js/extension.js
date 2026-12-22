//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import fs from 'node:fs'
import path from 'node:path'
import type {Command} from 'commander'
import {withoutPageUrlSuffix} from '../../develop/lib/manifest/page-url-suffix'
import {browserArtifactsDir} from '../../develop/lib/session-contract'
import {
  isChromiumBrowser,
  isFirefoxBrowser
} from '../browsers/browsers-lib/browser-family'
import {MAX_RESULT_BYTES} from '../browsers/browsers-lib/eval-result-cap'
import {evaluateChromiumTabDocument} from '../browsers/run-chromium/cdp/evaluate-tab-document'
import {
  type ClickedPageKind,
  triggerChromiumAction
} from '../browsers/run-chromium/cdp/trigger-action'
import {
  evaluateExtensionDocument,
  evaluateTabDocument,
  extensionDocumentPagePath,
  inspectSnapshotExpression,
  isExtensionDocumentContext,
  surfaceNotDeclaredHint,
  surfaceNotDeclaredOutcome
} from '../browsers/run-firefox/rdp/evaluate-extension-document'
import {
  refuseUnknownSessionBrowser,
  refuseUnlistedChoices
} from '../helpers/choice-flags'
import {LOAD_REFUSED_STATUS} from '../helpers/cli-failure'
import {emulatorSessionRefusal} from '../helpers/emulator-session'
import {exitAfterDrain, exitWithFailure} from '../helpers/exit-after-drain'
import {
  type DevelopBridge,
  loadExtensionDevelopBridgeModule
} from '../helpers/extension-develop-runtime'
import {LOG_CONTEXTS, type LogContext} from '../helpers/log-contexts'
import {
  actionNotDeclared,
  actionNotDeclaredPlain,
  actionNotDeclaredStep,
  alreadyNamesEngine,
  clickClosedPopup,
  clickFiredOnClicked,
  clickLeftPopupOpen,
  clickShowedNoPopup,
  clickShowedNoPopupPlain,
  clickShowedNoPopupStep,
  clickToggledSidePanel,
  commandDescriptions,
  controlDisabledInSession,
  controlDisabledInSessionPlain,
  navigatedTab,
  navigateFailed,
  openedActionPopup,
  openedSurface,
  openedWithToolbarClick,
  openSurfaceClickFailedPlain,
  openSurfaceFailed,
  openSurfaceGestureStep,
  openSurfaceNeedsGesture,
  openSurfaceNeedsGesturePlain,
  openSurfaceNeedsNewerChromiumStep,
  openSurfaceWarning,
  optionsPageNotDeclared,
  optionsPageNotDeclaredPlain,
  optionsPageNotDeclaredStep,
  replayedActionClick,
  replayedCommand,
  surfaceAlreadyOpen
} from '../helpers/messages'
import {
  CODES,
  ENVELOPE,
  type EnvelopeError,
  type ErrorCode,
  errorLineAt,
  fatalLine
} from '../helpers/messaging'
import {parsePositiveInt} from '../helpers/normalize-options'
import {
  normalizeOutputFormat,
  refuseUnreadableOutput
} from '../helpers/output-flag'
import {recordedLoadRefusal} from '../helpers/ready-contract-codes'
import {
  endedSessionReason,
  runningSessionBrowsers,
  sessionCommandOf,
  sessionEndedMessage,
  sessionNounOf
} from '../helpers/session-liveness'
import {
  otherSessionsNote,
  resolveSessionProjectPath,
  sessionReadyPath
} from '../helpers/session-project-path'
import {markCommandFailure} from '../helpers/telemetry-cli'
import {BROWSER_TARGETS_HELP} from '../helpers/vendors'
import {
  applyVerbosity,
  VERBOSITY_FLAG,
  VERBOSITY_HELP
} from '../helpers/verbosity'
import {formatPrettyLogLine, type LogEventLike} from './logs'

export function readRecentConsole(
  projectPath: string,
  browser: string,
  target: {context?: string; tabId?: number},
  limit: number
): unknown[] {
  const file = path.join(
    browserArtifactsDir(projectPath, browser),
    'logs.ndjson'
  )
  let lines: string[]

  try {
    lines = fs.readFileSync(file, 'utf-8').split('\n').filter(Boolean)
  } catch {
    return []
  }

  const out: Array<Record<string, unknown>> = []

  for (const line of lines) {
    let e: {
      type?: unknown
      context?: unknown
      tabId?: unknown
      seq?: unknown
      level?: unknown
      messageParts?: unknown
      eventType?: unknown
      code?: unknown
    }

    try {
      e = JSON.parse(line)
    } catch {
      continue
    }

    if (!e || e.type === 'header') continue
    if (target.context && e.context !== target.context) continue
    if (target.tabId != null && e.tabId !== target.tabId) continue

    out.push({
      seq: e.seq,
      level: e.level,
      context: e.context,
      messageParts: e.messageParts,
      eventType: e.eventType,
      code: e.code,
      tabId: e.tabId
    })
  }

  return out.slice(Math.max(0, out.length - limit))
}

// Every context a log line can carry is one a verb can be sent to.
type ActContext = LogContext

// The verbs are the engine's to name, so its own list is the one read here.
type CommandOp = import('extension-develop/bridge').CommandOp

// Bridge command results are dynamic frames; this loose view names the
// fields the CLI probes.
interface ActResultLike {
  ok?: boolean
  value?: unknown
  truncated?: boolean
  warnings?: string[]
  error?: {name?: unknown; message?: unknown; engine?: unknown; code?: unknown}
}

interface CommonActOptions {
  browser?: string
  context?: string
  url?: string
  tab?: string
  timeout?: string
  output?: 'pretty' | 'json'
}

// A refusal the CLI can state from what it already knows, before any socket
// is dialed. `message` is the pretty stderr line, `plain` is the envelope copy.
interface Refusal {
  message: string
  plain: string
  code: ErrorCode
  hint?: string
}

interface PrettyResult {
  value: (value: unknown) => string[] | undefined
  failure: (error: EnvelopeError) => string
}

interface RunInput {
  projectPathArg?: string
  command: string
  op: CommandOp
  target: {context: ActContext; url?: string; tabId?: number}
  args?: Record<string, unknown>
  needsToken?: boolean
  opts: CommonActOptions
  pretty?: PrettyResult
  preflight?: (
    bridge: DevelopBridge,
    projectPath: string,
    browser: string
  ) => Refusal | undefined
  augment?: (
    projectPath: string,
    browser: string,
    result: ActResultLike
  ) => Record<string, unknown>
  // Answers in place of the bridge command when it returns a result.
  route?: (session: RouteSession) => Promise<ActResultLike | undefined>
}

interface RouteSession {
  bridge: DevelopBridge
  projectPath: string
  browser: string
  timeoutMs: number
  command: (payload: {
    op: CommandOp
    target: {context: ActContext}
    args: Record<string, unknown>
  }) => Promise<ActResultLike>
}

// A named refusal from the guest maps straight onto the E_ table. Refusals
// the guest does not name yet fall back to the class name and its prose.
const REFUSAL_TO_CODE: Record<string, ErrorCode> = {
  needs_headed_window: CODES.E_HEADED_WINDOW_REQUIRED,
  needs_user_gesture: CODES.E_USER_GESTURE_REQUIRED,
  surface_not_open: CODES.E_TARGET_NOT_FOUND,
  // The surface ran the op and its reply was lost on the way back: not a
  // missing target, a transport failure the message quotes from the engine.
  surface_reply_failed: CODES.E_INTERNAL,
  api_unavailable: CODES.E_NOT_IMPLEMENTED,
  // Another panel holds the window, so the surface exists and cannot show.
  panel_already_open: CODES.E_COMMAND_UNSUPPORTED_FOR_TARGET,
  // The engine refused the url the caller passed: a usage error, not ours.
  url_refused: CODES.E_ARGS,
  // No tab carries the id or matches the filter the caller gave.
  tab_not_found: CODES.E_TARGET_NOT_FOUND,
  // The manifest never declares the surface, so there is nothing to open.
  surface_not_declared: CODES.E_TARGET_NOT_FOUND,
  // The toolbar click went out and the declared popup never showed.
  popup_not_observed: CODES.E_TARGET_NOT_FOUND,
  // The document's own CSP forbids the in-page executor, so no expression
  // runs there. Not a fault in the expression and not a missing feature.
  csp_blocks_eval: CODES.E_CSP_BLOCKS_EVAL,
  // The tab exists and the engine refused to script it (Firefox on a
  // moz-extension:// page): the target is real, this route cannot reach it.
  injection_refused: CODES.E_COMMAND_UNSUPPORTED_FOR_TARGET,
  // The browser turned the extension away, so no executor will ever answer
  // and no debugger route has a document to find.
  extension_load_refused: CODES.E_EXTENSION_LOAD_REFUSED,
  // A remove named a dev runtime key: the caller's input, refused on purpose.
  internal_storage_key: CODES.E_ARGS
}

// Gecko ("call to eval() blocked by CSP") and Chromium ("Refused to evaluate
// a string of JavaScript because 'unsafe-eval' is not allowed") each refuse in
// their own words, and a session older than the named refusal sends only the
// prose through.
const CSP_BLOCKED_EVAL =
  /\bcall to eval\(\)|\bblocked by (?:the )?csp\b|\bextension csp\b|content security policy|content_security_policy|unsafe-eval/i

const CSP_BLOCKS_EVAL_HINT =
  "The extension's own content_security_policy forbids eval in this " +
  'document, so no expression runs there, 1 + 1 included. Read the document ' +
  'with extension inspect --context <context>, or evaluate in a web page ' +
  'with extension eval --context page --tab <id>.'

// In a tab the refusal has another owner: the site's policy for the page
// world, the extension's for the content-script world.
const CSP_BLOCKS_EVAL_HINT_PAGE =
  "The page's own Content-Security-Policy forbids eval, so the in-page " +
  "executor runs no expression in this tab. The extension's policy is not " +
  'involved. Read the page with extension inspect --context page --tab <id>.'
const CSP_BLOCKS_EVAL_HINT_PAGE_GECKO =
  ' Firefox evaluates such a page through its debugger instead when exactly ' +
  'one open tab is on that url, so close the duplicate tab and run it again.'
const CSP_BLOCKS_EVAL_HINT_CONTENT =
  "The extension's own content_security_policy forbids eval in the " +
  'content-script world of every tab, 1 + 1 included. Evaluate in the ' +
  "page's own world with extension eval --context page --tab <id>, or read " +
  'the DOM with extension inspect --context content --tab <id>.'

export function cspBlocksEvalHint(context: string, browser: string): string {
  if (context === 'content') return CSP_BLOCKS_EVAL_HINT_CONTENT
  if (context !== 'page') return CSP_BLOCKS_EVAL_HINT

  return isFirefoxBrowser(browser)
    ? CSP_BLOCKS_EVAL_HINT_PAGE + CSP_BLOCKS_EVAL_HINT_PAGE_GECKO
    : CSP_BLOCKS_EVAL_HINT_PAGE
}

// The engine's own sentence ("Illegal URL", "JavaScript URLs are not
// allowed") does not say which urls are legal, so the CLI does, per engine.
const URL_REFUSED_HINT_GECKO =
  'Firefox refuses privileged pages (about:newtab, about:config, ' +
  'about:addons, and chrome:, file:, data: and javascript: urls) from an ' +
  "extension's tabs API. Only web urls and about:blank open this way. " +
  "Open the extension's own pages by their moz-extension:// url instead."
const URL_REFUSED_HINT_CHROMIUM =
  "Chromium refuses javascript: urls from an extension's tabs API. To run " +
  'code in a page, use extension eval --context content --tab <id> on a ' +
  'session started with --allow-eval.'
const URL_REFUSED_HINT_GENERIC =
  "The browser refuses this url from an extension's tabs API. Web urls " +
  'and about:blank open on every engine.'

function urlRefusedHint(engine: unknown): string {
  if (engine === 'firefox') return URL_REFUSED_HINT_GECKO
  if (engine === 'chromium') return URL_REFUSED_HINT_CHROMIUM

  return URL_REFUSED_HINT_GENERIC
}

const TAB_NOT_FOUND_HINT =
  'List the open tabs and their ids with extension inspect --list-tabs, or ' +
  'drop --tab to target the active tab.'

// Firefox lets an MV3 event page idle out, which leaves no executor to answer.
const GECKO_IDLE_EVENT_PAGE_HINT =
  'Firefox suspends an MV3 event page when it goes idle, and a suspended ' +
  'page has nothing to evaluate in. Wake the extension first, by opening one ' +
  'of its surfaces or triggering one of its listeners, then evaluate again.'

// The engine names a result it could not copy out of the tab this way. The
// expression returned, so blaming a throw would send the reader the wrong way.
const VALUE_NOT_CLONEABLE_HINT =
  'The expression returned, and the browser could not copy its value out of ' +
  'the page. Return a value JSON can express, for example a string, a ' +
  'number, or a plain object of the fields you need.'

// Every other name on a failed eval is the class of what the expression threw.
const BRIDGE_FAULT_NAMES = new Set(['ExecutorError', 'TabsError'])
// The engine holds these two limits. The help text states them before a
// session exists, so they are repeated here.
const OUTLINE_DEFAULT_MAX_CHARS = 20000
const OUTLINE_MOST_MAX_CHARS = 100000

function codeForBridgeError(
  name: string,
  message: string,
  refusal?: string,
  command?: string
): ErrorCode {
  if (refusal && refusal in REFUSAL_TO_CODE) return REFUSAL_TO_CODE[refusal]
  if (name === 'Timeout') return CODES.E_TIMEOUT
  if (name === 'Unavailable') return CODES.E_CONTROL_UNAVAILABLE
  if (name === 'EvalTokenMissing') return CODES.E_TOKEN_MISSING

  // Forbidden is the collapsed denial older sessions still send.
  if (
    name === 'EvalDisabled' ||
    name === 'EvalTokenMismatch' ||
    name === 'Forbidden'
  ) {
    return CODES.E_EVAL_REFUSED
  }

  if (name === 'TargetNotFound') return CODES.E_TARGET_NOT_FOUND
  if (name === 'TargetClosed') return CODES.E_TARGET_CLOSED
  if (name === 'BadRequest') return CODES.E_ARGS

  if (
    (name === 'EvalError' || name === 'Unsupported') &&
    CSP_BLOCKED_EVAL.test(message)
  ) {
    return CODES.E_CSP_BLOCKS_EVAL
  }

  if (name === 'Unsupported') {
    // Older producers still send an unmatched tab filter as Unsupported.
    return /needs a --tab id|is not open|no open tab matches|no active tab/i.test(
      message
    )
      ? CODES.E_TARGET_NOT_FOUND
      : CODES.E_NOT_IMPLEMENTED
  }

  // The guest threw while running the op, which is a result, not a CLI fault.
  if (name === 'EvalError') return CODES.E_EVAL
  if (name === 'InspectError') return CODES.E_INSPECT
  if (name === 'StorageError') return CODES.E_STORAGE
  if (command === 'eval' && !BRIDGE_FAULT_NAMES.has(name)) return CODES.E_EVAL

  return CODES.E_INTERNAL
}

function statusForCode(code: ErrorCode): string {
  if (code === CODES.E_TIMEOUT) return 'timeout'
  if (code === CODES.E_EXTENSION_LOAD_REFUSED) return LOAD_REFUSED_STATUS

  if (code === CODES.E_SESSION_NOT_FOUND || code === CODES.E_TARGET_NOT_FOUND) {
    return 'not-found'
  }

  if (
    code === CODES.E_CONTROL_DENIED ||
    code === CODES.E_EVAL_REFUSED ||
    code === CODES.E_CSP_BLOCKS_EVAL ||
    code === CODES.E_TOKEN_MISSING
  ) {
    return 'denied'
  }

  if (code === CODES.E_ARGS || code === CODES.E_FLAG_VALUE_INVALID) {
    return 'usage'
  }

  return 'failed'
}

export function buildActEnvelope(
  command: string,
  result: ActResultLike
): Record<string, unknown> {
  // type and cmdId belong to the bridge's own result frame, not to the caller.
  const {ok, value, truncated, warnings, error, type, cmdId, ...extras} =
    result as ActResultLike & Record<string, unknown>
  const wasTruncated = truncated === true

  // Extras go first so the envelope owns its own keys while a bridge-supplied
  // `hint` and the act augmentations keep their top-level slot.
  if (ok) {
    return {
      ...extras,
      ...ENVELOPE.ok(command, 'ok', value ?? null, {
        truncated: wasTruncated,
        ...(Array.isArray(warnings) && warnings.length ? {warnings} : {})
      })
    }
  }

  const raw = (error || {}) as Record<string, unknown>
  const name = typeof raw.name === 'string' ? raw.name : 'Error'
  const message =
    typeof raw.message === 'string' ? raw.message : 'command failed'
  const refusal = typeof raw.code === 'string' ? raw.code : undefined
  // A frame with no name at all is malformed, not something a guest threw.
  const code = codeForBridgeError(
    name,
    message,
    refusal,
    typeof raw.name === 'string' ? command : undefined
  )
  // The bridge error shape carries no hint, so the CLI mints the one the
  // shipped golden documents for a guest throw.
  const hint =
    typeof raw.hint === 'string'
      ? raw.hint
      : refusal === 'url_refused'
        ? urlRefusedHint(raw.engine)
        : refusal === 'tab_not_found'
          ? TAB_NOT_FOUND_HINT
          : code === CODES.E_CSP_BLOCKS_EVAL
            ? CSP_BLOCKS_EVAL_HINT
            : name === 'DataCloneError'
              ? VALUE_NOT_CLONEABLE_HINT
              : code === CODES.E_EVAL
                ? 'The expression threw inside the page. Check the expression itself.'
                : code === CODES.E_USER_GESTURE_REQUIRED
                  ? // Chromium gates these surfaces on a real click and there is no way
                    // around it from here: the call runs in the extension's own service
                    // worker, and an extension cannot gesture at itself. Say what the
                    // rule is and what opens the surface, rather than passing the
                    // engine's sentence through and leaving the reader to guess.
                    'The browser opens this surface only in response to a click, and ' +
                    'refuses to open it any other way. Click the extension in the ' +
                    'browser toolbar to open it.'
                  : refusal === 'surface_not_declared'
                    ? /action, browser_action or page_action/.test(message)
                      ? actionNotDeclaredStep(
                          /no popup/.test(message) ? 'popup' : 'action'
                        )
                      : optionsPageNotDeclaredStep()
                    : undefined

  return {
    ...extras,
    ...ENVELOPE.fail(
      command,
      statusForCode(code),
      {...raw, code, message, name, ...(hint ? {hint} : {})} as EnvelopeError,
      {truncated: wasTruncated}
    )
  }
}

// process.exit can cut a queued console.log on a pipe (#79), and this frame is
// the last thing a machine consumer sees, so write it synchronously.
function writeFrame(frame: unknown): void {
  try {
    fs.writeSync(1, `${JSON.stringify(frame)}\n`)
  } catch {
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(frame))
  }
}

interface FailFrame {
  command: string
  code: ErrorCode
  output?: 'pretty' | 'json'
  // Envelope copy without the glyph and colors of the stderr line.
  plain?: string
  hint?: string
}

// Under --output json the frame is the whole answer, as on every other command.
function fail(message: string, frame?: FailFrame): never {
  if (frame && normalizeOutputFormat(frame.output) === 'json') {
    writeFrame(
      ENVELOPE.fail(frame.command, statusForCode(frame.code), {
        code: frame.code,
        message: frame.plain ?? message,
        name: 'CliError',
        ...(frame.hint ? {hint: frame.hint} : {})
      })
    )
  } else {
    fatalLine(message)
  }

  exitWithFailure(frame?.code)
}

function positiveIntFlag(
  flag: string,
  raw: unknown,
  frame: {command: string; output?: 'pretty' | 'json'}
): number | undefined {
  const parsed = parsePositiveInt(flag, raw)

  if (!parsed.ok) {
    fail(parsed.message, {...frame, code: CODES.E_FLAG_VALUE_INVALID})
  }

  return parsed.value
}

// The manifest as the session sees it: the emitted copy first, then the
// source the session names, then the project root.
function readSessionManifest(
  bridge: DevelopBridge,
  projectPath: string,
  browser: string
): Record<string, unknown> | undefined {
  const candidates: string[] = []
  const readDocument = bridge?.readReadyContractDocument

  if (typeof readDocument === 'function') {
    try {
      const doc = readDocument(projectPath, browser) as Record<
        string,
        unknown
      > | null

      if (doc && typeof doc.distPath === 'string') {
        candidates.push(path.join(doc.distPath, 'manifest.json'))
      }

      if (doc && typeof doc.manifestPath === 'string') {
        candidates.push(doc.manifestPath)
      }
    } catch {
      // Ignore
    }
  }

  candidates.push(path.join(projectPath, 'manifest.json'))

  for (const file of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))

      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // Ignore
    }
  }

  return undefined
}

// Chrome clicks the toolbar button of any extension, so a manifest with no
// action key reads as an opened popup unless the CLI refuses it first.
function actionNotDeclaredRefusal(
  surface: string,
  bridge: DevelopBridge,
  projectPath: string,
  browser: string
): Refusal | undefined {
  if (surface !== 'popup' && surface !== 'action') return undefined

  const manifest = readSessionManifest(bridge, projectPath, browser)
  if (!manifest) return undefined

  const declared = Object.keys(manifest).some((key) =>
    /(?:^|:)(?:action|browser_action|page_action)$/.test(key)
  )
  if (declared) return undefined

  return {
    message: actionNotDeclared(surface),
    plain: actionNotDeclaredPlain(surface),
    code: CODES.E_TARGET_NOT_FOUND,
    hint: actionNotDeclaredStep(surface)
  }
}

// Chrome answers openOptionsPage on such a manifest with a lastError only, so
// the CLI names the missing key before asking the browser at all.
function optionsNotDeclaredRefusal(
  surface: string,
  bridge: DevelopBridge,
  projectPath: string,
  browser: string
): Refusal | undefined {
  if (surface !== 'options') return undefined

  const manifest = readSessionManifest(bridge, projectPath, browser)
  if (!manifest) return undefined

  const declared = Object.keys(manifest).some((key) =>
    /(?:^|:)(?:options_ui|options_page)$/.test(key)
  )
  if (declared) return undefined

  return {
    message: optionsPageNotDeclared(),
    plain: optionsPageNotDeclaredPlain(),
    code: CODES.E_TARGET_NOT_FOUND,
    hint: optionsPageNotDeclaredStep()
  }
}

// A popup under `action`, `browser_action` or `page_action`, with or without
// a browser prefix, since the source manifest may still carry `chromium:action`.
function manifestDeclaresPopup(manifest: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(manifest)) {
    if (!/(?:^|:)(?:action|browser_action|page_action)$/.test(key)) continue

    const popup = (value as {default_popup?: unknown} | null)?.default_popup
    if (typeof popup === 'string' && popup.trim()) return true
  }

  return false
}

// Only for a page that could not say what it is. A manifest with both can
// open either one, since the panel wins under openPanelOnActionClick.
function clickedPageKind(
  manifest: Record<string, unknown>,
  url: string
): ClickedPageKind {
  const panels = Object.entries(manifest).filter(([key]) =>
    /(?:^|:)side_panel$/.test(key)
  )
  if (panels.length === 0) return 'popup'
  if (!manifestDeclaresPopup(manifest)) return 'sidebar'

  return panels.some(([, value]) => {
    const panel = (value as {default_path?: unknown} | null)?.default_path

    // The clicked page and the key may each carry a query or a fragment.
    return (
      typeof panel === 'string' &&
      url
        .split(/[?#]/)[0]
        .endsWith(`/${withoutPageUrlSuffix(panel).replace(/^\//, '')}`)
    )
  })
    ? 'sidebar'
    : 'popup'
}

// The side panel needs a real click on Chromium. The popup goes through the
// debugger's simulated toolbar click instead, see openThroughToolbarClick.
function gestureRefusal(surface: string, browser: string): Refusal | undefined {
  // Every other engine, Gecko forks and WebKit included, answers for itself
  // through the bridge.
  if (!isChromiumBrowser(browser) || surface !== 'sidebar') return undefined

  return {
    message: openSurfaceNeedsGesture(surface),
    plain: openSurfaceNeedsGesturePlain(surface),
    code: CODES.E_USER_GESTURE_REQUIRED,
    hint: openSurfaceGestureStep(surface)
  }
}

// On Chromium `popup` and `action` go through the toolbar click. An action
// with no popup falls back to replaying onClicked when the click fails.
async function openRoute(
  surface: string,
  session: RouteSession,
  trigger: typeof triggerChromiumAction
): Promise<ActResultLike | undefined> {
  const {bridge, projectPath, browser} = session

  if (!isChromiumBrowser(browser)) return undefined
  if (surface !== 'popup' && surface !== 'action') return undefined

  const result = await openThroughToolbarClick(surface, session, trigger)

  if (
    !result.ok &&
    surface === 'action' &&
    !manifestDeclaresPopup(
      readSessionManifest(bridge, projectPath, browser) ?? {}
    )
  ) {
    // A replay that finds no listener says nothing about a button that opens
    // a side panel, so the refused click is the answer then.
    const replayed = await session.command({
      op: 'open',
      target: {context: 'background'},
      args: {surface}
    })

    return replayed.ok ? replayed : result
  }

  return result
}

// The manifest key a toolbar click goes through, prefix dropped.
function actionManifestKey(manifest: Record<string, unknown>): string {
  for (const key of ['action', 'browser_action', 'page_action']) {
    if (
      Object.keys(manifest).some(
        (name) => name === key || name.endsWith(`:${key}`)
      )
    ) {
      return key
    }
  }

  return 'action'
}

const ACTION_EVENT: Record<string, string> = {
  action: 'action.onClicked',
  browser_action: 'browserAction.onClicked',
  page_action: 'pageAction.onClicked'
}

function declaresActiveTab(manifest: Record<string, unknown>): boolean {
  return Object.entries(manifest).some(
    ([key, value]) =>
      /(?:^|:)permissions$/.test(key) &&
      Array.isArray(value) &&
      value.includes('activeTab')
  )
}

const POPUP_DECLARED_WAIT_MS = 4000

// Chromium opens a popup only on a user gesture, and the debugger's
// Extensions.triggerAction (Chromium 149+ over the port) is the toolbar click.
async function openThroughToolbarClick(
  surface: string,
  session: RouteSession,
  trigger: typeof triggerChromiumAction
): Promise<ActResultLike> {
  const {bridge, projectPath, browser, timeoutMs} = session
  const ready = bridge.readReadyContractDocument?.(projectPath, browser) as
    | {cdpPort?: unknown; extensionId?: unknown}
    | null
    | undefined
  const cdpPort = typeof ready?.cdpPort === 'number' ? ready.cdpPort : 0
  const extensionId =
    typeof ready?.extensionId === 'string' ? ready.extensionId : ''

  const refuse = (reason: string, browserTooOld = false): ActResultLike => ({
    ok: false,
    error: {
      name: 'Unsupported',
      message: openSurfaceClickFailedPlain(surface, reason),
      engine: 'chromium',
      code: 'needs_user_gesture',
      hint: browserTooOld
        ? openSurfaceNeedsNewerChromiumStep(surface)
        : openSurfaceGestureStep(surface)
    } as ActResultLike['error']
  })

  if (!cdpPort) {
    return refuse('the session contract names no browser debugger port')
  }

  if (!extensionId) {
    return refuse('the session contract names no extension id')
  }

  let tabUrl: string | undefined
  // The tab the extension calls active, which is the one the click lands on.
  let activeTab: {id?: unknown; windowId?: unknown} | undefined

  try {
    const tabs = await session.command({
      op: 'tabs.query',
      target: {context: 'background'},
      args: {active: true, lastFocusedWindow: true}
    })
    const rows = tabs?.ok && Array.isArray(tabs.value) ? tabs.value : []
    const row = rows[0] as
      | {url?: unknown; id?: unknown; windowId?: unknown}
      | undefined
    const url = row?.url

    if (typeof url === 'string' && url) {
      tabUrl = url
      activeTab = row
    }
  } catch {
    // The debugger still finds the tab when the session holds only one.
  }

  const manifest = readSessionManifest(bridge, projectPath, browser) ?? {}
  const declaresPopup = manifestDeclaresPopup(manifest)
  // A declared popup gets longer to load before the click is called unseen.
  const popupWaitMs = declaresPopup
    ? Math.min(timeoutMs, POPUP_DECLARED_WAIT_MS)
    : undefined

  const outcome = await trigger({
    cdpPort,
    extensionId,
    tabUrl,
    timeoutMs,
    browser,
    ...(popupWaitMs ? {popupWaitMs} : {})
  })

  if (!outcome.ok) return refuse(outcome.reason, outcome.browserTooOld)

  const manifestKey = actionManifestKey(manifest)
  const value: Record<string, unknown> = {
    via: 'trigger_action',
    gesture: true,
    // Two tabs can show one URL, so the ids say which one took the click.
    tab: {
      url: outcome.tabUrl,
      ...(outcome.tabUrl === tabUrl && typeof activeTab?.id === 'number'
        ? {id: activeTab.id}
        : {}),
      ...(outcome.tabUrl === tabUrl && typeof activeTab?.windowId === 'number'
        ? {windowId: activeTab.windowId}
        : {})
    },
    manifestKey
  }

  if (declaresActiveTab(manifest)) value.activeTabGranted = true

  const {page, closedSidebarUrl, closedPopupUrl} = outcome

  if (closedSidebarUrl) {
    value.sidebarUrl = closedSidebarUrl
    value.triggered = 'sidebar'
    value.closed = true
  } else if (closedPopupUrl) {
    value.popupUrl = closedPopupUrl
    value.triggered = 'popup'
    value.closed = true
  } else if (page && outcome.popupAlreadyOpen) {
    value.popupUrl = page.url
    value.opened = 'popup'
    value.alreadyOpen = true
  } else if (
    page &&
    (page.kind ?? clickedPageKind(manifest, page.url)) === 'sidebar'
  ) {
    value.sidebarUrl = page.url
    value.triggered = 'sidebar'
  } else if (page) {
    value.popupUrl = page.url

    if (surface === 'action') value.triggered = 'popup'
    else value.opened = 'popup'
  } else if (!declaresPopup) {
    value.triggered = 'onClicked'
  } else if (surface === 'popup') {
    // The click went out, and nothing shows the popup it was sent to open.
    return {
      ok: false,
      error: {
        name: 'NotFound',
        message: clickShowedNoPopupPlain(
          outcome.tabUrl,
          popupWaitMs ?? timeoutMs
        ),
        engine: 'chromium',
        code: 'popup_not_observed',
        hint: clickShowedNoPopupStep()
      } as ActResultLike['error']
    }
  } else {
    value.triggered = 'click'
    value.popupObserved = false
    value.waitedMs = popupWaitMs ?? timeoutMs
  }

  return {ok: true, value}
}

function navigateResultLines(value: unknown): string[] | undefined {
  if (!value || typeof value !== 'object') return undefined

  const reply = value as {tabId?: unknown; url?: unknown; created?: unknown}
  if (typeof reply.url !== 'string') return undefined

  return [
    navigatedTab(
      reply.url,
      typeof reply.tabId === 'number' ? reply.tabId : null,
      reply.created === true
    )
  ]
}

function openResultLines(value: unknown): string[] | undefined {
  if (!value || typeof value !== 'object') return undefined

  const reply = value as {
    opened?: unknown
    triggered?: unknown
    listeners?: unknown
    command?: unknown
    warning?: unknown
    manifestKey?: unknown
    alreadyOpen?: unknown
    via?: unknown
  }
  const manifestKey =
    typeof reply.manifestKey === 'string' && reply.manifestKey
      ? reply.manifestKey
      : undefined

  if (reply.via === 'trigger_action') {
    const tab = reply as {tab?: {url?: unknown}; activeTabGranted?: unknown}
    const tabUrl = String(tab.tab?.url ?? 'the active tab')
    const granted = tab.activeTabGranted === true

    if (reply.triggered === 'onClicked') {
      return clickFiredOnClicked(
        ACTION_EVENT[manifestKey ?? 'action'] ?? 'action.onClicked',
        tabUrl,
        granted
      )
    }

    if (reply.triggered === 'sidebar') {
      return clickToggledSidePanel(
        tabUrl,
        (reply as {closed?: unknown}).closed === true,
        granted
      )
    }

    if (reply.triggered === 'click') {
      return clickShowedNoPopup(
        tabUrl,
        Number((reply as {waitedMs?: unknown}).waitedMs) || 0
      )
    }

    if ((reply as {closed?: unknown}).closed === true) {
      return clickClosedPopup(tabUrl)
    }

    if (reply.alreadyOpen === true) return clickLeftPopupOpen(tabUrl)

    return openedWithToolbarClick(
      reply.triggered === 'popup' ? 'action' : 'popup',
      tabUrl,
      granted
    )
  }

  if (reply.alreadyOpen === true) {
    return [
      surfaceAlreadyOpen(
        typeof reply.opened === 'string' ? reply.opened : 'action'
      )
    ]
  }

  if (typeof reply.opened === 'string') return [openedSurface(reply.opened)]

  if (reply.triggered === 'popup') {
    return [
      manifestKey ? openedActionPopup(manifestKey) : openedSurface('action')
    ]
  }

  if (typeof reply.listeners !== 'number') return undefined

  const lines: string[] = []

  if (reply.triggered === 'onClicked') {
    lines.push(replayedActionClick(reply.listeners, manifestKey))
  } else if (reply.triggered === 'command') {
    lines.push(
      replayedCommand(
        reply.listeners,
        typeof reply.command === 'string' ? reply.command : undefined
      )
    )
  } else {
    return undefined
  }

  if (typeof reply.warning === 'string' && reply.warning) {
    lines.push(openSurfaceWarning(reply.warning))
  }

  return lines
}

// An outline is text made to be read, so it prints as its own lines after
// the rest of the snapshot and not as one escaped JSON string.
export function plainValueLines(value: unknown): string[] {
  if (typeof value === 'string') return [value]

  const outline = (value as {outline?: unknown} | null)?.outline

  if (typeof outline !== 'string') return [JSON.stringify(value, null, 2)]

  const {outline: _outline, ...rest} = value as Record<string, unknown>

  return [JSON.stringify(rest, null, 2), outline]
}

function printResult(
  result: ActResultLike,
  output: 'pretty' | 'json' | undefined,
  command: string,
  pretty?: PrettyResult
): void {
  if (normalizeOutputFormat(output) === 'json') {
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(buildActEnvelope(command, result)))

    return
  }

  if (result.ok) {
    const value = result.value
    const lines = pretty?.value(value) ?? plainValueLines(value)

    for (const line of lines) {
      // eslint-disable-next-line no-console
      console.log(line)
    }

    // Augmentations merge extra keys onto the result; `--with-console` was
    // json-only until these lines, so pretty mode looked like a no-op flag.
    const consoleRecords = (result as {console?: unknown}).console

    if (Array.isArray(consoleRecords)) {
      if (consoleRecords.length === 0) {
        // eslint-disable-next-line no-console
        console.log('(no console lines captured)')
      }

      for (const record of consoleRecords) {
        // eslint-disable-next-line no-console
        console.log(formatPrettyLogLine(record as LogEventLike))
      }
    }

    const warnings = Array.isArray(result.warnings) ? result.warnings : []

    for (const warning of warnings) {
      errorLineAt('warn', `… ${warning}`)
    }

    if (result.truncated && warnings.length === 0) {
      errorLineAt('warn', '… result truncated (byte cap)')
    }

    return
  }

  if (pretty) {
    const {error} = buildActEnvelope(command, result) as {error: EnvelopeError}
    fatalLine(pretty.failure(error))

    return
  }

  const err = result.error || {name: 'Error', message: 'command failed'}
  const {error} = buildActEnvelope(command, result) as {error?: EnvelopeError}
  fatalLine(`${err.name}: ${err.message}${engineSuffix(err)}`)

  if (error?.hint) {
    fatalLine(error.hint)
  }
}

function engineSuffix(err: {message?: unknown; engine?: unknown}): string {
  if (!err.engine) return ''

  return alreadyNamesEngine(String(err.message || ''), String(err.engine))
    ? ''
    : ` (engine: ${err.engine})`
}

function bridgeErrorCode(result: ActResultLike): ErrorCode {
  const raw = (result?.error || {}) as Record<string, unknown>

  return codeForBridgeError(
    typeof raw.name === 'string' ? raw.name : 'Error',
    typeof raw.message === 'string' ? raw.message : '',
    typeof raw.code === 'string' ? raw.code : undefined
  )
}

export function bridgeBlamedTheExtensionCsp(result: ActResultLike): boolean {
  return bridgeErrorCode(result) === CODES.E_CSP_BLOCKS_EVAL
}

// An MV3 event page that has idled out has no executor connected, so the
// bridge refuses before any CSP verdict exists. The protocol route does not
// need the executor, so it is worth trying for exactly these two refusals.
export function bridgeHadNoExecutor(result: ActResultLike): boolean {
  const code = bridgeErrorCode(result)

  return (
    code === CODES.E_CONTROL_UNAVAILABLE || code === CODES.E_TARGET_NOT_FOUND
  )
}

// A background that never connected, a browser that exited and a session with
// no control port are not an idle event page, so waking one is no advice.
function absenceHasItsOwnCause(raw: Record<string, unknown>): boolean {
  return /has connected since|browser exited|no control port/i.test(
    String(raw.message ?? '')
  )
}

// The bridge's executor is an in-page eval, so an extension document whose CSP
// forbids eval refuses every expression. The RDP console actor is outside that
// policy, and rdpPort only lands on the contract once the launcher has it, so
// the contract is re-read here rather than trusted from the earlier look.
// A surface refusal that can mean the page has no relay: a production page
// on a start session carries none, so the bridge cannot tell it is open.
function bridgeCouldNotReachSurface(result: ActResultLike): boolean {
  const raw = (result?.error || {}) as {code?: unknown}

  return (
    bridgeHadNoExecutor(result) ||
    raw.code === 'surface_not_open' ||
    raw.code === 'surface_reply_failed'
  )
}

function surfaceIsNotDeclared(result: ActResultLike | undefined): boolean {
  const raw = (result?.error || {}) as {code?: unknown}

  return raw.code === 'surface_not_declared'
}

async function geckoProtocolEval(
  bridge: DevelopBridge,
  projectPath: string,
  browser: string,
  context: string,
  expression: string,
  timeoutMs: number,
  evaluate: typeof evaluateExtensionDocument
): Promise<ActResultLike | undefined> {
  const ready = bridge.readReadyContractDocument(projectPath, browser) as
    | {rdpPort?: unknown; extensionId?: unknown}
    | null
    | undefined
  const rdpPort = typeof ready?.rdpPort === 'number' ? ready.rdpPort : 0
  const extensionId =
    typeof ready?.extensionId === 'string' ? ready.extensionId : ''

  if (!rdpPort || !extensionId) return undefined

  const manifest = readSessionManifest(bridge, projectPath, browser)
  const pagePath = manifest
    ? extensionDocumentPagePath(manifest, context)
    : undefined

  if (context !== 'background' && !pagePath) {
    return manifest ? surfaceNotDeclaredOutcome(context) : undefined
  }

  return await evaluate({
    rdpPort,
    extensionId,
    context,
    pagePath,
    expression,
    timeoutMs
  })
}

interface BridgeTab {
  id?: unknown
  url?: unknown
  active?: unknown
}

// The same choice the bridge makes for a tab target: the id, else the url
// (whole, then as a substring), else the one active tab.
export function pickTargetTabUrl(
  tabs: readonly BridgeTab[],
  target: {tabId?: number; url?: string}
): string | undefined {
  const withUrl = tabs.filter(
    (tab): tab is BridgeTab & {url: string} =>
      typeof tab.url === 'string' && tab.url.length > 0
  )

  if (typeof target.tabId === 'number') {
    return withUrl.find((tab) => tab.id === target.tabId)?.url
  }

  if (target.url) {
    const wanted = target.url

    return (
      withUrl.find((tab) => tab.url === wanted) ??
      withUrl.find((tab) => tab.url.includes(wanted))
    )?.url
  }

  const active = withUrl.filter((tab) => tab.active === true)

  return active.length === 1 ? active[0].url : undefined
}

// A page whose own policy forbids eval refuses the in-page executor, and the
// tab's console actor sits outside that policy the way a devtools console does.
async function geckoProtocolPageEval(
  bridge: DevelopBridge,
  projectPath: string,
  browser: string,
  listTabs: () => Promise<ActResultLike>,
  target: {tabId?: number; url?: string},
  expression: string,
  timeoutMs: number,
  evaluateTab: typeof evaluateTabDocument
): Promise<ActResultLike | undefined> {
  const ready = bridge.readReadyContractDocument(projectPath, browser) as
    | {rdpPort?: unknown}
    | null
    | undefined
  const rdpPort = typeof ready?.rdpPort === 'number' ? ready.rdpPort : 0

  if (!rdpPort) return undefined

  let tabs: ActResultLike

  try {
    tabs = await listTabs()
  } catch {
    return undefined
  }

  const url = pickTargetTabUrl(
    tabs?.ok && Array.isArray(tabs.value) ? tabs.value : [],
    target
  )

  if (!url) return undefined

  return await evaluateTab({rdpPort, url, expression, timeoutMs})
}

// The browser refuses a script injected into an extension page, the session's
// own included, with the tab right there.
function bridgeRefusedInjection(result: ActResultLike): boolean {
  const raw = (result?.error || {}) as {code?: unknown; name?: unknown}

  // A build with no scripting permission cannot inject at all, and its own
  // pages are read the same way a refused one is.
  return (
    raw.code === 'injection_refused' ||
    raw.code === 'scripting_unavailable' ||
    raw.name === 'InjectionRefused'
  )
}

const EXTENSION_PAGE_URL = /^(?:chrome|moz)-extension:\/\//

// Where the browser serves this session's extension from, read off the
// contract: Chromium by the extension id, Firefox by the stamped base url.
export function ownExtensionPageBase(
  ready: {extensionId?: unknown; extensionBaseUrl?: unknown} | null | undefined,
  browser: string
): string | undefined {
  if (isFirefoxBrowser(browser)) {
    const base = String(ready?.extensionBaseUrl || '')

    return base.startsWith('moz-extension://') ? base : undefined
  }

  const id = String(ready?.extensionId || '')

  return isChromiumBrowser(browser) && /^[a-p]{32}$/.test(id)
    ? `chrome-extension://${id}/`
    : undefined
}

const EXTENSION_PAGE_NO_CONTENT_WORLD_HINT =
  'This tab shows an extension page, which has no content-script world to ' +
  'inject into. Read it with extension inspect --context page --tab <id>.'
const OTHER_EXTENSION_PAGE_HINT =
  'This tab shows a page of another extension, and a browser lets no ' +
  'extension script that. Target a tab on a web page, or one of this ' +
  "extension's own pages."
const EXTENSION_PAGE_UNREACHED_HINT =
  'This tab shows an extension page, which a browser will not inject a ' +
  "script into. The extension's own pages are read over the browser's " +
  'debugger port instead, and that needs the port and the extension address ' +
  'on the session contract and exactly one open tab on that url. A declared ' +
  'surface also answers by name, for example extension inspect --context ' +
  'options.'

// The tab is an extension document, so it is read where the popup and the
// options page are on Firefox, over the debugger, and not by injection.
async function extensionPageTabEval(
  bridge: DevelopBridge,
  projectPath: string,
  browser: string,
  listTabs: () => Promise<ActResultLike>,
  target: {context: ActContext; tabId?: number; url?: string},
  expression: string,
  timeoutMs: number,
  evaluateGeckoTab: typeof evaluateTabDocument,
  evaluateChromiumTab: typeof evaluateChromiumTabDocument
): Promise<{outcome?: ActResultLike; hint?: string}> {
  let tabs: ActResultLike

  try {
    tabs = await listTabs()
  } catch {
    return {}
  }

  const url = pickTargetTabUrl(
    tabs?.ok && Array.isArray(tabs.value) ? tabs.value : [],
    target
  )

  if (!url || !EXTENSION_PAGE_URL.test(url)) return {}

  if (target.context === 'content') {
    return {hint: EXTENSION_PAGE_NO_CONTENT_WORLD_HINT}
  }

  const ready = bridge.readReadyContractDocument(projectPath, browser) as
    | {
        rdpPort?: unknown
        cdpPort?: unknown
        extensionId?: unknown
        extensionBaseUrl?: unknown
      }
    | null
    | undefined
  const base = ownExtensionPageBase(ready, browser)

  if (!base) return {hint: EXTENSION_PAGE_UNREACHED_HINT}
  if (!url.startsWith(base)) return {hint: OTHER_EXTENSION_PAGE_HINT}

  const rdpPort = typeof ready?.rdpPort === 'number' ? ready.rdpPort : 0
  const cdpPort = typeof ready?.cdpPort === 'number' ? ready.cdpPort : 0

  const outcome = isFirefoxBrowser(browser)
    ? rdpPort
      ? await evaluateGeckoTab({rdpPort, url, expression, timeoutMs})
      : undefined
    : cdpPort
      ? await evaluateChromiumTab({
          cdpPort,
          url,
          expression,
          timeoutMs
        })
      : undefined

  return outcome ? {outcome} : {hint: EXTENSION_PAGE_UNREACHED_HINT}
}

// A start or preview run the browser refused exits with no control port, so
// its contract is a receipt. It still says why, which a wait hint would not.
export function refusedRunMessage(
  receipt: Record<string, unknown> | null | undefined,
  browser: string,
  flag: string
): string | undefined {
  const command = receipt?.command

  if (command !== 'start' && command !== 'preview') return undefined
  if (receipt?.code !== 'extension_load_refused') return undefined

  const reason = recordedLoadRefusal(receipt)

  return (
    `The last extension ${command} run for ${browser} ended because the ` +
    `browser refused to load the extension${reason ? `: ${reason}` : ''}. ` +
    'Fix what the browser names, then run ' +
    `\`extension ${command} --browser=${browser} ${flag}\` again.`
  )
}

// A session that ended refused keeps the refusal on its contract. Starting
// it again unchanged is refused again, so the answer names the reason.
export function refusedSessionEndedMessage(
  contract: Record<string, unknown> | null | undefined,
  browser: string,
  flag: string
): string | undefined {
  if (typeof contract?.extensionLoadRefusedAt !== 'string') return undefined

  const command = sessionCommandOf(contract)
  const reason = recordedLoadRefusal(contract)

  return (
    `The ${sessionNounOf(command)} for ${browser} ended after the browser ` +
    `refused to load the extension${reason ? `: ${reason}` : ''}. ` +
    'Fix what the browser names, then run ' +
    `\`extension ${command} --browser=${browser} ${flag}\` to start one.`
  )
}

// What a run reaches outside this file. Production takes every default.
interface ActCommandDeps {
  loadBridge?: () => Promise<DevelopBridge>
  markFailure?: typeof markCommandFailure
  evaluateGecko?: typeof evaluateExtensionDocument
  evaluateGeckoTab?: typeof evaluateTabDocument
  evaluateChromiumTab?: typeof evaluateChromiumTabDocument
  triggerAction?: typeof triggerChromiumAction
}

async function runCommand(
  input: RunInput,
  {
    loadBridge = loadExtensionDevelopBridgeModule,
    markFailure = markCommandFailure,
    evaluateGecko = evaluateExtensionDocument,
    evaluateGeckoTab = evaluateTabDocument,
    evaluateChromiumTab = evaluateChromiumTabDocument
  }: ActCommandDeps
): Promise<void> {
  const bridge = await loadBridge()
  const projectPath = resolveSessionProjectPath(bridge, input.projectPathArg)
  const browser = input.opts.browser || 'chromium'

  const {BridgeController, readReadyContract, readControlToken} = bridge

  const outputFrame = {command: input.command, output: input.opts.output}
  const timeoutMs =
    positiveIntFlag('--timeout', input.opts.timeout, outputFrame) ?? 5000

  // eval is unlocked by --allow-eval, not --allow-control; a refusal naming
  // the wrong flag sends the user through a wasted dev-server restart.
  const unlockFlag = input.op === 'eval' ? '--allow-eval' : '--allow-control'

  // A refusal the CLI already knows comes before any session lookup, so a
  // surface Chromium never opens this way reads the same with or without a
  // session behind it.
  const refusal = input.preflight?.(bridge, projectPath, browser)

  if (refusal) {
    fail(refusal.message, {
      ...outputFrame,
      code: refusal.code,
      plain: refusal.plain,
      hint: refusal.hint
    })
  }

  const emulatorRefusal = emulatorSessionRefusal(
    bridge,
    projectPath,
    browser,
    input.command
  )

  if (emulatorRefusal) {
    fail(emulatorRefusal, {
      ...outputFrame,
      code: CODES.E_COMMAND_UNSUPPORTED_FOR_TARGET
    })
  }

  const ready = readReadyContract(projectPath, browser)
  const readyPath = sessionReadyPath(bridge, projectPath, browser)

  if (!ready) {
    const refusedRun = refusedRunMessage(
      bridge.readReadyContractDocument?.(projectPath, browser),
      browser,
      unlockFlag
    )

    if (refusedRun) {
      fail(refusedRun, {
        ...outputFrame,
        code: CODES.E_EXTENSION_LOAD_REFUSED
      })
    }

    const others = await runningSessionBrowsers(
      bridge,
      projectPath,
      browser,
      readReadyContract
    )

    fail(
      `No active control channel found for ${browser}. ` +
        `Looked at ${readyPath}. ` +
        `Run \`extension dev --browser=${browser} ${unlockFlag}\` first.` +
        otherSessionsNote(others),
      {...outputFrame, code: CODES.E_SESSION_NOT_FOUND}
    )
  }

  // A contract outlives its session, so one that names a stopped or dead
  // session is answered here instead of dialing a port nobody holds.
  const failIfSessionEnded = async (dialFailed: boolean) => {
    const reason = await endedSessionReason(ready, readyPath, {dialFailed})
    if (!reason) return

    const refused = refusedSessionEndedMessage(
      bridge.readReadyContractDocument?.(projectPath, browser),
      browser,
      unlockFlag
    )

    if (refused) {
      fail(refused, {...outputFrame, code: CODES.E_EXTENSION_LOAD_REFUSED})
    }

    const others = await runningSessionBrowsers(
      bridge,
      projectPath,
      browser,
      readReadyContract
    )

    fail(
      sessionEndedMessage({ready, browser, reason, flag: unlockFlag}) +
        otherSessionsNote(others),
      {...outputFrame, code: CODES.E_SESSION_NOT_FOUND}
    )
  }

  await failIfSessionEnded(false)

  const token = input.needsToken
    ? readControlToken(projectPath, browser)
    : undefined
  const controller = new BridgeController({
    controlPort: ready.controlPort,
    instanceId: ready.instanceId,
    token: token ?? undefined,
    unlockFlag
  })

  try {
    await controller.connect()
  } catch (err) {
    controller.close()
    const message =
      (err as Error | undefined)?.message ||
      'could not connect to the control channel'
    // 4003 is the session itself saying control is off. The instanceId
    // matched, so no other process answered, and the copy states that fact
    // instead of asking for a flag the caller may already have passed.
    const closeCode = (err as {closeCode?: unknown} | undefined)?.closeCode

    if (closeCode === 4003 || /code 4003\b/.test(message)) {
      fail(controlDisabledInSession(browser, ready.controlPort, unlockFlag), {
        ...outputFrame,
        code: CODES.E_CONTROL_DENIED,
        plain: controlDisabledInSessionPlain(
          browser,
          ready.controlPort,
          unlockFlag
        )
      })
    }

    // A 40xx close is the broker turning the controller away; anything else
    // (handshake timeout, 1006) means the channel never came up at all.
    if (!/code 40\d\d/.test(message)) await failIfSessionEnded(true)

    fail(message, {
      ...outputFrame,
      code: /code 40\d\d/.test(message)
        ? CODES.E_CONTROL_DENIED
        : CODES.E_CONTROL_UNAVAILABLE
    })
  }

  let result: ActResultLike | undefined

  try {
    result = await input.route?.({
      bridge,
      projectPath,
      browser,
      timeoutMs,
      command: (payload) =>
        controller.command({
          ...payload,
          target:
            payload.target as import('extension-develop/bridge').BridgeTarget,
          timeoutMs
        })
    })
  } catch (err) {
    controller.close()
    fail((err as Error | undefined)?.message || 'command failed', {
      ...outputFrame,
      code: CODES.E_CONTROL_UNAVAILABLE
    })
  }

  try {
    result ??= await controller.command({
      op: input.op,
      // The engine's BridgeTarget lists 7 of the 10 contexts the CLI routes. The
      // cast goes once its context is the engine's own LogContext.
      target: input.target as import('extension-develop/bridge').BridgeTarget,
      args: input.args,
      timeoutMs
    })
  } catch (err) {
    controller.close()
    const message = (err as Error | undefined)?.message || 'command failed'
    fail(message, {
      ...outputFrame,
      code: /timed out/i.test(message)
        ? CODES.E_TIMEOUT
        : CODES.E_CONTROL_UNAVAILABLE
    })
  }

  const geckoEvalFailed =
    input.op === 'eval' && result?.ok !== true && isFirefoxBrowser(browser)
  const geckoInspectFailed =
    input.op === 'inspect' && result?.ok !== true && isFirefoxBrowser(browser)

  try {
    if (
      geckoInspectFailed &&
      input.target.context !== 'background' &&
      isExtensionDocumentContext(input.target.context) &&
      bridgeCouldNotReachSurface(result)
    ) {
      const include = Array.isArray(input.args?.include)
        ? (input.args.include as string[])
        : ['summary']
      const overProtocol = await geckoProtocolEval(
        bridge,
        projectPath,
        browser,
        input.target.context,
        inspectSnapshotExpression(
          include,
          Number(input.args?.maxBytes),
          outlineExpressionFor(bridge, input.args)
        ),
        timeoutMs,
        evaluateGecko
      )

      // The bridge's refusal says more than a debugger that found no page,
      // unless the manifest declares no such page at all.
      if (overProtocol?.ok || surfaceIsNotDeclared(overProtocol)) {
        result = overProtocol as ActResultLike
      }
    } else if (
      geckoEvalFailed &&
      isExtensionDocumentContext(input.target.context) &&
      (bridgeBlamedTheExtensionCsp(result) || bridgeHadNoExecutor(result))
    ) {
      const overProtocol = await geckoProtocolEval(
        bridge,
        projectPath,
        browser,
        input.target.context,
        String(input.args?.expression ?? ''),
        timeoutMs,
        evaluateGecko
      )

      if (overProtocol) {
        result = overProtocol
      } else if (bridgeHadNoExecutor(result) && !surfaceIsNotDeclared(result)) {
        // The protocol route needs rdpPort and extensionId on the contract. With
        // neither, say what an absent executor usually means on this engine.
        const raw = (result?.error || {}) as Record<string, unknown>

        if (typeof raw.hint !== 'string' && !absenceHasItsOwnCause(raw)) {
          raw.hint = GECKO_IDLE_EVENT_PAGE_HINT
        }
      }
    } else if (
      geckoEvalFailed &&
      input.target.context === 'page' &&
      bridgeBlamedTheExtensionCsp(result)
    ) {
      const overProtocol = await geckoProtocolPageEval(
        bridge,
        projectPath,
        browser,
        () =>
          controller.command({
            op: 'tabs.query',
            target: {context: 'background'},
            args: {},
            timeoutMs
          }),
        input.target,
        String(input.args?.expression ?? ''),
        timeoutMs,
        evaluateGeckoTab
      )

      if (overProtocol) result = overProtocol
    } else if (
      (input.op === 'eval' || input.op === 'inspect') &&
      result?.ok !== true &&
      (input.target.context === 'page' || input.target.context === 'content') &&
      bridgeRefusedInjection(result)
    ) {
      const overProtocol = await extensionPageTabEval(
        bridge,
        projectPath,
        browser,
        () =>
          controller.command({
            op: 'tabs.query',
            target: {context: 'background'},
            args: {},
            timeoutMs
          }),
        input.target,
        input.op === 'inspect'
          ? inspectSnapshotExpression(
              Array.isArray(input.args?.include)
                ? (input.args.include as string[])
                : ['summary'],
              Number(input.args?.maxBytes),
              outlineExpressionFor(bridge, input.args)
            )
          : String(input.args?.expression ?? ''),
        timeoutMs,
        evaluateGeckoTab,
        evaluateChromiumTab
      )

      if (overProtocol.outcome) {
        result = overProtocol.outcome
      } else if (overProtocol.hint) {
        const raw = (result?.error || {}) as Record<string, unknown>
        if (typeof raw.hint !== 'string') raw.hint = overProtocol.hint
      }
    }
  } finally {
    controller.close()
  }

  if (
    (input.op === 'eval' || input.op === 'inspect') &&
    surfaceIsNotDeclared(result)
  ) {
    const raw = (result?.error || {}) as Record<string, unknown>

    if (typeof raw.hint !== 'string') {
      raw.hint = surfaceNotDeclaredHint(input.target.context, input.command)
    }
  }

  if (input.op === 'inspect') result = outlineRefusalOf(result) || result

  // One code covers three owners of the refusal, so the hint is chosen by the
  // context the caller named.
  if (input.op === 'eval' && bridgeBlamedTheExtensionCsp(result)) {
    const raw = (result?.error || {}) as Record<string, unknown>

    if (typeof raw.hint !== 'string') {
      raw.hint = cspBlocksEvalHint(input.target.context, browser)
    }
  }

  if (result?.ok && input.augment) {
    try {
      Object.assign(result, input.augment(projectPath, browser, result))
    } catch {
      // augmentation is best-effort; never fail the command over it
    }
  }

  printResult(result, input.opts.output, input.command, input.pretty)

  if (!result.ok) {
    const {error} = buildActEnvelope(input.command, result) as {
      error?: {code?: unknown}
    }
    markFailure(undefined, {code: error?.code, exitCode: 1})
  }

  await exitAfterDrain(result.ok ? 0 : 1)
}

// A debugger builds the outline in the page from the engine's own source,
// so a session on an older engine answers the snapshot without one.
function outlineExpressionFor(
  bridge: DevelopBridge,
  args: Record<string, unknown> | undefined
): string | undefined {
  return bridge.pageOutlineExpression?.({
    maxChars: Number(args?.maxChars),
    root: typeof args?.root === 'string' ? args.root : undefined
  })
}

// A debugger read carries an outline that failed inside its snapshot, so it
// is refused here under the name the bridge gives the same failure.
function outlineRefusalOf(result: ActResultLike): ActResultLike | undefined {
  const failed = (result?.value as {outlineError?: unknown} | null | undefined)
    ?.outlineError

  if (!result?.ok || typeof failed !== 'string') return undefined

  return {
    ok: false,
    error: {
      name: /^no element holds the reference/.test(failed)
        ? 'TargetNotFound'
        : 'EvalError',
      message: failed
    } as ActResultLike['error']
  }
}

export function inspectOutlineWarnings(
  value: unknown,
  include: readonly string[],
  requestedMaxChars?: number
): string[] {
  const snapshot = (value || {}) as {
    outline?: unknown
    outlineLines?: unknown
    outlineOmitted?: unknown
    outlineTruncated?: unknown
  }

  if (include.includes('outline') && typeof snapshot.outline !== 'string') {
    return [
      'no outline came back: this session runs an engine without --include outline, so update extension-develop and start it again'
    ]
  }

  const warnings: string[] = []

  if (
    include.includes('outline') &&
    requestedMaxChars !== undefined &&
    requestedMaxChars > OUTLINE_MOST_MAX_CHARS
  ) {
    warnings.push(
      `--max-chars ${requestedMaxChars} is above the ${OUTLINE_MOST_MAX_CHARS} characters one outline can carry, so ${OUTLINE_MOST_MAX_CHARS} was used`
    )
  }

  if (snapshot.outlineTruncated !== true) return warnings

  const total = Number(snapshot.outlineLines)
  const omitted = Number(snapshot.outlineOmitted)

  warnings.push(
    omitted > 0 && total > 0
      ? `outline cut to ${total - omitted} of ${total} lines by --max-chars. Its last line names what was left out`
      : 'outline cut. Its last line says why'
  )

  return warnings
}

// What an inspect says about html it did not return in full: a request no
// result can carry, and where the cut fell so the rest can be read by offset.
export function inspectHtmlWarnings(
  value: unknown,
  requestedMaxBytes: number | undefined
): string[] {
  const warnings: string[] = []

  if (requestedMaxBytes !== undefined && requestedMaxBytes > MAX_RESULT_BYTES) {
    warnings.push(
      `--max-bytes ${requestedMaxBytes} is above the ${MAX_RESULT_BYTES} bytes one result can carry, so ${MAX_RESULT_BYTES} was used`
    )
  }

  const snapshot = (value || {}) as {
    html?: unknown
    htmlTruncated?: unknown
    summary?: {htmlLength?: unknown}
  }

  if (snapshot.htmlTruncated !== true || typeof snapshot.html !== 'string') {
    return warnings
  }

  const kept = snapshot.html.length
  const total = Number(snapshot.summary?.htmlLength)
  const ofTotal = Number.isFinite(total) && total > kept ? ` of ${total}` : ''
  const cutByFlag =
    requestedMaxBytes !== undefined &&
    requestedMaxBytes <= MAX_RESULT_BYTES &&
    kept >= requestedMaxBytes

  warnings.push(
    cutByFlag
      ? `html cut to ${kept}${ofTotal} characters by --max-bytes`
      : `html cut to ${kept}${ofTotal} characters to fit the ${MAX_RESULT_BYTES}-byte result cap. ` +
          `Read on with eval: document.documentElement.outerHTML.slice(${kept}, ${kept + 200000})`
  )

  return warnings
}

function targetFrom(
  opts: CommonActOptions,
  command: string,
  fallback: ActContext = 'background'
): {context: ActContext; url?: string; tabId?: number} {
  const context = (opts.context as ActContext) || fallback
  const target: {context: ActContext; url?: string; tabId?: number} = {context}
  if (opts.url) target.url = opts.url

  const tabId = positiveIntFlag('--tab', opts.tab, {
    command,
    output: opts.output
  })

  if (tabId !== undefined) target.tabId = tabId

  return target
}

const commonOptions = (
  cmd: Command,
  choiceCheck: Parameters<typeof refuseUnlistedChoices>[0] = {}
): Command =>
  cmd
    .option(
      `--browser <${BROWSER_TARGETS_HELP}>`,
      'which session to target (default chromium)'
    )
    .option('--timeout <ms>', 'command timeout in milliseconds (default 5000)')
    .option('--output <pretty|json>', 'output format (default pretty)')
    .option(VERBOSITY_FLAG, VERBOSITY_HELP)
    .hook('preAction', refuseUnreadableOutput())
    .hook('preAction', applyVerbosity())
    .hook('preAction', refuseUnlistedChoices(choiceCheck))
    .hook('preAction', refuseUnknownSessionBrowser())

export function registerActCommands(
  program: Command,
  deps: ActCommandDeps = {}
): void {
  commonOptions(
    program
      .command('eval')
      .arguments('<expression> [project-path]')
      .description(commandDescriptions.eval)
      .option(
        '--context <background|popup|options|sidebar|devtools|newtab|history|bookmarks|content|page>',
        'target context (default background). Extension pages (popup/options/sidebar/devtools/newtab/history/bookmarks) must be open. Chromium answers through their own in-page relay, Firefox through the debugger protocol, where the extension CSP cannot block eval. The devtools page is open only while DevTools is open on a tab. The value crosses as JSON, so a function or undefined prints as undefined (null with --output json), and a circular reference inside the value arrives as null'
      )
      .option(
        '--url <glob|substring>',
        'for content/page: document to target (resolved to its tab)'
      )
      .option(
        '--tab <id>',
        'for content/page: a specific tab (default: the --url match, else the active tab)'
      )
  ).action(
    async (
      expression: string,
      projectPathArg: string,
      opts: CommonActOptions
    ) => {
      await runCommand(
        {
          projectPathArg,
          command: 'eval',
          op: 'eval',
          target: targetFrom(opts, 'eval'),
          args: {expression},
          needsToken: true,
          opts
        },
        deps
      )
    }
  )

  commonOptions(
    program
      .command('storage')
      .arguments('<action> [project-path]')
      .description(commandDescriptions.storage)
      .option(
        '--area <local|sync|session|managed>',
        'storage area (default local)'
      )
      .option(
        '--key <key>',
        'key to get or set, or to remove (repeat --key to remove several)',
        (value: string, previous: string[] = []) => [...previous, value]
      )
      .option('--value <json>', 'JSON value to set (with set)')
      .option(
        '--context <background|popup|options|sidebar|content>',
        'target context (default background)'
      )
  ).action(
    async (
      action: string,
      projectPathArg: string,
      opts: CommonActOptions & {area?: string; key?: string[]; value?: string}
    ) => {
      const area = opts.area || 'local'
      const keys = opts.key || []
      const failArgs = (message: string) =>
        fail(message, {
          command: 'storage',
          code: CODES.E_ARGS,
          output: opts.output
        })

      // Only remove takes several keys. A second --key on get or set would
      // otherwise be dropped without a word.
      if (action !== 'remove' && keys.length > 1) {
        failArgs(
          `storage ${action} takes one --key (only remove takes several)`
        )
      }

      if (action === 'get') {
        await runCommand(
          {
            projectPathArg,
            command: 'storage',
            op: 'storage.get',
            target: targetFrom(opts, 'storage'),
            args: keys[0] ? {area, key: keys[0]} : {area},
            opts
          },
          deps
        )

        return
      }

      if (action === 'set') {
        if (!keys[0] || opts.value == null) {
          failArgs('storage set requires --key and --value')
        }

        let parsed: unknown

        try {
          parsed = JSON.parse(opts.value as string)
        } catch {
          parsed = opts.value // fall back to a raw string value
        }

        await runCommand(
          {
            projectPathArg,
            command: 'storage',
            op: 'storage.set',
            target: targetFrom(opts, 'storage'),
            args: {area, items: {[keys[0]]: parsed}},
            opts
          },
          deps
        )

        return
      }

      if (action === 'remove') {
        if (!keys.length) {
          failArgs(
            'storage remove requires --key (repeat it to remove several)'
          )
        }

        const internal = keys.filter((key) => key.startsWith('__extjs'))

        if (internal.length) {
          failArgs(
            `storage remove refuses ${internal.join(', ')}: __extjs* keys belong to the Extension.js dev runtime, not the extension`
          )
        }

        await runCommand(
          {
            projectPathArg,
            command: 'storage',
            op: 'storage.remove',
            target: targetFrom(opts, 'storage'),
            args: {area, keys},
            opts
          },
          deps
        )

        return
      }

      if (action === 'clear') {
        if (keys.length || opts.value != null) {
          failArgs(
            'storage clear takes no --key or --value: it removes every key the extension stored in the area'
          )
        }

        await runCommand(
          {
            projectPathArg,
            command: 'storage',
            op: 'storage.clear',
            target: targetFrom(opts, 'storage'),
            args: {area},
            opts
          },
          deps
        )

        return
      }

      failArgs(
        `unknown storage action: ${action} (use get, set, remove or clear)`
      )
    }
  )

  commonOptions(
    program
      .command('reload')
      .arguments('[project-path]')
      .description(commandDescriptions.reload)
      .option(
        '--context <background|content|page>',
        'target context (default background)'
      )
      .option(
        '--url <pattern>',
        'for content/page: document to target (resolved to its tab)'
      )
      .option(
        '--tab <id>',
        'for content/page: a specific tab (default: the --url match, else the active tab)'
      ),
    {
      // A popup, options or sidebar page reloads with the extension, so the
      // refusal says what to run instead of naming the list alone.
      hints: {
        '--context': (value) =>
          (LOG_CONTEXTS as readonly string[]).includes(value)
            ? `A ${value} page reloads with the extension: run extension reload without --context.`
            : ''
      }
    }
  ).action(async (projectPathArg: string, opts: CommonActOptions) => {
    await runCommand(
      {
        projectPathArg,
        command: 'reload',
        op: 'reload',
        target: targetFrom(opts, 'reload'),
        opts
      },
      deps
    )
  })

  commonOptions(
    program
      .command('inspect')
      .arguments('[project-path]')
      .description(commandDescriptions.inspect)
      .option(
        '--context <content|page|popup|options|sidebar|devtools|newtab|history|bookmarks>',
        'what to inspect: content/page or an open surface, including url-override pages (default content)'
      )
      .option(
        '--url <glob|substring>',
        'for content/page: document to target (resolved to its tab)'
      )
      .option(
        '--tab <id>',
        'for content/page: a specific tab (default: the --url match, else the active tab)'
      )
      .option(
        '--list-tabs',
        'list open tabs as {id,url,title,active,windowId} and exit (pass id to --tab)'
      )
      .option(
        '--include <list>',
        'comma-separated: html,summary,outline (default summary). outline is one line per control, landmark, heading and text block, with @e references'
      )
      .option(
        '--max-bytes <n>',
        `cap on returned HTML characters (default and most: what fits one ${MAX_RESULT_BYTES}-byte result)`
      )
      .option(
        '--max-chars <n>',
        `cap on outline characters (default ${OUTLINE_DEFAULT_MAX_CHARS}, most ${OUTLINE_MOST_MAX_CHARS})`
      )
      .option(
        '--root <ref>',
        'with outline: read only the element an earlier outline named, such as @e12'
      )
      .option(
        '--with-console [n]',
        'also include the last n console lines for the target (default 20)'
      )
  ).action(
    async (
      projectPathArg: string,
      opts: CommonActOptions & {
        include?: string
        maxBytes?: string
        maxChars?: string
        root?: string
        withConsole?: string | boolean
        listTabs?: boolean
      }
    ) => {
      // --list-tabs is a discovery path: surface numeric tab ids so a caller can
      // target eval/inspect explicitly. tabs.query needs no token or DOM. (#51)
      if (opts.listTabs) {
        await runCommand(
          {
            projectPathArg,
            command: 'inspect',
            op: 'tabs.query',
            target: {context: 'background'},
            args: {},
            opts
          },
          deps
        )

        return
      }

      const include = opts.include
        ? opts.include
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : ['summary']
      const target = targetFrom(opts, 'inspect', 'content')
      const requestedMaxBytes = positiveIntFlag('--max-bytes', opts.maxBytes, {
        command: 'inspect',
        output: opts.output
      })
      const maxBytes =
        requestedMaxBytes === undefined
          ? undefined
          : Math.min(requestedMaxBytes, MAX_RESULT_BYTES)

      const maxChars = positiveIntFlag('--max-chars', opts.maxChars, {
        command: 'inspect',
        output: opts.output
      })

      await runCommand(
        {
          projectPathArg,
          command: 'inspect',
          op: 'inspect',
          target,
          args: {
            include,
            maxBytes,
            ...(maxChars === undefined ? {} : {maxChars}),
            ...(opts.root ? {root: opts.root} : {})
          },
          opts,
          augment: (projectPath, browser, result) => {
            const warnings = [
              ...inspectHtmlWarnings(result.value, requestedMaxBytes),
              ...inspectOutlineWarnings(result.value, include, maxChars)
            ]
            const snapshot = result.value as {
              htmlTruncated?: unknown
              outlineTruncated?: unknown
            } | null
            const cut =
              snapshot?.htmlTruncated === true ||
              snapshot?.outlineTruncated === true
            const extras: Record<string, unknown> = {
              ...(warnings.length ? {warnings} : {}),
              ...(cut ? {truncated: true} : {})
            }

            if (opts.withConsole) {
              const n =
                typeof opts.withConsole === 'string' && opts.withConsole !== ''
                  ? Number(opts.withConsole)
                  : 20

              extras.console = readRecentConsole(
                projectPath,
                browser,
                target,
                Number.isFinite(n) && n > 0 ? n : 20
              )
            }

            return extras
          }
        },
        deps
      )
    }
  )

  commonOptions(
    program
      .command('navigate')
      .arguments('<url> [project-path]')
      .description(
        'Open a url in a tab through the extension: the active tab, --tab <id>, or a new tab with --new-tab (requires --allow-control). A static tabs call, so it works where an MV3 background refuses eval'
      )
      .option('--tab <id>', 'the tab to navigate (default: the active tab)')
      .option(
        '--new-tab',
        'open the url in a new tab instead of the active one'
      )
      .option('--background', 'with --new-tab: open it without activating it')
  ).action(
    async (
      url: string,
      projectPathArg: string,
      opts: CommonActOptions & {newTab?: boolean; background?: boolean}
    ) => {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) {
        fail(`navigate needs an absolute url (got ${url})`, {
          command: 'navigate',
          code: CODES.E_ARGS,
          output: opts.output
        })
      }

      const target: {context: ActContext; tabId?: number} = {
        context: 'background'
      }
      const tabId = positiveIntFlag('--tab', opts.tab, {
        command: 'navigate',
        output: opts.output
      })

      if (tabId !== undefined) target.tabId = tabId

      if (opts.background && !opts.newTab) {
        fail(
          '--background applies only with --new-tab. Add --new-tab, or drop --background.',
          {command: 'navigate', code: CODES.E_ARGS, output: opts.output}
        )
      }

      const args: Record<string, unknown> = {url}
      if (opts.newTab) args.newTab = true
      if (opts.newTab && opts.background) args.active = false

      await runCommand(
        {
          projectPathArg,
          command: 'navigate',
          op: 'tabs.navigate',
          target,
          args,
          opts,
          pretty: {
            value: navigateResultLines,
            failure: (error) =>
              navigateFailed(url, error.message, error.engine, error.hint)
          }
        },
        deps
      )
    }
  )

  commonOptions(
    program
      .command('open')
      .arguments('<surface> [project-path]')
      .description(
        'Open an extension surface: popup, options, sidebar, action, or command (requires --allow-control). On Chromium 149+ popup and action send a simulated toolbar click to the active tab, which grants activeTab there like a real click'
      )
      .option(
        '--name <command>',
        'with `open command`: the chrome.commands name to trigger'
      )
  ).action(
    async (
      surface: string,
      projectPathArg: string,
      opts: CommonActOptions & {name?: string}
    ) => {
      const allowed = ['popup', 'options', 'sidebar', 'action', 'command']

      if (!allowed.includes(surface)) {
        fail(
          `unknown surface: ${surface} (use popup, options, sidebar, action, or command)`,
          {command: 'open', code: CODES.E_ARGS, output: opts.output}
        )
      }

      if (opts.name !== undefined && surface !== 'command') {
        fail(
          `--name applies only to open command (got open ${surface}). Drop --name, or run extension open command --name ${opts.name}.`,
          {command: 'open', code: CODES.E_ARGS, output: opts.output}
        )
      }

      // 'action' and 'command' replay a captured event in the service worker, so
      // they route to the background context (UI surfaces map 1:1 to a context).
      const inBackground = surface === 'action' || surface === 'command'
      const context: ActContext = inBackground
        ? 'background'
        : (surface as ActContext)
      const args: Record<string, unknown> = {surface}
      if (opts.name) args.name = opts.name

      await runCommand(
        {
          projectPathArg,
          command: 'open',
          op: 'open',
          target: {context},
          args,
          opts,
          preflight: (bridge, projectPath, browser) =>
            gestureRefusal(surface, browser) ??
            actionNotDeclaredRefusal(surface, bridge, projectPath, browser) ??
            optionsNotDeclaredRefusal(surface, bridge, projectPath, browser),
          route: (session) =>
            openRoute(
              surface,
              session,
              deps.triggerAction ?? triggerChromiumAction
            ),
          pretty: {
            value: openResultLines,
            failure: (error) =>
              openSurfaceFailed(
                surface,
                error.message,
                error.engine,
                error.hint
              )
          }
        },
        deps
      )
    }
  )
}
