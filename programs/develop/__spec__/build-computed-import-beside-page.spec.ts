import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A prebuilt worker loads a file whose whole path it computes, and it sits
// in the folder of the page that starts it.

const tempFolder = trackTempFolders()

describe('an import() with a fully computed path beside a page', () => {
  it('builds without handing the page to the JavaScript parser', async () => {
    const root = tempFolder('extjs-computed-import-page-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'computed-import-page',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'computed-import-page',
        version: '1.0.0',
        background: {service_worker: 'bg.js'},
        web_accessible_resources: [
          {
            resources: ['reader/index.html', 'reader/worker.mjs'],
            matches: ['<all_urls>']
          }
        ]
      }),
      'bg.js':
        'chrome.tabs.create({url: chrome.runtime.getURL("reader/index.html")})\n',
      'reader/index.html':
        '<!DOCTYPE html>\n<html><body><script src="reader.js"></script></body></html>\n',
      'reader/reader.js':
        'new Worker(chrome.runtime.getURL("reader/worker.mjs"), {type: "module"})\n',
      'reader/worker.mjs': [
        'const base = self.location.href',
        'const name = self.name',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the worker's own source
        'export const load = () => import(`${base}${name}`)',
        'console.log("WORKER_RAN")',
        ''
      ].join('\n')
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome', 'reader')

    expect(summary.errors_count).toBe(0)
    expect(fs.readFileSync(path.join(out, 'worker.mjs'), 'utf8')).toContain(
      'WORKER_RAN'
    )

    expect(fs.existsSync(path.join(out, 'index.html'))).toBe(true)
  }, 120_000)
})
