import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// `using` is plain JavaScript the browsers run. The parser refused it in a
// .js file, and no project setting reaches the parser.

const tempFolder = trackTempFolders()

const disposer = (name: string) =>
  `{[Symbol.dispose]() { globalThis.DISPOSED = "${name}" }}`

describe('a using declaration in a JavaScript file', () => {
  it('builds in a page, a worker and a content script, and disposes', async () => {
    const root = tempFolder('extjs-using-declaration-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'using-declaration',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'using-declaration',
        version: '1.0.0',
        background: {service_worker: 'background.js', type: 'module'},
        action: {default_popup: 'popup.html'},
        content_scripts: [
          {matches: ['<all_urls>'], js: ['shared.js', 'content.js']}
        ]
      }),
      'background.js': `export function run() { using held = ${disposer('WORKER')}; return held }\nrun()\n`,
      'popup.html':
        '<!doctype html><html><body><script src="popup.js"></script></body></html>\n',
      'popup.js': `{ using held = ${disposer('PAGE')} }\n`,
      'shared.js': 'var shared = 1\n',
      'content.js': `function go() { using held = ${disposer('CONTENT')}; return shared }\ngo()\n`
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)

    const disposedBy = (file: string) => {
      const quiet: object = new Proxy(() => {}, {
        get: (_target, key) => (key === 'id' ? 'id' : quiet),
        apply: () => quiet
      })
      const context = vm.createContext({chrome: quiet, document: quiet})

      context.self = context
      // A browser that runs `using` has the symbol. A vm realm of an older
      // Node has none, so the stand-in gets one.
      vm.runInContext(
        'if (!Symbol.dispose) Object.defineProperty(Symbol, "dispose", {value: Symbol("dispose")})',
        context
      )

      context.window = context
      vm.runInContext(
        fs.readFileSync(path.join(root, 'dist', 'chrome', file), 'utf8'),
        context
      )

      return context.DISPOSED
    }

    expect(disposedBy('background/service_worker.js')).toBe('WORKER')
    expect(disposedBy('action/index.js')).toBe('PAGE')
    expect(disposedBy('content_scripts/content-0.js')).toBe('CONTENT')
  }, 120_000)
})
