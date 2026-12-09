// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {CODES, humanLine, isDebug} from '../../../helpers/messaging'
import {
  stageCompanionForSession,
  stageRootWithoutProfile
} from '../../browsers-lib/companion-session'
import {
  type ConfigPreferencesRecord,
  configPreferencesNeedWarning,
  holdsEveryPreference,
  preferenceLeafPaths
} from '../../browsers-lib/config-preferences'
import * as messages from '../../browsers-lib/messages'
import {
  type DevAdditionEntry,
  earlierManagedProfileBaseDir,
  managedProfileBaseDir
} from '../../browsers-lib/ready-stamp'
import {resolveProfileConfig} from '../../browsers-lib/resolve-profile'
import {
  LAUNCH_TAB_URL,
  resolveStartingUrl,
  toExtensionLoadList
} from '../../browsers-lib/runtime-options'
import {
  cleanupOldTempProfiles,
  deriveDebugPortWithInstance,
  filterBrowserFlags,
  isHeadlessGuardRequested,
  launchIsHeadless,
  mergeChromiumFeatureSwitches,
  parseEnvBrowserFlags,
  prepareChromiumProfileForLaunch
} from '../../browsers-lib/shared-utils'
import type {
  CompilationLike,
  DefaultBrowserFlags,
  PluginInterface
} from '../../browsers-types'
import {defaultChromiumOutputPath} from './extension-output-path'
import {
  chromeMasterPreferences,
  edgeMasterPreferences,
  getForkPreferences
} from './master-preferences'

export const SILENT_DEBUGGER_FLAG = '--silent-debugger-extension-api'

// Chrome for Testing holds the infobar slot with its own buttonless notice,
// and the debugging bar waits behind it for good unless that notice is off.
export const DISABLE_INFOBARS_FLAG = '--disable-infobars'

export const DEFAULT_BROWSER_FLAGS: DefaultBrowserFlags[] = [
  '--no-first-run',
  '--disable-client-side-phishing-detection',
  '--disable-sync',
  // Disable some built-in extensions that aren't affected by '--disable-extensions'
  '--disable-component-extensions-with-background-pages',
  '--disable-default-apps',
  // Disables the Discover feed on NTP
  '--disable-features=InterestFeedContentSuggestions',
  // Disables Chrome translation, both the manual option and the popup prompt when a
  // page with differing language is detected.
  '--disable-features=Translate',
  '--hide-scrollbars',
  '--no-default-browser-check',
  // Avoids blue bubble "user education" nudges
  // (eg., "... give your browser a new look", Memory Saver)
  '--ash-no-nudges',
  '--disable-search-engine-choice-screen',
  // Avoid the macOS incoming-connections dialog and disable the Chrome Media
  // Router's background cast-discovery networking.
  '--disable-features=MediaRoute',
  // Use mock keychain on Mac to prevent the blocking permissions dialog about
  // "Chrome wants to use your confidential information stored in your keychain"
  '--use-mock-keychain',
  // Disable various background network services, including extension updating,
  // safe browsing service, upgrade detector, translate, UMA
  '--disable-background-networking',
  // Disable crashdump collection (reporting is already disabled in Chromium)
  '--disable-breakpad',
  // Don't update the browser 'components' listed at chrome://components/
  '--disable-component-update',
  // Disables Domain Reliability Monitoring, which tracks whether the browser
  // has difficulty contacting Google-owned sites and uploads reports to Google.
  '--disable-domain-reliability',
  // Don't send hyperlink auditing pings
  '--no-pings',
  // Ensure the side panel is visible. This is used for testing the side panel feature.
  '--enable-features=SidePanelUpdates',
  // Disable the load extension command line switch
  '--disable-features=DisableLoadExtensionCommandLineSwitch',
  // Chromium 152+ disables unpacked developer extensions on the first
  // runtime.reload(), permanently killing the extension mid dev session.
  '--disable-features=ExtensionDisableUnsupportedDeveloper',
  // Chromium 126+ lists an unpacked extension as unsafe on chrome://extensions
  // after a reload, asking the developer to remove their own work in progress.
  '--disable-features=SafetyHubExtensionsOffStoreTrigger',
  // Allow CDP-based extension management (Extensions.loadUnpacked, etc.)
  // Required since Chrome 126+ for reliable CDP extension operations
  '--enable-unsafe-extension-debugging',
  // Suppress the "X is debugging this browser" infobar so real logins
  // (claude.ai, Google, etc.) aren't pushed behind a persistent banner.
  SILENT_DEBUGGER_FLAG
]

function manifestDeclaresDebugger(extensionPath: string): boolean {
  try {
    const manifest: unknown = JSON.parse(
      fs.readFileSync(path.join(extensionPath, 'manifest.json'), 'utf8')
    )
    if (!isPlainObject(manifest)) return false

    return [manifest.permissions, manifest.optional_permissions].some(
      (list) => Array.isArray(list) && list.includes('debugger')
    )
  } catch {
    return false
  }
}

// An extension that attaches chrome.debugger has to handle the Cancel button
// on Chrome's debugging bar, so a session loading one must show that bar.
export function declaresDebuggerPermission(extensionPaths: string[]): boolean {
  return extensionPaths.some((extensionPath) =>
    manifestDeclaresDebugger(String(extensionPath))
  )
}

// The verdict a session reports about the flag: whether this launch passes
// it, what decided that, and the one change that flips it.
export function silentDebuggerFlagReport(
  chromiumConfig: string[],
  extensionPaths: string[]
): DevAdditionEntry {
  const base = {kind: 'browser_flag', value: SILENT_DEBUGGER_FLAG}
  const applied = chromiumConfig.includes(SILENT_DEBUGGER_FLAG)
  const declared = declaresDebuggerPermission(extensionPaths)

  if (applied && declared) {
    return {
      ...base,
      applied,
      cause: 'browser-flags',
      reason:
        'browserFlags or EXTENSION_BROWSER_FLAGS passes it, so the debugging bar stays hidden although the manifest declares "debugger"',
      change:
        'remove the flag from browserFlags in extension.config.js, or from EXTENSION_BROWSER_FLAGS, to show the bar'
    }
  }

  if (applied) {
    return {
      ...base,
      applied,
      cause: 'default',
      reason:
        'hides the bar Chrome shows while an extension is attached through chrome.debugger, so that bar and its Cancel button never show in this browser',
      change:
        'declare "debugger" under permissions or optional_permissions in manifest.json, or list the flag under excludeBrowserFlags in extension.config.js'
    }
  }

  if (declared) {
    return {
      ...base,
      applied,
      cause: 'debugger-permission',
      reason: chromiumConfig.includes(DISABLE_INFOBARS_FLAG)
        ? 'the manifest declares "debugger", so the debugging bar and its Cancel button show as they do for a user'
        : `the manifest declares "debugger", so the debugging bar is asked for, but without ${DISABLE_INFOBARS_FLAG} Chrome for Testing keeps it queued behind its own testing notice`,
      change:
        'list the flag under browserFlags in extension.config.js to hide the bar'
    }
  }

  return {
    ...base,
    applied,
    cause: 'exclude-browser-flags',
    reason: 'excludeBrowserFlags lists it, so the debugging bar shows',
    change:
      'remove the flag from excludeBrowserFlags in extension.config.js to hide the bar'
  }
}

// The companion verdict: whether the launch clears the notices that would
// hold the debugging bar back, and what else that flag hides.
export function disableInfobarsFlagReport(
  chromiumConfig: string[],
  extensionPaths: string[]
): DevAdditionEntry | null {
  const base = {kind: 'browser_flag', value: DISABLE_INFOBARS_FLAG}
  const applied = chromiumConfig.includes(DISABLE_INFOBARS_FLAG)
  const declared = declaresDebuggerPermission(extensionPaths)

  if (applied && declared) {
    return {
      ...base,
      applied,
      cause: 'debugger-permission',
      reason:
        'the manifest declares "debugger", and Chrome for Testing keeps the debugging bar queued behind its own testing notice. This flag hides every infobar that has no button, that notice and the unsupported command-line flag warning included, so the bar and its Cancel button can show. Other Chromium builds honor it only in headless',
      change:
        'list the flag under excludeBrowserFlags in extension.config.js to keep those notices'
    }
  }

  if (applied) {
    return {
      ...base,
      applied,
      cause: 'browser-flags',
      reason:
        'browserFlags or EXTENSION_BROWSER_FLAGS passes it, so infobars that have no button stay hidden',
      change:
        'remove the flag from browserFlags in extension.config.js, or from EXTENSION_BROWSER_FLAGS, to show them'
    }
  }

  if (!declared) return null

  return {
    ...base,
    applied,
    cause: 'exclude-browser-flags',
    reason:
      'excludeBrowserFlags lists it, so on Chrome for Testing the debugging bar stays queued behind the testing notice and its Cancel button cannot be reached',
    change:
      'remove the flag from excludeBrowserFlags in extension.config.js to show the debugging bar'
  }
}

// A window a person watches must play sound, so only an unattended launch
// is muted.
export const HEADLESS_ONLY_BROWSER_FLAGS = ['--mute-audio']

const AUTOMATION_CONTROLLED = 'AutomationControlled'
const DISABLE_BLINK_FEATURES = '--disable-blink-features='

// The CDP pipe the controller rides makes Chromium report navigator.webdriver
// as true, and sites such as YouTube then refuse to play. A headed window
// clears it unless the launch asked for automation itself.
function asksForAutomation(flags: string[]) {
  return flags.some(
    (flag) =>
      flag === '--enable-automation' ||
      (flag.startsWith('--enable-blink-features=') &&
        flag
          .slice('--enable-blink-features='.length)
          .split(',')
          .some((name) => name.trim() === AUTOMATION_CONTROLLED))
  )
}

function withBlinkFeatureDisabled(flags: string[], feature: string) {
  const values: string[] = []
  let at = -1
  const rest: string[] = []

  for (const flag of flags) {
    if (!flag.startsWith(DISABLE_BLINK_FEATURES)) {
      rest.push(flag)
      continue
    }

    if (at < 0) at = rest.length

    for (const value of flag.slice(DISABLE_BLINK_FEATURES.length).split(',')) {
      const trimmed = value.trim()
      if (trimmed && !values.includes(trimmed)) values.push(trimmed)
    }
  }

  if (!values.includes(feature)) values.push(feature)

  rest.splice(
    at < 0 ? rest.length : at,
    0,
    DISABLE_BLINK_FEATURES + values.join(',')
  )

  return rest
}

export function applyLaunchModeFlags(
  flags: string[],
  excludeFlags: string[] = []
): string[] {
  if (launchIsHeadless(flags)) {
    const muted = filterBrowserFlags(HEADLESS_ONLY_BROWSER_FLAGS, excludeFlags)

    return [...flags, ...muted.filter((flag) => !flags.includes(flag))]
  }

  if (asksForAutomation(flags)) return flags

  const clearWebdriver = `${DISABLE_BLINK_FEATURES}${AUTOMATION_CONTROLLED}`
  if (!filterBrowserFlags([clearWebdriver], excludeFlags).length) return flags

  return withBlinkFeatureDisabled(flags, AUTOMATION_CONTROLLED)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function deepMergePreferences(
  base: Record<string, unknown>,
  custom: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {...base}

  for (const [key, value] of Object.entries(custom)) {
    const current = merged[key]

    if (isPlainObject(current) && isPlainObject(value)) {
      merged[key] = deepMergePreferences(current, value)
      continue
    }

    merged[key] = value
  }

  return merged
}

export function getChromiumMasterPreferences(
  browser: PluginInterface['browser']
): Record<string, unknown> {
  const base =
    browser === 'edge' ? edgeMasterPreferences : chromeMasterPreferences

  return deepMergePreferences(base, getForkPreferences(browser))
}

const CHROMIUM_PREFERENCES_FILE = 'Default/Preferences'

function readPreferencesFile(
  preferencesPath: string
): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'))

    return isPlainObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

// An existing Preferences file belongs to whoever owns the profile, except
// when this run just copied it in: a seeded profile is ours, so our keys win.
export function seedChromiumPreferences(
  profilePath: string,
  browser: PluginInterface['browser'],
  customPreferences: unknown,
  seededByUs: boolean
): ConfigPreferencesRecord | undefined {
  const preferencesPath = path.join(profilePath, 'Default', 'Preferences')
  const hasPreferences = fs.existsSync(preferencesPath)
  const custom = isPlainObject(customPreferences) ? customPreferences : {}
  const leaves = preferenceLeafPaths(custom)
  const names = leaves.map((leaf) => leaf.join('.'))

  if (hasPreferences && !seededByUs) {
    if (names.length === 0) return undefined

    // A kept profile that an earlier run seeded still holds the values.
    const existing = readPreferencesFile(preferencesPath)

    return {
      names,
      result: holdsEveryPreference(existing, custom, leaves)
        ? 'already-set'
        : 'skipped-existing-profile',
      file: CHROMIUM_PREFERENCES_FILE
    }
  }

  const basePreferences = getChromiumMasterPreferences(browser)
  const ourPreferences = deepMergePreferences(basePreferences, custom)
  const copied = hasPreferences ? readPreferencesFile(preferencesPath) : null
  const mergedPreferences = copied
    ? deepMergePreferences(copied, ourPreferences)
    : ourPreferences

  fs.mkdirSync(path.dirname(preferencesPath), {recursive: true})
  fs.writeFileSync(preferencesPath, JSON.stringify(mergedPreferences), 'utf8')

  return names.length > 0
    ? {names, result: 'written', file: CHROMIUM_PREFERENCES_FILE}
    : undefined
}

export interface BrowserConfigMode {
  // false composes the launch flags without provisioning the profile, for a
  // dry run that must print the plan and touch nothing.
  provision?: boolean
  // A run-only launch opens the debugging wire too, so it can ask the browser
  // whether it took the guest instead of trusting --load-extension.
  cdp?: boolean
  // Told what became of the config's preferences, for the ready contract.
  onConfigPreferences?: (record: ConfigPreferencesRecord) => void
}

// The argv a launch hands the binary: the composed flags, then the starting
// URL as Chromium's positional argument. The dry run prints this; the spawn
// runs it. --no-open drops the URL, matching Gecko. With a debugging wire the
// argv opens about:blank and the wire opens the URL once the extension's
// background is up, since a page loaded from the argv races the install and
// misses its document_start content scripts.
export function chromiumLaunchPlan(
  binary: string,
  chromiumConfig: string[],
  startingUrl?: string,
  noOpen?: boolean
): {binary: string; args: string[]} {
  const startUrl = resolveStartingUrl({startingUrl, noOpen})
  const launchUrl =
    startUrl &&
    chromiumConfig.some((flag) => flag.startsWith('--remote-debugging-'))
      ? LAUNCH_TAB_URL
      : startUrl

  return {
    binary,
    args: launchUrl ? [...chromiumConfig, launchUrl] : [...chromiumConfig]
  }
}

export function browserConfig(
  compilation: CompilationLike,
  configOptions: PluginInterface,
  mode: BrowserConfigMode = {}
) {
  const provision = mode.provision !== false
  const extensionsToLoad = toExtensionLoadList(configOptions.extension)

  const wantsCdp =
    compilation?.options?.mode === 'development' || mode.cdp === true
  const rawProfile = configOptions.profile
  const useSystemProfile =
    String(
      process.env.EXTENSION_USE_SYSTEM_PROFILE ||
        process.env.EXTJS_USE_SYSTEM_PROFILE ||
        ''
    )
      .toLowerCase()
      .trim() === 'true'

  const contextDir = compilation?.options?.context || process.cwd()

  const shownPath = (p: string) => {
    try {
      const rel = path.relative(contextDir, p)

      return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p
    } catch {
      return p
    }
  }

  const outPath =
    compilation?.options?.output?.path || defaultChromiumOutputPath()
  const managedBaseDir = managedProfileBaseDir(
    outPath,
    String(configOptions.browser)
  )

  // One shared decision about what profile this run gets; the launcher only
  // expresses the result as Chromium launch args.
  const resolved = resolveProfileConfig({
    rawProfile,
    managedBaseDir,
    earlierManagedBaseDir: earlierManagedProfileBaseDir(
      outPath,
      String(configOptions.browser)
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
    browser: String(configOptions.browser)
  })

  const userProfilePath = resolved.profilePath

  if (resolved.kind === 'managed' && provision) {
    // Profile provisioning is an internal step; surface it only under --debug.
    if (isDebug()) {
      humanLine(messages.creatingUserProfile(shownPath(userProfilePath)))
    }

    if (!resolved.persisted) {
      try {
        const maxAgeHours = parseInt(
          String(process.env.EXTENSION_TMP_PROFILE_MAX_AGE_HOURS || ''),
          10
        )
        cleanupOldTempProfiles(
          managedBaseDir,
          path.basename(userProfilePath),
          Number.isFinite(maxAgeHours) ? maxAgeHours : 12
        )
      } catch {
        // Ignore
      }
    }
  }

  // Seed Chromium profile preferences once for managed/explicit profile paths.
  // This ensures extension developer mode defaults are present on fresh runs.
  if (userProfilePath && provision) {
    // A --profile pointing at a FILE made mkdir throw EEXIST as a raw stack,
    // naming no flag, after the card had already announced the session.
    if (
      fs.existsSync(userProfilePath) &&
      !fs.statSync(userProfilePath).isDirectory()
    ) {
      throw Object.assign(
        new Error(messages.profilePathIsNotADirectory(userProfilePath)),
        {code: CODES.E_INVALID_OPTION}
      )
    }

    fs.mkdirSync(userProfilePath, {recursive: true})
    prepareChromiumProfileForLaunch(userProfilePath)

    let configPreferences: ConfigPreferencesRecord | undefined

    try {
      configPreferences = seedChromiumPreferences(
        userProfilePath,
        configOptions.browser,
        configOptions.preferences,
        Boolean(resolved.seededFrom)
      )
    } catch (error) {
      const names = preferenceLeafPaths(configOptions.preferences).map((leaf) =>
        leaf.join('.')
      )

      if (names.length > 0) {
        configPreferences = {
          names,
          result: 'write-failed',
          file: CHROMIUM_PREFERENCES_FILE,
          error: error instanceof Error ? error.message : String(error)
        }
      }
    }

    if (configPreferences) {
      mode.onConfigPreferences?.(configPreferences)

      if (configPreferencesNeedWarning(configPreferences)) {
        humanLine(
          messages.configPreferencesNotApplied(
            shownPath(userProfilePath),
            configPreferences
          )
        )
      }
    }
  }

  // --no-open must also silence the companion's first-run tabs, and the
  // companion only learns that from a flag file in a per-session copy.
  const extensionsForLaunch = stageCompanionForSession({
    extensionPaths: extensionsToLoad,
    noOpen: configOptions.noOpen,
    stageRoot: userProfilePath || stageRootWithoutProfile(extensionsToLoad),
    provision
  })

  const excludeFlags = configOptions.excludeBrowserFlags || []

  const defaultFlags = declaresDebuggerPermission(extensionsToLoad)
    ? [
        ...DEFAULT_BROWSER_FLAGS.filter(
          (flag) => flag !== SILENT_DEBUGGER_FLAG
        ),
        DISABLE_INFOBARS_FLAG
      ]
    : DEFAULT_BROWSER_FLAGS

  const filteredFlags = filterBrowserFlags(defaultFlags, excludeFlags)

  const cdpPort = deriveDebugPortWithInstance(
    configOptions.port,
    configOptions.instanceId
  )

  // Linux containers and CI often lack a usable setuid sandbox; without this
  // Chromium can exit before the debugging port binds.
  const isLinuxContainer =
    process.platform === 'linux' &&
    (process.env.CI === 'true' ||
      fs.existsSync('/.dockerenv') ||
      fs.existsSync('/run/.containerenv') ||
      process.env.REMOTE_CONTAINERS === 'true' ||
      process.env.CODESPACES === 'true' ||
      process.env.container != null)
  const linuxContainerSandboxFlags: string[] = isLinuxContainer
    ? ['--no-sandbox', '--disable-setuid-sandbox']
    : []

  const aiOptimizedFlags = [
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-features=TranslateUI',

    '--disable-hang-monitor',
    '--disable-prompt-on-repost',

    '--memory-pressure-off',
    '--max_old_space_size=4096',
    '--disable-dev-shm-usage'
  ]

  // Default flags: chrome-launcher's flags.ts; tooling flags per
  // chrome-flags-for-tools.md.
  const baseFlags = [
    ...(extensionsForLaunch.length
      ? [`--load-extension=${extensionsForLaunch.join()}`]
      : []),
    ...(userProfilePath ? [`--user-data-dir=${userProfilePath}`] : []),
    ...linuxContainerSandboxFlags,
    // Tooling flags sit below the exclusion knob like the defaults do, so a
    // user debugging container crashes can still cancel --disable-dev-shm-usage.
    ...filterBrowserFlags(aiOptimizedFlags, excludeFlags),
    ...(wantsCdp
      ? [
          `--remote-debugging-port=${cdpPort}`,
          '--remote-debugging-address=127.0.0.1',
          '--remote-debugging-pipe'
        ]
      : []),
    ...filteredFlags,
    // The exclusion knob covers config/user flags too, so a lower-layer
    // browserFlags entry stays cancelable. Env flags are explicit and exempt.
    ...filterBrowserFlags(configOptions.browserFlags || [], excludeFlags),
    ...parseEnvBrowserFlags(process.env.EXTENSION_BROWSER_FLAGS)
  ]

  // Focus-steal guard: EXTENSION_HEADLESS=1 forces the headless backend for
  // automated sessions. Skipped when a --headless flavor was already passed
  // explicitly so config/env flag choices keep winning.
  if (
    isHeadlessGuardRequested() &&
    !baseFlags.some((flag) => flag.startsWith('--headless'))
  ) {
    baseFlags.push('--headless=new')
  }

  // Chromium only honors the last repeated --enable-features/--disable-features
  // switch, so merge them (defaults + user browserFlags) into one of each.
  return mergeChromiumFeatureSwitches(
    applyLaunchModeFlags(baseFlags, excludeFlags)
  )
}
