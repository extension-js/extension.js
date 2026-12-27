import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A script the worker imports runs in the worker, so Chromium reads its
// relative paths from where the worker sits, not from the script's folder.

const tempFolder = trackTempFolders()

describe('a file named by a script the worker imports', () => {
  it('ships beside the moved worker, not beside the script', async () => {
    const root = tempFolder('extjs-worker-import-named-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'worker-import-named',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'worker-import-named',
        version: '1.0.0',
        action: {},
        background: {service_worker: 'sw.js'}
      }),
      'sw.js': 'importScripts("/js/bg.js")\n',
      'js/bg.js':
        'function show(tabId, icon) {\n  chrome.action.setIcon({tabId, path: "apps/" + icon})\n  chrome.action.setIcon({tabId, path: "lit/on.png"})\n}\nchrome.runtime.onMessage.addListener((m, s) => show(s.tab.id, m.icon))\n',
      'apps/a.png': 'PNG',
      'apps/b.png': 'PNG',
      'lit/on.png': 'PNG'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const dist = path.join(root, 'dist', 'chrome')
    const list = (rel: string) =>
      fs.existsSync(path.join(dist, rel))
        ? fs.readdirSync(path.join(dist, rel)).sort()
        : []

    expect(summary.errors_count).toBe(0)
    expect(list('background/apps')).toEqual(['a.png', 'b.png'])
    expect(list('background/lit')).toEqual(['on.png'])
    expect(list('js')).toEqual(['bg.js'])
  }, 120_000)

  it('warns when a worker kept in a folder names root files by a relative path', async () => {
    const root = tempFolder('extjs-foldered-worker-root-files-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'foldered-worker-root-files',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'foldered-worker-root-files',
        version: '1.0.0',
        action: {},
        background: {service_worker: 'js/sw.js'}
      }),
      'js/sw.js': 'importScripts("/js/bg.js")\n',
      'js/bg.js':
        'function show(tabId, icon) {\n  chrome.action.setIcon({tabId, path: "apps/" + icon})\n}\nchrome.runtime.onMessage.addListener((m, s) => show(s.tab.id, m.icon))\n',
      'apps/a.png': 'PNG',
      'apps/b.png': 'PNG'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const dist = path.join(root, 'dist', 'chrome')
    const said = JSON.stringify(summary)

    expect(summary.errors_count).toBe(0)
    expect(summary.warnings_count).toBe(1)
    expect(said).toContain("names files that start with 'apps/'")
    expect(said).toContain('/apps/')
    expect(fs.existsSync(path.join(dist, 'background', 'apps'))).toBe(false)
    expect(fs.existsSync(path.join(dist, 'js', 'apps'))).toBe(false)
    expect(fs.readdirSync(path.join(dist, 'apps')).sort()).toEqual([
      'a.png',
      'b.png'
    ])
  }, 120_000)
})
