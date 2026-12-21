import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {writeProjectFiles} from '../../../__spec__/helpers/extension-project'
import {asCompiler, type TapCallback} from '../../__spec__/helpers/rspack-fakes'
import {
  extractOpenInjectionPaths,
  type PageInjectedPath,
  TraceRuntimeLoadedFiles
} from '../steps/trace-runtime-loaded-files'

// An asset as the fake compilation keeps it.
type EmittedAsset = {name: string; source: {source(): string | Buffer}}

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, {recursive: true, force: true})
  }
})

function createTempProject(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-page-injected-'))
  tempDirs.push(dir)

  writeProjectFiles(dir, {
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'fixture',
      action: {default_popup: 'popup.html'}
    }),
    'popup.html': '',
    ...files
  })

  return dir
}

const POPUP_SCRIPT = 'action/index.js'
const POPUP_PAGE = {
  'action/index.html':
    '<html><body><script src="/action/index.js"></script></body></html>'
}

async function runTrace(
  projectDir: string,
  assets: Record<string, string>,
  options: {
    browser?: 'chrome' | 'firefox'
    // The project sources the build read, by path from the project.
    sources?: string[]
    // What the scripts of each compiled page hand to an injection call.
    injected?: Array<Partial<PageInjectedPath> & {literal: string}>
  } = {}
) {
  const emitted = new Map<string, EmittedAsset>(
    Object.entries({...POPUP_PAGE, ...assets}).map(([name, src]) => [
      name,
      {name, source: {source: () => src}}
    ])
  )
  const given = new Set(emitted.keys())
  const compilation = {
    warnings: [] as Error[],
    errors: [] as Error[],
    fileDependencies: new Set<string>(
      (options.sources ?? []).map((rel) => path.join(projectDir, rel))
    ),
    missingDependencies: new Set<string>(),
    modules: [],
    entrypoints: new Map(),
    getAsset: (name: string) => emitted.get(name),
    getAssets: () => Array.from(emitted.values()),
    emitAsset: (name: string, source: EmittedAsset['source']) => {
      emitted.set(name, {name, source})
    },
    updateAsset: (name: string, source: EmittedAsset['source']) => {
      emitted.set(name, {name, source})
    },
    createChildCompiler: () => {
      throw new Error('unexpected child compilation in a unit fixture')
    },
    hooks: {
      processAssets: {tapPromise: (_opts: unknown, fn: TapCallback) => fn()}
    }
  }
  const compiler = asCompiler({
    options: {entry: {}, mode: 'production', context: projectDir},
    hooks: {
      thisCompilation: {tap: (_n: string, fn: TapCallback) => fn(compilation)}
    }
  })

  new TraceRuntimeLoadedFiles({
    manifestPath: path.join(projectDir, 'manifest.json'),
    browser: options.browser ?? 'firefox',
    pageInjectedPaths: () =>
      (options.injected ?? []).map((found) => ({
        page: 'action/index',
        sourceDir: projectDir,
        open: false,
        ...found
      }))
  }).apply(compiler)

  await Promise.resolve()

  const textOf = (name: string) =>
    String(emitted.get(name)?.source.source() ?? '')
  // The files the trace added to what the build had emitted.
  const shipped = [...emitted.keys()].filter((name) => !given.has(name)).sort()

  return {compilation, textOf, shipped}
}

const inject = (file: string) =>
  `chrome.scripting.executeScript({target: {tabId}, files: ["${file}"]})`
const HELPER = [
  'function inject(tabId, file) {',
  '  return chrome.scripting.executeScript({target: {tabId}, files: [file]})',
  '}'
].join('\n')

describe('reading the strings beside a call that names no file', () => {
  it('reads a script the helper is handed', () => {
    expect(
      extractOpenInjectionPaths(`${HELPER}\ninject(tab.id, "src/content.js")`)
    ).toEqual(['src/content.js'])
  })

  it('reads every calling style the ruling names', () => {
    const styles = [
      'const run = (tabId, files) => chrome.scripting.executeScript({target: {tabId}, files})',
      'const run = (tabId, files) => browser.scripting.insertCSS({files: files, target: {tabId}})',
      'const run = (js) => chrome.scripting.registerContentScripts([{id: "a", js, matches: ["<all_urls>"]}])',
      'const run = (css) => chrome.scripting.registerContentScripts([{id: "a", css: [css], matches: ["<all_urls>"]}])',
      'const run = (id, file) => chrome.tabs.executeScript(id, {file})',
      'const run = (id, name) => chrome.tabs.insertCSS(id, {file: name})',
      'const run = (tabId, dark) => chrome.scripting.executeScript({target: {tabId}, files: [dark ? "a.js" : "b.js"]})'
    ]

    for (const style of styles) {
      expect(
        extractOpenInjectionPaths(`${style}\nconst names = ["src/one.js"]`),
        style
      ).toEqual(expect.arrayContaining(['src/one.js']))
    }
  })

  it('reads nothing when every call names its files', () => {
    const closed = [
      inject('content.js'),
      'const FILES = ["content.js"]\nchrome.scripting.executeScript({target: {tabId}, files: FILES})',
      'const FILE = "content.js"\nchrome.scripting.executeScript({target: {tabId}, files: [FILE]})',
      'chrome.tabs.executeScript(id, {file: "content.js"})',
      'chrome.scripting.executeScript({target: {tabId}, func: () => 1, args: [name]})',
      'chrome.scripting.insertCSS({target: {tabId}, css: rules})',
      'helpers.executeScript({files: [name]})'
    ]

    for (const source of closed) {
      expect(
        extractOpenInjectionPaths(`${source}\nconst other = "src/other.js"`),
        source
      ).toEqual([])
    }
  })

  it('reads scripts and sheets alone, and no import, comment or remote file', () => {
    expect(
      extractOpenInjectionPaths(
        [
          'import {x} from "./lib/dep.js"',
          'const lazy = () => import("./lib/lazy.mjs")',
          HELPER,
          '// inject(1, "commented.js")',
          'const names = ["a.js", "b.mjs", "c.css?v=1", "d.json", "e.png", "words", "https://example.com/f.js", "//example.com/g.js", x]'
        ].join('\n')
      )
    ).toEqual(['a.js', 'b.mjs', 'c.css?v=1'])
  })
})

describe('a file a page injects, on a browser that reads the path from the page', () => {
  it('ships the copy beside the moved page, as the root copy ships', async () => {
    const dir = createTempProject({'content.js': 'document.title = "x"'})

    const {shipped, textOf, compilation} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: inject('content.js')},
      {injected: [{literal: 'content.js'}]}
    )

    expect(shipped).toEqual(['action/content.js', 'content.js'])
    expect(textOf('action/content.js')).toBe(textOf('content.js'))
    expect(compilation.warnings).toEqual([])
  })

  it('ships a nested path under the folder of the page', async () => {
    const dir = createTempProject({'src/importFile.js': 'run()'})

    const {shipped} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: inject('src/importFile.js')},
      {injected: [{literal: 'src/importFile.js'}]}
    )

    expect(shipped).toEqual(['action/src/importFile.js', 'src/importFile.js'])
  })

  it('keeps one copy at the root on Chromium', async () => {
    const dir = createTempProject({'content.js': 'document.title = "x"'})

    const {shipped} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: inject('content.js')},
      {browser: 'chrome', injected: [{literal: 'content.js'}]}
    )

    expect(shipped).toEqual(['content.js'])
  })

  it('ships no second copy for a rooted path or a page at the root', async () => {
    const dir = createTempProject({'content.js': 'document.title = "x"'})

    const rooted = await runTrace(
      dir,
      {[POPUP_SCRIPT]: inject('/content.js')},
      {injected: [{literal: '/content.js'}]}
    )

    expect(rooted.shipped).toEqual(['content.js'])

    const atRoot = await runTrace(
      dir,
      {[POPUP_SCRIPT]: inject('content.js')},
      {injected: [{literal: 'content.js', page: 'welcome'}]}
    )

    expect(atRoot.shipped).toEqual(['content.js'])
  })

  it('copies a public/ file beside the page', async () => {
    const dir = createTempProject({'public/content.js': 'document.title = "x"'})

    // The public/ copier has the file in the output before the trace runs.
    const {shipped, textOf} = await runTrace(
      dir,
      {
        [POPUP_SCRIPT]: inject('content.js'),
        'content.js': 'document.title = "x"'
      },
      {injected: [{literal: 'content.js'}]}
    )

    expect(shipped).toEqual(['action/content.js'])
    expect(textOf('action/content.js')).toBe('document.title = "x"')
  })

  it('leaves a file the build compiled under that path to its own step', async () => {
    const dir = createTempProject({'scripts/hook.ts': 'export {}'})

    const {shipped} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: inject('scripts/hook.js'), 'scripts/hook.js': 'built'},
      {injected: [{literal: 'scripts/hook.js'}]}
    )

    expect(shipped).toEqual([])
  })

  it('ships the file kept beside the page source when the root has none', async () => {
    const dir = createTempProject({
      'popup/popup.html': '',
      'popup/beside.js': 'document.title = "x"'
    })

    const {shipped} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: 'boot()'},
      {
        injected: [
          {
            literal: 'beside.js',
            sourceDir: path.join(dir, 'popup'),
            open: true
          }
        ]
      }
    )

    expect(shipped).toEqual(['action/beside.js'])
  })

  it('brings what a copied sheet names beside the copy', async () => {
    const dir = createTempProject({
      'css/page.css': '.x { background: url(../img/bg.png) }',
      'img/bg.png': 'png'
    })

    const {shipped} = await runTrace(
      dir,
      {
        [POPUP_SCRIPT]:
          'chrome.scripting.insertCSS({target: {tabId}, files: ["css/page.css"]})'
      },
      {injected: [{literal: 'css/page.css'}]}
    )

    expect(shipped).toEqual([
      'action/css/page.css',
      'action/img/bg.png',
      'css/page.css',
      'img/bg.png'
    ])
  })
})

describe('a call that takes its files from a value', () => {
  const POPUP_SOURCE = `${HELPER}\ninject(tab.id, "src/content.js")`

  it('ships the script the helper is handed, at the root', async () => {
    const dir = createTempProject({
      'popup.js': POPUP_SOURCE,
      'src/content.js': 'document.title = "x"'
    })

    // A development bundle keeps the helper whole, so no call names the file.
    const {shipped, compilation} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: POPUP_SOURCE},
      {browser: 'chrome', sources: ['popup.js']}
    )

    expect(shipped).toEqual(['src/content.js'])
    expect(compilation.warnings).toEqual([])
  })

  it('ships it beside the moved page too on Firefox', async () => {
    const dir = createTempProject({
      'popup.js': POPUP_SOURCE,
      'src/content.js': 'document.title = "x"'
    })

    const {shipped} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: POPUP_SOURCE},
      {
        sources: ['popup.js'],
        injected: [{literal: 'src/content.js', open: true}]
      }
    )

    expect(shipped).toEqual(['action/src/content.js', 'src/content.js'])
  })

  it('ships no package, output, dot folder or public file, and no missing one', async () => {
    const names = [
      'node_modules/pkg/index.js',
      'dist/chrome/old.js',
      '.hidden/secret.js',
      'public/kept.js',
      'nothing.js',
      'real.css'
    ]
    const source = `${HELPER}\nconst names = ${JSON.stringify(names)}`
    const dir = createTempProject({
      'popup.js': source,
      'node_modules/pkg/index.js': '1',
      'dist/chrome/old.js': '1',
      '.hidden/secret.js': '1',
      'public/kept.js': '1',
      'real.css': 'body {}'
    })

    const {shipped, compilation} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: source},
      {
        sources: ['popup.js'],
        injected: names.map((literal) => ({literal, open: true}))
      }
    )

    expect(shipped).toEqual(['action/real.css', 'real.css'])
    expect(compilation.warnings).toEqual([])
  })

  it('ships nothing for a path the build already emits there', async () => {
    const dir = createTempProject({
      'popup.js': `${HELPER}\ninject(1, "scripts/hook.js")`,
      'scripts/hook.js': 'source'
    })

    const {shipped, textOf} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: 'boot()', 'scripts/hook.js': 'built'},
      {
        sources: ['popup.js'],
        injected: [{literal: 'scripts/hook.js', open: true}]
      }
    )

    expect(shipped).toEqual([])
    expect(textOf('scripts/hook.js')).toBe('built')
  })

  it('ships nothing when every call of the script names its files', async () => {
    const source = `${inject('content.js')}\nconst other = "src/other.js"`
    const dir = createTempProject({
      'popup.js': source,
      'content.js': '1',
      'src/other.js': '2'
    })

    const {shipped} = await runTrace(
      dir,
      {[POPUP_SCRIPT]: source},
      {browser: 'chrome', sources: ['popup.js']}
    )

    expect(shipped).toEqual(['content.js'])
  })
})
