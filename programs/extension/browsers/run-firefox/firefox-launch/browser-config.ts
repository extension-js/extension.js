// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {humanLine, isDebug} from '../../../helpers/messaging'
import {
  projectIconDataUrl,
  stageCompanionForSession
} from '../../browsers-lib/companion-session'
import {
  type ConfigPreferencesRecord,
  configPreferencesNeedWarning,
  configSetPreferenceNames
} from '../../browsers-lib/config-preferences'
import * as messages from '../../browsers-lib/messages'
import {
  earlierManagedProfileBaseDir,
  managedProfileBaseDir
} from '../../browsers-lib/ready-stamp'
import {
  resolveProfileConfig,
  systemProfileEnvName
} from '../../browsers-lib/resolve-profile'
import {
  FIREFOX_LAUNCH_TAB_URL,
  resolveStartingUrl,
  toExtensionLoadList
} from '../../browsers-lib/runtime-options'
import {
  cleanupOldTempProfiles,
  filterBrowserFlags,
  parseEnvBrowserFlags
} from '../../browsers-lib/shared-utils'
import type {
  BrowserConfig,
  BrowserType,
  CompilationLike
} from '../../browsers-types'
import {getPreferences} from './master-preferences'
import {
  addSessionPreferences,
  profileHoldsPreferences,
  REMOTE_DEBUGGING_PREFERENCES,
  serializeUserJs
} from './session-preferences'

export type BrowserConfigOptions = {
  browser: BrowserType
  mode: 'development' | 'production' | 'none'
  browserFlags?: string[]
  excludeBrowserFlags?: string[]
  profile?: string | false
  persistProfile?: boolean
  preferences?: Record<string, unknown>
  startingUrl?: string
  port?: number | string
  noOpen?: boolean
  extension?: string | string[]
} & BrowserConfig & {
    keepProfileChanges?: boolean
    copyFromProfile?: string
    instanceId?: string
  }

export interface FirefoxLaunchConfig {
  // '' when the browser's own profile is used (no -profile argument).
  profilePath: string
  // The user's flags plus the starting URL, in the order the binary gets them.
  binaryArgs: string[]
  // The legacy `--binary-args=".." --profile=".." --verbose` string.
  config: string
  // The add-on dirs the RDP install offers, with the devtools companion
  // swapped for its per-session copy under --no-open. Empty when the caller
  // passed no extension.
  extensionsToLoad: string[]
  // What became of the config's preferences, absent when it sets none.
  configPreferences?: ConfigPreferencesRecord
}

function holdsFirefoxProfile(profilePath: string): boolean {
  return ['prefs.js', 'user.js'].some((name) =>
    fs.existsSync(path.join(profilePath, name))
  )
}

export interface FirefoxConfigMode {
  // false composes the same decision without creating the profile or writing
  // user.js, for a dry run that must print the plan and touch nothing.
  provision?: boolean
}

// The legacy string form; the launcher reads the structured result so it
// never re-parses this.
export async function browserConfig(
  compilation: CompilationLike,
  configOptions: BrowserConfigOptions
) {
  return (await resolveFirefoxLaunchConfig(compilation, configOptions)).config
}

export async function resolveFirefoxLaunchConfig(
  compilation: CompilationLike,
  configOptions: BrowserConfigOptions,
  mode: FirefoxConfigMode = {}
): Promise<FirefoxLaunchConfig> {
  const provision = mode.provision !== false
  const {browser, profile, browserFlags = []} = configOptions
  const binaryArgs: string[] = []
  // Shared semantics with the chromium launcher: exact or switch-prefix
  // (=/,) matching, applied to the user flag layer.
  const excludeFlags = configOptions.excludeBrowserFlags || []
  const filteredFlags = filterBrowserFlags(
    (browserFlags || []).map(String),
    excludeFlags
  )

  if (filteredFlags.length > 0) {
    binaryArgs.push(...filteredFlags)
  }

  // Environment escape hatch (see parseEnvBrowserFlags): appended after config
  // browserFlags and NOT subject to excludeBrowserFlags. The env is explicit.
  binaryArgs.push(...parseEnvBrowserFlags(process.env.EXTENSION_BROWSER_FLAGS))

  // The starting URL waits for the add-on: the launch opens a blank tab and
  // the debugger opens the URL once the add-on's background runs. Loaded from
  // the argv it raced the install and missed document_start content scripts.
  if (resolveStartingUrl(configOptions)) {
    binaryArgs.push('--url', FIREFOX_LAUNCH_TAB_URL)
  }

  const outPath =
    compilation.options.output?.path ||
    path.resolve(process.cwd(), 'dist/firefox')
  const useSystemProfile = Boolean(systemProfileEnvName())

  const contextDir = compilation?.options?.context || process.cwd()

  const shownPath = (p: string) => {
    try {
      const rel = path.relative(contextDir, p)

      return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p
    } catch {
      return p
    }
  }

  const managedBaseDir = managedProfileBaseDir(outPath, String(browser))

  // One shared decision about what profile this run gets; the launcher only
  // expresses the result as a Firefox --profile.
  const resolved = resolveProfileConfig({
    rawProfile: profile,
    managedBaseDir,
    earlierManagedBaseDir: earlierManagedProfileBaseDir(
      outPath,
      String(browser)
    ),
    useSystemProfile,
    persistProfile: configOptions.persistProfile,
    keepProfileChanges: configOptions.keepProfileChanges,
    copyFromProfile: configOptions.copyFromProfile,
    // Resolve relative profile paths against the compilation context, not cwd():
    // otherwise sequential examples collapse onto one shared profile.
    resolveExplicit: (trimmedProfile) =>
      path.isAbsolute(trimmedProfile)
        ? trimmedProfile
        : path.resolve(contextDir, trimmedProfile),
    provision,
    projectDir: contextDir,
    browser: String(browser)
  })

  const profilePath: string = resolved.profilePath

  if (resolved.kind === 'managed' && provision) {
    // Profile provisioning is an internal step; surface it only under --debug.
    if (isDebug()) {
      humanLine(messages.creatingUserProfile(shownPath(profilePath)))
    }

    if (!resolved.persisted) {
      try {
        const maxAgeHours = parseInt(
          String(process.env.EXTENSION_TMP_PROFILE_MAX_AGE_HOURS || ''),
          10
        )
        cleanupOldTempProfiles(
          managedBaseDir,
          path.basename(profilePath),
          Number.isFinite(maxAgeHours) ? maxAgeHours : 12
        )
      } catch {
        // Ignore
      }
    }
  }

  // An explicit path that already holds a Firefox profile is the developer's
  // own: its user.js lines and caches stay, as on the Chromium side.
  const ownsProfilePrefs =
    resolved.kind !== 'explicit' || !holdsFirefoxProfile(profilePath)

  const configNames = configSetPreferenceNames(configOptions?.preferences)
  let configPreferences: ConfigPreferencesRecord | undefined

  if (profilePath && provision) {
    try {
      fs.mkdirSync(profilePath, {recursive: true})
    } catch {
      // Ignore
    }
  }

  if (profilePath && provision && ownsProfilePrefs) {
    // A pinned/persisted profile can serve STALE extension code out of Firefox's
    // startupCache across a full dev restart; the cache is always safe to drop.
    try {
      fs.rmSync(path.join(profilePath, 'startupCache'), {
        recursive: true,
        force: true
      })
    } catch {
      // best-effort; a locked live profile keeps its cache
    }

    try {
      const prefs = getPreferences(
        configOptions?.preferences || {},
        String(browser)
      )

      fs.writeFileSync(
        path.join(profilePath, 'user.js'),
        serializeUserJs(prefs)
      )

      if (configNames.length > 0) {
        configPreferences = {
          names: configNames,
          result: 'written',
          file: 'user.js'
        }
      }
    } catch (error) {
      if (configNames.length > 0) {
        configPreferences = {
          names: configNames,
          result: 'write-failed',
          file: 'user.js',
          error: error instanceof Error ? error.message : String(error)
        }
      }
    }
  }

  if (profilePath && provision && !ownsProfilePrefs && configNames.length > 0) {
    configPreferences = {
      names: configNames,
      result: profileHoldsPreferences(
        profilePath,
        (configOptions?.preferences || {}) as Record<string, unknown>,
        configNames
      )
        ? 'already-set'
        : 'skipped-existing-profile',
      file: 'user.js'
    }
  }

  if (configPreferencesNeedWarning(configPreferences)) {
    humanLine(
      messages.configPreferencesNotApplied(
        shownPath(profilePath),
        configPreferences
      )
    )
  }

  // Firefox caches each add-on's parsed manifest by id and version and drops
  // it only on an upgrade. A dev build and a production build share both, so
  // a fresh install read the last run's manifest. Its other caches stay.
  if (profilePath && provision && !ownsProfilePrefs) {
    try {
      fs.rmSync(path.join(profilePath, 'startupCache', 'webext.sc.lz4'), {
        force: true
      })
    } catch {
      // best-effort; a locked live profile keeps its cache
    }
  }

  // Firefox has no flag for these, and without them the debugger server never
  // listens, so the extension would silently not load in the profile.
  if (profilePath && provision && !ownsProfilePrefs) {
    try {
      addSessionPreferences(profilePath, REMOTE_DEBUGGING_PREFERENCES)

      humanLine(
        messages.firefoxProfileRemoteDebuggingOn(shownPath(profilePath))
      )
    } catch (error) {
      throw new Error(
        messages.firefoxProfilePreferencesNotWritable(
          shownPath(profilePath),
          error
        )
      )
    }
  }

  // Same reason as the Chromium side: the companion reads a flag file from a
  // per-session copy, and the profile dir is the one place only this run owns.
  // The starting URL lands in the launch tab after the add-on installs, so
  // the companion's first-run welcome page has to open behind it.
  // Firefox lets no add-on read another's files, so the welcome page gets
  // the project's icon through the same copy.
  const extensionPaths = configOptions.extension
    ? toExtensionLoadList(configOptions.extension)
    : []
  const extensionsToLoad = stageCompanionForSession({
    extensionPaths,
    noOpen: configOptions.noOpen,
    startingUrl: Boolean(resolveStartingUrl(configOptions)),
    stageRoot: profilePath || undefined,
    provision,
    icon: configOptions.noOpen ? undefined : projectIconDataUrl(extensionPaths)
  })

  const parts = ['--verbose']

  if (binaryArgs.length > 0) {
    parts.unshift(`--binary-args="${binaryArgs.join(' ')}"`)
  }

  if (profilePath) {
    parts.splice(1, 0, `--profile="${profilePath}"`)
  }

  return {
    profilePath,
    binaryArgs,
    config: parts.join(' '),
    extensionsToLoad,
    ...(configPreferences ? {configPreferences} : {})
  }
}
