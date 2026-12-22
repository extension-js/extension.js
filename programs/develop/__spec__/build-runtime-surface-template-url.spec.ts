import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page a script opens with a query built in a template literal is named
// whole by the text ahead of the query, so it ships like one in a string.

const tempFolder = trackTempFolders()

const page = (name: string) =>
  `<!doctype html><html><head></head><body>${name}</body></html>\n`

describe('a page opened by a template literal url', () => {
  it('ships each page a tab or a window is opened at, with any query after it', async () => {
    const root = tempFolder('extjs-template-url-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'template-url',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'template-url',
        version: '1.0.0',
        background: {service_worker: 'js/background.js'},
        permissions: ['tabs']
      }),
      'js/background.js': [
        'const state = {tabId: 1}',
        'chrome.runtime.onMessage.addListener((message) => {',
        '  if (message === "preview") chrome.tabs.create({url: `preview.html?tabId=$' +
          '{state.tabId}`})',
        '  if (message === "download") chrome.windows.create({url: `/downloader.html?$' +
          '{new URLSearchParams(message)}`})',
        '  if (message === "guide") chrome.tabs.create({url: `guide.html#$' +
          '{message}`})',
        '  if (message === "plain") chrome.tabs.create({url: "plain.html?from=" + state.tabId})',
        '})',
        ''
      ].join('\n'),
      'preview.html': page('PREVIEW'),
      'downloader.html': page('DOWNLOADER'),
      'guide.html': page('GUIDE'),
      'plain.html': page('PLAIN'),
      'unnamed.html': page('UNNAMED')
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')

    expect(summary.errors_count).toBe(0)

    for (const name of ['preview', 'downloader', 'guide', 'plain']) {
      expect(fs.readFileSync(path.join(out, `${name}.html`), 'utf8')).toContain(
        name.toUpperCase()
      )
    }

    expect(fs.existsSync(path.join(out, 'unnamed.html'))).toBe(false)
  }, 120_000)
})
