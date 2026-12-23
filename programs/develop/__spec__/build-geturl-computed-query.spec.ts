import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {extractGetURLLiterals} from '../plugin-web-extension/feature-scripts/steps/trace-runtime-loaded-files'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A worker opens a viewer page and hands it a key in the query. The key is
// computed, the file name before it is not.

const tempFolder = trackTempFolders()

const WORKER = [
  'const k = String(Date.now())',
  'chrome.tabs.create({url: chrome.runtime.getURL("v1.html?x=1")})',
  'chrome.tabs.create({url: chrome.runtime.getURL("v2.html?k=" + encodeURIComponent(k))})',
  'chrome.tabs.create({url: chrome.runtime.getURL("v4.html#" + k)})',
  `chrome.tabs.create({url: chrome.runtime.getURL(\`v5.html?k=\${k}\`)})`,
  'chrome.tabs.create({url: chrome.runtime.getURL("pages/" + k + ".html")})',
  'chrome.tabs.create({url: chrome.runtime.getURL("v6" + k)})',
  ''
].join('\n')

describe('a page getURL opens with a computed query or hash', () => {
  it('reads the file before the computed part and nothing looser', () => {
    expect(extractGetURLLiterals(WORKER)).toEqual([
      'v1.html?x=1',
      'v2.html',
      'v4.html',
      'v5.html'
    ])
  })

  it('ships each page', async () => {
    const root = tempFolder('extjs-geturl-computed-query-')
    const page = '<!doctype html><html><body>viewer</body></html>\n'

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'geturl-computed-query',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'geturl-computed-query',
        version: '1.0.0',
        background: {service_worker: 'bg.js'}
      }),
      'bg.js': WORKER,
      'v1.html': page,
      'v2.html': page,
      'v4.html': page,
      'v5.html': page,
      'v6.html': page
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(
      fs
        .readdirSync(path.join(root, 'dist', 'chrome'))
        .filter((name) => name.endsWith('.html'))
        .sort()
    ).toEqual(['v1.html', 'v2.html', 'v4.html', 'v5.html'])
  }, 120_000)
})
