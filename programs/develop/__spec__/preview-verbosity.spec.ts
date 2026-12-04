import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {extensionPreview} from '../command-preview'
import {writeProjectFiles} from './helpers/extension-project'

const store = vi.hoisted(() => ({fetch: vi.fn()}))

vi.mock('extension-from-store', () => ({fetchExtensionFromStore: store.fetch}))

const created: string[] = []
let out: string[]
let err: string[]

const MANIFEST = JSON.stringify({
  manifest_version: 3,
  name: 'previewed-build',
  version: '1.0.0'
})

// A build folder under a project that is left alone, which preview says in
// one notice on stdout before it reports the session.
function builtFolder(): string {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-preview-verbosity-'))
  )
  created.push(root)

  writeProjectFiles(root, {
    'package.json': '{"name":"repo","private":true}',
    'dist/chrome/manifest.json': MANIFEST
  })

  return path.join(root, 'dist', 'chrome')
}

async function preview(level?: string) {
  vi.stubEnv('EXTENSION_VERBOSITY', level)

  const build = builtFolder()

  await extensionPreview(build, {browser: 'chrome', noBrowser: true})

  return JSON.parse(
    fs.readFileSync(
      path.join(build, 'dist', 'extension-js', 'chrome', 'ready.json'),
      'utf-8'
    )
  )
}

beforeEach(() => {
  out = []
  err = []
  vi.stubEnv('EXTENSION_VERBOSITY_HOLDS', undefined)
  vi.stubEnv('EXTENSION_OUTPUT', undefined)
  vi.stubEnv('EXTENSION_CLI_CARD_KEYS', undefined)

  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    out.push(parts.join(' '))
  })

  for (const channel of ['warn', 'error'] as const) {
    vi.spyOn(console, channel).mockImplementation((...parts: unknown[]) => {
      err.push(parts.join(' '))
    })
  }

  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    err.push(String(chunk))

    return true
  })
})

afterEach(() => {
  store.fetch.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.resetModules()

  for (const dir of created.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

describe('what a preview with no browser prints at each level', () => {
  it('prints its session lines with no level asked for', async () => {
    const ready = await preview()

    expect(out.join('\n')).toContain('Using chrome/ as the project root.')
    expect(ready.status).toBe('ready')
  })

  it.each([
    'silent',
    'error',
    'warn'
  ])('prints nothing at %s and still writes a complete ready.json', async (level) => {
    const ready = await preview(level)

    expect({out, err}).toEqual({out: [], err: []})
    expect(ready).toMatchObject({status: 'ready', command: 'preview'})

    const unfiltered = await preview('info')

    expect(Object.keys(ready).sort()).toEqual(Object.keys(unfiltered).sort())
  })

  it('reads its level from commands.preview and lets a flag win', async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-preview-verbosity-'))
    )
    created.push(root)

    writeProjectFiles(root, {
      'package.json': '{"name":"app","private":true}',
      'manifest.json': MANIFEST,
      'extension.config.js':
        "module.exports = {commands: {preview: {verbosity: 'silent'}}}\n"
    })

    await extensionPreview(root, {browser: 'chrome', noBrowser: true})

    expect({out, err}).toEqual({out: [], err: []})

    vi.stubEnv('EXTENSION_VERBOSITY', 'info')
    vi.stubEnv('EXTENSION_VERBOSITY_HOLDS', undefined)
    await extensionPreview(root, {browser: 'chrome', noBrowser: true})

    expect(out.length).toBeGreaterThan(0)
  })
})
