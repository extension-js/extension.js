import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  keepOneTheme,
  withoutThemeForBinary,
  withoutUnsupportedThemes
} from '../../browsers-lib/runtime-options'
import {createChromiumContext} from '../../run-chromium/chromium-context'
import {ChromiumLaunchPlugin} from '../../run-chromium/chromium-launch'
import {fakeChromium} from '../fake-browser'

const THEME = '/cli/dist/extensions/extension-js-theme/chromium'
const DEVTOOLS = '/cli/dist/extensions/extension-js-devtools/chromium'
const USER = '/project/dist/chromium'
const ALL = [DEVTOOLS, THEME, USER]

describe('the built-in theme under a binary pinned by path', () => {
  it.each([
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Microsoft Edge Beta.app/Contents/MacOS/Microsoft Edge Beta',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/opt/microsoft/msedge/msedge',
    '/Applications/Opera.app/Contents/MacOS/Opera',
    '/usr/bin/opera',
    '/Applications/Yandex.app/Contents/MacOS/Yandex',
    '/usr/bin/yandex-browser',
    // Yandex on Windows runs a file named browser.exe.
    'C:\\Users\\me\\AppData\\Local\\Yandex\\YandexBrowser\\Application\\browser.exe'
  ])('is left out for %s', (binaryPath) => {
    expect(withoutThemeForBinary(ALL, binaryPath)).toEqual([DEVTOOLS, USER])
  })

  it.each([
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    // A folder named after Edge that holds another browser.
    '/home/me/microsoft-edge-tests/chrome',
    // A person or a company folder named Yandex is not the browser's folder.
    '/home/yandex/chromium/chrome',
    'C:\\Users\\me\\AppData\\Local\\Yandex\\Tools\\chrome.exe',
    '',
    undefined
  ])('stays for %s', (binaryPath) => {
    expect(withoutThemeForBinary(ALL, binaryPath)).toEqual(ALL)
  })

  it('finds the theme under Windows separators too', () => {
    expect(
      withoutThemeForBinary(
        ['C:\\cli\\dist\\extensions\\extension-js-theme\\chromium', USER],
        'C:\\Edge\\msedge.exe'
      )
    ).toEqual([USER])
  })

  it('keeps a user folder that only resembles the theme name', () => {
    const lookalike = '/project/my-extension-js-theme-pack/dist'

    expect(
      withoutThemeForBinary([lookalike], '/usr/bin/microsoft-edge')
    ).toEqual([lookalike])
  })
})

// Chrome could crash on a launch that installed two themes and then closed
// the tab it started with.
describe('the built-in theme beside a theme the project loads', () => {
  const THEME_MANIFEST = {
    manifest_version: 3,
    name: 'Theme',
    version: '1.0.0',
    theme: {colors: {frame: [1, 2, 3]}}
  }
  const EXTENSION_MANIFEST = {
    manifest_version: 3,
    name: 'Extension',
    version: '1.0.0'
  }
  let root: string

  function folder(name: string, manifest?: unknown): string {
    const dir = join(root, name)
    mkdirSync(dir, {recursive: true})

    if (manifest) {
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
    }

    return dir
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'extjs-two-themes-'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, {recursive: true, force: true})
  })

  it('is left out when the project is a theme', () => {
    const builtIn = folder('extension-js-theme/chrome', THEME_MANIFEST)
    const user = folder('dist/chrome', THEME_MANIFEST)

    expect(keepOneTheme([DEVTOOLS, builtIn, user]).extensions).toEqual([
      DEVTOOLS,
      user
    ])
  })

  it('is left out when a companion extension is a theme', () => {
    const builtIn = folder('extension-js-theme/chrome', THEME_MANIFEST)
    const companion = folder('my-theme', THEME_MANIFEST)
    const user = folder('dist/chrome', EXTENSION_MANIFEST)

    expect(keepOneTheme([builtIn, companion, user]).extensions).toEqual([
      companion,
      user
    ])
  })

  it('stays for an extension, or a folder with no readable manifest', () => {
    const builtIn = folder('extension-js-theme/chrome', THEME_MANIFEST)
    const user = folder('dist/chrome', EXTENSION_MANIFEST)
    const empty = folder('empty')

    expect(keepOneTheme([builtIn, empty, user]).extensions).toEqual([
      builtIn,
      empty,
      user
    ])
  })

  it('gives way to the project when the project is a theme too', () => {
    const companion = folder('my-theme', THEME_MANIFEST)
    const user = folder('dist/chrome', THEME_MANIFEST)

    expect(keepOneTheme([DEVTOOLS, companion, user])).toEqual({
      extensions: [DEVTOOLS, user],
      kept: user,
      leftOut: [companion]
    })
  })

  it('keeps the first companion theme when the project is not one', () => {
    const builtIn = folder('extension-js-theme/chrome', THEME_MANIFEST)
    const first = folder('first', THEME_MANIFEST)
    const second = folder('second', THEME_MANIFEST)
    const user = folder('dist/chrome', EXTENSION_MANIFEST)

    expect(keepOneTheme([builtIn, first, second, user])).toEqual({
      extensions: [first, user],
      kept: first,
      leftOut: [second]
    })
  })

  it('keeps a project that is the built-in theme itself', () => {
    const companion = folder('my-theme', THEME_MANIFEST)
    const user = folder('extension-js-theme/dist/chrome', THEME_MANIFEST)

    expect(keepOneTheme([companion, user]).extensions).toEqual([user])
  })

  it.each([
    ['opera', undefined, 'opera'],
    ['yandex', undefined, 'yandex'],
    ['chromium', '/Applications/Opera.app/Contents/MacOS/Opera', 'opera'],
    [
      'chromium',
      'C:\\Users\\me\\AppData\\Local\\Yandex\\YandexBrowser\\Application\\browser.exe',
      'yandex'
    ]
  ])('is left out with every companion theme for %s at %s', (browser, binary, refusedBy) => {
    const builtIn = folder('extension-js-theme/chromium', THEME_MANIFEST)
    const companion = folder('my-theme', THEME_MANIFEST)
    const helper = folder('helper', EXTENSION_MANIFEST)
    const user = folder('dist/opera', THEME_MANIFEST)

    expect(
      withoutUnsupportedThemes(
        [builtIn, companion, helper, user],
        browser,
        binary
      )
    ).toEqual({
      extensions: [helper, user],
      refusedBy,
      leftOut: [companion]
    })
  })

  it('keeps a companion theme for a browser that loads one', () => {
    const list = [
      folder('my-theme', THEME_MANIFEST),
      folder('dist/chrome', EXTENSION_MANIFEST)
    ]

    expect(
      withoutUnsupportedThemes(list, 'chrome', '/opera-tests/chrome')
    ).toEqual({extensions: list, leftOut: []})
  })

  it('never hands Opera a theme at launch, and says so in one line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const builtIn = folder('extension-js-theme/chromium', THEME_MANIFEST)
    const companion = folder('my-theme', THEME_MANIFEST)
    const user = folder('dist/opera', EXTENSION_MANIFEST)
    const fake = await fakeChromium()

    try {
      const plugin = new ChromiumLaunchPlugin(
        {
          browser: 'opera',
          extension: [builtIn, companion, user],
          chromiumBinary: fake.project.plantBinary(),
          dryRun: true,
          profile: join(root, 'profile')
        },
        createChromiumContext(),
        fake.deps
      )
      await plugin.runOnce(fake.project.compilation())

      const printed = log.mock.calls.flat().map(String).join('\n')
      expect(printed).toContain(`--load-extension=${user}`)
      expect(printed).not.toContain(companion)
      expect(printed).not.toContain(builtIn)

      const warnings = warn.mock.calls
        .flat()
        .map(String)
        .filter((line) => line.includes('does not load themes'))

      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('Opera')
      expect(warnings[0]).toContain(companion)
      expect(warnings[0]).not.toContain('extension-js-theme')
    } finally {
      await fake.close()
    }
  })

  it.each([
    'opera',
    'yandex'
  ])('ends a theme project on %s before the launch, in one line', async (browser) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const user = folder(`dist/${browser}`, THEME_MANIFEST)
    const fake = await fakeChromium()

    try {
      const run = new ChromiumLaunchPlugin(
        {
          browser: browser as 'opera',
          extension: [DEVTOOLS, user],
          chromiumBinary: fake.project.plantBinary(),
          dryRun: true,
          profile: join(root, 'profile')
        },
        createChromiumContext(),
        fake.deps
      ).runOnce(fake.project.compilation())

      await expect(run).rejects.toMatchObject({
        code: 'E_EXTENSION_LOAD_REFUSED',
        message: expect.stringContaining('does not load themes'),
        hint: expect.stringContaining('--browser=chrome')
      })

      expect(log.mock.calls.flat().map(String).join('\n')).not.toContain(
        '--load-extension'
      )
    } finally {
      await fake.close()
    }
  })

  it('names the theme a launch leaves out, once', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const companion = folder('my-theme', THEME_MANIFEST)
    const user = folder('dist/chrome', THEME_MANIFEST)
    const fake = await fakeChromium()

    try {
      await new ChromiumLaunchPlugin(
        {
          browser: 'chrome',
          extension: [companion, user],
          chromiumBinary: fake.project.plantBinary(),
          dryRun: true,
          profile: join(root, 'profile')
        },
        createChromiumContext(),
        fake.deps
      ).runOnce(fake.project.compilation())

      const warnings = warn.mock.calls
        .flat()
        .map(String)
        .filter((line) => line.includes('one theme at a time'))

      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain(companion)
      expect(log.mock.calls.flat().map(String).join('\n')).not.toContain(
        companion
      )
    } finally {
      await fake.close()
    }
  })

  it('never reaches the launch flags of a theme project', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const builtIn = folder('extension-js-theme/chrome', THEME_MANIFEST)
    const user = folder('dist/chrome', THEME_MANIFEST)
    const fake = await fakeChromium()

    try {
      const plugin = new ChromiumLaunchPlugin(
        {
          browser: 'chrome',
          extension: [builtIn, user],
          chromiumBinary: fake.project.plantBinary(),
          dryRun: true,
          profile: join(root, 'profile')
        },
        createChromiumContext(),
        fake.deps
      )
      await plugin.runOnce(fake.project.compilation())

      const printed = log.mock.calls.flat().map(String).join('\n')

      expect(printed).toContain(`--load-extension=${user}`)
      expect(printed).not.toContain(builtIn)
    } finally {
      await fake.close()
    }
  })
})
