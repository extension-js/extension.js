import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function write(root: string, rel: string, contents: string) {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, contents)
}

// A popup at the project root, which the build moves to action/.
function project(popupScript: string, files: Record<string, string>) {
  const root = tempFolder('extjs-page-injected-')

  write(
    root,
    'package.json',
    JSON.stringify({private: true, name: 'page-injected', version: '0.0.0'})
  )

  write(
    root,
    'manifest.json',
    JSON.stringify({
      manifest_version: 3,
      name: 'page-injected',
      version: '1.0.0',
      permissions: ['scripting', 'activeTab'],
      action: {default_popup: 'popup.html'},
      browser_specific_settings: {gecko: {id: 'page-injected@example.org'}}
    })
  )

  write(
    root,
    'popup.html',
    '<!doctype html><html><body><button id="go">go</button><script src="popup.js"></script></body></html>'
  )

  write(root, 'popup.js', popupScript)

  for (const [rel, contents] of Object.entries(files)) {
    write(root, rel, contents)
  }

  return root
}

async function build(root: string, browser: 'chrome' | 'firefox') {
  const summary = await buildProject(root, {mode: 'production', browser})
  const dist = path.join(root, 'dist', browser)
  const has = (rel: string) => fs.existsSync(path.join(dist, rel))
  const read = (rel: string) => fs.readFileSync(path.join(dist, rel), 'utf8')
  const pageRelative = (summary.warnings || []).filter((text) =>
    text.includes('resolves that path against the page')
  )

  return {has, read, pageRelative}
}

const onClick = (body: string) =>
  [
    "document.getElementById('go').addEventListener('click', async () => {",
    '  const [tab] = await chrome.tabs.query({active: true, currentWindow: true})',
    body,
    '})'
  ].join('\n')

const CONTENT = "document.body.style.outline = '2px solid red'\n"

describe('a script a page injects on click', () => {
  it('ships beside the moved page on Firefox, and says nothing', async () => {
    const root = project(
      onClick(
        "  await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['content.js']})"
      ),
      {'content.js': CONTENT}
    )

    const firefox = await build(root, 'firefox')

    expect(firefox.has('content.js')).toBe(true)
    expect(firefox.has('action/content.js')).toBe(true)
    expect(firefox.read('action/content.js')).toBe(firefox.read('content.js'))
    expect(firefox.pageRelative).toEqual([])
    // The string the author wrote is the one the bundle still holds.
    expect(firefox.read('action/index.js')).toContain('"content.js"')

    const chrome = await build(root, 'chrome')

    expect(chrome.has('content.js')).toBe(true)
    expect(chrome.has('action/content.js')).toBe(false)
  }, 240_000)

  it('ships a nested path, compiled as its root copy is', async () => {
    const root = project(
      onClick(
        "  await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['src/importFile.js']})"
      ),
      {
        'src/importFile.js':
          "import {color} from './color.js'\ndocument.body.style.outline = '2px solid ' + color\n",
        'src/color.js': "export const color = 'red'\n"
      }
    )

    const firefox = await build(root, 'firefox')

    expect(firefox.has('action/src/importFile.js')).toBe(true)
    expect(firefox.read('action/src/importFile.js')).toBe(
      firefox.read('src/importFile.js')
    )

    // Compiled, so the import is gone from both.
    expect(firefox.read('action/src/importFile.js')).not.toContain('import')
    expect(firefox.pageRelative).toEqual([])
  }, 240_000)

  it('keeps the warning and one copy for a page with a base element', async () => {
    const root = project(
      onClick(
        "  await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['content.js']})"
      ),
      {
        'content.js': CONTENT,
        'popup.html':
          '<!doctype html><html><head><base href="/"></head><body><button id="go">go</button><script src="popup.js"></script></body></html>'
      }
    )

    const firefox = await build(root, 'firefox')

    expect(firefox.has('content.js')).toBe(true)
    expect(firefox.has('action/content.js')).toBe(false)
    expect(firefox.pageRelative).toHaveLength(1)
  }, 240_000)

  it('ships the file a helper is handed, which no call names', async () => {
    const root = project(
      [
        'const run = (tabId, files) =>',
        '  chrome.scripting.executeScript({target: {tabId}, files})',
        onClick('  const name = "src/content.js"\n  await run(tab.id, [name])')
      ].join('\n'),
      {'src/content.js': CONTENT}
    )

    const chrome = await build(root, 'chrome')

    expect(chrome.has('src/content.js')).toBe(true)
    expect(chrome.has('action/src/content.js')).toBe(false)

    const firefox = await build(root, 'firefox')

    expect(firefox.has('src/content.js')).toBe(true)
    expect(firefox.has('action/src/content.js')).toBe(true)
    expect(firefox.pageRelative).toEqual([])
  }, 240_000)
})
