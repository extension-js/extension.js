import * as fs from 'node:fs'
import * as path from 'node:path'
import {fileURLToPath} from 'node:url'
import {describe, expect, it} from 'vitest'
import {DOCTOR_CHECK_CODES, DOCTOR_CHECKS} from '../../commands/doctor'
import {CDP_FAULT_STEMS, CODES} from '../../helpers/messaging'
import {
  READY_CONTRACT_CODES,
  readyContractErrorCode
} from '../../helpers/ready-contract-codes'

const here = path.dirname(fileURLToPath(import.meta.url))

const schema = JSON.parse(
  fs.readFileSync(path.join(here, 'envelope.schema.json'), 'utf8')
)

interface CodeEntry {
  area: string
  summary: string
  warn?: boolean
  reserved?: boolean
  reason?: string
}

interface CodesTable {
  schema: number
  codes: Record<string, CodeEntry>
  legacy: {
    ready: Record<string, string | string[]>
    names: Record<string, string | string[]>
    doctorChecks: Record<string, string>
  }
  folded: Record<string, string>
}

const table: CodesTable = JSON.parse(
  fs.readFileSync(path.join(here, 'codes.json'), 'utf8')
)

// The full id set of each pre-envelope convention, pinned here so a new
// legacy id cannot appear in the tree without a row in codes.json.
const READY_CODES = [
  'browser_exited',
  'browser_launch_failed',
  'build_failed',
  'compile_error',
  'compile_failed',
  'dev_server_start_failed',
  'extension_load_refused',
  'preview_failed',
  'preview_manifest_missing',
  'profile_locked',
  'shutdown'
]

const ERROR_NAMES = [
  'AmbiguousInstanceError',
  'BadRequest',
  'CliError',
  'EvalDisabled',
  'EvalError',
  'EvalTokenMismatch',
  'EvalTokenMissing',
  'Forbidden',
  'InspectError',
  'StorageError',
  'TargetClosed',
  'TargetNotFound',
  'TemplateDownloadError',
  'TemplateNotFoundError',
  'Timeout',
  'Unavailable',
  'Unsupported'
]

const flat = (value: string | string[]): string[] =>
  Array.isArray(value) ? value : [value]

const programsDir = path.resolve(here, '../../..')
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs'])
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '__spec__', '.rslib'])
const SPEC_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/

interface SourceLine {
  file: string
  line: number
  text: string
}

function collectSources(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (SKIPPED_DIRS.has(entry.name)) continue

    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) collectSources(full, found)
    else if (
      SOURCE_EXTENSIONS.has(path.extname(entry.name)) &&
      !SPEC_FILE.test(entry.name)
    ) {
      found.push(full)
    }
  }

  return found
}

function codeLines(file: string, source: string): SourceLine[] {
  return source
    .split('\n')
    .map((text, index) => ({file, line: index + 1, text}))
    .filter(({text}) => /\b[EW]_[A-Z]/.test(text))
}

function emitSites(code: string, lines: SourceLine[]): SourceLine[] {
  const named = new RegExp(`\\b${code}\\b`)
  const declaration = new RegExp(`^\\s*${code}: '${code}',?\\s*$`)
  const comment = /^\s*(\/\/|\*|\/\*)/

  return lines.filter(
    ({text}) =>
      named.test(text) && !declaration.test(text) && !comment.test(text)
  )
}

// The same validation the schema states, hand-rolled so the spec has no
// dependency on a JSON Schema runtime.
function validateEnvelope(frame: Record<string, unknown>): string[] {
  const problems: string[] = []

  for (const key of schema.required as string[]) {
    if (!(key in frame)) problems.push(`missing required key: ${key}`)
  }

  if (frame.schema !== 1) problems.push('schema must be 1')
  if (typeof frame.ok !== 'boolean') problems.push('ok must be a boolean')

  if (typeof frame.command !== 'string' || !frame.command) {
    problems.push('command must be a non-empty string')
  }

  if (typeof frame.status !== 'string' || !frame.status) {
    problems.push('status must be a non-empty string')
  }

  if (
    !Array.isArray(frame.warnings) ||
    frame.warnings.some((w) => typeof w !== 'string')
  ) {
    problems.push('warnings must be an array of strings')
  }

  if ('truncated' in frame && typeof frame.truncated !== 'boolean') {
    problems.push('truncated must be a boolean')
  }

  if ('hint' in frame && typeof frame.hint !== 'string') {
    problems.push('hint must be a string')
  }

  const error = frame.error as Record<string, unknown> | null | undefined

  if (error != null) {
    if (!/^E_[A-Z0-9_]+$/.test(String(error.code))) {
      problems.push(`error.code is not an E_ identifier: ${error.code}`)
    }

    if (typeof error.message !== 'string') {
      problems.push('error.message must be a string')
    }

    for (const key of ['name', 'engine', 'hint']) {
      if (key in error && typeof error[key] !== 'string') {
        problems.push(`error.${key} must be a string`)
      }
    }

    if ('details' in error) {
      const details = error.details as unknown

      if (!Array.isArray(details)) {
        problems.push('error.details must be an array')
      } else {
        details.forEach((detail: Record<string, unknown>, index) => {
          if (typeof detail?.message !== 'string') {
            problems.push(`error.details[${index}].message must be a string`)
          }

          if (detail?.severity !== 'error' && detail?.severity !== 'warning') {
            problems.push(
              `error.details[${index}].severity must be error or warning`
            )
          }

          // An error reads E_ and a warning reads W_, as the schema ties them.
          const prefix = detail?.severity === 'error' ? 'E' : 'W'

          if (
            'code' in detail &&
            !new RegExp(`^${prefix}_[A-Z0-9_]+$`).test(String(detail.code))
          ) {
            problems.push(
              `error.details[${index}].code is not a ${prefix}_ identifier`
            )
          }

          for (const key of ['line', 'column']) {
            if (key in detail && !Number.isInteger(detail[key])) {
              problems.push(`error.details[${index}].${key} must be an integer`)
            }
          }
        })
      }
    }
  }

  if (frame.ok === true && frame.error !== null) {
    problems.push('an ok frame must carry error: null')
  }

  if (frame.ok === false && error == null) {
    problems.push('a failure frame must carry an error object')
  }

  return problems
}

describe('the error-code table', () => {
  it('mirrors the CODES union in messaging.ts exactly', () => {
    expect(Object.keys(table.codes).sort()).toEqual(Object.values(CODES).sort())
  })

  it('documents every code with a non-empty area and summary', () => {
    for (const [code, entry] of Object.entries(table.codes)) {
      expect(entry.area, `${code} has no area`).toBeTruthy()
      expect(entry.summary, `${code} has no summary`).toBeTruthy()
      if ('warn' in entry) expect(entry.warn).toBe(true)
      if ('reserved' in entry) expect(entry.reserved).toBe(true)
    }
  })

  // The prefix alone tells a reader whether the run carried on.
  it('marks every W_ code as a warning and no E_ code as one', () => {
    for (const [code, entry] of Object.entries(table.codes)) {
      expect(entry.warn === true, `${code} has the wrong warn flag`).toBe(
        code.startsWith('W_')
      )
    }
  })

  // A reader of a reserved row learns what keeps the code off the wire, and
  // an emitted row carries no excuse.
  it('gives every reserved code a reason and no other code one', () => {
    for (const [code, entry] of Object.entries(table.codes)) {
      if (entry.reserved) {
        expect(entry.reason, `${code} is reserved with no reason`).toMatch(/\S/)
      } else {
        expect(
          entry,
          `${code} is emitted yet carries a reason`
        ).not.toHaveProperty('reason')
      }
    }
  })

  it('maps every legacy ready.json code onto the table', () => {
    expect(Object.keys(table.legacy.ready).sort()).toEqual(READY_CODES)

    for (const target of Object.values(table.legacy.ready)) {
      for (const code of flat(target)) {
        expect(
          table.codes,
          `ready maps to unknown code ${code}`
        ).toHaveProperty(code)
      }
    }
  })

  // The runtime map is what a --wait refusal actually carries, so it has to
  // agree with the table a host reads instead of drifting beside it.
  it('resolves every legacy ready.json code the way the table says', () => {
    expect(Object.keys(READY_CONTRACT_CODES).sort()).toEqual(READY_CODES)

    for (const [readyCode, target] of Object.entries(table.legacy.ready)) {
      expect(flat(target), `${readyCode} resolves outside the table`).toContain(
        readyContractErrorCode(readyCode)
      )
    }

    expect(readyContractErrorCode('something_else')).toBeUndefined()
    expect(readyContractErrorCode(undefined)).toBeUndefined()

    // A name every object inherits is not a code the table declares.
    for (const inherited of ['constructor', '__proto__', 'toString']) {
      expect(readyContractErrorCode(inherited)).toBeUndefined()
    }
  })

  it('maps every legacy PascalCase error name onto the table', () => {
    expect(Object.keys(table.legacy.names).sort()).toEqual(ERROR_NAMES)

    for (const target of Object.values(table.legacy.names)) {
      for (const code of flat(target)) {
        expect(table.codes, `name maps to unknown code ${code}`).toHaveProperty(
          code
        )
      }
    }
  })

  // The ids come from doctor itself, so a check added without a documented
  // code fails here instead of shipping a contract a host cannot map.
  it('documents exactly the checks doctor emits, with the same codes', () => {
    expect(Object.keys(table.legacy.doctorChecks).sort()).toEqual(
      [...DOCTOR_CHECKS].sort()
    )

    expect(table.legacy.doctorChecks).toEqual(DOCTOR_CHECK_CODES)

    for (const code of Object.values(table.legacy.doctorChecks)) {
      expect(
        table.codes,
        `doctor check maps to unknown code ${code}`
      ).toHaveProperty(code)
    }
  })

  it('folds finer names onto real codes without shadowing one', () => {
    for (const [alias, code] of Object.entries(table.folded)) {
      expect(
        table.codes,
        `${alias} folds onto unknown code ${code}`
      ).toHaveProperty(code)

      // An alias in the table proper would make the fold ambiguous.
      expect(alias in table.codes, `${alias} is both a code and a fold`).toBe(
        false
      )

      expect(alias).toMatch(/^E_[A-Z0-9_]+$/)
    }
  })

  // A legacy name has to resolve to a code a consumer can actually receive.
  it('folds no name onto a reserved code', () => {
    const ontoReserved = Object.entries(table.folded)
      .filter(([, code]) => table.codes[code]?.reserved === true)
      .map(([alias, code]) => `${alias} -> ${code}`)

    expect(ontoReserved).toEqual([])
  })

  it.each([
    'E_TSCONFIG_MISSING',
    'E_INTEGRATION_INSTALL',
    'E_WSL_INTEROP',
    'E_MATCH_PATTERN_INVALID'
  ])('keeps %s, retired after it shipped, as a fold and not a code', (retired) => {
    expect(table.codes).not.toHaveProperty(retired)
    expect(table.folded).toHaveProperty(retired)
    expect(CODES).not.toHaveProperty(retired)
  })
})

// The behaviour specs (remote-archive-codes, config-load-failure) prove which
// causes raise these codes, and the summary a reader gets has to name them.
describe('a summary names the causes its code covers', () => {
  it.each([
    ['E_REMOTE_ZIP_INVALID', /not return a ZIP/, /damaged/],
    ['E_REMOTE_ZIP_INVALID', /entry outside its folder/, /damaged/],
    ['E_BROWSER_BINARY_INVALID', /not executable/, /does not exist/],
    ['E_BROWSER_BINARY_INVALID', /version probe/, /within 10 seconds/],
    ['E_REMOTE_DOWNLOAD', /downloaded/, /written/],
    ['E_CONFIG_LOAD', /threw/, /not export an object/],
    ['E_RUNTIME_NOT_FOUND', /uncompiled/, /another version than the CLI/],
    ['E_RUNTIME_NOT_FOUND', /throws while it loads/, /native binding/],
    ['E_CSP_BLOCKS_EVAL', /extension's own/, /page's own/],
    // A file that is there and kept out of the build reports under these too.
    ['E_ENTRY_NOT_FOUND', /missing/, /not bundled/],
    ['E_ASSET_MISSING', /missing/, /not bundled/],
    ['E_CSS_DEAD_REF', /missing/, /not bundled/]
  ])('%s', (code, first, second) => {
    const summary = table.codes[code]?.summary ?? ''

    expect(summary).toMatch(first)
    expect(summary).toMatch(second)
  })

  // An archive that will not unpack is E_REMOTE_ZIP_INVALID now, so the
  // transport code must not claim it.
  it('keeps unpacking out of E_REMOTE_DOWNLOAD', () => {
    expect(table.codes.E_REMOTE_DOWNLOAD?.summary).not.toMatch(
      /extract|unpack|zip/i
    )
  })
})

// A CDP fault a session carries on past is stamped under its W_ name.
const CDP_FAULT_STAMP: [string, string, string] = [
  'extension/browsers/browsers-lib/ready-stamp.ts',
  'The session carried on, so the fault reads under a warning name.',
  'ready.cdpFaultCode = cdpFaultWarningCode(code)'
]

// W_ names no source line spells, each beside the place that warns under the
// E_ name: file, the line marking it, and a sink within 15 lines of that.
const WARNS_UNDER_THE_E_NAME: Record<string, [string, string, string]> = {
  W_MODULE_NOT_FOUND: [
    'develop/lib/diagnostic-code.ts',
    'function isModuleNotFound',
    '[×⚠]'
  ],
  W_ENTRY_NOT_FOUND: [
    'develop/plugin-web-extension/feature-locales/process-assets.ts',
    "'LocalesPluginMissingFile'",
    'compilation.warnings.push('
  ],
  W_ASSET_MISSING: [
    'develop/plugin-web-extension/feature-html/html-lib/patch-html.ts',
    "'HtmlPublicAssetMissing'",
    "'warning',"
  ],
  W_SCRIPT_DEP_MISSING: [
    'develop/plugin-compilation/unresolved-bare-requires.ts',
    "'UnresolvedBareRequireWarning'",
    'compilation.warnings.push('
  ],
  W_CSS_PARSE: [
    'develop/plugin-css/css-parse-guard-loader.ts',
    "'CssParseWarning'",
    'this.emitWarning('
  ],
  W_CSS_PREPROCESSOR_MISSING: [
    'develop/plugin-css/preprocessor-passthrough-loader.ts',
    "'CssPreprocessorMissing'",
    'this.emitWarning('
  ],
  W_CSS_DEAD_REF: [
    'develop/plugin-css/index.ts',
    "'CssDeadRef'",
    ': compilation.warnings).push('
  ],
  W_LOCALES_LAYOUT: [
    'develop/plugin-web-extension/feature-locales/process-assets.ts',
    "'LocalesFolderWithoutMessages'",
    'compilation.warnings.push('
  ],
  W_CDP_NOT_CONNECTED: CDP_FAULT_STAMP,
  W_BROWSER_CONNECTION_CLOSED: CDP_FAULT_STAMP,
  W_EXTENSION_ID_UNKNOWN: CDP_FAULT_STAMP
}

describe('every declared code is emitted or marked reserved', () => {
  const files = collectSources(programsDir)
  const lines = files.flatMap((file) =>
    codeLines(path.relative(programsDir, file), fs.readFileSync(file, 'utf8'))
  )

  const namedInSource = (code: string) => emitSites(code, lines).length > 0

  // A warning of a class that can also fail gets its W_ name from the E_
  // name at run time, so it counts only with a witness that it does warn.
  const emitted = new Set<string>(
    Object.values(CODES).filter(
      (code) =>
        namedInSource(code) ||
        (Object.hasOwn(WARNS_UNDER_THE_E_NAME, code) &&
          namedInSource(`E_${code.slice(2)}`))
    )
  )

  const reserved = Object.entries(table.codes)
    .filter(([, entry]) => entry.reserved === true)
    .map(([code]) => code)

  it('scans a non-trivial source set', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(emitted.has(CODES.E_ARGS)).toBe(true)
  })

  it('counts a reference in source and nothing else as an emit site', () => {
    const sample = codeLines(
      'sample.ts',
      [
        "  E_SAMPLE: 'E_SAMPLE',",
        '  // E_SAMPLE is only named here',
        '   * E_SAMPLE inside a block comment',
        '  code: CODES.E_SAMPLE_LONGER,',
        '  code: CODES.E_SAMPLE,',
        "  {code: 'E_SAMPLE'}"
      ].join('\n')
    )

    expect(emitSites('E_SAMPLE', sample).map(({line}) => line)).toEqual([5, 6])
  })

  // The list is exact, so a W_ name added with no line of its own has to
  // arrive with the place that produces it or it reads as never emitted.
  it('lists exactly the W_ names that reach the wire through an E_ name', () => {
    const unnamed = Object.values(CODES).filter(
      (code) => code.startsWith('W_') && !namedInSource(code)
    )

    expect(unnamed.sort()).toEqual(Object.keys(WARNS_UNDER_THE_E_NAME).sort())
  })

  it.each(
    Object.entries(WARNS_UNDER_THE_E_NAME)
  )('finds where %s is reported as a warning', (_code, [file, mark, sink]) => {
    const source = fs.readFileSync(path.join(programsDir, file), 'utf8')
    const text = source.split('\n')
    const at = text.findIndex((line) => line.includes(mark))

    expect(at, `${file} no longer has ${mark}`).toBeGreaterThanOrEqual(0)

    const nearby = text.slice(Math.max(0, at - 15), at + 16).join('\n')

    expect(nearby, `${mark} in ${file} no longer warns`).toContain(sink)
  })

  // The stamp renames whatever it is handed, so each name it can write is
  // real only while the CDP code under the Chromium runner still raises it.
  it.each(
    CDP_FAULT_STEMS
  )('finds %s raised as a failure by the CDP code', (stem) => {
    expect(CODES).toHaveProperty(`W_${stem}`)

    const raised = emitSites(`E_${stem}`, lines).filter(({file}) =>
      file.startsWith(path.join('extension', 'browsers', 'run-chromium', 'cdp'))
    )

    expect(raised.length, `E_${stem} is raised nowhere there`).toBeGreaterThan(
      0
    )
  })

  it('marks every code no source can produce as reserved in the table', () => {
    const unmarked = Object.values(CODES).filter(
      (code) => !emitted.has(code) && !reserved.includes(code)
    )

    expect(unmarked).toEqual([])
  })

  it('drops the reserved marker once a code gains an emit site', () => {
    const revived = reserved
      .filter((code) => emitted.has(code))
      .map(
        (code) =>
          `${code} at ${emitSites(code, lines)
            .map(({file, line}) => `${file}:${line}`)
            .join(', ')}`
      )

    expect(revived).toEqual([])
  })
})

describe('the golden envelope fixtures', () => {
  const fixtures = fs
    .readdirSync(here)
    .filter((name) => name.startsWith('golden.') && name.endsWith('.json'))
    .sort()

  it('collects a non-zero fixture set', () => {
    // Guards the known trap: a glob or include miss silently reporting green
    // over zero files. Every fixture family added later raises this floor.
    expect(fixtures.length).toBeGreaterThanOrEqual(10)
  })

  it('covers success and failure for each representative family', () => {
    expect(fixtures).toContain('golden.build.built.json')
    expect(fixtures).toContain('golden.build.compile.json')
    expect(fixtures).toContain('golden.dev.ready.json')
    expect(fixtures).toContain('golden.dev.first-compile.json')
    expect(fixtures).toContain('golden.doctor.healthy.json')
    expect(fixtures).toContain('golden.doctor.session-not-found.json')
    expect(fixtures).toContain('golden.eval.ok.json')
    expect(fixtures).toContain('golden.eval.eval.json')
    expect(fixtures).toContain('golden.open.headed-window-required.json')
    expect(fixtures).toContain('golden.eval.target-not-found.json')
    expect(fixtures).toContain('golden.eval.csp-blocks-eval.page.json')
  })

  it('ties the prefix of a detail code to its severity, as the schema does', () => {
    const items = schema.properties.error.oneOf[1].properties.details.items

    expect(items.if).toEqual({properties: {severity: {const: 'error'}}})
    expect(items.then).toEqual({properties: {code: {pattern: '^E_'}}})
    expect(items.else).toEqual({properties: {code: {pattern: '^W_'}}})

    const frame = (severity: string, code: string) => ({
      schema: 1,
      ok: false,
      command: 'build',
      status: 'build-failed',
      value: null,
      error: {
        code: 'E_COMPILE',
        message: 'm',
        details: [{code, message: 'm', severity}]
      },
      warnings: []
    })

    expect(validateEnvelope(frame('error', 'E_CSS_PARSE'))).toEqual([])
    expect(validateEnvelope(frame('warning', 'W_CSS_PARSE'))).toEqual([])
    expect(validateEnvelope(frame('error', 'W_CSS_PARSE'))).toEqual([
      'error.details[0].code is not a E_ identifier'
    ])

    expect(validateEnvelope(frame('warning', 'E_CSS_PARSE'))).toEqual([
      'error.details[0].code is not a W_ identifier'
    ])
  })

  it.each(fixtures)('%s validates against envelope.schema.json', (name) => {
    const frame = JSON.parse(fs.readFileSync(path.join(here, name), 'utf8'))
    expect(validateEnvelope(frame)).toEqual([])
  })

  it.each(
    fixtures
  )('%s carries a code from the table when it fails, and no error when it succeeds', (name) => {
    const frame = JSON.parse(fs.readFileSync(path.join(here, name), 'utf8'))

    if (frame.ok) {
      expect(frame.error, `${name} is ok and carries an error`).toBeNull()

      return
    }

    expect(
      table.codes,
      `${name} uses a code missing from codes.json`
    ).toHaveProperty(frame.error.code)
  })

  it.each(fixtures)('%s is named for its own contents', (name) => {
    const frame = JSON.parse(fs.readFileSync(path.join(here, name), 'utf8'))
    // Success frames slug on status, failure frames on the code tail, so a
    // fixture rename or repurpose fails loudly instead of lying.
    const slug = frame.ok
      ? String(frame.status)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
      : String(frame.error.code)
          .replace(/^E_/, '')
          .toLowerCase()
          .replace(/_/g, '-')
    expect(name).toMatch(/^golden\.[a-z]+\.[a-z0-9-]+(\.[a-z0-9-]+)?\.json$/)
    expect(name.split('.').slice(0, 3).join('.')).toBe(
      `golden.${frame.command}.${slug}`
    )
  })
})
