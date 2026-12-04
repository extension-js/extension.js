import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  fakeCompilation,
  fakeCompiler
} from '../../__spec__/helpers/fake-compiler'
import {
  type BrowserController,
  type BrowserLaunchOptions,
  BrowsersPlugin,
  type CompiledEvent
} from '../index'

const CONTEXT = '/tmp/project'
const OUTPUT = '/tmp/project/dist/chrome'

type Launcher = (options: BrowserLaunchOptions) => Promise<BrowserController>

const controller = (): BrowserController => ({
  enableUnifiedLogging: vi.fn().mockResolvedValue(undefined)
})

function session(launcher: Launcher = async () => controller()) {
  const launch = vi.fn(launcher)
  const plugin = new BrowsersPlugin({
    launcher: launch,
    browserOptions: {browser: 'chrome', startingUrl: 'https://example.com/'}
  })
  const compiled: CompiledEvent[] = []

  plugin.emitter.on('compiled', (event) => compiled.push(event))

  const fake = fakeCompiler({owner: BrowsersPlugin.name, context: CONTEXT})
  plugin.apply(fake.compiler)

  const build = () =>
    fakeCompilation({
      context: CONTEXT,
      output: OUTPUT,
      manifest: {manifest_version: 3, name: 'fake', version: '0'}
    })

  return {
    plugin,
    launch,
    fake,
    compiled,
    build,
    compile: async (files: string[] = []) => {
      fake.watchRun(files)
      await fake.done(build())
    }
  }
}

describe('reopening the browser of a running dev session', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('launches again on the build that is on disk, with the options the session started with', async () => {
    const dev = session()

    await dev.compile()
    expect(await dev.plugin.reopenBrowser()).toBe('reopened')

    expect(dev.launch).toHaveBeenCalledTimes(2)

    const [first, second] = dev.launch.mock.calls.map(([options]) => options)

    expect(second).toEqual(first)
    expect(second.outputPath).toBe(OUTPUT)
    expect(second.startingUrl).toBe('https://example.com/')
  })

  it('reports no second first build for the browser it brought back', async () => {
    const dev = session()

    await dev.compile()
    await dev.plugin.reopenBrowser()

    expect(dev.compiled.map((event) => event.isFirstCompile)).toEqual([true])
  })

  it('tells the launcher its exit line can name the way back only when the session says so', async () => {
    const quiet = session()

    await quiet.compile()
    expect(quiet.launch.mock.calls[0][0].reopenable).toBeUndefined()

    const offered = session()

    offered.plugin.setReopenable(true)
    await offered.compile()
    await offered.plugin.reopenBrowser()

    expect(
      offered.launch.mock.calls.map(([options]) => options.reopenable)
    ).toEqual([true, true])
  })

  it('has nothing to reopen before a build exists', async () => {
    const dev = session()

    expect(await dev.plugin.reopenBrowser()).toBe('unavailable')
    expect(dev.launch).not.toHaveBeenCalled()
  })

  it('waits for a build that is compiling, so the browser reads a whole dist', async () => {
    const dev = session()

    await dev.compile()
    dev.fake.watchRun(['src/content.js'])

    const reopened = dev.plugin.reopenBrowser()

    await Promise.resolve()
    await Promise.resolve()
    expect(dev.launch).toHaveBeenCalledTimes(1)

    await dev.fake.done(dev.build())

    expect(await reopened).toBe('reopened')
    expect(dev.launch).toHaveBeenCalledTimes(2)
  })

  it('launches after a build the bundler gave up on, on the last good one', async () => {
    const dev = session()

    await dev.compile()
    dev.fake.watchRun(['src/content.js'])

    const reopened = dev.plugin.reopenBrowser()

    dev.fake.failed(new Error('the bundler gave up'))

    expect(await reopened).toBe('reopened')
  })

  it('opens one browser when asked twice at once', async () => {
    let finish: (value: BrowserController) => void = () => {}

    const dev = session(async () => controller())

    await dev.compile()
    dev.launch.mockImplementationOnce(
      () =>
        new Promise<BrowserController>((resolve) => {
          finish = resolve
        })
    )

    const first = dev.plugin.reopenBrowser()

    await Promise.resolve()

    expect(await dev.plugin.reopenBrowser()).toBe('unavailable')

    finish(controller())

    expect(await first).toBe('reopened')
    expect(dev.launch).toHaveBeenCalledTimes(2)
  })

  it('takes a save that lands while the browser starts as a save, not a second launch', async () => {
    let finish: (value: BrowserController) => void = () => {}

    const dev = session()

    await dev.compile()
    dev.launch.mockImplementationOnce(
      () =>
        new Promise<BrowserController>((resolve) => {
          finish = resolve
        })
    )

    const reopened = dev.plugin.reopenBrowser()

    await Promise.resolve()

    const save = dev.compile(['src/content.js'])

    finish(controller())
    expect(await reopened).toBe('reopened')
    await save

    expect(dev.launch).toHaveBeenCalledTimes(2)
    expect(dev.compiled.map((event) => event.isFirstCompile)).toEqual([
      true,
      false
    ])
  })

  it('answers failed when the launcher throws, and the next save tries again', async () => {
    const dev = session()

    await dev.compile()
    dev.launch.mockRejectedValueOnce(new Error('Chrome binary not found'))

    expect(await dev.plugin.reopenBrowser()).toBe('failed')

    await dev.compile(['src/content.js'])

    expect(dev.launch).toHaveBeenCalledTimes(3)
  })
})
