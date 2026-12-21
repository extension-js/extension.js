// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as path from 'node:path'
import type {Readable, Writable} from 'node:stream'
import {
  CODES,
  humanError,
  humanLine,
  humanWarn,
  isCardKeyClaimed,
  isDebug
} from '../../../helpers/messaging'
import {
  printDevBannerOnce,
  printProdBannerOnce
} from '../../browsers-lib/banner'
import {loadsExtensionsOverCdpOnly} from '../../browsers-lib/browser-family'
import {holdFirstPage} from '../../browsers-lib/built-boot-registrations'
import {
  companionFolderLabel,
  companionPathsForCdpLoad,
  isDevtoolsCompanionPath
} from '../../browsers-lib/companion-session'
import {resolvePortForInstance} from '../../browsers-lib/instance-registry'
import {repeatsManifestV2Refusal} from '../../browsers-lib/manifest-refusal'
import * as messages from '../../browsers-lib/messages'
import {manifestDeclaresNewtabOverride} from '../../browsers-lib/newtab-override'
import {looksOfficialChromeBinaryPath} from '../../browsers-lib/official-chrome'
import {
  clearReadyCdpPort,
  describeLaunchFailure,
  stampReadyCdpFault,
  stampReadyCdpPort,
  stampReadyCompanionsNotLoaded,
  stampReadyDevBrowserPreference,
  stampReadyExtensionLoadRefused
} from '../../browsers-lib/ready-stamp'
import {resolveStartingUrl} from '../../browsers-lib/runtime-options'
import {
  deriveDebugPortWithInstance,
  launchIsHeadless
} from '../../browsers-lib/shared-utils'
import type {CompilationLike} from '../../browsers-types'
import {
  CDPExtensionController,
  devtoolsCompanionWelcomeUrl
} from '../cdp/cdp-extension-controller'
import {codedError, declaredCode} from '../cdp/coded-error'
import {targetIdsOnDebugPort} from '../cdp/debug-port-owner'
import {developerModeFlipIsSafe} from '../cdp/ensure-developer-mode'
import {
  startupPreferenceIsDue,
  startupPreferenceUnavailable
} from '../cdp/ensure-startup-new-tab'
import type {ChromiumPluginRuntime} from '../chromium-types'
import {getExtensionOutputPath} from './extension-output-path'

// What the launch flags say about the session: which dist is the guest, which
// port the browser debugs on, and which profile it runs.
function readLaunchTargets(
  compilation: CompilationLike | undefined,
  plugin: ChromiumPluginRuntime,
  chromiumArgs: string[]
) {
  const loadExtensionFlag = chromiumArgs.find((flag: string) =>
    flag.startsWith('--load-extension=')
  )
  const extensionOutputPath = getExtensionOutputPath(
    compilation,
    loadExtensionFlag
  )
  const extensionPaths = loadExtensionFlag
    ? loadExtensionFlag
        .replace('--load-extension=', '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : []

  const selectedExtensionPaths =
    extensionOutputPath && extensionOutputPath.length > 0
      ? [extensionOutputPath]
      : extensionPaths
  const companionPath = extensionPaths.find(isDevtoolsCompanionPath)

  const remoteDebugPortFlag = chromiumArgs.find((flag: string) =>
    flag.startsWith('--remote-debugging-port=')
  )

  // The launch may have claimed a port beside the derived one, and recorded
  // it for this instance, so that record wins over the derivation.
  const derivedPort = deriveDebugPortWithInstance(
    plugin.port as number | string,
    plugin.instanceId
  )
  const chromeRemoteDebugPort = remoteDebugPortFlag
    ? parseInt(remoteDebugPortFlag.split('=')[1], 10)
    : (resolvePortForInstance(plugin.instanceId, 'cdp', derivedPort) ??
      derivedPort)

  const userDataDirFlag = chromiumArgs.find((flag: string) =>
    flag.startsWith('--user-data-dir=')
  )
  const userDataDir = userDataDirFlag
    ? userDataDirFlag.replace('--user-data-dir=', '').replace(/^"|"$/g, '')
    : ''

  return {
    debugPortRequested: Boolean(remoteDebugPortFlag),
    extensionOutputPath,
    extensionPaths,
    selectedExtensionPaths,
    companionPath,
    chromeRemoteDebugPort,
    userDataDir
  }
}

// Report a guest the browser threw away on every surface: stdout, logs and a
// non-ready contract. A run-only launch ends on it and prints its own block.
function reportGuestLoadRefused(
  plugin: ChromiumPluginRuntime,
  extensionOutputPath: string,
  refusedPath: string,
  reason: string,
  runOnly = false
) {
  if (
    !runOnly &&
    !repeatsManifestV2Refusal(plugin.manifestV2RefusalSaid, reason)
  ) {
    humanError(messages.chromiumExtensionLoadRefused(refusedPath, reason))
  }

  plugin.heldRefusalPredictions?.browserRefused()

  plugin.logSink?.({
    level: 'error',
    text: `extension_load_refused: ${refusedPath}${
      reason ? ` - ${reason}` : ''
    }`,
    source: 'browser'
  })

  stampReadyExtensionLoadRefused(
    extensionOutputPath,
    reason,
    plugin.launchRunId
  )

  plugin.extensionLoadRefused = reason
}

// A run-only session gets the one answer a dev session gets before anything
// else: did the browser take the guest. No reload wiring, banners or tabs.
// The launch argv opened about:blank, so the starting page loads once the
// guest is installed and its document_start content scripts can reach it.
async function openStartingUrlAfterLoad(
  plugin: ChromiumPluginRuntime,
  controller: CDPExtensionController
): Promise<void> {
  const startingUrl = resolveStartingUrl(plugin)
  if (!startingUrl) return

  const hold = await holdFirstPage(plugin, startingUrl, () =>
    controller.openBackgroundSession()
  )

  try {
    await controller.openStartingUrl(startingUrl, {
      beforeNavigate: hold.beforeNavigate
    })
  } catch {
    // best-effort only, never block launch on the starting page
  }

  // Not awaited: the launch is done, and the watch ends by itself.
  void hold.pageOpened().catch(() => {})
}

// Branded Chrome ignores --load-extension like the CDP only forks do, so
// the guest and the companions all reach it over the debugging channel.
function dropsCommandLineExtensions(plugin: ChromiumPluginRuntime): boolean {
  return (
    loadsExtensionsOverCdpOnly(plugin.browser) ||
    looksOfficialChromeBinaryPath(String(plugin.binaryPath || ''))
  )
}

function launchTabKeepsWarningBar(
  plugin: ChromiumPluginRuntime,
  chromiumArgs: string[]
): boolean {
  if (resolveStartingUrl(plugin)) return false
  if (launchIsHeadless(chromiumArgs)) return false

  if (!looksOfficialChromeBinaryPath(String(plugin.binaryPath || ''))) {
    return false
  }

  return chromiumArgs.some(
    (flag) =>
      flag.startsWith('--disable-blink-features=') &&
      flag.includes('AutomationControlled')
  )
}

// The record names the port only once the browser on the pipe is seen
// answering on it, so a port another browser took is never handed out.
async function publishDebugPort(
  plugin: ChromiumPluginRuntime,
  controller: CDPExtensionController,
  extensionOutputPath: string,
  port: number,
  requested: boolean
): Promise<void> {
  const owner = requested
    ? ((await controller.debugPortOwner?.()) ?? 'unknown')
    : 'unknown'

  if (owner === 'another-browser' || owner === 'closed') {
    clearReadyCdpPort(extensionOutputPath, plugin.launchRunId)

    // A browser that exited closed its port too, and its exit said so.
    if (owner === 'closed' && plugin.browserGone?.()) return

    humanWarn(messages.chromiumDebugPortNotOurs(port, owner))

    return
  }

  stampReadyCdpPort(extensionOutputPath, port, plugin.launchRunId)
}

// A session whose own wire never came up still names the port this launch
// claimed and passed, once something answers there, as a run-only one does.
async function publishDebugPortWithoutWire(
  plugin: ChromiumPluginRuntime,
  extensionOutputPath: string,
  port: number,
  requested: boolean
): Promise<void> {
  if (!requested) return

  try {
    if ((await targetIdsOnDebugPort(port)) === null) return

    stampReadyCdpPort(extensionOutputPath, port, plugin.launchRunId)
  } catch {
    // best-effort only, the wire fault is what the caller reports
  }
}

// The companions only reach a browser that ignores --load-extension over
// CDP, after the guest so the welcome page finds the extension it names.
async function loadCompanionsOverCdp(
  plugin: ChromiumPluginRuntime,
  controller: CDPExtensionController,
  extensionPaths: string[],
  extensionOutputPath: string,
  projectPath?: string
): Promise<void> {
  if (!dropsCommandLineExtensions(plugin)) return

  try {
    const results = await controller.loadCompanions(
      companionPathsForCdpLoad(extensionPaths, extensionOutputPath, {
        keepTheme: !loadsExtensionsOverCdpOnly(plugin.browser)
      })
    )

    if (isDebug()) {
      for (const {path: loadedPath, outcome} of results) {
        humanLine(
          `[CDP] companion ${loadedPath}: ${outcome.status}${
            outcome.status === 'refused' ? ` (${outcome.reason})` : ''
          }`
        )
      }
    }

    const notLoaded = results
      .filter(({outcome}) => outcome.status !== 'loaded')
      .map((result) => result.path)

    if (notLoaded.length > 0) {
      stampReadyCompanionsNotLoaded(
        extensionOutputPath,
        notLoaded,
        plugin.launchRunId
      )
    }

    // The browser's own sentence names what is wrong with that one folder.
    for (const {path: refusedPath, outcome} of results) {
      if (outcome.status !== 'refused') continue

      humanWarn(
        messages.companionRefused(
          plugin.browser,
          companionFolderLabel(projectPath, refusedPath),
          outcome.reason
        )
      )
    }

    const unanswered = results
      .filter(({outcome}) => outcome.status === 'unknown')
      .map((result) => result.path)

    if (unanswered.length > 0) {
      humanWarn(messages.companionsNotLoaded(plugin.browser, unanswered))
    }
  } catch {
    // best-effort only, the guest is loaded and the session still works
  }
}

export async function verifyGuestLoadAfterLaunch(
  compilation: CompilationLike | undefined,
  plugin: ChromiumPluginRuntime,
  chromiumArgs: string[],
  pipeStreams?: {input: Readable; output: Writable}
): Promise<'loaded' | 'refused' | 'unknown'> {
  const {
    extensionOutputPath,
    extensionPaths,
    selectedExtensionPaths,
    companionPath,
    chromeRemoteDebugPort,
    debugPortRequested,
    userDataDir
  } = readLaunchTargets(compilation, plugin, chromiumArgs)

  const cdpExtensionController = new CDPExtensionController({
    outPath: extensionOutputPath,
    browser: plugin.browser,
    cdpPort: chromeRemoteDebugPort,
    profilePath: userDataDir || undefined,
    extensionPaths: selectedExtensionPaths,
    companionPath,
    dropsCommandLineExtensions: dropsCommandLineExtensions(plugin),
    pipeIn: pipeStreams?.input,
    pipeOut: pipeStreams?.output,
    logSink: plugin.logSink,
    runId: plugin.launchRunId
  })

  await cdpExtensionController.connect()

  // Held for the life of the session: closing the pipe tells Chromium to quit.
  plugin.cdpController = cdpExtensionController

  await publishDebugPort(
    plugin,
    cdpExtensionController,
    extensionOutputPath,
    chromeRemoteDebugPort,
    debugPortRequested
  )

  await cdpExtensionController.removeEarlierCopies?.()

  const loadOutcome =
    (await cdpExtensionController.verifyGuestLoaded?.()) ??
    ({status: 'unknown'} as const)
  const guestPath = extensionOutputPath || selectedExtensionPaths[0] || ''

  if (loadOutcome.status === 'loaded') {
    plugin.heldRefusalPredictions?.browserLoaded()
  }

  if (loadOutcome.status === 'unknown' && loadOutcome.unsupported) {
    humanWarn(messages.chromiumExtensionLoadUnconfirmed(guestPath))
  }

  if (loadOutcome.status === 'refused') {
    reportGuestLoadRefused(
      plugin,
      extensionOutputPath,
      guestPath,
      loadOutcome.reason,
      true
    )

    return 'refused'
  }

  // The caller ends this run unless the guest loaded, so no page is opened.
  if (plugin.loadRefusalEndsRun && loadOutcome.status !== 'loaded') {
    return loadOutcome.status
  }

  await loadCompanionsOverCdp(
    plugin,
    cdpExtensionController,
    extensionPaths,
    extensionOutputPath,
    compilation?.options?.context
  )

  await openStartingUrlAfterLoad(plugin, cdpExtensionController)

  return loadOutcome.status
}

export async function setupCdpAfterLaunch(
  compilation: CompilationLike | undefined,
  plugin: ChromiumPluginRuntime,
  chromiumArgs: string[],
  pipeStreams?: {input: Readable; output: Writable}
): Promise<void> {
  const {
    extensionOutputPath,
    extensionPaths,
    selectedExtensionPaths,
    companionPath,
    chromeRemoteDebugPort,
    debugPortRequested,
    userDataDir
  } = readLaunchTargets(compilation, plugin, chromiumArgs)

  // The identity card carries the profile row now. The standalone line only
  // survives where this launch cannot show the card: the pair's key is already
  // claimed (start prints build's card first) or no output path exists to
  // resolve a card against.
  const profileOnCard =
    Boolean(extensionOutputPath) &&
    !isCardKeyClaimed(`${plugin.browser}::${path.resolve(extensionOutputPath)}`)

  if (isDebug()) {
    if (userDataDir && !profileOnCard) {
      humanLine(messages.devChromeProfilePath(userDataDir))
    }

    humanLine(
      messages.devChromiumDebugPort(
        chromeRemoteDebugPort,
        chromeRemoteDebugPort
      )
    )
  }

  const cdpExtensionController = new CDPExtensionController({
    outPath: extensionOutputPath,
    browser: plugin.browser,
    cdpPort: chromeRemoteDebugPort,
    profilePath: userDataDir || undefined,
    extensionPaths: selectedExtensionPaths,
    companionPath,
    dropsCommandLineExtensions: dropsCommandLineExtensions(plugin),
    pipeIn: pipeStreams?.input,
    pipeOut: pipeStreams?.output,
    logSink: plugin.logSink,
    runId: plugin.launchRunId
  })

  // connectToChromeCdp already performs bounded startup retries internally.
  // Avoid layering another retry loop here, which can make startup feel hung.
  try {
    await cdpExtensionController.connect()
  } catch (error) {
    await publishDebugPortWithoutWire(
      plugin,
      extensionOutputPath,
      chromeRemoteDebugPort,
      debugPortRequested
    )

    throw error
  }

  if (isDebug()) {
    humanLine(messages.cdpClientConnected('127.0.0.1', chromeRemoteDebugPort))
  }

  // Without it the extensions page hides the unpacked controls a developer
  // came for, and Chrome turns a reloaded unpacked extension off. The live
  // page is asked every time: the profile's file can say on while the pref
  // the browser loaded is off.
  if (userDataDir && developerModeFlipIsSafe(chromiumArgs)) {
    const developerMode = await cdpExtensionController.ensureDeveloperMode()

    if (isDebug()) {
      humanLine(`[CDP] developer mode: ${developerMode}`)
    }
  }

  await publishDebugPort(
    plugin,
    cdpExtensionController,
    extensionOutputPath,
    chromeRemoteDebugPort,
    debugPortRequested
  )

  await cdpExtensionController.removeEarlierCopies?.({devOutput: true})

  // Ask the browser whether the guest actually loaded BEFORE any banner: the
  // banner's id falls back to a path hash, so it prints happily for an
  // extension the browser threw away.
  const loadOutcome =
    (await cdpExtensionController.verifyGuestLoaded?.()) ??
    ({status: 'unknown'} as const)

  if (loadOutcome.status === 'loaded') {
    plugin.heldRefusalPredictions?.browserLoaded()
  }

  if (loadOutcome.status === 'unknown' && loadOutcome.unsupported) {
    const unconfirmedPath =
      extensionOutputPath || selectedExtensionPaths[0] || ''
    humanWarn(messages.chromiumExtensionLoadUnconfirmed(unconfirmedPath))
    plugin.logSink?.({
      level: 'warn',
      text: `extension_load_unconfirmed: ${unconfirmedPath}`,
      source: 'browser'
    })
  }

  if (loadOutcome.status === 'refused') {
    const refusedPath = extensionOutputPath || selectedExtensionPaths[0] || ''
    reportGuestLoadRefused(
      plugin,
      extensionOutputPath,
      refusedPath,
      loadOutcome.reason
    )

    // The refusal withholds the card, so the profile line keeps the
    // information until the recovery banner can carry it.
    if (isDebug() && userDataDir && profileOnCard) {
      humanLine(messages.devChromeProfilePath(userDataDir))
    }

    // No banner and no Extension ID: there is nothing in the browser to name.
    // The refusal flag withholds the launch path's "ready for development" claim.
    plugin.cdpController = cdpExtensionController

    // Bind the banner the refusal just withheld, so a later compile that gets
    // the dist accepted can finally name the guest the browser is running.
    plugin.printBannerOnRecovery = async () => {
      await printDevBannerOnce({
        outPath: extensionOutputPath,
        browser: plugin.browser,
        hostPort: {host: '127.0.0.1', port: chromeRemoteDebugPort},
        getInfo: async () => cdpExtensionController.getInfoBestEffort(),
        browserVersionLine: plugin.browserVersionLine,
        profilePath: userDataDir || undefined,
        binaryPath: plugin.binaryPath,
        binaryProvenance: plugin.binaryProvenance,
        binaryPinnedBy: plugin.binaryPinnedBy
      })
    }

    return
  }

  const mode = (compilation?.options?.mode || 'development') as string
  let earlyBannerPrinted = false

  // Fast path: print banner from manifest/fallback data before CDP handshake.
  // If no extension ID can be derived yet, later passes still print it.
  if (mode === 'development') {
    try {
      earlyBannerPrinted = await printDevBannerOnce({
        outPath: extensionOutputPath,
        browser: plugin.browser,
        hostPort: {host: '127.0.0.1', port: chromeRemoteDebugPort},
        getInfo: async () => null,
        browserVersionLine: plugin.browserVersionLine,
        profilePath: userDataDir || undefined,
        binaryPath: plugin.binaryPath,
        binaryProvenance: plugin.binaryProvenance,
        binaryPinnedBy: plugin.binaryPinnedBy
      })
    } catch {
      // best-effort only
    }
  }

  if (mode === 'development') {
    try {
      earlyBannerPrinted = await printDevBannerOnce({
        outPath: extensionOutputPath,
        browser: plugin.browser,
        hostPort: {host: '127.0.0.1', port: chromeRemoteDebugPort},
        getInfo: async () => cdpExtensionController.getInfoBestEffort(),
        browserVersionLine: plugin.browserVersionLine,
        profilePath: userDataDir || undefined,
        binaryPath: plugin.binaryPath,
        binaryProvenance: plugin.binaryProvenance,
        binaryPinnedBy: plugin.binaryPinnedBy
      })
    } catch {
      // best-effort only
    }
  }

  let extensionControllerInfo: {
    extensionId: string
    name?: string
    version?: string
  } | null = null

  let ensureLoadedTimer: ReturnType<typeof setTimeout> | undefined

  try {
    const ensureLoadedTimeoutMs = 10000
    extensionControllerInfo = await Promise.race([
      cdpExtensionController.ensureLoaded(),
      new Promise<never>((_, reject) => {
        ensureLoadedTimer = setTimeout(
          () =>
            reject(
              codedError(
                CODES.E_CDP_TIMEOUT,
                `ensureLoaded timeout (${ensureLoadedTimeoutMs}ms)`
              )
            ),
          ensureLoadedTimeoutMs
        )
      })
    ]).finally(() => {
      // A load that answered leaves no timer to hold the process ten seconds.
      clearTimeout(ensureLoadedTimer)
    })
  } catch (error) {
    const code = declaredCode(error)

    if (code) {
      stampReadyCdpFault(
        extensionOutputPath,
        code,
        describeLaunchFailure(error),
        plugin.launchRunId
      )
    }

    if (isDebug()) {
      humanWarn(
        `[CDP] ensureLoaded failed: ${String(
          (error as Error)?.message || error
        )}`
      )
    }
  }

  try {
    if (mode === 'development') {
      if (!earlyBannerPrinted) {
        const bannerPrinted = await printDevBannerOnce({
          outPath: extensionOutputPath,
          browser: plugin.browser,
          hostPort: {host: '127.0.0.1', port: chromeRemoteDebugPort},
          getInfo: async () => extensionControllerInfo,
          browserVersionLine: plugin.browserVersionLine,
          profilePath: userDataDir || undefined,
          binaryPath: plugin.binaryPath,
          binaryProvenance: plugin.binaryProvenance,
          binaryPinnedBy: plugin.binaryPinnedBy
        })

        if (!bannerPrinted) {
          await printDevBannerOnce({
            outPath: extensionOutputPath,
            browser: plugin.browser,
            hostPort: {host: '127.0.0.1', port: chromeRemoteDebugPort},
            getInfo: async () => cdpExtensionController.getInfoBestEffort(),
            browserVersionLine: plugin.browserVersionLine,
            profilePath: userDataDir || undefined,
            binaryPath: plugin.binaryPath,
            binaryProvenance: plugin.binaryProvenance,
            binaryPinnedBy: plugin.binaryPinnedBy
          })
        }
      }
    } else if (mode === 'production') {
      const runtime = extensionControllerInfo
        ? {
            extensionId: extensionControllerInfo.extensionId,
            name: extensionControllerInfo.name,
            version: extensionControllerInfo.version
          }
        : undefined
      await printProdBannerOnce({
        browser: plugin.browser,
        outPath: extensionOutputPath,
        browserVersionLine: plugin.browserVersionLine,
        runtime,
        profilePath: userDataDir || undefined,
        binaryPath: plugin.binaryPath,
        binaryProvenance: plugin.binaryProvenance,
        binaryPinnedBy: plugin.binaryPinnedBy
      })
    }
  } catch (bannerErr) {
    if (isDebug()) {
      humanWarn(messages.bestEffortBannerPrintFailed(String(bannerErr)))
    }

    // Fallback: even if CDP/rich info fails, try to print a manifest-based
    // production summary so users still see a banner.
    try {
      const mode = (compilation?.options?.mode || 'development') as string

      if (mode === 'production') {
        await printProdBannerOnce({
          browser: plugin.browser,
          outPath: extensionOutputPath,
          browserVersionLine: plugin.browserVersionLine,
          profilePath: userDataDir || undefined,
          binaryPath: plugin.binaryPath,
          binaryProvenance: plugin.binaryProvenance,
          binaryPinnedBy: plugin.binaryPinnedBy
        })
      }
    } catch {
      // best-effort only
    }
  }

  // Branded Chrome pins a navigator.webdriver warning bar to its launch tab,
  // so a fresh tab takes its place before the companion picks one to swap.
  try {
    if (launchTabKeepsWarningBar(plugin, chromiumArgs)) {
      await cdpExtensionController.replaceLaunchNewTab()
    }
  } catch {
    // best-effort only, the bar stays and the session still works
  }

  await loadCompanionsOverCdp(
    plugin,
    cdpExtensionController,
    extensionPaths,
    extensionOutputPath,
    compilation?.options?.context
  )

  await openStartingUrlAfterLoad(plugin, cdpExtensionController)

  // A profile that outlives the session would reopen this run's pages on its
  // next launch, before the extension is there to run on them.
  try {
    if (startupPreferenceIsDue(chromiumArgs)) {
      const startup = await cdpExtensionController.ensureStartupNewTab()

      // The card said the write was coming, so a refusal corrects the record.
      if (startup !== 'set') {
        stampReadyDevBrowserPreference(
          extensionOutputPath,
          startupPreferenceUnavailable(),
          plugin.launchRunId
        )
      }

      if (isDebug()) {
        humanLine(`[CDP] new tab on startup: ${startup}`)
      }
    }
  } catch {
    // best-effort only, the session itself is unaffected
  }

  // The launch tab predates extension registration, so it shows the default new
  // tab; open a fresh tab onto the newtab override. Skipped for startingUrl/--no-open.
  try {
    if (
      extensionControllerInfo &&
      !plugin.startingUrl &&
      !plugin.noOpen &&
      manifestDeclaresNewtabOverride(extensionOutputPath)
    ) {
      await cdpExtensionController.openTab('chrome://newtab/')
    }
  } catch {
    // best-effort only, never block launch on the courtesy tab
  }

  // Only a headless launch reaches this, and only one whose own target list
  // says it has no page, so a session that kept its page is untouched.
  if (
    extensionControllerInfo &&
    !plugin.noOpen &&
    launchIsHeadless(chromiumArgs)
  ) {
    const pageUrl =
      plugin.startingUrl ||
      (companionPath
        ? devtoolsCompanionWelcomeUrl(companionPath)
        : 'about:blank')

    // A broken wire is not a teardown verdict, so it answers unavailable and
    // the refusal below keeps naming only what the target list actually said.
    const outcome = await cdpExtensionController
      .ensurePageTarget(pageUrl)
      .catch(() => 'unavailable' as const)

    if (outcome === 'created' && isDebug()) {
      humanLine(messages.chromiumHeadlessPageTargetRecreated(plugin.browser))
    }

    if (outcome === 'refused') {
      humanWarn(messages.chromiumHeadlessNoPageTarget(plugin.browser))
    }
  }

  // A fork's own onboarding tab (Vivaldi's signup wizard) is repointed at the
  // companion welcome page, or at a blank page when the user asked for no
  // tab or no companion is loaded, before the --no-open sweep below runs.
  try {
    if (extensionControllerInfo) {
      await cdpExtensionController.replaceForkFirstRunTabs(
        plugin.browser,
        plugin.noOpen || !companionPath
          ? 'about:blank'
          : devtoolsCompanionWelcomeUrl(companionPath)
      )
    }
  } catch {
    // best-effort only
  }

  // The companion opens its welcome page on a first run and the launch tab
  // lands on chrome://extensions, neither of which honors --no-open.
  try {
    if (plugin.noOpen) {
      await cdpExtensionController.closeSelfOpenedTabs()
    }
  } catch {
    // Ignore
  }

  plugin.cdpController = cdpExtensionController
}
