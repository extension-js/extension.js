import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page whose scripts have two timings gets a bundle for each: the plain
// scripts run where they were written, the others wait for the document.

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
  const out = path.join(root, 'dist', 'chrome')

  expect(summary.errors_count).toBe(0)

  const markup = fs.readFileSync(path.join(out, 'options/index.html'), 'utf8')
  const tags = (markup.match(/<script[^>]*>/gi) || []).map((tag) => ({
    src: /src="([^"]+)"/.exec(tag)?.[1] || '',
    waits: /\bdefer\b|type="module"/.test(tag),
    inHead: markup.indexOf(tag) < markup.indexOf('</head>')
  }))

  // The browser's order: the tags that do not wait, then the ones that do.
  const context = vm.createContext({
    document: {querySelectorAll: () => [1]},
    console
  })
  context.window = context
  context.globalThis = context

  for (const tag of [
    ...tags.filter((t) => !t.waits),
    ...tags.filter((t) => t.waits)
  ]) {
    vm.runInContext(fs.readFileSync(path.join(out, tag.src), 'utf8'), context)
  }

  return {tags, order: context.ORDER as string[], found: context.FOUND}
}

describe('the timing of a page with plain and waiting scripts', () => {
  it('keeps the plain scripts in place and defers the one written last', async () => {
    const {tags, order, found} = await build(
      html(
        '<script src="common/global.js"></script><script src="main.js"></script><script src="common/translate.js" defer></script>'
      )
    )

    expect(tags).toEqual([
      {src: '/options/index.js', waits: false, inHead: true},
      {src: '/options/index.deferred.js', waits: true, inHead: true}
    ])

    expect(order).toEqual(['global', 'main', 'translate'])
    expect(found).toBe(1)
  }, 120_000)

  it('builds a bundle for the head, one for the body and one that waits', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/translate.js" defer></script><script src="common/global.js"></script>',
        '<script src="main.js"></script>'
      )
    )

    expect(tags).toEqual([
      {src: '/options/index.deferred.js', waits: true, inHead: true},
      {src: '/options/index.js', waits: false, inHead: true},
      {src: '/options/index.body.js', waits: false, inHead: false}
    ])

    expect(order).toEqual(['global', 'main', 'translate'])
  }, 120_000)

  it('gives a module its own bundle after a plain script', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/global.js"></script><script type="module" src="mod.js"></script>'
      )
    )

    expect(tags).toEqual([
      {src: '/options/index.js', waits: false, inHead: true},
      {src: '/options/index.deferred.js', waits: true, inHead: true}
    ])

    expect(order).toEqual(['global', 'module'])
  }, 120_000)

  it('builds one bundle for a page of plain scripts', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/global.js"></script><script src="main.js"></script>'
      )
    )

    expect(tags).toEqual([
      {src: '/options/index.js', waits: false, inHead: true}
    ])

    expect(order).toEqual(['global', 'main'])
  }, 120_000)

  it('builds one bundle for a page whose scripts all wait', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/global.js" defer></script><script src="common/translate.js" defer></script>'
      )
    )

    expect(tags).toEqual([
      {src: '/options/index.js', waits: true, inHead: true}
    ])

    expect(order).toEqual(['global', 'translate'])
  }, 120_000)

  it('keeps a plain script of the head and one of the body each at its place', async () => {
    const {tags, order} = await build(
      html(
        '<script src="common/global.js"></script>',
        '<script src="main.js"></script>'
      )
    )

    expect(tags).toEqual([
      {src: '/options/index.js', waits: false, inHead: true},
      {src: '/options/index.body.js', waits: false, inHead: false}
    ])

    expect(order).toEqual(['global', 'main'])
  }, 120_000)
})
