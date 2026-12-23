// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import {parseProgram} from './default-export'

interface LooseAstNode {
  type?: unknown
  kind?: unknown
  name?: unknown
  operator?: unknown
  declare?: unknown
  id?: LooseAstNode | null
  left?: LooseAstNode
  value?: LooseAstNode
  argument?: LooseAstNode
  callee?: LooseAstNode
  properties?: Array<LooseAstNode | null>
  elements?: Array<LooseAstNode | null>
  declarations?: LooseAstNode[]
  [key: string]: unknown
}

interface SharedName {
  name: string
  // A const takes no write from another file, the way the browser has it.
  constant: boolean
}

interface ClassicShape {
  // The top-level function, var, let, const and class names of the file.
  names: SharedName[]
  // Whether the file asks if module, exports or define exist.
  asksForModuleSystem: boolean
}

// Names a file must not put on the global: the module system a bundle
// answers for, and the global itself.
const NEVER_SHARED = new Set([
  'module',
  'exports',
  'define',
  'require',
  'globalThis',
  'window',
  'self'
])

const MODULE_SYNTAX = /^(?:Import|Export)\w*Declaration$|^TSExportAssignment$/
const MODULE_SYSTEM_NAMES = new Set(['module', 'exports', 'define'])
const NOT_A_CHILD = new Set([
  'type',
  'start',
  'end',
  'loc',
  'range',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments'
])

function addBindingNames(
  node: LooseAstNode | null | undefined,
  constant: boolean,
  into: SharedName[]
) {
  if (!node || typeof node.type !== 'string') return

  switch (node.type) {
    case 'Identifier':
      into.push({name: String(node.name), constant})

      return
    case 'ObjectPattern':
      for (const prop of node.properties || []) {
        if (!prop) continue

        addBindingNames(
          prop.type === 'RestElement' ? prop.argument : prop.value,
          constant,
          into
        )
      }

      return
    case 'ArrayPattern':
      for (const element of node.elements || []) {
        addBindingNames(element, constant, into)
      }

      return
    case 'AssignmentPattern':
      addBindingNames(node.left, constant, into)

      return
    case 'RestElement':
      addBindingNames(node.argument, constant, into)

      return
    default:
      return
  }
}

// What the file reads of the module system, anywhere in its text.
function readModuleSystemUse(
  node: unknown,
  found: {asks: boolean; requires: boolean}
): void {
  if (Array.isArray(node)) {
    for (const child of node) readModuleSystemUse(child, found)

    return
  }

  if (!node || typeof (node as LooseAstNode).type !== 'string') return

  const {type, operator, argument, callee} = node as LooseAstNode

  if (
    type === 'CallExpression' &&
    callee?.type === 'Identifier' &&
    callee.name === 'require'
  ) {
    found.requires = true
  }

  if (
    type === 'UnaryExpression' &&
    operator === 'typeof' &&
    argument?.type === 'Identifier' &&
    MODULE_SYSTEM_NAMES.has(String(argument.name))
  ) {
    found.asks = true
  }

  for (const [key, child] of Object.entries(node)) {
    if (NOT_A_CHILD.has(key) || !child || typeof child !== 'object') continue

    readModuleSystemUse(child, found)
  }
}

// A file with no import, no export and no require() call is the classic
// script a browser runs as written. Any other file has no shape to answer.
export function readClassicShape(
  source: string,
  resourcePath: string
): ClassicShape | undefined {
  const program = parseProgram(source, resourcePath)
  if ('error' in program) return undefined

  const body = program.body as LooseAstNode[]

  if (body.some((statement) => MODULE_SYNTAX.test(String(statement.type)))) {
    return undefined
  }

  const found = {asks: false, requires: false}
  readModuleSystemUse(body, found)

  if (found.requires) return undefined

  const names: SharedName[] = []

  for (const statement of body) {
    // A TypeScript `declare` names something another file defines.
    if (statement.declare === true) continue

    if (
      statement.type === 'FunctionDeclaration' ||
      statement.type === 'ClassDeclaration'
    ) {
      if (statement.id) addBindingNames(statement.id, false, names)

      continue
    }

    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations || []) {
        addBindingNames(declarator.id, statement.kind === 'const', names)
      }
    }
  }

  const shared = new Map<string, SharedName>()

  for (const entry of names) {
    if (NEVER_SHARED.has(entry.name)) continue
    if (!/^[A-Za-z_$][\w$]*$/.test(entry.name)) continue
    if (!shared.has(entry.name)) shared.set(entry.name, entry)
  }

  return {names: [...shared.values()], asksForModuleSystem: found.asks}
}

// A name is written into the file as code and as a quoted key, so only a
// plain identifier is taken: no quote, backslash or line break can be in one.
const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u

// Puts each name on the global, read and written in place. Defined, never
// assigned, so a name such as `location` runs no setter of the page.
export function shareTopLevelNames(names: SharedName[]): string {
  const shares = names
    .filter(({name}) => IDENTIFIER.test(name))
    .map(({name, constant}) => {
      const read = `function () { return ${name} }`
      const write = constant ? '' : `, function (value) { ${name} = value }`

      return `share('${name}', ${read}${write});`
    })

  if (shares.length === 0) return ''

  return (
    '\n;(function (share) {' +
    shares.join('') +
    '})(function (name, get, set) {' +
    'try { Object.defineProperty(globalThis, name, ' +
    '{get: get, set: set, configurable: true, enumerable: true}) } ' +
    'catch (error) { /* Ignore */ }' +
    '});'
  )
}

// Marks the scripts/ entry itself, so the same file imported by another
// module stays a module of its own and keeps what it exports.
const CLASSIC_ENTRY_QUERY = '__extensionjs_classic_entry__'
const ASKS_FOR_MODULE_SYSTEM = /\btypeof\s+(?:module|exports|define)\b/

// The request a scripts/ entry is built from: marked when the file is a
// classic script that asks for a module system, as a UMD header does.
export function classicEntryRequest(file: string): string {
  try {
    const source = fs.readFileSync(file, 'utf8')

    if (!ASKS_FOR_MODULE_SYSTEM.test(source)) return file

    return readClassicShape(source, file)?.asksForModuleSystem
      ? `${file}?${CLASSIC_ENTRY_QUERY}`
      : file
  } catch {
    return file
  }
}

// The request for a classic file of a list that also holds a module: the
// names it declares have to reach the files listed after it.
export function classicListRequest(file: string): string {
  try {
    return readClassicShape(fs.readFileSync(file, 'utf8'), file)
      ? `${file}?${CLASSIC_ENTRY_QUERY}`
      : file
  } catch {
    return file
  }
}

export function isClassicEntryRequest(resourceQuery: unknown): boolean {
  return String(resourceQuery || '').includes(CLASSIC_ENTRY_QUERY)
}

// The file a request names, with the mark above left out.
export function classicEntryFile(request: string): string {
  const mark = `?${CLASSIC_ENTRY_QUERY}`

  return request.endsWith(mark) ? request.slice(0, -mark.length) : request
}

// A browser gives a classic script no module, exports or define, and its
// `this` is the global, so a UMD header takes the branch that sets one.
export function asClassicScript(body: string): string {
  return `;(function (module, exports, define) {${body}\n}).call(globalThis);`
}
