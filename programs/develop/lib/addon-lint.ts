// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  ADDON_REVIEWER_NOTE_FILE,
  AUTHOR_ONLY_CODES,
  retireAddonReviewerNote,
  writeAddonReviewerNote
} from './addon-reviewer-note'
import type {AddonLintSummary} from './build-summary'
import type {BuildToolchain} from './build-toolchain'
import {type ChunkProvenance, chunkFileOf} from './chunk-dependency-provenance'
import {codedError} from './coded-error'
import {isGeckoBasedBrowser} from './constants'
import * as messages from './messages'
import {CODES} from './messaging'
import {
  type AnyModule,
  ensureOptionalModuleLoaded,
  formatInstallHint
} from './optional-deps-resolver'
import {canonicalizeDir, canonicalizeResourcePath} from './resource-path'
import {classifyEntrySurface} from './split-chunks'

// The one place the default lives. Flip it here and the CLI flag, the config
// key and the merge defaults follow.
export const ADDON_LINT_DEFAULT = true

// Measured at about 0.3 s per MB of emitted JS on a fast laptop, so this
// covers a 30 MB bundle on a machine six times slower before it gives up.
export const ADDON_LINT_TIMEOUT_MS = 60_000

// Enough to act on, short enough to keep the receipt readable.
export const ADDON_LINT_MAX_PRINTED = 20

export const ADDON_LINT_PACKAGE = 'addons-linter'

// Our manifest step already prints a better-worded warning for this one, so
// repeating the linter's copy would show the same defect twice.
const DUPLICATED_BY_BUILD_WARNINGS = new Set([
  'MISSING_DATA_COLLECTION_PERMISSIONS'
])

// The linter files these as notices while their manifest key twins are
// warnings, and a permission the minimum version lacks is the same defect.
const NOTICES_PRINTED_AS_WARNINGS = new Set([
  'PERMISSION_FIREFOX_UNSUPPORTED_BY_MIN_VERSION',
  'PERMISSION_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION'
])

interface AddonLintFinding {
  code?: string
  message?: string
  description?: string
  file?: string
  line?: number
  column?: number
}

export interface AddonLintOutput {
  errors?: AddonLintFinding[]
  warnings?: AddonLintFinding[]
  notices?: AddonLintFinding[]
}

type AddonLintLevel = 'error' | 'warning'

export interface AddonLintLine {
  level: AddonLintLevel
  code: string
  message: string
  location: string
}

type AddonLintResult =
  | {status: 'skipped'; reason: 'disabled' | 'mode' | 'browser'}
  | {status: 'missing'; hint: string | null}
  | {status: 'failed'; reason: string; line: string; debugLine: string}
  | {
      status: 'linted'
      findings: number
      lines: string[]
      reviewerNote: {path: string; line: string} | null
    }

type LinterModule = {
  createInstance: (options: {
    config: Record<string, unknown>
    runAsBinary: boolean
  }) => {run: (deps?: Record<string, unknown>) => Promise<AddonLintOutput>}
}

export type LoadAddonLinter = (projectPath: string) => Promise<LinterModule>

export interface RunAddonLintInput {
  projectPath: string
  distPath: string
  distDisplay: string
  browser: string
  mode: 'development' | 'production' | 'none'
  enabled?: boolean
  loadLinter?: LoadAddonLinter
  timeoutMs?: number
  // A thunk, so a build that skips the lint never walks the chunk graph.
  chunkProvenance?: () => Map<string, ChunkProvenance>
  // The versions the reviewer note opens with, so the paste carries them.
  toolchain?: BuildToolchain
}

// The hint is per project rather than per build so `--browser all` and a
// library host looping over targets read it once, not once per target.
const hintedProjects = new Set<string>()

// The linter's module or a namespace whose default export is that module.
type MaybeLinter = {createInstance?: unknown; default?: MaybeLinter} | undefined

function toModule(loaded: AnyModule): LinterModule {
  const candidate = (loaded as MaybeLinter)?.createInstance
    ? (loaded as MaybeLinter)
    : (loaded as MaybeLinter)?.default

  if (typeof candidate?.createInstance !== 'function') {
    throw codedError(
      CODES.E_OPTIONAL_DEP_LOAD,
      `${ADDON_LINT_PACKAGE} exports no createInstance`
    )
  }

  return candidate as LinterModule
}

const defaultLoadLinter: LoadAddonLinter = (projectPath) =>
  ensureOptionalModuleLoaded<LinterModule>({
    integration: 'AMO',
    projectPath,
    dependencyId: ADDON_LINT_PACKAGE,
    moduleAdapter: toModule
  })

export function shouldRunAddonLint(input: {
  browser: string
  mode: RunAddonLintInput['mode']
  enabled?: boolean
}): Extract<AddonLintResult, {status: 'skipped'}> | null {
  if ((input.enabled ?? ADDON_LINT_DEFAULT) === false) {
    return {status: 'skipped', reason: 'disabled'}
  }

  // Store rules apply to what ships, and a dev artifact carries dev-only
  // grants the linter would flag for nothing.
  if (input.mode !== 'production') {
    return {status: 'skipped', reason: 'mode'}
  }

  if (!isGeckoBasedBrowser(String(input.browser))) {
    return {status: 'skipped', reason: 'browser'}
  }

  return null
}

// Whether the build names an oversize script on its own: a target the store
// check covers, and no linter answer that would name the same file.
export function buildNamesOversizeFiles(
  result: AddonLintResult,
  input: {browser: string; mode: RunAddonLintInput['mode']}
): boolean {
  if (result.status === 'missing' || result.status === 'failed') return true
  if (result.status !== 'skipped' || result.reason !== 'disabled') return false

  return shouldRunAddonLint({...input, enabled: true}) === null
}

function locationOf(finding: AddonLintFinding): string {
  const file = String(finding.file || '').trim()
  if (!file) return ''

  const line = typeof finding.line === 'number' ? `:${finding.line}` : ''

  return `${file}${line}`
}

function oneLine(text: unknown): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function quotedIn(text: string): string[] {
  return Array.from(text.matchAll(/"([^"]+)"/g), (match) => match[1])
}

// The linter words some findings as a fixed title and names the file or key
// only in a one-sentence description, which is then the line worth printing.
function textOf(finding: AddonLintFinding): string {
  const message = oneLine(finding.message)
  const description = oneLine(finding.description)

  if (!message || !description) return message || description
  if (quotedIn(message).length > 0) return message

  const isOneSentence = !/[.!?]\s+\S/.test(
    description.replace(/"[^"]*"/g, '""')
  )
  const namesMore = quotedIn(description).some(
    (subject) => !message.includes(subject)
  )

  return isOneSentence && namesMore ? description : message
}

// The longest stretch of source a finding line quotes, and of any message.
const CODE_EXCERPT_MAX = 80
const MESSAGE_MAX = 240

// Head and tail both stay: in a minified callee the tail names the method.
function excerpt(code: string, max = CODE_EXCERPT_MAX): string {
  if (code.length <= max) return code

  const half = Math.floor((max - 1) / 2)

  return `${code.slice(0, half)}…${code.slice(code.length - half)}`
}

// A rule that crashed on a syntax form asks for an upstream report. That is
// the linter's own gap, so it reads as one and not as a task for the user.
function linterGapText(message: string): string | undefined {
  const crash = message.match(
    /^Error in ([\w@/-]+): (.+?)\.?\s+Please report\b/
  )
  if (!crash) return undefined

  const form = message.match(/title=unexpected%20(\w+)%20in/)?.[1]
  const what = form ? `an unexpected ${form}` : crash[2].toLowerCase()

  return `addons-linter could not check this code (its ${crash[1]} rule stopped at ${what}), a limit of the linter and not a finding`
}

// no-unsanitized quotes the whole callee or target, which in a minified
// bundle can be a function several KB long.
function withShortCode(message: string): string {
  const unsafe = message.match(
    /^(Unsafe (?:call|assignment) to )(.+?)( for argument \d+(?: \(.*\))?)?$/
  )
  const text = unsafe
    ? `${unsafe[1]}${excerpt(unsafe[2])}${unsafe[3] || ''}`
    : message

  return excerpt(text, MESSAGE_MAX)
}

function toLine(level: AddonLintLevel, finding: AddonLintFinding) {
  const text = textOf(finding)

  return {
    level,
    code: String(finding.code || 'UNKNOWN').trim(),
    message: linterGapText(text) ?? withShortCode(text),
    location: locationOf(finding)
  } satisfies AddonLintLine
}

// Errors first: those are the ones addons.mozilla.org rejects outright.
export function collectAddonLintLines(
  output: AddonLintOutput | null | undefined
): AddonLintLine[] {
  const errors = Array.isArray(output?.errors) ? output.errors : []
  const warnings = Array.isArray(output?.warnings) ? output.warnings : []
  const notices = Array.isArray(output?.notices) ? output.notices : []

  const seen = new Set<string>()

  return [
    ...errors.map((finding) => toLine('error', finding)),
    ...warnings.map((finding) => toLine('warning', finding)),
    ...notices
      .map((finding) => toLine('warning', finding))
      .filter((line) => NOTICES_PRINTED_AS_WARNINGS.has(line.code))
  ]
    .filter((line) => !DUPLICATED_BY_BUILD_WARNINGS.has(line.code))
    .filter((line) => {
      // Two findings that print the same line are one problem to act on.
      const printed = [line.level, line.code, line.message, line.location].join(
        '\0'
      )
      if (seen.has(printed)) return false

      seen.add(printed)

      return true
    })
}

// The size at which addons-linter stops parsing a file and fails it.
export const ADDON_LINT_PARSE_LIMIT_MB = 5

const SINGLE_FILE_SURFACES = {
  background: 'background script',
  content_script: 'content script',
  script: 'injected script'
} as const

// The surface that loads an emitted script as its only file, read from the
// chunk name. A page, a shared chunk and a data file all answer null.
function singleFileSurfaceOf(location: string): string | null {
  const file = chunkFileOf(location)
  if (!/\.m?js$/i.test(file)) return null

  const surface = classifyEntrySurface(file.replace(/\.m?js$/i, ''))

  return surface === 'page' ? null : SINGLE_FILE_SURFACES[surface]
}

function emittedFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) return emittedFiles(full, base)

    return [path.relative(base, full).split(path.sep).join('/')]
  })
}

// What the build can say when no linter answered or the check is off: each
// single-file script in dist the store would refuse to parse.
export function oversizeSingleFileLines(distPath: string): string[] {
  const limitBytes = ADDON_LINT_PARSE_LIMIT_MB * 1024 * 1024

  try {
    return emittedFiles(distPath)
      .sort()
      .flatMap((file) => {
        const surface = singleFileSurfaceOf(file)
        if (!surface) return []

        const bytes = fs.statSync(path.join(distPath, file)).size
        if (bytes < limitBytes) return []

        return [
          messages.fileTooLargeForStore(
            file,
            bytes,
            messages.addonLintFileTooLargeFix(
              ADDON_LINT_PARSE_LIMIT_MB,
              surface
            )
          )
        ]
      })
  } catch {
    // A size hint can never fail a green build.
    return []
  }
}

// The linter locates a finding by its path inside dist, which is the emitted
// chunk name the provenance map is keyed by.
export function attributionFor(
  location: string,
  chunkProvenance?: Map<string, ChunkProvenance>,
  code = '',
  browser = 'firefox'
): string {
  if (AUTHOR_ONLY_CODES.has(code)) {
    return messages.addonLintUnsupportedApiFix(browser)
  }

  if (code === 'FILE_TOO_LARGE') {
    return messages.addonLintFileTooLargeFix(
      ADDON_LINT_PARSE_LIMIT_MB,
      singleFileSurfaceOf(location)
    )
  }

  if (!chunkProvenance || chunkProvenance.size === 0) return ''

  const provenance = chunkProvenance.get(chunkFileOf(location))

  if (!provenance) return ''

  return messages.addonLintDependencyAttribution(
    provenance.packages,
    provenance.onlyDependencies
  )
}

export function formatAddonLintFindings(
  output: AddonLintOutput | null | undefined,
  distDisplay: string,
  maxPrinted: number = ADDON_LINT_MAX_PRINTED,
  chunkProvenance?: Map<string, ChunkProvenance>,
  browser = 'firefox'
): {findings: number; lines: string[]} {
  const all = collectAddonLintLines(output)
  if (all.length === 0) return {findings: 0, lines: []}

  const errorCount = all.filter((line) => line.level === 'error').length
  const warningCount = all.length - errorCount
  const shown = all.slice(0, Math.max(0, maxPrinted))
  const lines = [
    messages.addonLintSummary(errorCount, warningCount, distDisplay),
    ...shown.map((line) =>
      messages.addonLintFinding(
        line.level,
        line.code,
        line.message,
        line.location,
        attributionFor(line.location, chunkProvenance, line.code, browser)
      )
    )
  ]

  if (all.length > shown.length) {
    lines.push(messages.addonLintMore(all.length - shown.length, distDisplay))
  }

  return {findings: all.length, lines}
}

// The note is a convenience beside the findings, so a disk that refuses it
// costs the line that names it and nothing else.
function reviewerNoteFor(
  input: RunAddonLintInput,
  output: AddonLintOutput,
  chunkProvenance?: Map<string, ChunkProvenance>
) {
  try {
    const written = writeAddonReviewerNote({
      projectPath: input.projectPath,
      distPath: input.distPath,
      distDisplay: input.distDisplay,
      lines: collectAddonLintLines(output),
      chunkProvenance,
      toolchain: input.toolchain
    })

    if (!written) return null

    return {
      path: written,
      line: messages.addonLintReviewerNote(
        path.join(path.dirname(input.distDisplay), ADDON_REVIEWER_NOTE_FILE)
      )
    }
  } catch {
    return null
  }
}

class AddonLintTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AddonLintTimeout(`timed out after ${Math.round(ms / 1000)} s`))
    }, ms)
    // A late linter must not keep a finished build process alive.
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

function silentConsole() {
  return {log() {}, error() {}, warn() {}, info() {}}
}

export async function runAddonLint(
  input: RunAddonLintInput
): Promise<AddonLintResult> {
  const skipped = shouldRunAddonLint(input)
  if (skipped) return skipped

  let linter: LinterModule

  try {
    linter = await (input.loadLinter || defaultLoadLinter)(input.projectPath)
  } catch (error) {
    // No lint ran, so a note an earlier lint wrote describes another dist.
    const staleNote = retireAddonReviewerNote(input.distPath)

    // The package is there and cannot be used, so installing it is no answer.
    if (
      (error as {code?: unknown} | null)?.code === CODES.E_OPTIONAL_DEP_LOAD
    ) {
      return unusableAddonLint(error, input, staleNote)
    }

    if (hintedProjects.has(input.projectPath)) {
      return {status: 'missing', hint: null}
    }

    hintedProjects.add(input.projectPath)

    return {
      status: 'missing',
      hint: messages.addonLintNotInstalled(
        formatInstallHint(input.projectPath, [ADDON_LINT_PACKAGE]),
        staleNoteDisplay(staleNote, input.distDisplay)
      )
    }
  }

  try {
    const instance = linter.createInstance({
      config: {
        _: [input.distPath],
        logLevel: 'fatal',
        stack: false,
        pretty: false,
        boring: true,
        warningsAsErrors: false,
        metadata: false,
        output: 'none',
        selfHosted: false,
        // Source maps are not part of what AMO reviews.
        shouldScanFile: (fileName: string) => !/\.map$/i.test(fileName)
      },
      // Never let the linter call process.exit on the build.
      runAsBinary: false
    })
    const output = await withTimeout(
      instance.run({_console: silentConsole()}),
      input.timeoutMs ?? ADDON_LINT_TIMEOUT_MS
    )

    const chunkProvenance = input.chunkProvenance?.()

    return {
      status: 'linted',
      ...formatAddonLintFindings(
        output,
        input.distDisplay,
        ADDON_LINT_MAX_PRINTED,
        chunkProvenance,
        input.browser
      ),
      reviewerNote: reviewerNoteFor(input, output, chunkProvenance)
    }
  } catch (error) {
    return failedAddonLint(error, input.distDisplay, input.distPath)
  }
}

// The note sits beside the dist folder, so it is shown the way dist is.
function staleNoteDisplay(
  staleNote: string | null,
  distDisplay: string
): string | null {
  return staleNote
    ? path.join(path.dirname(distDisplay), path.basename(staleNote))
    : null
}

// With the dist path, the note of an earlier lint is retired: a lint that
// crashed or timed out wrote none, so the one on disk is another build's.
export function failedAddonLint(
  error: unknown,
  distDisplay: string,
  distPath?: string
): Extract<AddonLintResult, {status: 'failed'}> {
  const message = String((error as Error)?.message || error)
  const reason =
    error instanceof AddonLintTimeout
      ? `${ADDON_LINT_PACKAGE} ${message}`
      : `${ADDON_LINT_PACKAGE} crashed: ${message}`
  const staleNote = distPath ? retireAddonReviewerNote(distPath) : null

  return {
    status: 'failed',
    reason,
    line: messages.addonLintFailed(
      reason,
      distDisplay,
      staleNoteDisplay(staleNote, distDisplay)
    ),
    debugLine: messages.addonLintFailedDebug(reason)
  }
}

// A copy inside the project reads the way the project names its files, and
// one outside it keeps the full path, since that is the only way to find it.
function copyDisplay(copy: string, projectPath: string): string {
  // Both paths as given first, then both resolved: one short and one long
  // spelling of the same Windows folder would never read as inside.
  const pairs = [
    [projectPath, copy],
    [canonicalizeDir(projectPath), canonicalizeResourcePath(copy)]
  ]

  for (const [root, file] of pairs) {
    const relative = path.relative(root, file)
    const climbs = relative === '..' || relative.startsWith(`..${path.sep}`)

    if (relative && !climbs && !path.isAbsolute(relative)) return relative
  }

  return copy
}

function unusableAddonLint(
  error: unknown,
  input: RunAddonLintInput,
  staleNote: string | null
): Extract<AddonLintResult, {status: 'failed'}> {
  const {cause, message, resolvedPath} = error as {
    cause?: unknown
    message?: unknown
    resolvedPath?: unknown
  }
  const why = String((cause as Error | undefined)?.message || cause || message)
  const where =
    typeof resolvedPath === 'string' && resolvedPath
      ? ` at ${copyDisplay(resolvedPath, input.projectPath)}`
      : ''
  const reason = `${ADDON_LINT_PACKAGE}${where} is installed but cannot be used: ${why.split('\n')[0]}`

  return {
    status: 'failed',
    reason,
    line: messages.addonLintUnusable(
      reason,
      formatInstallHint(input.projectPath, [ADDON_LINT_PACKAGE]),
      staleNoteDisplay(staleNote, input.distDisplay)
    ),
    debugLine: messages.addonLintFailedDebug(reason)
  }
}

export function summarizeAddonLint(result: AddonLintResult): AddonLintSummary {
  switch (result.status) {
    case 'linted':
      return {status: 'linted', findings: result.findings}
    case 'missing':
      return {status: 'missing'}
    case 'failed':
      return {status: 'failed', reason: result.reason}
    default:
      return {status: 'skipped', reason: result.reason}
  }
}
