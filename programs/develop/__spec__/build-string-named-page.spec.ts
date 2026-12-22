import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page the code names only by a string still ships, and when its script
// is source no browser runs it has to be compiled like any other page.

const tempFolder = trackTempFolders()

const page = (script: string) =>
  `<!doctype html><html><head></head><body><div id="root"></div><script src="${script}"></script></body></html>\n`

async function build(background: string) {
  const root = tempFolder('extjs-string-named-page-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'string-named-page',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'string-named-page',
      version: '1.0.0',
      permissions: ['offscreen'],
      background: {service_worker: 'background.js', type: 'module'}
    }),
    'background.js': background,
    'editor.html': page('./views/editor.ts'),
    'views/editor.ts': 'const title: string = "EDITOR"\nconsole.log(title)\n',
    'plain.html': page('./views/plain.js'),
    'views/plain.js': 'console.log("PLAIN")\n'
  })

  const summary = await buildProject(root, {mode: 'production'})

  const read = (file: string) => {
    const full = path.join(root, 'dist', 'chrome', file)

    return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : undefined
  }

  return {errors: summary.errors_count, read}
}

describe('a page the code names only by a string', () => {
  it('compiles the page an address call names', async () => {
    const {errors, read} = await build(
      'chrome.tabs.update({url: chrome.runtime.getURL("editor.html")})\n'
    )

    expect(errors).toBe(0)
    expect(read('editor.html')).toContain('src="/editor.js"')
    expect(read('editor.html')).not.toContain('editor.ts')
    expect(read('editor.js')).toContain('EDITOR')
  }, 120_000)

  it('compiles the page a constant holds for a function of the project', async () => {
    const {errors, read} = await build(
      [
        'const EDITOR_URL = "editor.html?mode=recover"',
        'const open = (url) => chrome.offscreen.createDocument({url, reasons: ["BLOBS"], justification: "x"})',
        'open(EDITOR_URL)',
        ''
      ].join('\n')
    )

    expect(errors).toBe(0)
    expect(read('editor.html')).toContain('src="/editor.js"')
    expect(read('editor.js')).toContain('EDITOR')
  }, 120_000)

  it('leaves a page of plain scripts as its author wrote it', async () => {
    const {errors, read} = await build(
      'chrome.tabs.update({url: chrome.runtime.getURL("plain.html")})\n'
    )

    expect(errors).toBe(0)
    expect(read('plain.html')).toContain('src="./views/plain.js"')
    expect(read('views/plain.js')).toContain('PLAIN')
    expect(read('editor.html')).toBeUndefined()
  }, 120_000)
})
