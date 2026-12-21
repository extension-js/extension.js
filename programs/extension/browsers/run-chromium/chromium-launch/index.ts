// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {getInstallGuidance as getChromeInstallGuidance} from 'chrome-location2'
import {getInstallGuidance as getChromiumInstallGuidance} from 'chromium-location'
import {getInstallGuidance as getEdgeInstallGuidance} from 'edge-location'
import {managedExtensionRecords} from '../../../../develop/lib/extension-id'
import {
  CODES,
  humanError,
  humanLine,
  humanWarn,
  isDebug,
  stripChannelPrefix
} from '../../../helpers/messaging'
import {
  expectedChromiumExtensionId,
  printDevBannerOnce,
  printProdBannerOnce
} from '../../browsers-lib/banner'
import {binaryOverrideNaming} from '../../browsers-lib/binary-env-override'
import {isSystemLocatedChromiumFork} from '../../browsers-lib/browser-family'
import {companionFolderLabel} from '../../browsers-lib/companion-session'
import type {ConfigPreferencesRecord} from '../../browsers-lib/config-preferences'
import type {DebugPortClaim} from '../../browsers-lib/debug-port-claim'
import type {InstallableTarget} from '../../browsers-lib/first-run-install'
import * as instanceRegistry from '../../browsers-lib/instance-registry'
import {
  isWindowsBinaryUnderWsl,
  refuseLaunchWithoutDisplay,
  windowsBinaryRefusal
} from '../../browsers-lib/launch-host'
import {locatorEnv, scanSystem} from '../../browsers-lib/locator-env'
import {
  diagnoseChromiumManifestRefusal,
  endsRunOnlyLaunch,
  findChromiumLoadBlockers,
  findChromiumManifestCaveats,
  findIgnoredHostPermissionPatterns,
  findInvalidMatchPatterns,
  findLocaleLoadBlockers,
  findMissingManagedSchema,
  findUnloadableIconFiles,
  GENERAL_REFUSAL_REASON,
  holdRefusalPredictions,
  planManifestV2Launch
} from '../../browsers-lib/manifest-refusal'
import * as messages from '../../browsers-lib/messages'
import {isRefusedOfficialChrome} from '../../browsers-lib/official-chrome'
import * as binariesResolver from '../../browsers-lib/output-binaries-resolver'
import {
  envPinnedBinary,
  type LaunchPin,
  type PinnedBinaryProblem,
  pinnedBinaryExitNote,
  pinnedBinaryProblem,
  pinnedBinarySpawnError
} from '../../browsers-lib/pinned-binary'
import {ready as devServerReady} from '../../browsers-lib/ready-message'
import {
  clearReadyCdpPort,
  describeLaunchFailure,
  launchFailureCode,
  readReadyExecutorAttached,
  readReadyRunId,
  stampReadyBrowserExited,
  stampReadyBrowserLaunch,
  stampReadyBrowserLaunchFailed,
  stampReadyBrowserUpNotAttached,
  stampReadyCdpFault,
  stampReadyDevBrowserFlag,
  stampReadyDevBrowserPreference,
  stampReadyExtensionLoadRefused,
  stampReadyProfileLocked
} from '../../browsers-lib/ready-stamp'
import {
  isThemeFolder,
  keepOneTheme,
  pickSharedBrowserRuntimeOptions,
  toExtensionLoadList,
  withoutThemeForBinary,
  withoutUnsupportedThemes
} from '../../browsers-lib/runtime-options'
import * as utils from '../../browsers-lib/shared-utils'
import {fitChromiumFlagsToSnap} from '../../browsers-lib/snap-confinement'
import {isVersionProbeTimeout} from '../../browsers-lib/version-probe'
import type {
  BrowserLogger,
  BrowserType,
  CompilationLike
} from '../../browsers-types'
import type {CDPExtensionController} from '../cdp/cdp-extension-controller'
import {codedError, declaredCode} from '../cdp/coded-error'
import {startupPreferenceReport} from '../cdp/ensure-startup-new-tab'
import {guardCdpPipe} from '../cdp/pipe-guard'
import type {ChromiumContext} from '../chromium-context'
import type {
  ChromiumLaunchOptions,
  ChromiumPluginRuntime
} from '../chromium-types'
import {
  findMissingManifestFiles,
  waitForStableManifest
} from '../manifest-readiness'
import {
  browserConfig,
  chromiumLaunchPlan,
  disableInfobarsFlagReport,
  silentDebuggerFlagReport
} from './browser-config'
import {logChromiumDryRun} from './dry-run'
import {getExtensionOutputPath} from './extension-output-path'
import {chromiumForkInstallGuidance} from './fork-install-guidance'
import {
  type ChromiumLaunchDependencies,
  chromiumLaunchDefaults
} from './launch-dependencies'
import {normalizeBinaryPathForWsl, preferRealChromeBinary} from './wsl-support'

// Shape of the stats value the injected compiler hands to the done hook;
// tolerates both real rspack Stats and the mock compilers specs pass.
interface ChromiumRunOptions {
  enableCdpPostLaunch?: boolean
  // The run-only command that owns the session, named when the browser exits.
  sessionCommand?: 'preview' | 'start'
  // The port a run-only session claimed before it printed its card.
  debugPortClaim?: DebugPortClaim
}

export interface LaunchDoneStats {
  hasErrors?: () => boolean
  compilation: CompilationLike & {
    options: {mode?: string}
    errors?: unknown[]
  }
}

// The card is the header for the session, so it lands before the spawn and
// before any ready line the launch reports. Never let it break a launch.
async function maybePrintLaunchBanner(args: {
  compilation: CompilationLike
  chromiumConfig: string[]
  browser: ChromiumLaunchOptions['browser']
  hostPort: {host: string; port: number}
  browserVersionLine?: string
  binaryPath?: string
  binaryProvenance?: 'managed' | 'pinned' | 'system' | 'snapshot'
  binaryPinnedBy?: string
  enableCdp: boolean
}) {
  const mode = (args.compilation?.options?.mode || 'development') as string
  const loadExtensionFlag = args.chromiumConfig.find((flag: string) =>
    flag.startsWith('--load-extension=')
  )
  const extensionOutputPath = getExtensionOutputPath(
    args.compilation,
    loadExtensionFlag
  )
  if (!extensionOutputPath) return

  // The profile is session identity, so the card carries it as a row.
  const userDataDirFlag = args.chromiumConfig.find((flag: string) =>
    flag.startsWith('--user-data-dir=')
  )
  const profilePath = userDataDirFlag
    ? userDataDirFlag.replace('--user-data-dir=', '').replace(/^"|"$/g, '')
    : undefined

  // A production dist is already written, so it needs no stability wait.
  // CDP re-offers a richer card later; the key dedupes the second attempt.
  if (mode === 'production') {
    await printProdBannerOnce({
      browser: args.browser,
      outPath: extensionOutputPath,
      browserVersionLine: args.browserVersionLine,
      profilePath,
      binaryPath: args.binaryPath,
      binaryProvenance: args.binaryProvenance,
      binaryPinnedBy: args.binaryPinnedBy
    })

    return
  }

  if (mode !== 'development') return

  const ready = await waitForStableManifest(extensionOutputPath, {
    timeoutMs: 10000
  })
  if (!ready) return
  if (args.enableCdp) return

  await printDevBannerOnce({
    browser: args.browser,
    outPath: extensionOutputPath,
    hostPort: args.hostPort,
    getInfo: async () => null,
    browserVersionLine: args.browserVersionLine,
    profilePath,
    binaryPath: args.binaryPath,
    binaryProvenance: args.binaryProvenance,
    binaryPinnedBy: args.binaryPinnedBy
  })
}

// Thrown rather than exited, so the command that owns stdout can frame it: a
// bare process.exit left a machine consumer reading exit 1 with nothing on it.
function invalidBinaryPinError(
  requestedPath: string,
  pinnedBy: string,
  problem: PinnedBinaryProblem = 'missing'
): Error {
  return Object.assign(
    new Error(
      problem === 'not-executable'
        ? messages.binaryNotExecutable(requestedPath, pinnedBy)
        : messages.invalidChromiumBinaryPath(requestedPath, pinnedBy)
    ),
    {code: CODES.E_BROWSER_BINARY_INVALID}
  )
}

// A target with no default binary and no pin, thrown for the same reason: a
// process.exit here ended a json stream with no frame and an uncoded contract.
function binaryRequiredError(): Error {
  return Object.assign(
    new Error(messages.requireChromiumBinaryForChromiumBased()),
    {code: CODES.E_BROWSER_BINARY_REQUIRED}
  )
}

function browserNotFoundError(reason: string): Error {
  return Object.assign(new Error(reason), {code: CODES.E_BROWSER_NOT_FOUND})
}

// Shared with the Firefox launcher; re-exported here for existing importers.
export {stampReadyBrowserExited}

const STDERR_TAIL_LINES = 8
// How long a dev session waits for the runtime inside the guest to connect
// before it says the browser is up with nothing attached, and how often it
// re-reads the contract while waiting. A healthy attach lands in a second or
// two; fifteen is long enough to cover a slow first service worker start.
const ATTACH_GRACE_MS = 15_000
const ATTACH_POLL_MS = 250

// Chrome writes "Local State" at the profile root on its first run, and the
// launcher provisions only an empty directory, so the file marks a profile a
// browser has already run with.
function profileWasRunBefore(profilePath: string | undefined): boolean {
  if (!profilePath) return false

  try {
    return fs.existsSync(path.join(profilePath, 'Local State'))
  } catch {
    return false
  }
}

// A static theme is the one dev build that ships no background, so nothing in
// it can connect and the ready line has no attach to wait for.
function hostsNoDevRuntime(extensionOutputPath: string): boolean {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(extensionOutputPath, 'manifest.json'), 'utf-8')
    ) as {theme?: unknown; background?: unknown}

    return Boolean(manifest.theme) && !manifest.background
  } catch {
    return false
  }
}

const saidTooOldForToolbarClick = new Set<string>()

export class ChromiumLaunchPlugin {
  private didLaunch = false
  private didReportReady = false
  // Set when the ready line is held back for the dev runtime to connect, so
  // the done hook does not print the claim the launch path chose to withhold.
  private readyDeferred = false
  // Whether the profile had been run by a browser before this launch. Chrome
  // writes "Local State" on its first run, so its presence at spawn time is
  // the one reliable mark of a reused profile, managed or explicit.
  private profileReused = false
  private configPreferences: ConfigPreferencesRecord | undefined
  // Set by the child's close handler on every exit. A ready claim after
  // that would describe a browser that is gone.
  private browserGone = false
  private saidGoneBeforeReady = false
  // Set with it when the session asked for the stop, which is not a failure.
  private stoppedByUs = false
  // Set once a browser process exists. A launch that throws before this is a
  // launch that never spawned anything, and the contract has to say so.
  private didSpawn = false
  // Set by the child's close handler on every exit, asked or not.
  private didClose = false
  // Set as the process ends, before a helper lets go of its output pipes.
  private didExit = false
  // The binary this launch runs and what pinned it, for a failure to name.
  private launchPin: LaunchPin = {}
  // Chrome's own refusal reason, when it declined to load the guest at launch.
  private extensionLoadRefused: string | undefined
  // The run that owned the record when the launch began, so a stamp cannot
  // land on a run that replaced this one while the launch was under way.
  private launchRunId: string | undefined

  // The browser's refusal reason for this session, or null when it loaded.
  // Read by the launcher's controller so a later compile can re-offer the dist.
  public getExtensionLoadRefusal(): string | null {
    return this.extensionLoadRefused || null
  }

  // Cleared once the browser accepts the dist, so the ready line and banner
  // stop being withheld for a guest that is now running.
  public clearExtensionLoadRefusal(): void {
    this.extensionLoadRefused = undefined
  }

  // Prints the banner the refusal withheld. Bound only on the refusal path,
  // so a healthy session has nothing here to call.
  public async printBannerOnRecovery(): Promise<void> {
    await this.bannerOnRecovery?.()
  }

  private bannerOnRecovery: (() => Promise<void>) | undefined
  private logger!: BrowserLogger
  // Set right before spawn so the child 'close' handler (which has no
  // compilation in scope) can tell a dev session apart and find ready.json.
  private closeHandlerContext: {
    command: 'dev' | 'preview' | 'start'
    extensionOutputPath?: string
    // The run this browser belongs to, so a late exit stamp cannot land on a
    // restart's contract and fail a browser that is on screen.
    runId?: string
  } | null = null

  private readonly deps: ChromiumLaunchDependencies

  constructor(
    private readonly options: ChromiumLaunchOptions,
    private readonly ctx: ChromiumContext,
    deps: Partial<ChromiumLaunchDependencies> = {}
  ) {
    this.deps = {...chromiumLaunchDefaults, ...deps}
  }

  // Whether a browser process came to exist, so a caller can tell a launch
  // that never spawned from a failure that followed a live browser.
  public get spawnedBrowser(): boolean {
    return this.didSpawn
  }

  // Whether the spawned browser has exited, so a caller ending the session
  // can wait for the close instead of killing it.
  public get browserClosed(): boolean {
    return this.didClose
  }

  // Whether the browser process itself has ended. The close above also waits
  // for every helper that holds its output, so a session that is quitting
  // reads this one and leaves the helpers to the exit sweep.
  public get browserExited(): boolean {
    return this.didClose || this.didExit
  }

  // Run the Chromium launch flow without a bundler compiler instance;
  // intended for run-only preview paths.
  public async runOnce(
    compilation: CompilationLike,
    opts?: ChromiumRunOptions
  ): Promise<void> {
    if (!this.logger) {
      this.logger = {
        info: (...a: unknown[]) => humanLine(...a),
        warn: (...a: unknown[]) => humanWarn(...a),
        error: (...a: unknown[]) => humanError(...a),
        debug: (...a: unknown[]) => console.debug?.(...a)
      } as BrowserLogger
    }

    try {
      await this.launchChromium(compilation, opts)
    } catch (error) {
      this.stampLaunchFailed(compilation, error)

      throw error
    }
  }

  // The contract is written by the compile, so a launch that rejects before a
  // process exists leaves it saying ready over nothing. Record the failure
  // there, once, unless a browser did come up and the throw came after it.
  private stampLaunchFailed(compilation: CompilationLike, error: unknown) {
    if (this.didSpawn) return

    const outputPath = getExtensionOutputPath(compilation, undefined)

    stampReadyBrowserLaunchFailed(
      outputPath,
      describeLaunchFailure(error),
      this.launchRunId,
      launchFailureCode(error)
    )
  }

  // The session stays ready past a CDP fault, so a machine reader learns of
  // it from the contract, as the coded fault beside the status.
  private stampCdpFault(compilation: CompilationLike, error: unknown) {
    const code = declaredCode(error)
    if (!code) return

    stampReadyCdpFault(
      getExtensionOutputPath(compilation, undefined),
      code,
      describeLaunchFailure(error),
      this.closeHandlerContext?.runId
    )
  }

  apply(compiler: unknown) {
    const host = compiler as {
      getInfrastructureLogger?: (name: string) => BrowserLogger
      hooks: {
        done: {
          tapPromise: (
            name: string,
            cb: (stats: LaunchDoneStats) => Promise<void>
          ) => void
        }
      }
    }
    this.logger =
      typeof host?.getInfrastructureLogger === 'function'
        ? host.getInfrastructureLogger('ChromiumLaunchPlugin')
        : ({
            info: (...a: unknown[]) => humanLine(...a),
            warn: (...a: unknown[]) => humanWarn(...a),
            error: (...a: unknown[]) => humanError(...a),
            debug: (...a: unknown[]) => console.debug?.(...a)
          } as BrowserLogger)

    host.hooks.done.tapPromise('chromium:launch', async (stats) => {
      try {
        const hasErrors =
          typeof stats?.hasErrors === 'function'
            ? stats.hasErrors()
            : !!stats?.compilation?.errors?.length

        if (this.didLaunch) {
          return
        }

        if (hasErrors) {
          this.logger.info(messages.skippingBrowserLaunchDueToCompileErrors())

          return
        }

        await this.launchChromium(stats.compilation)
        this.didLaunch = true

        if (
          !this.didReportReady &&
          !this.readyDeferred &&
          !this.extensionLoadRefused &&
          !this.browserGone
        ) {
          // Use the human sink so the message is always visible; infrastructure
          // logging level is 'error' by default, which suppresses logger.info()
          humanLine(
            devServerReady(
              stats.compilation.options.mode as 'development' | 'production',
              this.options.browser
            )
          )
        }
      } catch (error) {
        this.stampLaunchFailed(stats.compilation, error)

        // Do not swallow: otherwise users can get stuck after the compile line
        // with no feedback when the browser fails to launch (common in WSL/CI).
        try {
          this.logger.error(
            messages.browserLaunchError(this.options.browser, error)
          )
        } catch {
          // Ignore
        }
      }
    })
  }

  private async launchChromium(
    compilation: CompilationLike,
    opts?: ChromiumRunOptions
  ) {
    this.launchRunId = readReadyRunId(
      getExtensionOutputPath(compilation, undefined)
    )

    const machine = this.deps.machine()

    // The flag, unless the config file named the binary and said which key.
    const pinLabel = this.options?.chromiumBinarySource || '--chromium-binary'

    // A bad --chromium-binary is a pin error on every target, said before
    // anything looks for a browser, so it never reads as "not installed".
    if (this.options?.chromiumBinary) {
      const requested = String(this.options.chromiumBinary)
      const normalizedEarly = normalizeBinaryPathForWsl(requested)

      const problem = pinnedBinaryProblem(normalizedEarly)

      if (problem) throw invalidBinaryPinError(requested, pinLabel, problem)

      if (isWindowsBinaryUnderWsl(machine, normalizedEarly)) {
        throw windowsBinaryRefusal(
          requested,
          pinLabel,
          String(this.options.browser)
        )
      }
    }

    const dryRun = Boolean(this.options?.dryRun)

    const browser = this.options?.browser

    const notInstalledReason = `${String(browser)} isn't installed and no binary was found`

    let browserBinaryLocation: string | null = null
    let printedGuidance = false
    let binaryPinnedByFlag = false
    let binaryPinnedByEnv: string | undefined
    let usedManagedSnapshot = false

    const normalizePath = (p: string | null): string | null => {
      if (!p) return null

      const normalized = normalizeBinaryPathForWsl(p)

      return normalized || null
    }

    const isUsableBinary = (p: string | null): p is string =>
      Boolean(p && fs.existsSync(p))

    const resolveManagedBinary = (): string | null => {
      // Brave, Opera, Vivaldi and Yandex are located on the user's machine and
      // have no managed download. Letting the cache answer for them mapped the
      // request to the managed Chrome, which then set skipDetection and kept
      // the fork's own locator from ever running, so `--browser=vivaldi`
      // launched Chrome while the card still said Vivaldi.
      if (isSystemLocatedChromiumFork(browser)) return null

      try {
        const resolved = binariesResolver.resolveFromBinaries(
          compilation,
          browser === 'chromium' || browser === 'chromium-based'
            ? 'chromium'
            : browser === 'edge'
              ? 'edge'
              : 'chrome'
        )
        const normalized = normalizePath(resolved || null)

        return isUsableBinary(normalized) ? normalized : null
      } catch {
        return null
      }
    }

    const getInstallGuidanceText = (
      target: 'chrome' | 'chromium' | 'edge'
    ): string => {
      try {
        if (target === 'edge') {
          return getEdgeInstallGuidance({
            steps: [
              {
                summary: messages.EDGE_SYSTEM_INSTALL_SUMMARY,
                command: 'npx extension install edge'
              }
            ]
          })
        }

        if (target === 'chromium') {
          // Chrome for Testing first: it tracks the stable channel Chrome users run,
          // and the chromium-family launch fallback picks it up automatically.
          return getChromiumInstallGuidance({
            steps: [
              {
                summary:
                  'Install Chrome for Testing (recommended, stable channel; chromium targets use it automatically)',
                command: 'npx extension install chrome'
              },
              {
                summary: 'Install Chromium (unbranded snapshot build)',
                command: 'npx extension install chromium'
              }
            ]
          })
        }

        return getChromeInstallGuidance({
          steps: [
            {
              summary:
                'Install Chrome for Testing into the managed browser cache (stable channel)',
              command: 'npx extension install chrome'
            }
          ]
        })
      } catch {
        return `npx extension install ${target}`
      }
    }

    const printInstallGuidance = (
      raw: string,
      browserName: ChromiumLaunchOptions['browser'] | 'edge' | 'chromium'
    ) => {
      this.printEnhancedPuppeteerInstallHint(compilation, raw, browserName)
      printedGuidance = true
    }

    // --chromium-binary overrides --browser on every chromium-family target,
    // matching --gecko-binary on every gecko target. An unusable pin is a
    // pin error, not "nothing is installed".
    const requestedPin =
      this.options?.chromiumBinary != null
        ? String(this.options.chromiumBinary)
        : ''

    if (requestedPin) {
      const normalized = normalizePath(requestedPin)

      if (!normalized || !isUsableBinary(normalized)) {
        throw invalidBinaryPinError(requestedPin, pinLabel)
      }

      browserBinaryLocation = normalized
      binaryPinnedByFlag = true
    } else {
      // One order on every target: the flag, the variable the person set,
      // the managed copy, then the system. A bad variable throws here.
      const fromEnv = envPinnedBinary(
        String(browser),
        process.env,
        normalizeBinaryPathForWsl
      )

      if (fromEnv && isWindowsBinaryUnderWsl(machine, fromEnv.path)) {
        throw windowsBinaryRefusal(fromEnv.path, fromEnv.name, String(browser))
      }

      // The branded Chrome stays refused by the locator path below, so a
      // variable naming it is never taken as the binary to run.
      const refusedBranded =
        (browser === 'chrome' || browser === 'chromium') &&
        Boolean(fromEnv && isRefusedOfficialChrome(fromEnv.path))

      if (fromEnv && !refusedBranded) {
        browserBinaryLocation = fromEnv.path
        binaryPinnedByEnv = fromEnv.name
      } else {
        browserBinaryLocation = resolveManagedBinary()
      }
    }

    const binaryPinned = binaryPinnedByFlag || Boolean(binaryPinnedByEnv)

    // Managed chromium installs are tip-of-tree snapshots (dev channel); swap to
    // the system stable binary when present unless the user opts into the snapshot.
    if (browser === 'chromium' && browserBinaryLocation && !binaryPinned) {
      let systemBinary: string | null = null

      try {
        // System scan only: drop the managed-cache env so the cache can't
        // answer for itself, and reject cache-like paths in the chooser.
        const env = {...process.env}
        delete env.PUPPETEER_CACHE_DIR
        systemBinary = normalizePath(
          scanSystem(() => this.deps.locate.chromium(env)) || null
        )
      } catch {
        // Ignore
      }

      const choice = utils.chooseChromiumBinaryPreferringStable({
        managedSnapshotBinary: browserBinaryLocation,
        systemBinary: isUsableBinary(systemBinary) ? systemBinary : null,
        managedCacheRoot: String(
          binariesResolver.computeBinariesBaseDir(compilation)
        ),
        preferManagedSnapshot:
          String(process.env.EXTENSION_PREFER_CHROMIUM_SNAPSHOT || '')
            .toLowerCase()
            .trim() === 'true'
      })

      if (choice.swappedToSystem && choice.binary) {
        humanWarn(
          messages.preferringSystemBrowserOverSnapshot(
            choice.binary,
            browserBinaryLocation
          )
        )

        browserBinaryLocation = choice.binary
      } else if (choice.usedManagedSnapshot) {
        usedManagedSnapshot = true
        humanWarn(messages.devChannelSnapshotInUse(browserBinaryLocation))
      }
    }

    let skipDetection = Boolean(browserBinaryLocation)

    if (!binaryPinned && !browserBinaryLocation && machine.wsl) {
      // Under WSL only a Linux browser gets the debugging pipe, so the Linux
      // install locations are read first, with or without a display.
      const linuxBinary = scanSystem(() =>
        this.deps.wslLinuxBinary(String(browser))
      )

      if (linuxBinary) {
        browserBinaryLocation = linuxBinary
        skipDetection = true
      }
    }

    // Swap any Chrome wrapper script for the real binary under WSL+GUI,
    // because the wrapper closes extra FDs on exec, breaking CDP pipe.
    // A user pin is the binary they asked to run; do not rewrite it.
    if (!binaryPinned) {
      browserBinaryLocation = preferRealChromeBinary(browserBinaryLocation)
    }

    const getBrowserVersionLine = (bin: string): Promise<string> =>
      this.deps.probeVersion(
        bin,
        String(browser || ''),
        binaryPinnedByFlag ? pinLabel : binaryPinnedByEnv
      )

    const managedCacheRoot =
      binariesResolver.computeBinariesBaseDir(compilation)
    const managedEnvFor = (b: ChromiumLaunchOptions['browser']) =>
      locatorEnv(
        process.env,
        binariesResolver.managedBrowserCacheEnv(String(managedCacheRoot), b)
      )

    const isAuthorMode = isDebug()

    // One look through the locator: a second call with the same env cannot
    // find what the first did not.
    const resolveChromeLikeBinary = (): string | null => {
      try {
        const env = managedEnvFor('chrome')
        const located = normalizePath(
          scanSystem(() => this.deps.locate.chrome(env)) || null
        )

        if (located) {
          if (!isUsableBinary(located)) return null

          if (isRefusedOfficialChrome(located)) {
            printInstallGuidance(getInstallGuidanceText('chrome'), browser)

            return null
          }

          return located
        }

        printInstallGuidance(getInstallGuidanceText('chrome'), browser)

        return null
      } catch (error) {
        printInstallGuidance(String(error), browser)

        return null
      }
    }

    if (!binaryPinned) {
      switch (browser) {
        case 'chrome': {
          if (isAuthorMode) humanLine(messages.locatingBrowser(browser))

          if (!skipDetection) {
            browserBinaryLocation = resolveChromeLikeBinary()
          }

          break
        }

        // Chromium forks located from the user's system, each via its dedicated
        // *-location resolver; the shared not-found block prints install guidance.
        case 'brave':
        case 'opera':
        case 'vivaldi':

        case 'yandex': {
          if (isAuthorMode) humanLine(messages.locatingBrowser(browser))

          if (!skipDetection) {
            try {
              const locate = this.deps.locate[browser]
              const located = scanSystem(() => locate(process.env))
              const normalized = normalizePath(located || null)

              if (normalized && fs.existsSync(normalized)) {
                browserBinaryLocation = normalized
              }
            } catch {
              // ignore; the shared not-found block below handles guidance
            }
          }

          break
        }

        case 'chromium': {
          if (isAuthorMode) humanLine(messages.locatingBrowser(browser))

          // KEEP the binary already resolved above, or the post-switch
          // fallback would re-resolve the managed snapshot.
          if (!browserBinaryLocation && !skipDetection) {
            try {
              const env = managedEnvFor('chromium')
              const p = scanSystem(() => this.deps.locate.chromium(env))
              const normalized = normalizePath(p || null)

              if (normalized && typeof normalized === 'string') {
                if (fs.existsSync(normalized)) {
                  browserBinaryLocation = normalized
                }
              }
            } catch {
              // Ignore
            }
          }

          break
        }

        case 'edge': {
          if (isAuthorMode) humanLine(messages.locatingBrowser(browser))

          // A managed copy that resolved is never traded for a system scan.
          if (isUsableBinary(browserBinaryLocation)) break

          try {
            const env = managedEnvFor('edge')
            const located = scanSystem(() => this.deps.locate.edge(env))
            const normalized = normalizePath(located || null)
            browserBinaryLocation = normalized

            if (
              !browserBinaryLocation ||
              !fs.existsSync(String(browserBinaryLocation))
            ) {
              const guidance = getInstallGuidanceText('edge')

              printInstallGuidance(guidance, 'edge')
              browserBinaryLocation = null

              throw browserNotFoundError(notInstalledReason)
            }
          } catch (error) {
            if (launchFailureCode(error)) throw error

            printInstallGuidance(getInstallGuidanceText('edge'), 'edge')
            browserBinaryLocation = null

            throw browserNotFoundError(notInstalledReason)
          }

          break
        }

        case 'chromium-based': {
          // A pin is handled above. This target has no managed/system default.
          throw binaryRequiredError()
        }

        default: {
          browserBinaryLocation = resolveChromeLikeBinary()
          break
        }
      }
    }

    // A locator that answers with a Windows program names nothing to run here.
    if (isWindowsBinaryUnderWsl(machine, browserBinaryLocation)) {
      browserBinaryLocation = null
    }

    if (!browserBinaryLocation || !fs.existsSync(browserBinaryLocation)) {
      if (binaryPinnedByFlag) {
        throw invalidBinaryPinError(requestedPin, pinLabel)
      }

      browserBinaryLocation = browserBinaryLocation || resolveManagedBinary()

      // Requested browser missing everywhere, but another managed chromium-family
      // binary is a working substitute; prefer it over aborting.
      if (
        (!browserBinaryLocation || !fs.existsSync(browserBinaryLocation)) &&
        (browser === 'chrome' || browser === 'chromium')
      ) {
        const familyFallback = binariesResolver.resolveChromiumFamilyFallback(
          compilation,
          browser
        )
        const normalized = normalizePath(familyFallback?.binary || null)

        if (familyFallback && isUsableBinary(normalized)) {
          humanWarn(
            messages.usingManagedChromiumFamilyFallback(
              browser,
              familyFallback.browser,
              normalized
            )
          )

          browserBinaryLocation = normalized
        }
      }

      // Nothing resolved anywhere. Offer the download in a terminal a human is
      // watching. Edge is never offered: it is a system-wide install the
      // person starts on purpose, and its case above already named the command.
      if (!browserBinaryLocation || !fs.existsSync(browserBinaryLocation)) {
        const offerTarget: InstallableTarget | null =
          browser === 'chromium' || browser === 'chrome' ? 'chrome' : null

        if (offerTarget && (await this.deps.offerInstall(offerTarget))) {
          const justInstalled = (): string | null => {
            try {
              const located = this.deps.locate.chrome(
                managedEnvFor(offerTarget)
              )

              return normalizePath(located || null)
            } catch {
              return null
            }
          }

          const resolved = resolveManagedBinary() || justInstalled()
          if (isUsableBinary(resolved)) browserBinaryLocation = resolved
        }
      }

      if (!browserBinaryLocation || !fs.existsSync(browserBinaryLocation)) {
        if (browser === 'chromium' || browser === 'chromium-based') {
          printInstallGuidance(getInstallGuidanceText('chromium'), 'chromium')
        }

        if (
          !printedGuidance &&
          browser !== 'chromium' &&
          browser !== 'chromium-based'
        ) {
          const forkGuidance = chromiumForkInstallGuidance(browser)

          this.logger.error(
            forkGuidance !== null
              ? messages.chromiumForkNotInstalled(browser, forkGuidance)
              : messages.browserNotInstalledError(
                  browser,
                  browserBinaryLocation || ''
                )
          )
        }

        throw browserNotFoundError(notInstalledReason)
      }
    }

    let browserVersionLine: string | undefined

    try {
      const vLine = await getBrowserVersionLine(browserBinaryLocation)

      if (vLine && vLine.trim().length > 0) {
        browserVersionLine = vLine.trim()
      }
    } catch (error) {
      // A binary that never answers would hang the launch the same way.
      if (isVersionProbeTimeout(error)) throw error
      // Otherwise the banner falls back to the generic browser label
    }

    // The identity card names the exact binary this session runs, so a
    // silently preferred snapshot or system fallback stays visible there.
    const binaryPinnedBy = binaryPinnedByFlag
      ? pinLabel
      : binaryPinnedByEnv ||
        binaryOverrideNaming(String(browser), browserBinaryLocation) ||
        undefined

    this.launchPin = {path: browserBinaryLocation, pinnedBy: binaryPinnedBy}

    const binaryProvenance = utils.classifyBinaryProvenance({
      binaryPath: browserBinaryLocation,
      managedCacheRoot: String(managedCacheRoot || ''),
      pinnedByFlag: binaryPinnedByFlag,
      pinnedByEnv: Boolean(binaryPinnedBy),
      usedManagedSnapshot
    })

    const supported = withoutUnsupportedThemes(
      withoutThemeForBinary(
        toExtensionLoadList(this.options.extension),
        browserBinaryLocation
      ),
      String(browser),
      browserBinaryLocation
    )

    // Opera answers a theme on the command line with a dialog, so a theme
    // project ends here, before any browser starts.
    const project = supported.extensions[supported.extensions.length - 1]

    if (supported.refusedBy && project && isThemeFolder(project)) {
      const reason = messages.themeRefusedReason(supported.refusedBy)

      stampReadyExtensionLoadRefused(
        getExtensionOutputPath(compilation, undefined),
        reason,
        this.launchRunId
      )

      const refusal = Object.assign(
        codedError(
          CODES.E_EXTENSION_LOAD_REFUSED,
          messages.themeProjectNotSupported(supported.refusedBy, project)
        ),
        {hint: messages.themeProjectNotSupportedHint()}
      )

      // Dev would frame it as a browser that couldn't start, and none started.
      if (compilation.options.mode === 'development') {
        humanError(refusal.message)
        Object.assign(refusal, {printed: true})
      }

      throw refusal
    }

    const themes = keepOneTheme(supported.extensions)
    const extensionsToLoad = themes.extensions

    if (supported.refusedBy && supported.leftOut.length) {
      humanWarn(
        messages.themesNotSupported(
          supported.refusedBy as typeof browser,
          supported.leftOut
        )
      )
    }

    if (themes.kept && themes.leftOut.length) {
      humanWarn(messages.themesLeftOut(browser, themes.kept, themes.leftOut))
    }

    // Dotted version of the resolved binary ("Google Chrome 150.0.7871.24"
    // -> "150.0.7871.24") for the minimum_chrome_version blocker check.
    const resolvedBrowserVersion = /(\d+(?:\.\d+){0,3})/.exec(
      browserVersionLine || ''
    )?.[1]

    // The pick stays the person's browser. Said once per binary, so a relaunch
    // after a restart does not repeat it, and only to a session that takes
    // act verbs: no other session can ask for the click.
    if (
      this.options.allowControl === true &&
      !saidTooOldForToolbarClick.has(browserBinaryLocation) &&
      utils.chromiumBuildBelow(
        {
          browser: String(browser),
          versionLine: browserVersionLine,
          binaryPath: browserBinaryLocation
        },
        messages.TRIGGER_ACTION_PORT_MIN_VERSION
      )
    ) {
      saidTooOldForToolbarClick.add(browserBinaryLocation)
      humanWarn(
        messages.chromiumTooOldForToolbarClick(
          String(browser),
          String(browserVersionLine),
          browserBinaryLocation
        )
      )
    }

    // Manifest shapes modern Chromium refuses outright surface only as a native
    // modal (or nothing) and wedge the session; say why up front, before the spawn.
    const refusedExtensionPaths: string[] = []
    // A dev session and a start session build before they launch, and that
    // build warns about Manifest V2 for the output it wrote. Preview builds nothing.
    const sessionBuilds =
      opts?.enableCdpPostLaunch !== false || opts?.sessionCommand === 'start'
    const sessionOutputPath = getExtensionOutputPath(compilation, undefined)
    let manifestV2RefusalSaid = false
    const heldPredictions = holdRefusalPredictions((message) =>
      humanWarn(message)
    )
    // Everything loaded beside the session's own extension is a companion,
    // and a companion the browser refuses never ends or fails the session.
    const guestPath =
      extensionsToLoad.find(
        (extPath) =>
          path.resolve(String(extPath)) === path.resolve(sessionOutputPath)
      ) ?? extensionsToLoad[extensionsToLoad.length - 1]
    const isCompanion = (extPath: unknown) =>
      String(extPath) !== String(guestPath)

    for (const extPath of extensionsToLoad) {
      try {
        const m = JSON.parse(
          fs.readFileSync(path.join(String(extPath), 'manifest.json'), 'utf8')
        )
        const refusal = diagnoseChromiumManifestRefusal(m)

        let refused = Boolean(refusal)

        if (refusal === 'mv2') {
          const plan = planManifestV2Launch({
            browser: String(browser),
            builtByThisSession:
              sessionBuilds &&
              path.resolve(String(extPath)) === path.resolve(sessionOutputPath)
          })

          if (plan.say) {
            humanWarn(
              messages.manifestV2OnChromiumBrowser(
                String(browser),
                String(extPath)
              )
            )
          }

          refused = plan.refused
          if (refused && !isCompanion(extPath)) manifestV2RefusalSaid = true
        } else if (refusal === 'unsupported-manifest-version') {
          heldPredictions.hold(
            messages.unsupportedManifestVersionOnChromium(
              String(extPath),
              m?.manifest_version
            ),
            messages.chromiumLoadedPredictedRefusal(String(extPath), [
              `manifest_version ${JSON.stringify(m?.manifest_version)}`
            ])
          )
        }

        if (refused && !isCompanion(extPath)) {
          refusedExtensionPaths.push(String(extPath))
        }

        // The browser loads these, so they are said and the launch goes on.
        for (const caveat of findChromiumManifestCaveats(m)) {
          humanWarn(
            caveat === 'background-scripts-not-run'
              ? messages.backgroundScriptsNotRunByChromium(String(extPath))
              : messages.manifestVersionAboveThreeOnChromium(
                  String(extPath),
                  m?.manifest_version
                )
          )
        }

        // The build of this session already warned about its own output.
        const builtHere =
          sessionBuilds &&
          path.resolve(String(extPath)) === path.resolve(sessionOutputPath)
        const ignoredPatterns = builtHere
          ? []
          : findIgnoredHostPermissionPatterns(m)

        if (ignoredPatterns.length) {
          humanWarn(
            messages.hostPermissionPatternsIgnored(
              String(extPath),
              ignoredPatterns
            )
          )
        }

        const invalidPatterns = findInvalidMatchPatterns(m)

        if (invalidPatterns.length) {
          heldPredictions.hold(
            messages.chromiumInvalidMatchPatterns(
              String(extPath),
              invalidPatterns
            ),
            messages.chromiumLoadedPredictedRefusal(
              String(extPath),
              invalidPatterns.map((pattern) => `match pattern ${pattern}`)
            )
          )
        }

        const loadBlockers = [
          ...findChromiumLoadBlockers(m, resolvedBrowserVersion),
          ...findUnloadableIconFiles(m, String(extPath)),
          ...findLocaleLoadBlockers(m, String(extPath)),
          ...findMissingManagedSchema(m, String(extPath))
        ]

        if (loadBlockers.length) {
          heldPredictions.hold(
            messages.chromiumManifestLoadBlockers(
              String(extPath),
              loadBlockers
            ),
            messages.chromiumLoadedPredictedRefusal(
              String(extPath),
              // Each blocker opens with the manifest field it is about.
              loadBlockers.map((blocker) => blocker.split(':')[0])
            )
          )
        }
      } catch {
        // unreadable manifest. The browser will complain on its own
      }
    }

    // A run-only launch has no post-launch CDP pass, so nothing else can tell
    // the contract that the browser comes up without the extension in it.
    let predictedRefusal: {extensionPath: string} | undefined

    if (opts?.enableCdpPostLaunch === false) {
      const incompleteOnes = extensionsToLoad
        .map((extPath) => ({
          extPath: String(extPath),
          missing: findMissingManifestFiles(String(extPath))
        }))
        .filter((entry) => entry.missing.length > 0)
      const incomplete = incompleteOnes.find(
        (entry) => !isCompanion(entry.extPath)
      )

      for (const entry of incompleteOnes) {
        if (!isCompanion(entry.extPath)) continue

        humanWarn(
          messages.companionMissingFiles(
            String(this.options.browser),
            companionFolderLabel(compilation?.options?.context, entry.extPath),
            entry.missing
          )
        )
      }

      if (refusedExtensionPaths.length) {
        predictedRefusal = {extensionPath: refusedExtensionPaths[0]}
      } else if (incomplete) {
        const refusedOutputPath = getExtensionOutputPath(compilation, undefined)

        stampReadyExtensionLoadRefused(
          refusedOutputPath,
          `the build is missing ${incomplete.missing.join(', ')}`,
          this.launchRunId
        )

        throw Object.assign(
          codedError(
            CODES.E_EXTENSION_LOAD_REFUSED,
            messages.extensionOutputIsIncomplete(
              String(this.options.browser),
              incomplete.extPath,
              incomplete.missing
            )
          ),
          {hint: 'Run `extension build` again, then run the command.'}
        )
      }
    }

    // A dry run launches nothing, so no browser can say why it refuses.
    if (dryRun) heldPredictions.flush()

    if (predictedRefusal && dryRun) {
      this.endRefusedRun(compilation, predictedRefusal.extensionPath)
    }

    let chromiumConfig: string[]

    try {
      chromiumConfig = browserConfig(
        compilation,
        {
          ...this.options,
          profile: this.options.profile,
          instanceId: this.options.instanceId,
          extension: extensionsToLoad,
          logLevel: this.options.logLevel
        },
        {
          provision: !dryRun,
          cdp: true,
          onConfigPreferences: (record) => {
            this.configPreferences = record
          }
        }
      )
    } catch (error) {
      // A locked profile aborts before the spawn, so no exit handler will ever
      // stamp it. Record the case here or the contract stays on "starting".
      if (utils.isProfileLockedError(error)) {
        const lockedOutputPath = getExtensionOutputPath(compilation, undefined)
        stampReadyProfileLocked(
          lockedOutputPath,
          {
            message: error.message,
            owner: error.profileLockOwner
          },
          this.launchRunId
        )

        // Framed, so the CLI prints the refusal alone and not a stack trace.
        throw Object.assign(
          new Error(
            messages.chromiumProfileInUse(
              error.profileLockPath || String(this.options.profile || ''),
              error.profileLockOwner
            )
          ),
          // The ready contract keeps its own id. The CLI frames by this code.
          {
            code: CODES.E_PROFILE_LOCKED,
            profileLockOwner: error.profileLockOwner
          }
        )
      }

      throw error
    }

    const snapName = this.deps.snap.nameOf(browserBinaryLocation)

    if (snapName) {
      chromiumConfig = fitChromiumFlagsToSnap({
        browser: String(browser),
        snapName,
        flags: chromiumConfig,
        snap: this.deps.snap,
        provision: !dryRun
      })
    }

    const desiredPort = utils.deriveDebugPortWithInstance(
      this.options.port,
      this.options.instanceId
    )
    // Held until the browser is seen on the port or the launch gives up, so
    // a session starting at the same moment is handed the next port.
    const portClaim =
      opts?.debugPortClaim ?? (await this.deps.claimPort(desiredPort))
    const freePort = portClaim.port

    const selectedPort = freePort

    if (freePort !== desiredPort) {
      chromiumConfig = chromiumConfig.map((flag) =>
        flag.startsWith('--remote-debugging-port=')
          ? `--remote-debugging-port=${selectedPort}`
          : flag
      )
    }

    if (isDebug()) {
      this.logger.info(messages.devChromiumDebugPort(selectedPort, desiredPort))
    }

    instanceRegistry.setInstancePorts(this.options.instanceId, {
      cdpPort: selectedPort
    })

    const enableCdp = opts?.enableCdpPostLaunch !== false
    // Run-only skips the reload wiring but still asks the browser about the
    // guest. Every launch carries the debugging pipe, so it always can.
    const verifyLoadOnly = !enableCdp
    const closeHandlerOutputPath =
      getExtensionOutputPath(
        compilation,
        chromiumConfig.find((flag: string) =>
          flag.startsWith('--load-extension=')
        )
      ) || undefined
    const launchRunId = readReadyRunId(closeHandlerOutputPath)

    // A run-only session put its port on the record before its card, which
    // is taken back when this launch turns out to open no port at all.
    if (
      opts?.debugPortClaim &&
      !chromiumConfig.some((flag) =>
        flag.startsWith('--remote-debugging-port=')
      )
    ) {
      clearReadyCdpPort(closeHandlerOutputPath, launchRunId)
    }

    try {
      await maybePrintLaunchBanner({
        compilation,
        chromiumConfig,
        browser: this.options.browser,
        hostPort: {host: '127.0.0.1', port: selectedPort},
        browserVersionLine,
        binaryPath: browserBinaryLocation,
        binaryProvenance,
        binaryPinnedBy,
        enableCdp
      })
    } catch {
      // Ignore
    }

    if (dryRun) {
      this.printDryRunPlan(
        browserBinaryLocation,
        chromiumConfig,
        messages.binarySourceLabel(binaryProvenance, browser, binaryPinnedBy)
      )

      portClaim.release()

      return
    }

    try {
      refuseLaunchWithoutDisplay({
        machine,
        browser: String(browser),
        headless: utils.launchIsHeadless(chromiumConfig)
      })
    } catch (error) {
      portClaim.release()

      throw error
    }

    this.closeHandlerContext = {
      command:
        compilation.options.mode === 'development'
          ? 'dev'
          : opts?.sessionCommand || 'preview',
      extensionOutputPath: closeHandlerOutputPath,
      runId: launchRunId
    }

    let child: Awaited<
      ReturnType<ChromiumLaunchPlugin['launchWithDirectSpawn']>
    >

    try {
      child = await this.launchWithDirectSpawn(
        browserBinaryLocation,
        chromiumConfig
      )
    } catch (error) {
      // No browser will bind the port, so the next session may take it.
      portClaim.release()

      throw pinnedBinarySpawnError(error, this.launchPin)
    }

    this.didSpawn = true

    const launchOutputPath = this.closeHandlerContext?.extensionOutputPath
    const launchProfilePath = chromiumConfig
      .find((flag) => flag.startsWith('--user-data-dir='))
      ?.slice('--user-data-dir='.length)
      .replace(/^"|"$/g, '')
    this.profileReused = profileWasRunBefore(launchProfilePath)
    stampReadyBrowserLaunch(
      launchOutputPath,
      {
        profilePath: launchProfilePath,
        profileReused: this.profileReused,
        configPreferences: this.configPreferences,
        browserPid: child?.pid,
        binary: browserBinaryLocation ?? undefined,
        binaryProvenance,
        binaryPinnedBy,
        extensionId: launchOutputPath
          ? expectedChromiumExtensionId(launchOutputPath)
          : undefined,
        managedExtensions: managedExtensionRecords(
          String(browser),
          extensionsToLoad.slice(0, -1)
        )
      },
      this.closeHandlerContext?.runId
    )

    if (compilation.options.mode === 'development') {
      stampReadyDevBrowserFlag(
        launchOutputPath,
        silentDebuggerFlagReport(chromiumConfig, extensionsToLoad),
        this.closeHandlerContext?.runId
      )

      const infobarsFlag = disableInfobarsFlagReport(
        chromiumConfig,
        extensionsToLoad
      )

      if (infobarsFlag) {
        stampReadyDevBrowserFlag(
          launchOutputPath,
          infobarsFlag,
          this.closeHandlerContext?.runId
        )
      }

      const startupPreference = startupPreferenceReport(chromiumConfig)

      if (startupPreference) {
        stampReadyDevBrowserPreference(
          launchOutputPath,
          startupPreference,
          this.closeHandlerContext?.runId
        )
      }
    }

    // Extract pipe streams for CDP transport: child.stdio[3] writes commands to
    // Chrome, child.stdio[4] reads responses.
    const pipeStreams =
      child?.stdio?.[3] && child?.stdio?.[4]
        ? {
            input: child.stdio[4] as import('stream').Readable,
            output: child.stdio[3] as import('stream').Writable
          }
        : undefined

    // The browser can die before the CDP client attaches, and its reset would
    // otherwise surface as an uncaught exception instead of the exit below.
    guardCdpPipe(pipeStreams?.input)
    guardCdpPipe(pipeStreams?.output)

    // "ready" is a claim about the browser, not about the compile, so it waits
    // until the CDP flow below has confirmed the browser accepted the guest.
    const reportReady = () => {
      if (compilation.options.mode !== 'development') return
      if (this.didReportReady || this.extensionLoadRefused) return
      if (this.browserGone) return

      // Use the human sink so the message is always visible; infrastructure
      // logging level is 'error' by default, which suppresses logger.info()
      humanLine(
        devServerReady(
          compilation.options.mode as 'development' | 'production',
          this.options.browser
        )
      )

      this.didReportReady = true
    }

    // Nothing downstream will verify the load, so there is nothing to wait for.
    if (!enableCdp) reportReady()

    let guestLoadStatus: 'loaded' | 'refused' | 'unknown' = 'unknown'

    try {
      const cdpConfig: ChromiumPluginRuntime = {
        ...pickSharedBrowserRuntimeOptions({
          ...this.options,
          extension: extensionsToLoad
        }),
        chromiumBinary: this.options.chromiumBinary,
        logSink: this.options.logSink,
        awaitBootRegistrations: this.options.awaitBootRegistrations,
        bootRegistrationsFromBackground:
          this.options.bootRegistrationsFromBackground,
        bannerPrintedOnce: false,
        cdpController: undefined,
        browserVersionLine,
        binaryPath: browserBinaryLocation,
        binaryProvenance,
        binaryPinnedBy,
        launchRunId: this.closeHandlerContext?.runId,
        browserGone: () => this.browserGone,
        manifestV2RefusalSaid,
        heldRefusalPredictions: heldPredictions,
        loadRefusalEndsRun: Boolean(predictedRefusal)
      }

      // Full CDP wiring (dev + inspection). Run-only keeps to the load check
      // below, it has no reload to deliver.
      if (enableCdp) {
        const mod = await this.deps.loadCdpSetup()
        // Bounds the whole setup for a browser that answers each command just
        // inside its own 12 s limit. A silent browser hits that limit first.
        const CDP_SETUP_TIMEOUT_MS = 45_000
        await Promise.race([
          mod.setupCdpAfterLaunch(
            compilation,
            cdpConfig,
            chromiumConfig,
            pipeStreams
          ),
          new Promise((_, reject) =>
            setTimeout(
              () =>
                reject(
                  codedError(
                    CODES.E_CDP_TIMEOUT,
                    `CDP setup did not complete within ${
                      CDP_SETUP_TIMEOUT_MS / 1000
                    }s. Chrome likely rejected the extension at launch, open chrome://extensions in the dev browser window for the exact error. Common causes: MV3 content_security_policy with 'unsafe-inline', manifest keys Chrome does not support, or manifest references to files missing from the output. Reload/HMR cannot attach until this is fixed.`
                  )
                ),
              CDP_SETUP_TIMEOUT_MS
            ).unref?.()
          )
        ])

        if (cdpConfig.extensionLoadRefused) {
          this.extensionLoadRefused = cdpConfig.extensionLoadRefused
          this.bannerOnRecovery = cdpConfig.printBannerOnRecovery
        }

        if (cdpConfig.cdpController) {
          this.ctx.setController(
            cdpConfig.cdpController as CDPExtensionController
          )
        }
      } else if (verifyLoadOnly) {
        const mod = await this.deps.loadCdpSetup()
        // Same total bound as above, for the load check alone.
        const LOAD_CHECK_TIMEOUT_MS = 45_000
        guestLoadStatus = await Promise.race([
          mod.verifyGuestLoadAfterLaunch(
            compilation,
            cdpConfig,
            chromiumConfig,
            pipeStreams
          ),
          new Promise<never>((_, reject) =>
            setTimeout(
              () =>
                reject(
                  codedError(
                    CODES.E_CDP_TIMEOUT,
                    `The browser gave the extension load check no answer within ${
                      LOAD_CHECK_TIMEOUT_MS / 1000
                    }s.`
                  )
                ),
              LOAD_CHECK_TIMEOUT_MS
            ).unref?.()
          )
        ])

        if (cdpConfig.extensionLoadRefused) {
          this.extensionLoadRefused = cdpConfig.extensionLoadRefused
        }

        if (cdpConfig.cdpController) {
          this.ctx.setController(
            cdpConfig.cdpController as CDPExtensionController
          )
        }
      }

      portClaim.release()

      await this.reportReadyWhenAttached({
        compilation,
        enableCdp,
        reportReady,
        browserPid: child?.pid,
        profilePath: launchProfilePath
      })
    } catch (error) {
      portClaim.release()

      // No answer came from the browser, so the prediction is what is known.
      heldPredictions.flush()

      // The run ends on the predicted refusal below, whatever broke the wire.
      if (predictedRefusal) {
        this.deps.terminate(child, this.options.browser)
        this.endRefusedRun(compilation, predictedRefusal.extensionPath)
      }

      // A dead CDP wire means no reload delivery for the whole session,
      // always tell the user (previously author-mode-only, i.e. silent).
      const message = String(error && (error as Error).message)
      const hint = /timed out|did not complete/i.test(message)
        ? " Chrome likely rejected the extension at launch, open chrome://extensions in the dev browser window for the exact error. Common causes: MV3 content_security_policy with 'unsafe-inline', manifest keys Chrome does not support, or manifest references to missing files. Reload/HMR cannot attach until this is fixed."
        : ''

      // A wire that died during the handshake is usually a browser on its way
      // out. Let that exit land first, so the session reports the browser gone
      // rather than ready and then gone, and the dead wire is not news.
      await this.waitForBrowserGone(child, 1500)

      if (!this.browserGone) humanError(`[browser] ${message}${hint}`)

      if (this.browserGone) {
        this.sayGoneBeforeReady(compilation)

        return
      }

      // A broken CDP wire is not a refusal verdict; keep the pre-existing
      // behavior of still reporting ready so a flaky handshake stays cosmetic.
      this.stampCdpFault(compilation, error)
      await this.reportReadyWhenAttached({
        compilation,
        enableCdp,
        reportReady,
        browserPid: child?.pid,
        profilePath: launchProfilePath
      })
    }

    // Still held means the browser named no refusal of its own.
    heldPredictions.flush()

    // A guest the browser refused never loads later in a run-only session,
    // so the run ends there, predicted by the preflight or not.
    if (
      verifyLoadOnly &&
      endsRunOnlyLaunch(Boolean(predictedRefusal), guestLoadStatus)
    ) {
      this.deps.terminate(child, this.options.browser)
      this.endRefusedRun(
        compilation,
        predictedRefusal?.extensionPath ?? sessionOutputPath
      )
    }
  }

  // Ends a run-only launch whose guest the browser refuses. The contract
  // keeps the browser's sentence when it gave one, else a general reason.
  private endRefusedRun(
    compilation: CompilationLike,
    extensionPath: string
  ): never {
    const browserReason = this.extensionLoadRefused

    if (!browserReason) {
      const refusedOutputPath = getExtensionOutputPath(compilation, undefined)

      stampReadyExtensionLoadRefused(
        refusedOutputPath,
        GENERAL_REFUSAL_REASON,
        this.launchRunId
      )
    }

    throw codedError(
      CODES.E_EXTENSION_LOAD_REFUSED,
      messages.browserRefusesTheExtension(
        String(this.options.browser),
        extensionPath,
        browserReason
      )
    )
  }

  // A browser can leave while the debugger is still connecting or while the
  // session waits for the extension to attach, and both say the same, once.
  private sayGoneBeforeReady(compilation: CompilationLike) {
    if (compilation.options.mode !== 'development') return

    if (this.stoppedByUs || this.didReportReady || this.saidGoneBeforeReady) {
      return
    }

    this.saidGoneBeforeReady = true
    humanError(
      messages.browserGoneBeforeReady(
        this.options.browser,
        pinnedBinaryExitNote(this.launchPin)
      )
    )
  }

  // "ready" names an extension the browser is running, and the one proof of
  // that is the dev runtime inside the guest connecting to the control bridge.
  // The CDP flow only shows the browser accepted the dist; a reused profile
  // can hold a picker, a restore prompt or a stale copy of the extension that
  // keeps the runtime from ever connecting, with the window out of sight. So a
  // dev session waits for the attach, and past the grace period says what it is
  // waiting on, names the handles a person can act on, and keeps watching.
  async reportReadyWhenAttached(opts: {
    compilation: CompilationLike
    enableCdp: boolean
    reportReady: () => void
    browserPid?: number
    profilePath?: string
    graceMs?: number
    pollMs?: number
  }): Promise<void> {
    const outputPath = this.closeHandlerContext?.extensionOutputPath
    const runId = this.closeHandlerContext?.runId

    if (
      opts.compilation.options.mode !== 'development' ||
      !opts.enableCdp ||
      !outputPath ||
      this.extensionLoadRefused ||
      hostsNoDevRuntime(outputPath)
    ) {
      opts.reportReady()

      return
    }

    const graceMs = opts.graceMs ?? ATTACH_GRACE_MS
    const pollMs = opts.pollMs ?? ATTACH_POLL_MS
    const attached = () => readReadyExecutorAttached(outputPath, runId)
    const deadline = this.deps.now() + graceMs

    while (!this.browserGone && !attached() && this.deps.now() < deadline) {
      await this.deps.sleep(pollMs)
    }

    if (this.browserGone) {
      this.sayGoneBeforeReady(opts.compilation)

      return
    }

    if (attached()) {
      opts.reportReady()

      return
    }

    const waitedMs = graceMs
    const controller = this.ctx.getController?.()
    const disableReasons = await controller
      ?.guestDisableReasons?.()
      .catch(() => undefined)

    // Chrome turns a reloaded unpacked extension off while developer mode is
    // off, and turning the mode on brings it straight back.
    if (disableReasons?.includes('unsupportedDeveloperExtension')) {
      const outcome = await controller
        ?.ensureDeveloperMode?.()
        .catch(() => 'unavailable' as const)

      if (outcome === 'enabled') {
        const settled = this.deps.now() + graceMs

        while (!this.browserGone && !attached() && this.deps.now() < settled) {
          await this.deps.sleep(pollMs)
        }

        if (this.browserGone) {
          this.sayGoneBeforeReady(opts.compilation)

          return
        }

        if (attached()) {
          opts.reportReady()

          return
        }
      }
    }

    const message = messages.browserUpNotAttached({
      browser: this.options.browser,
      browserPid: opts.browserPid,
      profilePath: opts.profilePath,
      profileReused: this.profileReused,
      waitedMs,
      disableReasons
    })
    humanWarn(message)
    stampReadyBrowserUpNotAttached(
      outputPath,
      {
        waitedMs,
        hint: stripChannelPrefix(message)
      },
      runId
    )

    this.readyDeferred = true

    // The session is alive and the person may still fix the window, so the
    // claim is only postponed: the first attach prints it, a browser exit ends
    // the watch, and the timer never holds the process open.
    const watcher = setInterval(() => {
      if (this.browserGone || this.didReportReady) {
        clearInterval(watcher)

        return
      }

      if (attached()) {
        clearInterval(watcher)
        opts.reportReady()
      }
    }, pollMs)
    watcher.unref?.()
  }

  // Resolves once the close handler has recorded an unasked exit, or after the
  // grace period with the browser still alive, whichever comes first.
  private async waitForBrowserGone(
    child: import('child_process').ChildProcess | null | undefined,
    graceMs: number
  ): Promise<void> {
    if (!child) return

    const deadline = this.deps.now() + graceMs

    while (!this.browserGone && this.deps.now() < deadline) {
      await this.deps.sleep(50)
    }
  }

  // What a launch would run, from the flags the launch built for the spawn.
  private printDryRunPlan(
    binary: string,
    chromiumConfig: string[],
    source?: string
  ) {
    const plan = chromiumLaunchPlan(
      binary,
      chromiumConfig,
      this.options?.startingUrl,
      this.options?.noOpen
    )
    logChromiumDryRun(this.options.browser, plan.binary, plan.args, source)
  }

  private async launchWithDirectSpawn(binary: string, chromeFlags: string[]) {
    if (isDebug()) {
      this.logger.info(
        messages.chromeInitializingEnhancedReload(this.options.browser)
      )
    }

    const {args: launchArgs} = chromiumLaunchPlan(
      binary,
      chromeFlags,
      this.options?.startingUrl,
      this.options?.noOpen
    )

    // --remote-debugging-pipe talks over fds 3 & 4. stderr is PIPED and drained so
    // extension-load rejections reach the user instead of silently wedging dev.
    const stdio: import('child_process').StdioOptions = [
      'ignore',
      'ignore',
      'pipe',
      'pipe',
      'pipe'
    ]

    const normalizedBinary = normalizeBinaryPathForWsl(binary)

    try {
      const child = await this.deps.spawn({
        binary: normalizedBinary,
        launchArgs,
        stdio
      })

      if (isDebug()) {
        this.logger.debug?.(
          '[browser] Final Chrome flags:',
          launchArgs.join(' ')
        )
      }

      // Drain stderr (required, an unread pipe eventually blocks Chrome) and
      // surface extension-load rejections, which otherwise die silently.
      const stderrStream = (
        child as {
          stdio?: Array<{
            on?: (ev: string, cb: (chunk: Buffer) => void) => void
          }>
        }
      ).stdio?.[2]

      // The last lines Chromium wrote, so a browser that dies at launch can say
      // why. Without them a missing display read as a bare exit code.
      const stderrTail: string[] = []
      let pending = ''

      const keepStderrLine = (line: string) => {
        if (!line) return

        stderrTail.push(line)
        if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift()
      }

      if (stderrStream && typeof stderrStream.on === 'function') {
        stderrStream.on('data', (chunk: Buffer) => {
          pending += String(chunk)
          let newline: number

          while ((newline = pending.indexOf('\n')) !== -1) {
            const line = pending.slice(0, newline).trim()
            pending = pending.slice(newline + 1)
            keepStderrLine(line)

            if (
              /Failed to load extension|Manifest file is missing or unreadable|Manifest is not valid JSON/i.test(
                line
              )
            ) {
              this.logger.error(
                `[browser] Chrome rejected an extension at launch, reload/HMR cannot attach until this is fixed:\n${line}`
              )
            }
          }
        })

        stderrStream.on('error', () => {})
      }

      let disposeSignalHandlers: (() => void) | undefined

      const userDataDir = launchArgs
        .find((arg) => arg.startsWith('--user-data-dir='))
        ?.slice('--user-data-dir='.length)
        .replace(/^"|"$/g, '')

      child.once('exit', () => {
        this.didExit = true
      })

      child.on('close', (code: number | null, signal: string | null) => {
        this.didClose = true

        if (isDebug()) {
          this.logger.info(messages.chromeProcessExited(code || 0))
        }

        this.stoppedByUs = this.deps.terminatedByUs(child)
        this.browserGone = true

        // An exit we didn't ask for means the browser died out from under a live
        // session. Say so loudly and stamp ready.json so automation sees it too.
        if (!this.stoppedByUs) {
          const beforeReady = !this.didReportReady

          this.logger.error(
            messages.browserExitedUnasked(
              this.options.browser,
              code,
              signal,
              this.closeHandlerContext?.command || 'preview',
              this.options.reopenable === true
            )
          )

          if (beforeReady) {
            keepStderrLine(pending.trim())
            pending = ''

            if (stderrTail.length > 0) {
              this.logger.error(
                messages.browserStderrTail(this.options.browser, stderrTail)
              )
            }

            // A clean exit is a quit, only a death at startup is WSL1's doing.
            if (code !== 0 && this.deps.machine().wsl1) {
              this.logger.error(
                messages.chromiumCannotRunUnderWsl1(this.options.browser)
              )
            }
          }

          stampReadyBrowserExited(
            this.closeHandlerContext?.extensionOutputPath,
            code,
            signal,
            this.closeHandlerContext?.runId,
            {beforeReady}
          )
        }

        disposeSignalHandlers?.()
        utils.removeManagedEphemeralProfile(userDataDir)
      })

      child.on('error', (error) => {
        this.logger.error(messages.chromeProcessError(error))
      })

      disposeSignalHandlers = this.deps.watchSignals(
        this.options?.browser,
        child,
        () => {},
        () => utils.removeManagedEphemeralProfile(userDataDir)
      )

      return child
    } catch (error) {
      // The caller frames this for the user, once. Printing it here as well
      // showed the same refusal twice.
      if (isDebug()) this.logger.error(messages.chromeFailedToSpawn(error))

      throw error
    }
  }

  private printEnhancedPuppeteerInstallHint(
    compilation: CompilationLike,
    raw: string,
    browserName?: BrowserType
  ) {
    try {
      const displayCacheDir =
        binariesResolver.computeBinariesBaseDir(compilation)
      const pretty = messages.prettyPuppeteerInstallGuidance(
        browserName || this.options.browser,
        displayCacheDir
      )
      humanError(pretty)
    } catch {
      try {
        const pretty = messages.prettyPuppeteerInstallGuidance(
          browserName || this.options.browser,
          ''
        )
        humanError(pretty)
      } catch {
        humanError(raw)
      }
    }
  }
}
