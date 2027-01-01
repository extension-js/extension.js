// ███████╗ █████╗ ███████╗ █████╗ ██████╗ ██╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗██╔══██╗██║
// ███████╗███████║█████╗  ███████║██████╔╝██║
// ╚════██║██╔══██║██╔══╝  ██╔══██║██╔══██╗██║
// ███████║██║  ██║██║     ██║  ██║██║  ██║██║
// ╚══════╝╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  CODES,
  humanError,
  humanLine,
  humanWarn
} from '../../../helpers/messaging'
import {printDevBannerOnce} from '../../browsers-lib/banner'
import * as messages from '../../browsers-lib/messages'
import {ready as devServerReady} from '../../browsers-lib/ready-message'
import {
  readReadyRunId,
  readyPathFor,
  type SafariEnableStamp,
  stampReadyBrowserLaunch,
  stampReadySafariEnable,
  stampReadyStartingUrl,
  stampReadyWebDriver
} from '../../browsers-lib/ready-stamp'
import type {BrowserLogger, CompilationLike} from '../../browsers-types'
import {readPinnedSafariApp, type SafariApp, SYSTEM_SAFARI} from '../safari-app'
import type {SafariBuildConfig, SafariPluginLike} from '../safari-types'
import {
  appexPathFor,
  checkAccessibility,
  closeSafariSettings,
  createSafariUiTools,
  type EnableStep,
  enableSafariExtension,
  extensionCheckboxId,
  SafariUiError
} from '../safari-ui'
import {APP_ICON_FULL_SIZE, applyAppIcon} from './app-icon'
import {rememberRaisedContainerApp} from './container-app'
import {logSafariDryRun} from './dry-run'
import {
  earlierAppexRows,
  parsePluginkitRows,
  parseSafariExtensionRegistry,
  rowDroppedBySafari,
  staleSignedRows
} from './registry'
import {
  alignBundleIdentifiers,
  alignProjectVersion,
  alignStoreSettings,
  backupAndRestoreXcodeSettings,
  builtAppPath,
  composeBuildFingerprint,
  composeConverterArgs,
  composeXcodebuildArgs,
  isBuildCurrent,
  isProjectStale,
  macOsSchemeName,
  manifestHasIcons,
  PRESERVED_SETTINGS,
  pbxprojPath,
  resolveSafariBuildConfig,
  saveBuildFingerprint,
  saveManifestFingerprint,
  xcodeProjectPath
} from './safari-config'
import {
  describeSignature,
  noAccountForTeam,
  parseCodeSignature,
  parseXcodeTeams,
  readSignatureRecord,
  type SafariCodeSignature,
  saveSignatureRecord,
  signatureKey,
  type XcodeTeam
} from './signature'
import {detectSafariToolchain} from './toolchain'
import {
  createSafariTools,
  type SafariPipelineTools,
  type SafariToolResult,
  toolOutputTail
} from './tools'
import {
  closeSafariWebDriverSessions,
  navigateSafariWebDriverSession,
  openSafariWebDriverSession,
  WEBDRIVER_NOT_ASKED_YET,
  WEBDRIVER_SESSION_PENDING
} from './webdriver'
import {
  watchWebDriverRequests,
  webdriverRequestPathFor
} from './webdriver-request'

export {closeSafariContainerApps} from './container-app'
export {
  isAutomationSafariArgs,
  isContainerAppArgs,
  isRegularSafariArgs,
  listPidsWhere,
  openAppArgs,
  type SafariPipelineTools,
  type SafariToolResult,
  type SafariWebDriverProcess,
  spawnWebDriverProcess,
  toolOutputTail
} from './tools'
export {closeSafariWebDriverSessions} from './webdriver'

import type {SafariWebDriverSession} from './webdriver'

function fallbackLogger(): BrowserLogger {
  return {
    info: (...a: unknown[]) => humanLine(...a),
    warn: (...a: unknown[]) => humanWarn(...a),
    error: (...a: unknown[]) => humanError(...a),
    debug: (...a: unknown[]) => console?.debug?.(...a)
  } as BrowserLogger
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Apple prints an NSError flush left under a warning that ends in a colon.
// Only its quoted description is worth a line in the terminal.
function converterErrorReason(line: string): string | undefined {
  if (!/^Error Domain=\S+ Code=-?\d+/.test(line)) return undefined

  const quoted = /^Error Domain=\S+ Code=-?\d+ "(.+?)"(?: UserInfo=|\s*$)/.exec(
    line
  )
  const described = /NSLocalizedDescription=([^,}]+)/.exec(line)

  return (quoted?.[1] || described?.[1] || '').trim() || undefined
}

export function converterWarnings(output: string): string[] {
  // safari-web-extension-converter prints per-key compatibility warnings
  // ("Warning: ...") on success, the closest thing to a Safari manifest lint.
  // The keys themselves arrive on INDENTED continuation lines that never say
  // "warning", so matching that word alone told the user something was
  // unsupported and never which key it was.
  const lines = output.split(/\r?\n/)
  const collected: string[] = []
  let inWarning = false
  let wantsReason = false

  for (const line of lines) {
    const trimmed = line.trim()
    const reason = wantsReason ? converterErrorReason(line) : undefined

    wantsReason = false

    // The reason joins its heading, so the count stays one per warning.
    if (reason) {
      collected[collected.length - 1] += ` ${reason}`
      inWarning = false
      continue
    }

    if (/warning/i.test(line)) {
      inWarning = true
      wantsReason = trimmed.endsWith(':')
      if (trimmed.length > 0) collected.push(trimmed)

      continue
    }

    // A continuation keeps its indentation. A blank line or a flush-left line
    // ends the block, so unrelated output never rides along.
    const isContinuation = inWarning && /^\s/.test(line) && trimmed.length > 0

    if (isContinuation) {
      collected.push(trimmed)
      continue
    }

    inWarning = false
  }

  return collected
}

interface RegistrationCheck {
  registered: boolean
  // Appex ids macOS still lists from this project's Xcode output under an
  // id other than the one this run installed.
  earlierIds: string[]
}

async function confirmRegisteredWithSafari(
  tools: SafariPipelineTools,
  config: SafariBuildConfig
): Promise<RegistrationCheck> {
  const needle = `${config.bundleIdentifier}.Extension`
  let listing = ''
  let registered = false

  for (let attempt = 0; attempt < 6; attempt += 1) {
    listing = await tools.pluginkitList()

    if (listing.includes(needle)) {
      registered = true
      break
    }

    // Spread attempts over ~5s without blocking the event loop.
    await delay(800)
  }

  const earlierIds = earlierAppexRows(
    parsePluginkitRows(listing),
    config.projectLocation,
    needle
  ).map((row) => row.id)

  return {registered, earlierIds: [...new Set(earlierIds)]}
}

export type SafariPipelineMode = 'full' | 'resync'

const ENABLE_STEP_LABELS: Record<EnableStep['step'], string> = {
  safari: 'app',
  unsigned: 'unsigned extensions',
  pluginkit: 'pluginkit registration',
  enabled: 'extension switch',
  websites: 'other websites'
}

function switchWord(value: string | null): string | null {
  if (value === '1') return 'on'
  if (value === '0') return 'off'

  return value
}

const UNSIGNED = 'UNSIGNED'

interface EnableOutcome {
  enabled: boolean
  stamp: SafariEnableStamp
  // False when Safari's UI could not be read, so nothing reads it again.
  accessible?: boolean
}

function enableStampFor(
  config: SafariBuildConfig,
  team: string,
  earlierIds: string[]
): SafariEnableStamp {
  return {
    bundleId: config.bundleIdentifier,
    extensionId: `${config.bundleIdentifier}.Extension`,
    team,
    switchId: extensionCheckboxId(config.bundleIdentifier, team),
    enableAttempted: false,
    step: 'not-asked',
    enabled: null,
    listed: null,
    otherWebsites: null,
    ...(earlierIds.length > 0 ? {earlierExtensionIds: earlierIds} : {})
  }
}

const ROW_WATCH_MS = 5000
const ROW_WATCH_LIMIT_MS = 10 * 60 * 1000

// One check: true once Safari lists the unsigned row. Until then the appex is
// registered again, which lists it the moment unsigned extensions are allowed.
export async function reRegisterDroppedRow(
  tools: SafariPipelineTools,
  appexPath: string,
  appexId: string
): Promise<boolean> {
  const rows = parseSafariExtensionRegistry(
    await tools.readSafariExtensionRegistry()
  )

  if (!rowDroppedBySafari(rows, appexId, UNSIGNED)) return true

  await tools.pluginkitAdd(appexPath)

  return false
}

function keepRowRegistered(
  tools: SafariPipelineTools,
  appexPath: string,
  appexId: string,
  everyMs = ROW_WATCH_MS
): void {
  if (everyMs <= 0) return

  const started = Date.now()
  let busy = false

  const timer = setInterval(async () => {
    if (busy) return

    busy = true

    try {
      const listed = await reRegisterDroppedRow(tools, appexPath, appexId)

      if (listed || Date.now() - started >= ROW_WATCH_LIMIT_MS) {
        clearInterval(timer)
      }
    } catch {
      clearInterval(timer)
    } finally {
      busy = false
    }
  }, everyMs)

  // The watch never keeps a finished run alive.
  timer.unref?.()
}

// Safari's own registry says whether an earlier build of the same appex is on
// under another signing identity, the case where the fresh build is listed,
// its switch reads on, and Safari still serves the stale files.
async function staleSignedNote(
  tools: SafariPipelineTools,
  logger: BrowserLogger,
  appexId: string,
  team: string
): Promise<string | null> {
  try {
    const rows = staleSignedRows(
      parseSafariExtensionRegistry(await tools.readSafariExtensionRegistry()),
      appexId,
      team
    )
    if (rows.length === 0) return null

    logger.warn?.(
      messages.safariStaleSignedRowEnabled(appexId, rows[0].team, team)
    )

    return `Safari also has the ${rows[0].team === UNSIGNED ? 'unsigned' : `${rows[0].team}-signed`} build of ${appexId} turned on`
  } catch {
    return null
  }
}

// Which team Safari filed the appex under is the one codesign read off the
// app, not the one the configuration asked for. A build that ended ad-hoc
// despite a configured team lives under UNSIGNED, and the switch to flip is
// that one.
async function enableThroughSafariUi(
  host: SafariPluginLike,
  config: SafariBuildConfig,
  appPath: string,
  logger: BrowserLogger,
  signedTeam: string | null,
  tools: SafariPipelineTools,
  earlierIds: string[],
  automation = false,
  app: SafariApp = SYSTEM_SAFARI
): Promise<EnableOutcome> {
  const uiTools = host.uiTools || createSafariUiTools(app)
  const team = String(signedTeam || '').trim() || UNSIGNED
  const appexId = `${config.bundleIdentifier}.Extension`
  const stamp = enableStampFor(config, team, earlierIds)
  stamp.enableAttempted = true
  stamp.step = 'accessibility'

  const access = await checkAccessibility(uiTools)

  if (!access.granted) {
    logger.warn?.(messages.safariAccessibilityDenied(access.host))
    stamp.reason = `no Accessibility grant for ${access.host}`

    return {enabled: false, stamp, accessible: false}
  }

  // The earlier id's switch is a different row, so a run that finds its own
  // row off or missing says which row to use instead of "not enabled".
  const earlierNote =
    earlierIds.length > 0
      ? `Safari's switch for ${earlierIds.join(', ')} does not carry over to ${appexId}, turn that row on`
      : null

  const withNotes = (reason: string, notes: Array<string | null>) =>
    `${[reason.replace(/\.$/, ''), ...notes.filter(Boolean)].join('. ')}.`

  try {
    const report = await enableSafariExtension({
      target: {
        bundleId: config.bundleIdentifier,
        developmentTeam: signedTeam ?? undefined
      },
      appPath,
      tools: uiTools,
      automation,
      promptWaitMs: host.promptWaitMs,
      onPromptWait: (step, seconds) => {
        logger.info?.(messages.safariPromptWait(step, seconds, app.name))
      },
      onStep: (step) => {
        stamp.step = step.step

        logger.info?.(
          messages.safariEnableStep(
            ENABLE_STEP_LABELS[step.step],
            switchWord(step.before),
            switchWord(step.after),
            step.step === 'enabled' && !step.changed && step.ok
              ? 'already on'
              : step.step === 'websites'
                ? step.detail
                : undefined,
            app.name
          )
        )

        if (step.step === 'unsigned' && step.changed && step.ok) {
          logger.info?.(messages.safariUnsignedWakesOthers())
        }
      }
    })

    stamp.enabled = report.enabled
    stamp.listed = report.listed
    stamp.otherWebsites = report.otherWebsites

    if (report.enabled && report.otherWebsites === 'Allow') {
      stamp.step = 'done'
      logger.info?.(
        messages.safariEnabled(
          config.appName,
          report.otherWebsites,
          report.everyWebsite === true,
          app.name
        )
      )

      // A switch that reads on can still lose to an earlier signed build of
      // the same id, which is the one case the switch alone never shows.
      const stale = await staleSignedNote(tools, logger, appexId, team)
      if (stale) stamp.reason = `${stale}.`

      return {enabled: true, stamp}
    }

    const reason =
      report.reason ||
      (report.listed
        ? `the switch reads ${report.enabled ? 'on' : 'off'} and other websites read ${report.otherWebsites ?? 'nothing'}.`
        : 'Safari does not list the extension.')
    const stale = await staleSignedNote(tools, logger, appexId, team)
    const full = withNotes(reason, [report.listed ? null : earlierNote, stale])
    stamp.reason = full

    logger.warn?.(
      messages.safariEnableIncomplete(
        config.appName,
        await withSettingsLeftOpen(uiTools, full)
      )
    )

    return {enabled: false, stamp}
  } catch (error) {
    if (error instanceof SafariUiError && error.kind === 'accessibility') {
      stamp.reason = `no Accessibility grant for ${error.host || access.host}`
      logger.warn?.(
        messages.safariAccessibilityDenied(error.host || access.host)
      )
    } else {
      const reason = error instanceof Error ? error.message : String(error)
      stamp.reason = reason
      logger.warn?.(
        messages.safariEnableIncomplete(
          config.appName,
          await withSettingsLeftOpen(uiTools, reason)
        )
      )
    }

    return {enabled: false, stamp}
  }
}

// A Settings window or a prompt left in front of Safari holds the WebDriver
// session request that follows, so a failed enable closes Settings and says
// what it could not close.
async function withSettingsLeftOpen(
  uiTools: ReturnType<typeof createSafariUiTools>,
  reason: string
): Promise<string> {
  try {
    const blocker = await closeSafariSettings(uiTools)

    return blocker
      ? `${reason.replace(/\.$/, '')}. Still open in Safari: ${blocker}, which holds the WebDriver session request until it is answered`
      : reason
  } catch {
    return reason
  }
}

async function readAppSignature(
  tools: SafariPipelineTools,
  appPath: string
): Promise<SafariCodeSignature> {
  try {
    const {output} = await tools.readCodeSignature(appPath)

    return parseCodeSignature(output)
  } catch {
    return {signed: false, team: null}
  }
}

// Best effort: the teams only decorate a remedy, so an unreadable preference
// file yields an empty list and never a failure.
async function listXcodeTeams(
  tools: SafariPipelineTools
): Promise<XcodeTeam[]> {
  try {
    return parseXcodeTeams(await tools.readXcodeTeams())
  } catch {
    return []
  }
}

export interface SafariPackageResult {
  appName: string
  bundleId: string
  bundleIdDerived: boolean
  // The CFBundleShortVersionString and CFBundleVersion the app carries.
  version: string
  appPath: string
  xcodeProjectPath: string
  macOsOnly: boolean
}

function describePackage(config: SafariBuildConfig): SafariPackageResult {
  return {
    appName: config.appName,
    bundleId: config.bundleIdentifier,
    bundleIdDerived: config.bundleIdDerived,
    version: config.appVersion,
    appPath: builtAppPath(config),
    xcodeProjectPath: xcodeProjectPath(config),
    macOsOnly: config.macOsOnly
  }
}

// A full package that built the app has already printed its identity block,
// generated bundle id included. The short note covers the paths that never
// reach the app: a dry run and a host with no toolchain.
function completePackage(
  config: SafariBuildConfig,
  logger: BrowserLogger,
  mode: SafariPipelineMode,
  identityPrinted = false
): SafariPackageResult {
  if (mode === 'full' && config.bundleIdDerived && !identityPrinted) {
    logger.info?.(messages.safariDefaultBundleIdNote(config.bundleIdentifier))
  }

  return describePackage(config)
}

const BUNDLE_IDENTIFIER_SETTING = /PRODUCT_BUNDLE_IDENTIFIER = ("?)([^;"]+)\1;/g

const isExtensionTarget = (bundleId: string) => /\.Extension$/.test(bundleId)

// The app and extension identifier settings as the project spells them, so
// they can be put back letter for letter.
function readBundleIdentifiers(config: SafariBuildConfig): {
  app?: string
  extension?: string
} {
  const projFile = pbxprojPath(config)
  if (!fs.existsSync(projFile)) return {}

  const settings = [
    ...fs.readFileSync(projFile, 'utf8').matchAll(BUNDLE_IDENTIFIER_SETTING)
  ]

  return {
    app: settings.find((setting) => !isExtensionTarget(setting[2]))?.[0],
    extension: settings.find((setting) => isExtensionTarget(setting[2]))?.[0]
  }
}

function restoreBundleIdentifiers(
  config: SafariBuildConfig,
  before: {app?: string; extension?: string}
): void {
  const projFile = pbxprojPath(config)
  if (!fs.existsSync(projFile)) return

  const content = fs.readFileSync(projFile, 'utf8')
  const restored = content.replace(
    BUNDLE_IDENTIFIER_SETTING,
    (setting, _quote, bundleId) =>
      (isExtensionTarget(String(bundleId)) ? before.extension : before.app) ??
      setting
  )

  if (restored !== content) fs.writeFileSync(projFile, restored, 'utf8')
}

// The project file is rewritten on every package, not only after a
// conversion: a version bump alone leaves the project fingerprint as it was,
// and the number still has to reach the pbxproj for a hand archive in Xcode.
function stampProjectVersion(config: SafariBuildConfig): void {
  const projFile = pbxprojPath(config)
  if (!fs.existsSync(projFile)) return

  const content = fs.readFileSync(projFile, 'utf8')
  const aligned = alignStoreSettings(
    alignProjectVersion(content, config.appVersion, config.buildNumber),
    config
  )

  if (aligned !== content) fs.writeFileSync(projFile, aligned, 'utf8')
}

export function safariPreflightError(): string | null {
  const tc = detectSafariToolchain()
  if (!tc.platformOk) return messages.safariRequiresMacOS(process.platform)

  if (!tc.ok) {
    if (tc.needsFullXcode) return messages.safariXcodeRequired(tc.developerDir)

    return messages.safariToolchainMissing(
      !tc.converter ? 'safari-web-extension-converter' : 'xcodebuild'
    )
  }

  return null
}

export interface SafariBuildPreflight {
  severity: 'ok' | 'skip' | 'fatal'
  message?: string
}

// Build preflight: a non-macOS host skips packaging with a warning (bundle is
// still produced); a macOS host with broken Xcode stays fatal. dev stays strict.
export function safariBuildPreflight(): SafariBuildPreflight {
  const tc = detectSafariToolchain()

  if (!tc.platformOk) {
    return {
      severity: 'skip',
      message: messages.safariPackagingSkippedNonMac(process.platform)
    }
  }

  if (!tc.ok) {
    return {
      severity: 'fatal',
      message: tc.needsFullXcode
        ? messages.safariXcodeRequired(tc.developerDir)
        : messages.safariToolchainMissing(
            !tc.converter ? 'safari-web-extension-converter' : 'xcodebuild'
          )
    }
  }

  return {severity: 'ok'}
}

// Dev parity with the Chromium and Firefox launchers: the session has an
// identity (the appex the converter produced) and a ready moment (the watch
// loop resyncs per compile), so announce both. The appex id is the same
// needle confirmRegisteredWithSafari polls pluginkit for.
async function announceSafariDevSession(
  host: SafariPluginLike,
  config: SafariBuildConfig,
  appPath?: string
): Promise<void> {
  try {
    await printDevBannerOnce({
      browser: host.browser,
      outPath: config.extensionDir,
      getInfo: async () => ({
        extensionId: `${config.bundleIdentifier}.Extension`,
        name: config.appName
      }),
      binaryPath: appPath
    })

    humanLine(devServerReady('development', String(host.browser)))
  } catch {
    // The announcement must never fail the packaging pipeline.
  }
}

// Only a dev session lives long enough to hold a WebDriver session and end it
// on the way out, which is why build packaging never opens one.
interface HeldSession {
  session: SafariWebDriverSession | null
  reason?: string
}

async function holdWebDriverSession(
  tools: SafariPipelineTools,
  config: SafariBuildConfig,
  logger: BrowserLogger,
  startingUrl?: string,
  app: SafariApp = SYSTEM_SAFARI
): Promise<HeldSession> {
  const runId = readReadyRunId(config.extensionDir)
  stampReadyWebDriver(
    config.extensionDir,
    {unavailableReason: WEBDRIVER_SESSION_PENDING},
    runId
  )

  await closeSafariWebDriverSessions()

  const outcome = await openSafariWebDriverSession(tools, {
    browserName: app.pinned ? app.name : undefined
  })

  if (outcome.session) {
    const {port, sessionId} = outcome.session
    stampReadyWebDriver(config.extensionDir, {port, sessionId}, runId)
    logger.info?.(messages.safariWebDriverSession(port, sessionId))

    if (startingUrl) {
      const refused = await navigateSafariWebDriverSession(
        outcome.session,
        startingUrl
      )
      noteStartingUrl(config, logger, startingUrl, refused, runId)
    }

    return {session: outcome.session}
  }

  stampReadyWebDriver(
    config.extensionDir,
    {unavailableReason: outcome.reason},
    runId
  )

  logger.info?.(messages.safariWebDriverUnavailable(outcome.reason, app))

  if (startingUrl) {
    noteStartingUrl(
      config,
      logger,
      startingUrl,
      `Safari opens it in the automation window, and this run holds no WebDriver session (${outcome.reason})`,
      runId
    )
  }

  return {session: null, reason: outcome.reason}
}

function noteStartingUrl(
  config: SafariBuildConfig,
  logger: BrowserLogger,
  url: string,
  refused: string | null,
  runId?: string
) {
  stampReadyStartingUrl(
    config.extensionDir,
    refused ? {url, opened: false, reason: refused} : {url, opened: true},
    runId
  )

  if (refused) logger.warn?.(messages.safariStartingUrlNotOpened(url, refused))
  else logger.info?.(messages.safariStartingUrlOpened(url))
}

const requestWatchers = new Map<string, () => void>()

// One watcher per dev output: each request opens a new session the way the
// launch did, so ready.json names the new session or why there is none.
function answerWebDriverRequests(
  tools: SafariPipelineTools,
  config: SafariBuildConfig,
  logger: BrowserLogger,
  app: SafariApp = SYSTEM_SAFARI
): void {
  const requestPath = webdriverRequestPathFor(readyPathFor(config.extensionDir))

  stampReadyWebDriver(
    config.extensionDir,
    {requestPath},
    readReadyRunId(config.extensionDir)
  )

  if (requestWatchers.has(requestPath)) return

  requestWatchers.set(
    requestPath,
    watchWebDriverRequests(requestPath, async () => {
      await holdWebDriverSession(tools, config, logger, undefined, app)
    })
  )
}

export function stopWebDriverRequestWatchers(): void {
  for (const stop of requestWatchers.values()) stop()
  requestWatchers.clear()
}

// The converter can fail to read back the project it just wrote while other
// conversions run beside it, and the same conversion passes on the next try.
function failedOpeningOwnProject(
  converted: SafariToolResult,
  config: SafariBuildConfig
): boolean {
  return (
    converted.code === 70 &&
    converted.output.includes('Error opening project') &&
    fs.existsSync(path.dirname(xcodeProjectPath(config)))
  )
}

async function runSafariPipeline(
  compilation: CompilationLike,
  host: SafariPluginLike,
  logger: BrowserLogger,
  mode: SafariPipelineMode
): Promise<SafariPackageResult> {
  // The Safari --safari-binary names, or null when no app can be read there.
  const pinnedApp = host.safariBinary
    ? readPinnedSafariApp(host.safariBinary)
    : null
  const safariApp = pinnedApp || SYSTEM_SAFARI
  const tools = host.tools || createSafariTools(safariApp)
  const config = resolveSafariBuildConfig(compilation, host)
  const converterArgs = composeConverterArgs(config)
  const xcodebuildArgs = composeXcodebuildArgs(config)

  if (host.dryRun) {
    logSafariDryRun(
      `xcrun ${converterArgs.join(' ')}`,
      `xcodebuild ${xcodebuildArgs.join(' ')}`
    )

    return completePackage(config, logger, mode)
  }

  const toolchain = tools.detectToolchain()

  if (!toolchain.platformOk) {
    logger.warn?.(messages.safariRequiresMacOS(process.platform))

    return describePackage(config)
  }

  if (!toolchain.ok) {
    if (toolchain.needsFullXcode) {
      // macOS present, but only the Command Line Tools (or nothing) are active
      logger.error?.(messages.safariXcodeRequired(toolchain.developerDir))
    } else {
      // Xcode is active but a tool is unexpectedly missing (broken install)
      const missing = !toolchain.converter
        ? 'safari-web-extension-converter'
        : 'xcodebuild'
      logger.error?.(messages.safariToolchainMissing(missing))
    }

    return describePackage(config)
  }

  const projectExists = fs.existsSync(xcodeProjectPath(config))
  const needsConversion =
    !projectExists || host.forceRegenerate || isProjectStale(config)

  if (needsConversion) {
    if (projectExists) {
      logger.info?.(
        host.forceRegenerate
          ? messages.safariForcedRegeneration()
          : messages.safariProjectStale()
      )

      // Regeneration replaces the whole project, be loud about what does
      // and does not survive, BEFORE the converter overwrites it.
      logger.warn?.(
        messages.safariRegenerationDiscards([...PRESERVED_SETTINGS])
      )
    }

    // Preserve user-configured Xcode build settings (signing team, etc.)
    // so they survive the regeneration.
    const {saved, restore} = backupAndRestoreXcodeSettings(config)
    const identifiersBefore = readBundleIdentifiers(config)

    logger.info?.(messages.safariConverting(config.extensionDir))

    let converted = await tools.runConverter(converterArgs)

    // --force replaces whatever the first attempt left, as on any regeneration.
    if (failedOpeningOwnProject(converted, config)) {
      logger.warn?.(messages.safariConversionRetried())
      converted = await tools.runConverter(converterArgs)
    }

    if (!converted.ok) {
      const tail = toolOutputTail(converted.output)
      logger.error?.(
        messages.safariToolFailed(
          'safari-web-extension-converter',
          converted.code,
          tail
        )
      )

      // A converter can replace the project and then fail, so what the
      // project said before is put back for the next run to find.
      restoreBundleIdentifiers(config, identifiersBefore)
      restore()

      // Printed above with the tool's output: a caller that frames it again
      // prints the same failure twice.
      throw Object.assign(
        new Error(
          `safari-web-extension-converter failed (exit ${converted.code})\n${tail}`
        ),
        {code: CODES.E_SAFARI_TOOLCHAIN, printed: true}
      )
    }

    const warnings = converterWarnings(converted.output)

    if (warnings.length > 0) {
      logger.warn?.(messages.safariConverterWarnings(warnings))
    }

    // The converter derives the parent-app id from the app name, not
    // --bundle-identifier; align both targets or ValidateEmbeddedBinary fails.
    const projFile = pbxprojPath(config)

    if (fs.existsSync(projFile)) {
      fs.writeFileSync(
        projFile,
        alignBundleIdentifiers(
          fs.readFileSync(projFile, 'utf8'),
          config.bundleIdentifier
        ),
        'utf8'
      )
    }

    restore()

    if (config.appIcon) {
      const applied = await applyAppIcon(config, tools)

      if (applied.sets.length === 0) {
        logger.warn?.(messages.safariAppIconNoSet(config.projectLocation))
      } else {
        logger.info?.(
          messages.safariAppIconApplied(applied.source, applied.files)
        )
      }

      if (applied.pixels < APP_ICON_FULL_SIZE) {
        logger.warn?.(
          messages.safariAppIconSmall(
            applied.source,
            applied.pixels,
            APP_ICON_FULL_SIZE
          )
        )
      }
    } else {
      logger.info?.(
        manifestHasIcons(config)
          ? messages.safariAppIconFromManifest()
          : messages.safariAppIconMissing()
      )
    }

    const preservedKeys = Object.keys(saved)

    if (preservedKeys.length > 0) {
      logger.info?.(messages.safariSettingsPreserved(preservedKeys))
    }

    saveManifestFingerprint(config)
    logger.info?.(messages.safariConverted(config.projectLocation))
  } else if (mode === 'full') {
    // Dev resyncs run this on every save. The line says nothing new there, and
    // the first package already reported how the project was reused.
    logger.info?.(messages.safariSkippingConversion())
  }

  stampProjectVersion(config)

  const buildFingerprint = composeBuildFingerprint(config, xcodebuildArgs)
  const reuseBuild =
    !needsConversion && isBuildCurrent(config, buildFingerprint)
  let buildOutput = ''

  if (reuseBuild) {
    // Nothing xcodebuild reads changed, so the app on disk is this build. A
    // rebuild would re-sign it and Safari would reload the appex. Its storage
    // stays either way: Safari keys the store on the appex id with UNSIGNED in
    // the team slot, measured across ad-hoc rebuilds on Safari 27.0.
    if (mode === 'full') logger.info?.(messages.safariBuildUpToDate())
  } else {
    if (mode === 'full') {
      logger.info?.(messages.safariBuilding(macOsSchemeName(config)))
    }

    const built = await tools.runXcodebuild(xcodebuildArgs)

    if (!built.ok) {
      const tail = toolOutputTail(built.output)
      const missingTeam = noAccountForTeam(built.output)
      const cause = missingTeam
        ? messages.safariNoAccountForTeam(
            missingTeam,
            await listXcodeTeams(tools)
          )
        : undefined

      logger.error?.(
        messages.safariToolFailed('xcodebuild', built.code, tail, cause)
      )

      throw Object.assign(
        new Error(
          `xcodebuild failed (exit ${built.code})\n${cause ? `${cause}\n` : ''}${tail}`
        ),
        {code: CODES.E_SAFARI_TOOLCHAIN, printed: true}
      )
    }

    buildOutput = built.output
    saveBuildFingerprint(config, buildFingerprint)
  }

  const appPath = builtAppPath(config)

  // The setup line and the enabling automation go by the signature the app
  // carries, which is what Safari sees. The configuration only says what was
  // asked for, and the two part ways when Xcode has no account for the team.
  const signature = await readAppSignature(tools, appPath)
  const isSigned = signature.signed
  const previousSignature = readSignatureRecord(config)
  const requestedTeam = String(config.developmentTeam || '').trim()
  const noAccount = Boolean(noAccountForTeam(buildOutput))
  const signingNote: messages.SafariSigningNote = {
    team: signature.team,
    requestedTeam: requestedTeam || undefined,
    noAccount,
    knownTeams: !isSigned && requestedTeam ? await listXcodeTeams(tools) : []
  }

  if (!reuseBuild) {
    saveSignatureRecord(config, signature)

    if (
      previousSignature !== null &&
      previousSignature !== signatureKey(signature)
    ) {
      logger.info?.(
        messages.safariSigningChanged(
          config.appName,
          describeSignature(previousSignature),
          describeSignature(signatureKey(signature))
        )
      )
    }
  }

  // Resync mode (dev rebuilds): just report and stop, no reopen/re-guide.
  if (mode === 'resync') {
    if (!reuseBuild) logger.info?.(messages.safariRebuilt(config.appName))

    return describePackage(config)
  }

  logger.info?.(messages.safariBuilt(appPath))

  // What the build summary already records, said once to the person: the
  // signing facts are the ones codesign read off the app, never the request.
  logger.info?.(
    messages.safariAppIdentity({
      bundleId: config.bundleIdentifier,
      bundleIdDerived: config.bundleIdDerived,
      version: config.appVersion,
      buildNumber: config.buildNumber,
      signed: isSigned,
      team: signature.team,
      requestedTeam: requestedTeam || undefined,
      xcodeProjectPath: xcodeProjectPath(config)
    })
  )

  if (!config.open) {
    // Registration with macOS only happens once the app has been launched, so
    // polling pluginkit here would just warn spuriously. Point at the app.
    logger.info?.(messages.safariOpenHint(appPath, config.appName))

    if (host.announceDevReady) {
      await announceSafariDevSession(host, config, appPath)
    }

    return completePackage(config, logger, mode, true)
  }

  const target = fs.existsSync(appPath) ? appPath : xcodeProjectPath(config)

  logger.info?.(messages.safariOpening(target))

  const appsBefore = new Set(await tools.listAppPids(appPath))
  await tools.openApp(target)

  // Safari drops an ad-hoc row at quit, and opening an app that already runs
  // does not bring it back. Registering the appex again does.
  const appex = target === appPath ? appexPathFor(appPath) : null

  if (appex) await tools.pluginkitAdd(appex)

  // An ad-hoc row only appears once unsigned extensions are allowed, and the
  // printed steps turn that on after this point, so the session keeps asking.
  if (appex && host.announceDevReady && !isSigned) {
    keepRowRegistered(
      tools,
      appex,
      `${config.bundleIdentifier}.Extension`,
      host.rowWatchMs
    )
  }

  // Only a dev session is still around to quit the app it raised on the way
  // out. A build run exits at once and the app it opened is the deliverable.
  // Opening the Xcode project raises no app, so there is none to wait for.
  if (host.announceDevReady && target === appPath) {
    await rememberRaisedContainerApp(
      tools,
      appPath,
      appsBefore,
      host.raiseWaitMs
    )
  }

  // A regular Safari that is open holds the session request, so a dev run
  // asks the named Safari's driver first and opens it plainly without one.
  const raisedByDriver = Boolean(pinnedApp && host.announceDevReady)

  if (config.safariBinary) {
    logger[pinnedApp ? 'info' : 'warn']?.(
      pinnedApp
        ? messages.safariPinnedApp(pinnedApp)
        : messages.safariBinaryUnreadable(config.safariBinary)
    )

    if (!raisedByDriver) await tools.openSafari(config.safariBinary)
  }

  // Which app is actually on screen decides what a tool should attach to:
  // Safari itself when the caller pinned a Safari binary, otherwise the
  // container app the converter built, which is what a plain run raises.
  const raisedBundleId = config.safariBinary
    ? safariApp.bundleId
    : config.bundleIdentifier
  const browserPid = raisedByDriver
    ? null
    : await tools.resolvePid(raisedBundleId)

  // The identity and binary are known even when the pid lookup came back
  // empty, so the contract still names the appex a tool has to address.
  stampReadyBrowserLaunch(
    config.extensionDir,
    {
      browserPid: browserPid || undefined,
      binary: config.safariBinary || appPath,
      binaryProvenance: config.safariBinary ? 'pinned' : 'system',
      // `build` publishes this and `dev` did not, so the same project reported
      // its identity under one command and stayed silent under the other. It
      // is the only machine-readable name for the appex a tool has to address.
      extensionId: `${config.bundleIdentifier}.Extension`
    },
    readReadyRunId(config.extensionDir)
  )

  if (host.announceDevReady) {
    stampReadyWebDriver(
      config.extensionDir,
      {unavailableReason: WEBDRIVER_NOT_ASKED_YET},
      readReadyRunId(config.extensionDir)
    )
  }

  if (!browserPid && !raisedByDriver) {
    logger.warn?.(messages.safariPidUnresolved(config.appName))
  }

  // Once the session request is answered: the named Safari is up through
  // its driver, or it is opened the plain way, and its pid is stamped.
  const stampNamedSafari = async (held: HeldSession) => {
    if (!raisedByDriver || !config.safariBinary) return

    if (!held.session) await tools.openSafari(config.safariBinary)

    const pid = await tools.resolvePid(safariApp.bundleId)

    if (pid) {
      stampReadyBrowserLaunch(
        config.extensionDir,
        {browserPid: pid},
        readReadyRunId(config.extensionDir)
      )
    } else {
      logger.warn?.(messages.safariPidUnresolved(safariApp.name))
    }
  }

  if (!host.enableExtension) {
    logger.info?.(
      messages.safariNextSteps(
        config.appName,
        isSigned,
        signingNote,
        safariApp.name
      )
    )
  }

  const registration = await confirmRegisteredWithSafari(tools, config)

  if (registration.registered) {
    logger.info?.(messages.safariRegistered(config.appName))
  } else {
    logger.info?.(messages.safariNotYetRegistered(config.appName))
  }

  if (registration.earlierIds.length > 0) {
    logger.info?.(
      messages.safariEarlierBuildListed(
        config.appName,
        registration.earlierIds,
        `${config.bundleIdentifier}.Extension`
      )
    )
  }

  const runId = readReadyRunId(config.extensionDir)

  // Safari 27 never answers a session request while a regular Safari is open,
  // and the enable step opens one. So the session comes first and the switch
  // is turned on inside the Safari that session raised.
  const early =
    host.enableExtension && host.announceDevReady
      ? await holdWebDriverSession(tools, config, logger, undefined, safariApp)
      : null

  if (early) await stampNamedSafari(early)

  if (host.enableExtension) {
    const outcome = await enableThroughSafariUi(
      host,
      config,
      appPath,
      logger,
      signature.team,
      tools,
      registration.earlierIds,
      Boolean(early?.session),
      safariApp
    )

    stampReadySafariEnable(config.extensionDir, outcome.stamp, runId)

    if (early?.session && outcome.accessible !== false) {
      try {
        await closeSafariSettings(
          host.uiTools || createSafariUiTools(safariApp)
        )
      } catch {
        // Settings left open does not end the session this run already holds
      }
    }

    if (!outcome.enabled) {
      logger.info?.(
        messages.safariNextSteps(
          config.appName,
          isSigned,
          signingNote,
          safariApp.name
        )
      )
    }
  } else {
    stampReadySafariEnable(
      config.extensionDir,
      {
        ...enableStampFor(
          config,
          String(signature.team || '').trim() || UNSIGNED,
          registration.earlierIds
        ),
        reason:
          'pass --enable-extension to let Extension.js turn the switch on, or finish the steps printed above'
      },
      runId
    )
  }

  if (host.announceDevReady) {
    if (!early) {
      await stampNamedSafari(
        await holdWebDriverSession(
          tools,
          config,
          logger,
          host.startingUrl,
          safariApp
        )
      )
    } else if (host.startingUrl) {
      // The page is opened after the switch, so the extension is on for it.
      noteStartingUrl(
        config,
        logger,
        host.startingUrl,
        early.session
          ? await navigateSafariWebDriverSession(
              early.session,
              host.startingUrl
            )
          : `Safari opens it in the automation window, and this run holds no WebDriver session (${early.reason})`,
        runId
      )
    }

    answerWebDriverRequests(tools, config, logger, safariApp)
    await announceSafariDevSession(host, config, appPath)
  }

  return completePackage(config, logger, mode, true)
}

export async function packageSafariExtension(
  host: SafariPluginLike,
  outputPath: string,
  logger?: BrowserLogger,
  mode: SafariPipelineMode = 'full'
): Promise<SafariPackageResult> {
  const compilation = {
    options: {output: {path: outputPath}},
    outputOptions: {path: outputPath}
  } as unknown as CompilationLike

  return await runSafariPipeline(
    compilation,
    host,
    logger || fallbackLogger(),
    mode
  )
}
