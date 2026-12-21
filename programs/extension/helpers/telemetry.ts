//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {spawnSync} from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {isFailureStep, isTelemetryErrorClass} from './telemetry-error-class'

// Where the public telemetry page lives. An npm install has no docs folder.
export const TELEMETRY_DOCS_URL =
  'https://github.com/extension-js/extension.js/blob/main/docs/TELEMETRY.md'

export type TelemetryEvent = 'command_executed' | 'command_failed'

export type TelemetryProps = {
  command: string
  success: boolean
  version: string
  template?: string
  source?: string
  // 'started' marks the one event a watch command emits when its session
  // comes up, since `dev`, `start` and `preview` have no exit to report.
  // 'ready' marks the one a `dev` session emits once it is usable.
  session?: 'started' | 'ready'
  // Both are already validated by the caller: a catalog name and a small
  // integer. They are re-checked below, since this is the last gate.
  code?: string
  exit_code?: number
  // One word from TELEMETRY_BROWSERS, on dev, start, preview and build.
  browser?: string
  browser_install?: string
  browser_install_browser?: string
  browser_install_seconds?: number
  deps_install?: string
  deps_install_seconds?: number
  // One word from INSTALL_TARGETS, on install only.
  install_target?: string
  // Fixed words from telemetry-error-class, on an E_INTERNAL failure only.
  error_class?: string
  error_step?: string
}

/* @invariant THIS CAP USED TO BE THIRTY-TWO AND IT WAS SILENTLY MANGLING THE
 * VERSION DIMENSION INTO SOMETHING THAT LOOKED LIKE A DIFFERENT BUILD.
 *
 * A published canary is stamped `<semver>-canary.<epoch>.<sha8>`, which is
 * thirty-three characters for a four-part semver, so the old cap removed the
 * last character of the sha. Read against the npm registry on 2026-07-30: every
 * canary version string in the ninety-day window that has no npm release is
 * exactly thirty-two characters long and is a strict prefix of one that does,
 * with no exceptions in twenty-one distinct strings. Thousands of ordinary
 * canary runs were therefore arriving under a version that has never been
 * published, which is the exact shape of a source build and is not one.
 *
 * Sixty-four matches `sanitizeTag` and leaves room for a longer prerelease. The
 * cap stays because an unbounded string from a package.json is still untrusted
 * input; what changes is that it now sits above the longest real value instead
 * of one character below it.
 */
const VERSION_MAX_LENGTH = 64

/* @invariant THE TWO PROPERTIES THAT NAME A FAILURE HAVE TO SURVIVE THIS
 * FUNCTION, AND FOR A LONG TIME THEY DID NOT.
 *
 * `markCommandFailure` builds `code` and `exit_code`, the docs describe both as
 * sent, and this class rebuilt the payload from a fixed list that named neither.
 * The spread that carried them into `track` also defeated the excess-property
 * check that would have caught it, so every `command_failed` row ever collected
 * is a count with no cause attached, and the local audit log has no cause in it
 * either. They are re-validated here rather than trusted: a shape check is what
 * keeps an error message or a Node errno from arriving as a code.
 */
const CATALOG_CODE = /^E_[A-Z0-9_]{1,48}$/

function catalogCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined

  return CATALOG_CODE.test(value) ? value : undefined
}

// Every value the `browser` property can take. A fork or a custom binary is
// its engine family, so no product name, path or version ever travels.
export const TELEMETRY_BROWSERS = [
  'chrome',
  'edge',
  'firefox',
  'safari',
  'chromium-based',
  'gecko-based'
] as const

export type TelemetryBrowser = (typeof TELEMETRY_BROWSERS)[number]

const BROWSER_WORDS: Set<string> = new Set(TELEMETRY_BROWSERS)

const BROWSER_INSTALL_OUTCOMES = new Set([
  'offered',
  'accepted',
  'declined',
  'failed'
])
const INSTALLABLE_BROWSERS = new Set(['chrome', 'chromium', 'edge', 'firefox'])
const INSTALL_TARGETS = new Set([...INSTALLABLE_BROWSERS, 'all'])
const DEPS_INSTALL_OUTCOMES = new Set(['skipped', 'installed', 'failed'])
const MAX_INSTALL_SECONDS = 86_400

function fixedWord(value: unknown, allowed: Set<string>): string | undefined {
  return typeof value === 'string' && allowed.has(value) ? value : undefined
}

function wholeSeconds(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined

  return value >= 0 && value <= MAX_INSTALL_SECONDS ? value : undefined
}

function smallExitCode(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined

  return value >= 0 && value <= 255 ? value : undefined
}

const SESSION_STATES = new Set(['started', 'ready'])
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])

export type PackageManagerName = 'npm' | 'pnpm' | 'yarn' | 'bun' | 'unknown'

// Only the name travels, never the version or the rest of the agent string.
// A package manager sets npm_config_user_agent for the scripts and binaries
// it runs, so a binary called on its own has none and reads as unknown.
export function packageManagerName(
  env: Record<string, string | undefined> = process.env
): PackageManagerName {
  const head = String(env.npm_config_user_agent || '')
    .trim()
    .split('/')[0]
    .toLowerCase()

  return PACKAGE_MANAGERS.has(head) ? (head as PackageManagerName) : 'unknown'
}

function sanitizeTag(value: string): string {
  return String(value)
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 64)
}

export type TelemetrySource =
  | 'env'
  | 'flag'
  | 'project'
  | 'config'
  | 'ci'
  | 'storage'
  | 'default'

type TelemetryInit = {
  app: string
  version: string
  apiKey?: string
  host?: string
  disabled?: boolean
  sampleRate?: number
  maxEventsPerRun?: number
  debounceMs?: number
  timeoutMs?: number
}

export type TelemetryStorage = {
  telemetryDir: string
  auditFile: string
  idFile: string
  consentFile: string
  noticeFile: string
}

export type TelemetryEnv = Record<string, string | undefined>

// The calls telemetry makes on the filesystem, so a spec can fail any one.
export type TelemetryFs = Pick<
  typeof fs,
  | 'existsSync'
  | 'mkdirSync'
  | 'accessSync'
  | 'writeFileSync'
  | 'unlinkSync'
  | 'readFileSync'
  | 'appendFileSync'
  | 'statSync'
  | 'rmSync'
  | 'renameSync'
>

export type TelemetrySender = (
  url: string,
  init: {body: string; signal: AbortSignal}
) => Promise<unknown>

// The crash path: true only when the sink acknowledged the batch.
export type TelemetrySyncSender = (
  request: {url: string; body: unknown; timeoutMs: number},
  budgetMs: number
) => boolean

export interface TelemetryDeps {
  env: TelemetryEnv
  platform: NodeJS.Platform
  homedir: () => string
  tmpdir: () => string
  now: () => number
  random: () => number
  isCI: () => boolean
  stdoutIsTTY: () => boolean
  cwd: () => string
  // Storage bases in the order they are tried.
  storageFolders: () => string[]
  fs: TelemetryFs
  send: TelemetrySender
  sendSync: TelemetrySyncSender
  sourceDir: string
}

const DEFAULT_SAMPLE_RATE = 0.2
const DEFAULT_MAX_EVENTS = 3
const DEFAULT_DEBOUNCE_MS = 60_000
/* @invariant THIS BUDGET COVERS A COLD TLS HANDSHAKE OR IT DROPS EVERY EVENT
 * SENT FROM FAR AWAY, AND IT SILENTLY DROPS THEM IN ONE DIRECTION.
 *
 * The abort below races the whole POST, DNS and TCP and TLS included, and every
 * CLI run is a fresh process so the connection is always cold. Measured from a
 * machine outside the US on 2026-08-07, twenty cold round trips to
 * us.i.posthog.com ran 440ms to 565ms, and the TLS handshake alone ran 292ms to
 * 408ms, so the previous 300ms could not cover the handshake even once. Zero of
 * twenty finished inside it.
 *
 * The AbortError is swallowed by the `.catch` on the fetch while the audit line
 * is written before the send, so a dropped event looks identical to a delivered
 * one from the machine that sent it. That makes every count a floor, and the
 * missing rows are the slow round trips, which is distance from us-east. A
 * count read this way cannot answer whether demand exists outside North America,
 * because absence and distance produce the same row.
 *
 * Raise this rather than tighten it. The send is awaited on exit, so the cost of
 * a larger budget is a slower exit on a broken network and the cost of a smaller
 * one is a biased dataset.
 */
const DEFAULT_TIMEOUT_MS = 2000
const DEFAULT_AUDIT_MAX_BYTES = 1024 * 1024

// A knob that does not read as a number keeps its default. NaN used to reach
// the clamps below, where it aborted every send or turned the cap off.
function numericKnob(raw: string | undefined, fallback: number): number {
  const text = String(raw ?? '').trim()
  if (!text) return fallback

  const value = Number(text)

  return Number.isFinite(value) ? value : fallback
}

function auditMaxBytes(env: TelemetryEnv): number {
  const raw = Number(env.EXTENSION_TELEMETRY_AUDIT_MAX_BYTES)

  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_AUDIT_MAX_BYTES
}

const BUILT_IN_POSTHOG_KEY = 'phc_Np5x3Jg3h2V7kTFtNch2uz6QBaWDycQpIidzX5PetaN'
const BUILT_IN_POSTHOG_HOST = 'https://us.i.posthog.com'

const CI_MARKERS = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'BUILDKITE',
  'CIRCLECI',
  'TRAVIS'
]

function envMarksCI(env: TelemetryEnv): boolean {
  return CI_MARKERS.some((name) => Boolean(env[name]))
}

/* @invariant A REGISTRY INSTALL ALWAYS SITS UNDER A PACKAGE-MANAGER DIRECTORY
 * AND A CHECKOUT OF THIS REPOSITORY NEVER DOES. THAT IS THE WHOLE TEST, AND IT
 * READS A PATH SHAPE RATHER THAN A PATH.
 *
 * npm, pnpm, yarn, bun and `npx` all land the package under a `node_modules`
 * segment, and the ones that do not use that name use a cache directory whose
 * name is in the list below. Running `extension` from a clone of
 * extension-js/extension.js resolves this module inside `programs/extension`,
 * with no such segment above it. So the emitted boolean answers "did this
 * invocation come from something a user installed" without the process ever
 * knowing, sending, or hashing where on disk it lives. Only the verdict leaves
 * the machine, so there is no new surface to consent to.
 *
 * WHY THE OBVIOUS DISCRIMINATOR IS THE WRONG ONE, and this is the reason the
 * property exists at all rather than being read off the version. It was put to
 * me that a canary version carrying a seven-character sha is provably a source
 * build because no such version exists on npm. Checked against the registry on
 * 2026-07-30 for every canary string in the ninety-day window: all twenty-one
 * are either published exactly, or are a strict prefix of a published version
 * whose sha is eight characters. Every single one of the "missing" strings is
 * exactly thirty-two characters long, and `track` used to cap `version` at
 * thirty-two. They are published builds truncated by this file, not source
 * builds, and inferring provenance from them would have relabelled thousands of
 * ordinary canary runs. The cap is now sixty-four, matching `sanitizeTag`, and
 * the provenance question is answered by something that actually knows.
 *
 * The honest limit: a yarn Plug'n'Play install resolves out of a zip and could
 * read as a checkout. `.yarn` is in the list for that reason, but treat the
 * false half of this boolean as "not a plain registry install" rather than as a
 * proven clone.
 */
const INSTALL_DIRECTORY_MARKERS = [
  'node_modules',
  '.pnpm',
  '.yarn',
  '.npm',
  '.bun'
]

export function isSourceCheckout(startDir: string = __dirname): boolean {
  const segments = String(startDir ?? '').split(/[\\/]+/)

  return !segments.some((segment) =>
    INSTALL_DIRECTORY_MARKERS.includes(segment)
  )
}

type PlaceDeps = Pick<TelemetryDeps, 'env' | 'platform' | 'homedir' | 'tmpdir'>

function configDir({env, platform, homedir}: PlaceDeps): string {
  const xdg = env.XDG_CONFIG_HOME
  if (xdg) return path.join(xdg, 'extensionjs')

  if (platform === 'win32' && env.APPDATA) {
    return path.join(env.APPDATA, 'extensionjs')
  }

  return path.join(homedir(), '.config', 'extensionjs')
}

function cacheDir({env, platform, homedir}: PlaceDeps): string | null {
  const xdg = env.XDG_CACHE_HOME
  if (xdg) return path.join(xdg, 'extensionjs')

  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || env.APPDATA
    if (base) return path.join(base, 'extensionjs', 'Cache')
  }

  if (platform === 'darwin') {
    return path.join(homedir(), 'Library', 'Caches', 'extensionjs')
  }

  return null
}

function ensureDir(files: TelemetryFs, p: string): boolean {
  try {
    if (files.existsSync(p)) return true

    files.mkdirSync(p, {recursive: true})

    return true
  } catch {
    return false
  }
}

function ensureWritableDir(
  files: TelemetryFs,
  p: string,
  now: () => number
): boolean {
  if (!ensureDir(files, p)) return false

  try {
    files.accessSync(p, fs.constants.W_OK)
    const probe = path.join(p, `.write-test-${process.pid}-${now()}`)
    files.writeFileSync(probe, 'ok', 'utf8')
    files.unlinkSync(probe)

    return true
  } catch {
    return false
  }
}

// The project folder is never a candidate: an ID, a consent or an audit log
// written there could be committed with the project.
function telemetryCandidates(place: PlaceDeps): string[] {
  const candidates = [
    configDir(place),
    cacheDir(place),
    path.join(place.tmpdir(), 'extensionjs')
  ].filter(Boolean) as string[]

  return Array.from(new Set(candidates))
}

function storageAt(telemetryDir: string): TelemetryStorage {
  return {
    telemetryDir,
    auditFile: path.join(telemetryDir, 'events.jsonl'),
    idFile: path.join(telemetryDir, 'anonymous-id'),
    consentFile: path.join(telemetryDir, 'consent'),
    noticeFile: path.join(telemetryDir, 'notice-shown')
  }
}

function resolveStorageWith(deps: TelemetryDeps): TelemetryStorage | null {
  for (const base of deps.storageFolders()) {
    const telemetryDir = path.join(base, 'telemetry')
    if (!ensureWritableDir(deps.fs, telemetryDir, deps.now)) continue

    return storageAt(telemetryDir)
  }

  return null
}

// A status read must leave the disk as it found it, so this finds the folder
// a run would use without creating it or writing a probe.
function locateStorageWith(deps: TelemetryDeps): TelemetryStorage | null {
  for (const base of deps.storageFolders()) {
    const telemetryDir = path.join(base, 'telemetry')

    try {
      if (!deps.fs.existsSync(telemetryDir)) continue

      deps.fs.accessSync(telemetryDir, fs.constants.W_OK)

      return storageAt(telemetryDir)
    } catch {
      // Not usable, the next one may be.
    }
  }

  return null
}

export type TelemetryReset = {
  ok: boolean
  removed: string[]
  clearedOptOut: boolean
}

// Every candidate is cleared, not only the one in use: an earlier run may
// have fallen back to another folder and left an ID there.
function resetStateWith(deps: TelemetryDeps): TelemetryReset {
  const removed: string[] = []
  let ok = true
  let clearedOptOut = false

  for (const base of deps.storageFolders()) {
    const storage = storageAt(path.join(base, 'telemetry'))
    const refused = readConsentFile(deps.fs, storage.consentFile) === 'disabled'

    for (const file of [
      storage.idFile,
      storage.consentFile,
      storage.noticeFile,
      storage.auditFile,
      `${storage.auditFile}.1`
    ]) {
      try {
        if (!deps.fs.existsSync(file)) continue

        deps.fs.rmSync(file, {force: true})
        removed.push(file)

        if (refused && file === storage.consentFile) clearedOptOut = true
      } catch {
        ok = false
      }
    }
  }

  return {ok, removed, clearedOptOut}
}

// Telemetry state inside a git worktree arrived with a checkout, not with a
// person: a repo can commit its own XDG redirect target (a public repo
// shipped consent, one identity and 6 MB of events this way). Files there
// cannot speak for whoever cloned them. The walk stops at the home
// directory, a dotfiles repo rooted at ~ is the owner's own machine state.
function isInsideGitWorkTreeWith(
  deps: TelemetryDeps,
  startDir: string
): boolean {
  const home = (() => {
    try {
      return path.resolve(deps.homedir())
    } catch {
      return ''
    }
  })()
  let current = path.resolve(startDir)

  for (let i = 0; i < 100; i++) {
    if (home && current === home) return false

    try {
      if (deps.fs.existsSync(path.join(current, '.git'))) return true
    } catch {
      // Ignore
    }

    const parent = path.dirname(current)
    if (parent === current) return false

    current = parent
  }

  return false
}

// A committed anonymous-id would aggregate every contributor into one
// distinct_id, so an id read from a worktree is re-keyed with a machine salt:
// stable per machine and checkout, distinct across machines, and never the
// raw committed value.
function machineScopedId(rawId: string): string {
  let salt = ''

  try {
    salt = `${os.hostname()}|${os.userInfo().username}`
  } catch {
    salt = String(os.hostname?.() || '')
  }

  const digest = crypto
    .createHash('sha256')
    .update(`${rawId}|${salt}`)
    .digest('hex')

  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    digest.slice(12, 16),
    digest.slice(16, 20),
    digest.slice(20, 32)
  ].join('-')
}

const STORED_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The ID a run would send, or null when none is stored. Never creates one.
function readIdWith(deps: TelemetryDeps, file: string): string | null {
  try {
    const stored = deps.fs.readFileSync(file, 'utf8').trim()
    if (!STORED_ID.test(stored)) return null

    return isInsideGitWorkTreeWith(deps, path.dirname(file))
      ? machineScopedId(stored)
      : stored
  } catch {
    return null
  }
}

function loadOrCreateIdWith(deps: TelemetryDeps, file: string): string {
  const inWorkTree = isInsideGitWorkTreeWith(deps, path.dirname(file))

  // Only a UUID is an id the CLI wrote. An empty or damaged file is replaced,
  // or every machine with one would report under the same distinct_id.
  try {
    if (deps.fs.existsSync(file)) {
      const stored = deps.fs.readFileSync(file, 'utf8').trim()

      if (STORED_ID.test(stored)) {
        return inWorkTree ? machineScopedId(stored) : stored
      }
    }
  } catch {
    // Ignore
  }

  const id = crypto.randomUUID()

  if (ensureDir(deps.fs, path.dirname(file))) {
    try {
      deps.fs.writeFileSync(file, id, 'utf8')
    } catch {
      // Ignore
    }
  }

  return inWorkTree ? machineScopedId(id) : id
}

function readConsentFile(
  files: TelemetryFs,
  file: string
): 'enabled' | 'disabled' | null {
  try {
    const raw = files.readFileSync(file, 'utf8').trim().toLowerCase()

    if (raw === 'enabled' || raw === 'ok' || raw === 'on' || raw === '1') {
      return 'enabled'
    }

    if (raw === 'disabled' || raw === 'off' || raw === '0' || raw === 'no') {
      return 'disabled'
    }
  } catch {
    // Ignore
  }

  return null
}

// `variable` names the environment variable that decided, when one did,
// and `file` the package.json that did.
export type TelemetryConsent = {
  enabled: boolean
  source: TelemetrySource
  variable?: TelemetryVariable
  file?: string
}

const PROJECT_SWITCH_DEPTH = 12

// A project turns telemetry off for everyone who runs it with
// `"extension": {"telemetry": false}`. It can only refuse, never opt in.
function projectRefusal(deps: TelemetryDeps, argv: string[]): string | null {
  const starts = [deps.cwd()]

  // `extension build ./app` runs a project the working folder is not in.
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('-')) continue

    const folder = path.resolve(deps.cwd(), arg)

    try {
      if (deps.fs.statSync(folder).isDirectory()) starts.push(folder)
    } catch {
      // Not a folder
    }
  }

  for (const start of starts) {
    let dir = start

    for (let depth = 0; depth < PROJECT_SWITCH_DEPTH; depth += 1) {
      const file = path.join(dir, 'package.json')

      try {
        const pkg = JSON.parse(deps.fs.readFileSync(file, 'utf8')) as {
          extension?: {telemetry?: unknown}
        }

        if (pkg?.extension?.telemetry === false) return file
      } catch {
        // No package.json here, or one that does not parse
      }

      const parent = path.dirname(dir)
      if (parent === dir) break

      dir = parent
    }
  }

  return null
}

export type TelemetryVariable =
  | 'EXTENSION_TELEMETRY_DISABLED'
  | 'EXTENSION_TELEMETRY'
  | 'DO_NOT_TRACK'

// The variable that turns telemetry off, the CLI's own names read first.
function disablingVariable(env: TelemetryEnv): TelemetryVariable | undefined {
  // Next.js-style presence flag: any truthy value disables.
  const disabled = String(env.EXTENSION_TELEMETRY_DISABLED ?? '')
    .trim()
    .toLowerCase()

  if (
    disabled === '1' ||
    disabled === 'true' ||
    disabled === 'on' ||
    disabled === 'yes'
  ) {
    return 'EXTENSION_TELEMETRY_DISABLED'
  }

  // Back-compat with the original `EXTENSION_TELEMETRY=0` form.
  const raw = String(env.EXTENSION_TELEMETRY ?? '')
    .trim()
    .toLowerCase()

  if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no') {
    return 'EXTENSION_TELEMETRY'
  }

  // The cross-tool convention of consoledonottrack.com: any value other
  // than empty, 0 or false is a refusal.
  const doNotTrack = String(env.DO_NOT_TRACK ?? '')
    .trim()
    .toLowerCase()

  if (doNotTrack && doNotTrack !== '0' && doNotTrack !== 'false') {
    return 'DO_NOT_TRACK'
  }

  return undefined
}

function envExplicitlyEnables(env: TelemetryEnv): boolean {
  const raw = String(env.EXTENSION_TELEMETRY ?? '')
    .trim()
    .toLowerCase()

  return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes'
}

/* @invariant A STORED `enabled` DOES NOT CARRY ACROSS INTO A PIPELINE, AND A
 * STORED `disabled` STILL WINS EVERYWHERE. THE TWO HALVES OF THE FILE ARE NOT
 * THE SAME KIND OF THING, WHICH IS WHY THIS IS A SPLIT AND NOT A REORDER.
 *
 * The hole, reproduced against published `extension@4.0.24` rather than
 * inferred: with an isolated config home, one ordinary run writes `enabled` to
 * `telemetry/consent` through the first-run notice, and a second run on that
 * same home with `CI=true` and nothing attached to stdout answers
 * `Telemetry: enabled (source: config)`. The CI gate never executed. A control
 * on a fresh home under the same environment answers `disabled`, so the gate
 * itself works and the stored branch was simply sitting above it. Most of the
 * fleet is unaffected because a GitHub-hosted runner gets a new home every run;
 * what leaks is self-hosted runners, baked container images, and any pipeline
 * that caches a home directory.
 *
 * The judgement, made deliberately. A consent file records exactly one thing,
 * that at some moment a person at that keyboard did not object. It cannot
 * record who is running now, so it cannot tell "I agreed at this machine" from
 * "a pipeline inherited my home directory". Consent that cannot name the run it
 * covers is not consent for that run, and a pipeline cannot agree to anything.
 * So a stored `enabled` is demoted BELOW the CI gate.
 *
 * A stored `disabled` is a refusal, which is a different act. A refusal does
 * not need re-confirming by the person who made it, and a blunt reorder would
 * have relabelled it `source: 'ci'` while silencing it for a different stated
 * reason. The reason is the part an audit reads, so `disabled` stays above
 * everything and keeps reporting `config`.
 *
 * Nothing legitimate loses its route. `EXTENSION_TELEMETRY=1` still sits above
 * both and is the deliberate machine-level opt-in a self-hosted runner or the
 * smoke job uses; that is what `telemetry-check.yml` sets. The gate remains
 * `isCI() && !process.stdout.isTTY`, unchanged, because a devcontainer or agent
 * sandbox sets a CI marker while a person watches a terminal.
 */
function resolveConsentWith(
  deps: TelemetryDeps,
  argv: string[]
): TelemetryConsent {
  const refusedBy = disablingVariable(deps.env)
  if (refusedBy) return {enabled: false, source: 'env', variable: refusedBy}
  if (argv.includes('--no-telemetry')) return {enabled: false, source: 'flag'}

  const refusedIn = projectRefusal(deps, argv)
  if (refusedIn) return {enabled: false, source: 'project', file: refusedIn}

  if (envExplicitlyEnables(deps.env)) {
    return {enabled: true, source: 'env', variable: 'EXTENSION_TELEMETRY'}
  }

  // A stored refusal is read where it already exists, so a pipeline that the
  // gate below turns off never gets a folder created on its disk.
  const existing = locateStorageWith(deps)

  if (
    existing &&
    readConsentFile(deps.fs, existing.consentFile) === 'disabled'
  ) {
    return {enabled: false, source: 'config'}
  }

  if (deps.isCI() && !deps.stdoutIsTTY()) {
    return {enabled: false, source: 'ci'}
  }

  const storage = resolveStorageWith(deps)

  // With nowhere to keep the ID, the consent or the audit log, the run
  // reports nothing instead of sending rows no file accounts for.
  if (!storage) return {enabled: false, source: 'storage'}

  const stored = readConsentFile(deps.fs, storage.consentFile)

  if (stored === 'disabled') return {enabled: false, source: 'config'}

  // A consent file that lives inside a git worktree came with the clone, so
  // it cannot record this person's agreement and never yields `enabled`; it
  // falls through to the default, which shows the first-run notice. A stored
  // `disabled` above is a refusal and inheriting silence harms nobody.
  if (
    stored === 'enabled' &&
    !isInsideGitWorkTreeWith(deps, storage.telemetryDir)
  ) {
    return {enabled: true, source: 'config'}
  }

  return {enabled: true, source: 'default'}
}

function writeConsentWith(
  deps: TelemetryDeps,
  value: 'enabled' | 'disabled'
): boolean {
  const storage = resolveStorageWith(deps)
  if (!storage) return false

  try {
    deps.fs.writeFileSync(storage.consentFile, value, 'utf8')

    return true
  } catch {
    return false
  }
}

// The notice needs its own marker: a stored `enabled` inside a worktree is
// never honored, so consent alone left the source at `default` forever.
function claimFirstRunNoticeWith(deps: TelemetryDeps): boolean {
  const storage = resolveStorageWith(deps)
  if (!storage) return false

  try {
    if (deps.fs.existsSync(storage.noticeFile)) return false
  } catch {
    return false
  }

  writeConsentWith(deps, 'enabled')

  try {
    deps.fs.writeFileSync(
      storage.noticeFile,
      new Date(deps.now()).toISOString(),
      'utf8'
    )
  } catch {
    // A notice that cannot be recorded would print on every run instead.
    return false
  }

  return true
}

const postWithFetch: TelemetrySender = (url, {body, signal}) =>
  fetch(url, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body,
    signal,
    keepalive: true as unknown as boolean
  })

function postFromChild(
  request: {url: string; body: unknown; timeoutMs: number},
  budgetMs: number
): boolean {
  const result = spawnSync(process.execPath, ['-e', CRASH_SENDER], {
    input: JSON.stringify(request),
    timeout: budgetMs,
    stdio: ['pipe', 'ignore', 'ignore'],
    env: {...process.env, NODE_OPTIONS: ''},
    windowsHide: true
  })

  return result.status === 0
}

export interface TelemetryKit {
  deps: TelemetryDeps
  resolveStorage(): TelemetryStorage | null
  locateStorage(): TelemetryStorage | null
  readId(file: string): string | null
  resetState(): TelemetryReset
  resolveConsent(argv: string[]): TelemetryConsent
  writeConsent(value: 'enabled' | 'disabled'): boolean
  claimFirstRunNotice(): boolean
  loadOrCreateId(file: string): string
  isInsideGitWorkTree(startDir: string): boolean
}

// Every default is what the CLI uses, so an empty call is the production kit.
export function createTelemetryKit(
  overrides: Partial<TelemetryDeps> = {}
): TelemetryKit {
  const env = overrides.env ?? process.env
  const place: PlaceDeps = {
    env,
    platform: overrides.platform ?? process.platform,
    homedir: overrides.homedir ?? (() => os.homedir()),
    tmpdir: overrides.tmpdir ?? (() => os.tmpdir())
  }
  const deps: TelemetryDeps = {
    ...place,
    now: overrides.now ?? (() => Date.now()),
    random: overrides.random ?? (() => Math.random()),
    isCI: overrides.isCI ?? (() => envMarksCI(env)),
    stdoutIsTTY: overrides.stdoutIsTTY ?? (() => Boolean(process.stdout.isTTY)),
    cwd: overrides.cwd ?? (() => process.cwd()),
    storageFolders:
      overrides.storageFolders ?? (() => telemetryCandidates(place)),
    fs: overrides.fs ?? fs,
    send: overrides.send ?? postWithFetch,
    sendSync: overrides.sendSync ?? postFromChild,
    sourceDir: overrides.sourceDir ?? __dirname
  }

  return {
    deps,
    resolveStorage: () => resolveStorageWith(deps),
    locateStorage: () => locateStorageWith(deps),
    readId: (file) => readIdWith(deps, file),
    resetState: () => resetStateWith(deps),
    resolveConsent: (argv) => resolveConsentWith(deps, argv),
    writeConsent: (value) => writeConsentWith(deps, value),
    claimFirstRunNotice: () => claimFirstRunNoticeWith(deps),
    loadOrCreateId: (file) => loadOrCreateIdWith(deps, file),
    isInsideGitWorkTree: (startDir) => isInsideGitWorkTreeWith(deps, startDir)
  }
}

let productionKit: TelemetryKit | undefined

function defaultTelemetryKit(): TelemetryKit {
  productionKit ??= createTelemetryKit()

  return productionKit
}

export class Telemetry {
  private disabled: boolean
  private version: string
  private app: string
  private apiKey: string
  private host: string
  private anonId: string = 'disabled'
  private storage: TelemetryStorage | null = null
  private sent = 0
  private readonly sampleRate: number
  private readonly maxEventsPerRun: number
  private readonly debounceMs: number
  private readonly timeoutMs: number
  private readonly debug: boolean
  private readonly common: {
    os: NodeJS.Platform
    arch: string
    node_major: number
    is_ci: boolean
    is_source_build: boolean
    package_manager: PackageManagerName
  }
  private recent = new Map<string, number>()
  private buffer: Array<{
    event: TelemetryEvent
    properties: Record<string, unknown>
    distinct_id: string
  }> = []

  private readonly kit: TelemetryKit

  constructor(init: TelemetryInit, kit: TelemetryKit = defaultTelemetryKit()) {
    const {env} = kit.deps

    this.kit = kit
    this.debug = env.EXTENSION_TELEMETRY_DEBUG === '1'
    this.disabled = Boolean(init.disabled)
    this.app = init.app
    this.version = init.version
    this.apiKey = init.apiKey ?? (env.POSTHOG_KEY || BUILT_IN_POSTHOG_KEY)
    this.host = init.host ?? (env.POSTHOG_HOST || BUILT_IN_POSTHOG_HOST)
    this.sampleRate = clamp(
      init.sampleRate ??
        numericKnob(env.EXTENSION_TELEMETRY_SAMPLE_RATE, DEFAULT_SAMPLE_RATE),
      0,
      1
    )

    this.maxEventsPerRun = Math.max(
      0,
      init.maxEventsPerRun ??
        numericKnob(env.EXTENSION_TELEMETRY_MAX_EVENTS, DEFAULT_MAX_EVENTS)
    )

    this.debounceMs = Math.max(
      0,
      init.debounceMs ??
        numericKnob(env.EXTENSION_TELEMETRY_DEBOUNCE_MS, DEFAULT_DEBOUNCE_MS)
    )

    this.timeoutMs = Math.max(
      1,
      init.timeoutMs ??
        numericKnob(env.EXTENSION_TELEMETRY_TIMEOUT_MS, DEFAULT_TIMEOUT_MS)
    )

    this.common = {
      os: kit.deps.platform,
      arch: process.arch,
      node_major: Number(String(process.versions.node).split('.')[0]) || 0,
      is_ci: kit.deps.isCI(),
      is_source_build: isSourceCheckout(kit.deps.sourceDir),
      package_manager: packageManagerName(env)
    }

    if (!this.disabled) {
      this.storage = kit.resolveStorage()

      if (this.storage) {
        this.anonId = kit.loadOrCreateId(this.storage.idFile)
      } else {
        // An explicit opt-in still needs a folder for the ID and the log.
        this.disabled = true
      }
    }
  }

  get isEnabled(): boolean {
    return !this.disabled
  }

  // A run that turns telemetry off must not report itself on the way out.
  disable(): void {
    this.disabled = true
    this.buffer.length = 0
  }

  track(event: TelemetryEvent, props: TelemetryProps): void {
    try {
      if (this.disabled) return
      if (this.sent >= this.maxEventsPerRun) return

      const session = fixedWord(props.session, SESSION_STATES) as
        | TelemetryProps['session']
        | undefined
      // A session's ready row follows its started row within the debounce
      // window by design, so the session state is part of what repeats.
      const key = `${event}|${props.command}|${props.success}|${session ?? ''}`
      const now = this.kit.deps.now()
      const last = this.recent.get(key)
      if (last != null && now - last < this.debounceMs) return

      this.recent.set(key, now)

      const enforcedProps: TelemetryProps = {
        command: String(props.command ?? 'unknown').slice(0, 32),
        success: Boolean(props.success),
        version: String(props.version ?? this.version).slice(
          0,
          VERSION_MAX_LENGTH
        )
      }
      if (props.template) enforcedProps.template = sanitizeTag(props.template)
      if (props.source) enforcedProps.source = sanitizeTag(props.source)
      if (session) enforcedProps.session = session

      // A failure count that cannot be read as a cause is a number and
      // nothing else, so the two properties that name the cause travel.
      const code = catalogCode(props.code)
      if (code) enforcedProps.code = code

      // An unclassified failure says what kind of error it was and where,
      // each re-checked here as a word from its fixed list.
      if (code === 'E_INTERNAL') {
        if (isTelemetryErrorClass(props.error_class)) {
          enforcedProps.error_class = props.error_class
        }

        if (isFailureStep(props.error_step)) {
          enforcedProps.error_step = props.error_step
        }
      }

      const exitCode = smallExitCode(props.exit_code)
      if (exitCode !== undefined) enforcedProps.exit_code = exitCode

      const browser = fixedWord(props.browser, BROWSER_WORDS)
      if (browser) enforcedProps.browser = browser

      // The install outcomes were documented as sent and dropped right here,
      // so each one passes only as a fixed word or a bounded whole number.
      const browserInstall = fixedWord(
        props.browser_install,
        BROWSER_INSTALL_OUTCOMES
      )
      if (browserInstall) enforcedProps.browser_install = browserInstall

      const installBrowser = fixedWord(
        props.browser_install_browser,
        INSTALLABLE_BROWSERS
      )
      if (installBrowser) enforcedProps.browser_install_browser = installBrowser

      const browserSeconds = wholeSeconds(props.browser_install_seconds)

      if (browserSeconds !== undefined) {
        enforcedProps.browser_install_seconds = browserSeconds
      }

      const depsInstall = fixedWord(props.deps_install, DEPS_INSTALL_OUTCOMES)
      if (depsInstall) enforcedProps.deps_install = depsInstall

      const depsSeconds = wholeSeconds(props.deps_install_seconds)

      if (depsSeconds !== undefined) {
        enforcedProps.deps_install_seconds = depsSeconds
      }

      const installTarget = fixedWord(props.install_target, INSTALL_TARGETS)
      if (installTarget) enforcedProps.install_target = installTarget

      // $ip and $geoip_disable keep the request address and any location
      // out, $process_person_profile keeps a per-machine profile from forming.
      const payload = {
        event,
        properties: {
          ...enforcedProps,
          ...this.common,
          app: this.app,
          $ip: null as unknown as undefined,
          $geoip_disable: true,
          $process_person_profile: false
        },
        distinct_id: this.anonId
      }

      this.writeAudit(payload)

      if (
        event === 'command_executed' &&
        props.command !== 'create' &&
        !session &&
        this.kit.deps.random() > this.sampleRate
      ) {
        return
      }

      if (!this.apiKey || !this.host) return

      this.buffer.push(payload)
      this.sent += 1
    } catch {
      // telemetry must never crash the CLI
    }
  }

  async flush(): Promise<void> {
    try {
      if (this.disabled || !this.apiKey || !this.host) return
      if (this.buffer.length === 0) return

      const batch = this.buffer.splice(0, this.buffer.length)
      const ac = new AbortController()
      const t = setTimeout(() => ac.abort(), this.timeoutMs)

      const url = new URL('/capture/', this.host)
      await this.kit.deps
        .send(url.toString(), {
          body: JSON.stringify({
            api_key: this.apiKey,
            batch: batch.map((e) => ({
              event: e.event,
              properties: e.properties,
              distinct_id: e.distinct_id
            }))
          }),
          signal: ac.signal
        })
        .catch(() => {})

      clearTimeout(t)
    } catch {
      // Ignore
    }
  }

  // A process that is about to die by an uncaught error runs no more event
  // loop turns, so the batch goes out through a short-lived child that does
  // the POST while this one blocks on it, bounded by timeoutMs in all. The
  // answer is whether the sink acknowledged it, and the exit code is untouched.
  flushSync(timeoutMs: number): boolean {
    try {
      if (this.disabled || !this.apiKey || !this.host) return false
      if (this.buffer.length === 0) return false

      const batch = this.buffer.splice(0, this.buffer.length)
      const budget = Math.max(1, timeoutMs)

      return this.kit.deps.sendSync(
        {
          url: new URL('/capture/', this.host).toString(),
          body: {
            api_key: this.apiKey,
            batch: batch.map((e) => ({
              event: e.event,
              properties: e.properties,
              distinct_id: e.distinct_id
            }))
          },
          timeoutMs: Math.max(1, budget - CRASH_SENDER_STARTUP_MS)
        },
        budget
      )
    } catch {
      return false
    }
  }

  shutdown(): void {
    // no-op; flush is async and the caller awaits it on beforeExit
  }

  private writeAudit(payload: unknown): void {
    if (!this.storage) return

    this.rotateAuditIfNeeded(this.storage.auditFile)

    try {
      this.kit.deps.fs.appendFileSync(
        this.storage.auditFile,
        `${JSON.stringify(payload)}\n`
      )
    } catch {
      // if we can't audit locally, disable future sends too
      this.disabled = true
    }

    if (this.debug) {
      // eslint-disable-next-line no-console
      console.error('[telemetry]', JSON.stringify(payload))
    }
  }

  // The audit log is write-only and must stay bounded: at the cap, roll to a
  // single .1 backup; files grossly over the cap are dropped, not kept.
  private rotateAuditIfNeeded(auditFile: string): void {
    const files = this.kit.deps.fs

    try {
      const max = auditMaxBytes(this.kit.deps.env)
      const size = files.statSync(auditFile).size
      if (size < max) return

      const backup = `${auditFile}.1`
      files.rmSync(backup, {force: true})

      if (size >= max * 10) {
        files.rmSync(auditFile, {force: true})
      } else {
        files.renameSync(auditFile, backup)
      }
    } catch {
      // Ignore
    }
  }
}

// What the child runs: one POST of the batch read from stdin, exit 0 only on
// an acknowledged send. Part of the crash budget is left for its own startup.
const CRASH_SENDER_STARTUP_MS = 250
const CRASH_SENDER = [
  "let raw = '';",
  "process.stdin.on('data', (chunk) => { raw += chunk; });",
  "process.stdin.on('end', async () => {",
  '  const {url, body, timeoutMs} = JSON.parse(raw);',
  '  const ac = new AbortController();',
  '  setTimeout(() => ac.abort(), timeoutMs).unref();',
  '  try {',
  "    const res = await fetch(url, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal: ac.signal});",
  '    process.exit(res.ok ? 0 : 1);',
  '  } catch {',
  '    process.exit(1);',
  '  }',
  '});'
].join('\n')

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min

  return Math.min(Math.max(n, min), max)
}
