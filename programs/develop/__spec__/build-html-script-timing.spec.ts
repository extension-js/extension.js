import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page's scripts become one bundle with one timing. When any of them
// waits for the parsed document, the bundle waits too, plain scripts first.

const tempFolder = trackTempFolders()

const html = (head: string, body = '') =>
  `<!doctype html><html><head>${head}</head><body><p data-i18n="a">x</p>${body}</body></html>\n`

const files = {
  'package.json': JSON.stringify({
    private: true,
    name: 'script-timing',
    version: '0.0.0'
  }),
  'common/global.js': 'var ORDER = ["global"]\n',
  'main.js': 'ORDER.push("main")\n',
  'common/translate.js':
    'ORDER.push("translate")\nwindow.FOUND = document.querySelectorAll("[data-i18n]").length\n',
  'mod.js': 'globalThis.ORDER.push("module")\nexport {}\n'
}

async function build(page: string) {
  const root = tempFolder('extjs-script-timing-')

  writeProjectFiles(root, {
    ...files,
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'script-timing',
      version: '1.0.0',
      options_ui: {page: 'options.html'}
    }),
    'options.html': page
  })

  const summary = await buildProject(root, {mode: 'production'})
  const out = path.join(root, 'dist', 'chrome', 'options')

  expect(summary.errors_count).toBe(0)

  const tags =
    fs
      .readFileSync(path.join(out, 'index.html'), 'utf8')
      .match(/<script[^>]*>/g) || []
  const order = (
    fs
      .readFileSync(path.join(out, 'index.js'), 'utf8')
      .match(/"(?:global|main|translate|module)"/g) || []
  ).map((name) => name.slice(1, -1))

  return {tags, order}
}

describe('the timing of a page bundle', () => {
  it('waits for the document when a later script has defer', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/global.js"></script><script src="main.js"></script><script src="common/translate.js" defer></script>'
      )
    )

    expect(tags).toHaveLength(1)
    expect(tags[0]).toMatch(/\bdefer\b/)
    expect(order).toEqual(['global', 'main', 'translate'])
  }, 120_000)

  it('runs the plain scripts ahead of a deferred one written first', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/translate.js" defer></script><script src="common/global.js"></script>',
        '<script src="main.js"></script>'
      )
    )

    expect(tags).toHaveLength(1)
    expect(tags[0]).toMatch(/\bdefer\b/)
    expect(order).toEqual(['global', 'main', 'translate'])
  }, 120_000)

  it('waits for the document when a plain script comes before a module', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/global.js"></script><script type="module" src="mod.js"></script>'
      )
    )

    expect(tags).toHaveLength(1)
    expect(tags[0]).toMatch(/\bdefer\b/)
    expect(order).toEqual(['global', 'module'])
  }, 120_000)

  it('leaves a page of plain scripts running where it was written', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/global.js"></script><script src="main.js"></script>'
      )
    )

    expect(tags).toHaveLength(1)
    expect(tags[0]).not.toMatch(/\bdefer\b/)
    expect(order).toEqual(['global', 'main'])
  }, 120_000)
})
