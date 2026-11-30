import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it, vi} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function project(files: Record<string, string>) {
  const root = fs.realpathSync(tempFolder('extjs-dynamic-import-'))

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'dynamic-import',
      version: '0.0.0',
      type: 'module'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'dynamic-import',
      version: '1.0.0',
      background: {service_worker: 'background.js', type: 'module'}
    }),
    ...files
  })

  return root
}

async function build(root: string) {
  const printed: string[] = []
  const spies = (['log', 'error', 'warn', 'info'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.join(' '))
    })
  )

  try {
    const summary = await buildProject(root, {
      silent: undefined,
      mode: 'production'
    })

    return {
      text: printed.join('\n'),
      errors: summary.errors_count,
      stopped: false
    }
  } catch {
    // A build with errors throws, after it printed them.
    return {text: printed.join('\n'), errors: 0, stopped: true}
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

const worker = (root: string) =>
  fs.readFileSync(
    path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'),
    'utf8'
  )

describe('an import() whose request is not one string', () => {
  it('stays native when the request has no string in it', async () => {
    const root = project({
      'background.js':
        'export const load = (url) => import(url)\nglobalThis.load = load\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(result.text).not.toContain('Critical dependency')
    expect(worker(root)).toMatch(/import\(\w+\)/)
    expect(worker(root)).not.toContain('Cannot find module')
  }, 120_000)

  it('stays native inside a package that marks it for Vite', async () => {
    const root = project({
      'node_modules/vitepkg/package.json': JSON.stringify({
        name: 'vitepkg',
        version: '1.0.0',
        type: 'module',
        exports: {'.': './index.js'}
      }),
      'node_modules/vitepkg/index.js':
        'export const load = async (_coreURL) => (await import(/* @vite-ignore */ _coreURL)).default\n',
      'background.js': 'import {load} from "vitepkg"\nglobalThis.load = load\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(worker(root)).toMatch(/import\(\w+\)/)
    expect(worker(root)).not.toContain('Cannot find module')
  }, 120_000)

  it('carries the modules a folder request names inside the worker file', async () => {
    const root = project({
      'pages/one.js': 'export default "PAGE_ONE_MARK"\n',
      'background.js':
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the source under test is a template
        'export const load = (name) => import(`./pages/${name}.js`)\nglobalThis.load = load\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(worker(root)).toContain('PAGE_ONE_MARK')
    expect(
      fs
        .readdirSync(path.join(root, 'dist', 'chrome'), {recursive: true})
        .filter((file) => String(file).endsWith('.js'))
    ).toEqual([path.join('background', 'service_worker.js')])
  }, 120_000)
})

describe('a new URL() whose request is known only at run time', () => {
  it('builds the URL at run time and warns of nothing', async () => {
    const root = project({
      'background.js':
        'globalThis.locate = (u) => new URL(u, import.meta.url).href\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(result.text).not.toContain('Critical dependency')
    expect(worker(root)).toMatch(/return new URL\(\w+,/)
    expect(worker(root)).not.toContain('Cannot find module')
  }, 120_000)

  it('does the same inside a package that starts a worker from it', async () => {
    const root = project({
      'node_modules/workerpkg/package.json': JSON.stringify({
        name: 'workerpkg',
        version: '1.0.0',
        type: 'module',
        exports: {'.': './index.js'}
      }),
      'node_modules/workerpkg/index.js':
        'export const start = (classWorkerURL) => new Worker(new URL(classWorkerURL, import.meta.url), {type: "module"})\n',
      'background.js':
        'import {start} from "workerpkg"\nglobalThis.start = start\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(worker(root)).toMatch(/return new URL\(\w+,/)
    expect(worker(root)).not.toContain('Cannot find module')
  }, 120_000)

  it('leaves a require() of a name known only at run time throwing', async () => {
    const root = project({
      'optional.cjs':
        'module.exports = (name) => { try { return require(name) } catch { return null } }\n',
      'background.js':
        'import optional from "./optional.cjs"\nglobalThis.optional = optional\nglobalThis.locate = (u) => new URL(u, import.meta.url).href\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(worker(root)).toMatch(/return new URL\(\w+,/)
    expect(worker(root)).toContain('Cannot find module')
  }, 120_000)
})

const FALLBACK =
  'export const wasm = () => fetch(new URL("core.wasm", import.meta.url))\n'

describe('a file shipped through ?url that reads a sibling at run time', () => {
  it('says nothing when the file is a package own', async () => {
    const root = project({
      'node_modules/corepkg/package.json': JSON.stringify({
        name: 'corepkg',
        version: '1.0.0',
        type: 'module',
        exports: {'.': './core.js'}
      }),
      'node_modules/corepkg/core.js': FALLBACK,
      'background.js': 'import core from "corepkg?url"\nconsole.log(core)\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(result.text).not.toContain("loads 'core.wasm' at runtime")
  }, 120_000)

  it('still reports it when the file is the project own', async () => {
    const root = project({
      'vendor/core.js': FALLBACK,
      'background.js':
        'import core from "./vendor/core.js?url"\nconsole.log(core)\n'
    })
    const result = await build(root)

    expect(result.text).toContain("loads 'core.wasm' at runtime")
  }, 120_000)
})

describe('a module shipped through ?url that imports files beside it', () => {
  const WORKER =
    'import {NAME} from "./const.js"\nimport "./errors.js"\nself.postMessage(NAME)\n'
  const assets = (root: string) =>
    fs.readdirSync(path.join(root, 'dist', 'chrome', 'assets')).sort()
  const asset = (root: string, name: string) =>
    fs.readFileSync(path.join(root, 'dist', 'chrome', 'assets', name), 'utf8')
  const packageJson = JSON.stringify({
    name: 'workerpkg',
    version: '1.0.0',
    type: 'module',
    exports: {'./worker': './dist/worker.js'}
  })

  it('ships what a package worker imports, and what those import', async () => {
    const root = project({
      'node_modules/workerpkg/package.json': packageJson,
      'node_modules/workerpkg/dist/worker.js': WORKER,
      'node_modules/workerpkg/dist/const.js':
        'export {NAME} from "./deep/name.js"\n',
      'node_modules/workerpkg/dist/deep/name.js': 'export const NAME = "w"\n',
      'node_modules/workerpkg/dist/errors.js': 'export {}\n',
      'background.js':
        'import url from "workerpkg/worker?url"\nnew Worker(url, {type: "module"})\n'
    })
    const result = await build(root)

    expect(result.errors).toBe(0)
    expect(result.text).not.toContain('ships as it is')
    expect(assets(root).filter((name) => !name.startsWith('worker.'))).toEqual([
      'const.js',
      'deep',
      'errors.js'
    ])

    expect(asset(root, 'const.js')).toBe(
      'export {NAME} from "./deep/name.js"\n'
    )

    expect(asset(root, 'deep/name.js')).toBe('export const NAME = "w"\n')
  }, 120_000)

  it('ships the one import of a project file', async () => {
    const root = project({
      'vendor/helper.js':
        'import {n} from "./dep.js"\nexport const go = () => n\n',
      'vendor/dep.js': 'export const n = 1\n',
      'background.js':
        'import url from "./vendor/helper.js?url"\nconsole.log(url)\n'
    })
    const result = await build(root)

    expect(result.text).not.toContain('ships as it is')
    expect(asset(root, 'dep.js')).toBe('export const n = 1\n')
  }, 120_000)

  it('leaves an import made in a call alone, as a fallback may never run', async () => {
    const root = project({
      'vendor/threaded.js':
        'export const load = (url) => url ? import(url) : import("./core.js")\n',
      'vendor/core.js': 'export default 1\n',
      'background.js':
        'import url from "./vendor/threaded.js?url"\nconsole.log(url)\n'
    })
    const result = await build(root)

    expect(result.text).not.toContain('ships as it is')
    expect(assets(root)).not.toContain('core.js')
  }, 120_000)

  it('warns when an import is not on disk, with the path it looked at', async () => {
    const root = project({
      'vendor/helper.js':
        'import {n} from "./gone.js"\nexport const go = () => n\n',
      'background.js':
        'import url from "./vendor/helper.js?url"\nconsole.log(url)\n'
    })
    const result = await build(root)
    const [shipped] = assets(root).filter((name) => name.startsWith('helper.'))

    expect(result.errors).toBe(0)
    expect(result.text).toContain(
      `Runtime-risk: assets/${shipped} ships as it is, from a ?url import or a new URL(). The build ships what it imports beside it, and could not for one import:`
    )

    expect(result.text).toContain(
      `'./gone.js' is not on disk. NOT FOUND ${path.join(fs.realpathSync(root), 'vendor', 'gone.js')}`
    )

    expect(result.text).toContain("chrome.runtime.getURL('vendor/helper.js')")
  }, 120_000)

  it('warns when an import climbs above the extension root', async () => {
    const root = project({
      'vendor/helper.js':
        'import {n} from "../../up.js"\nexport const go = () => n\n',
      'up.js': 'export const n = 1\n',
      'background.js':
        'import url from "./vendor/helper.js?url"\nconsole.log(url)\n'
    })
    const result = await build(root)

    expect(result.text).toContain(
      "'../../up.js' points above the extension's root, where no file ships."
    )
  }, 120_000)

  it('stops the build when two modules need different files of one name', async () => {
    const root = project({
      'one/a.js': 'import "./const.js"\nexport const a = 1\n',
      'one/const.js': 'export const ONE = 1\n',
      'two/b.js': 'import "./const.js"\nexport const b = 2\n',
      'two/const.js': 'export const TWO = 2\n',
      'background.js':
        'import a from "./one/a.js?url"\nimport b from "./two/b.js?url"\nconsole.log(a, b)\n'
    })
    const result = await build(root)

    expect(result.stopped).toBe(true)
    expect(result.text).toContain(
      "'./const.js' would ship as assets/const.js, which holds"
    )

    expect(result.text).toContain(
      "One of the two modules would run the other's file, so the build stops here."
    )
  }, 120_000)

  it('stops it too when the two modules have the same bytes and ship as one', async () => {
    const same = 'import {N} from "./const.js"\nself.postMessage(N)\n'
    const root = project({
      'one/w.js': same,
      'one/const.js': 'export const N = "one"\n',
      'two/w.js': same,
      'two/const.js': 'export const N = "two"\n',
      'background.js':
        'import a from "./one/w.js?url"\nimport b from "./two/w.js?url"\nconsole.log(a, b)\n'
    })
    const result = await build(root)

    expect(result.stopped).toBe(true)
    expect(result.text).toContain(
      "'./const.js' would ship as assets/const.js, which holds"
    )

    fs.writeFileSync(
      path.join(root, 'two/const.js'),
      'export const N = "one"\n'
    )

    await build(root)
    const [shipped] = assets(root).filter((name) => name.startsWith('w.'))

    expect(result.text).toContain(`assets/${shipped} ships as it is, from`)
  }, 120_000)

  it('ships one copy when two modules import the same bytes under one name', async () => {
    const root = project({
      'one/a.js': 'import "./const.js"\nexport const a = 1\n',
      'one/const.js': 'export const SAME = 1\n',
      'two/b.js': 'import "./const.js"\nexport const b = 2\n',
      'two/const.js': 'export const SAME = 1\n',
      'background.js':
        'import a from "./one/a.js?url"\nimport b from "./two/b.js?url"\nconsole.log(a, b)\n'
    })
    const result = await build(root)

    expect(result.stopped).toBe(false)
    expect(result.text).not.toContain('ships as it is')
    expect(asset(root, 'const.js')).toBe('export const SAME = 1\n')
  }, 120_000)

  it('ships them for a module named in new URL() too', async () => {
    const root = project({
      'node_modules/workerpkg/package.json': packageJson,
      'node_modules/workerpkg/dist/worker.js': WORKER,
      'node_modules/workerpkg/dist/const.js': 'export const NAME = "w"\n',
      'node_modules/workerpkg/dist/errors.js': 'export {}\n',
      'background.js':
        'globalThis.url = new URL("workerpkg/worker", import.meta.url).href\n'
    })
    const result = await build(root)

    expect(result.text).not.toContain('ships as it is')
    expect(assets(root)).toEqual(
      expect.arrayContaining(['const.js', 'errors.js'])
    )
  }, 120_000)

  it('says nothing of a module that imports nothing beside it', async () => {
    const root = project({
      'vendor/alone.js': 'import "some-package"\nexport const go = () => 1\n',
      'background.js':
        'import url from "./vendor/alone.js?url"\nconsole.log(url)\n'
    })
    const result = await build(root)

    expect(result.text).not.toContain('ships as it is')
  }, 120_000)
})

describe('a warning about a file shipped under a content hash', () => {
  it('names the file as the output holds it', async () => {
    const root = project({
      'vendor/core.js': FALLBACK,
      'background.js':
        'import core from "./vendor/core.js?url"\nconsole.log(core)\n'
    })
    const result = await build(root)
    const [shipped] = fs
      .readdirSync(path.join(root, 'dist', 'chrome', 'assets'))
      .filter((file) => file.startsWith('core.'))
    const named = /assets\/core\.[0-9a-f]+\.js/g

    expect([...new Set(result.text.match(named))]).toEqual([
      `assets/${shipped}`
    ])
  }, 120_000)
})
