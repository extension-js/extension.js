import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {buildBrowserLaunchRequest} from '../../browsers-lib/runtime-options'
import {createFirefoxContext} from '../../run-firefox/firefox-context'
import {FirefoxLaunchPlugin} from '../../run-firefox/firefox-launch'
import {type FakeFirefox, fakeFirefox} from '../fake-browser'
import {onFakeClock} from '../fake-clock'

const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')

const REASON =
  'Could not install add-on: Error: background.service_worker is currently disabled. Add background.scripts.'

// A project that keeps a second extension of its own under extensions/,
// which Firefox is handed raw, beside the project's built add-on.
describe('a companion extension Firefox refuses', () => {
  let fake: FakeFirefox
  let printed: Array<{stream: 'log' | 'error' | 'warn'; text: string}>
  let asked: string[]

  beforeEach(() => {
    printed = []
    asked = []

    for (const stream of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, stream).mockImplementation((...parts: unknown[]) => {
        printed.push({stream, text: stripAnsi(parts.map(String).join(' '))})
      })
    }
  })

  afterEach(async () => {
    await fake.close()
    vi.restoreAllMocks()
  })

  const said = (stream: 'log' | 'error' | 'warn') =>
    printed.filter((line) => line.stream === stream).map((line) => line.text)

  const companionAt = (...segments: string[]) => {
    const dir = path.join(fake.project.project, ...segments)
    fs.mkdirSync(dir, {recursive: true})
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({manifest_version: 3, name: 'Organize', version: '1.0.0'})
    )

    return dir
  }

  const start = async (input: {
    mode: 'development' | 'production'
    companion: string[]
    refuses: 'companion' | 'project' | 'neither'
  }) => {
    fake = await fakeFirefox({})

    const companion = companionAt(...input.companion)
    const refused =
      input.refuses === 'neither'
        ? undefined
        : input.refuses === 'companion'
          ? companion
          : fake.project.out

    fake.answer('installTemporaryAddon', (packet) => {
      asked.push(String(packet.addonPath))

      return packet.addonPath === refused
        ? {from: 'addons1', error: 'addonInstallFailed', message: REASON}
        : {from: 'addons1', addon: {id: 'fake-guest@extension.js'}}
    })

    fake.project.writeReady({
      command: input.mode === 'development' ? 'dev' : 'preview',
      status: 'starting',
      runId: 'run-1'
    })

    const host = {
      browser: 'firefox',
      extension: [companion, fake.project.out],
      geckoBinary: fake.project.plantBinary()
    }
    const plugin = new FirefoxLaunchPlugin(
      host as never,
      createFirefoxContext(),
      fake.deps
    )

    return {
      companion,
      launch: () =>
        plugin.runOnce(
          fake.project.compilation(input.mode) as never,
          buildBrowserLaunchRequest(host as never, input.mode) as never
        )
    }
  }

  it('keeps the dev session and loads the project add-on after the refusal', async () => {
    const {companion, launch} = await start({
      mode: 'development',
      companion: ['extensions', 'organize'],
      refuses: 'companion'
    })

    await onFakeClock(launch)

    expect(asked).toEqual([companion, fake.project.out])
    expect(said('error')).toEqual([])
    expect(fake.terminated).toEqual([])
    expect(fake.project.readReady().status).not.toBe('error')
    expect(fake.project.readReady().code).toBeUndefined()
    expect(fake.project.readReady().extensionLoadRefusedReason).toBeUndefined()
  })

  it('warns once, with the folder of the companion and the reason the browser gave', async () => {
    const {launch} = await start({
      mode: 'development',
      companion: ['extensions', 'organize'],
      refuses: 'companion'
    })

    await onFakeClock(launch)

    const warnings = said('warn').filter((text) => /companion/.test(text))

    expect(warnings).toHaveLength(1)
    expect(warnings[0].split('\n')).toEqual([
      expect.stringMatching(
        /Firefox refused to load a companion extension from the extensions\/ folder, so this session runs without it\.$/
      ),
      'PATH extensions/organize',
      `REASON ${REASON}`,
      'Fix the companion, or set extensions: [] in extension.config.js to load none.'
    ])

    expect(warnings[0]).not.toContain(fake.project.out)
    expect(printed.map((line) => line.text).join('\n')).not.toContain(
      `refused to load the extension at ${fake.project.out}`
    )
  })

  it('takes the refused companion off the list of what the session loaded', async () => {
    const {companion, launch} = await start({
      mode: 'development',
      companion: ['extensions', 'organize'],
      refuses: 'companion'
    })

    await onFakeClock(launch)

    const managed = fake.project.readReady().managedExtensions as
      | Array<{path: string}>
      | undefined

    expect((managed ?? []).map((each) => each.path)).not.toContain(companion)
  })

  it('names the project add-on on the session card, not the companion', async () => {
    const {launch} = await start({
      mode: 'development',
      companion: ['extensions', 'organize'],
      refuses: 'neither'
    })

    await onFakeClock(launch)

    // The companion comes first in the load order and loads here too.
    expect(said('log').join('\n')).toContain('fake guest')
    expect(said('log').join('\n')).not.toContain('Organize')
  })

  it('does not end a run-only launch', async () => {
    const {launch} = await start({
      mode: 'production',
      companion: ['extensions', 'organize'],
      refuses: 'companion'
    })

    await onFakeClock(launch)

    expect(said('error')).toEqual([])
    expect(fake.terminated).toEqual([])
    expect(fake.project.readReady().status).not.toBe('error')
    expect(
      said('warn').filter((text) => text.includes('PATH extensions/organize'))
    ).toHaveLength(1)
  })

  it('names a companion from another folder without calling it the extensions/ folder', async () => {
    const {launch} = await start({
      mode: 'development',
      companion: ['tools', 'helper'],
      refuses: 'companion'
    })

    await onFakeClock(launch)

    const warning = said('warn').find((text) => /companion/.test(text)) ?? ''

    expect(warning.split('\n')).toEqual([
      expect.stringMatching(
        /Firefox refused to load a companion extension, so this session runs without it\.$/
      ),
      'PATH tools/helper',
      `REASON ${REASON}`
    ])
  })

  it('still blames the build when the project add-on is the one refused', async () => {
    const {launch} = await start({
      mode: 'development',
      companion: ['extensions', 'organize'],
      refuses: 'project'
    })

    await onFakeClock(launch)

    expect(said('warn').filter((text) => /companion/.test(text))).toEqual([])
    expect(said('error')).toHaveLength(1)
    expect(said('error')[0].split('\n').slice(0, 3)).toEqual([
      expect.stringMatching(
        /The browser refused to load this add-on, so it isn't running\.$/
      ),
      `PATH ${fake.project.out}`,
      `REASON ${REASON}`
    ])

    expect(fake.project.readReady()).toMatchObject({
      status: 'error',
      code: 'extension_load_refused',
      message: expect.stringContaining(
        `refused to load the extension at ${fake.project.out}: ${REASON}`
      )
    })
  })
})
