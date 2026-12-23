import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page fetches a piece of markup and puts it into itself, so an image the
// piece names is asked for from the page's address, not from the piece's.

const tempFolder = trackTempFolders()

const listed = (dir: string): string[] =>
  fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []

describe('a piece of markup a page loads at runtime', () => {
  it('ships the files it names beside the page that loads it', async () => {
    const root = tempFolder('extjs-partial-markup-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'partial-markup',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'partial-markup',
        version: '1.0.0',
        action: {default_popup: 'tab.html'}
      }),
      'tab.html':
        '<!doctype html><html><body><div id="v"></div><script src="js/app.js"></script></body></html>\n',
      'js/app.js':
        'fetch("templates/list/searching.html").then((r) => r.text()).then((t) => { document.getElementById("v").innerHTML = t })\n',
      'templates/list/searching.html':
        '<div>\n<img src="img/trakt.png">\n<img alt="" src="img/subs.png?v=2">\n<!-- <img src="img/old.png"> -->\n<img src="{{icon}}.png">\n<img src="https://example.com/far.png">\n</div>\n',
      'img/trakt.png': 'PNG',
      'img/subs.png': 'PNG',
      'img/old.png': 'PNG',
      'img/unused.png': 'PNG'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')

    expect(summary.errors_count).toBe(0)
    expect(summary.warnings_count).toBe(0)
    expect(listed(path.join(out, 'action', 'img'))).toEqual([
      'subs.png',
      'trakt.png'
    ])
  }, 120_000)

  it('leaves a whole document to the rules for pages', async () => {
    const root = tempFolder('extjs-partial-markup-document-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'partial-markup-document',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'partial-markup-document',
        version: '1.0.0',
        background: {service_worker: 'bg.js'}
      }),
      'bg.js': 'fetch("pages/help.html").then((r) => r.text())\n',
      'pages/help.html':
        '<!doctype html><html><body><img src="img/a.png"></body></html>\n',
      'img/a.png': 'PNG'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')

    expect(summary.errors_count).toBe(0)
    expect(listed(path.join(out, 'img'))).toEqual([])
  }, 120_000)
})
