// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {supportsColor} from 'pintor'
import {scrubBrand} from './branding'
import {resolveDevelopDistRoot} from './develop-context'
import {isOwnLoader, loaderName} from './loader-identity'
import {fatalLine, isDebug, prefix, prints} from './messaging'
import {unwrapNamedCauses} from './named-cause'

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g

// Diagnostics leave through console.error, so stderr decides their color by
// the rule the CLI's own lines follow: FORCE_COLOR, NO_COLOR, then the TTY.
export function diagnosticsHaveColor(): boolean {
  return supportsColor(process.stderr)
}

interface StatsToStringLike {
  toString: (options?: {
    colors?: boolean
    all?: boolean
    errors?: boolean
    warnings?: boolean
  }) => string
  toJson?: (options?: {all?: boolean; warnings?: boolean}) => {
    warnings?: Array<{code?: unknown; message?: unknown}>
  }
}

// These warnings already printed on the human channel at the moment the
// plugin acted, so the stats render skips them to keep one visible line each.
const EMIT_TIME_WARNING_CODES = new Set([
  'ManifestFatalShapeWarning',
  'ManifestLegacyWarning',
  'ManifestDescriptionWarning'
])

export function isEmitTimeWarning(
  warning: {code?: unknown} | string | null | undefined
): boolean {
  if (!warning || typeof warning === 'string') return false

  return EMIT_TIME_WARNING_CODES.has(String(warning.code || ''))
}

function collectEmitTimeWarningTexts(stats: StatsToStringLike): Set<string> {
  const texts = new Set<string>()

  try {
    const warnings = stats.toJson?.({all: false, warnings: true})?.warnings

    for (const warning of warnings || []) {
      if (!isEmitTimeWarning(warning)) continue

      const text = String(warning?.message ?? '')
        .replace(ANSI_PATTERN, '')
        .trim()
      if (text) texts.add(text)
    }
  } catch {
    // Ignore
  }

  return texts
}

function dropEmitTimeWarningBlocks(raw: string, excluded: Set<string>): string {
  if (excluded.size === 0) return raw

  const kept: string[] = []
  let block: string[] | null = null

  const flush = () => {
    if (!block) return

    const body = block
      .slice(1)
      .map((line) => line.replace(ANSI_PATTERN, ''))
      .join('\n')
      .trim()
    if (!excluded.has(body)) kept.push(...block)

    block = null
  }

  for (const line of String(raw).split('\n')) {
    const plain = line.replace(ANSI_PATTERN, '')

    if (/^WARNING(?: in .+)?$/.test(plain)) {
      flush()
      block = [line]
      continue
    }

    if (/^ERROR(?: in .+)?$/.test(plain)) {
      flush()
      kept.push(line)
      continue
    }

    if (block) {
      block.push(line)
      continue
    }

    kept.push(line)
  }

  flush()

  return kept.join('\n')
}

const CASE_MISMATCH_PATTERN =
  /\[CaseSensitivePathsPlugin\]\s*`([^`]+)`\s*does not match the corresponding path on disk\s*`?([^`\s]+?)`?\.?\s*$/

// A casing mismatch is a user-facing refusal, not a plugin crash. Collapse
// the plugin's stack to one clear line and keep the frames for author mode.
export function humanizeCaseMismatchBlocks(
  raw: string,
  showStack: boolean = isDebug()
): string {
  const lines = String(raw || '').split('\n')
  const out: string[] = []
  let droppingStack = false

  for (const line of lines) {
    const plain = line.replace(ANSI_PATTERN, '')
    const match = CASE_MISMATCH_PATTERN.exec(plain)

    if (match) {
      const reference = match[1]
      const onDisk = match[2]
      out.push(
        `  × \`${reference}\` does not match its casing on disk: \`${onDisk}\`.`,
        `    Case-sensitive filesystems fail this reference. Rename the file or the import so both agree.`
      )

      droppingStack = !showStack
      continue
    }

    if (droppingStack) {
      if (plain.trim().startsWith('│')) continue

      droppingStack = false
    }

    out.push(line)
  }

  return out.join('\n')
}

// A diagnostic with no file is headed by its own first line, glyph included,
// so that line is the top of the body and the header names no location.
const MESSAGE_HEAD_PATTERN = /^[⚠×]\s/
const LEADING_SPACE_PATTERN = new RegExp(`^((?:${ANSI_PATTERN.source})*)\\s+`)

// The glyph and severity word a report of ours opens with, which the header
// above it already gave.
const PAINT = `(?:${ANSI_PATTERN.source})*`
const OWN_SEVERITY = `${PAINT}⏵⏵⏵${PAINT}(?: (?:Warning|Error):)? `
const HEAD_SEVERITY_PATTERN = new RegExp(`([⚠×]${PAINT}\\s)${OWN_SEVERITY}`)

function messageOfHead(line: string): string {
  return line
    .slice(line.indexOf(' in ') + ' in '.length)
    .replace(LEADING_SPACE_PATTERN, '$1')
    .replace(HEAD_SEVERITY_PATTERN, '$1')
}

// The bundler heads a loader's report with the loader's absolute path. For a
// loader of ours that names a folder inside the installed package only.
const LOADER_HEAD_PATTERN =
  /^\s*[⚠×]\s+Module (?:Warning|Error) \(from ([^\n]*)\):\s*$/

// The first line of that report: its gutter, then the glyph and severity
// word the header above it already gave.
const REPORT_HEAD_PATTERN = new RegExp(
  `^\\s*${PAINT}│${PAINT} ?(?:${OWN_SEVERITY})?`
)

// The bundler's ERROR/WARNING head lines become standard-anatomy headers; the
// diagnostic body under them keeps its code frames and squiggles verbatim.
export function wrapStatsBlocks(
  raw: string,
  ownLoaderRoot: string = resolveDevelopDistRoot()
): string {
  const lines = String(raw || '').split('\n')
  const wrapped: string[] = []
  let inBlock = false
  let loaderHead = ''

  for (const line of lines) {
    const plain = line.replace(ANSI_PATTERN, '')

    const loaderPath = inBlock
      ? LOADER_HEAD_PATTERN.exec(plain)?.[1]
      : undefined

    if (loaderPath && isOwnLoader(loaderPath, ownLoaderRoot)) {
      loaderHead = line.slice(0, line.indexOf('Module '))
      continue
    }

    if (loaderPath) {
      const from = line.indexOf('(from ') + '(from '.length
      wrapped.push(
        `  ${line.slice(0, from)}${loaderName(loaderPath)}${line.slice(line.lastIndexOf('):'))}`
      )

      continue
    }

    if (loaderHead) {
      wrapped.push(`  ${loaderHead}${line.replace(REPORT_HEAD_PATTERN, '')}`)
      loaderHead = ''
      continue
    }

    const errorHead = /^ERROR(?: in (.+))?$/.exec(plain)
    const warningHead = /^WARNING(?: in (.+))?$/.exec(plain)

    if (errorHead || warningHead) {
      const subject = String((errorHead || warningHead)?.[1] || '').trim()
      const headIsMessage = MESSAGE_HEAD_PATTERN.test(subject)
      const file = headIsMessage ? '' : subject.replace(/\.$/, '')
      const kind = errorHead ? 'error' : 'warning'
      const channel = errorHead ? ('error' as const) : ('warn' as const)
      const location = file ? ` in ${file}` : ''
      wrapped.push(
        `${prefix(channel, `Build ${kind}`)} Build ${kind}${location}.`
      )

      if (headIsMessage) wrapped.push(`    ${messageOfHead(line)}`)

      inBlock = true
      continue
    }

    if (inBlock && plain.trim().length > 0) {
      wrapped.push(`  ${line}`)
      continue
    }

    wrapped.push(line)
  }

  return wrapped.join('\n')
}

export function renderStatsBlocks(
  stats: StatsToStringLike,
  opts: {errors: boolean; warnings: boolean}
): string {
  const colored = diagnosticsHaveColor()
  const raw = stats.toString({
    colors: colored,
    all: false,
    errors: opts.errors,
    warnings: opts.warnings
  })
  if (!raw) return ''

  const filtered = opts.warnings
    ? dropEmitTimeWarningBlocks(raw, collectEmitTimeWarningTexts(stats))
    : raw
  if (!filtered.trim()) return ''

  const blocks = wrapStatsBlocks(
    scrubBrand(
      humanizeCaseMismatchBlocks(
        unwrapNamedCauses(filtered, {keepStack: isDebug()})
      )
    )
  )

  // The bundler styles words inside a message whatever it was asked, and
  // the header glyph follows stdout, so a plain stream is stripped here.
  return colored ? blocks : blocks.replace(ANSI_PATTERN, '')
}

// A failed build lists its warnings as a green one does: the summary line
// counts them, so the reader must find each one below it.
export function handleStatsErrors(stats: import('@rspack/core').Stats): void {
  try {
    const str = renderStatsBlocks(stats, {
      errors: true,
      warnings: prints('warn')
    })

    if (str) fatalLine(str)
  } catch {
    // Ignore if stats.toString fails
  }
}
