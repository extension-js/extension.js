import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {LaunchMachine} from '../../browsers-lib/launch-host'
import {createChromiumContext} from '../../run-chromium/chromium-context'
import {ChromiumLaunchPlugin} from '../../run-chromium/chromium-launch'
import {type FakeChromium, fakeChromium} from '../fake-browser'

const RUN_ONLY = {
  enableCdpPostLaunch: false,
  sessionCommand: 'preview'
} as const
const WSL: Partial<LaunchMachine> = {platform: 'linux', wsl: true}
const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')

describe('a Chromium launch under WSL and without a display', () => {
  let fake: FakeChromium
  let printed: string[]

  beforeEach(() => {
    printed = []

    for (const stream of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, stream).mockImplementation((...parts: unknown[]) => {
        printed.push(stripAnsi(parts.map(String).join(' ')))
      })
    }
  })

  afterEach(async () => {
    await fake.close()
    vi.restoreAllMocks()
  })

  const start = async (
    input: {
      browser?: string
      machine?: Partial<LaunchMachine>
      // Named after the file a locator or the Linux scan answers with.
      linuxBinary?: string
      located?: string
      pin?: string
      host?: Record<string, unknown>
    } = {}
  ) => {
    const browser = input.browser ?? 'chrome'

    fake = await fakeChromium({browser, machine: input.machine})

    const plant = (name?: string) =>
      name ? fake.project.plantBinary(name) : ''
    const linuxBinary = plant(input.linuxBinary)
    const located = plant(input.located)
    const pin = plant(input.pin)

    fake.deps.wslLinuxBinary = () => linuxBinary || null
    fake.deps.locate.chrome = () => located || null
    fake.deps.locate.edge = () => located || null
    fake.project.writeReady({
      command: 'preview',
      status: 'starting',
      runId: 'run-1'
    })

    const plugin = new ChromiumLaunchPlugin(
      {
        browser,
        extension: [fake.project.out],
        ...(pin ? {chromiumBinary: pin} : {}),
        ...input.host
      } as never,
      createChromiumContext() as never,
      fake.deps
    )

    return {
      plugin,
      linuxBinary,
      pin,
      launch: () =>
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

  it('runs the Linux browser of the distribution when there is a display', async () => {
    const {launch, linuxBinary} = await start({
      machine: {...WSL, display: true},
      linuxBinary: 'chrome'
    })

    await launch()

    expect(fake.spawns.map((spawned) => spawned.binary)).toEqual([linuxBinary])
    expect(fake.project.readReady()).toMatchObject({binary: linuxBinary})
  })

  it('runs the Linux browser headless when there is no display', async () => {
    const {launch, linuxBinary} = await start({
      machine: {...WSL, display: false},
      linuxBinary: 'chrome',
      host: {browserFlags: ['--headless=new']}
    })

    await launch()

    expect(fake.spawns.map((spawned) => spawned.binary)).toEqual([linuxBinary])
    expect(fake.spawns[0].args).toContain('--headless=new')
  })

  it.each([
    ['under WSL', {...WSL, display: false}, 'Enable WSLg'],
    [
      'on plain Linux',
      {platform: 'linux', wsl: false, display: false} as const,
      'Set DISPLAY or WAYLAND_DISPLAY'
    ]
  ])('starts no browser %s with no display, and says how to go on', async (_name, machine, remedy) => {
    const {plugin, launch} = await start({
      machine,
      linuxBinary: 'chrome',
      pin: 'chrome-pin'
    })
    const error = await failure(launch())
    const message = stripAnsi(error.message)

    expect(error.code).toBe('E_NO_DISPLAY')
    expect(message).toContain(
      'Chrome was not started, this session has no display to draw its window on.'
    )

    expect(message).toContain(remedy)
    expect(message).toContain('EXTENSION_HEADLESS=1')
    expect(message).toContain('--no-browser')
    expect(plugin.spawnedBrowser).toBe(false)
    expect(fake.spawns).toEqual([])
    expect(fake.claims.map((claim) => claim.released)).toEqual([1])
    expect(fake.project.readReady()).toMatchObject({
      status: 'error',
      code: 'browser_launch_failed',
      browserLaunchFailedCode: 'E_NO_DISPLAY'
    })
  })

  it('refuses a pinned Windows browser before anything is started', async () => {
    const {plugin, launch, pin} = await start({
      machine: {...WSL, display: true},
      linuxBinary: 'chrome',
      pin: 'chrome.exe'
    })
    const error = await failure(launch())
    const message = stripAnsi(error.message)

    expect(error.code).toBe('E_BROWSER_BINARY_INVALID')
    expect(message).toContain(`WINDOWS BINARY ${pin}`)
    expect(message).toContain(
      'Pass --chromium-binary <abs-path> with a working Linux binary.'
    )

    expect(plugin.spawnedBrowser).toBe(false)
    expect(fake.spawns).toEqual([])
    expect(fake.claims).toEqual([])
    expect(fake.project.readReady()).toMatchObject({
      browserLaunchFailedCode: 'E_BROWSER_BINARY_INVALID'
    })
  })

  it('refuses a Windows browser a variable names', async () => {
    const {launch} = await start({machine: {...WSL, display: true}})
    const exe = fake.project.plantBinary('msedge.exe')

    vi.stubEnv('CHROME_BINARY', exe)

    const error = await failure(launch())

    expect(error.code).toBe('E_BROWSER_BINARY_INVALID')
    expect(stripAnsi(error.message)).toContain(
      'Set CHROME_BINARY to a working Linux binary, or unset it to run the managed or system browser.'
    )

    expect(fake.spawns).toEqual([])
  })

  it.each([
    'chrome',
    'edge'
  ])('reads a Windows %s a locator answers with as nothing installed', async (browser) => {
    const {plugin, launch} = await start({
      browser,
      machine: {...WSL, display: true},
      located: `${browser}.exe`
    })
    const error = await failure(launch())

    expect(error.code).toBe('E_BROWSER_NOT_FOUND')
    expect(plugin.spawnedBrowser).toBe(false)
    expect(fake.spawns).toEqual([])
  })

  it('runs a pinned .exe outside WSL, where the name means nothing', async () => {
    const {launch, pin} = await start({
      machine: {platform: 'linux', wsl: false, display: true},
      pin: 'chrome.exe'
    })

    await launch()

    expect(fake.spawns.map((spawned) => spawned.binary)).toEqual([pin])
  })
})
