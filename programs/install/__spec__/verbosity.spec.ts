import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {extensionUninstall} from '../module'

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-install-level-'))

afterAll(() => {
  fs.rmSync(scratch, {recursive: true, force: true})
})

function never(): never {
  throw new Error('this case must not ask the system for Edge')
}

let cacheRoot = ''
let out: string[] = []
let err: string[] = []

function plantTree(browser: string): string {
  const build = path.join(cacheRoot, browser, 'linux-152.0.9999.1')
  fs.mkdirSync(build, {recursive: true})
  fs.writeFileSync(path.join(build, 'browser-stub'), 'stub')

  return path.join(cacheRoot, browser)
}

// One tree that is there and one that is not, so the run reports both.
async function uninstall(level?: string) {
  vi.stubEnv('EXTENSION_VERBOSITY', level)

  const installed = plantTree('chrome')
  const results = await extensionUninstall({
    env: {EXT_BROWSERS_CACHE_DIR: cacheRoot},
    platform: 'darwin',
    systemEdge: {exists: () => false, lookup: never, registry: never},
    browser: 'chrome,firefox'
  })

  return {results, installed}
}

beforeEach(() => {
  cacheRoot = fs.mkdtempSync(path.join(scratch, 'cache-'))
  out = []
  err = []
  vi.stubEnv('EXT_BROWSERS_CACHE_DIR', path.join(scratch, 'guard-cache'))
  vi.stubEnv('EXTENSION_OUTPUT', '')
  vi.stubEnv('EXTENSION_VERBOSITY_HOLDS', undefined)

  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    out.push(parts.join(' '))
  })

  for (const channel of ['warn', 'error'] as const) {
    vi.spyOn(console, channel).mockImplementation((...parts: unknown[]) => {
      err.push(parts.join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('what removing a managed browser prints at each level', () => {
  it('prints its progress with no level asked for', async () => {
    const {installed} = await uninstall()

    expect(out.length).toBeGreaterThan(1)
    expect(out.join('\n')).toContain(installed)
    expect(fs.existsSync(installed)).toBe(false)
  })

  it.each([
    'silent',
    'error',
    'warn'
  ])('prints nothing at %s and returns the same rows', async (level) => {
    const {results, installed} = await uninstall(level)

    expect({out, err}).toEqual({out: [], err: []})
    expect(fs.existsSync(installed)).toBe(false)
    expect(results).toMatchObject([
      {browser: 'chrome', removed: true, outcome: 'removed'},
      {browser: 'firefox', removed: false, outcome: 'absent'}
    ])
  })

  it('still rejects with its message at silent', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'silent')

    await expect(
      extensionUninstall({
        env: {EXT_BROWSERS_CACHE_DIR: cacheRoot},
        platform: 'darwin',
        systemEdge: {exists: () => false, lookup: never, registry: never},
        browser: 'brave'
      })
    ).rejects.toThrow(/brave cannot be installed by Extension\.js/)
  })
})
