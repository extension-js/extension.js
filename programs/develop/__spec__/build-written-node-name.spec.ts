import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {declareWrittenNodeNames} from '../plugin-js-frameworks/js-tools/written-node-name-loader'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A packaged library sets __filename before it registers itself. The name is
// its own to write, and the build must not put a string where it stood.

const tempFolder = trackTempFolders()

describe('a script that writes __filename', () => {
  it('builds, and reads back what it wrote', async () => {
    const root = tempFolder('extjs-written-node-name-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'written-node-name',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'written-node-name',
        version: '1.0.0',
        background: {service_worker: 'bg.js'}
      }),
      'bg.js': 'import "./lib/parser.js"\n',
      'lib/parser.js':
        '(function () {\n  __filename = "parser.js"\n  __dirname = "lib"\n  globalThis.wrote = __dirname + "/" + __filename\n})()\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const worker = fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'),
      'utf8'
    )
    const scope: {wrote?: string} = {}

    new Function('globalThis', 'self', worker)(scope, scope)

    expect(summary.errors_count).toBe(0)
    expect(scope.wrote).toBe('lib/parser.js')
  }, 120_000)

  it('declares only a name the file writes and does not declare', () => {
    const declared = (source: string) =>
      declareWrittenNodeNames(source).slice(source.length).trim()

    expect(declared('__filename = "a.js"')).toBe('var __filename;')
    expect(declared('__filename = "a"; __dirname = "b"')).toBe(
      'var __filename, __dirname;'
    )

    expect(declared('console.log(__filename)')).toBe('')
    expect(declared('if (__filename == "a") run()')).toBe('')
    expect(declared('module.__filename = "a"')).toBe('')
    expect(declared('const __filename = url(import.meta.url)')).toBe('')
    expect(declared('var a = 1, __dirname = "b"')).toBe('')
    expect(
      declared('(function (module, __filename) { __filename = "a" })()')
    ).toBe('')
  })
})
