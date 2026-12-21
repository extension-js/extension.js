import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeExtensionProject} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// Chrome reads every content script and content sheet before it installs an
// extension and refuses all of it over one raw Unicode noncharacter.
const tempFolder = trackTempFolders()

const CONTENT = [
  'import data from "./data.json"',
  'import {fromDependency} from "noncharacter-dependency"',
  'const escaped = "\\uFFFF\\uFFFE\\uFDD0\\u{1FFFE}"',
  'const raw = "\uFFFF\uFFFE\uFDD0\u{10FFFF}"',
  'const pattern = /[\uFDD0-\uFDEF]/',
  'const greeting = "\u738B\u4F1F"',
  'window.marker = [escaped, raw, pattern, greeting, data.text, fromDependency]',
  ''
].join('\n')

function project() {
  return writeExtensionProject(tempFolder('extjs-noncharacter-bytes-'), {
    name: 'noncharacter-bytes',
    manifest: {
      background: {service_worker: 'background.js'},
      content_scripts: [
        {matches: ['<all_urls>'], js: ['content.js'], css: ['content.css']}
      ],
      default_locale: 'en'
    },
    files: {
      'content.js': CONTENT,
      'data.json': '{"text":"\uFFFE"}',
      'node_modules/noncharacter-dependency/package.json': {
        name: 'noncharacter-dependency',
        version: '1.0.0',
        main: 'index.js'
      },
      'node_modules/noncharacter-dependency/index.js':
        'exports.fromDependency = "\uFDD1" + "\\uFDD2"\n',
      'background.js':
        'globalThis.marker = "\\uFFFF" + "\uFDEF" + Date.now()\n',
      'content.css':
        'body::after{content:"\\FFFF"}\nbody::before{content:"\uFFFEA \u738B"}\n',
      '_locales/en/messages.json': '{"name":{"message":"\uFFFF \u738B"}}',
      'public/notes.json': '{"note":"\uFFFE"}'
    }
  })
}

function emitted(root: string, browser: string): Record<string, Buffer> {
  const dist = path.join(root, 'dist', browser)
  const files: Record<string, Buffer> = {}

  for (const entry of fs.readdirSync(dist, {
    recursive: true,
    withFileTypes: true
  })) {
    if (!entry.isFile()) continue

    const file = path.join(entry.parentPath, entry.name)

    files[path.relative(dist, file).split(path.sep).join('/')] =
      fs.readFileSync(file)
  }

  return files
}

// The check Chrome runs: well-formed UTF-8 that holds no noncharacter.
function chromeAccepts(bytes: Buffer): boolean {
  const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes)

  for (const character of text) {
    const point = Number(character.codePointAt(0))

    if (point >= 0xfdd0 && point <= 0xfdef) return false
    if ((point & 0xfffe) === 0xfffe) return false
  }

  return true
}

const isScriptOrSheet = (name: string) => /\.([cm]?js|css)$/.test(name)

describe('build: no emitted script or sheet holds a character Chrome refuses', () => {
  for (const mode of ['production', 'development'] as const) {
    for (const browser of ['chrome', 'firefox'] as const) {
      it(`escapes every noncharacter of a ${mode} build for ${browser}`, async () => {
        const root = project()

        await buildProject(root, {mode, browser})

        const files = emitted(root, browser)
        const names = Object.keys(files).filter(isScriptOrSheet)
        // A development build stamps the content script name with a hash.
        const contentName = names.find((name) =>
          /^content_scripts\/content-0(\.[0-9a-f]+)?\.js$/.test(name)
        )
        const content = files[String(contentName)].toString()
        const sheet = files['content_scripts/content-0.css'].toString()

        expect(names).toEqual(
          expect.arrayContaining([
            'background/service_worker.js',
            'content_scripts/content-0.css'
          ])
        )

        expect(names.filter((name) => !chromeAccepts(files[name]))).toEqual([])

        for (const escaped of [
          '\\uFFFF',
          '\\uFFFE',
          '\\uFDD0',
          '\\uDBFF\\uDFFF',
          '\\uFDD1',
          '\\uFDD2'
        ]) {
          expect(content).toContain(escaped)
        }

        // A minified pattern is written in lower case escapes.
        expect(content).toMatch(/\[\\uFDD0-\\uFDEF\]/i)
        expect(files['background/service_worker.js'].toString()).toContain(
          '\\uFDEF'
        )

        expect(sheet).toMatch(/content:\s*"\\FFFF ?"/i)
        expect(sheet).toContain('"\\FFFE A \u738B"')
      }, 60_000)
    }
  }

  it('writes a minified script in ASCII and leaves every other kind of file as written', async () => {
    const root = project()

    await buildProject(root, {mode: 'production'})

    const files = emitted(root, 'chrome')

    // A page with no charset tag reads its scripts as a legacy encoding, so
    // minified text is escaped and means the same in any of them.
    const script = files['content_scripts/content-0.js'].toString()

    expect(script).toContain('\\u738B\\u4F1F')
    // eslint-disable-next-line no-control-regex
    expect(script).toMatch(/^[\x00-\x7F]*$/)

    expect(files['_locales/en/messages.json'].toString()).toBe(
      '{"name":{"message":"\uFFFF \u738B"}}'
    )

    expect(files['notes.json'].toString()).toBe('{"note":"\uFFFE"}')
  }, 60_000)
})
