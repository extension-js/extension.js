import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  withoutThemeBesideAnother,
  withoutThemeForBinary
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
    '/usr/bin/yandex-browser'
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

    expect(withoutThemeBesideAnother([DEVTOOLS, builtIn, user])).toEqual([
      DEVTOOLS,
      user
    ])
  })

  it('is left out when a companion extension is a theme', () => {
    const builtIn = folder('extension-js-theme/chrome', THEME_MANIFEST)
    const companion = folder('my-theme', THEME_MANIFEST)
    const user = folder('dist/chrome', EXTENSION_MANIFEST)

    expect(withoutThemeBesideAnother([builtIn, companion, user])).toEqual([
      companion,
      user
    ])
  })

  it('stays for an extension, or a folder with no readable manifest', () => {
    const builtIn = folder('extension-js-theme/chrome', THEME_MANIFEST)
    const user = folder('dist/chrome', EXTENSION_MANIFEST)
    const empty = folder('empty')

    expect(withoutThemeBesideAnother([builtIn, empty, user])).toEqual([
      builtIn,
      empty,
      user
    ])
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
