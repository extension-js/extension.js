import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A browser runs the files of one injection as classic scripts in one scope,
// so a name an earlier scripts/ file declares is there for the later ones.
const tempFolder = trackTempFolders()

const inject = (files: string[]) =>
  'chrome.action.onClicked.addListener(function (tab) {\n' +
  '  chrome.scripting.executeScript({target: {tabId: tab.id}, ' +
  `files: ${JSON.stringify(files)}})\n})\n`

const READABILITY =
  'function Readability(doc) { this.doc = doc }\n' +
  'Readability.prototype.parse = function () { return {title: this.doc.title} }\n' +
  'if (typeof module === "object") { module.exports = Readability }\n'

const EXTRACTOR =
  '(function () {\n' +
  "  if (typeof Readability !== 'function') return null\n" +
  '  return new Readability(document).parse()\n' +
  '})()\n'

function project(files: Record<string, string>, injected: string[]) {
  const root = tempFolder('extjs-shared-scope-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'shared-scope',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'shared-scope',
      version: '1.0.0',
      permissions: ['scripting', 'activeTab'],
      action: {},
      background: {service_worker: 'background.js'},
      browser_specific_settings: {gecko: {id: 'shared-scope@example.com'}}
    }),
    'background.js': inject(injected),
    ...files
  })

  return root
}

async function build(
  root: string,
  options: {
    browser?: 'chrome' | 'firefox'
    mode?: 'production' | 'development'
  } = {}
) {
  const browser = options.browser ?? 'chrome'
  const summary = await buildProject(root, {
    browser,
    mode: options.mode ?? 'production'
  })

  expect(summary.errors_count).toBe(0)

  return {
    warnings: (summary.warnings || []).map(String),
    read: (file: string) =>
      fs.readFileSync(path.join(root, 'dist', browser, file), 'utf8')
  }
}

// The built files run in order in one world, as executeScript runs them.
// Answers the value each file ends on, which is what the call resolves with.
function injectInOrder(read: (file: string) => string, files: string[]) {
  const world: Record<string, unknown> = {
    chrome: {runtime: {id: 'shared-scope', getURL: (file: string) => file}},
    document: {
      title: 'A page',
      readyState: 'complete',
      documentElement: {getAttribute: () => null},
      addEventListener() {}
    },
    console
  }

  world.window = world
  world.self = world

  const context = vm.createContext(world)

  return files.map((file) =>
    vm.runInContext(read(file), context, {filename: file})
  )
}

describe('scripts/ files named together in one executeScript call', () => {
  const files = ['scripts/vendor/Readability.js', 'scripts/extractor.js']

  it.each([
    'chrome',
    'firefox'
  ] as const)('share a function behind a guarded module.exports on %s', async (browser) => {
    const root = project(
      {
        'scripts/vendor/Readability.js': READABILITY,
        'scripts/extractor.js': EXTRACTOR
      },
      files
    )
    const built = await build(root, {browser})
    const [, extracted] = injectInOrder(built.read, files)

    expect(extracted).toEqual({title: 'A page'})
    expect(built.warnings.join('\n')).not.toContain('Readability.js')
  }, 180_000)

  it('share it in a development build too', async () => {
    const root = project(
      {
        'scripts/vendor/Readability.js': READABILITY,
        'scripts/extractor.js': EXTRACTOR
      },
      files
    )
    const built = await build(root, {mode: 'development'})
    const [, extracted] = injectInOrder(built.read, files)

    expect(extracted).toEqual({title: 'A page'})
  }, 180_000)

  it('share var, let, const and class, from TypeScript and minified files alike', async () => {
    const injected = [
      'scripts/state.js',
      'scripts/typed.js',
      'scripts/vendor/lib.min.js',
      'scripts/last.js'
    ]
    const root = project(
      {
        'scripts/state.js':
          'var counter = 1\nlet label = "a"\nconst FIXED = 7\n' +
          'class Box { constructor(v) { this.v = v } }\n' +
          'function bump() { counter += 1; return counter }\n' +
          'typeof exports === "object" && (exports.bump = bump)\n',
        'scripts/typed.ts':
          'declare function bump(): number\ndeclare let label: string\n' +
          'interface Shape {side: number}\n' +
          'const shape: Shape = {side: bump()}\n' +
          'function area(s: Shape): number { return s.side * s.side }\n' +
          'label = "b"\n',
        'scripts/vendor/lib.min.js':
          'var MinLib=function(){return{min:!0}}();\n',
        'scripts/last.js':
          ';({counter: counter, label: label, fixed: FIXED, box: new Box(3).v, ' +
          'area: area(shape), min: MinLib.min})\n'
      },
      injected
    )
    const built = await build(root)
    const values = injectInOrder(built.read, injected)

    // The value each classic file ends on still reaches the caller.
    expect(values[1]).toBe('b')
    expect(values[3]).toEqual({
      counter: 2,
      label: 'b',
      fixed: 7,
      box: 3,
      area: 4,
      min: true
    })
  }, 180_000)

  it('keep the names of a file with imports to that file', async () => {
    const injected = ['scripts/mod.js', 'scripts/last.js']
    const root = project(
      {
        'helper.js': 'export function helper() { return "helped" }\n',
        'scripts/mod.js':
          'import {helper} from "../helper.js"\n' +
          'const kept = helper()\nglobalThis.fromModule = kept\n',
        'scripts/last.js': ';[typeof kept, typeof helper, fromModule]\n'
      },
      injected
    )
    const built = await build(root)
    const values = injectInOrder(built.read, injected)

    expect(values[1]).toEqual(['undefined', 'undefined', 'helped'])
  }, 180_000)
})

const header = (test: string, exported: string) =>
  '(function (root, factory) {\n' +
  `  if (${test}) ${exported}\n` +
  '  else root.UmdLib = factory()\n' +
  '})(typeof self !== "undefined" ? self : this, function () {\n' +
  '  return {answer: function () { return 42 }}\n})\n'

describe('a UMD file under scripts/ named ahead of the file that uses it', () => {
  const files = ['scripts/vendor/umd.js', 'scripts/consumer.js']
  const CONSUMER = 'typeof UmdLib === "object" ? UmdLib.answer() : null\n'

  it.each([
    'chrome',
    'firefox'
  ] as const)('sets its global for the next file on %s', async (browser) => {
    const root = project(
      {
        'scripts/vendor/umd.js': header(
          'typeof module === "object" && module.exports',
          'module.exports = factory()'
        ),
        'scripts/consumer.js': CONSUMER
      },
      files
    )
    const built = await build(root, {browser})

    expect(injectInOrder(built.read, files)[1]).toBe(42)
    expect(built.warnings.join('\n')).not.toContain('umd.js')
  }, 180_000)

  it.each([
    [
      'a header that asks for module and module.exports',
      'typeof module === "object" && typeof module.exports === "object"',
      'module.exports = factory()'
    ],
    [
      'a header that asks for exports',
      'typeof exports === "object"',
      'exports.UmdLib = factory()'
    ],
    [
      'a header that asks for define.amd',
      'typeof define === "function" && define.amd',
      'define([], factory)'
    ]
  ])(
    'sets it from %s',
    async (_what, test, exported) => {
      const root = project(
        {
          'scripts/vendor/umd.js': header(test, exported),
          'scripts/consumer.js': CONSUMER
        },
        files
      )
      const built = await build(root)

      expect(injectInOrder(built.read, files)[1]).toBe(42)
    },
    180_000
  )

  it('sets it from a header handed `this`, in a development build too', async () => {
    const root = project(
      {
        'scripts/vendor/umd.js':
          '(function (root, factory) {\n' +
          '  if (typeof module === "object") module.exports = factory()\n' +
          '  else root.UmdLib = factory()\n' +
          '})(this, function () { return {answer: function () { return 42 }} })\n',
        'scripts/consumer.js': CONSUMER
      },
      files
    )
    const built = await build(root, {mode: 'development'})

    expect(injectInOrder(built.read, files)[1]).toBe(42)
  }, 180_000)

  it('still exports to a module that imports it', async () => {
    const injected = [...files, 'scripts/importer.js']
    const root = project(
      {
        'scripts/vendor/umd.js': header(
          'typeof module === "object" && module.exports',
          'module.exports = factory()'
        ),
        'scripts/consumer.js': CONSUMER,
        'scripts/importer.js':
          'import lib from "./vendor/umd.js"\n' +
          'globalThis.imported = lib.answer()\nglobalThis.imported + 1\n'
      },
      injected
    )
    const built = await build(root)
    const values = injectInOrder(built.read, injected)

    expect(values[1]).toBe(42)
    expect(values[2]).toBe(43)
  }, 180_000)
})
