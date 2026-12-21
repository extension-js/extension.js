import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createChromiumContext} from '../../run-chromium/chromium-context'
import {ChromiumLaunchPlugin} from '../../run-chromium/chromium-launch'
import {type FakeChromium, fakeChromium} from '../fake-browser'

const RUN_ONLY = {
  enableCdpPostLaunch: false,
  sessionCommand: 'preview'
} as const
const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')

// A run-only launch reads every folder it is about to load before the
// browser starts, the companions under extensions/ included.
describe('a companion extension a Chromium run-only launch predicts refused', () => {
  let fake: FakeChromium
  let printed: Array<{stream: 'log' | 'error' | 'warn'; text: string}>

  beforeEach(() => {
    printed = []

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

  const start = async (companionManifest: Record<string, unknown>) => {
    fake = await fakeChromium({})

    const companion = path.join(fake.project.project, 'extensions', 'organize')
    fs.mkdirSync(companion, {recursive: true})
    fs.writeFileSync(
      path.join(companion, 'manifest.json'),
      JSON.stringify(companionManifest)
    )

    fake.project.writeReady({
      command: 'preview',
      status: 'starting',
      runId: 'run-1'
    })

    const plugin = new ChromiumLaunchPlugin(
      {
        browser: 'chrome',
        extension: [companion, fake.project.out],
        chromiumBinary: fake.project.plantBinary(),
        dryRun: true
      } as never,
      createChromiumContext() as never,
      fake.deps
    )

    return {
      companion,
      dryRun: () =>
        plugin.runOnce(fake.project.compilation() as never, RUN_ONLY)
    }
  }

  const failure = (work: Promise<unknown>) =>
    work.then(
      () => {
        throw new Error('the launch resolved')
      },
      (error: Error & {code?: string}) => error
    )

  it('goes on when only the companion declares a manifest the browser refuses', async () => {
    const {companion, dryRun} = await start({
      manifest_version: 2,
      name: 'Organize',
      version: '1.0.0'
    })

    await dryRun()

    expect(said('error')).toEqual([])
    expect(fake.project.readReady().code).not.toBe('extension_load_refused')
    // The verdict is said about the companion's own folder.
    expect(said('warn').join('\n')).toContain(companion)
    expect(said('warn').join('\n')).not.toContain(fake.project.out)
  })

  it('goes on when only the companion is missing a file its manifest declares', async () => {
    const {dryRun} = await start({
      manifest_version: 3,
      name: 'Organize',
      version: '1.0.0',
      background: {service_worker: 'sw.js'}
    })

    await dryRun()

    expect(said('error')).toEqual([])
    expect(fake.project.readReady().code).not.toBe('extension_load_refused')
    expect(fake.project.readReady().message ?? '').not.toContain(
      'the build is missing'
    )

    const warning =
      said('warn').find((text) => text.includes('companion extension')) ?? ''

    expect(warning.split('\n')).toEqual([
      expect.stringMatching(
        /A companion extension from the extensions\/ folder is missing files its manifest declares, so Chrome does not load it and this session runs without it\.$/
      ),
      'PATH extensions/organize',
      'MISSING sw.js'
    ])
  })

  it('still ends on the build when the project is the one missing a file', async () => {
    const {dryRun} = await start({
      manifest_version: 3,
      name: 'Organize',
      version: '1.0.0'
    })

    fake.project.writeManifest({
      manifest_version: 3,
      name: 'fake guest',
      version: '1.0.0',
      background: {service_worker: 'sw.js'}
    })

    const error = await failure(dryRun())

    expect(error.code).toBe('E_EXTENSION_LOAD_REFUSED')
    expect(stripAnsi(error.message)).toContain(`PATH ${fake.project.out}`)
    expect(stripAnsi(error.message)).not.toContain('extensions/organize')
    expect(fake.project.readReady()).toMatchObject({
      status: 'error',
      code: 'extension_load_refused',
      message: expect.stringContaining(
        `refused to load the extension at ${fake.project.out}`
      )
    })
  })

  it('still ends on the build when the project declares the refused manifest', async () => {
    const {dryRun} = await start({
      manifest_version: 3,
      name: 'Organize',
      version: '1.0.0'
    })

    fake.project.writeManifest({
      manifest_version: 2,
      name: 'old guest',
      version: '1.0.0'
    })

    const error = await failure(dryRun())

    expect(error.code).toBe('E_EXTENSION_LOAD_REFUSED')
    expect(stripAnsi(error.message)).toContain(fake.project.out)
  })
})
