import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {afterAll, describe, expect, it} from 'vitest'
import {
  asClassicScript,
  classicEntryFile,
  classicEntryRequest,
  isClassicEntryRequest,
  readClassicShape,
  shareTopLevelNames
} from '../classic-shared-names'

const namesOf = (source: string, file = '/project/scripts/file.js') =>
  readClassicShape(source, file)?.names.map((entry) => entry.name)

// One world, the way a browser runs the files of one injection: each file
// in a function of its own, as a bundle leaves it, then the next one.
function world(globals: Record<string, unknown> = {}) {
  const context = vm.createContext(globals)

  return {
    context,
    bundle(source: string) {
      const shape = readClassicShape(source, '/project/scripts/file.js')
      const shared = shape ? shareTopLevelNames(shape.names) : ''

      vm.runInContext(`(function () {${source}${shared}\n})()`, context)
    },
    read: (code: string) => vm.runInContext(code, context)
  }
}

describe('shareTopLevelNames', () => {
  it('writes only a plain identifier into the file', () => {
    const tail = shareTopLevelNames([
      {name: 'café', constant: false},
      {name: "x');alert(1);('", constant: false},
      {name: 'a\u2028b', constant: true}
    ])

    expect(tail).toContain("share('café',")
    expect(tail).not.toContain('alert')
    expect(tail).not.toContain('\u2028')
    expect(shareTopLevelNames([{name: 'not a name', constant: true}])).toBe('')
  })
})

describe('readClassicShape', () => {
  it('names every top-level function, var, let, const and class', () => {
    const shape = readClassicShape(
      'function run() {}\nvar count = 1\nlet label = "a"\nconst FIXED = 7\n' +
        'class Box {}\nconst {left, right: renamed, ...others} = {}\n' +
        'var [first, second = 2] = []\n',
      '/project/scripts/file.js'
    )

    expect(shape?.names).toEqual([
      {name: 'run', constant: false},
      {name: 'count', constant: false},
      {name: 'label', constant: false},
      {name: 'FIXED', constant: true},
      {name: 'Box', constant: false},
      {name: 'left', constant: true},
      {name: 'renamed', constant: true},
      {name: 'others', constant: true},
      {name: 'first', constant: false},
      {name: 'second', constant: false}
    ])
  })

  it('leaves out a name declared inside a function or a block', () => {
    expect(
      namesOf('(function () { var inner = 1 })()\n{ let blocked = 2 }\n')
    ).toEqual([])
  })

  it.each([
    ['typeof module', 'if (typeof module === "object") module.exports = Lib'],
    [
      'typeof exports',
      'if (typeof exports !== "undefined") { exports.Lib = Lib }'
    ],
    [
      'typeof define',
      'if (typeof define === "function" && define.amd) define(function () { return Lib })'
    ]
  ])('keeps a file with a guarded %s tail a classic one', (_guard, tail) => {
    const shape = readClassicShape(
      `function Lib() {}\n${tail}\n`,
      '/project/scripts/vendor/lib.js'
    )

    expect(shape?.names).toEqual([{name: 'Lib', constant: false}])
    expect(shape?.asksForModuleSystem).toBe(true)
  })

  it('says a file that never asks for a module system does not', () => {
    expect(
      readClassicShape('var plain = 1\n', '/project/scripts/plain.js')
        ?.asksForModuleSystem
    ).toBe(false)
  })

  it.each([
    ['an import', 'import {helper} from "./helper.js"\nfunction run() {}\n'],
    ['an export', 'export function run() {}\n'],
    ['a default export', 'export default function run() {}\n'],
    ['a require() call', 'const dep = require("dep")\nfunction run() {}\n'],
    [
      'a require() call in a branch',
      'function run() {}\nif (typeof module === "object") module.exports = require("dep")\n'
    ]
  ])('answers nothing for a file with %s', (_what, source) => {
    expect(readClassicShape(source, '/project/scripts/file.js')).toBeUndefined()
  })

  it('reads a require named in a comment or a string as no call', () => {
    expect(
      namesOf('// require("dep")\nvar text = "require(\'dep\')"\n')
    ).toEqual(['text'])
  })

  it('reads TypeScript, and skips what a declare only describes', () => {
    expect(
      namesOf(
        'declare function bump(): number\ndeclare let label: string\n' +
          'interface Shape {side: number}\ntype Side = number\n' +
          'const shape: Shape = {side: bump()}\n' +
          'function area(s: Shape): Side { return s.side * s.side }\n',
        '/project/scripts/typed.ts'
      )
    ).toEqual(['shape', 'area'])
  })

  it('never shares the module system or the global itself', () => {
    expect(
      namesOf(
        'var module = {}\nvar exports = {}\nvar define\nvar window = this\n' +
          'var self = this\nvar kept = 1\n'
      )
    ).toEqual(['kept'])
  })

  it('answers nothing for a file no parser reads', () => {
    expect(
      readClassicShape('function (', '/project/scripts/a.js')
    ).toBeUndefined()
  })
})

describe('shareTopLevelNames', () => {
  it('adds nothing for a file that declares nothing', () => {
    expect(shareTopLevelNames([])).toBe('')
  })

  it('lets a later file call, read and construct what an earlier one declared', () => {
    const page = world()

    page.bundle(
      'function Lib(doc) { this.doc = doc }\nvar count = 1\nconst FIXED = 7\nclass Box {}\n'
    )

    page.bundle(
      'globalThis.seen = [typeof Lib, count, FIXED, typeof Box, new Lib(3).doc]\n'
    )

    expect(page.read('JSON.stringify(seen)')).toBe(
      '["function",1,7,"function",3]'
    )
  })

  it('reads the value a name holds when the later file runs', () => {
    const page = world()

    page.bundle('var count = 1\nfunction bump() { count += 1 }\n')
    page.bundle('bump()\nglobalThis.seen = count\n')

    expect(page.read('seen')).toBe(2)
  })

  it('takes a write from a later file, except to a const', () => {
    const page = world()

    page.bundle(
      'let label = "a"\nconst FIXED = 7\nfunction read() { return label + FIXED }\n'
    )

    page.bundle('label = "b"\nFIXED = 8\nglobalThis.seen = read()\n')

    expect(page.read('seen')).toBe('b7')
  })

  it('runs no setter the global already has under a shared name', () => {
    const written: unknown[] = []
    const globals = {}

    Object.defineProperty(globals, 'name', {
      get: () => 'tab',
      set: (value: unknown) => written.push(value),
      configurable: true
    })

    const page = world(globals)

    page.bundle('const name = "mine"\n')
    page.bundle('globalThis.seen = name\n')

    expect(written).toEqual([])
    expect(page.read('seen')).toBe('mine')
  })

  it('leaves a name the global holds for good, without throwing', () => {
    const globals = {}

    Object.defineProperty(globals, 'location', {
      value: 'https://example.com/',
      writable: false,
      configurable: false
    })

    const page = world(globals)

    page.bundle('const location = "elsewhere"\nvar after = 1\n')

    expect(page.read('location')).toBe('https://example.com/')
    expect(page.read('after')).toBe(1)
  })

  it('shares the names again when the same file runs a second time', () => {
    const page = world()

    page.bundle('var count = 1\n')
    page.bundle('var count = 5\n')
    page.bundle('globalThis.seen = count\n')

    expect(page.read('seen')).toBe(5)
  })
})

describe('classicEntryRequest', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-classic-entry-'))

  afterAll(() => fs.rmSync(folder, {recursive: true, force: true}))

  const request = (name: string, source: string) => {
    const file = path.join(folder, name)

    fs.writeFileSync(file, source)

    return {file, request: classicEntryRequest(file)}
  }

  it('marks a classic file that asks for a module system', () => {
    const {file, request: marked} = request(
      'umd.js',
      'if (typeof module === "object") module.exports = 1\nelse self.Lib = 1\n'
    )

    expect(marked).not.toBe(file)
    expect(marked.startsWith(`${file}?`)).toBe(true)
    expect(isClassicEntryRequest(marked.slice(file.length))).toBe(true)
    expect(classicEntryFile(marked)).toBe(file)
  })

  it.each([
    ['never asks', 'plain.js', 'var plain = 1\n'],
    ['asks only in a comment', 'comment.js', '// typeof module\nvar a = 1\n'],
    [
      'has an export',
      'module.js',
      'export const a = typeof module === "object"\n'
    ],
    [
      'calls require()',
      'cjs.js',
      'if (typeof module === "object") module.exports = require("dep")\n'
    ]
  ])('leaves a file that %s as it is', (_what, name, source) => {
    const {file, request: left} = request(name, source)

    expect(left).toBe(file)
    expect(isClassicEntryRequest('')).toBe(false)
    expect(classicEntryFile(left)).toBe(file)
  })

  it('leaves a file that is not there as it is', () => {
    const missing = path.join(folder, 'missing.js')

    expect(classicEntryRequest(missing)).toBe(missing)
  })
})

describe('asClassicScript', () => {
  // A bundle hands each module these three, which a browser never does.
  const asModule = (body: string, context: vm.Context) =>
    vm.runInContext(
      `(function (module, exports, define) {${body}\nreturn module.exports})` +
        '.call({}, {exports: {}}, {}, Object.assign(function () {}, {amd: {}}))',
      context
    )

  it.each([
    [
      'module',
      '(function (root, factory) {\n' +
        '  if (typeof module === "object" && typeof module.exports === "object") module.exports = factory()\n' +
        '  else root.Lib = factory()\n' +
        '})(typeof window !== "undefined" ? window : this, function () { return "lib" })\n'
    ],
    [
      'exports',
      '(function (root, factory) {\n' +
        '  typeof exports === "object" ? (exports.Lib = factory()) : (root.Lib = factory())\n' +
        '})(this, function () { return "lib" })\n'
    ],
    [
      'define',
      '(function (root, factory) {\n' +
        '  if (typeof define === "function" && define.amd) define([], factory)\n' +
        '  else root.Lib = factory()\n' +
        '})(this, function () { return "lib" })\n'
    ]
  ])('sends a header that asks for %s to the global', (_name, umd) => {
    const bundled = vm.createContext({})
    asModule(umd, bundled)
    expect(vm.runInContext('typeof Lib', bundled)).toBe('undefined')

    const classic = vm.createContext({})
    asModule(asClassicScript(umd), classic)
    expect(vm.runInContext('Lib', classic)).toBe('lib')
  })

  it('makes `this` the global, as it is for a classic script', () => {
    const context = vm.createContext({})

    asModule(asClassicScript('this.seen = this === globalThis\n'), context)

    expect(vm.runInContext('seen', context)).toBe(true)
  })

  it('closes after a file that ends on a line comment', () => {
    const context = vm.createContext({})

    asModule(asClassicScript('globalThis.ran = 1 // done'), context)

    expect(vm.runInContext('ran', context)).toBe(1)
  })
})
