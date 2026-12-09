import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {withDarkMode} from '../../../../develop/lib/dark-mode'
import type {CompilationLike} from '../../browsers-types'
import {
  type BrowserConfigOptions,
  resolveFirefoxLaunchConfig
} from '../../run-firefox/firefox-launch/browser-config'
import {removeSessionPreferences} from '../../run-firefox/firefox-launch/session-preferences'

// A partial host, cast once.
function host(fields: Partial<BrowserConfigOptions>): BrowserConfigOptions {
  return fields as BrowserConfigOptions
}

const OWN_USER_JS = 'user_pref("my.own.pref", true);\n'

describe('firefox explicit profile preferences', () => {
  let scratch: string

  beforeEach(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-fx-explicit-'))
  })

  afterEach(() => {
    fs.rmSync(scratch, {recursive: true, force: true})
  })

  function makeCompilation(): CompilationLike {
    const project = path.join(scratch, 'project')

    return {
      options: {
        context: project,
        output: {path: path.join(project, 'dist', 'firefox')}
      }
    }
  }

  const REMOTE_DEBUGGING_LINES = [
    'user_pref("devtools.chrome.enabled", true);',
    'user_pref("devtools.debugger.prompt-connection", false);',
    'user_pref("devtools.debugger.remote-enabled", true);'
  ]

  function launchOn(profile: string) {
    return resolveFirefoxLaunchConfig(
      makeCompilation(),
      host({
        extension: '/ext',
        browser: 'firefox',
        profile,
        preferences: {'ui.systemUsesDarkTheme': 1}
      })
    )
  }

  it('adds only the remote debugging prefs to a profile the developer owns', async () => {
    const profile = path.join(scratch, 'real-profile')
    fs.mkdirSync(path.join(profile, 'startupCache'), {recursive: true})
    fs.writeFileSync(
      path.join(profile, 'prefs.js'),
      'user_pref("browser.startup.page", 3);\n'
    )

    fs.writeFileSync(path.join(profile, 'user.js'), OWN_USER_JS)
    fs.writeFileSync(
      path.join(profile, 'startupCache', 'startupCache.8.little'),
      'cache'
    )

    const launch = await launchOn(profile)

    expect(launch.profilePath).toBe(profile)

    const userJs = fs.readFileSync(path.join(profile, 'user.js'), 'utf8')
    expect(userJs.startsWith(OWN_USER_JS)).toBe(true)

    // Without these three the debugger server never listens and the add-on
    // install has nothing to connect to.
    for (const line of REMOTE_DEBUGGING_LINES) expect(userJs).toContain(line)

    expect(userJs.match(/user_pref\(/g)).toHaveLength(
      1 + REMOTE_DEBUGGING_LINES.length
    )

    expect(fs.readFileSync(path.join(profile, 'prefs.js'), 'utf8')).toBe(
      'user_pref("browser.startup.page", 3);\n'
    )

    expect(
      fs.existsSync(path.join(profile, 'startupCache', 'startupCache.8.little'))
    ).toBe(true)
  })

  it('drops the add-on manifest cache from a profile the developer owns', async () => {
    const profile = path.join(scratch, 'dev-owned-profile')
    const cache = path.join(profile, 'startupCache')
    fs.mkdirSync(cache, {recursive: true})
    fs.writeFileSync(path.join(profile, 'prefs.js'), '// Mozilla\n')
    fs.writeFileSync(path.join(cache, 'startupCache.8.little'), 'cache')
    fs.writeFileSync(
      path.join(cache, 'webext.sc.lz4'),
      'content_scripts/content-0.62b25f00.js'
    )

    await launchOn(profile)

    expect(fs.existsSync(path.join(cache, 'webext.sc.lz4'))).toBe(false)
    expect(fs.existsSync(path.join(cache, 'startupCache.8.little'))).toBe(true)
  })

  // Firefox keys its manifest cache on add-on id and version, which a dev
  // build and a production build of one extension share. The start run then
  // ran the dev manifest, naming a hashed content script that was gone.
  it('starts a production build on the profile a dev run used without the dev manifest', async () => {
    const profile = path.join(scratch, 'shared-profile')
    const cache = path.join(profile, 'startupCache', 'webext.sc.lz4')

    const launchFor = (mode: 'development' | 'production') => {
      const compilation = makeCompilation()
      compilation.options.mode = mode

      return resolveFirefoxLaunchConfig(
        compilation,
        host({
          extension: '/ext',
          browser: 'firefox',
          profile
        })
      )
    }

    await launchFor('development')
    // What the dev run's Firefox left behind when it quit.
    fs.writeFileSync(path.join(profile, 'prefs.js'), '// Mozilla\n')
    fs.mkdirSync(path.dirname(cache), {recursive: true})
    fs.writeFileSync(cache, 'content_scripts/content-0.62b25f00.js')

    await launchFor('production')

    expect(fs.existsSync(cache)).toBe(false)
  })

  it('hands the developer their user.js back byte for byte when the session ends', async () => {
    const profile = path.join(scratch, 'real-profile')
    const ownWithoutFinalNewline = 'user_pref("my.own.pref", true);'
    fs.mkdirSync(profile, {recursive: true})
    fs.writeFileSync(path.join(profile, 'user.js'), ownWithoutFinalNewline)

    // A relaunch over a block a crashed session left replaces it.
    await launchOn(profile)
    await launchOn(profile)

    const during = fs.readFileSync(path.join(profile, 'user.js'), 'utf8')
    expect(during.match(/devtools\.debugger\.remote-enabled/g)).toHaveLength(1)

    removeSessionPreferences(profile)

    expect(fs.readFileSync(path.join(profile, 'user.js'), 'utf8')).toBe(
      ownWithoutFinalNewline
    )
  })

  it('leaves no user.js behind in a profile that had none', async () => {
    const profile = path.join(scratch, 'prefs-only-profile')
    fs.mkdirSync(profile, {recursive: true})
    fs.writeFileSync(path.join(profile, 'prefs.js'), '// Mozilla\n')

    await launchOn(profile)

    const userJs = fs.readFileSync(path.join(profile, 'user.js'), 'utf8')
    for (const line of REMOTE_DEBUGGING_LINES) expect(userJs).toContain(line)

    removeSessionPreferences(profile)

    expect(fs.existsSync(path.join(profile, 'user.js'))).toBe(false)
  })

  it('says so when it switches remote debugging on in that profile', async () => {
    const profile = path.join(scratch, 'real-profile')
    fs.mkdirSync(profile, {recursive: true})
    fs.writeFileSync(path.join(profile, 'prefs.js'), '// Mozilla\n')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      await launchOn(profile)

      const printed = log.mock.calls.map((call) => String(call[0])).join('\n')
      expect(printed).toMatch(/Remote debugging is switched on/)
      expect(printed).toContain(profile)
    } finally {
      log.mockRestore()
    }
  })

  it('seeds an explicit directory that holds no profile yet', async () => {
    const profile = path.join(scratch, 'fresh-profile')

    const launch = await resolveFirefoxLaunchConfig(
      makeCompilation(),
      host({
        extension: '/ext',
        browser: 'firefox',
        profile
      })
    )

    expect(launch.profilePath).toBe(profile)
    const userJs = fs.readFileSync(path.join(profile, 'user.js'), 'utf8')
    expect(userJs).toContain(
      'user_pref("xpinstall.signatures.required", false);'
    )

    expect(userJs).toContain(
      'user_pref("devtools.debugger.remote-enabled", true);'
    )
  })

  it('writes the full pref set into a managed profile and drops its startupCache', async () => {
    const compilation = makeCompilation()
    const managed = path.join(
      scratch,
      'project',
      'dist',
      'extension-js',
      'profiles',
      'firefox-profile',
      'dev'
    )
    fs.mkdirSync(path.join(managed, 'startupCache'), {recursive: true})
    fs.writeFileSync(path.join(managed, 'startupCache', 'stale.bin'), 'stale')
    fs.writeFileSync(path.join(managed, 'user.js'), OWN_USER_JS)

    const launch = await resolveFirefoxLaunchConfig(
      compilation,
      host({
        extension: '/ext',
        browser: 'firefox',
        keepProfileChanges: true
      })
    )

    expect(launch.profilePath).toBe(managed)
    const userJs = fs.readFileSync(path.join(managed, 'user.js'), 'utf8')
    expect(userJs).not.toContain('my.own.pref')
    expect(userJs).toContain(
      'user_pref("xpinstall.signatures.required", false);'
    )

    expect(userJs).toContain(
      'user_pref("devtools.debugger.prompt-connection", false);'
    )

    expect(fs.existsSync(path.join(managed, 'startupCache'))).toBe(false)
  })

  it('says the config preferences were skipped on a profile the developer owns', async () => {
    const profile = path.join(scratch, 'own-profile')
    fs.mkdirSync(profile, {recursive: true})
    fs.writeFileSync(path.join(profile, 'prefs.js'), '')

    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line) => {
      lines.push(String(line))
    })

    const config = await launchOn(profile)

    vi.restoreAllMocks()

    expect(config.configPreferences).toEqual({
      names: ['ui.systemUsesDarkTheme'],
      result: 'skipped-existing-profile',
      file: 'user.js'
    })

    expect(
      lines.filter((line) =>
        line.includes('The preference from extension.config.js was not applied')
      )
    ).toHaveLength(1)

    expect(lines.join('\n')).toContain('ui.systemUsesDarkTheme')
  })

  // A kept profile is launched again and again, and each launch after the
  // first found its own preference there and still warned it was missing.
  it('says already set, with no warning, on a profile that holds the config preferences', async () => {
    const lines: string[] = []

    for (const [name, files] of [
      ['in-user-js', {'user.js': 'user_pref("ui.systemUsesDarkTheme", 1);\n'}],
      ['in-prefs-js', {'prefs.js': 'user_pref("ui.systemUsesDarkTheme", 1);\n'}]
    ] as const) {
      const profile = path.join(scratch, name)
      fs.mkdirSync(profile, {recursive: true})
      fs.writeFileSync(path.join(profile, 'prefs.js'), '')

      for (const [file, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(profile, file), content)
      }

      vi.spyOn(console, 'log').mockImplementation((line) => {
        lines.push(String(line))
      })

      const config = await launchOn(profile)

      vi.restoreAllMocks()

      expect(config.configPreferences).toEqual({
        names: ['ui.systemUsesDarkTheme'],
        result: 'already-set',
        file: 'user.js'
      })
    }

    expect(lines.join('\n')).not.toContain('was not applied')
  })

  it('says skipped when user.js holds another value than prefs.js agrees on', async () => {
    const profile = path.join(scratch, 'other-value')
    fs.mkdirSync(profile, {recursive: true})
    fs.writeFileSync(
      path.join(profile, 'prefs.js'),
      'user_pref("ui.systemUsesDarkTheme", 1);\n'
    )

    fs.writeFileSync(
      path.join(profile, 'user.js'),
      'user_pref("ui.systemUsesDarkTheme", 0);\n'
    )

    vi.spyOn(console, 'log').mockImplementation(() => {})

    const config = await launchOn(profile)

    vi.restoreAllMocks()

    expect(config.configPreferences?.result).toBe('skipped-existing-profile')
  })

  it('says the config preferences were written to a profile it creates', async () => {
    const profile = path.join(scratch, 'new-profile')
    const config = await launchOn(profile)

    expect(config.configPreferences).toEqual({
      names: ['ui.systemUsesDarkTheme'],
      result: 'written',
      file: 'user.js'
    })

    expect(fs.readFileSync(path.join(profile, 'user.js'), 'utf8')).toContain(
      'ui.systemUsesDarkTheme'
    )
  })

  it('names only the preferences the config set, not the defaults merged in beside them', async () => {
    const profile = path.join(scratch, 'own-dark-profile')
    fs.mkdirSync(profile, {recursive: true})
    fs.writeFileSync(path.join(profile, 'prefs.js'), '')

    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line) => {
      lines.push(String(line))
    })

    const config = await resolveFirefoxLaunchConfig(
      makeCompilation(),
      host({
        extension: '/ext',
        browser: 'firefox',
        profile,
        preferences: withDarkMode({
          browser: 'firefox',
          preferences: {'ui.systemUsesDarkTheme': 1}
        }).preferences
      })
    )

    vi.restoreAllMocks()

    expect(config.configPreferences?.names).toEqual(['ui.systemUsesDarkTheme'])
    expect(lines.join('\n')).not.toContain('devtools.theme')
  })

  it('names nothing when only the merged defaults are there', async () => {
    const config = await resolveFirefoxLaunchConfig(
      makeCompilation(),
      host({
        extension: '/ext',
        browser: 'firefox',
        profile: path.join(scratch, 'dark-only-profile'),
        preferences: withDarkMode({browser: 'firefox', preferences: {}})
          .preferences
      })
    )

    expect('configPreferences' in config).toBe(false)
    expect(
      fs.readFileSync(
        path.join(scratch, 'dark-only-profile', 'user.js'),
        'utf8'
      )
    ).toContain('devtools.theme')
  })

  it('stamps no record for a config with no preferences', async () => {
    const none = await resolveFirefoxLaunchConfig(
      makeCompilation(),
      host({
        extension: '/ext',
        browser: 'firefox',
        profile: path.join(scratch, 'plain-profile')
      })
    )

    expect('configPreferences' in none).toBe(false)
  })
})
