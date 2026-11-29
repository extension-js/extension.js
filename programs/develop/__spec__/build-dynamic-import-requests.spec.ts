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

    return {text: printed.join('\n'), errors: summary.errors_count}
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

  it('names the imports that were not shipped, for a package file', async () => {
    const root = project({
      'node_modules/workerpkg/package.json': JSON.stringify({
        name: 'workerpkg',
        version: '1.0.0',
        type: 'module',
        exports: {'./worker': './dist/worker.js'}
      }),
      'node_modules/workerpkg/dist/worker.js': WORKER,
      'node_modules/workerpkg/dist/const.js': 'export const NAME = "w"\n',
      'node_modules/workerpkg/dist/errors.js': 'export {}\n',
      'background.js':
        'import url from "workerpkg/worker?url"\nnew Worker(url, {type: "module"})\n'
    })
    const result = await build(root)
    const [shipped] = fs
      .readdirSync(path.join(root, 'dist', 'chrome', 'assets'))
      .filter((file) => file.startsWith('worker.'))

    expect(result.errors).toBe(0)
    expect(result.text).toContain(
      `Runtime-risk: assets/${shipped} was imported with ?url, which ships that one file as it is. It imports './const.js', './errors.js', and those files aren't in the output.`
    )

    expect(result.text).toContain('NOT FOUND assets/const.js')
    expect(result.text).toContain('NOT FOUND assets/errors.js')
    expect(result.text).toContain(
      "new Worker(new URL('<file>', import.meta.url), {type: 'module'})"
    )
  }, 120_000)

  it('names the one import of a project file', async () => {
    const root = project({
      'vendor/helper.js':
        'import {n} from "./dep.js"\nexport const go = () => n\n',
      'vendor/dep.js': 'export const n = 1\n',
      'background.js':
        'import url from "./vendor/helper.js?url"\nconsole.log(url)\n'
    })
    const result = await build(root)

    expect(result.text).toContain(
      "It imports './dep.js', and that file isn't in the output."
    )
  }, 120_000)

  it('says nothing of a module that imports nothing beside it', async () => {
    const root = project({
      'vendor/alone.js': 'import "some-package"\nexport const go = () => 1\n',
      'background.js':
        'import url from "./vendor/alone.js?url"\nconsole.log(url)\n'
    })
    const result = await build(root)

    expect(result.text).not.toContain('was imported with ?url')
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
