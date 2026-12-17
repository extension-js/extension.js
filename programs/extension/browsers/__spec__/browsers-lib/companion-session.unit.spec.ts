import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {
  COMPANION_SESSION_FLAGS_FILE,
  companionPathsForCdpLoad,
  isDevtoolsCompanionPath,
  projectIconDataUrl,
  stageCompanionForSession,
  stagedCompanionPath,
  stageRootWithoutProfile
} from '../../browsers-lib/companion-session'
import {browserConfig} from '../../run-chromium/chromium-launch/browser-config'
import {
  type BrowserConfigOptions,
  resolveFirefoxLaunchConfig
} from '../../run-firefox/firefox-launch/browser-config'

// The launch reads only the fields a row names, so the rest stay unset.
function firefoxOptions(
  options: Partial<BrowserConfigOptions>
): BrowserConfigOptions {
  return options as BrowserConfigOptions
}

let root: string
let companion: string
let user: string
let profile: string

function writeCompanion(dir: string) {
  fs.mkdirSync(path.join(dir, 'background'), {recursive: true})
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      name: 'Extension.js',
      manifest_version: 3
    })
  )

  fs.writeFileSync(path.join(dir, 'background', 'sw.js'), '// sw')
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-companion-session-'))
  companion = path.join(root, 'extension-js-devtools', 'dist', 'chromium')
  user = path.join(root, 'project', 'dist', 'chromium')
  profile = path.join(root, 'profiles', 'chromium-profile', 'quiet-fox')
  writeCompanion(companion)
  fs.mkdirSync(user, {recursive: true})
  fs.writeFileSync(path.join(user, 'manifest.json'), '{}')
})

afterEach(() => {
  fs.rmSync(root, {recursive: true, force: true})
})

describe('isDevtoolsCompanionPath', () => {
  it('recognizes the shared dist and a staged copy, and nothing else', () => {
    expect(isDevtoolsCompanionPath(companion)).toBe(true)
    expect(
      isDevtoolsCompanionPath(stagedCompanionPath(profile, companion))
    ).toBe(true)

    expect(isDevtoolsCompanionPath(user)).toBe(false)
    expect(isDevtoolsCompanionPath('/x/extension-js-theme/dist/chrome')).toBe(
      false
    )
  })
})

describe('stageCompanionForSession', () => {
  it('leaves the list alone without --no-open', () => {
    const list = [companion, user]
    expect(
      stageCompanionForSession({
        extensionPaths: list,
        noOpen: false,
        stageRoot: profile
      })
    ).toBe(list)

    expect(fs.existsSync(path.join(profile, 'extension-js-devtools'))).toBe(
      false
    )
  })

  it('stages a copy that says a starting URL is coming, so the welcome page opens behind it', () => {
    const next = stageCompanionForSession({
      extensionPaths: [companion, user],
      startingUrl: true,
      stageRoot: profile
    })

    const staged = stagedCompanionPath(profile, companion)
    expect(next).toEqual([staged, user])
    expect(
      JSON.parse(
        fs.readFileSync(path.join(staged, COMPANION_SESSION_FLAGS_FILE), 'utf8')
      )
    ).toEqual({noOpen: false, startingUrl: true})
  })

  it('leaves the list alone when the session has no profile dir to own', () => {
    const list = [companion, user]
    expect(
      stageCompanionForSession({
        extensionPaths: list,
        noOpen: true,
        stageRoot: ''
      })
    ).toBe(list)
  })

  // Seen on the nightly Edge lane: --profile false left the companion with no
  // flag file, it opened its first-run tabs under --no-open, and the sweep
  // that closed them closed the last tab of the browser.
  it('names one temp folder per set of loaded extensions for a session with no profile', () => {
    const first = stageRootWithoutProfile([companion, user])

    expect(first).toBe(stageRootWithoutProfile([companion, user]))
    expect(first).not.toBe(stageRootWithoutProfile([companion]))
    expect(first.startsWith(os.tmpdir())).toBe(true)

    const next = stageCompanionForSession({
      extensionPaths: [companion, user],
      noOpen: true,
      stageRoot: first
    })

    try {
      expect(next[0].startsWith(first)).toBe(true)
      expect(
        JSON.parse(
          fs.readFileSync(
            path.join(next[0], 'extension-js-session.json'),
            'utf8'
          )
        )
      ).toEqual({noOpen: true, startingUrl: false})
    } finally {
      fs.rmSync(first, {recursive: true, force: true})
    }
  })

  it('leaves the list alone when no companion is loaded', () => {
    const list = [user]
    expect(
      stageCompanionForSession({
        extensionPaths: list,
        noOpen: true,
        stageRoot: profile
      })
    ).toBe(list)
  })

  it('copies the companion into the profile with the flag file and swaps the path in place', () => {
    const theme = path.join(root, 'extension-js-theme', 'dist', 'chromium')
    const next = stageCompanionForSession({
      extensionPaths: [companion, theme, user],
      noOpen: true,
      stageRoot: profile
    })

    const staged = stagedCompanionPath(profile, companion)
    expect(next).toEqual([staged, theme, user])
    expect(staged).toBe(path.join(profile, 'extension-js-devtools', 'chromium'))
    expect(fs.existsSync(path.join(staged, 'manifest.json'))).toBe(true)
    expect(fs.existsSync(path.join(staged, 'background', 'sw.js'))).toBe(true)
    expect(
      JSON.parse(
        fs.readFileSync(path.join(staged, COMPANION_SESSION_FLAGS_FILE), 'utf8')
      )
    ).toEqual({noOpen: true, startingUrl: false})

    // The shared dist never carries the flag.
    expect(
      fs.existsSync(path.join(companion, COMPANION_SESSION_FLAGS_FILE))
    ).toBe(false)
  })

  it('refreshes a stale copy on the next launch', () => {
    const staged = stagedCompanionPath(profile, companion)
    fs.mkdirSync(staged, {recursive: true})
    fs.writeFileSync(path.join(staged, 'stale.js'), '// old')

    stageCompanionForSession({
      extensionPaths: [companion, user],
      noOpen: true,
      stageRoot: profile
    })

    expect(fs.existsSync(path.join(staged, 'stale.js'))).toBe(false)
    expect(fs.existsSync(path.join(staged, 'manifest.json'))).toBe(true)
  })

  it('only computes the path when provisioning is off (dry run)', () => {
    const next = stageCompanionForSession({
      extensionPaths: [companion, user],
      noOpen: true,
      stageRoot: profile,
      provision: false
    })
    expect(next[0]).toBe(stagedCompanionPath(profile, companion))
    expect(fs.existsSync(profile)).toBe(false)
  })

  it('does not re-stage a list that already points at the staged copy', () => {
    const staged = stageCompanionForSession({
      extensionPaths: [companion, user],
      noOpen: true,
      stageRoot: profile
    })
    const again = stageCompanionForSession({
      extensionPaths: staged,
      noOpen: true,
      stageRoot: profile
    })
    expect(again).toBe(staged)
    expect(fs.existsSync(path.join(staged[0], 'manifest.json'))).toBe(true)
  })

  it('falls back to the shared dist when the copy cannot be made', () => {
    const list = [
      path.join(root, 'extension-js-devtools', 'dist', 'missing'),
      user
    ]
    expect(
      stageCompanionForSession({
        extensionPaths: list,
        noOpen: true,
        stageRoot: profile
      })
    ).toBe(list)
  })
})

describe('the project icon in the session file', () => {
  const pixel = Buffer.from('not really a png')

  function writeProjectIcons(icons: Record<string, string>) {
    fs.writeFileSync(path.join(user, 'manifest.json'), JSON.stringify({icons}))
    fs.mkdirSync(path.join(user, 'images'), {recursive: true})
    fs.writeFileSync(path.join(user, 'images', 'small.png'), 'small')
    fs.writeFileSync(path.join(user, 'images', 'large.png'), pixel)
  }

  it('reads the largest manifest icon of the project, not of a companion', () => {
    writeProjectIcons({'16': 'images/small.png', '128': '/images/large.png'})
    const theme = path.join(root, 'extension-js-theme', 'dist', 'firefox')

    expect(projectIconDataUrl([companion, theme, user])).toBe(
      `data:image/png;base64,${pixel.toString('base64')}`
    )
  })

  it('answers nothing for no icons, a missing file, a file outside the project or an unknown type', () => {
    expect(projectIconDataUrl([companion, user])).toBeUndefined()
    expect(projectIconDataUrl([companion])).toBeUndefined()

    writeProjectIcons({'128': 'images/gone.png'})
    expect(projectIconDataUrl([companion, user])).toBeUndefined()

    fs.writeFileSync(path.join(root, 'outside.png'), pixel)
    writeProjectIcons({'128': '../../../outside.png'})
    expect(projectIconDataUrl([companion, user])).toBeUndefined()

    fs.writeFileSync(path.join(user, 'images', 'icon.bmp'), pixel)
    writeProjectIcons({'128': 'images/icon.bmp'})
    expect(projectIconDataUrl([companion, user])).toBeUndefined()
  })

  it('stages a copy for the icon alone, and writes it beside the flags', () => {
    const icon = 'data:image/png;base64,AAAA'
    const next = stageCompanionForSession({
      extensionPaths: [companion, user],
      stageRoot: profile,
      icon
    })

    const staged = stagedCompanionPath(profile, companion)
    expect(next).toEqual([staged, user])
    expect(
      JSON.parse(
        fs.readFileSync(path.join(staged, COMPANION_SESSION_FLAGS_FILE), 'utf8')
      )
    ).toEqual({noOpen: false, startingUrl: false, icon})
  })

  it('gives a Firefox launch the project icon, and none under --no-open', async () => {
    writeProjectIcons({'128': 'images/large.png'})
    const firefoxProfile = path.join(root, 'profiles', 'firefox-profile', 'dev')
    const staged = stagedCompanionPath(firefoxProfile, companion)
    const launch = (noOpen: boolean) =>
      resolveFirefoxLaunchConfig(
        {options: {mode: 'development', context: root, output: {path: user}}},
        firefoxOptions({
          extension: [companion, user],
          browser: 'firefox',
          profile: firefoxProfile,
          noOpen,
          mode: 'development'
        })
      )
    const flags = () =>
      JSON.parse(
        fs.readFileSync(path.join(staged, COMPANION_SESSION_FLAGS_FILE), 'utf8')
      )

    expect((await launch(false)).extensionsToLoad).toEqual([staged, user])
    expect(flags()).toEqual({
      noOpen: false,
      startingUrl: false,
      icon: `data:image/png;base64,${pixel.toString('base64')}`
    })

    await launch(true)
    expect(flags()).toEqual({noOpen: true, startingUrl: false})
  })
})

describe('companionPathsForCdpLoad', () => {
  it('keeps the companions and drops the user dist and a theme', () => {
    const theme = path.join(root, 'extension-js-theme', 'dist', 'chromium')
    fs.mkdirSync(theme, {recursive: true})
    fs.writeFileSync(
      path.join(theme, 'manifest.json'),
      JSON.stringify({name: 'Theme', theme: {colors: {}}})
    )

    expect(companionPathsForCdpLoad([companion, theme, user], user)).toEqual([
      companion
    ])
  })

  it('keeps the theme for a browser that takes one over CDP', () => {
    const theme = path.join(root, 'extension-js-theme', 'dist', 'chrome')
    fs.mkdirSync(theme, {recursive: true})
    fs.writeFileSync(
      path.join(theme, 'manifest.json'),
      JSON.stringify({name: 'Theme', theme: {colors: {}}})
    )

    expect(
      companionPathsForCdpLoad([companion, theme, user], user, {
        keepTheme: true
      })
    ).toEqual([companion, theme])
  })

  it('keeps a path whose manifest cannot be read', () => {
    const unreadable = path.join(root, 'extension-js-other', 'dist', 'chromium')

    expect(companionPathsForCdpLoad([unreadable, user], user)).toEqual([
      unreadable
    ])
  })
})

describe('the launch configs load the staged companion under --no-open', () => {
  it('chromium loads the shared companion dist for yandex without --no-open', () => {
    const args = browserConfig(
      {
        options: {mode: 'development', context: root, output: {path: user}}
      },
      {extension: [companion, user], browser: 'yandex', profile},
      {provision: false}
    )
    const flag = args.find((a) => a.startsWith('--load-extension='))
    expect(flag).toBe(`--load-extension=${[companion, user].join()}`)
  })

  it('chromium points --load-extension at the copy inside the profile', () => {
    const args = browserConfig(
      {
        options: {mode: 'development', context: root, output: {path: user}}
      },
      {
        extension: [companion, user],
        browser: 'chromium',
        profile,
        noOpen: true
      },
      {provision: false}
    )
    const flag = args.find((a) => a.startsWith('--load-extension='))
    expect(flag).toBe(
      `--load-extension=${[stagedCompanionPath(profile, companion), user].join()}`
    )
  })

  it('chromium keeps the shared dist without --no-open', () => {
    const args = browserConfig(
      {
        options: {mode: 'development', context: root, output: {path: user}}
      },
      {extension: [companion, user], browser: 'chromium', profile},
      {provision: false}
    )
    const flag = args.find((a) => a.startsWith('--load-extension='))
    expect(flag).toBe(`--load-extension=${[companion, user].join()}`)
  })

  it('firefox hands the RDP install the copy inside the profile', async () => {
    const firefoxProfile = path.join(root, 'profiles', 'firefox-profile', 'dev')
    const config = await resolveFirefoxLaunchConfig(
      {
        options: {mode: 'development', context: root, output: {path: user}}
      },
      firefoxOptions({
        extension: [companion, user],
        browser: 'firefox',
        profile: firefoxProfile,
        noOpen: true,
        mode: 'development'
      }),
      {provision: false}
    )
    expect(config.profilePath).toBe(firefoxProfile)
    expect(config.extensionsToLoad).toEqual([
      stagedCompanionPath(firefoxProfile, companion),
      user
    ])
  })

  it('firefox hands the RDP install the copy when a starting URL is set', async () => {
    const firefoxProfile = path.join(root, 'profiles', 'firefox-profile', 'dev')
    const config = await resolveFirefoxLaunchConfig(
      {
        options: {mode: 'development', context: root, output: {path: user}}
      },
      firefoxOptions({
        extension: [companion, user],
        browser: 'firefox',
        profile: firefoxProfile,
        startingUrl: 'http://127.0.0.1:4330/',
        mode: 'development'
      }),
      {provision: false}
    )
    expect(config.extensionsToLoad).toEqual([
      stagedCompanionPath(firefoxProfile, companion),
      user
    ])
  })

  it('firefox keeps the shared dist without --no-open', async () => {
    const config = await resolveFirefoxLaunchConfig(
      {
        options: {mode: 'development', context: root, output: {path: user}}
      },
      firefoxOptions({
        extension: [companion, user],
        browser: 'firefox',
        profile: path.join(root, 'profiles', 'firefox-profile', 'dev'),
        mode: 'development'
      }),
      {provision: false}
    )
    expect(config.extensionsToLoad).toEqual([companion, user])
  })
})
