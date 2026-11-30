import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import type {BrowserType} from '../types'
import {buildProject} from './helpers/build-project'
import {trackTempFolders} from './helpers/temp-folders'

// The worker file ships from every surface, but the browser only starts it
// where the document is the extension. A content script has to hear that.
const tempFolder = trackTempFolders()

function project() {
  const root = tempFolder('extjs-cs-worker-')
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({private: true, name: 'cs-worker', version: '0.0.0'})
  )

  fs.mkdirSync(path.join(root, 'content'), {recursive: true})
  fs.writeFileSync(
    path.join(root, 'content', 'worker.js'),
    'self.onmessage = () => {\n  self.postMessage("WORKER_BODY_MARK_4f1c")\n}\n'
  )

  fs.writeFileSync(
    path.join(root, 'content', 'index.js'),
    [
      'const worker = new Worker(new URL("./worker.js", import.meta.url))',
      'worker.postMessage("go")',
      ''
    ].join('\n')
  )

  fs.mkdirSync(path.join(root, 'public'), {recursive: true})
  fs.writeFileSync(
    path.join(root, 'public', 'worker.js'),
    'self.onmessage = () => {\n  self.postMessage("PUBLIC_WORKER_MARK")\n}\n'
  )

  fs.mkdirSync(path.join(root, 'blob'), {recursive: true})
  fs.writeFileSync(
    path.join(root, 'blob', 'index.js'),
    [
      'async function start() {',
      '  const href = chrome.runtime.getURL("worker.js")',
      '  const body = await (await fetch(href)).text()',
      '  return new Worker(URL.createObjectURL(new Blob([body])))',
      '}',
      'start()',
      ''
    ].join('\n')
  )

  // The worker lives on the page's own origin here, so the browser starts it
  // from a content script and the warning has nothing to say.
  fs.mkdirSync(path.join(root, 'same-origin'), {recursive: true})
  fs.writeFileSync(
    path.join(root, 'same-origin', 'index.js'),
    [
      'const worker = new Worker(new URL("/w.js", location.origin))',
      'worker.postMessage("go")',
      ''
    ].join('\n')
  )

  fs.writeFileSync(
    path.join(root, 'popup.js'),
    [
      'const worker = new Worker(new URL("./content/worker.js", import.meta.url))',
      'worker.postMessage("go")',
      ''
    ].join('\n')
  )

  fs.writeFileSync(
    path.join(root, 'popup.html'),
    '<html><body><script src="./popup.js"></script></body></html>\n'
  )

  fs.writeFileSync(
    path.join(root, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'cs-worker',
      version: '1.0.0',
      action: {default_popup: 'popup.html'},
      content_scripts: [
        {matches: ['<all_urls>'], js: ['content/index.js']},
        {matches: ['<all_urls>'], js: ['blob/index.js']},
        {matches: ['<all_urls>'], js: ['same-origin/index.js']}
      ]
    })
  )

  return root
}

async function build(root: string, browser: BrowserType = 'chrome') {
  return buildProject(root, {
    browser,
    mode: 'production'
  })
}

function workerWarnings(summary: {warnings?: string[]}) {
  return (summary.warnings || []).filter((text) =>
    text.includes('starts a worker from an extension URL')
  )
}

describe('a worker spelled in a content script', () => {
  it('ships the worker file and names the origin the browser refuses', async () => {
    const root = project()
    const summary = await build(root)
    expect(summary.errors_count).toBe(0)

    const distDir = path.join(root, 'dist', 'chrome')
    const files = fs
      .readdirSync(distDir, {recursive: true})
      .map((file) => String(file).split(path.sep).join('/'))
      .filter((file) => fs.statSync(path.join(distDir, file)).isFile())
    const read = (file: string) =>
      fs.readFileSync(path.join(distDir, file), 'utf8')

    // The emit half already works: the worker body is its own file, not a
    // module folded into the bundle that starts it.
    const contentScript = 'content_scripts/content-0.js'
    expect(files, files.join(',')).toContain(contentScript)
    const workerFiles = files.filter(
      (file) =>
        file !== contentScript && read(file).includes('WORKER_BODY_MARK_4f1c')
    )
    expect(workerFiles, files.join(',')).not.toHaveLength(0)
    expect(read(contentScript)).not.toContain('WORKER_BODY_MARK_4f1c')

    // The content script asks the runtime for one of those files, which is
    // how the emitted URL reaches the worker at all. A production build names
    // a project worker after its file, so the runtime maps a chunk to that name.
    const names = workerFiles.map((file) =>
      String(file.split(/[\\/]/).pop()).replace(/\.js$/, '')
    )
    expect(names.join(',')).toMatch(/^worker\.[0-9a-f]{8}/)
    expect(
      names.some((name) => read(contentScript).includes(name)),
      names.join(',')
    ).toBe(true)

    expect(read(contentScript)).toMatch(/\.u\(\d+\)/)

    const warnings = workerWarnings(summary)
    expect(warnings, warnings.join('\n')).toHaveLength(1)
    expect(warnings[0]).toContain(
      'content_scripts/content-0.js starts a worker from an extension URL, which the browser refuses in a content script'
    )

    expect(warnings[0]).toContain('SCRIPT content_scripts/content-0.js')
    expect(warnings[0]).toContain(
      'a worker script must be same-origin with the document that starts it, and this document is the page, so the worker never runs'
    )

    // Measured on both engines, and the copy says which is which.
    expect(warnings[0]).toContain('Chromium throws a SecurityError')
    expect(warnings[0]).toContain('Firefox fires an error event on the worker')

    expect(warnings[0]).toContain('URL.createObjectURL(new Blob(')
    expect(warnings[0]).toContain('start the worker from an extension page')

    // The page surface keeps the spelling, and the blob shape the message
    // names is the one shape that must never be warned about.
    expect(warnings[0]).not.toContain('action/index.js')
    expect(warnings[0]).not.toContain('content_scripts/content-1.js')
    expect(warnings[0]).not.toContain('content_scripts/content-2.js')
  }, 180_000)

  it('stays quiet for a worker resolved against the page origin', async () => {
    const root = project()
    const summary = await build(root)
    expect(summary.errors_count).toBe(0)

    // The bundler leaves a same-origin base alone, so the emitted script
    // still spells the call the browser accepts in a content script.
    const sameOrigin = path.join(
      root,
      'dist',
      'chrome',
      'content_scripts',
      'content-2.js'
    )
    expect(fs.existsSync(sameOrigin)).toBe(true)
    expect(fs.readFileSync(sameOrigin, 'utf8')).toMatch(
      /new Worker\(new URL\("\/w\.js",\s*location\.origin\)/
    )

    const warnings = workerWarnings(summary)
    expect(warnings, warnings.join('\n')).toHaveLength(1)
    expect(warnings[0]).not.toContain('content_scripts/content-2.js')
  }, 180_000)

  it('says it for a gecko build too, where the worker also never runs', async () => {
    const root = project()
    const summary = await build(root, 'firefox')
    expect(summary.errors_count).toBe(0)

    const warnings = workerWarnings(summary)
    expect(warnings, warnings.join('\n')).toHaveLength(1)
    expect(warnings[0]).toContain(
      'content_scripts/content-0.js starts a worker from an extension URL, which the browser refuses in a content script'
    )
  }, 180_000)
})
