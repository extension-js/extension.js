// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import {createRequire} from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import locateChromium from 'chromium-location'
import locateEdge from 'edge-location'
import locateFirefox from 'firefox-location2'
import colors from 'pintor'
import {
  browserDisplayName,
  browserRowValue,
  type Channel,
  card,
  isDebug,
  prefix
} from '../../helpers/messaging'
import type {BrowserType} from '../browsers-types'
import {LIBREWOLF_REMOTE_DEBUGGING_LINES} from '../run-firefox/firefox-launch/librewolf-overrides'
import {locateChromeIn} from './binary-env-override'
import {
  readChromeVersion,
  readChromiumVersion,
  readEdgeVersion,
  readFirefoxVersion
} from './binary-version-metadata'
import {isFirefoxBrowser} from './browser-family'
import {isRefusedOfficialChrome} from './official-chrome'
import {
  resolveFromBinaries,
  sharedManagedCacheEnv
} from './output-binaries-resolver'

type Browser = BrowserType
type PackageManagerName = 'pnpm' | 'yarn' | 'npm' | 'bun' | 'unknown'
type PackageJson = {
  packageManager?: string
  scripts?: Record<string, string>
}

// Keep CJS `require` for JSON / dynamic loads (avoid import-assertions in toolchains)
const require = createRequire(import.meta.url)

function getLoggingPrefix(type: Channel, text?: string): string {
  return prefix(type, text)
}

function errorDetail(error: unknown) {
  if (isDebug()) return String(error)

  const maybe = (error as {message?: string} | undefined)?.message

  return String(maybe || error)
}

function isWsl(): boolean {
  if (process.platform !== 'linux') return false

  // Heuristic env-based detection (fast, testable). Avoid reading /proc.
  const hasEnv = Boolean(
    String(process.env.WSL_DISTRO_NAME || '').trim() ||
      String(process.env.WSL_INTEROP || '').trim() ||
      String(process.env.WSLENV || '').trim()
  )
  // If these env vars are present, treat as WSL even if the host platform
  // running unit tests is not Linux.
  if (hasEnv) return true

  return /microsoft/i.test(os.release())
}

function findNearestPackageJson(startPath: string): string | null {
  let current = path.resolve(startPath)

  for (let i = 0; i < 6; i += 1) {
    const candidate = path.join(current, 'package.json')
    if (fs.existsSync(candidate)) return candidate

    const parent = path.dirname(current)
    if (parent === current) break

    current = parent
  }

  return null
}

function safeReadPackageJson(filePath: string): PackageJson | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as PackageJson
  } catch {
    return null
  }
}

function detectCurrentPackageManager(
  projectRoot: string,
  pkg?: PackageJson | null
): PackageManagerName {
  const userAgent = String(
    process.env.npm_config_user_agent || ''
  ).toLowerCase()

  if (userAgent.includes('pnpm')) return 'pnpm'
  if (userAgent.includes('yarn')) return 'yarn'
  if (userAgent.includes('bun')) return 'bun'
  if (userAgent.includes('npm')) return 'npm'

  const declared = String(pkg?.packageManager || '')
    .trim()
    .toLowerCase()

  if (declared.startsWith('pnpm@')) return 'pnpm'
  if (declared.startsWith('yarn@')) return 'yarn'
  if (declared.startsWith('bun@')) return 'bun'
  if (declared.startsWith('npm@')) return 'npm'

  if (fs.existsSync(path.join(projectRoot, 'pnpm-lock.yaml'))) return 'pnpm'
  if (fs.existsSync(path.join(projectRoot, 'yarn.lock'))) return 'yarn'
  if (fs.existsSync(path.join(projectRoot, 'bun.lockb'))) return 'bun'
  if (fs.existsSync(path.join(projectRoot, 'bun.lock'))) return 'bun'
  if (fs.existsSync(path.join(projectRoot, 'package-lock.json'))) return 'npm'

  return 'unknown'
}

function preferredManagedInstallCommand(browser: string): string {
  const packageJsonPath = findNearestPackageJson(process.cwd())
  const pkg = packageJsonPath ? safeReadPackageJson(packageJsonPath) : null
  const projectRoot = packageJsonPath
    ? path.dirname(packageJsonPath)
    : process.cwd()
  const hasExtensionScript = Boolean(pkg?.scripts?.extension)
  const packageManager = detectCurrentPackageManager(projectRoot, pkg)

  if (hasExtensionScript) {
    if (packageManager === 'pnpm') return `pnpm extension install ${browser}`

    if (packageManager === 'npm') {
      return `npm run extension -- install ${browser}`
    }

    if (packageManager === 'bun') {
      return `bun run extension -- install ${browser}`
    }

    if (packageManager === 'yarn') return `yarn extension install ${browser}`
  }

  if (packageManager === 'pnpm') return `pnpm exec extension install ${browser}`
  if (packageManager === 'bun') return `bunx extension install ${browser}`

  return `npx extension install ${browser}`
}

function managedBrowserDisplayName(browser: string): string {
  if (browser === 'chrome') return 'Chrome for Testing'
  if (browser === 'chromium') return 'Chromium'
  if (browser === 'firefox') return 'Firefox'
  if (browser === 'edge') return 'Edge'

  return browser
}

export function capitalizedBrowserName(browser: Browser) {
  return browserDisplayName(String(browser))
}

// Reads the version off the binary the command will actually launch, so the
// card names it even when the caller pinned no binary of its own.
export function resolveBrowserVersionLine(
  browser: string,
  pinnedLine?: string,
  opts?: {pinned?: boolean}
): string {
  const pinned = String(pinnedLine || '').trim()
  if (pinned) return pinned

  // A pinned binary that answers no parseable version stays unnamed:
  // locating a browser here would print ANOTHER binary's version.
  if (opts?.pinned) return ''

  // A managed install is what the launcher runs, even when a system browser of
  // the same brand is present, so the card reads that binary first. Otherwise
  // it names a version that never starts.
  const managedKey =
    browser === 'chromium' || browser === 'chromium-based'
      ? 'chromium'
      : browser === 'chrome' || browser === 'edge' || browser === 'firefox'
        ? browser
        : undefined

  if (managedKey) {
    try {
      const managed = resolveFromBinaries(
        {} as Parameters<typeof resolveFromBinaries>[0],
        managedKey
      )

      if (managed && fs.existsSync(managed)) {
        if (managedKey === 'chromium') {
          return readChromiumVersion(managed) || 'Chromium'
        }

        if (managedKey === 'chrome') {
          return readChromeVersion(managed) || 'Chrome'
        }

        if (managedKey === 'edge') {
          return readEdgeVersion(managed) || 'Microsoft Edge'
        }

        return readFirefoxVersion(managed) || 'Firefox'
      }
    } catch {
      // Ignore
    }
  }

  try {
    if (browser === 'chromium' || browser === 'chromium-based') {
      const p = locateChromium(true, {env: sharedManagedCacheEnv('chromium')})

      if (p && typeof p === 'string' && fs.existsSync(p)) {
        return readChromiumVersion(p) || 'Chromium'
      }
    } else if (browser === 'chrome') {
      const p = locateChromeIn(sharedManagedCacheEnv('chrome'))

      if (p && typeof p === 'string' && isRefusedOfficialChrome(p)) return ''

      if (p && typeof p === 'string' && fs.existsSync(p)) {
        return readChromeVersion(p) || 'Chrome'
      }
    } else if (browser === 'edge') {
      const p = locateEdge(true, {env: sharedManagedCacheEnv('edge')})

      if (p && typeof p === 'string' && fs.existsSync(p)) {
        return readEdgeVersion(p) || 'Microsoft Edge'
      }
    } else if (browser === 'firefox') {
      const p = locateFirefox(true, {env: sharedManagedCacheEnv('firefox')})

      if (p && typeof p === 'string' && fs.existsSync(p)) {
        return readFirefoxVersion(p) || 'Firefox'
      }
    }
  } catch {
    // Ignore
  }

  return ''
}

// A configured profile path under the project is a full browser profile the
// engine never reclaims, so the one line says what it holds, that git
// ignores it, and where it sits. The default managed profile is fresh on
// every run, so the config line has a reason; persistProfile is the way to
// keep one under the folder the engine already ignores.
export function explicitProfileUnderProject(
  browser: string,
  profilePath: string,
  underDist: boolean
) {
  const beside = underDist ? ', beside your store zips under dist/' : ''

  return (
    `${getLoggingPrefix('info')} The ${capitalizedBrowserName(browser as Browser)} profile at ${colors.underline(profilePath)} keeps cookies and logins between runs. ` +
    `Git ignores it (a .gitignore inside it says so)${beside}. ` +
    `The default profile under dist/extension-js/profiles/ is fresh on every run. Set ${colors.blue(`browser.${browser}.persistProfile`)} to true to keep one there instead.`
  )
}

export function keptProfileAtEarlierPath(
  browser: string,
  earlierPath: string,
  currentPath: string
) {
  return (
    `${getLoggingPrefix('info')} Using the kept ${capitalizedBrowserName(browser as Browser)} profile at ${colors.underline(earlierPath)}, where an earlier version put it. ` +
    `Its place is now ${colors.underline(currentPath)}, so move the folder there to keep its cookies and logins, or delete it to start fresh.`
  )
}

export function copyFromProfileSourceMissing(source: string) {
  return (
    `${getLoggingPrefix('warn')} The profile to copy from doesn't exist, so this run starts from an empty profile.\n` +
    `Checked ${colors.gray(source)}.`
  )
}

export function creatingUserProfile(profilePath: string) {
  return `${getLoggingPrefix('debug')} browser  profile=fresh path=${profilePath}`
}

// Thrown as plain text: the command that called frames it.
export function runOnlyUnsupportedBrowser(browser: string) {
  return `Unsupported browser: ${browser}. Pass a Chromium or Firefox family browser to --browser.`
}

export function browserInstanceExited(browser: Browser) {
  return `${getLoggingPrefix('info')} ${capitalizedBrowserName(browser)} instance exited.`
}

export function cdpClientAttachedToTarget(
  sessionId: string,
  targetType: string
) {
  return `${getLoggingPrefix('debug')} cdp      attached type=${targetType} session=${sessionId}`
}

export function bestEffortBannerPrintFailed(message: string) {
  return `${getLoggingPrefix('debug')} browser  banner=failed reason="${message}"`
}

export function skippingBrowserLaunchDueToCompileErrors() {
  return `${getLoggingPrefix('warn')} Skipping the browser launch, the build has compile errors.`
}

export function browserNotInstalledError(
  browser: Browser,
  browserBinaryLocation: string
) {
  const isUnreachable =
    browserBinaryLocation === 'null'
      ? `${capitalizedBrowserName(browser)} isn't installed.\n`
      : `Can't find the ${capitalizedBrowserName(browser)} binary.\n`

  const wslHint = isWsl() ? `\n${wslBrowserNote(browser)}` : ''

  return (
    `${getLoggingPrefix('error')} ${isUnreachable}` +
    `${colors.gray('NOT FOUND')} ${colors.underline(browserBinaryLocation || `${capitalizedBrowserName(browser)}BROWSER`)}\n` +
    `Install the missing browser, or choose another one with ` +
    `${colors.blue('--browser')} ${colors.gray('<chrome|edge|firefox>')}.` +
    wslHint
  )
}

// A Windows Chromium started from WSL takes no control channel, so the
// remedies named are a Linux browser and a build loaded by hand.
export function wslBrowserNote(browser: Browser | string) {
  return (
    `Under WSL this needs a Linux browser, installed inside the distribution.\n` +
    `Or run with ${colors.blue('--no-browser')} and load ` +
    `${colors.underline(`dist/${browser}`)} in a browser by hand.`
  )
}

export function windowsBrowserUnderWsl(
  p: string,
  source: string,
  browser: Browser | string
) {
  const body =
    `The browser binary at the given path is a Windows program, and a session inside WSL can't control it.\n` +
    `${colors.gray('WINDOWS BINARY')} ${colors.underline(p)}\n` +
    `A Windows browser started from WSL gets no control channel this session can reach.\n` +
    `${correctBinarySourceLine(source, 'Linux binary')}\n` +
    `Or run with ${colors.blue('--no-browser')} and load ${colors.underline(`dist/${browser}`)} in a browser by hand.`

  return browserRunnerError(body)
}

// Thrown before any spawn, so the browser never gets to crash on the missing
// display. The caller's frame adds what happens to the session.
export function noDisplayForBrowser(
  browser: Browser | string,
  underWsl: boolean
) {
  const body =
    `${capitalizedBrowserName(browser as Browser)} was not started, this session has no display to draw its window on.\n` +
    `${colors.gray('NOT SET')} DISPLAY, WAYLAND_DISPLAY\n` +
    (underWsl
      ? `Enable WSLg (run ${colors.blue('wsl --update')} in Windows, then ${colors.blue('wsl --shutdown')}), or set ${colors.blue('DISPLAY')} to an X server.\n`
      : `Set ${colors.blue('DISPLAY')} or ${colors.blue('WAYLAND_DISPLAY')} to a running display server.\n`) +
    `Or set ${colors.blue('EXTENSION_HEADLESS=1')} to run the browser headless.\n` +
    `Or run with ${colors.blue('--no-browser')} and load ${colors.underline(`dist/${browser}`)} in a browser by hand.`

  return browserRunnerError(body)
}

// A named Gecko fork is never downloaded into the managed cache, so the remedy
// is the fork's own install steps or a binary path, never a cache install.
export function geckoForkNotInstalled(browser: Browser, guidance: string) {
  const steps = String(guidance || '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line && !/^We couldn't find/i.test(line))
    .filter((line) => !/^Re-run your command/i.test(line))
    .join('\n')
  // A locator with nothing to say still leaves the first remedy in place.
  const install =
    steps ||
    `Install ${capitalizedBrowserName(browser)}, then run the command again.`

  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} isn't installed.\n` +
    `${install}\n` +
    `Or point at a binary with ${colors.blue('--gecko-binary')} ${colors.gray('<path>')}, ` +
    `or choose another browser with ${colors.blue('--browser')} ${colors.gray('<firefox|waterfox|librewolf|zen|floorp>')}.`
  )
}

// Same shape for the Chromium forks the launcher locates on the system: the
// managed cache holds chrome, chromium and edge only, so the remedy is the
// fork's own install steps or a binary path.
export function chromiumForkNotInstalled(browser: Browser, guidance: string) {
  const steps = String(guidance || '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line && !/^We couldn't find/i.test(line))
    .filter((line) => !/^Re-run your command/i.test(line))
    .join('\n')
  // A locator with nothing to say still leaves the first remedy in place.
  const install =
    steps ||
    `Install ${capitalizedBrowserName(browser)}, then run the command again.`

  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} isn't installed.\n` +
    `${install}\n` +
    `Or point at a binary with ${colors.blue('--chromium-binary')} ${colors.gray('<path>')}, ` +
    `or choose another browser with ${colors.blue('--browser')} ${colors.gray('<chrome|chromium|edge|brave|opera|vivaldi|yandex>')}.`
  )
}

// The card's Browser row already names what runs and why, so this warn keeps
// only the cause and the remedy.
export function usingManagedChromiumFamilyFallback(
  requestedBrowser: Browser,
  _fallbackBrowser: Browser,
  _binaryPath: string
) {
  return (
    `${getLoggingPrefix('warn')} ${managedBrowserDisplayName(requestedBrowser)} isn't installed.\n` +
    `Run ${colors.blue(`npx extension install ${requestedBrowser}`)} to use ` +
    `${managedBrowserDisplayName(requestedBrowser)} itself.`
  )
}

// The card's Browser and Binary rows already name the chosen binary, so this
// warn keeps only the remedy for choosing the snapshot instead.
export function preferringSystemBrowserOverSnapshot(
  _systemBinary: string,
  _snapshotBinary: string
) {
  return `${getLoggingPrefix('warn')} Set ${colors.blue('EXTENSION_PREFER_CHROMIUM_SNAPSHOT=true')} to use the cached Chromium snapshot instead.`
}

// A profile that is the developer's own gets told what the launch changes in
// it: Firefox takes the add-on over the debugger server and nothing else.
export function firefoxProfileRemoteDebuggingOn(profilePath: string) {
  return (
    `${getLoggingPrefix('info')} Remote debugging is switched on in the Firefox profile at ` +
    `${colors.underline(profilePath)}, which loading the extension requires.`
  )
}

// The config asked for preferences the profile did not get, which no other
// line of a launch would say.
export function configPreferencesNotApplied(
  profilePath: string,
  record: {names: string[]; result: string; file: string; error?: string}
) {
  const shown = record.names.slice(0, 5).join(', ')
  const more =
    record.names.length > 5 ? ` and ${record.names.length - 5} more` : ''
  const one = record.names.length === 1
  const count = one ? 'preference' : 'preferences'

  if (record.result === 'write-failed') {
    return (
      `${getLoggingPrefix('warn')} The ${count} from extension.config.js did not reach the browser profile: ${shown}${more}.\n` +
      `${colors.gray('PATH')} ${colors.underline(profilePath)}\n` +
      `Writing ${record.file} failed: ${record.error || 'unknown error'}`
    )
  }

  return (
    `${getLoggingPrefix('warn')} The ${count} from extension.config.js ${one ? 'was' : 'were'} not applied, since this profile already has settings of its own: ${shown}${more}.\n` +
    `${colors.gray('PATH')} ${colors.underline(profilePath)}\n` +
    `Set ${one ? 'it' : 'them'} in that profile, or run on a fresh profile to have Extension.js write ${one ? 'it' : 'them'}: drop ${colors.blue('profile')} from extension.config.js or the ${colors.blue('--profile')} flag.`
  )
}

export function firefoxProfilePreferencesNotWritable(
  profilePath: string,
  error: unknown
) {
  return (
    `${getLoggingPrefix('error')} ${colors.red("The Firefox profile can't take the preferences the extension needs to load.")}\n` +
    `${colors.gray('PATH')} ${colors.underline(profilePath)}\n` +
    `${colors.red(errorDetail(error))}\n` +
    `Make the profile writable, or pass ${colors.blue('--profile')} a different directory.`
  )
}

// Plain text: it is the message of a coded refusal, read on a JSON frame too.
export function debugPortsUnavailable(firstPort: number, lastPort: number) {
  return (
    `No free browser debugging port from ${firstPort} to ${lastPort}. ` +
    'Close the browsers or sessions holding them, or pass --port <port> to move the range.'
  )
}

export function chromiumProfileInUse(
  profilePath: string,
  owner: {host: string; pid: number}
) {
  return (
    `${getLoggingPrefix('error')} ${colors.red('A running browser already uses this profile.')}\n` +
    `${colors.gray('PATH')} ${colors.underline(profilePath)}\n` +
    `${colors.gray('PROCESS')} ${owner.pid} on ${owner.host}\n` +
    `Close that browser, or pass ${colors.blue('--profile')} a different directory.`
  )
}

export function profilePathIsNotADirectory(profilePath: string) {
  return (
    `${getLoggingPrefix('error')} ${colors.red('The profile path is a file, so the browser has nowhere to keep its profile.')}\n` +
    `${colors.gray('PATH')} ${colors.underline(profilePath)}\n` +
    `Pass ${colors.blue('--profile')} a directory, or a path that can become one.`
  )
}

const SNAP_FREE_INSTALLS = ['chrome', 'chromium', 'edge', 'firefox']

// Thrown before the launch, so it says which paths, why, and both ways on.
export function snapBrowserCannotRead(
  browser: string,
  snapName: string,
  unreadable: string[]
) {
  const name = browserDisplayName(String(browser))
  const target = browser === 'chromium' ? 'chrome' : browser
  const otherBrowser = SNAP_FREE_INSTALLS.includes(browser)
    ? `Or run ${colors.blue(`npx extension install ${target}`)} to use a browser that is not a Snap.`
    : `Or install ${name} from a package that is not a Snap.`

  return (
    `${getLoggingPrefix('error')} ${colors.red(`${name} here is the ${snapName} Snap, and it can't read a path this session needs.`)}\n` +
    unreadable
      .map(
        (each) => `${colors.gray('NOT READABLE')} ${colors.underline(each)}\n`
      )
      .join('') +
    `A Snap reads the regular folders of your home folder, and can't read a dot folder there, /tmp or a folder outside it.\n` +
    `Keep the project and the profile in a regular folder of your home folder.\n` +
    otherBrowser
  )
}

export function snapBrowserMountPlugOff(
  browser: string,
  snapName: string,
  unreadable: string[]
) {
  const name = browserDisplayName(String(browser))

  return (
    `${getLoggingPrefix('error')} ${colors.red(`${name} here is the ${snapName} Snap, and its removable-media plug is not connected, so it can't read a path this session needs.`)}\n` +
    unreadable
      .map(
        (each) => `${colors.gray('NOT READABLE')} ${colors.underline(each)}\n`
      )
      .join('') +
    `A Snap reads /mnt, /media and /run/media only with that plug connected.\n` +
    `Run ${colors.blue(`sudo snap connect ${snapName}:removable-media`)} and start again.\n` +
    `Or keep the project and the profile in a regular folder of your home folder.`
  )
}

export function extensionOutputIsIncomplete(
  browser: string,
  extensionPath: string,
  missingFiles: string[]
) {
  return (
    `${getLoggingPrefix('error')} ${colors.red(`This build is missing files its manifest declares, so ${browserDisplayName(browser)} refuses it.`)}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    `${colors.gray('MISSING')} ${missingFiles.join(', ')}\n` +
    `Run ${colors.blue('extension build')} again, then run the command.`
  )
}

// The reason is the browser's own sentence, when a launch could ask for it.
export function browserRefusesTheExtension(
  browser: string,
  extensionPath: string,
  reason?: string,
  cause?: string
) {
  return (
    `${getLoggingPrefix('error')} ${colors.red(`${browserDisplayName(browser)} refuses to load this extension, so nothing in it runs.`)}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    (reason
      ? `${colors.gray('REASON')} ${colors.red(reason)}\n` +
        (cause ? `${colors.gray('CAUSE')} ${cause}\n` : '') +
        `Fix what the browser names, then run the command again.`
      : `Read the reason above, fix the manifest, then run the command again.`)
  )
}

// Chrome's timeline names 138 as the last version to run Manifest V2, Chromium
// 151 dropped the flag that loaded one unpacked, and Edge 157 still runs one.
const CHROME_LAST_MANIFEST_V2_VERSION = 138
const CHROMIUM_MANIFEST_V2_FLAG_REMOVED_VERSION = 151
const EDGE_VERSION_MEASURED_RUNNING_MANIFEST_V2 = 157

// Said before the launch when no build in this session said it first.
export function manifestV2OnChromiumBrowser(
  browser: string,
  extensionPath: string
) {
  const last = CHROME_LAST_MANIFEST_V2_VERSION
  const removed = CHROMIUM_MANIFEST_V2_FLAG_REMOVED_VERSION
  const pathLine = `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n`

  if (browser === 'edge') {
    return (
      `${getLoggingPrefix('warn')} ${colors.brightYellow('This extension declares Manifest V2, which Microsoft Edge has deprecated and still runs.')}\n` +
      pathLine +
      `Edge ${EDGE_VERSION_MEASURED_RUNNING_MANIFEST_V2} loads and runs one unpacked with no warning, and Microsoft names no final version yet.\n` +
      `Chrome ${last} was the last Chrome version to support it, so plan the move to Manifest V3.`
    )
  }

  const verdict =
    browser === 'chrome'
      ? {
          title:
            'This extension declares Manifest V2, and Chrome no longer runs it.',
          versions: `Chrome ${last} was the last version to support Manifest V2, and Chrome ${removed} removed the flag that still loaded one unpacked.`
        }
      : {
          title:
            'This extension declares Manifest V2, and Chromium no longer runs it.',
          versions: `Chromium ${removed} removed the last flag that loaded a Manifest V2 extension, and Chrome ${last} was the last Chrome version to support it.`
        }

  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow(verdict.title)}\n` +
    pathLine +
    `${verdict.versions}\n` +
    `Run it on a browser that keeps Manifest V2 (${colors.blue('--browser firefox')}) or migrate the manifest to Manifest V3.`
  )
}

// Measured on Chrome 151: the extension loads, gets an id and shows no error
// or warning on chrome://extensions, and no script in background.scripts runs.
export function backgroundScriptsNotRunByChromium(extensionPath: string) {
  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow('This extension declares background.scripts with no background.service_worker, so Chromium loads it and runs no background.')}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    `The browser assigns an Extension ID and reports no error, and the scripts in background.scripts never start.\n` +
    `Run it on the browser it targets (${colors.blue('--browser firefox')}) or declare ${colors.blue('background.service_worker')} for Chromium.`
  )
}

// Measured on Chrome 151: any integer above 3 loads and runs as Manifest V3,
// with no warning. Firefox refuses the same manifest.
export function manifestVersionAboveThreeOnChromium(
  extensionPath: string,
  declared: unknown
) {
  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow(`This extension declares manifest_version ${JSON.stringify(declared)}, which Chromium loads and runs as Manifest V3.`)}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    `The browser reports no error or warning for it, and Firefox refuses the same manifest.\n` +
    `Declare ${colors.blue('"manifest_version": 3')} in the source manifest.`
  )
}

// A missing key, a string, a fraction or a value below 2. Chrome's own words
// for it: "Must be an integer either 2 or 3."
export function unsupportedManifestVersionOnChromium(
  extensionPath: string,
  declared: unknown
) {
  const value =
    declared === undefined
      ? 'no manifest_version'
      : `manifest_version ${JSON.stringify(declared)}`

  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow(`This extension declares ${value}, which Chromium refuses to load.`)}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    `The browser takes the integer 2 or 3 only, so a string such as "3" is refused too, and no part of the extension runs.\n` +
    `Declare ${colors.blue('"manifest_version": 3')} in the source manifest.`
  )
}

// A caveat, not a refusal: the browser loads the extension and drops these.
export function hostPermissionPatternsIgnored(
  extensionPath: string,
  patterns: string[]
) {
  const shown = patterns.slice(0, 6)
  const more = patterns.length - shown.length

  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow('This extension lists host permission patterns the browser drops, so they grant no host access.')}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    shown
      .map((pattern) => `${colors.gray('PATTERN')} ${colors.red(pattern)}\n`)
      .join('') +
    (more > 0 ? `${colors.gray(`…and ${more} more`)}\n` : '') +
    `Chrome and Firefox load the extension, Chrome records no error or warning for it, and the other patterns in the list still apply.\n` +
    `Write the host as ${colors.blue('*')}, ${colors.blue('*.domain.tld')} or a literal host in the source manifest.`
  )
}

export function companionsNotLoaded(browser: Browser, paths: string[]) {
  return (
    `${getLoggingPrefix('warn')} ${capitalizedBrowserName(browser)} did not load every companion extension, so this session runs without these.\n` +
    paths
      .map((each) => `${colors.gray('NOT LOADED')} ${colors.underline(each)}`)
      .join('\n')
  )
}

// A companion is not the project's build, so its refusal names its own
// folder and stays a warning: the project's extension loads all the same.
export function companionRefused(
  browser: Browser,
  companion: {label: string; fromExtensionsFolder: boolean},
  reason: string
) {
  const from = companion.fromExtensionsFolder
    ? ` from the ${colors.blue('extensions/')} folder`
    : ''

  return (
    `${getLoggingPrefix('warn')} ${capitalizedBrowserName(browser)} refused to load a companion extension${from}, so this session runs without it.\n` +
    `${colors.gray('PATH')} ${colors.underline(companion.label)}\n` +
    `${colors.gray('REASON')} ${reason}` +
    (companion.fromExtensionsFolder
      ? `\nFix the companion, or set ${colors.blue('extensions: []')} in ${colors.blue('extension.config.js')} to load none.`
      : '')
  )
}

// The run-only twin of the refusal above, read off the folder before the
// launch: a browser refuses a whole extension over one file that is not there.
export function companionMissingFiles(
  browser: string,
  companion: {label: string; fromExtensionsFolder: boolean},
  missingFiles: string[]
) {
  const from = companion.fromExtensionsFolder
    ? ` from the ${colors.blue('extensions/')} folder`
    : ''

  return (
    `${getLoggingPrefix('warn')} A companion extension${from} is missing files its manifest declares, so ${browserDisplayName(browser)} does not load it and this session runs without it.\n` +
    `${colors.gray('PATH')} ${colors.underline(companion.label)}\n` +
    `${colors.gray('MISSING')} ${missingFiles.join(', ')}`
  )
}

export function themesNotSupported(browser: Browser, leftOut: string[]) {
  return `${getLoggingPrefix('warn')} ${capitalizedBrowserName(browser)} does not load themes, so this session runs without ${leftOut
    .map((extensionPath) => colors.underline(extensionPath))
    .join(', ')}.`
}

// Chromium 146 added Extensions.triggerAction for the debugging pipe only, and
// 149.0.7797.0 opened it to the debugging port this click goes through.
export const TRIGGER_ACTION_PORT_MIN_VERSION = 149

export function chromiumTooOldForToolbarClick(
  browser: string,
  versionLine: string,
  binaryPath: string
) {
  return (
    `${getLoggingPrefix('warn')} ${browserRowValue(browser, versionLine)} is older than Chromium ${TRIGGER_ACTION_PORT_MIN_VERSION}, so ${colors.blue('extension open popup')} and ${colors.blue('extension open action')} cannot send the simulated toolbar click in this session.\n` +
    `${colors.gray('BINARY')} ${colors.underline(binaryPath)}\n` +
    `Run with ${colors.blue('--browser=chrome')} for a current build (${colors.blue('extension install chrome')} fetches it), or update this browser.`
  )
}

export function triggerActionRefused(browserAnswer: string) {
  return `the browser refused Extensions.triggerAction (${browserAnswer})`
}

export function triggerActionNeedsNewerChromium(
  browserAnswer: string,
  found?: {browser: string; version: string; base?: true}
) {
  // A browser with release numbers of its own is named beside the Chromium
  // it is built on, never as if its own number were Chromium's.
  const runs = !found
    ? 'The'
    : found.base
      ? `This session runs ${browserDisplayName(found.browser)} on Chromium ${found.version}, and the`
      : `This session runs ${browserRowValue(found.browser, found.version)}, and the`

  return `${triggerActionRefused(browserAnswer)}. ${runs} simulated toolbar click needs Chromium ${TRIGGER_ACTION_PORT_MIN_VERSION} or later over the debugging port`
}

export function themeRefusedReason(browser: string) {
  return `${browserDisplayName(browser)} does not load themes`
}

export function themeProjectNotSupported(
  browser: string,
  extensionPath: string
) {
  return (
    `${getLoggingPrefix('error')} ${colors.red(`${browserDisplayName(browser)} does not load themes, so this project was not handed to it.`)}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    `Run it with ${colors.blue('--browser=chrome')}, ${colors.blue('--browser=edge')} or ${colors.blue('--browser=firefox')}.`
  )
}

export function themeProjectNotSupportedHint() {
  return 'Run it with --browser=chrome, --browser=edge or --browser=firefox.'
}

export function themesLeftOut(
  browser: Browser,
  kept: string,
  leftOut: string[]
) {
  return (
    `${getLoggingPrefix('warn')} ${capitalizedBrowserName(browser)} applies one theme at a time, so this session loads one and leaves out the rest.\n` +
    `${colors.gray('LOADED')} ${colors.underline(kept)}\n` +
    leftOut
      .map(
        (extensionPath) =>
          `${colors.gray('LEFT OUT')} ${colors.underline(extensionPath)}\n`
      )
      .join('') +
    `A project that is a theme loads its own. Any other project loads the first theme listed in ${colors.blue('extensions')}.`
  )
}

export function chromiumInvalidMatchPatterns(
  extensionPath: string,
  patterns: string[]
) {
  const shown = patterns.slice(0, 6)
  const more = patterns.length - shown.length

  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow("This extension declares match patterns Chrome refuses, the whole extension won't load.")}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    shown
      .map((pattern) => `${colors.gray('PATTERN')} ${colors.red(pattern)}\n`)
      .join('') +
    (more > 0 ? `${colors.gray(`…and ${more} more`)}\n` : '') +
    `A match pattern's host wildcard must be ${colors.blue('*')} or ${colors.blue('*.domain.tld')}, ` +
    `Chrome refuses a wildcard anywhere else in the host.\n` +
    `Replace the host with ${colors.blue('*')} or ${colors.blue('*.domain.tld')} in the source manifest.`
  )
}

// Printed in place of a predicted refusal the browser did not make.
export function chromiumLoadedPredictedRefusal(
  extensionPath: string,
  shapes: string[]
) {
  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow('Chrome loaded this extension, although its manifest has a shape expected to be refused.')}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    shapes.map((shape) => `${colors.gray('SHAPE')} ${shape}\n`).join('') +
    `The browser reported no error for it. Check that the named part does what you expect.`
  )
}

export function chromiumManifestLoadBlockers(
  extensionPath: string,
  blockers: string[]
) {
  return (
    `${getLoggingPrefix('warn')} ${colors.brightYellow("This manifest declares shapes Chrome refuses, the whole extension won't load.")}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    blockers
      .map((blocker) => `${colors.gray('REASON')} ${colors.red(blocker)}\n`)
      .join('') +
    `Chrome rejects the extension at load, so no service worker or content script ever runs.\n` +
    `Fix these in the source manifest.`
  )
}

// Only a dev session prints this block. A run-only launch ends on a refusal.
const LOAD_REFUSAL_RECOVERY =
  `Fix the reason above and save.\n` +
  `If the browser doesn't pick it up, restart the dev session.`

// The browser accepted the launch but rejected the guest. Reported from the
// browser's own answer, so it reads the same headed (modal) and headless (silent).
export function chromiumExtensionLoadRefused(
  extensionPath: string,
  reason: string
) {
  return (
    `${getLoggingPrefix('error')} ${colors.red("The browser refused to load this extension, so it isn't running.")}\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    (reason ? `${colors.gray('REASON')} ${colors.red(reason)}\n` : '') +
    `No service worker, content script, or page from this extension will run, and no Extension ID was assigned.\n` +
    LOAD_REFUSAL_RECOVERY
  )
}

// Chrome 150 drops --load-extension unless the switch policy is disabled, and
// a dropped switch looks exactly like a healthy launch. Say so rather than
// claiming a session the browser may be running without the extension.
export function chromiumExtensionLoadUnconfirmed(extensionPath: string) {
  return (
    `${getLoggingPrefix('warn')} Extension.js couldn't confirm that the browser loaded this extension.\n` +
    `${colors.gray('PATH')} ${colors.underline(extensionPath)}\n` +
    `This browser rejected the debugging call that loads and verifies it, so the extension may be missing.\n` +
    `Chrome ignores the --load-extension switch unless the DisableLoadExtensionCommandLineSwitch policy is disabled.\n` +
    `Open chrome://extensions to check whether the extension is there, and report this if it isn't.`
  )
}

// A headless session whose browser destroyed its own last page has nowhere to
// put a page, so the extension runs with no surface a reader or a lane can see.
export function chromiumHeadlessNoPageTarget(browser: Browser) {
  return (
    `${getLoggingPrefix('warn')} ${capitalizedBrowserName(browser)} left this session with no page, and would not take a new one.\n` +
    `${colors.gray('BROWSER')} ${browser}\n` +
    `This browser tears down its last page under --headless, so nothing this extension opens is visible and a page check on this session reports nothing.\n` +
    `Drop --headless for ${browser} to get the page back.`
  )
}

// The page was held for the registrations a background makes as it starts,
// and the wait ran out, so a script registered there may not be on it.
export function startingUrlOpenedBeforeBootRegistrations(
  url: string,
  waitedMs: number
) {
  const seconds = String(Math.round(waitedMs / 100) / 10)

  return `${getLoggingPrefix('warn')} Opened ${url} before the background finished registering content scripts (waited ${seconds}s). Reload the page if a registered script did not run on it.`
}

// The words a dev session prints for the same thing: the first page went
// ahead on an empty registry, and a registration followed it.
export function lateBootRegistration(afterMs?: number) {
  const when =
    typeof afterMs === 'number'
      ? `${String(Math.round(afterMs / 100) / 10)}s after it started`
      : 'after it started'

  return `${getLoggingPrefix('warn')} The background registered a content script ${when}, when the first page was already open. If the script did not run on that page, reload it.`
}

export function chromiumHeadlessPageTargetRecreated(browser: Browser) {
  return `${getLoggingPrefix('debug')} browser  pageTarget=recreated browser=${browser}`
}

// The Gecko twin of chromiumExtensionLoadRefused. Firefox volunteers its
// reason at install time, so the shape is the same and only the nouns differ.
export function geckoAddonLoadRefused(
  addonPath: string,
  reason: string,
  cause?: string
) {
  return (
    `${getLoggingPrefix('error')} ${colors.red("The browser refused to load this add-on, so it isn't running.")}\n` +
    `${colors.gray('PATH')} ${colors.underline(addonPath)}\n` +
    (reason ? `${colors.gray('REASON')} ${colors.red(reason)}\n` : '') +
    (cause ? `${colors.gray('CAUSE')} ${cause}\n` : '') +
    `No background script, content script, or page from this add-on will run, and no Extension ID was assigned.\n` +
    LOAD_REFUSAL_RECOVERY
  )
}

// The card's Browser row already carries the cached-snapshot provenance, so
// this warn keeps only the consequence and the remedy.
export function devChannelSnapshotInUse(_binaryPath: string) {
  return (
    `${getLoggingPrefix('warn')} Chromium snapshot behavior may differ from stable Chrome.\n` +
    `Install a stable browser or remove the snapshot to stop using it.`
  )
}

// The run-only twin of the dev block. No server stays behind to keep
// watching, so the frame ends on the cause.
export function browserNeverStarted(browser: Browser, reason: string) {
  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} couldn't start, so the extension isn't running.\n` +
    `${colors.red(reason)}`
  )
}

// A process did exist, and left before its debugger answered. There is
// nothing to wait for, so this replaces minutes of dialing a dead port.
export function browserExitedBeforeDebugger(browser: Browser, pinNote = '') {
  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} exited before its debugger answered, so the extension isn't running.\n` +
    `${colors.red(pinNote || 'The browser crashed at startup or was closed. Run the command again.')}`
  )
}

export function browserLaunchError(browser: Browser, error: unknown) {
  return (
    `${getLoggingPrefix('error')} Can't launch ${capitalizedBrowserName(browser)}.\n` +
    `${colors.red(errorDetail(error))}`
  )
}

export function enhancedProcessManagementCleanup(browser: Browser) {
  return `${getLoggingPrefix('debug')} proc     cleanup browser=${browser}`
}

export function enhancedProcessManagementTerminating(browser: Browser) {
  return `${getLoggingPrefix('debug')} proc     terminate browser=${browser} mode=graceful`
}

export function enhancedProcessManagementForceKill(browser: Browser) {
  return (
    `${getLoggingPrefix('warn')} ${capitalizedBrowserName(browser)} didn't exit gracefully, forcing the process to close.\n` +
    `This is a normal cleanup step and doesn't affect your build output.`
  )
}

// Printed when a forced kill is withheld: the pid could not be dated, or it
// now belongs to a process that started after the browser was asked to stop.
export function browserLeftRunning(
  browser: Browser,
  pid: number,
  platform: NodeJS.Platform = process.platform
) {
  const stop =
    platform === 'win32' ? `taskkill /PID ${pid} /T /F` : `kill -9 ${pid}`

  return (
    `${getLoggingPrefix('warn')} ${capitalizedBrowserName(browser)} (pid ${pid}) did not stop and could not be confirmed as the browser this run started, so it was left running. ` +
    `To stop it, run ${colors.blue(stop)}.`
  )
}

export function enhancedProcessManagementCleanupError(
  browser: Browser,
  error: unknown
) {
  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} cleanup failed.\n` +
    `${colors.red(errorDetail(error))}`
  )
}

export function enhancedProcessManagementUncaughtException(
  browser: Browser,
  error: unknown
) {
  return (
    `${getLoggingPrefix('error')} Uncaught exception in the ${capitalizedBrowserName(browser)} process.\n` +
    `${colors.red(errorDetail(error))}`
  )
}

export function enhancedProcessManagementUnhandledRejection(
  browser: Browser,
  reason: unknown
) {
  return (
    `${getLoggingPrefix('error')} Unhandled rejection in the ${capitalizedBrowserName(browser)} process.\n` +
    `${colors.red(errorDetail(reason))}`
  )
}

export function generalBrowserError(browser: Browser, error: unknown) {
  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} hit an unexpected error.\n` +
    `${colors.red(errorDetail(error))}`
  )
}

export function errorConnectingToBrowser(browser: Browser, port?: number) {
  const where = typeof port === 'number' ? ` on port ${port}` : ''

  return (
    `${getLoggingPrefix('error')} Can't connect to ${capitalizedBrowserName(browser)}${where} after several retries.\n` +
    `Another browser instance is usually still holding that debugging port, often one left over from an earlier dev session.\n` +
    `Close ${capitalizedBrowserName(browser)} windows opened by Extension.js and run the command again, or pass ${colors.blue('--profile')} ${colors.gray('<path>')} to launch against a separate profile.`
  )
}

export function waitingForBrowserDebugger(
  browser: Browser,
  port: number,
  attempt: number,
  maxRetries: number
) {
  return `${getLoggingPrefix('debug')} browser  debugger=wait target=${browser} port=${port} attempt=${attempt}/${maxRetries}`
}

export function addonInstallError(browser: Browser, message: string) {
  return (
    `${getLoggingPrefix('error')} Can't install the add-on into ${capitalizedBrowserName(browser)}.\n` +
    `${colors.red(message)}`
  )
}

export function messagingClientClosedError(browser: Browser) {
  return (
    `${getLoggingPrefix('error')} The ${capitalizedBrowserName(browser)} messaging channel closed unexpectedly.\n` +
    `The browser exited, or its debugging connection was dropped while the dev session was still running.\n` +
    `Check whether the browser window was closed by hand, then run the command again.`
  )
}

// The one line a session prints when its debugger socket is gone for good.
export function debuggerReconnectGaveUp(
  browser: Browser,
  port: number,
  attempts: number
) {
  return (
    `${getLoggingPrefix('error')} Lost the debugging connection to ${capitalizedBrowserName(browser)} on port ${port} and ${attempts} reconnects failed, so reload and HMR have stopped. ` +
    `Restart the session.`
  )
}

export function connectionClosedError(browser: Browser) {
  return (
    `${getLoggingPrefix('error')} The debugging connection to ${capitalizedBrowserName(browser)} closed unexpectedly.\n` +
    `Reload and HMR need that connection, so the dev session can't keep the extension up to date.\n` +
    `Restart the dev session.\n` +
    `If it keeps happening, launch with ${colors.blue('--profile')} ${colors.gray('<path>')} to rule out a corrupted browser profile.`
  )
}

export function targetActorHasActiveRequestError(
  browser: Browser,
  targetActor: string
) {
  return `${getLoggingPrefix('error')} Target actor ${colors.gray(targetActor)} has an active request for ${capitalizedBrowserName(browser)}.`
}

export function parsingPacketError(browser: Browser, error: unknown) {
  return (
    `${getLoggingPrefix('error')} Can't parse a message from ${capitalizedBrowserName(browser)}.\n` +
    `${colors.red(errorDetail(error))}`
  )
}

export function messageWithoutSenderError(
  browser: Browser,
  message: {
    from?: string
    type?: string
    error?: unknown
  }
) {
  return (
    `${getLoggingPrefix('error')} Received a message without a sender from ${capitalizedBrowserName(browser)}.\n` +
    `${colors.red(JSON.stringify(message))}`
  )
}

export function chromeProcessExited(code: number) {
  return `${getLoggingPrefix('debug')} proc     exit browser=chrome code=${code}`
}

// Exit code 0 is the browser honoring a quit it was given elsewhere (a closed
// window, a signal from another process), so the line names that over a crash.
export function browserExitedUnasked(
  browser: Browser,
  code: number | null,
  signal: string | null,
  command: 'dev' | 'preview' | 'start',
  reopenable = false
) {
  const session = command === 'preview' ? 'preview' : `${command} session`
  const how =
    code == null
      ? `was killed by signal ${signal || 'unknown'}`
      : code === 0
        ? `closed cleanly (exit code 0) without this ${session} asking for it: the window was closed, or another process told it to quit`
        : `crashed (exit code ${code})`
  const next =
    command !== 'dev'
      ? `The ${command} session is over.`
      : reopenable
        ? `The dev server is still running. ${pressEnterToReopen(browser)}`
        : 'The dev server is still running but reloads cannot be delivered, restart "extension dev" to relaunch the browser.'

  return `[browser] ${browser} ${how}. ${next}`
}

// The one way back the session offers, worded once for every exit line.
export function pressEnterToReopen(browser: Browser) {
  return `Press Enter in this terminal to reopen ${browser}.`
}

export type SystemProfileSource =
  | {kind: 'flag'}
  | {kind: 'config'}
  | {kind: 'env'; name: string}

function systemProfileSourceLabel(source: SystemProfileSource) {
  if (source.kind === 'env') return `${source.name}=true`
  if (source.kind === 'config') return 'profile: false in extension.config.js'

  return '--profile=false'
}

function systemProfileSourceFix(source: SystemProfileSource) {
  if (source.kind === 'env') return `unset ${source.name}`

  if (source.kind === 'config') {
    return 'remove profile: false from extension.config.js'
  }

  return 'drop --profile=false'
}

// A Gecko browser's own profile keeps remote debugging off, and that is the
// only way the add-on gets in, so the browser is never launched there.
export function geckoSystemProfileRefused(
  browser: Browser,
  sources: SystemProfileSource[]
) {
  const name = capitalizedBrowserName(browser)
  const fixes = sources.map(systemProfileSourceFix).join(' and ')

  return (
    `${getLoggingPrefix('error')} ${name} can't load the add-on in its own profile, so it was not launched.\n` +
    `${colors.gray('SET BY')} ${sources.map(systemProfileSourceLabel).join(', ')}\n` +
    `Remote debugging is off in a browser's own profile, and the add-on can only be installed over it.\n` +
    `To fix, ${fixes}, then let Extension.js manage the profile or pass ${colors.blue('--profile=<path>')} to use a profile of your own.`
  )
}

// What the browser itself printed before an early exit, the only place a cause
// such as a missing display or a refused flag ever shows up.
export function browserStderrTail(browser: Browser, lines: string[]) {
  return `[browser] ${browser} wrote this before it exited:\n${lines
    .map((line) => `  ${line}`)
    .join('\n')}`
}

// Printed where the ready line would have gone when the browser left before
// the extension ever loaded: the session is watching, but nothing is running.
export function browserGoneBeforeReady(browser: Browser, pinNote = '') {
  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} exited before the extension loaded, so nothing is running.\n` +
    (pinNote ? `${colors.red(pinNote)}\n` : '') +
    `The dev server keeps watching, but nothing will load until the browser is relaunched. Restart "extension dev".`
  )
}

// WSL1 has no real Linux kernel, and Chromium's sandbox setup traps on it.
// Printed after the exit line, since only the startup death proves the cause.
export function chromiumCannotRunUnderWsl1(browser: Browser | string) {
  return (
    `${capitalizedBrowserName(browser as Browser)} can't run under WSL1, its startup needs a Linux kernel that WSL1 does not have.\n` +
    `Move the distribution to WSL2: run ${colors.blue('wsl --set-version <distro> 2')} in Windows (${colors.blue('wsl -l -v')} lists the names).\n` +
    `Or run with ${colors.blue('--browser firefox')} and ${colors.blue('EXTENSION_HEADLESS=1')}, which works under WSL1.`
  )
}

// Printed where the ready line would have gone when the browser is up and the
// dev runtime inside the extension has not connected. The window may be out of
// sight, so the line carries every handle a person needs: the process, the
// profile and whether it was reused, and the fresh-profile way out.
export function browserUpNotAttached(opts: {
  browser: Browser
  browserPid?: number
  profilePath?: string
  profileReused: boolean
  waitedMs: number
  // Why the browser itself holds the extension turned off, when it does.
  disableReasons?: string[]
}) {
  const name = capitalizedBrowserName(opts.browser)
  const pid = opts.browserPid ? ` (pid ${opts.browserPid})` : ''
  const seconds = Math.round(opts.waitedMs / 1000)

  if (opts.disableReasons?.length) {
    const reasons = opts.disableReasons.join(', ')
    const developerMode = opts.disableReasons.includes(
      'unsupportedDeveloperExtension'
    )

    return (
      `${getLoggingPrefix('warn')} ${name}${pid} is up, but it turned the extension off (${reasons}), so it has not connected after ${seconds} s.\n` +
      (developerMode
        ? `${name} only runs an unpacked extension while developer mode is on, and it could not be turned on from here. Open the extensions page in that window and switch on "Developer mode".`
        : `Open the extensions page in that window to read why, and turn the extension back on there.`) +
      `\nThe session keeps waiting and says "ready" once the extension connects.`
    )
  }

  const profile = opts.profilePath
    ? opts.profileReused
      ? `Profile ${colors.underline(opts.profilePath)} had been run before: a profile picker, a restore prompt or a stale copy of the extension in it can keep the extension from connecting.`
      : `Profile ${colors.underline(opts.profilePath)} is fresh, so look at the browser window for a dialog or an extensions page error.`
    : `Look at the browser window for a dialog or an extensions page error.`

  return (
    `${getLoggingPrefix('warn')} ${name}${pid} is up, but the extension has not connected after ${seconds} s.\n` +
    `${profile}\n` +
    `Dismiss any dialog there, or stop this session and run again on a fresh profile (delete that folder, or pass ${colors.yellow('--profile <new path>')}). The session keeps waiting and says "ready" once the extension connects.`
  )
}

export function chromeProcessError(error: unknown) {
  return `${getLoggingPrefix('error')} The Chrome process reported an error.\n${colors.red(errorDetail(error))}`
}

export function chromeFailedToSpawn(error: unknown) {
  return `${getLoggingPrefix('error')} Can't start the Chrome process.\n${colors.red(errorDetail(error))}`
}

export function chromeInitializingEnhancedReload(browser: Browser) {
  return `${getLoggingPrefix('debug')} proc     enhancedReload=init spawn=direct browser=${browser}`
}

export function locatingBrowser(browser: Browser) {
  return `${getLoggingPrefix('debug')} browser  locate browser=${browser}`
}

export function devChromeProfilePath(path: string) {
  return `${getLoggingPrefix('debug')} browser  profile=chrome path=${path}`
}

export function chromiumDryRunNotLaunching() {
  return `${getLoggingPrefix('info')} Dry run: skipping the browser launch.`
}

export function chromiumDryRunBinary(path: string) {
  return `${getLoggingPrefix('info')} ${colors.gray('PATH')} ${colors.underline(path)}`
}

export function dryRunBinarySource(source: string) {
  return `${getLoggingPrefix('info')} ${colors.gray('SOURCE')} ${source}`
}

export function chromiumDryRunFlags(flags: string) {
  return `${getLoggingPrefix('info')} ${colors.gray('FLAGS')} ${colors.gray(flags)}`
}

// Edge has no managed copy: its installer is Microsoft's and installs for
// the whole machine, so the guidance never points at the browser cache.
export const EDGE_SYSTEM_INSTALL_SUMMARY =
  'Install Edge system-wide (the installer may ask for an administrator password)'

export function prettyPuppeteerInstallGuidance(
  browser: Browser,
  cacheDir: string,
  platform: NodeJS.Platform = process.platform
): string {
  const dim = colors.gray
  const body: string[] = []

  let browserNorm = 'chromium'

  if (browser === 'chromium-based') {
    browserNorm = 'chromium'
  } else if (browser === 'gecko-based') {
    browserNorm = 'firefox'
  } else if (
    browser === 'chrome' ||
    browser === 'chromium' ||
    browser === 'firefox' ||
    browser === 'edge'
  ) {
    browserNorm = browser
  }

  const finalCachePath =
    browserNorm && cacheDir ? path.join(cacheDir, browserNorm) : cacheDir
  const installCommand = preferredManagedInstallCommand(browserNorm)
  const browserDisplay = managedBrowserDisplayName(browserNorm)

  const systemWide = browserNorm === 'edge'

  body.push(
    systemWide
      ? `${getLoggingPrefix('warn')} ${browserDisplay} isn't installed.`
      : `${getLoggingPrefix('warn')} ${browserDisplay} isn't available in the managed browser cache.`
  )

  body.push('')
  body.push(
    colors.gray(
      systemWide
        ? `${EDGE_SYSTEM_INSTALL_SUMMARY}:`
        : `Install ${browserDisplay} into the managed browser cache:`
    )
  )

  body.push('')
  body.push(`  ${colors.bold(colors.blue(installCommand))}`)

  // Chromium managed installs are unbranded tip-of-tree snapshots; Chrome for
  // Testing tracks stable and satisfies chromium targets, recommend it.
  if (browserNorm === 'chromium') {
    body.push('')
    body.push(
      colors.gray(
        'Or install Chrome for Testing (stable channel), chromium targets use it automatically:'
      )
    )

    body.push('')
    body.push(
      `  ${colors.bold(colors.blue(preferredManagedInstallCommand('chrome')))}`
    )
  }

  if (browserNorm === 'edge' && platform === 'win32') {
    body.push('')
    body.push(colors.gray('Or use an Edge already installed. Looked at:'))

    for (const root of [
      '%LOCALAPPDATA%',
      '%ProgramFiles%',
      '%ProgramFiles(x86)%'
    ]) {
      body.push(
        `  ${colors.gray(`${root}\\Microsoft\\Edge\\Application\\msedge.exe`)}`
      )
    }

    body.push('')
    body.push(
      colors.gray(
        `Point at one elsewhere with ${colors.blue('EDGE_BINARY=<path>')} or ${colors.blue('--chromium-binary <path>')}.`
      )
    )
  }

  if (finalCachePath && !systemWide) {
    body.push('')
    body.push(`${dim('PATH')} ${colors.underline(finalCachePath)}`)
  }

  if (isWsl()) {
    body.push('')
    body.push(wslBrowserNote(browserNorm))
  }

  body.push(`Run your command again after the install finishes.`)

  return `${body.join('\n')}\n`
}

export function firefoxLaunchCalled(browser: Browser | string = 'firefox') {
  return `${getLoggingPrefix('debug')} browser  launch browser=${browser}`
}

// LibreWolf resets the remote-debugging pref on every start, so the only
// place a user can turn it on is the overrides file its docs name.
export function librewolfRemoteDebuggingLocked(overridesPath: string) {
  return (
    `${getLoggingPrefix('error')} LibreWolf keeps remote debugging off, so Extension.js can't reach it.\n` +
    `LibreWolf resets ${colors.gray('devtools.debugger.remote-enabled')} to false at every start. ` +
    `Add these two lines to ${colors.underline(overridesPath)} and run the command again:\n` +
    LIBREWOLF_REMOTE_DEBUGGING_LINES.map(
      (line) => `  ${colors.blue(line)}\n`
    ).join('') +
    `Or choose another browser with ${colors.blue('--browser')} ${colors.gray('<firefox|waterfox|zen|floorp>')}.`
  )
}

export function managedGeckoUpdatePolicyFailed(
  policyPath: string,
  error: string
) {
  return (
    `${getLoggingPrefix('warn')} Extension.js couldn't turn off updates for the managed Firefox build.\n` +
    `Firefox can update and restart during this session. Make ${colors.underline(policyPath)} writable to stop this.\n` +
    `${colors.gray(error)}`
  )
}

export function firefoxBinaryArgsExtracted(args: string) {
  return `${getLoggingPrefix('debug')} browser  args="${args}"`
}

export function firefoxNoBinaryArgsFound() {
  return `${getLoggingPrefix('debug')} browser  args=none`
}

export function firefoxFailedToStart(error: unknown) {
  return `${getLoggingPrefix('error')} Firefox failed to start.\n${colors.red(errorDetail(error))}`
}

export function firefoxDryRunNotLaunching() {
  return `${getLoggingPrefix('info')} Dry run: skipping the browser launch.`
}

export function firefoxDryRunBinary(path: string) {
  return `${getLoggingPrefix('info')} ${colors.gray('PATH')} ${colors.underline(path)}`
}

export function firefoxDryRunArgs(args: string) {
  return `${getLoggingPrefix('info')} ${colors.gray('ARGS')} ${colors.gray(args)}`
}

export function safariBuildCalled() {
  return `${getLoggingPrefix('debug')} browser  build browser=safari`
}

function prettyPlatform(platform: string) {
  if (platform === 'win32') return 'Windows'
  if (platform === 'linux') return 'Linux'

  return platform
}

export function safariRequiresMacOS(platform: string) {
  return (
    `${getLoggingPrefix('warn')} Safari extensions can only be built on macOS.\n` +
    `Detected ${colors.gray(prettyPlatform(platform))}.\n` +
    `Target another browser via ${colors.blue('--browser')} ${colors.gray('<chrome|edge|firefox>')}, ` +
    `or run this command on a Mac with Xcode.`
  )
}

export function safariPackagingSkippedNonMac(platform: string) {
  return (
    `${getLoggingPrefix('warn')} Safari packaging needs macOS with Xcode, detected ` +
    `${colors.gray(prettyPlatform(platform))}, so the Xcode packaging step is skipped.\n` +
    `The web-extension build in ${colors.underline('dist/safari')} is still complete and can be ` +
    `packaged later on a Mac with ${colors.blue('extension build --browser=safari')}.`
  )
}

export function safariXcodeRequired(developerDir: string | null) {
  const current = developerDir
    ? `${colors.gray('Active toolchain:')} ${colors.underline(developerDir)}`
    : `${colors.gray('No active developer directory was found.')}`

  return (
    `${getLoggingPrefix('error')} Safari packaging needs the full Xcode app (not just the Command Line Tools).\n` +
    `${colors.red('NOT FOUND')} ${colors.underline('safari-web-extension-converter')}\n` +
    `${current}\n\n` +
    `To enable Safari builds:\n` +
    `- Install ${colors.yellow('Xcode')} from the Mac App Store, then\n` +
    `- Point the toolchain at it: ${colors.blue('sudo xcode-select --switch')} ${colors.gray('/Applications/Xcode.app')}\n` +
    `- Finish setup once: ${colors.blue('xcodebuild -runFirstLaunch')}\n\n` +
    `Prefer to keep building now?\n` +
    `Target another browser via ${colors.blue('--browser')} ${colors.gray('<chrome|edge|firefox>')}.`
  )
}

export function safariToolchainMissing(tool: string) {
  return (
    `${getLoggingPrefix('error')} Can't find the Safari packaging tool.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(tool)}\n` +
    `Your Xcode install looks incomplete.\n` +
    `Run ${colors.blue('xcodebuild -runFirstLaunch')}, or reinstall Xcode from the Mac App Store.`
  )
}

// The line after this one names the project the converter wrote, also as a
// path, so this one says which folder it read.
export function safariConverting(extensionDir: string) {
  return (
    `${getLoggingPrefix('info')} Converting the web extension into a Safari app project…\n` +
    `${colors.gray('FROM')} ${colors.underline(extensionDir)}`
  )
}

export function safariConversionRetried() {
  return `${getLoggingPrefix('warn')} safari-web-extension-converter could not open the project it had just written, so the conversion is retried once.`
}

export function safariConverted(projectDir: string) {
  return (
    `${getLoggingPrefix('success')} Generated the Safari Xcode project.\n` +
    `${colors.gray('PATH')} ${colors.underline(projectDir)}`
  )
}

export function safariAppIconApplied(source: string, files: number) {
  return `${getLoggingPrefix('info')} Made the Safari app icon from ${colors.underline(source)} as it is, ${files} sizes, with no plate added.`
}

export function safariAppIconFromManifest() {
  return (
    `${getLoggingPrefix('info')} The Safari app icon comes from the manifest icons, which the converter sets on a white macOS plate.\n` +
    `To supply the app icon, set ${colors.blue('browser.safari.appIcon')} in extension.config.js (or pass ${colors.blue('--app-icon')}) to a square 1024 px PNG.`
  )
}

export function safariAppIconMissing() {
  return (
    `${getLoggingPrefix('info')} The Safari app has no icon, since the manifest has no ${colors.blue('icons')}.\n` +
    `To give it one, add ${colors.blue('icons')} to the manifest, or set ${colors.blue('browser.safari.appIcon')} in extension.config.js (or pass ${colors.blue('--app-icon')}) to a square 1024 px PNG.`
  )
}

export function safariAppIconSmall(
  source: string,
  pixels: number,
  full: number
) {
  return `${getLoggingPrefix('warn')} ${colors.underline(source)} is ${pixels} px. The app icon set wants ${full} px, so the larger sizes are scaled up.`
}

export function safariAppIconNoSet(projectDir: string) {
  return `${getLoggingPrefix('warn')} No AppIcon.appiconset in ${colors.underline(projectDir)}, so the supplied app icon was not applied.`
}

export function safariBuilding(scheme: string) {
  return `${getLoggingPrefix('info')} Building the Safari app with xcodebuild (scheme ${colors.gray(scheme)})…`
}

export function safariBuilt(appPath: string) {
  return (
    `${getLoggingPrefix('success')} Built the Safari app.\n` +
    `${colors.gray('PATH')} ${colors.underline(appPath)}`
  )
}

export interface SafariAppIdentity {
  bundleId: string
  bundleIdDerived: boolean
  version: string
  // The build number the configuration set. Unset, the version is the build.
  buildNumber?: string
  // What codesign read off the built app, not what the configuration asked.
  signed: boolean
  team: string | null
  requestedTeam?: string
  xcodeProjectPath: string
}

function safariSigningLine(identity: SafariAppIdentity) {
  if (identity.signed) {
    const team = identity.team
      ? `team ${colors.yellow(identity.team)}`
      : 'a team'

    return `signed with ${team}, so Safari loads it with no developer toggle`
  }

  const toggle = `Safari ▸ Settings ▸ Developer ▸ Allow unsigned extensions must be on`
  const requested = String(identity.requestedTeam || '').trim()

  if (requested) {
    return `ad-hoc although ${colors.blue('developmentTeam')} ${colors.yellow(requested)} was set, so ${toggle}`
  }

  return `ad-hoc, so ${toggle} (pass ${colors.blue('--development-team')} to sign)`
}

function safariVersionLine(identity: SafariAppIdentity) {
  const upload = 'App Store Connect wants a new build number per upload'

  if (identity.buildNumber) {
    return (
      `${colors.yellow(identity.version)} (build ${colors.yellow(identity.buildNumber)}), the version from the manifest and the build from ${colors.blue('buildNumber')}. ` +
      `${upload}, so raise ${colors.blue('buildNumber')} before the next archive.`
    )
  }

  return (
    `${colors.yellow(identity.version)} (build ${identity.version}), from the manifest version. ` +
    `${upload}, so bump the manifest version or set ${colors.blue('browser.safari.buildNumber')} (${colors.blue('--build-number')}) before the next archive.`
  )
}

// One block after "Built the Safari app.": the facts build-summary.json
// records, said to the person who has to write them into a README or a store
// listing. Every value is read, none is guessed: the id and version from the
// configuration, the signing from codesign.
export function safariAppIdentity(identity: SafariAppIdentity) {
  const label = (text: string) => colors.gray(text.padEnd(20))
  const bundleIdLine = identity.bundleIdDerived
    ? `${colors.yellow(identity.bundleId)} (generated from the app name, set ${colors.blue('browser.safari.bundleId')} or ${colors.blue('--bundle-id')} to own it)`
    : `${colors.yellow(identity.bundleId)} (yours, set in extension.config.js or by flag)`

  return (
    `${getLoggingPrefix('info')} Safari app identity\n` +
    `  ${label('App bundle id')} ${bundleIdLine}\n` +
    `  ${label('Extension bundle id')} ${colors.yellow(`${identity.bundleId}.Extension`)}\n` +
    `  ${label('Version')} ${safariVersionLine(identity)}\n` +
    `  ${label('Signing')} ${safariSigningLine(identity)}\n` +
    `  ${label('Xcode project')} ${colors.underline(identity.xcodeProjectPath)}`
  )
}

export function safariOpening(target: string) {
  return `${getLoggingPrefix('info')} Opening ${colors.underline(target)}`
}

// `cause` is the one line the tool's own output buried, named before the raw
// tail so the user reads the reason and the remedy without grepping for them.
export function safariToolFailed(
  tool: string,
  exitCode: number | null,
  outputTail: string,
  cause?: string
) {
  const code = exitCode === null ? 'no exit code' : `exit ${exitCode}`
  const tail = outputTail.trim().length
    ? `\n${colors.gray('── last output ──')}\n${outputTail}`
    : `\n${colors.gray('(no output captured)')}`

  return (
    `${getLoggingPrefix('error')} Safari packaging tool ${colors.underline(tool)} ` +
    `failed (${colors.red(code)}).${cause ? `\n${cause}` : ''}${tail}`
  )
}

export interface SafariKnownTeam {
  id: string
  name: string | null
}

function safariKnownTeamsList(teams: SafariKnownTeam[]) {
  return teams
    .map((team) =>
      team.name
        ? `${colors.yellow(team.id)} (${team.name})`
        : colors.yellow(team.id)
    )
    .join(', ')
}

// The three ways out of a team Xcode cannot sign for, one action per line.
// Each caller prefixes the lines for its own shape (`- ` in an error remedy,
// `→` in the setup footnotes).
export function safariTeamRemedyLines(
  team: string,
  knownTeams: SafariKnownTeam[] = []
) {
  const known = knownTeams.length
    ? `Set ${colors.blue('developmentTeam')} to a team Xcode knows: ${safariKnownTeamsList(knownTeams)}.`
    : `Set ${colors.blue('developmentTeam')} to a team Xcode is signed into.`

  return [
    `Sign in to Xcode (Settings, Accounts) with the Apple ID that owns team ${colors.yellow(team)}.`,
    known,
    `Drop ${colors.blue('developmentTeam')} for an ad-hoc build.`
  ]
}

// xcodebuild said "No Account for Team": the configured team is one Xcode
// cannot sign for, so the build could not be signed as asked.
export function safariNoAccountForTeam(
  team: string,
  knownTeams: SafariKnownTeam[] = []
) {
  return (
    `Xcode has no account for team ${colors.yellow(team)}, so it couldn't sign the app with it.\n` +
    safariTeamRemedyLines(team, knownTeams)
      .map((line) => `- ${line}`)
      .join('\n')
  )
}

// What codesign read off the built app, next to what the build asked for.
export interface SafariSigningNote {
  // The team the app on disk is signed with, null for an ad-hoc signature.
  team?: string | null
  // The developmentTeam the configuration asked for, when any.
  requestedTeam?: string
  // xcodebuild named the requested team in a "No Account for Team" line.
  noAccount?: boolean
  knownTeams?: SafariKnownTeam[]
}

// Apple's converter table is years out of date, so it also flags keys the
// build keeps on purpose. Named here, a kept key reads as a decision.
const SAFARI_KEPT_ON_PURPOSE: Record<string, string> = {
  world: 'Safari has honored the MAIN world since Safari 18, so the key stays',
  icon_variants:
    'WebKit has code for the key and the build fills icons beside it, so the key stays'
}

export function safariConverterWarnings(warnings: string[]) {
  const kept = warnings
    .map((line) => line.trim())
    .filter((line) => line in SAFARI_KEPT_ON_PURPOSE)

  const keptLines = kept
    .map(
      (line) =>
        `  ${colors.yellow(line)} ${colors.gray(SAFARI_KEPT_ON_PURPOSE[line])}`
    )
    .join('\n')

  return (
    `${getLoggingPrefix('warn')} safari-web-extension-converter reported ` +
    `${colors.yellow(String(warnings.length))} ${warnings.length === 1 ? 'warning' : 'warnings'}, some manifest keys/APIs ` +
    `may not be supported by Safari:\n` +
    warnings.map((line) => `  ${colors.gray('•')} ${line}`).join('\n') +
    (kept.length
      ? `\nExtension.js kept ${kept.length === 1 ? 'one of these keys' : 'some of these keys'} on purpose:\n${keptLines}`
      : '')
  )
}

export function safariDefaultBundleIdNote(bundleId: string) {
  return (
    `${getLoggingPrefix('info')} Bundle id ${colors.gray(bundleId)} ` +
    `(generated, set ${colors.blue('--bundle-id')} to own it).`
  )
}

export function safariOpenHint(appPath: string, appName: string) {
  // Ad-hoc and team-signed apps enable the same way, so this does not branch on
  // the signature. Only a folder-loaded extension needs the developer menu.
  return (
    `${getLoggingPrefix('info')} Launch it once to register with Safari: ` +
    `${colors.blue('open')} ${colors.underline(`"${appPath}"`)}\n` +
    `Then turn on ${colors.yellow(appName)} in Safari ▸ Settings ▸ Extensions.`
  )
}

export function safariDryRunNotBuilding() {
  return `${getLoggingPrefix('info')} Dry run: skip the Safari app build.`
}

export function safariDryRunConverter(cmd: string) {
  return `${getLoggingPrefix('info')} Converter: ${colors.gray(cmd)}.`
}

export function safariDryRunXcodebuild(cmd: string) {
  return `${getLoggingPrefix('info')} xcodebuild: ${colors.gray(cmd)}.`
}

export const SAFARI_AD_HOC_LOADING =
  'Safari runs an ad-hoc build only while unsigned extensions are allowed, and Safari turns that off at quit'

export const SAFARI_TEAM_SIGNED_LOADING =
  'A team-signed build needs no toggle, and the Apple Development certificate of an Xcode account signed in on this Mac is enough for local runs, no Developer ID needed'

export const SAFARI_DEVELOPMENT_TEAM_HELP =
  'sign the Safari app with an Apple Developer team id (safari targets only), so Safari loads it with no per-launch toggle. ' +
  `Without it the build is ad-hoc signed. ${SAFARI_AD_HOC_LOADING} (Settings ▸ Developer ▸ Allow unsigned extensions). ` +
  `${SAFARI_TEAM_SIGNED_LOADING}`

export const SAFARI_APP_CATEGORY_HELP =
  'set the App Store category of the Safari app, such as public.app-category.productivity (safari targets only). App Store Connect refuses a macOS app without one'

export const SAFARI_ENCRYPTION_HELP =
  'answer the export compliance question in the Safari app (safari targets only). Pass `false` when the app uses no encryption beyond what the system provides, so an upload does not wait for the answer'

export const SAFARI_BUILD_NUMBER_HELP =
  'set the build number of the Safari app, one to three period-separated integers (safari targets only). Raise it to upload the same version again. Defaults to the manifest version'

export const SAFARI_APP_ICON_HELP =
  'make the Safari app icon from this square PNG, 1024 px, unchanged (safari targets only). Defaults to the icon set the converter builds from the manifest icons'

export function safariNextSteps(
  appName: string,
  signed?: boolean,
  signing: SafariSigningNote = {},
  // The Safari whose menu the steps walk, when it is not the system one.
  app = 'Safari'
) {
  const name = colors.yellow(appName)
  const unsignedStep = signed
    ? ''
    : `  ${colors.gray('1.')} ${app} ▸ Settings ▸ Developer ▸ Allow unsigned extensions (Safari turns it off at quit, so turn it on after each relaunch)\n`
  const enableStep = `  ${colors.gray(signed ? '1.' : '2.')} ${app} ▸ Settings ▸ Extensions ▸ turn on ${name}\n`
  const websitesStep = `  ${colors.gray(signed ? '2.' : '3.')} ${app} ▸ Settings ▸ Websites ▸ ${name} ▸ For other websites ▸ Allow\n`
  const steps =
    `${getLoggingPrefix('info')} One-time setup to load ${name} in ${app}, or pass ${colors.blue('--enable-extension')} to let Extension.js do it:\n` +
    unsignedStep +
    enableStep +
    websitesStep +
    `  ${colors.gray('→')} Use a regular ${app} window for this, a trip to Settings from the automation window ends the WebDriver session.\n`

  if (signed) {
    const team = signing.team
      ? `team ${colors.yellow(signing.team)}`
      : 'your team id'

    return (
      steps +
      `  ${colors.gray('→')} Signed with ${team}, so Safari loads it with no developer toggle and the identity is stable for distribution.`
    )
  }

  const adHoc =
    `  ${colors.gray('→')} Ad-hoc signed. ${SAFARI_AD_HOC_LOADING}. With the toggle off after a relaunch, the toolbar button stays but does nothing.\n` +
    `  ${colors.gray('→')} Pass ${colors.blue('--development-team')} to sign with your team. ${SAFARI_TEAM_SIGNED_LOADING}.\n` +
    `  ${colors.gray('→')} Safari keys stored data on the appex id, so ${colors.yellow('storage.local')} survives rebuilds.`
  const requested = String(signing.requestedTeam || '').trim()

  if (!requested) return steps + adHoc

  // The configuration asked for a team and the app on disk carries none, so
  // the line says what happened instead of echoing the configuration.
  const why = signing.noAccount
    ? 'Xcode has no account for that team'
    : 'Xcode did not sign with it'

  return (
    steps +
    `  ${colors.gray('→')} Ad-hoc signed although ${colors.blue('developmentTeam')} ${colors.yellow(requested)} was set: ${why}.\n` +
    safariTeamRemedyLines(requested, signing.knownTeams)
      .map((line) => `  ${colors.gray('→')} ${line}`)
      .join('\n')
  )
}

// The signature decides the identity Safari files the extension under, so a
// build whose team changed (ad-hoc to team, team to team) is a new extension
// to Safari and has to be enabled again.
export function safariSigningChanged(
  appName: string,
  before: string,
  after: string
) {
  return (
    `${getLoggingPrefix('info')} ${colors.yellow(appName)} is now ${after} signed and the last build was ${before} signed, ` +
    `so Safari treats it as a new extension and the setup steps run again.`
  )
}

export function safariEnableStep(
  step: string,
  before: string | null,
  after: string | null,
  detail?: string,
  app = 'Safari'
) {
  const reading =
    before === null
      ? `${colors.gray('read back')} ${colors.yellow(after ?? 'nothing')}`
      : `${colors.gray('read')} ${colors.yellow(before)} ${colors.gray('→')} ${colors.yellow(after ?? 'nothing')}`

  return `${getLoggingPrefix('info')} ${app} ${step}: ${reading}${detail ? ` ${colors.gray(detail)}` : ''}.`
}

export function safariPromptWait(
  step: 'unsigned' | 'enabled',
  seconds: number,
  app = 'Safari'
) {
  const what =
    step === 'unsigned'
      ? 'allows unsigned extensions'
      : 'turns the extension on'

  return `${getLoggingPrefix('info')} ${app} asks for Touch ID or the password before it ${what}. Answer it in ${app}, this run reads the setting for ${seconds} s.`
}

// The box is one setting for all of Safari, not for this project.
export function safariUnsignedWakesOthers() {
  return (
    `${getLoggingPrefix('info')} Allow unsigned extensions is on for every unsigned extension Safari remembers, so one from another project can run or open a window too. ` +
    `Pass ${colors.yellow('--development-team')} to sign this build and leave the box off.`
  )
}

export function safariEnabled(
  appName: string,
  otherWebsites: string | null,
  everyWebsite = false,
  app = 'Safari'
) {
  const access = everyWebsite
    ? `allowed on ${colors.yellow('every website')}`
    : `other websites ${colors.yellow(otherWebsites ?? 'unread')}`

  return `${getLoggingPrefix('success')} ${colors.yellow(appName)} is on in ${app}, ${access}.`
}

export function safariEnableIncomplete(appName: string, reason: string) {
  return (
    `${getLoggingPrefix('warn')} Couldn't finish enabling ${colors.yellow(appName)} in Safari: ${reason}\n` +
    `Finish the steps below by hand.`
  )
}

// macOS still lists this project's appex under an id it had before. Safari
// keeps one switch per id, so the earlier one being on does nothing for this.
export function safariEarlierBuildListed(
  appName: string,
  earlierIds: string[],
  currentId: string
) {
  const earlier = earlierIds.map((id) => colors.yellow(id)).join(', ')
  const plural = earlierIds.length === 1 ? 'an earlier build' : 'earlier builds'

  return (
    `${getLoggingPrefix('info')} Safari also lists ${earlier} from ${plural} of ${colors.yellow(appName)} in this project. ` +
    `Its switch does not carry over to ${colors.yellow(currentId)}, the one this run installed, so that is the row to turn on.`
  )
}

// The same appex id is on under another signing identity, so Safari runs
// that earlier build beside this one and can answer with its files.
export function safariStaleSignedRowEnabled(
  appexId: string,
  staleTeam: string,
  currentTeam: string
) {
  const stale =
    staleTeam === 'UNSIGNED'
      ? 'the unsigned'
      : `the ${colors.yellow(staleTeam)}-signed`
  const current =
    currentTeam === 'UNSIGNED'
      ? 'unsigned'
      : `${colors.yellow(currentTeam)}-signed`

  return (
    `${getLoggingPrefix('warn')} Safari has ${stale} build of ${colors.yellow(appexId)} turned on beside this ${current} one, ` +
    `and serves that stale build's files when the two share an id ("Safari can't find the file" on a page the new build moved). ` +
    `Turn ${stale} row off in Safari ▸ Settings ▸ Extensions` +
    (staleTeam === 'UNSIGNED'
      ? '.'
      : `, or sign this build with ${colors.blue('--development-team')} ${colors.yellow(staleTeam)} so it replaces it.`)
  )
}

export function safariAccessibilityDenied(host: string) {
  return (
    `${getLoggingPrefix('warn')} Can't drive Safari's settings without an Accessibility grant for ${colors.yellow(host)}.\n` +
    `Open System Settings ▸ Privacy & Security ▸ Accessibility, add ${colors.yellow(host)}, and run again.`
  )
}

export function safariRegistered(appName: string) {
  return `${getLoggingPrefix('success')} Safari recognizes ${colors.yellow(appName)}, finish enabling it with the steps above.`
}

// `open` raised the app but the window server never named a process for it,
// so the session contract has an identity and a binary but nothing to attach to.
export function safariPidUnresolved(appName: string) {
  return (
    `${getLoggingPrefix('warn')} Opened ${colors.yellow(appName)} but could not find its process id.\n` +
    `The session's ready.json names the app and the extension without a ${colors.gray('browserPid')}.`
  )
}

export function safariNotYetRegistered(appName: string) {
  return (
    `${getLoggingPrefix('info')} Safari hasn't picked up ${colors.yellow(appName)} yet.\n` +
    `Open the app once, then check Safari ▸ Settings ▸ Extensions.`
  )
}

// Safari grants one automation session at a time, so the session names the one
// it holds and a tool attaches to it instead of fighting for its own.
export function safariWebDriverSession(port: number, sessionId: string) {
  return (
    `${getLoggingPrefix('info')} WebDriver session ${colors.gray(sessionId)} on port ${colors.yellow(String(port))}.\n` +
    `ready.json carries it as ${colors.gray('webdriverPort')} and ${colors.gray('webdriverSessionId')}, attach to it instead of opening another.`
  )
}

export function safariStartingUrlOpened(url: string) {
  return `${getLoggingPrefix('info')} Opened the starting URL ${colors.underline(url)} in the Safari automation window.`
}

export function safariStartingUrlNotOpened(url: string, reason: string) {
  return `${getLoggingPrefix('warn')} Did not open the starting URL ${colors.underline(url)}: ${reason}`
}

export function safariWebDriverUnavailable(
  reason: string,
  app?: {name: string; driver: string; pinned: boolean}
) {
  const head = `${getLoggingPrefix('info')} No WebDriver session for this run: ${reason}\n`

  // A Safari with a driver of its own keeps its own automation switch.
  if (app?.pinned && app.driver !== 'safaridriver') {
    return (
      head +
      `Run ${colors.gray(`"${app.driver}" --enable`)} once and turn on ${app.name} ▸ Settings ▸ Developer ▸ Allow remote automation so tools can read its pages. The switch in the Safari that ships with macOS does not count for ${app.name}.`
    )
  }

  return (
    head +
    `Run ${colors.gray('safaridriver --enable')} once and turn on Safari ▸ Settings ▸ Developer ▸ Allow remote automation (Safari ▸ Develop ▸ Allow Remote Automation on older Safari) so tools can read Safari pages.`
  )
}

// Says which Safari the run drives, since --safari-binary can name another.
export function safariPinnedApp(app: {
  name: string
  bundleId: string
  driver: string
}) {
  const driver =
    app.driver === 'safaridriver'
      ? `the ${colors.gray('safaridriver')} on PATH`
      : colors.underline(app.driver)

  return (
    `${getLoggingPrefix('info')} This run drives ${colors.yellow(app.name)} (${colors.gray(app.bundleId)}), the Safari ${colors.blue('--safari-binary')} names. ` +
    `Its WebDriver session comes from ${driver}, and the enable step reads and sets the switches of ${app.name} only.`
  )
}

export function safariBinaryUnreadable(binary: string) {
  return (
    `${getLoggingPrefix('warn')} ${colors.blue('--safari-binary')} ${colors.underline(binary)} names no app bundle this run can read, so it does not steer the run: the Safari that ships with macOS is driven.\n` +
    `Pass the app itself, such as ${colors.gray('"/Applications/Safari Technology Preview.app"')}.`
  )
}

// The reload that follows announces itself, and a reload that reached nobody
// prints its own warning, so this line states the rebuild and nothing more.
export function safariRebuilt(appName: string) {
  return `${getLoggingPrefix('success')} Rebuilt ${colors.yellow(appName)}.`
}

export function safariProjectStale() {
  return `${getLoggingPrefix('info')} Regenerating the Xcode project, manifest.json or identity options changed since it was generated.`
}

export function safariForcedRegeneration() {
  return `${getLoggingPrefix('info')} Regenerating the Xcode project, ${colors.blue('--force-regenerate')} is set.`
}

export function safariRegenerationDiscards(preservedKeys: string[]) {
  return (
    `${getLoggingPrefix('warn')} Regenerating replaces the Xcode project: customizations ` +
    `made in Xcode (entitlements, capabilities, added files/targets) are ${colors.red('discarded')}.\n` +
    `Preserved automatically: ${colors.yellow(preservedKeys.join(', '))}.\n` +
    `If you customized the project, back it up before continuing.`
  )
}

export function safariSettingsPreserved(keys: string[]) {
  return (
    `${getLoggingPrefix('info')} Preserved Xcode build settings across regeneration: ${colors.yellow(keys.join(', '))}.\n` +
    `If any other project-level tweaks were lost, reconfigure them in Xcode.`
  )
}

export function safariBuildUpToDate() {
  return `${getLoggingPrefix('info')} Skipping xcodebuild, the Safari app is up to date with the build.`
}

export function safariSkippingConversion() {
  return `${getLoggingPrefix('info')} Skipping the conversion, the Xcode project is up to date with manifest.json.`
}

export function cdpClientFoundTargets(count: number) {
  return `${getLoggingPrefix('debug')} cdp      targets=${count}`
}

export function cdpClientTargetWebSocketUrlStored() {
  return `${getLoggingPrefix('debug')} cdp      targetWsUrl=stored`
}

export function cdpClientConnected(host: string, port: number) {
  return `${getLoggingPrefix('debug')} cdp      connected host=${host} port=${port}`
}

export function cdpClientConnectionError(error: string) {
  return `${getLoggingPrefix('error')} The Chrome debugging connection failed.\n${colors.red(error)}`
}

export function cdpClientBrowserConnectionEstablished() {
  return `${getLoggingPrefix('debug')} cdp      browserConnection=established`
}

export function cdpClientConnectionClosed() {
  return `${getLoggingPrefix('debug')} cdp      connection=closed`
}

export function cdpClientLoadEventTimeout() {
  return `${getLoggingPrefix('debug')} cdp      loadEvent=timeout proceed=true`
}

export function cdpClientExtensionUnloadFailed(
  extensionId: string,
  error: string
) {
  return `${getLoggingPrefix('error')} Chrome couldn't unload extension ${colors.gray(extensionId)}.\n${colors.red(error)}`
}

export function cdpClientExtensionInfoFailed(
  extensionId: string,
  error: string
) {
  return `${getLoggingPrefix('error')} Chrome couldn't read extension info for ${colors.gray(extensionId)}.\n${colors.red(error)}`
}

export function cdpClientExtensionLoadFailed(path: string, error: string) {
  return (
    `${getLoggingPrefix('error')} Chrome couldn't load the extension.\n` +
    `${colors.gray('PATH')} ${colors.underline(path)}\n` +
    `${colors.red(error)}`
  )
}

export function firefoxRdpClientConnected(host: string, port: number) {
  return `${getLoggingPrefix('debug')} rdp      connected host=${host} port=${port}`
}

export function firefoxRdpClientTestingEvaluation() {
  return `${getLoggingPrefix('debug')} rdp      evaluation=test`
}

export function firefoxRdpClientFailedToGetMainHTML() {
  return (
    `${getLoggingPrefix('error')} Couldn't read the page document over the Firefox remote debugging protocol.\n` +
    `The tab usually navigated or closed before the request finished.\n` +
    `Reload the page and try again.\n` +
    `If it persists, restart the dev session.`
  )
}

export function firefoxRdpReinjectListAddonsFailed(error: string) {
  return `${getLoggingPrefix('debug')} rdp      reinject listAddons=failed error="${error}"`
}

export function firefoxRdpReinjectNoDescriptor(
  addonId: string,
  addons: string
) {
  return `${getLoggingPrefix('debug')} rdp      reinject descriptor=none addon=${addonId} addons=${addons}`
}

export function firefoxRdpReinjectWatcherUnavailable(
  descriptorActor: string,
  detail: string
) {
  return `${getLoggingPrefix('debug')} rdp      reinject watcher=unavailable actor=${descriptorActor} detail="${detail}"`
}

export function firefoxRdpReinjectWatchTargetsFailed(
  watcherActor: string,
  error: string
) {
  return `${getLoggingPrefix('debug')} rdp      reinject watchTargets=failed actor=${watcherActor} error="${error}"`
}

export interface DevManifestInfo {
  name?: string
  version?: string
  hostPermissions?: string[]
  permissions?: string[]
}

export interface DevClientManagementInfo {
  name?: string
  version?: string
}

export interface DevClientMessage {
  data?: {id?: string; management?: DevClientManagementInfo}
}

// The path as the command was given it, for a path at or below a project
// named through a link. The build remembers that spelling on the process.
function asAskedPath(target: string): string {
  const askedPaths = (
    globalThis as {[key: symbol]: Map<string, string> | undefined}
  )[Symbol.for('extension-js.asked-paths')]
  let found = ''

  if (!(askedPaths instanceof Map)) return target

  for (const real of askedPaths.keys()) {
    if (real.length <= found.length) continue

    if (target === real || target.startsWith(real + path.sep)) found = real
  }

  return found ? askedPaths.get(found) + target.slice(found.length) : target
}

// Card values collapse the home dir for scanability. Evidence and debug lines
// never do, so a pasted path stays valid.
export function collapseHomeDirInCardValue(value: string): string {
  const raw = asAskedPath(String(value || ''))
  const home = os.homedir()
  if (!home || !raw.startsWith(home)) return raw

  const rest = raw.slice(home.length)
  if (rest === '') return '~'
  if (rest.startsWith(path.sep) || rest.startsWith('/')) return `~${rest}`

  return raw
}

// A pin is the user's own choice, and a system install is the one outcome the
// managed browsers do not share, so those two are the ones the card names.
export function binaryProvenanceNote(
  provenance?: 'managed' | 'pinned' | 'system' | 'snapshot',
  browser?: BrowserType | string,
  pinnedBy?: string
): string {
  if (provenance === 'pinned') {
    return `(pinned with ${pinnedBy || pinnedBinaryFlag(browser)})`
  }

  // Safari and the forks only ever run from the system, so nothing differs.
  if (provenance === 'system' && hasManagedInstall(browser)) {
    return '(system install)'
  }

  return ''
}

// The dry run plan says how its binary was chosen, in the card's own words.
export function binarySourceLabel(
  provenance?: 'managed' | 'pinned' | 'system' | 'snapshot',
  browser?: BrowserType | string,
  pinnedBy?: string
): string {
  if (provenance === 'pinned') {
    return `pinned with ${pinnedBy || pinnedBinaryFlag(browser)}`
  }

  if (provenance === 'snapshot') return 'managed snapshot'
  if (provenance === 'system') return 'system install'

  return provenance === 'managed' ? 'managed' : ''
}

// The targets extension install downloads into the managed cache.
function hasManagedInstall(browser?: BrowserType | string): boolean {
  return ['chrome', 'chromium', 'edge', 'firefox'].includes(
    String(browser || '')
  )
}

// Each engine family has its own pin flag, so the note names the one the
// user typed instead of --chromium-binary on a Firefox or Safari card.
function pinnedBinaryFlag(browser?: BrowserType | string): string {
  const name = String(browser || '')

  if (isFirefoxBrowser(name)) return '--gecko-binary'
  if (name === 'safari' || name === 'webkit-based') return '--safari-binary'

  return '--chromium-binary'
}

export function runningInDevelopment(
  manifest: DevManifestInfo,
  browser: BrowserType,
  message: DevClientMessage,
  browserVersionLine?: string,
  updateSuffix?: string,
  opts?: {
    includeExtensionId?: boolean
    runLabel?: string
    profilePath?: string
    binaryPath?: string
    binaryProvenance?: 'managed' | 'pinned' | 'system' | 'snapshot'
    binaryPinnedBy?: string
  }
) {
  const capitalize = (str: string) => str.charAt(0).toUpperCase() + str.slice(1)
  const manifestName = manifest.name || 'Extension.js'
  let browserDevToolsUrl: string

  switch (browser) {
    case 'chrome':
      browserDevToolsUrl = 'chrome://extensions'
      break
    case 'edge':
      browserDevToolsUrl = 'edge://extensions'
      break
    default:
      browserDevToolsUrl = isFirefoxBrowser(browser)
        ? 'about:debugging#/runtime/this-firefox'
        : ''
  }

  if (!message.data) {
    return (
      `${getLoggingPrefix('error')} No client data received for ${manifestName}.\n\n` +
      `${colors.red("Extension.js can't read data from your extension.")}\n` +
      `${colors.red('To fix, ensure that:')}\n\n` +
      `- Your extension is enabled in ${colors.underline(browserDevToolsUrl)}\n` +
      `- No previous ${capitalize(browser)} browser instance is open\n\n` +
      `If both hold, restart the ${colors.yellow(manifest.name || '')} and the\n` +
      `${colors.yellow('Manager Extension')} in ${colors.underline(browserDevToolsUrl)} and try again.\n` +
      `If the issue persists, report a bug:\n` +
      colors.underline(`https://github.com/extension-js/extension.js/issues`)
    )
  }

  const {id = '', management} = message.data as {
    id?: string
    management?: {name?: string; version?: string}
  }

  if (!management) {
    if (isDebug()) {
      return (
        `${getLoggingPrefix('error')} No management API info received from the client for ${manifestName}.\n` +
        `The extension may not have finished loading, or the in-browser companion didn't attach.`
      )
    }
  }

  const {version = ''} = management as {
    name?: string
    version?: string
  }
  // Note: keep dynamic import here to avoid ESM JSON import issues at compile time in some bundlers
  const extensionVersion =
    process.env.EXTENSION_DEVELOP_VERSION ||
    process.env.EXTENSION_CLI_VERSION ||
    (() => {
      try {
        return require('../../../package.json').version
      } catch {
        return 'unknown'
      }
    })()

  const baseBrowserLabel = browserRowValue(
    String(browser || 'unknown'),
    resolveBrowserVersionLine(browser, browserVersionLine, {
      pinned: opts?.binaryProvenance === 'pinned'
    })
  )
  const provenanceNote = binaryProvenanceNote(
    opts?.binaryProvenance,
    browser,
    opts?.binaryPinnedBy
  )
  const browserLabel = provenanceNote
    ? `${baseBrowserLabel} ${provenanceNote}`
    : baseBrowserLabel

  const cleanId = String(id || '').trim()

  const includeExtensionId = opts?.includeExtensionId !== false

  const updateNotice = updateSuffix ? ` ${updateSuffix}` : ''

  const displayName = String(manifestName)
  const displayVersion = String(version || manifest.version || '')

  return card({
    version: extensionVersion,
    suffix: updateNotice.trim(),
    rows: [
      {label: 'Browser', value: browserLabel},
      // No Binary row in any case. A pinned run says so in the Browser row,
      // and the path the user typed is the path they typed; spending the
      // card's last row to echo it costs the Profile row, which is the only
      // value on the card that nothing else on screen carries.
      {
        label: 'Extension',
        value: displayVersion ? `${displayName} ${displayVersion}` : displayName
      },
      // Priority order, because MAX_CARD_ROWS keeps the first three that have
      // a value. Profile outranks Extension ID deliberately: the browser this
      // command just opened shows the id on chrome://extensions, while nothing
      // in the browser tells you which profile directory the session is using.
      // Both stay in ready.json (profilePath, extensionId) for machines, and
      // the id still appears here whenever a run has no profile to report.
      {
        label: 'Profile',
        value: collapseHomeDirInCardValue(
          String(opts?.profilePath || '').trim()
        )
      },
      // Run ID before Extension ID: a run label is only ever populated when a
      // caller explicitly asked for it (printProdBannerOnce's includeRunId),
      // so it is a request, while the extension id is derivable from the dist
      // path and visible on chrome://extensions. Both are in ready.json.
      {label: 'Run ID', value: opts?.runLabel || ''},
      {
        label: 'Extension ID',
        value: includeExtensionId ? cleanId : ''
      }
    ]
  })
}

// What the session has that the production build lacks, one line per kind
// under the card. The reasons stay in the ready contract, under devAdditions.
export function devAdditionsNote(
  additions: ReadonlyArray<{
    kind: string
    value: string
    applied?: boolean
    cause?: string
  }>
): string {
  const row = (label: string, value: string) =>
    `    ${label.padEnd(15)}${colors.gray(value)}`
  const valuesOf = (kind: string) => [
    ...new Set(
      additions.filter((entry) => entry.kind === kind).map((e) => e.value)
    )
  ]
  const lines: string[] = []
  const kinds = [
    ['permission', 'permissions'],
    ['host_permission', 'host access'],
    ['web_accessible_resource', 'web_accessible_resources']
  ]

  for (const [kind, noun] of kinds) {
    const values = valuesOf(kind)
    if (!values.length) continue

    lines.push(row('Dev only', `${noun} ${values.join(', ')}`))
  }

  for (const flag of additions.filter((e) => e.kind === 'browser_flag')) {
    if (flag.value === '--disable-infobars') {
      lines.push(row('Dev flag', `${flag.value} ${infobarsFlagVerdict(flag)}`))
      continue
    }

    const verdict =
      flag.cause === 'debugger-permission'
        ? 'left out for the debugger permission, browserFlags restores it'
        : flag.cause === 'exclude-browser-flags' || flag.applied === false
          ? 'left out by excludeBrowserFlags, the debugger bar shows'
          : flag.cause === 'browser-flags'
            ? 'hides the debugger bar, passed by browserFlags'
            : 'hides the debugger bar, excludeBrowserFlags shows it'

    lines.push(row('Dev flag', `${flag.value} ${verdict}`))
  }

  for (const pref of additions.filter((e) => e.kind === 'browser_preference')) {
    const verdict =
      pref.cause === 'preferences'
        ? 'left to the browser, preferences sets it'
        : pref.cause === 'unavailable' || pref.applied === false
          ? 'not written, the browser did not take it'
          : 'written to this kept profile and stays there, preferences changes it'

    lines.push(row('Dev pref', `${pref.value} ${verdict}`))
  }

  return lines.join('\n')
}

// This flag is passed for the bar, not against it, so it reads the other way.
function infobarsFlagVerdict(flag: {applied?: boolean; cause?: string}) {
  if (flag.cause === 'debugger-permission') {
    return 'passed for the debugger permission, clears the testing notice so the debugger bar shows'
  }

  return flag.applied === false
    ? 'left out by excludeBrowserFlags, the testing notice can hold the debugger bar back'
    : 'passed by browserFlags, hides infobars that have no button'
}

export function emptyLine() {
  // Turbo-prefixed logs can collapse truly empty lines; keep one space.
  return ' '
}

export function separatorLine() {
  return ''.padEnd(80, '=')
}

export function devChromiumDebugPort(finalPort: number, requestedPort: number) {
  return `${getLoggingPrefix('debug')} browser  cdpPort=${finalPort} requested=${requestedPort}`
}

export function chromiumDebugPortNotOurs(
  port: number,
  owner: 'another-browser' | 'closed'
) {
  const found =
    owner === 'closed'
      ? `This browser did not open its debugging port ${port}.`
      : `Debugging port ${port} is answered by another browser, not the one this session launched.`

  return (
    `${getLoggingPrefix('warn')} ${found}\n` +
    `The run record names no cdpPort, so no client attaches to the wrong browser. The session itself goes on over its own pipe. Close what holds the port or pass another ${colors.blue('--port')}, then start again.`
  )
}

export function devFirefoxDebugPort(finalPort: number, requestedPort: number) {
  return `${getLoggingPrefix('debug')} browser  rdpPort=${finalPort} requested=${requestedPort}`
}

export function devFirefoxProfilePath(profilePath: string) {
  return `${getLoggingPrefix('debug')} browser  profile=firefox path=${profilePath}`
}

export function cdpUnifiedExtensionLog(ts: string, payload: unknown) {
  const data = (() => {
    try {
      return JSON.stringify(payload)
    } catch {
      return String(payload)
    }
  })()

  return `[extension-log ${ts}] ${data}`
}

export function firefoxInspectSourceNonFatal(message: string) {
  return `${getLoggingPrefix('warn')} Firefox inspect hit a non-fatal error.\n${colors.yellow(message)}`
}

export function browserRunnerError(body: string) {
  return `${getLoggingPrefix('error', body)} ${body}`
}

export function requireChromiumBinaryForChromiumBased() {
  const body =
    `The ${colors.yellow('chromium-based')} target needs a Chromium binary.\n` +
    `Pass ${colors.blue('--chromium-binary')} ${colors.gray('<abs-path>')} to choose one.\n`

  return browserRunnerError(body)
}

export function requireGeckoBinaryForGeckoBased() {
  const body =
    `The ${colors.yellow('gecko-based')} and ${colors.yellow('firefox-based')} targets need a Firefox or Gecko binary.\n` +
    `Pass ${colors.blue('--gecko-binary')} ${colors.gray('<abs-path>')} to choose one.\n`

  return browserRunnerError(body)
}

export function invalidChromiumBinaryPath(
  p: string,
  source = '--chromium-binary'
) {
  const body =
    `Can't find a Chromium binary at the given path.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(p)}\n` +
    correctBinarySourceLine(source, 'path')

  return browserRunnerError(body)
}

export function invalidGeckoBinaryPath(p: string, source = '--gecko-binary') {
  const body =
    `Can't find a Firefox or Gecko binary at the given path.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(p)}\n` +
    correctBinarySourceLine(source, 'path')

  return browserRunnerError(body)
}

// A flag starts with dashes and a variable is all capitals. Anything else
// is a config key, written as "<key> in <config file>".
export function binaryPinSourceKind(source: string): 'flag' | 'env' | 'config' {
  if (source.startsWith('--')) return 'flag'

  return /^[A-Z][A-Z0-9_]*$/.test(source) ? 'env' : 'config'
}

// The flag, the environment variable or the config key that named the
// binary, so the last line tells the person which one to correct.
function correctBinarySourceLine(source: string, noun: string): string {
  const kind = binaryPinSourceKind(source)

  if (kind === 'flag') {
    return `Pass ${colors.blue(source)} ${colors.gray('<abs-path>')} with a working ${noun}.`
  }

  return `Set ${colors.blue(source)} to a working ${noun}, or ${kind === 'env' ? 'unset' : 'remove'} it to run the managed or system browser.`
}

export function binaryNotExecutable(p: string, source: string) {
  const body =
    `The browser binary at the given path can't be run, it is not an executable file.\n` +
    `${colors.gray('NOT EXECUTABLE')} ${colors.underline(p)}\n` +
    correctBinarySourceLine(source, 'binary')

  return browserRunnerError(body)
}

// The reason under a "couldn't start" block, so it carries no prefix. It
// names the pinned file and what chose it, with the errno in parentheses.
export function pinnedBinaryCouldNotRun(
  p: string,
  source: string,
  refusal: string
) {
  return (
    `The pinned browser binary could not be run, ${refusal}.\n` +
    `${colors.gray(`PINNED BY ${source}`)} ${colors.underline(p)}\n` +
    `The file may not be a browser. ${correctBinarySourceLine(source, 'browser binary')}`
  )
}

// Plain text, for the contract and for the line under a human block.
export function pinnedBinaryMayNotBeBrowser(p: string, source: string) {
  const kind = binaryPinSourceKind(source)
  const fix =
    kind === 'flag'
      ? `Pass ${source} <abs-path> with a working browser binary.`
      : `Set ${source} to a working browser binary, or ${kind === 'env' ? 'unset' : 'remove'} it to run the managed or system browser.`

  return `The binary at ${p} was pinned by ${source} and may not be a browser. ${fix}`
}

export function binaryOverrideNotFound(name: string, p: string) {
  const body =
    `Can't find a browser binary at the path ${name} names.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(p)}\n` +
    correctBinarySourceLine(name, 'path')

  return browserRunnerError(body)
}

export function browserBinaryVersionTimedOut(
  p: string,
  source: string,
  seconds: number
) {
  const body =
    `The browser binary at ${p} did not answer within ${seconds} seconds when asked for its version, so it can't be used.\n` +
    `${colors.gray('NOT USABLE')} ${colors.underline(p)}\n` +
    correctBinarySourceLine(source, 'binary')

  return browserRunnerError(body)
}

export function rdpInvalidRequestPayload() {
  return (
    `${getLoggingPrefix('error')} Received an unreadable Firefox remote debugging message.\n` +
    `The debugging connection is out of sync with the browser, usually after a crash or an abrupt reload.\n` +
    `Restart the dev session.\n` +
    `If it repeats, report it with your Firefox version.`
  )
}

export function firstRunInstallOffer(browser: string) {
  const name = managedBrowserDisplayName(browser)

  return (
    `${getLoggingPrefix('info')} ${name} is not installed yet.\n` +
    `Extension.js runs your extension in a version-pinned browser with an isolated profile, ` +
    `so it never touches the browser you use every day.\n` +
    `${colors.gray('NO DOWNLOAD')} ${colors.blue('--browser=edge')} or ${colors.blue('--browser=brave')} ` +
    `use a browser already on this machine, and ${colors.blue('--chromium-binary')} ${colors.gray('<abs-path>')} ` +
    `pins any binary, including your own Chrome.`
  )
}

export function firstRunInstallQuestion(browser: string) {
  const name = managedBrowserDisplayName(browser)

  return `${getLoggingPrefix('info')} Download ${name} now? ${colors.gray('[Y/n]')} `
}

export function firstRunInstallDeclined(browser: string) {
  return (
    `${getLoggingPrefix('info')} Skipped the download.\n` +
    `Run ${colors.blue(`npx extension install ${browser}`)} when you want it, ` +
    `or pass one of the no-download options above.`
  )
}

export function firstRunInstallFailed(browser: string, reason: string) {
  return (
    `${getLoggingPrefix('warn')} The download did not finish.\n` +
    `${colors.gray('REASON')} ${reason}\n` +
    `Run ${colors.blue(`npx extension install ${browser}`)} to see the full output.`
  )
}
