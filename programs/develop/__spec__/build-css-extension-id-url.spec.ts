import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// chrome-extension://__MSG_@@extension_id__/ is how a sheet names a file of
// its own extension. The address stays as written and the file ships.

const tempFolder = trackTempFolders()

const OWN = 'chrome-extension://__MSG_@@extension_id__'

function project(files: Record<string, string>) {
  const root = tempFolder('extjs-extension-id-url-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'extension-id-url',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'extension-id-url',
      version: '1.0.0',
      action: {default_popup: 'popup/index.html'},
      background: {service_worker: 'background.js', type: 'module'}
    }),
    'background.js': 'console.log("background")\n',
    'popup/index.html':
      '<!doctype html><html><head></head><body><script type="module" src="index.js"></script></body></html>\n',
    'popup/index.js': 'import "./page.css"\n',
    'popup/page.css': '.page{color:red}\n',
    'assets/fonts/own.ttf': 'FONT',
    'assets/tile.png': 'PNG',
    'assets/unused.png': 'PNG',
    ...files
  })

  return root
}

const out = (root: string, file: string) =>
  path.join(root, 'dist', 'chrome', file)

describe('a sheet that names a file by the address of its own extension', () => {
  it('ships the file a sheet imported by a page names', async () => {
    const root = project({
      'popup/page.css': `@font-face{font-family:Own;src:url("${OWN}/assets/fonts/own.ttf") format("truetype")}\n.page{background:url(${OWN}/assets/tile.png)}\n`
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(fs.readFileSync(out(root, 'action/index.css'), 'utf8')).toContain(
      `${OWN}/assets/fonts/own.ttf`
    )

    expect(fs.readFileSync(out(root, 'assets/fonts/own.ttf'), 'utf8')).toBe(
      'FONT'
    )

    expect(fs.existsSync(out(root, 'assets/tile.png'))).toBe(true)
    expect(fs.existsSync(out(root, 'assets/unused.png'))).toBe(false)
  }, 120_000)

  it('builds and ships it for a sheet a module loaded by its address imports', async () => {
    const root = project({
      'background.js':
        'import(chrome.runtime.getURL("mods/panel.js")).then((mod) => console.log(mod.default))\n',
      'mods/panel.js': 'import "./panel.css"\nexport default "PANEL"\n',
      'mods/panel.css': `.panel{background:url("${OWN}/assets/tile.png")}\n`
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(fs.existsSync(out(root, 'assets/tile.png'))).toBe(true)
  }, 120_000)
})
