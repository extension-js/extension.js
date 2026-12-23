import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {scriptsMissingFile} from '../plugin-web-extension/feature-scripts/messages'
import {answerDocumentType} from '../plugin-web-extension/feature-scripts/steps/worker-document-guard-loader'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// An author splits a heavy module off with import() behind a document test,
// so a worker never carries it. A worker has no chunk to load, so the build
// folds every import() into the worker file unless the test is answered.

const tempFolder = trackTempFolders()

const files = (name: string) => ({
  'package.json': JSON.stringify({private: true, name, version: '0.0.0'}),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    background: {service_worker: 'js/background.ts'},
    browser_specific_settings: {gecko: {id: 'guard@example.com'}}
  }),
  'js/background.ts':
    'import {compress} from "./util"\nchrome.runtime.onMessage.addListener((m) => {\n  compress(m).then(console.log)\n})\n',
  'js/util.ts':
    'export async function compress(x: string) {\n  if (typeof document !== "undefined") {\n    const z = await import("./big")\n    return z.deflate(x)\n  }\n  return x\n}\n',
  'js/big.ts':
    'export function deflate(x: string) {\n  return "HEAVY_MODULE_MARKER_" + x.split("").reverse().join("")\n}\n'
})

const background = (root: string, browser: string) =>
  fs.readFileSync(
    path.join(root, 'dist', browser, 'background', 'service_worker.js'),
    'utf8'
  )

describe('a module a worker imports only behind a document test', () => {
  it('stays out of a Chromium service worker', async () => {
    const root = tempFolder('extjs-worker-document-guard-')

    writeProjectFiles(root, files('worker-document-guard'))

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(background(root, 'chrome')).not.toContain('HEAVY_MODULE_MARKER_')
  }, 120_000)

  it('stays in a Firefox background, which runs in a page', async () => {
    const root = tempFolder('extjs-worker-document-guard-firefox-')

    writeProjectFiles(root, files('worker-document-guard-firefox'))

    const summary = await buildProject(root, {
      mode: 'production',
      browser: 'firefox'
    })

    expect(summary.errors_count).toBe(0)
    expect(background(root, 'firefox')).toContain('HEAVY_MODULE_MARKER_')
  }, 120_000)

  it('names the source beside a compiled name the manifest asks for', () => {
    const root = tempFolder('extjs-worker-document-guard-named-')

    writeProjectFiles(root, files('worker-document-guard-named'))

    const said = (name: string) =>
      scriptsMissingFile(
        `js/${name}`,
        'background.service_worker',
        path.join(root, 'js', name)
      )

    expect(said('background.js')).toContain('js/background.ts sits beside it')

    expect(said('absent.js')).not.toContain('sits beside it')
  })

  it('answers the test and nothing near it, keeping every column', () => {
    const source =
      'if (typeof document !== "undefined") await import("./big")\nconst kind = typeof document.body\nconst own = self.typeof\n'
    const answered = answerDocumentType(source)

    expect(answered).toBe(
      'if ("undefined"     !== "undefined") await import("./big")\nconst kind = typeof document.body\nconst own = self.typeof\n'
    )

    expect(answered).toHaveLength(source.length)
    expect(answerDocumentType('typeof document === "object"')).toBe(
      'typeof document === "object"'
    )
  })
})
