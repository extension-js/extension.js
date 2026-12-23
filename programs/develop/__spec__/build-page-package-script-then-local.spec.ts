import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page loads a library straight out of node_modules with a classic script
// tag, then a script of its own that reads the library's global.

const tempFolder = trackTempFolders()

describe('a page whose first classic script is a package file', () => {
  it('runs the library and then the script after it', async () => {
    const root = tempFolder('extjs-page-package-script-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'page-package-script',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'page-package-script',
        version: '1.0.0',
        options_ui: {page: 'page.html'}
      }),
      'page.html':
        '<!doctype html><html><head><script src="node_modules/standin-lib/dist/standin.js"></script><script src="b.js"></script></head><body></body></html>\n',
      'b.js': 'document.title = "LOCAL_RAN " + StandIn.mark\n',
      'node_modules/standin-lib/package.json': JSON.stringify({
        name: 'standin-lib',
        version: '1.0.0',
        main: 'dist/standin.js'
      }),
      'node_modules/standin-lib/dist/standin.js':
        '(function (g, f) {\n  typeof module === "object" && typeof module.exports === "object"\n    ? (module.exports = f())\n    : (g.StandIn = f())\n})(typeof window !== "undefined" ? window : this, function () {\n  return {mark: "PACKAGE_RAN"}\n})\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const page: {document: {title?: string}; [name: string]: unknown} = {
      document: {}
    }

    page.window = page
    page.globalThis = page
    vm.runInNewContext(
      fs.readFileSync(
        path.join(root, 'dist', 'chrome', 'options', 'index.js'),
        'utf8'
      ),
      page
    )

    expect(summary.errors_count).toBe(0)
    expect(page.document.title).toBe('LOCAL_RAN PACKAGE_RAN')
  }, 120_000)
})
