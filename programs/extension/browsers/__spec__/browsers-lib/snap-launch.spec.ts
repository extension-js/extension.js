import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {buildBrowserLaunchRequest} from '../../browsers-lib/runtime-options'
import type {SnapConfinement} from '../../browsers-lib/snap-confinement'
import {createChromiumContext} from '../../run-chromium/chromium-context'
import {ChromiumLaunchPlugin} from '../../run-chromium/chromium-launch'
import {createFirefoxContext} from '../../run-firefox/firefox-context'
import {FirefoxLaunchPlugin} from '../../run-firefox/firefox-launch'
import {
  type FakeChromium,
  type FakeFirefox,
  fakeChromium,
  fakeFirefox
} from '../fake-browser'

const RUN_ONLY = {
  enableCdpPostLaunch: false,
  sessionCommand: 'preview'
} as const
const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')

const failure = (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error('the launch resolved')
    },
    (error: Error & {code?: string}) => error
  )

// The stand-in binary is a Snap, and it is shut out of every path that holds
// one of the named folders, the way a real one is of a dot folder.
const snapShutOutOf = (name: string, ...closed: string[]): SnapConfinement => {
  const isShutOutOf = (target: string) =>
    closed.some((folder) => target.split(path.sep).includes(folder))

  return {
    nameOf: () => name,
    canRead: (target) => !isShutOutOf(target),
    isShutOutOf,
    isOnMount: () => false,
    mountPlugIsOff: () => false
  }
}

// Bundled companions where npx keeps them: in a dot folder of the home.
const plantCompanions = (root: string, browser: string) =>
  ['extension-js-devtools', 'extension-js-theme'].map((companion) => {
    const folder = path.join(root, '.npm', 'develop', companion, browser)

    fs.mkdirSync(folder, {recursive: true})
    fs.writeFileSync(
      path.join(folder, 'manifest.json'),
      JSON.stringify({manifest_version: 3, name: companion, version: '1.0.0'})
    )

    return folder
  })

describe('a Snap Chromium launch', () => {
  let fake: FakeChromium

  beforeEach(() => {
    for (const stream of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, stream).mockImplementation(() => {})
    }
  })

  afterEach(async () => {
    await fake.close()
    vi.restoreAllMocks()
  })

  const start = async (snap: SnapConfinement | undefined) => {
    fake = await fakeChromium({browser: 'chromium', snap})
    fake.project.writeReady({
      command: 'preview',
      status: 'starting',
      runId: 'run-1'
    })

    const companions = plantCompanions(fake.project.root, 'chromium')
    const plugin = new ChromiumLaunchPlugin(
      {
        browser: 'chromium',
        extension: [...companions, fake.project.out],
        chromiumBinary: fake.project.plantBinary('chromium')
      } as never,
      createChromiumContext() as never,
      fake.deps
    )

    return {
      plugin,
      companions,
      launch: () =>
        plugin.runOnce(fake.project.compilation() as never, RUN_ONLY)
    }
  }

  const loadList = () =>
    fake.spawns[0].args
      .find((flag) => flag.startsWith('--load-extension='))
      ?.slice('--load-extension='.length)
      .split(',') ?? []
  const profilePath = () =>
    fake.spawns[0].args
      .find((flag) => flag.startsWith('--user-data-dir='))
      ?.slice('--user-data-dir='.length) ?? ''

  it('loads the bundled companions from a copy in the profile it can read', async () => {
    const {launch, companions} = await start(snapShutOutOf('chromium', '.npm'))

    await launch()

    const profile = profilePath()

    expect(loadList()).toEqual([
      path.join(profile, 'extension-js-devtools', 'chromium'),
      path.join(profile, 'extension-js-theme', 'chromium'),
      fake.project.out
    ])

    for (const staged of loadList().slice(0, 2)) {
      expect(fs.existsSync(path.join(staged, 'manifest.json'))).toBe(true)
    }

    expect(loadList()).not.toContain(companions[0])
  })

  it('starts nothing when the Snap is shut out of the project, and names the cause', async () => {
    const {plugin, launch} = await start(snapShutOutOf('chromium', 'project'))
    const error = await failure(launch())
    const message = stripAnsi(error.message)

    expect(error.code).toBe('E_BROWSER_LAUNCH')
    expect(message).toContain(
      "Chromium here is the chromium Snap, and it can't read a path this session needs."
    )

    expect(message).toContain(`NOT READABLE ${fake.project.out}`)
    expect(message).toContain(
      'Keep the project and the profile in a regular folder of your home folder.'
    )

    expect(plugin.spawnedBrowser).toBe(false)
    expect(fake.spawns).toEqual([])
    expect(fake.claims).toEqual([])
    expect(fake.project.readReady()).toMatchObject({
      status: 'error',
      code: 'browser_launch_failed',
      browserLaunchFailedCode: 'E_BROWSER_LAUNCH'
    })
  })

  it('hands a browser that is not a Snap the paths as they are', async () => {
    const {launch, companions} = await start(undefined)

    await launch()

    expect(loadList()).toEqual([...companions, fake.project.out])
  })
})

describe('a Snap Firefox launch', () => {
  let fake: FakeFirefox

  beforeEach(() => {
    for (const stream of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, stream).mockImplementation(() => {})
    }
  })

  afterEach(async () => {
    await fake.close()
    vi.restoreAllMocks()
  })

  const start = async (snap: SnapConfinement | undefined) => {
    fake = await fakeFirefox({snap})
    fake.project.writeReady({
      command: 'preview',
      status: 'starting',
      runId: 'run-1'
    })

    const companions = plantCompanions(fake.project.root, 'firefox')
    const host = {
      browser: 'firefox',
      extension: [...companions, fake.project.out],
      geckoBinary: fake.project.plantBinary('firefox')
    }
    const plugin = new FirefoxLaunchPlugin(
      host as never,
      createFirefoxContext(),
      fake.deps
    )

    return {
      plugin,
      companions,
      launch: () =>
        plugin.runOnce(
          fake.project.compilation() as never,
          buildBrowserLaunchRequest(host as never, 'production') as never
        )
    }
  }

  const installed = () =>
    fake.packets
      .filter((packet) => packet.type === 'installTemporaryAddon')
      .map((packet) => String(packet.addonPath))

  it('installs the bundled companions from a copy in the profile it can read', async () => {
    const {launch, companions} = await start(snapShutOutOf('firefox', '.npm'))

    await launch()

    expect(installed()).toContain(fake.project.out)
    expect(installed()).not.toContain(companions[0])
    expect(
      installed().filter((addonPath) =>
        addonPath.includes(`firefox-profile${path.sep}`)
      )
    ).toHaveLength(2)
  })

  it('starts nothing when the Snap is shut out of the project, and names the cause', async () => {
    const {plugin, launch} = await start(snapShutOutOf('firefox', 'project'))
    const error = await failure(launch())
    const message = stripAnsi(error.message)

    expect(error.code).toBe('E_BROWSER_LAUNCH')
    expect(message).toContain(
      "Firefox here is the firefox Snap, and it can't read a path this session needs."
    )

    expect(message).toContain(`NOT READABLE ${fake.project.out}`)
    expect(message).toContain('npx extension install firefox')
    expect(plugin.spawnedBrowser).toBe(false)
    expect(fake.spawns).toEqual([])
    expect(fake.packets).toEqual([])
    expect(fake.claims.map((claim) => claim.released)).toEqual([1])
    expect(fake.project.readReady()).toMatchObject({
      status: 'error',
      code: 'browser_launch_failed',
      browserLaunchFailedCode: 'E_BROWSER_LAUNCH'
    })
  })

  it('hands a browser that is not a Snap the paths as they are', async () => {
    const {launch, companions} = await start(undefined)

    await launch()

    expect(installed()).toEqual(expect.arrayContaining(companions))
  })
})
