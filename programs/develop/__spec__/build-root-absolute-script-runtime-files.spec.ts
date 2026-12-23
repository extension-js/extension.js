import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page names its script from the extension root, so the script ships as it
// is, after the bundles were read. What it names at runtime ships as well.

const tempFolder = trackTempFolders()

const project = (name: string, script: string) => ({
  'package.json': JSON.stringify({private: true, name, version: '0.0.0'}),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    action: {default_popup: 'src/pages/popup.html'}
  }),
  'src/pages/popup.html':
    '<!doctype html><html><head><script src="/lib/popup.js"></script></head></html>\n',
  'lib/popup.js': script
})

describe('a script a page names from the extension root', () => {
  it('ships the files it names by the start of their name', async () => {
    const root = tempFolder('extjs-root-script-prefix-')

    writeProjectFiles(root, {
      ...project(
        'root-script-prefix',
        '(function(){const wait="/src/ui/icon_wait";function show(n){chrome.action.setIcon({path:wait+n+".png"})}show(0)})();\n'
      ),
      'src/ui/icon_wait0.png': 'PNG',
      'src/ui/icon_wait1.png': 'PNG',
      'src/ui/other.png': 'PNG'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')

    expect(summary.errors_count).toBe(0)
    expect(fs.readdirSync(path.join(out, 'src', 'ui')).sort()).toEqual([
      'icon_wait0.png',
      'icon_wait1.png'
    ])

    expect(
      fs.readFileSync(path.join(out, 'lib', 'popup.js'), 'utf8')
    ).toContain('wait+n+".png"')
  }, 120_000)

  it('ships a file it reads through getURL', async () => {
    const root = tempFolder('extjs-root-script-geturl-')

    writeProjectFiles(root, {
      ...project(
        'root-script-geturl',
        'fetch(chrome.runtime.getURL("data/words.json")).then((r) => r.json())\n'
      ),
      'data/words.json': '{"a":1}\n'
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(
      fs.readFileSync(
        path.join(root, 'dist', 'chrome', 'data', 'words.json'),
        'utf8'
      )
    ).toBe('{"a":1}\n')
  }, 120_000)
})
