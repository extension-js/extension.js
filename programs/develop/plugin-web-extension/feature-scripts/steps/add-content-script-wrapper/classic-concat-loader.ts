// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import {createRequire} from 'node:module'
import * as path from 'node:path'
import {findNearestProjectManifestSync} from '../../../../lib/project-manifest'
import {refuseTopLevelAwait} from '../../scripts-lib/top-level-await'

const requireModule = createRequire(import.meta.url)

// Raw TS in a concat group is a JS parse error, so strip types with rspack's
// bundled swc; isModule:false keeps classic non-strict (no directive prologue).
// The transform's own map says which source line each output line came
// from, so the concat map points at the author's line, not the stripped one.
function transpileClassicTs(
  file: string,
  content: string
): {code: string; lineTable: number[] | null} {
  const {experiments} = requireModule('@rspack/core')
  const result = experiments.swc.transformSync(content, {
    filename: file,
    jsc: {parser: {syntax: 'typescript'}, target: 'esnext'},
    isModule: false,
    sourceMaps: true
  })

  return {code: result.code, lineTable: originalLineTable(result.map)}
}

function vlqDecode(text: string): number[] {
  const values: number[] = []
  let value = 0
  let shift = 0

  for (const char of text) {
    const digit = BASE64.indexOf(char)
    if (digit < 0) return values

    value += (digit & 0x1f) << shift

    if (digit & 0x20) {
      shift += 5
      continue
    }

    values.push(value & 1 ? -(value >> 1) : value >> 1)
    value = 0
    shift = 0
  }

  return values
}

// generated line -> original line (first mapped segment), for a single-source map.
function originalLineTable(mapJson: unknown): number[] | null {
  if (typeof mapJson !== 'string') return null

  let mappings = ''

  try {
    mappings = String(JSON.parse(mapJson)?.mappings || '')
  } catch {
    return null
  }

  const table: number[] = []
  let sourceLine = 0

  for (const group of mappings.split(';')) {
    let first = -1

    for (const segment of group.split(',')) {
      if (!segment) continue

      const fields = vlqDecode(segment)

      if (fields.length >= 4) {
        sourceLine += fields[2]
        if (first < 0) first = sourceLine
      }
    }

    table.push(first)
  }

  return table
}

// Names that must never be bridged onto the global: the four UMD-shadowing
// wrapper params (bridging would undo them) plus the global aliases themselves.
const EXPOSE_SKIP = new Set([
  'module',
  'exports',
  'define',
  'require',
  'globalThis',
  'window',
  'self',
  'this'
])

// Scopes whose bodies never leak a binding to the page global. Blocks are
// deliberately NOT here (`var` hoists out); declarations are handled in visit().
const OPAQUE_SCOPES = new Set([
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ClassExpression'
])

const NON_CHILD_KEYS = new Set(['type', 'start', 'end', 'loc', 'range'])

export interface ClassicTopLevelBinding {
  name: string
  // let/const/class collide on redeclaration; var and function do not.
  lexical: boolean
}

export function collectClassicGlobalNames(
  file: string,
  content: string
): string[] {
  return collectClassicTopLevelBindings(file, content).map(
    (binding) => binding.name
  )
}

export function collectClassicTopLevelBindings(
  _file: string,
  content: string
): ClassicTopLevelBinding[] {
  // acorn parses JavaScript only, which is all this ever sees: TS members are
  // transpiled before they reach here. Loaded lazily to match the transpile path.
  const acorn = requireModule('acorn')
  const ast = acorn.parse(content, {
    ecmaVersion: 'latest',
    // Classic scripts, never modules: the concat gate guarantees no top-level
    // import/export, and script mode keeps sloppy-mode sources parseable.
    sourceType: 'script',
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowHashBang: true
  })
  const bindings: ClassicTopLevelBinding[] = []

  // Acorn AST nodes traversed dynamically; every field is runtime-checked, so
  // the walker sees a loose recursive shape instead of acorn's node union.
  interface LooseAstNode {
    type?: unknown
    kind?: unknown
    name?: unknown
    id?: LooseAstNode | null
    left?: LooseAstNode
    value?: LooseAstNode
    argument?: LooseAstNode
    properties?: Array<LooseAstNode | null>
    elements?: Array<LooseAstNode | null>
    declarations?: LooseAstNode[]
    [key: string]: unknown
  }

  const addBindingNames = (
    node: LooseAstNode | null | undefined,
    lexical: boolean
  ): void => {
    if (!node || typeof node.type !== 'string') return

    switch (node.type) {
      case 'Identifier':
        bindings.push({name: String(node.name), lexical})

        return
      case 'ObjectPattern':
        for (const prop of node.properties || []) {
          if (!prop) continue

          // RestElement has `argument`; Property has `value` (the binding
          // target, since `key` is the source property name, not a binding).
          addBindingNames(
            prop.type === 'RestElement' ? prop.argument : prop.value,
            lexical
          )
        }

        return
      case 'ArrayPattern':
        for (const element of node.elements || []) {
          addBindingNames(element, lexical)
        }

        return
      case 'AssignmentPattern':
        // `var {a = 1} = o` / `var [b = 2] = arr`. The default is on the right.
        addBindingNames(node.left, lexical)

        return
      case 'RestElement':
        addBindingNames(node.argument, lexical)

        return
      default:
        return
    }
  }

  const visit = (
    node: LooseAstNode | null | undefined,
    topLevel: boolean
  ): void => {
    if (!node || typeof node.type !== 'string') return

    if (node.type === 'VariableDeclaration') {
      // let/const are lexical: only top-level ones are visible to later
      // scripts; a nested var hoists to the global like Chrome does.
      if (topLevel || node.kind === 'var') {
        for (const declarator of node.declarations || []) {
          addBindingNames(declarator.id, node.kind !== 'var')
        }
      }

      return
    }

    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'ClassDeclaration'
    ) {
      if (topLevel && node.id) {
        bindings.push({
          name: String(node.id.name),
          lexical: node.type === 'ClassDeclaration'
        })
      }

      // Never descend into function/class bodies, their vars stay local.
      return
    }

    if (OPAQUE_SCOPES.has(node.type)) return

    for (const key of Object.keys(node)) {
      if (NON_CHILD_KEYS.has(key)) continue

      const child = node[key]

      if (Array.isArray(child)) {
        for (const item of child) visit(item as LooseAstNode, false)
      } else {
        visit(child as LooseAstNode, false)
      }
    }
  }

  for (const statement of ast.body) {
    visit(statement, true)
  }

  return bindings
}

// The concatenated module resolves every specifier from the first file's
// folder, while a classic script's import() resolves from its own URL.
export function rebaseDynamicImports(
  file: string,
  content: string,
  baseDir: string
): string {
  const fileDir = path.dirname(file)

  if (path.resolve(fileDir) === path.resolve(baseDir)) return content

  let ast: unknown

  try {
    ast = requireModule('acorn').parse(content, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      allowHashBang: true
    })
  } catch {
    return content
  }

  const edits: Array<{start: number; end: number; text: string}> = []
  const stack: unknown[] = [ast]

  while (stack.length > 0) {
    const node = stack.pop() as Record<string, unknown> | null

    if (!node || typeof node !== 'object') continue

    if (Array.isArray(node)) {
      stack.push(...node)
      continue
    }

    const source = node.source as Record<string, unknown> | undefined

    if (
      node.type === 'ImportExpression' &&
      source?.type === 'Literal' &&
      typeof source.value === 'string' &&
      /^\.\.?\//.test(source.value)
    ) {
      const target = path.resolve(fileDir, source.value)
      let rebased = path.relative(baseDir, target).split(path.sep).join('/')

      if (!rebased.startsWith('.')) rebased = `./${rebased}`

      edits.push({
        start: Number(source.start),
        end: Number(source.end),
        text: JSON.stringify(rebased)
      })
    }

    for (const [key, value] of Object.entries(node)) {
      if (!NON_CHILD_KEYS.has(key) && value && typeof value === 'object') {
        stack.push(value)
      }
    }
  }

  let output = content

  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end)
  }

  return output
}

interface ClassicConcatLoaderContext {
  resourcePath: string
  resourceQuery: string
  addDependency(dep: string): void
  addMissingDependency?(dep: string): void
  callback(err: Error | null, content?: string, sourceMap?: unknown): void
  emitError?(error: Error): void
  _compilation?: {errors: Error[]}
}

// The concatenated files share one scope, exactly as the browser evaluates
// them, so a name declared twice is a SyntaxError and the whole bundle dies.
// Minification renames the binding before the emitted-artifact check sees it,
// so this is the only place that can name the real binding and both files.
export function findClassicRedeclarations(
  perFile: Array<{file: string; bindings: ClassicTopLevelBinding[]}>
): Array<{name: string; files: string[]}> {
  const seen = new Map<string, {files: string[]; lexical: boolean}>()
  const collisions: Array<{name: string; files: string[]}> = []

  for (const {file, bindings} of perFile) {
    // Within one file the parser already rejects a redeclaration, so only the
    // first mention of a name per file can start or extend a cross-file clash.
    const inThisFile = new Map<string, boolean>()

    for (const binding of bindings) {
      if (!inThisFile.has(binding.name)) {
        inThisFile.set(binding.name, binding.lexical)
      } else if (binding.lexical) {
        inThisFile.set(binding.name, true)
      }
    }

    for (const [name, lexical] of inThisFile) {
      const previous = seen.get(name)

      if (!previous) {
        seen.set(name, {files: [file], lexical})
        continue
      }

      previous.files.push(file)

      // var + var and function + function redeclare legally. One let, const,
      // or class on either side makes the pair fatal.
      if (previous.lexical || lexical) {
        previous.lexical = true

        if (previous.files.length === 2) {
          collisions.push({name, files: previous.files})
        }
      }
    }
  }

  return collisions.map(({name, files}) => ({name, files: [...files]}))
}

// Absolute build paths read as noise next to the rest of the CLI output, and a
// path.sep spelling would print the same defect two ways across platforms.
function displayPath(file: string): string {
  const cwd = process.cwd()
  // Relative to the filesystem root a path only loses its leading slash.
  const relative = path.parse(cwd).root === cwd ? '' : path.relative(cwd, file)
  const shown = relative && !relative.startsWith('..') ? relative : file

  return shown.split(path.sep).join('/')
}

// Named from the project, the way the wrapper names a content script.
function projectPath(file: string): string {
  const packageJson = findNearestProjectManifestSync(file)

  if (!packageJson) return displayPath(file)

  return path
    .relative(path.dirname(packageJson), file)
    .split(path.sep)
    .join('/')
}

function redeclarationMessage(
  name: string,
  files: string[],
  feature: string
): string {
  const where = feature ? ` of ${feature}` : ''

  return [
    `Two files${where} declare ${name} at the top level, and at least one uses let, const, or class.`,
    ...files.map((file) => `FILE ${displayPath(file)}`),
    'The browser evaluates these files in one shared scope, so the second declaration is a SyntaxError and none of the bundle runs.',
    'Rename one of them, or move the shared value into a single file.'
  ].join('\n')
}

const BASE64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

const CONCAT_UMD_WRAP_OPEN = ';(function (module, exports, define, require) {'
// For a group that brings its own define and require, which a hidden name
// would leave undefined at the calls that come after.
const CONCAT_OWN_LOADER_WRAP_OPEN = ';(function (module, exports) {'

// A script that installs define and require on the global and then calls
// define by its bare name, the way a packaged AMD build does.
function hostsItsOwnLoader(source: string): boolean {
  return (
    /\.define\s*=/.test(source) &&
    /\.require\s*=/.test(source) &&
    /(?:^|[^.\w$])define\s*\(/.test(source)
  )
}

const CONCAT_UMD_WRAP_CLOSE =
  '}).call(typeof globalThis !== "undefined" ? globalThis : this, void 0, void 0, void 0, void 0);'

function vlqEncode(value: number): string {
  let vlq = value < 0 ? (-value << 1) + 1 : value << 1
  let encoded = ''

  do {
    let digit = vlq & 0x1f
    vlq >>>= 5
    if (vlq > 0) digit |= 0x20

    encoded += BASE64[digit]
  } while (vlq > 0)

  return encoded
}

export default function classicConcatLoader(
  this: ClassicConcatLoaderContext,
  _source: string
): void {
  const query = this.resourceQuery || ''
  const match = query.match(/[?&]__extensionjs_classic_concat__=([^&]+)/)

  if (!match) {
    this.callback(null, _source)

    return
  }

  let data: {feature?: string; js?: string[]; css?: string[]}

  try {
    data = JSON.parse(decodeURIComponent(match[1]))
  } catch {
    this.callback(null, _source)

    return
  }

  const jsFiles: string[] = data.js || []
  const cssFiles: string[] = data.css || []
  const feature: string = data.feature || ''

  for (const file of jsFiles) {
    this.addDependency(file)
  }

  const outputLines: string[] = []
  const lineMappings: Array<{sourceIndex: number; sourceLine: number} | null> =
    []
  const sources: string[] = []
  const sourcesContent: string[] = []

  for (const css of cssFiles) {
    outputLines.push(`import ${JSON.stringify(String(css))};`)
    lineMappings.push(null)
  }

  // Param-shadowing require/module/exports/define stops rspack from statically
  // collecting UMD require() calls and makes UMD guards take the browser branch.
  const ownLoader = jsFiles.some((file) => {
    try {
      return hostsItsOwnLoader(fs.readFileSync(file, 'utf8'))
    } catch {
      return false
    }
  })

  outputLines.push(
    ownLoader ? CONCAT_OWN_LOADER_WRAP_OPEN : CONCAT_UMD_WRAP_OPEN
  )

  lineMappings.push(null)

  if (feature) {
    outputLines.push(
      `/* extension.js classic content-script concatenation: ${feature} */`
    )

    lineMappings.push(null)
  }

  const globalNames: string[] = []
  const perFileBindings: Array<{
    file: string
    bindings: ClassicTopLevelBinding[]
  }> = []

  for (let fileIdx = 0; fileIdx < jsFiles.length; fileIdx++) {
    const file = jsFiles[fileIdx]
    let raw: string

    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error

      // Deleted since the entry was made. The page or the manifest that
      // names the file reports it, and the browser runs the other files.
      this.addMissingDependency?.(file)

      continue
    }

    const sourceIndex = sources.length
    // Inside the shared function below an await would read as a stray word.
    refuseTopLevelAwait(raw, file, projectPath(file), true)
    // Line mappings for transpiled TS are approximate (tsc's emitter mostly
    // preserves line positions, but removed type-only blocks shift them).
    const transpiled = /\.ts$/i.test(file)
      ? transpileClassicTs(file, raw)
      : {code: raw, lineTable: null}
    const content = rebaseDynamicImports(
      file,
      transpiled.code,
      path.dirname(this.resourcePath || jsFiles[0])
    )

    try {
      const bindings = collectClassicTopLevelBindings(file, content)
      perFileBindings.push({file, bindings})
      globalNames.push(...bindings.map((binding) => binding.name))
    } catch {
      // A file the parser chokes on still concatenates; it just gets no
      // global bridge.
    }

    sources.push(file)
    sourcesContent.push(raw)

    outputLines.push(`/* ${file} */`)
    lineMappings.push(null)

    const fileLines = content.split('\n')
    let lastKnown = 0

    for (let lineNo = 0; lineNo < fileLines.length; lineNo++) {
      outputLines.push(fileLines[lineNo])
      const mapped = transpiled.lineTable?.[lineNo]
      if (typeof mapped === 'number' && mapped >= 0) lastKnown = mapped

      lineMappings.push({
        sourceIndex,
        sourceLine: transpiled.lineTable ? lastKnown : lineNo
      })
    }

    // Semicolon guard between files to prevent ASI issues
    if (fileIdx < jsFiles.length - 1) {
      outputLines.push(';')
      lineMappings.push(null)
    }
  }

  for (const {name, files} of findClassicRedeclarations(perFileBindings)) {
    const report = new Error(
      redeclarationMessage(name, files, feature)
    ) as Error & {file?: string}
    report.file = displayPath(files[0])

    if (this._compilation) {
      this._compilation.errors.push(report)
    } else {
      this.emitError?.(report)
    }
  }

  // Classic-script top-level declarations belong on the page global; the
  // wrapper made them function-scoped, so bridge each name onto globalThis.
  const exposedNames = [...new Set(globalNames)].filter(
    (name) => !EXPOSE_SKIP.has(name) && /^[A-Za-z_$][\w$]*$/.test(name)
  )

  if (exposedNames.length > 0) {
    outputLines.push(
      '/* extension.js: classic top-level declarations land on the global (browser parity) */'
    )

    lineMappings.push(null)

    for (const name of exposedNames) {
      outputLines.push(
        `try { globalThis[${JSON.stringify(name)}] = ${name}; } catch (_e) {
          // Ignore
        }`
      )

      lineMappings.push(null)
    }
  }

  outputLines.push(CONCAT_UMD_WRAP_CLOSE)
  lineMappings.push(null)

  const output = outputLines.join('\n')

  // Generate V3 source map mappings. Each segment encodes: genColumn (always
  // 0), sourceIndex delta, sourceLine delta, sourceColumn delta (always 0).
  let prevSrcIdx = 0
  let prevSrcLine = 0
  const mappingSegments: string[] = []

  for (const mapping of lineMappings) {
    if (mapping === null) {
      mappingSegments.push('')
    } else {
      mappingSegments.push(
        vlqEncode(0) +
          vlqEncode(mapping.sourceIndex - prevSrcIdx) +
          vlqEncode(mapping.sourceLine - prevSrcLine) +
          vlqEncode(0)
      )

      prevSrcIdx = mapping.sourceIndex
      prevSrcLine = mapping.sourceLine
    }
  }

  const sourceMap = {
    version: 3 as const,
    sources,
    sourcesContent,
    mappings: mappingSegments.join(';'),
    names: [] as string[]
  }

  this.callback(null, output, sourceMap)
}
