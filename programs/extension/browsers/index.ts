// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {CODES} from '../helpers/messaging'
import {
  isChromiumBrowser,
  isEmulatorBrowser,
  isFirefoxBrowser
} from './browsers-lib/browser-family'
import {stampLogCaptureFaults} from './browsers-lib/log-capture-fault'
import {runOnlyUnsupportedBrowser} from './browsers-lib/messages'
import {computeBinariesBaseDir} from './browsers-lib/output-binaries-resolver'
import {buildBrowserLaunchRequest} from './browsers-lib/runtime-options'
import type {
  BootRegistrationsWait,
  BrowserLogSink,
  BrowserType,
  CompilationLike,
  Controller,
  ExtensionLoadRetryResult,
  PluginInterface
} from './browsers-types'
import {createChromiumContext} from './run-chromium/chromium-context'
import {ChromiumLaunchPlugin} from './run-chromium/chromium-launch'
import type {ChromiumLaunchOptions} from './run-chromium/chromium-types'
import {launchEmulator} from './run-emulator'
import {launchFirefoxOnAndroid} from './run-firefox/firefox-android'
import {createFirefoxContext} from './run-firefox/firefox-context'
import {FirefoxLaunchPlugin} from './run-firefox/firefox-launch'
import type {FirefoxPluginRuntime} from './run-firefox/firefox-types'

export type {BrowserType, CompilationLike, Controller} from './browsers-types'
export {
  checkAccessibility,
  enableSafariExtension,
  pressShortcut,
  readSafariExtensionEnabled,
  readShortcut,
  readToolbarButton,
  readToolbarMenu,
  setSafariExtensionEnabled
} from './run-safari/safari-ui'

export interface BrowserLaunchOptions {
  browser: BrowserType
  outputPath: string
  contextDir: string
  extensionsToLoad: string[]
  mode?: 'development' | 'production'
  enableDevtools?: boolean
  noOpen?: boolean
  profile?: string | false
  profileSource?: 'flag' | 'config'
  persistProfile?: boolean
  keepProfileChanges?: boolean
  copyFromProfile?: string
  preferences?: Record<string, unknown>
  browserFlags?: string[]
  excludeBrowserFlags?: string[]
  startingUrl?: string
  chromiumBinary?: string
  geckoBinary?: string
  chromiumBinarySource?: string
  geckoBinarySource?: string
  instanceId?: string
  port?: number | string
  dryRun?: boolean
  logLevel?: string
  logContexts?: string[]
  logFormat?: 'pretty' | 'json' | 'ndjson'
  logTimestamps?: boolean
  logColor?: boolean
  logUrl?: string
  logTab?: number | string
  logSink?: BrowserLogSink
  // Set by the dev server for a background that registers content scripts
  // as it starts. The starting URL is held on it, bounded by the wait given.
  awaitBootRegistrations?: BootRegistrationsWait
  emulatorViewerUrl?: string
  // Set by a dev session that brings a closed browser back on a line typed
  // at its terminal, so the exit line can say so.
  reopenable?: boolean
  // Runs Firefox for Android over adb instead of a browser on this machine:
  // true for the only device attached, or the serial of the one to use.
  androidDevice?: string | true
  androidPackage?: string
}

export type {ExtensionLoadRetryResult}

export interface BrowserController {
  enableUnifiedLogging(opts: {
    level?: string
    contexts?: string[]
    format?: 'pretty' | 'json' | 'ndjson'
    timestamps?: boolean
    color?: boolean
    urlFilter?: string
    tabFilter?: number | string
  }): Promise<void>
  getExtensionLoadRefusal?(): string | null
  retryExtensionLoad?(): Promise<ExtensionLoadRetryResult>
  wakeBackground?(): Promise<boolean>
}

// Long enough for the debugger to greet and the parent process to answer.
const WAKE_BACKGROUND_TIMEOUT_MS = 3000

function createCompilationLike(opts: BrowserLaunchOptions): CompilationLike {
  return {
    options: {
      mode: opts.mode || 'production',
      context: opts.contextDir,
      output: {path: opts.outputPath}
    },
    outputOptions: {path: opts.outputPath}
  }
}

export async function launchBrowser(
  opts: BrowserLaunchOptions
): Promise<BrowserController> {
  return stampLogCaptureFaults(await launchEngine(opts), opts.outputPath)
}

async function launchEngine(
  opts: BrowserLaunchOptions
): Promise<BrowserController> {
  if (isEmulatorBrowser(opts.browser)) {
    return launchEmulator(opts)
  }

  const compilationLike = createCompilationLike(opts)
  const mode = opts.mode || 'production'

  computeBinariesBaseDir(compilationLike)

  if (isChromiumBrowser(opts.browser)) {
    return launchChromium(opts, compilationLike, mode)
  }

  if (isFirefoxBrowser(opts.browser)) {
    return opts.androidDevice === undefined
      ? launchFirefox(opts, compilationLike, mode)
      : launchFirefoxOnDevice(opts, compilationLike, mode)
  }

  throw Object.assign(
    new Error(runOnlyUnsupportedBrowser(String(opts.browser))),
    {code: CODES.E_UNSUPPORTED_BROWSER}
  )
}

async function launchChromium(
  opts: BrowserLaunchOptions,
  compilationLike: CompilationLike,
  mode: string
): Promise<BrowserController> {
  const chromiumOpts: ChromiumLaunchOptions = {
    extension: opts.extensionsToLoad,
    browser: opts.browser,
    noOpen: opts.noOpen,
    profile: opts.profile,
    persistProfile: opts.persistProfile,
    keepProfileChanges: opts.keepProfileChanges,
    copyFromProfile: opts.copyFromProfile,
    preferences: opts.preferences,
    browserFlags: opts.browserFlags,
    excludeBrowserFlags: opts.excludeBrowserFlags,
    startingUrl: opts.startingUrl,
    chromiumBinary: opts.chromiumBinary,
    chromiumBinarySource: opts.chromiumBinarySource,
    instanceId: opts.instanceId,
    port: opts.port,
    dryRun: opts.dryRun,
    logLevel: opts.logLevel as PluginInterface['logLevel'],
    logContexts: opts.logContexts as PluginInterface['logContexts'],
    logFormat: opts.logFormat as PluginInterface['logFormat'],
    logTimestamps: opts.logTimestamps,
    logColor: opts.logColor,
    logUrl: opts.logUrl,
    logTab: opts.logTab,
    logSink: opts.logSink,
    awaitBootRegistrations: opts.awaitBootRegistrations,
    reopenable: opts.reopenable
  }

  const ctx = createChromiumContext()
  const launcher = new ChromiumLaunchPlugin(chromiumOpts, ctx)

  const enableCdp = mode === 'development'
  await launcher.runOnce(compilationLike, {enableCdpPostLaunch: enableCdp})

  let cdpController: Controller | undefined

  if (enableCdp) {
    cdpController = ctx.getController?.()
  }

  return {
    getExtensionLoadRefusal() {
      return launcher.getExtensionLoadRefusal()
    },

    // Ask the browser again with whatever is on disk now. verifyGuestLoaded
    // looks for a live target first, so an accepted guest is never restarted.
    async retryExtensionLoad() {
      if (!cdpController?.verifyGuestLoaded) return {status: 'unknown' as const}

      const outcome = await cdpController.verifyGuestLoaded()

      if (outcome.status === 'loaded') {
        launcher.clearExtensionLoadRefusal()
        await launcher.printBannerOnRecovery()
      }

      return outcome
    },

    // Reload is owned by the control-bridge SW producer (same executor for
    // launched + --no-browser); the CDP controller is kept only for logging.
    async enableUnifiedLogging(logOpts) {
      if (cdpController?.enableUnifiedLogging) {
        await cdpController.enableUnifiedLogging({
          level: logOpts.level,
          contexts: logOpts.contexts,
          format: logOpts.format as 'pretty' | 'json' | 'ndjson',
          timestamps: logOpts.timestamps,
          color: logOpts.color,
          urlFilter: logOpts.urlFilter,
          tabFilter: logOpts.tabFilter
        })
      }
    }
  }
}

// The device holds its own copy of the build, so the controller the launch
// returns keeps sending it there. Reload itself stays with the add-on.
async function launchFirefoxOnDevice(
  opts: BrowserLaunchOptions,
  compilationLike: CompilationLike,
  mode: string
): Promise<BrowserController> {
  const device = await launchFirefoxOnAndroid(
    {
      browser: opts.browser,
      outputPath: opts.outputPath,
      mode: mode === 'development' ? 'development' : 'production',
      androidDevice: opts.androidDevice,
      androidPackage: opts.androidPackage,
      startingUrl: opts.startingUrl,
      noOpen: opts.noOpen,
      instanceId: opts.instanceId,
      port: opts.port,
      logLevel: opts.logLevel,
      logContexts: opts.logContexts,
      logFormat: opts.logFormat,
      logTimestamps: opts.logTimestamps,
      logColor: opts.logColor,
      logUrl: opts.logUrl,
      logTab: opts.logTab,
      logSink: opts.logSink
    },
    compilationLike
  )

  return {
    async wakeBackground() {
      return await device.wakeBackground(WAKE_BACKGROUND_TIMEOUT_MS)
    },

    async enableUnifiedLogging(logOpts) {
      await device.enableUnifiedLogging({
        level: logOpts.level,
        contexts: logOpts.contexts,
        format: logOpts.format as 'pretty' | 'json' | 'ndjson',
        timestamps: logOpts.timestamps,
        color: logOpts.color,
        urlFilter: logOpts.urlFilter,
        tabFilter: logOpts.tabFilter
      })
    }
  }
}

async function launchFirefox(
  opts: BrowserLaunchOptions,
  compilationLike: CompilationLike,
  mode: string
): Promise<BrowserController> {
  const firefoxOpts: FirefoxPluginRuntime = {
    extension: opts.extensionsToLoad,
    browser: opts.browser,
    profile: opts.profile,
    profileSource: opts.profileSource,
    preferences: opts.preferences,
    browserFlags: opts.browserFlags,
    startingUrl: opts.startingUrl,
    noOpen: opts.noOpen,
    geckoBinary: opts.geckoBinary,
    geckoBinarySource: opts.geckoBinarySource,
    instanceId: opts.instanceId,
    port: opts.port,
    dryRun: opts.dryRun,
    logLevel: opts.logLevel as PluginInterface['logLevel'],
    logContexts: opts.logContexts as PluginInterface['logContexts'],
    logFormat: opts.logFormat as PluginInterface['logFormat'],
    logTimestamps: opts.logTimestamps,
    logColor: opts.logColor,
    logUrl: opts.logUrl,
    logTab: opts.logTab,
    logSink: opts.logSink,
    awaitBootRegistrations: opts.awaitBootRegistrations,
    reopenable: opts.reopenable
  }

  const pluginOptions = {
    extension: opts.extensionsToLoad,
    browser: opts.browser,
    noOpen: opts.noOpen,
    profile: opts.profile,
    persistProfile: opts.persistProfile,
    keepProfileChanges: opts.keepProfileChanges,
    copyFromProfile: opts.copyFromProfile,
    preferences: opts.preferences,
    browserFlags: opts.browserFlags || [],
    excludeBrowserFlags: opts.excludeBrowserFlags,
    startingUrl: opts.startingUrl,
    geckoBinary: opts.geckoBinary,
    instanceId: opts.instanceId,
    port: opts.port,
    dryRun: opts.dryRun
  }

  const ctx = createFirefoxContext()
  const launcher = new FirefoxLaunchPlugin(firefoxOpts, ctx)

  const launchRequest = buildBrowserLaunchRequest(
    pluginOptions,
    mode as 'development' | 'production' | 'none',
    {
      persistProfile: opts.persistProfile,
      geckoBinary: opts.geckoBinary
    }
  )

  await launcher.runOnce(
    compilationLike,
    launchRequest as unknown as Parameters<typeof launcher.runOnce>[1]
  )

  // Resolve the RDP controller created during launch; a dry run creates
  // none and reload/logging degrade to no-ops.
  const rdpController = ctx.getController?.()

  return {
    getExtensionLoadRefusal() {
      return firefoxOpts.extensionLoadRefused || null
    },

    // Gecko's install is engine-driven, so the retry is the install itself
    // against whatever is on disk now. Bound at the refusal, absent otherwise.
    async retryExtensionLoad() {
      if (!firefoxOpts.retryAddonInstall) return {status: 'unknown' as const}

      return await firefoxOpts.retryAddonInstall()
    },

    // Firefox suspends an idle event page and the control producer with it,
    // so the bridge asks for it back before it refuses a verb.
    async wakeBackground() {
      if (!rdpController) return false

      return await rdpController.wakeBackground(WAKE_BACKGROUND_TIMEOUT_MS)
    },

    // Reload is owned by the control-bridge SW producer (same executor for
    // launched + --no-browser); the RDP controller is kept only for logging.
    async enableUnifiedLogging(logOpts) {
      if (!rdpController?.enableUnifiedLogging) return

      await rdpController.enableUnifiedLogging({
        level: logOpts.level,
        contexts: logOpts.contexts,
        format: logOpts.format as 'pretty' | 'json' | 'ndjson',
        timestamps: logOpts.timestamps,
        color: logOpts.color,
        urlFilter: logOpts.urlFilter,
        tabFilter: logOpts.tabFilter
      })
    }
  }
}

export {sharedManagedCacheEnv} from './browsers-lib/output-binaries-resolver'
// Re-export run-only for backward compatibility with the preview command
export {runOnlyPreviewBrowser} from './run-only'

// Safari packaging. develop owns no Xcode code and only packages when the
// caller injects a packager, so this surface is what makes `browser: 'safari'`
// reachable from a library import rather than only from the CLI.
export {
  packageSafariExtension,
  type SafariBuildPreflight,
  type SafariPackageResult,
  type SafariPipelineMode,
  type SafariPipelineTools,
  type SafariToolResult,
  safariBuildPreflight,
  safariPreflightError
} from './run-safari/safari-launch'
export {
  builtAppPath,
  isValidBundleId,
  macOsSchemeName,
  resolveSafariBuildConfig,
  xcodeProjectPath
} from './run-safari/safari-launch/safari-config'
export {
  createSafariPackager,
  type SafariPackagerFn,
  type SafariPackagerOptions,
  type SafariPackagerOverrides
} from './run-safari/safari-packager'
export type {
  SafariBuildConfig,
  SafariPluginLike
} from './run-safari/safari-types'
