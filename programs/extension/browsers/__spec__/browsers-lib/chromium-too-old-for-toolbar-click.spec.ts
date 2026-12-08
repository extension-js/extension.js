import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {chromiumBuildBelow} from '../../browsers-lib/shared-utils'
import {createChromiumContext} from '../../run-chromium/chromium-context'
import {ChromiumLaunchPlugin} from '../../run-chromium/chromium-launch'
import {fakeChromium} from '../fake-browser'

describe('a Chromium build older than the toolbar click', () => {
  const CHROMIUM_APP = '/Applications/Chromium.app/Contents/MacOS/Chromium'

  it.each([
    // The metadata readers answer with the bare number.
    ['chromium', '146.0.7670.0', CHROMIUM_APP, '146.0.7670.0'],
    ['chromium', 'Chromium 146.0.7670.0', CHROMIUM_APP, '146.0.7670.0'],
    [
      'chrome',
      'Google Chrome for Testing 148.0.7778.0',
      '/cft/chrome',
      '148.0.7778.0'
    ],
    ['edge', '140.0.3485.54', '/usr/bin/microsoft-edge', '140.0.3485.54'],
    ['chromium', '149.0.7797.0', CHROMIUM_APP, undefined],
    ['chrome', 'Google Chrome 158.0.8104.0', '/cft/chrome', undefined],
    // A fork numbers its own releases, not Chromium's, pinned or not.
    ['opera', '136.0.5000.0', '/usr/bin/opera', undefined],
    [
      'chromium',
      '136.0.5000.0',
      '/Applications/Opera.app/Contents/MacOS/Opera',
      undefined
    ],
    ['chromium', 'Opera 136.0.5000.0', '/opt/bin/browser', undefined],
    ['brave', '1.80.0', '/usr/bin/brave-browser', undefined],
    // Yandex on Windows runs a file named browser.exe.
    [
      'chromium',
      '25.8.0.1872',
      'C:\\Users\\me\\AppData\\Local\\Yandex\\YandexBrowser\\Application\\browser.exe',
      undefined
    ],
    ['chromium', '', CHROMIUM_APP, undefined],
    ['chromium', undefined, CHROMIUM_APP, undefined]
  ])('reads %s %j at %s as %j', (browser, versionLine, binaryPath, below) => {
    expect(chromiumBuildBelow({browser, versionLine, binaryPath}, 149)).toBe(
      below
    )
  })
})

describe('launching a Chromium older than 149', () => {
  let root: string

  afterEach(() => {
    vi.restoreAllMocks()
    if (root) rmSync(root, {recursive: true, force: true})
  })

  it('keeps the binary and says once which one and why it falls short', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    root = mkdtempSync(join(tmpdir(), 'extjs-old-chromium-'))
    const fake = await fakeChromium({versionLine: '146.0.7670.0'})

    try {
      const binary = fake.project.plantBinary()
      const plugin = new ChromiumLaunchPlugin(
        {
          browser: 'chromium',
          extension: [fake.project.out],
          chromiumBinary: binary,
          dryRun: true,
          allowControl: true,
          profile: join(root, 'profile')
        },
        createChromiumContext(),
        fake.deps
      )

      await plugin.runOnce(fake.project.compilation())
      await plugin.runOnce(fake.project.compilation())

      const said = warn.mock.calls
        .flat()
        .map(String)
        .filter((line) => line.includes('older than Chromium 149'))

      expect(said).toHaveLength(1)
      expect(said[0]).toContain('Chromium 146.0.7670.0')
      expect(said[0]).toContain(binary)
      expect(said[0]).toContain('--browser=chrome')
      expect(said[0]).toContain('extension install chrome')
    } finally {
      await fake.close()
    }
  })

  // The click is an act verb, and only a session that takes them can ask.
  it('says nothing to a session that takes no act verbs', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    root = mkdtempSync(join(tmpdir(), 'extjs-old-chromium-quiet-'))
    const fake = await fakeChromium({versionLine: '146.0.7670.0'})

    try {
      await new ChromiumLaunchPlugin(
        {
          browser: 'chromium',
          extension: [fake.project.out],
          chromiumBinary: fake.project.plantBinary(),
          dryRun: true,
          profile: join(root, 'profile')
        },
        createChromiumContext(),
        fake.deps
      ).runOnce(fake.project.compilation())

      expect(warn.mock.calls.flat().map(String).join('\n')).not.toContain(
        'older than Chromium'
      )
    } finally {
      await fake.close()
    }
  })

  it('says nothing for a current build', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    root = mkdtempSync(join(tmpdir(), 'extjs-new-chromium-'))
    const fake = await fakeChromium({versionLine: '158.0.8104.0'})

    try {
      await new ChromiumLaunchPlugin(
        {
          browser: 'chromium',
          extension: [fake.project.out],
          chromiumBinary: fake.project.plantBinary(),
          dryRun: true,
          allowControl: true,
          profile: join(root, 'profile')
        },
        createChromiumContext(),
        fake.deps
      ).runOnce(fake.project.compilation())

      expect(warn.mock.calls.flat().map(String).join('\n')).not.toContain(
        'older than Chromium'
      )
    } finally {
      await fake.close()
    }
  })
})
