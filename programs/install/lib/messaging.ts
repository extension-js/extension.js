// ███╗   ███╗███████╗███████╗███████╗ █████╗  ██████╗ ██╗███╗   ██╗ ██████╗
// ████╗ ████║██╔════╝██╔════╝██╔════╝██╔══██╗██╔════╝ ██║████╗  ██║██╔════╝
// ██╔████╔██║█████╗  ███████╗███████╗███████║██║  ███╗██║██╔██╗ ██║██║  ███╗
// ██║╚██╔╝██║██╔══╝  ╚════██║╚════██║██╔══██║██║   ██║██║██║╚██╗██║██║   ██║
// ██║ ╚═╝ ██║███████╗███████║███████║██║  ██║╚██████╔╝██║██║ ╚████║╚██████╔╝
// ╚═╝     ╚═╝╚══════╝╚══════╝╚══════╝╚═╝  ╚═╝ ╚═════╝ ╚═╝╚═╝  ╚═══╝ ╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {format} from 'node:util'
import colors from 'pintor'

export type Channel = 'info' | 'success' | 'warn' | 'error' | 'debug'

const GLYPH = '⏵⏵⏵'
const DEBUG_GLYPH = '···'

// Closed on purpose: specs set 'false' and 'test' and expect diagnostics off,
// so an "any non-empty value" reading would silently turn them on.
const DEBUG_VALUES = new Set([
  '1',
  'true',
  'yes',
  'on',
  'debug',
  'dev',
  'development'
])

// EXTENSION_DEBUG wins over the legacy name so an explicit EXTENSION_DEBUG=0
// still turns diagnostics off when a stale EXTENSION_AUTHOR_MODE is exported.
function debugAskedByEnv(): boolean {
  const raw = process.env.EXTENSION_DEBUG ?? process.env.EXTENSION_AUTHOR_MODE

  return DEBUG_VALUES.has(
    String(raw ?? '')
      .trim()
      .toLowerCase()
  )
}

export const VERBOSITY_LEVELS = [
  'silent',
  'error',
  'warn',
  'info',
  'debug'
] as const

export type Verbosity = (typeof VERBOSITY_LEVELS)[number]

// The level rides on the environment because the CLI and develop bundles
// cannot share modules, and a child process has to inherit it.
const VERBOSITY_ENV = 'EXTENSION_VERBOSITY'
const VERBOSITY_HOLDS_ENV = 'EXTENSION_VERBOSITY_HOLDS'

export function parseVerbosity(value: unknown): Verbosity | undefined {
  const name = String(value ?? '')
    .trim()
    .toLowerCase()

  return VERBOSITY_LEVELS.find((level) => level === name)
}

// Listed beside the held levels by a build whose human lines are held.
const HUMAN_LINES_HELD = 'quiet'

function holds(): string[] {
  return String(process.env[VERBOSITY_HOLDS_ENV] || '')
    .split(',')
    .filter(Boolean)
}

function heldVerbosities(): Verbosity[] {
  return holds()
    .map(parseVerbosity)
    .filter((level): level is Verbosity => level !== undefined)
}

// A level that was asked for by name wins, then the quietest level a running
// build holds, then the debug variables, which predate the setting.
export function verbosity(): Verbosity {
  const asked = parseVerbosity(process.env[VERBOSITY_ENV])
  if (asked) return asked

  const held = heldVerbosities()

  if (held.length > 0) {
    return VERBOSITY_LEVELS[
      Math.min(...held.map((level) => VERBOSITY_LEVELS.indexOf(level)))
    ]
  }

  return debugAskedByEnv() ? 'debug' : 'info'
}

export function setVerbosity(level: Verbosity): void {
  process.env[VERBOSITY_ENV] = level
}

// True when a line of this severity prints at the level in force.
export function prints(level: Exclude<Verbosity, 'silent'>): boolean {
  return (
    VERBOSITY_LEVELS.indexOf(verbosity()) >= VERBOSITY_LEVELS.indexOf(level)
  )
}

export function isDebug(): boolean {
  return verbosity() === 'debug'
}

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\[[0-9;]*m/g

// Color alone tells the channels apart, so a stream that takes none gets
// the severity as a word a text search finds.
const SEVERITY_WORDS: Partial<Record<Channel, string>> = {
  warn: 'Warning',
  error: 'Error'
}

// A line that already opens with its severity ("Warning 2:", "Build error
// in") says it once, so the word is left off rather than printed twice.
function opensWithSeverity(text: string, word: string): boolean {
  return new RegExp(`^(?:build )?${word}\\b`, 'i').test(
    text.replace(ANSI_PATTERN, '').trimStart()
  )
}

// Pass the text that follows when it may name its own severity. The glyph
// comes back unpainted exactly when color is off, which is when the word goes on.
export function prefix(type: Channel, text?: string): string {
  const paint =
    type === 'error'
      ? colors.red
      : type === 'warn'
        ? colors.brightYellow
        : type === 'success'
          ? colors.green
          : colors.gray

  if (type === 'debug') return colors.dim(colors.gray(DEBUG_GLYPH))

  const glyph = paint(GLYPH)
  const word = SEVERITY_WORDS[type]

  if (!word || glyph !== GLYPH) return glyph
  if (text !== undefined && opensWithSeverity(text, word)) return glyph

  return `${GLYPH} ${word}:`
}

// True when the text already opens with the channel glyph, so a frame that
// adds its own would print two glyphs on one line.
export function hasChannelPrefix(text: string): boolean {
  return String(text || '')
    .replace(ANSI_PATTERN, '')
    .trimStart()
    .startsWith(GLYPH)
}

// The glyph plus the severity word a plain stream gets right after it. A
// word anywhere else belongs to the message and stays.
const CHANNEL_MARK = new RegExp(
  `${GLYPH}(?: (?:${Object.values(SEVERITY_WORDS).join('|')}):(?=\\s|$))?`
)
const CHANNEL_MARKS = new RegExp(`${CHANNEL_MARK.source} ?`, 'g')

// Machine output carries no terminal decoration, so a frame reused as an
// envelope message loses its glyph and colors rather than shipping them.
export function stripChannelPrefix(text: string): string {
  return String(text || '')
    .replace(ANSI_PATTERN, '')
    .split('\n')
    .map((line) => line.replace(CHANNEL_MARK, '').trimStart())
    .join('\n')
    .trim()
}

// Closed on purpose: an unknown value means pretty, so a typo can never
// silently swallow the human output a terminal user is reading.
const MACHINE_OUTPUT_VALUES = new Set(['json', 'ndjson'])

// True when stdout belongs to a machine (EXTENSION_OUTPUT is json or ndjson):
// frames own the streams and the human sinks below go quiet.
export function isMachineOutput(): boolean {
  return MACHINE_OUTPUT_VALUES.has(
    String(process.env.EXTENSION_OUTPUT || '')
      .trim()
      .toLowerCase()
  )
}

// A level one build asked for lasts until the caller releases it. Builds can
// overlap in one process, so each hold is listed and the quietest one rules.
export function holdVerbosity(level: Verbosity): () => void {
  return hold(level)
}

function hold(entry: string): () => void {
  let held = true

  process.env[VERBOSITY_HOLDS_ENV] = [...holds(), entry].join(',')

  return () => {
    if (!held) return

    held = false

    const rest = holds()
    const index = rest.indexOf(entry)

    if (index >= 0) rest.splice(index, 1)

    if (rest.length > 0) process.env[VERBOSITY_HOLDS_ENV] = rest.join(',')
    else delete process.env[VERBOSITY_HOLDS_ENV]
  }
}

// A build asked to be silent answers through what it returns, so its human
// lines stop until the caller releases them. Warnings and errors keep stderr.
export function holdHumanLines(): () => void {
  return hold(HUMAN_LINES_HELD)
}

// Human copy shares stdout with the frames, so it moves to stderr while a
// machine owns stdout. The pretty path stays byte-identical to console.log.
function writeHumanLine(parts: unknown[]): void {
  if (isMachineOutput()) {
    process.stderr.write(`${format(...parts)}\n`)

    return
  }

  console.log(...parts)
}

// The text a question rests on prints wherever the question is asked, so a
// person never answers a prompt whose subject a level dropped.
export function promptLine(...parts: unknown[]): void {
  writeHumanLine(parts)
}

export function humanLine(...parts: unknown[]): void {
  if (!prints('info') || holds().includes(HUMAN_LINES_HELD)) return

  writeHumanLine(parts)
}

// A warning or an error that shares stdout with the lines around it keeps
// that stream and is kept or dropped by its own severity.
export function humanLineAt(
  level: 'warn' | 'error',
  ...parts: unknown[]
): void {
  if (!prints(level) || holds().includes(HUMAN_LINES_HELD)) return

  writeHumanLine(parts)
}

export function humanWarn(...parts: unknown[]): void {
  if (!prints('warn')) return
  if (isMachineOutput()) return

  console.warn(...parts)
}

// Kept in machine mode: failures must stay visible there, and console.error
// targets stderr, so the stdout frame stream stays clean.
export function humanError(...parts: unknown[]): void {
  if (!prints('error')) return

  console.error(...parts)
}

// The lines below print exactly as the console call they stand for, on the
// same stream in every output mode, and only add the level check.
export function infoLine(...parts: unknown[]): void {
  if (!prints('info')) return

  console.log(...parts)
}

export function warnLine(...parts: unknown[]): void {
  if (!prints('warn')) return

  console.warn(...parts)
}

export function errorLine(...parts: unknown[]): void {
  if (!prints('error')) return

  console.error(...parts)
}

// A warning or a notice that leaves through console.error keeps that call
// and is kept or dropped by its own severity.
export function errorLineAt(level: 'warn' | 'info', ...parts: unknown[]): void {
  if (!prints(level)) return

  console.error(...parts)
}

// The message of the failure that ends the run. It prints at every level,
// silent included, so an exit code never arrives with nothing to explain it.
export function fatalLine(...parts: unknown[]): void {
  console.error(...parts)
}

// Diagnostics share stdout with the pretty output and move to stderr while a
// machine owns stdout. A level below info drops them with the lines around them.
export function debugLine(...parts: unknown[]): void {
  if (!prints('info')) return

  if (isMachineOutput()) {
    console.error(...parts)

    return
  }

  console.log(...parts)
}

export const fmt = {
  heading: (title: string) => colors.underline(colors.blue(title)),
  label: (key: string) => colors.gray(key.toUpperCase()),
  val: (value: string) => colors.underline(value),
  code: (value: string) => colors.blue(value),
  bullet: (value: string) => `- ${value}`,
  block(title: string, rows: Array<[string, string]>): string {
    const head = fmt.heading(title)
    const body = rows
      .map(([key, value]) => `${fmt.label(key)} ${value}`)
      .join('\n')

    return `${head}\n${body}`
  },
  truncate(input: unknown, max = 800): string {
    const s = (() => {
      try {
        if (typeof input === 'string') return input

        // JSON.stringify answers undefined for undefined, a function and a
        // symbol, and the length read below then throws inside a frame whose
        // whole job is to report a failure.
        return JSON.stringify(input) ?? String(input)
      } catch {
        return String(input)
      }
    })()

    return s.length > max ? `${s.slice(0, max)}…` : s
  }
}

export interface CardRow {
  label: string
  value?: string
}

export interface CardInput {
  version?: string
  suffix?: string
  rows?: CardRow[]
}

const CARD_LABEL_WIDTH = 15

// The most any command may print under the head. Three is what `build` and
// `create` already print, and they read as one glance: what browser, what
// extension, where it lives. `dev` is held to the same shape. Rows are given
// in priority order by their caller, so the cap keeps the three that matter
// and drops the rest rather than truncating arbitrarily.
export const MAX_CARD_ROWS = 3

export function card(input: CardInput = {}): string {
  const version = String(input.version || '').trim()
  const suffix = String(input.suffix || '').trim()
  const head =
    // Default terminal color: the product name is the one word a reader does
    // not need help finding, and leaving it uncolored lets the palette the
    // user chose carry the card instead of a brand blue fighting it.
    ` 🧩 Extension.js` +
    (version ? ` ${colors.gray(version)}` : '') +
    (suffix ? ` ${suffix}` : '')
  // Rows are omitted when the caller has no value, never rendered as 'n/a'.
  // The card is then capped: a banner that grows past MAX_CARD_ROWS stops
  // being a glance and starts being output to read, so the cap is a hard
  // invariant rather than a guideline. Callers that want to say more should
  // say it in a line under the card, not by adding a row.
  const body = (input.rows || [])
    .filter((row) => String(row.value || '').trim().length > 0)
    .slice(0, MAX_CARD_ROWS)
    .map((row) => {
      const label = row.label.padEnd(CARD_LABEL_WIDTH)

      return `    ${label}${colors.gray(String(row.value).trim())}`
    })

  return [head, ...body].join('\n')
}

const BRAND_SPELLINGS: Record<string, string> = {
  librewolf: 'LibreWolf',
  chromium: 'Chromium',
  'chromium-based': 'Chromium-based',
  'gecko-based': 'Gecko-based',
  'firefox-based': 'Firefox-based',
  'webkit-based': 'WebKit-based'
}

// A browser name the way its vendor spells it, so LibreWolf never prints as
// Librewolf; names with no special casing are title-cased.
export function browserDisplayName(browser: string): string {
  const name = String(browser || '').trim() || 'unknown'

  return BRAND_SPELLINGS[name] || name.charAt(0).toUpperCase() + name.slice(1)
}

// The card's Browser row has one spelling across every command: the browser
// name as its vendor spells it, followed by its version whenever the caller knows it.
export function browserRowValue(browser: string, versionLine?: string): string {
  const display = browserDisplayName(browser)
  const line = String(versionLine || '').trim()
  if (!line) return display

  // An "a1" version only ever ships on Firefox Nightly, so the row names that
  // channel and a nightly is never read as the release the install promised.
  const nightly =
    display === 'Firefox' &&
    /(?:^|\s)v?\d+(?:\.\d+)*a\d+$/i.test(line) &&
    !/nightly/i.test(line)

  // A bare version (158.0, 158.0a1, 1.22.3b, 128.5.0esr) carries no browser
  // name, so it needs the prefix. A line with words already names one.
  if (/^v?\d+(?:\.\d+)*(?:[a-z]+\d*)?$/i.test(line)) {
    return `${display}${nightly ? ' Nightly' : ''} ${line}`
  }

  const named = line.charAt(0).toUpperCase() + line.slice(1)

  return nightly ? named.replace('Firefox', 'Firefox Nightly') : named
}

// One identity card per (browser, dist) pair per process. The registry rides
// on the environment because the CLI and develop bundles cannot share modules.
const CARD_KEYS_ENV = 'EXTENSION_CLI_CARD_KEYS'
const CARD_KEYS_SEPARATOR = '\u001f'

export function isCardKeyClaimed(key: string): boolean {
  const claimed = String(process.env[CARD_KEYS_ENV] || '')
  if (!claimed) return false

  return claimed.split(CARD_KEYS_SEPARATOR).includes(key)
}

export function claimCardKey(key: string): boolean {
  if (isCardKeyClaimed(key)) return false

  const claimed = String(process.env[CARD_KEYS_ENV] || '')
  process.env[CARD_KEYS_ENV] = claimed
    ? `${claimed}${CARD_KEYS_SEPARATOR}${key}`
    : key

  return true
}

// The claim and the way to give it back are one value, so no path can keep
// the card without also holding its release. Nothing comes back when taken.
export function holdCardKey(key: string): (() => void) | undefined {
  if (!claimCardKey(key)) return undefined

  let released = false

  return () => {
    if (released) return

    released = true
    writeCardKeys(readCardKeys().filter((claimed) => claimed !== key))
  }
}

function readCardKeys(): string[] {
  const claimed = String(process.env[CARD_KEYS_ENV] || '')

  return claimed ? claimed.split(CARD_KEYS_SEPARATOR) : []
}

function writeCardKeys(keys: string[]): void {
  if (keys.length > 0) {
    process.env[CARD_KEYS_ENV] = keys.join(CARD_KEYS_SEPARATOR)
  } else {
    delete process.env[CARD_KEYS_ENV]
  }
}

// A session that ends gives back the cards of its output folder, so a
// library host keeps no registry of a session that is gone.
export function releaseCardKeysOf(outputPath: string): void {
  const claimed = readCardKeys()
  if (claimed.length === 0) return

  writeCardKeys(claimed.filter((key) => !key.endsWith(`::${outputPath}`)))
}

const GECKO_BROWSERS = new Set([
  'firefox',
  'firefox-based',
  'gecko-based',
  'librewolf',
  'zen',
  'floorp',
  'waterfox'
])

export function artifactNoun(browser: string): 'Add-on' | 'Extension' {
  const name = String(browser || '')
    .trim()
    .toLowerCase()
  if (GECKO_BROWSERS.has(name)) return 'Add-on'
  // Unknown forks: a gecko/firefox substring is the only reliable signal.
  // Edge ships extensions through an Add-ons store, so it stays an Extension.
  if (name.includes('gecko') || name.includes('firefox')) return 'Add-on'

  return 'Extension'
}

export const ENVELOPE_SCHEMA = 1

// Stable identifiers for a failure class. The message beside them is free copy
// and may be rewritten at any time; the code is the part consumers match on.
export const CODES = {
  E_ARGS: 'E_ARGS',
  E_PROJECT_NOT_FOUND: 'E_PROJECT_NOT_FOUND',
  E_MANIFEST_NOT_FOUND: 'E_MANIFEST_NOT_FOUND',
  E_MANIFEST_INVALID: 'E_MANIFEST_INVALID',
  E_PACKAGE_JSON_INVALID: 'E_PACKAGE_JSON_INVALID',
  E_FIRST_COMPILE: 'E_FIRST_COMPILE',
  E_COMPILE: 'E_COMPILE',
  E_BROWSER_NOT_FOUND: 'E_BROWSER_NOT_FOUND',
  E_BROWSER_LAUNCH: 'E_BROWSER_LAUNCH',
  E_PROFILE_LOCKED: 'E_PROFILE_LOCKED',
  E_READY_TIMEOUT: 'E_READY_TIMEOUT',
  E_CONTROL_DENIED: 'E_CONTROL_DENIED',
  E_CONTROL_UNAVAILABLE: 'E_CONTROL_UNAVAILABLE',
  E_TOKEN_MISSING: 'E_TOKEN_MISSING',
  E_NETWORK: 'E_NETWORK',
  E_INTERRUPTED: 'E_INTERRUPTED',
  E_NOT_IMPLEMENTED: 'E_NOT_IMPLEMENTED',
  E_INTERNAL: 'E_INTERNAL',
  E_UNSUPPORTED_BROWSER: 'E_UNSUPPORTED_BROWSER',
  E_INVALID_OPTION: 'E_INVALID_OPTION',
  E_PORT_UNAVAILABLE: 'E_PORT_UNAVAILABLE',
  E_PORT_TAKEN: 'E_PORT_TAKEN',
  E_DEPENDENCY_INSTALL: 'E_DEPENDENCY_INSTALL',
  E_TEMPLATE_NOT_FOUND: 'E_TEMPLATE_NOT_FOUND',
  E_DESTINATION_NOT_EMPTY: 'E_DESTINATION_NOT_EMPTY',
  E_DESTINATION_NOT_WRITABLE: 'E_DESTINATION_NOT_WRITABLE',
  E_OUTPUT_NOT_WRITABLE: 'E_OUTPUT_NOT_WRITABLE',
  E_BROWSER_DOWNLOAD: 'E_BROWSER_DOWNLOAD',
  E_SESSION_NOT_FOUND: 'E_SESSION_NOT_FOUND',
  E_EVAL_REFUSED: 'E_EVAL_REFUSED',
  E_CSP_BLOCKS_EVAL: 'E_CSP_BLOCKS_EVAL',
  E_TARGET_NOT_FOUND: 'E_TARGET_NOT_FOUND',
  E_HEADED_WINDOW_REQUIRED: 'E_HEADED_WINDOW_REQUIRED',
  E_USER_GESTURE_REQUIRED: 'E_USER_GESTURE_REQUIRED',
  E_TIMEOUT: 'E_TIMEOUT',
  E_PUBLISH_REJECTED: 'E_PUBLISH_REJECTED',
  E_AUTH_REQUIRED: 'E_AUTH_REQUIRED',
  E_SAFARI_TOOLCHAIN: 'E_SAFARI_TOOLCHAIN',
  E_SAFARI_UI: 'E_SAFARI_UI',
  E_ACCESSIBILITY_DENIED: 'E_ACCESSIBILITY_DENIED',
  // Distinct from E_INTERNAL: these are exceptions thrown by the page or the
  // extension under test, not faults in the CLI itself.
  E_EVAL: 'E_EVAL',
  E_INSPECT: 'E_INSPECT',
  E_STORAGE: 'E_STORAGE',
  E_LOGS_NOT_FOUND: 'E_LOGS_NOT_FOUND',
  // The ready contract itself reports a failed session. Usually a compile
  // error, so it must not collapse into E_INTERNAL.
  E_READY_ERROR_STATUS: 'E_READY_ERROR_STATUS',
  E_COMMAND_UNSUPPORTED_FOR_TARGET: 'E_COMMAND_UNSUPPORTED_FOR_TARGET',
  E_FLAG_VALUE_INVALID: 'E_FLAG_VALUE_INVALID',
  E_FLAG_NOT_SUPPORTED_HERE: 'E_FLAG_NOT_SUPPORTED_HERE',
  E_DEV_SERVER_START: 'E_DEV_SERVER_START',
  E_DOCTOR_CHECKS_FAILED: 'E_DOCTOR_CHECKS_FAILED',
  E_TELEMETRY_WRITE: 'E_TELEMETRY_WRITE',
  E_PREVIEW_NO_DIST: 'E_PREVIEW_NO_DIST',
  E_BROWSER_UNINSTALL: 'E_BROWSER_UNINSTALL',
  // The rest of the inventoried union. One code per failure family; finer
  // legacy names fold onto these, see contract/codes.json for the mapping.
  E_NODE_VERSION: 'E_NODE_VERSION',
  E_UNKNOWN_COMMAND: 'E_UNKNOWN_COMMAND',
  E_REMOVED_FLAG: 'E_REMOVED_FLAG',
  E_BROWSER_NOT_INSTALLABLE: 'E_BROWSER_NOT_INSTALLABLE',
  E_PARENT_GONE: 'E_PARENT_GONE',
  E_REMOTE_URL_UNSUPPORTED: 'E_REMOTE_URL_UNSUPPORTED',
  E_CONFIG_LOAD: 'E_CONFIG_LOAD',
  E_OPTIONAL_DEP_UNRESOLVED: 'E_OPTIONAL_DEP_UNRESOLVED',
  E_OPTIONAL_DEP_LOAD: 'E_OPTIONAL_DEP_LOAD',
  E_OPTIONAL_DEP_UNKNOWN: 'E_OPTIONAL_DEP_UNKNOWN',
  E_COMPANION_EXTENSION_PATH: 'E_COMPANION_EXTENSION_PATH',
  E_MANIFEST_IN_PUBLIC: 'E_MANIFEST_IN_PUBLIC',
  E_FOLDER_UNREADABLE: 'E_FOLDER_UNREADABLE',
  E_RUNTIME_NOT_FOUND: 'E_RUNTIME_NOT_FOUND',
  E_COMPILE_FATAL: 'E_COMPILE_FATAL',
  E_MODULE_NOT_FOUND: 'E_MODULE_NOT_FOUND',
  E_ENTRY_NOT_FOUND: 'E_ENTRY_NOT_FOUND',
  E_ASSET_MISSING: 'E_ASSET_MISSING',
  E_SCRIPT_DEP_MISSING: 'E_SCRIPT_DEP_MISSING',
  E_RESERVED_FOLDER: 'E_RESERVED_FOLDER',
  E_CSS_PARSE: 'E_CSS_PARSE',
  E_CSS_PREPROCESSOR_MISSING: 'E_CSS_PREPROCESSOR_MISSING',
  E_CSS_DEAD_REF: 'E_CSS_DEAD_REF',
  E_LOCALES_LAYOUT: 'E_LOCALES_LAYOUT',
  E_WAR_INVALID: 'E_WAR_INVALID',
  E_THEME_INVALID: 'E_THEME_INVALID',
  E_DEV_SESSION_DIST_SHARED: 'E_DEV_SESSION_DIST_SHARED',
  E_BACKGROUND_REQUIRED: 'E_BACKGROUND_REQUIRED',
  E_CONTENT_SCRIPT_SYNTAX: 'E_CONTENT_SCRIPT_SYNTAX',
  E_PERF_BUDGET: 'E_PERF_BUDGET',
  E_ZIP_SKIPPED: 'E_ZIP_SKIPPED',
  E_REMOTE_FETCH_TIMEOUT: 'E_REMOTE_FETCH_TIMEOUT',
  E_REMOTE_DOWNLOAD: 'E_REMOTE_DOWNLOAD',
  E_REMOTE_ACCESS_DENIED: 'E_REMOTE_ACCESS_DENIED',
  E_REMOTE_ZIP_INVALID: 'E_REMOTE_ZIP_INVALID',
  E_LOCAL_ZIP_NOT_FOUND: 'E_LOCAL_ZIP_NOT_FOUND',
  E_PROJECT_DOWNLOAD_EMPTY: 'E_PROJECT_DOWNLOAD_EMPTY',
  E_BROWSER_BINARY_REQUIRED: 'E_BROWSER_BINARY_REQUIRED',
  E_BROWSER_BINARY_INVALID: 'E_BROWSER_BINARY_INVALID',
  E_BROWSER_EXITED: 'E_BROWSER_EXITED',
  E_BROWSER_START_TIMEOUT: 'E_BROWSER_START_TIMEOUT',
  E_NO_DISPLAY: 'E_NO_DISPLAY',
  E_ADB_NOT_FOUND: 'E_ADB_NOT_FOUND',
  E_ANDROID_NO_DEVICE: 'E_ANDROID_NO_DEVICE',
  E_ANDROID_DEVICE_UNAUTHORIZED: 'E_ANDROID_DEVICE_UNAUTHORIZED',
  E_ANDROID_FIREFOX_NOT_FOUND: 'E_ANDROID_FIREFOX_NOT_FOUND',
  E_ANDROID_DEBUGGING_OFF: 'E_ANDROID_DEBUGGING_OFF',
  E_INSTANCE_AMBIGUOUS: 'E_INSTANCE_AMBIGUOUS',
  E_EXTENSION_LOAD_REFUSED: 'E_EXTENSION_LOAD_REFUSED',
  E_ADDON_INSTALL: 'E_ADDON_INSTALL',
  E_BROWSER_CONNECT: 'E_BROWSER_CONNECT',
  E_BROWSER_CONNECTION_CLOSED: 'E_BROWSER_CONNECTION_CLOSED',
  E_CDP_NOT_CONNECTED: 'E_CDP_NOT_CONNECTED',
  E_CDP_TIMEOUT: 'E_CDP_TIMEOUT',
  E_CDP_OP_FAILED: 'E_CDP_OP_FAILED',
  E_EXTENSION_ID_UNKNOWN: 'E_EXTENSION_ID_UNKNOWN',
  E_RDP_PROTOCOL: 'E_RDP_PROTOCOL',
  E_SESSION_STOPPED: 'E_SESSION_STOPPED',
  E_SESSION_EXISTS: 'E_SESSION_EXISTS',
  E_SHUTDOWN_TIMEOUT: 'E_SHUTDOWN_TIMEOUT',
  E_BROWSER_INSTALL_PRIVILEGE: 'E_BROWSER_INSTALL_PRIVILEGE',
  E_BROWSER_INSTALL_TIMEOUT: 'E_BROWSER_INSTALL_TIMEOUT',
  E_BROWSER_INSTALL_BUSY: 'E_BROWSER_INSTALL_BUSY',
  E_BROWSER_CACHE_NOT_WRITABLE: 'E_BROWSER_CACHE_NOT_WRITABLE',
  E_BROWSER_FOLDER_FOREIGN: 'E_BROWSER_FOLDER_FOREIGN',
  E_BROWSER_INSTALLER_NOT_FOUND: 'E_BROWSER_INSTALLER_NOT_FOUND',
  E_RESTART_REQUIRED: 'E_RESTART_REQUIRED',
  E_JSON_INVALID: 'E_JSON_INVALID',
  E_PROJECT_LAYOUT: 'E_PROJECT_LAYOUT',
  E_ASSET_IMPORT_SHAPE: 'E_ASSET_IMPORT_SHAPE',
  E_ENV_FILE_UNREADABLE: 'E_ENV_FILE_UNREADABLE',
  E_INLINE_SCRIPT_SYNTAX: 'E_INLINE_SCRIPT_SYNTAX',
  // A W_ code is a warning: the run carried on past it. These shipped under
  // an E_ name before the prefix existed, all but W_MODULE_NOT_FOUND.
  W_MANAGED_DEP_CONFLICT: 'W_MANAGED_DEP_CONFLICT',
  W_TYPES_EMIT: 'W_TYPES_EMIT',
  W_MODULE_NOT_FOUND: 'W_MODULE_NOT_FOUND',
  W_ENTRY_NOT_FOUND: 'W_ENTRY_NOT_FOUND',
  W_ASSET_MISSING: 'W_ASSET_MISSING',
  W_SCRIPT_DEP_MISSING: 'W_SCRIPT_DEP_MISSING',
  W_CSS_PARSE: 'W_CSS_PARSE',
  W_CSS_PREPROCESSOR_MISSING: 'W_CSS_PREPROCESSOR_MISSING',
  W_CSS_DEAD_REF: 'W_CSS_DEAD_REF',
  W_POLYFILL_NOT_FOUND: 'W_POLYFILL_NOT_FOUND',
  W_LOCALES_LAYOUT: 'W_LOCALES_LAYOUT',
  W_PROD_LOOPBACK_ORIGIN: 'W_PROD_LOOPBACK_ORIGIN',
  W_NO_ENTRYPOINTS: 'W_NO_ENTRYPOINTS',
  W_REMOTE_RESOURCE_BLOCKED: 'W_REMOTE_RESOURCE_BLOCKED',
  W_PERF_BUDGET: 'W_PERF_BUDGET',
  W_ENV_NO_MATCH: 'W_ENV_NO_MATCH',
  W_LAUNCH_SKIPPED_COMPILE_ERRORS: 'W_LAUNCH_SKIPPED_COMPILE_ERRORS',
  W_UNINSTALL_NOOP: 'W_UNINSTALL_NOOP',
  W_PORT_IN_USE: 'W_PORT_IN_USE',
  W_LOGS_STREAM_GAP: 'W_LOGS_STREAM_GAP',
  W_CDP_NOT_CONNECTED: 'W_CDP_NOT_CONNECTED',
  W_CDP_TIMEOUT: 'W_CDP_TIMEOUT',
  W_CDP_OP_FAILED: 'W_CDP_OP_FAILED',
  W_BROWSER_CONNECTION_CLOSED: 'W_BROWSER_CONNECTION_CLOSED',
  W_EXTENSION_ID_UNKNOWN: 'W_EXTENSION_ID_UNKNOWN',
  // No warning shipped under an E_ name for these. Where the E_ name of the
  // same stem exists, it has only ever been an error.
  W_MANIFEST_INVALID: 'W_MANIFEST_INVALID',
  W_WAR_INVALID: 'W_WAR_INVALID',
  W_RESERVED_FOLDER: 'W_RESERVED_FOLDER',
  W_INTERNAL: 'W_INTERNAL',
  W_RESTART_REQUIRED: 'W_RESTART_REQUIRED',
  W_JSON_INVALID: 'W_JSON_INVALID',
  W_PROJECT_LAYOUT: 'W_PROJECT_LAYOUT',
  W_MANIFEST_COMPAT: 'W_MANIFEST_COMPAT',
  W_STORE_READINESS: 'W_STORE_READINESS',
  W_PERMISSION_MISMATCH: 'W_PERMISSION_MISMATCH',
  W_API_UNSUPPORTED: 'W_API_UNSUPPORTED',
  W_WAR_EXPOSURE: 'W_WAR_EXPOSURE',
  W_CSS_NOT_APPLIED: 'W_CSS_NOT_APPLIED',
  W_ENV_SECRET_PUBLIC: 'W_ENV_SECRET_PUBLIC',
  W_BUILD_CONSTANT_UNDEFINED: 'W_BUILD_CONSTANT_UNDEFINED',
  W_SCRIPT_WORLD_UNKNOWN: 'W_SCRIPT_WORLD_UNKNOWN',
  W_ENV_NAME_RESERVED: 'W_ENV_NAME_RESERVED',
  W_COMPANION_EXTENSION_PATH: 'W_COMPANION_EXTENSION_PATH',
  W_ENV_DEFINE_WRITTEN: 'W_ENV_DEFINE_WRITTEN',
  W_ENV_ASSET_NOT_UTF8: 'W_ENV_ASSET_NOT_UTF8',
  W_ENV_REFERENCE_UNRESOLVED: 'W_ENV_REFERENCE_UNRESOLVED',
  W_HTML_NOT_UTF8: 'W_HTML_NOT_UTF8',
  // Printed by the code a dev session runs in the browser, in its console.
  W_RELOAD_NOT_APPLIED: 'W_RELOAD_NOT_APPLIED',
  W_CONTENT_SCRIPT_NOT_INJECTED: 'W_CONTENT_SCRIPT_NOT_INJECTED',
  W_CONTENT_SCRIPT_CLEANUP: 'W_CONTENT_SCRIPT_CLEANUP',
  W_CONTENT_SCRIPT_MOUNT: 'W_CONTENT_SCRIPT_MOUNT',
  W_DEV_SERVER_SOCKET: 'W_DEV_SERVER_SOCKET'
} as const

export type ErrorCode = (typeof CODES)[keyof typeof CODES]

// The classes a CDP fault can warn under when the session carried on.
export const CDP_FAULT_STEMS = [
  'CDP_NOT_CONNECTED',
  'CDP_TIMEOUT',
  'CDP_OP_FAILED',
  'BROWSER_CONNECTION_CLOSED',
  'EXTENSION_ID_UNKNOWN'
] as const

// A fault of any other class is still a CDP operation that failed, so the
// contract and the ready frame only ever name one of those five.
export function cdpFaultWarningCode(code: string): ErrorCode {
  const stem = /^[EW]_/.test(code) ? code.slice(2) : ''
  const known = CDP_FAULT_STEMS.find((name) => name === stem)

  return known ? CODES[`W_${known}`] : CODES.W_CDP_OP_FAILED
}

// The actionable parts a message or hint names, carried beside the sentence so
// a consumer can render its own copy instead of rewriting the engine's.
export interface EnvelopeErrorRefs {
  flag?: string
  command?: string
  path?: string
  version?: string
}

// One compiler diagnostic behind a failed compile, so a consumer reads each
// cause with its own code and place instead of parsing the output blob.
export interface Diagnostic {
  code?: ErrorCode
  message: string
  file?: string
  line?: number
  column?: number
  severity: 'error' | 'warning'
  name?: string
}

// name and engine exist so the act frame stays a subset of this shape: the MCP
// reads frame.error.message and frame.error.hint today and must keep working.
export interface EnvelopeError {
  code: ErrorCode
  message: string
  name?: string
  engine?: string
  hint?: string
  refs?: EnvelopeErrorRefs
  details?: Diagnostic[]
}

export interface Envelope<T = unknown> {
  schema: typeof ENVELOPE_SCHEMA
  ok: boolean
  command: string
  status: string
  value: T | null
  error: EnvelopeError | null
  truncated?: boolean
  hint?: string
  // Which browser session the frame is about, when the command speaks of one.
  // Additive and optional: a reader that ignores it sees the schema-1 frame it
  // already knows.
  browser?: string
  warnings: string[]
}

export interface EnvelopeExtras {
  hint?: string
  warnings?: string[]
  truncated?: boolean
  // A failure can still carry a payload. `doctor` is the motivating case: the
  // check list IS the diagnosis, and is most useful exactly when ok is false.
  value?: unknown
  browser?: string
}

function withExtras<T>(base: Envelope<T>, extras: EnvelopeExtras): Envelope<T> {
  return {
    ...base,
    ...(extras.hint ? {hint: extras.hint} : {}),
    ...(extras.truncated ? {truncated: true} : {}),
    ...(extras.browser ? {browser: extras.browser} : {}),
    warnings: extras.warnings || []
  }
}

// A frame built from a human block would ship the terminal glyph to a reader
// of error.message. A message that carries none passes through untouched.
function withoutGlyph(error: EnvelopeError): EnvelopeError {
  const message = String(error.message ?? '')

  if (!message.includes(GLYPH)) return error

  // A nested block has its glyph mid-line, so every one goes, not the first.
  const bare = message.replace(ANSI_PATTERN, '').replace(CHANNEL_MARKS, '')

  return {...error, message: stripChannelPrefix(bare)}
}

export const ENVELOPE = {
  schema: ENVELOPE_SCHEMA,
  ok<T>(
    command: string,
    status: string,
    value: T,
    extras: EnvelopeExtras = {}
  ): Envelope<T> {
    return withExtras(
      {
        schema: ENVELOPE_SCHEMA,
        ok: true,
        command,
        status,
        value,
        error: null,
        warnings: []
      },
      extras
    )
  },
  fail(
    command: string,
    status: string,
    error: EnvelopeError,
    extras: EnvelopeExtras = {}
  ): Envelope {
    return withExtras(
      {
        schema: ENVELOPE_SCHEMA,
        ok: false,
        command,
        status,
        value: extras.value ?? null,
        error: withoutGlyph(error),
        warnings: []
      },
      extras
    )
  }
}
