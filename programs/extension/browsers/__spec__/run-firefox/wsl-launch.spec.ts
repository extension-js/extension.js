import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {LaunchMachine} from '../../browsers-lib/launch-host'
import {buildBrowserLaunchRequest} from '../../browsers-lib/runtime-options'
import {createFirefoxContext} from '../../run-firefox/firefox-context'
import {FirefoxLaunchPlugin} from '../../run-firefox/firefox-launch'
import {type FakeFirefox, fakeFirefox} from '../fake-browser'

const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')
describe('a Firefox launch under WSL and without a display', () => {
  let fake: FakeFirefox

  beforeEach(() => {
    for (const stream of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, stream).mockImplementation(() => {})
    }
  })

  afterEach(async () => {
    await fake.close()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  const start = async (
    input: {
      machine?: Partial<LaunchMachine>
      // Named after the file each place a binary comes from answers with.
      linuxBinary?: string
      located?: string
      pin?: string
    } = {}
  ) => {
    fake = await fakeFirefox({machine: input.machine})

    const plant = (name?: string) =>
      name ? fake.project.plantBinary(name) : ''
    const linuxBinary = plant(input.linuxBinary)
    const located = plant(input.located)
    const pin = plant(input.pin)

    fake.deps.wslLinuxBinary = () => linuxBinary || null
    fake.deps.locate.firefox = () => located || null
    fake.project.writeReady({
      command: 'preview',
      status: 'starting',
      runId: 'run-1'
    })

    const host = {
      browser: 'firefox',
      extension: [fake.project.out],
      ...(pin ? {geckoBinary: pin} : {})
    }
    const context = createFirefoxContext()
    const plugin = new FirefoxLaunchPlugin(host as never, context, fake.deps)

    return {
      plugin,
      linuxBinary,
      pin,
      launch: () =>
        plugin.runOnce(
          fake.project.compilation() as never,
          buildBrowserLaunchRequest(host as never, 'production') as never
        )
    }
  }

  const failure = (work: Promise<unknown>) =>
    work.then(
      () => {
        throw new Error('the launch resolved')
      },
      (error: Error & {code?: string}) => error
    )

  const profileArgument = () => {
    const {args} = fake.spawns[0]
    const at = args.findIndex((arg) => /^--?profile$/.test(arg))

    return at === -1 ? undefined : args[at + 1]
  }

  it('runs the Linux Firefox of the distribution when there is a display', async () => {
    const {launch, linuxBinary} = await start({
      machine: {platform: 'linux', wsl: true, display: true},
      linuxBinary: 'firefox'
    })

    await launch()

    expect(fake.spawns.map((spawned) => spawned.binary)).toEqual([linuxBinary])
    expect(profileArgument()).toContain(fake.project.project)
  })

  it('runs the Linux Firefox headless when there is no display', async () => {
    const {launch, linuxBinary} = await start({
      machine: {platform: 'linux', wsl: true, display: false},
      linuxBinary: 'firefox'
    })

    // Set after the fake seals the environment, which clears this guard.
    vi.stubEnv('EXTENSION_HEADLESS', '1')

    await launch()

    expect(fake.spawns.map((spawned) => spawned.binary)).toEqual([linuxBinary])
    expect(fake.spawns[0].args).toContain('-headless')
  })

  it('starts no browser with no display, and says how to go on', async () => {
    const {launch} = await start({
      machine: {platform: 'linux', wsl: true, display: false},
      linuxBinary: 'firefox'
    })
    const error = await failure(launch())
    const message = stripAnsi(error.message)

    expect(error.code).toBe('E_NO_DISPLAY')
    expect(message).toContain(
      'Firefox was not started, this session has no display to draw its window on.'
    )

    expect(message).toContain('Enable WSLg')
    expect(message).toContain('dist/firefox')
    expect(fake.spawns).toEqual([])
    expect(fake.packets).toEqual([])
    expect(fake.claims.map((claim) => claim.released)).toEqual([1])
    expect(fake.project.readReady()).toMatchObject({
      status: 'error',
      code: 'browser_launch_failed',
      browserLaunchFailedCode: 'E_NO_DISPLAY'
    })
  })

  // The session can neither see Windows Firefox exit nor end it from inside
  // WSL, so a locator that answers with one has found nothing to run.
  it('reads a Windows Firefox a locator answers with as nothing installed', async () => {
    const {launch} = await start({
      machine: {platform: 'linux', wsl: true, display: true},
      located: 'firefox.exe'
    })
    const error = await failure(launch())

    expect(error.code).toBe('E_BROWSER_NOT_FOUND')
    expect(fake.spawns).toEqual([])
    expect(fake.packets).toEqual([])
  })

  it('refuses a pinned Windows Firefox before anything is started', async () => {
    const {launch, pin} = await start({
      machine: {platform: 'linux', wsl: true, display: true},
      linuxBinary: 'firefox',
      pin: 'firefox.exe'
    })
    const error = await failure(launch())
    const message = stripAnsi(error.message)

    expect(error.code).toBe('E_BROWSER_BINARY_INVALID')
    expect(message).toContain(`WINDOWS BINARY ${pin}`)
    expect(message).toContain(
      'Pass --gecko-binary <abs-path> with a working Linux binary.'
    )

    expect(fake.spawns).toEqual([])
    expect(fake.claims).toEqual([])
  })
})
