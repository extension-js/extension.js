import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {buildBrowserLaunchRequest} from '../../browsers-lib/runtime-options'
import {createFirefoxContext} from '../../run-firefox/firefox-context'
import {FirefoxLaunchPlugin} from '../../run-firefox/firefox-launch'
import {
  FirefoxBinaryDetector,
  isFirefoxSessionHeadless
} from '../../run-firefox/firefox-launch/binary-detector'
import {type FakeFirefox, fakeFirefox} from '../fake-browser'

// The published ExtensionEnv augmentation makes the bundler-injected keys
// required, and a unit env object carries none of them.
const env = (vars: Record<string, string> = {}) => vars as NodeJS.ProcessEnv

const BINARY = '/usr/bin/firefox'
const PROFILE = '/tmp/profile'

describe('isFirefoxSessionHeadless', () => {
  it.each([
    ['--headless=new'],
    ['--headless'],
    ['-headless'],
    ['--HEADLESS=new'],
    ['-jsconsole', ' --headless=new ']
  ])('reads %j among the flags as a headless session', (...flags) => {
    expect(isFirefoxSessionHeadless(flags, env())).toBe(true)
  })

  it.each([
    [[]],
    [['-jsconsole']],
    [['--headlessly']],
    [['--no-headless']],
    [['--url', 'https://example.com/?--headless=new']]
  ])('reads %j as a session with a window', (flags) => {
    expect(isFirefoxSessionHeadless(flags, env())).toBe(false)
  })

  it('keeps the environment guards, with no flag at all', () => {
    expect(isFirefoxSessionHeadless([], env({MOZ_HEADLESS: '1'}))).toBe(true)
    expect(isFirefoxSessionHeadless([], env({EXTENSION_HEADLESS: '1'}))).toBe(
      true
    )
  })
})

describe('FirefoxBinaryDetector.launchPlan with a headless flag', () => {
  const plan = (binaryArgs: string[], profilePath = PROFILE) =>
    FirefoxBinaryDetector.launchPlan({
      binaryPath: BINARY,
      profilePath,
      debugPort: 6000,
      binaryArgs,
      headless: false
    }).args

  it.each([
    ['--headless=new'],
    ['--headless'],
    ['-headless']
  ])('turns %s into the one flag Firefox reads', (flag) => {
    const args = plan(['-jsconsole', flag])

    expect(args.filter((arg) => /headless/i.test(arg))).toEqual(['-headless'])
    expect(args).not.toContain('--foreground')
    expect(args).toContain('-jsconsole')
  })

  it('does the same when the browser runs its own profile', () => {
    const args = plan(['--headless=new'], '')

    expect(args.filter((arg) => /headless/i.test(arg))).toEqual(['-headless'])
    expect(args).not.toContain('--foreground')
  })

  it('writes the flag once when the guard and a flag both ask', () => {
    const {args} = FirefoxBinaryDetector.launchPlan({
      binaryPath: BINARY,
      profilePath: PROFILE,
      debugPort: 6000,
      binaryArgs: ['--headless=new', '-headless'],
      headless: true
    })

    expect(args.filter((arg) => /headless/i.test(arg))).toEqual(['-headless'])
  })

  it('still raises the window when nothing asks for headless', () => {
    const args = plan(['-jsconsole'])

    expect(args).toContain('--foreground')
    expect(args.some((arg) => /headless/i.test(arg))).toBe(false)
  })
})

describe('a Firefox launch asked to be headless', () => {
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

  const launched = async (input: {
    command: 'dev' | 'start' | 'preview'
    envFlags?: string
    browserFlags?: string[]
  }) => {
    fake = await fakeFirefox()

    // Set after the fake seals the environment, which clears these.
    vi.stubEnv('EXTENSION_BROWSER_FLAGS', input.envFlags)

    const mode = input.command === 'dev' ? 'development' : 'production'
    const host = {
      browser: 'firefox',
      extension: [fake.project.out],
      geckoBinary: fake.project.plantBinary('firefox'),
      ...(input.browserFlags ? {browserFlags: input.browserFlags} : {})
    }

    fake.project.writeReady({
      command: input.command,
      status: 'starting',
      runId: 'run-1'
    })

    const plugin = new FirefoxLaunchPlugin(
      host as never,
      createFirefoxContext(),
      fake.deps
    )

    await plugin.runOnce(
      fake.project.compilation(mode) as never,
      buildBrowserLaunchRequest(host as never, mode) as never
    )

    expect(fake.spawns).toHaveLength(1)

    return fake.spawns[0].args
  }

  it.each([
    'dev',
    'start',
    'preview'
  ] as const)('runs %s headless when the environment flags say --headless=new', async (command) => {
    const args = await launched({command, envFlags: '--headless=new'})

    expect(args.filter((arg) => /headless/i.test(arg))).toEqual(['-headless'])
    expect(args).not.toContain('--foreground')
  })

  it.each([
    'dev',
    'start',
    'preview'
  ] as const)('runs %s headless when browserFlags says --headless', async (command) => {
    const args = await launched({command, browserFlags: ['--headless']})

    expect(args.filter((arg) => /headless/i.test(arg))).toEqual(['-headless'])
    expect(args).not.toContain('--foreground')
  })

  it('opens a window when nothing asks for headless', async () => {
    const args = await launched({command: 'start'})

    expect(args).toContain('--foreground')
    expect(args.some((arg) => /headless/i.test(arg))).toBe(false)
  })
})
