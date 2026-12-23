import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {markUmdGlobalImports} from '../plugin-compilation/umd-global-import'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A vendored library in its universal wrapper, imported with no binding and
// then read through the global it sets.

const tempFolder = trackTempFolders()

const UMD = [
  '(function (root, factory) {',
  '  "object" == typeof exports && "undefined" != typeof module',
  '    ? (module.exports = factory())',
  '    : "function" == typeof define && define.amd',
  '      ? define(factory)',
  '      : ((root = root || self).Lib = factory())',
  '})(this, function () {',
  '  return class {}',
  '})',
  ''
].join('\n')

function run(file: string): string[] {
  const logged: string[] = []
  const context = vm.createContext({
    console: {log: (value: unknown) => logged.push(typeof value)}
  })

  context.self = context
  vm.runInContext(fs.readFileSync(file, 'utf8'), context)

  return logged
}

describe('a universal module imported for its effect alone', () => {
  it('sets its global in the worker that imports it', async () => {
    const root = tempFolder('extjs-umd-global-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'umd-global',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'umd-global',
        version: '1.0.0',
        background: {service_worker: 'a.mjs', type: 'module'}
      }),
      'a.mjs': "import './lib.umd.js'\nconsole.log(new Lib())\n",
      'lib.umd.js': UMD
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(
      run(path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'))
    ).toEqual(['object'])
  }, 120_000)
})

describe('markUmdGlobalImports', () => {
  const dir = tempFolder('extjs-umd-mark-')
  const from = path.join(dir, 'a.js')

  fs.writeFileSync(path.join(dir, 'lib.umd.js'), UMD)
  fs.writeFileSync(path.join(dir, 'plain.js'), 'window.x = 1\n')

  it('marks a bare import of a universal module', () => {
    expect(markUmdGlobalImports("import './lib.umd.js'\n", from)).toBe(
      "import './lib.umd.js?__extensionjs_umd_global__'\n"
    )
  })

  it.each([
    ["import Lib from './lib.umd.js'\n"],
    ["import './lib.umd.js'\nimport Lib from './lib.umd.js'\n"],
    ["import './plain.js'\n"],
    ["import './gone.js'\n"],
    ["// import './lib.umd.js'\nconst s = \"import './lib.umd.js'\"\n"]
  ])('leaves %j as written', (source) => {
    expect(markUmdGlobalImports(source, from)).toBe(source)
  })
})
