import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// The background injects whatever list a page sends it. The list is spelled
// in the page's scripts, as data, far from the call that uses it.

const tempFolder = trackTempFolders()

const listed = (dir: string): string[] =>
  fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []

const files = (name: string, worker: string) => ({
  'package.json': JSON.stringify({private: true, name, version: '0.0.0'}),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    permissions: ['scripting', 'activeTab'],
    background: {service_worker: 'js/events.js'},
    action: {default_popup: 'popup.html'}
  }),
  'popup.html':
    '<!doctype html><html><body><script src="js/handlers.js"></script><script src="js/popup.js"></script></body></html>\n',
  'js/handlers.js':
    'var handlers = [{match: /docs/, extraScripts: ["js/content/google-doc.js"]}]\nfunction pick(url) {\n  if (handlers[0].match.test(url)) return handlers[0].extraScripts\n  else return ["js/content/html-doc.js"]\n}\n',
  'js/popup.js':
    'chrome.runtime.sendMessage({method: "inject", files: pick(location.href)})\n',
  'js/events.js': worker,
  'js/content/html-doc.js': 'console.log("html")\n',
  'js/content/google-doc.js': 'console.log("gdoc")\n',
  'js/content/unused.js': 'console.log("never named")\n'
})

describe('scripts named as data in one file and injected from another', () => {
  it('ships them when the call takes its files from a value', async () => {
    const root = tempFolder('extjs-injected-elsewhere-')

    writeProjectFiles(
      root,
      files(
        'injected-elsewhere',
        'chrome.runtime.onMessage.addListener((m) => {\n  const files = m.files\n  chrome.scripting.executeScript({target: {tabId: 1}, files: files})\n})\n'
      )
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(listed(path.join(root, 'dist', 'chrome', 'js', 'content'))).toEqual([
      'google-doc.js',
      'html-doc.js'
    ])
  }, 120_000)

  it('ships none of them when every call spells its own files', async () => {
    const root = tempFolder('extjs-injected-elsewhere-closed-')

    writeProjectFiles(
      root,
      files(
        'injected-elsewhere-closed',
        'chrome.runtime.onMessage.addListener(() => {\n  chrome.scripting.executeScript({target: {tabId: 1}, files: ["js/content/unused.js"]})\n})\n'
      )
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(listed(path.join(root, 'dist', 'chrome', 'js', 'content'))).toEqual([
      'unused.js'
    ])
  }, 120_000)
})
