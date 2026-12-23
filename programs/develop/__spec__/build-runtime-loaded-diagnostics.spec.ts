import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A file the extension loads at run time is compiled apart from the manifest
// entries, and what that compile reports has to read like any other report.
const tempFolder = trackTempFolders()
const COLOR_KEYS = ['NO_COLOR', 'FORCE_COLOR'] as const
const savedColors: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const key of COLOR_KEYS) {
    savedColors[key] = process.env[key]
    delete process.env[key]
  }

  process.env.NO_COLOR = '1'
})

afterEach(() => {
  for (const key of COLOR_KEYS) {
    if (savedColors[key] === undefined) delete process.env[key]
    else process.env[key] = savedColors[key]
  }
})

function project(files: Record<string, string>) {
  const root = tempFolder('extjs-runtime-loaded-diagnostics-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'runtime-loaded-diagnostics',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'runtime-loaded-diagnostics',
      version: '1.0.0',
      permissions: ['activeTab', 'scripting'],
      background: {service_worker: 'background.js'},
      action: {default_title: 'Run'}
    }),
    'background.js':
      "chrome.action.onClicked.addListener((tab) => {\n  chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['launcher.js']})\n})\n",
    ...files
  })

  return root
}

async function build(root: string) {
  const printed: string[] = []

  const capture = (...args: unknown[]) => {
    printed.push(args.map(String).join(' '))
  }

  const spies = (['log', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(capture)
  )
  let failed = false

  try {
    await buildProject(root, {silent: false, mode: 'production'})
  } catch {
    failed = true
  } finally {
    for (const spy of spies) spy.mockRestore()
  }

  return {failed, raw: printed.join('\n')}
}

describe('a file loaded at run time', () => {
  it('names the file whose import cannot be resolved', async () => {
    const root = project({
      'launcher.js': "import {open} from './components/modal.js'\nopen()\n",
      'components/modal.js':
        "// one\n// two\nimport {useForm} from 'a-package-nobody-installed'\nexport function open() { return useForm() }\n"
    })

    const result = await build(root)

    expect(result.failed).toBe(true)
    expect(result.raw).toContain('Build error in ./components/modal.js.')
    expect(result.raw).toContain("Can't resolve 'a-package-nobody-installed'")
    expect(result.raw).not.toMatch(/Build error in \d+:\d+/)
    // The copy is drawn once, with one glyph.
    expect(result.raw).not.toMatch(/×\s+×/)
  }, 180_000)

  it('stays quiet about a dependency the manifest entries stay quiet about', async () => {
    const root = project({
      'node_modules/dynamic-pkg/package.json': JSON.stringify({
        name: 'dynamic-pkg',
        version: '1.0.0',
        type: 'module',
        main: 'index.js'
      }),
      'node_modules/dynamic-pkg/index.js':
        'const same = (value) => value\nexport const load = (specifier) => import(same(specifier))\n',
      'launcher.js': "import {load} from 'dynamic-pkg'\nconsole.log(load)\n"
    })

    const result = await build(root)

    expect(result.failed).toBe(false)
    expect(result.raw).not.toMatch(/Critical dependency|Dynamic module path/)
    expect(result.raw).not.toContain('env-write-loader')
  }, 180_000)

  it('labels one warning the same way whatever words its source holds', async () => {
    const root = project({
      'lib/a.js':
        '// A browser target comment.\nexport const a = (name) => require(name)\n',
      'lib/b.js':
        'export const b = (name) => {\n  const runtimeName = name\n  return require(runtimeName)\n}\n',
      'lib/c.js': 'export const c = (name) => require(name)\n',
      'launcher.js':
        "import {a} from './lib/a.js'\nimport {b} from './lib/b.js'\nimport {c} from './lib/c.js'\nconsole.log(a, b, c)\n"
    })

    const result = await build(root)
    const heads = result.raw
      .split('\n')
      .filter((line) => /Critical dependency|Dynamic module path/.test(line))

    expect(result.failed).toBe(false)
    expect(heads).toHaveLength(3)

    for (const file of ['./lib/a.js', './lib/b.js', './lib/c.js']) {
      expect(heads.some((head) => head.includes(`(${file})`))).toBe(true)
    }

    expect(result.raw).not.toMatch(
      /(?:Compatibility|Runtime-risk): (?:Critical|Dynamic)/
    )

    expect(result.raw).not.toContain('env-write-loader')
  }, 180_000)
})
