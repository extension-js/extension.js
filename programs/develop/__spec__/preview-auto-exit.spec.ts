import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {PreviewBrowserSession} from '../command-preview'
import {trackTempFolders} from './helpers/temp-folders'

// EXTENSION_AUTO_EXIT_MS on the commands that run a build and compile none:
// the countdown dev keeps, closing the browser through the launcher's stop.
const tempFolder = trackTempFolders()

const AUTO_EXIT_MS = 120
const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')

let extensionPreview: typeof import('../command-preview').extensionPreview
let log: ReturnType<typeof vi.spyOn>
let exit: ReturnType<typeof vi.spyOn>

const printed = () =>
  stripAnsi(
    log.mock.calls
      .map((call: unknown[]) => call.map(String).join(' '))
      .join('\n')
  )
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(async () => {
  // The countdown is one per process, so each case gets a process of its own.
  vi.resetModules()
  vi.stubEnv('EXTENSION_AUTO_EXIT_MS', undefined)
  vi.stubEnv('EXTENSION_FORCE_KILL_MS', undefined)
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
  ;({extensionPreview} = await import('../command-preview'))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function builtProject(browser = 'chromium') {
  const root = fs.realpathSync(tempFolder('extjs-preview-auto-exit-'))
  const dist = path.join(root, 'dist', browser)

  fs.mkdirSync(dist, {recursive: true})
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({private: true, name: 'auto-exit', version: '0.0.0'})
  )

  const manifest = JSON.stringify({
    manifest_version: 3,
    name: 'auto-exit',
    version: '1.0.0'
  })

  fs.writeFileSync(path.join(root, 'manifest.json'), manifest)
  fs.writeFileSync(path.join(dist, 'manifest.json'), manifest)

  return root
}

// A browser that closes when it is asked to, as the real launcher's does.
function openBrowser(closes = true) {
  let close: () => void = () => {}

  const ended = new Promise<void>((resolve) => {
    close = resolve
  })

  const stop = vi.fn(() => {
    if (closes) close()
  })

  const session: PreviewBrowserSession = {ended, stop}

  return {session, stop, close}
}

describe.each([
  'preview',
  'start'
] as const)('EXTENSION_AUTO_EXIT_MS on %s', (command) => {
  const run = (
    root: string,
    launcher: () => Promise<PreviewBrowserSession | undefined>,
    options: Record<string, unknown> = {}
  ) =>
    extensionPreview(
      root,
      {browser: 'chromium', metadataCommand: command, ...options} as never,
      launcher
    )

  it('stops the browser it launched once the wait is over', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))

    const browser = openBrowser()

    await run(builtProject(), async () => browser.session)

    expect(printed()).toContain('Auto-exit is enabled.')
    expect(printed()).toContain(`exits after ${AUTO_EXIT_MS} ms`)
    expect(browser.stop).not.toHaveBeenCalled()

    await wait(AUTO_EXIT_MS + 80)

    expect(printed()).toContain(`Auto-exit triggered after ${AUTO_EXIT_MS} ms.`)
    expect(browser.stop).toHaveBeenCalledTimes(1)
    // The launcher's stop owns the exit, so this side forces none.
    expect(exit).not.toHaveBeenCalled()
  })

  it('runs until a signal when the variable is not set', async () => {
    const browser = openBrowser()

    await run(builtProject(), async () => browser.session)
    await wait(AUTO_EXIT_MS + 80)

    expect(printed()).not.toContain('Auto-exit')
    expect(browser.stop).not.toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()
  })

  it('stops a browser that came up after the wait was over', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))

    const browser = openBrowser()

    await run(builtProject(), async () => {
      await wait(AUTO_EXIT_MS + 80)

      expect(browser.stop).not.toHaveBeenCalled()

      return browser.session
    })

    expect(browser.stop).toHaveBeenCalledTimes(1)
  })

  it('exits 0 for a launcher that has no stop of its own', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))
    // The stubbed exit ends nothing, so the backstop is let fire in here.
    vi.stubEnv('EXTENSION_FORCE_KILL_MS', String(AUTO_EXIT_MS + 40))

    await run(builtProject(), async () => undefined)
    await wait(AUTO_EXIT_MS + 120)

    expect(exit.mock.calls[0]).toEqual([0])
  })

  it('exits 1 at EXTENSION_FORCE_KILL_MS when the stop never ends', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))
    vi.stubEnv('EXTENSION_FORCE_KILL_MS', String(AUTO_EXIT_MS + 100))

    const browser = openBrowser(false)

    await run(builtProject(), async () => browser.session)
    await wait(AUTO_EXIT_MS + 180)

    expect(browser.stop).toHaveBeenCalledTimes(1)
    expect(printed()).toContain(`didn't exit within ${AUTO_EXIT_MS + 100} ms`)
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('drops the backstop once the browser has closed', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))
    vi.stubEnv('EXTENSION_FORCE_KILL_MS', String(AUTO_EXIT_MS + 100))

    const browser = openBrowser()

    await run(builtProject(), async () => browser.session)
    await wait(AUTO_EXIT_MS + 180)

    expect(browser.stop).toHaveBeenCalledTimes(1)
    expect(exit).not.toHaveBeenCalled()
  })

  it('keeps one countdown for every browser of the command', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))

    const root = builtProject()
    const first = openBrowser()
    const second = openBrowser()

    await run(root, async () => first.session)
    await run(root, async () => second.session)

    expect(printed().split('Auto-exit is enabled.')).toHaveLength(2)

    await wait(AUTO_EXIT_MS + 80)

    expect(first.stop).toHaveBeenCalledTimes(1)
    expect(second.stop).toHaveBeenCalledTimes(1)
  })

  it('arms nothing with --no-browser, which ends without help', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))

    await extensionPreview(builtProject(), {
      browser: 'chromium',
      metadataCommand: command,
      noBrowser: true
    } as never)

    await wait(AUTO_EXIT_MS + 80)

    expect(printed()).not.toContain('Auto-exit')
    expect(exit).not.toHaveBeenCalled()
  })

  it('arms nothing for a launch that failed', async () => {
    vi.stubEnv('EXTENSION_AUTO_EXIT_MS', String(AUTO_EXIT_MS))

    await expect(
      run(builtProject(), async () => {
        throw new Error('the browser never started')
      })
    ).rejects.toThrow('the browser never started')

    await wait(AUTO_EXIT_MS + 80)

    expect(printed()).not.toContain('Auto-exit triggered')
    expect(exit).not.toHaveBeenCalled()
  })
})
