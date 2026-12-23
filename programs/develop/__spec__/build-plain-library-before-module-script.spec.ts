import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// One content_scripts list names a vendored library and then a script with
// an import. The browser runs the library as a classic script, where its
// header finds no module system and sets a global the next script reads.

const tempFolder = trackTempFolders()

const LIBRARY =
  '(function () {\n  var Reader = {mark: "PLAIN_LIBRARY_GLOBAL"}\n  if (typeof exports !== "undefined") {\n    if (typeof module !== "undefined" && module.exports) {\n      exports = module.exports = Reader\n    }\n    exports.Reader = Reader\n  } else {\n    this.Reader = Reader\n  }\n}).call(this)\n'

describe('a plain library listed before a module content script', () => {
  it('sets its global for the script that follows it', async () => {
    const root = tempFolder('extjs-plain-library-before-module-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'plain-library-before-module',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'plain-library-before-module',
        version: '1.0.0',
        content_scripts: [
          {matches: ['<all_urls>'], js: ['libs/reader.js', 'content.js']}
        ]
      }),
      'libs/reader.js': LIBRARY,
      'content.js':
        'import {read} from "./metadata.js"\nglobalThis.seen = read()\n',
      'metadata.js':
        'export function read() {\n  try {\n    return Reader.mark\n  } catch (error) {\n    return "no global"\n  }\n}\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const bundle = fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'content_scripts', 'content-0.js'),
      'utf8'
    )
    const page: Record<string, unknown> = {}

    page.globalThis = page
    vm.runInNewContext(bundle, page)

    expect(summary.errors_count).toBe(0)
    expect(page.seen).toBe('PLAIN_LIBRARY_GLOBAL')
  }, 120_000)
})

// The script after a plain one calls require() for a package: the bundler
// has to link it, and it still reads the name the first file declared.
describe('a plain script listed before one that requires a package', () => {
  it('bundles the package and keeps the name the first file declares', async () => {
    const root = tempFolder('extjs-plain-before-require-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'plain-before-require',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'plain-before-require',
        version: '1.0.0',
        content_scripts: [{matches: ['<all_urls>'], js: ['a.js', 'b.js']}]
      }),
      'a.js': 'var FIRST = "FIRST_FILE"\n',
      'b.js':
        'var lib = require("standin-lib")\nglobalThis.seen = lib.mark + " " + FIRST\n',
      'node_modules/standin-lib/package.json': JSON.stringify({
        name: 'standin-lib',
        version: '1.0.0',
        main: 'index.js'
      }),
      'node_modules/standin-lib/index.js':
        'module.exports = {mark: "PACKAGE_LINKED"}\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const bundle = fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'content_scripts', 'content-0.js'),
      'utf8'
    )
    const page: Record<string, unknown> = {}

    page.globalThis = page
    vm.runInNewContext(bundle, page)

    expect(summary.errors_count).toBe(0)
    expect(page.seen).toBe('PACKAGE_LINKED FIRST_FILE')
  }, 120_000)
})
