// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {
  CODES,
  hasChannelPrefix,
  humanError,
  humanLine,
  humanWarn,
  isDebug
} from '../../../../helpers/messaging'
import type {BackgroundSession} from '../../../browsers-lib/built-boot-registrations'
import {companionFolderLabel} from '../../../browsers-lib/companion-session'
import {
  RDP_MAX_RETRIES,
  RDP_RETRY_INTERVAL_MS
} from '../../../browsers-lib/constants'
import {resolvePortForInstance} from '../../../browsers-lib/instance-registry'
import * as messages from '../../../browsers-lib/messages'
import {pinnedBinaryExitNote} from '../../../browsers-lib/pinned-binary'
import {launchFailureCode} from '../../../browsers-lib/ready-stamp'
import {toExtensionLoadList} from '../../../browsers-lib/runtime-options'
import {deriveDebugPortWithInstance} from '../../../browsers-lib/shared-utils'
import type {
  CompilationLike,
  ExtensionLoadRetryResult,
  PluginInterface
} from '../../../browsers-types'
import {waitForStableExtensionOutput} from '../../../run-chromium/manifest-readiness'
import {
  evaluateInConsole,
  installedBackgroundPagePath,
  watchExtensionDocument
} from '../evaluate-extension-document'
import {
  classifyAddonInstallFailure,
  computeCandidateAddonPaths,
  getAddonsActorWithRetry,
  installTemporaryAddon,
  waitForManagerWelcome
} from './addons-install'
import {printRunningInDevelopmentSummary} from './firefox-utils'
import {attachConsoleListeners, subscribeUnifiedLogging} from './logging'
import {openManagerNewTab, openManagerTabAt} from './manager-tab'
import {isErrorWithCode, requestErrorToMessage} from './message-utils'
import {MessagingClient} from './messaging-client'
import {deriveMozExtensionId, readExtensionBaseUrl} from './moz-id'
import {openStartingUrlAfterBackground} from './starting-url'

const MAX_RETRIES = RDP_MAX_RETRIES
const RETRY_INTERVAL = RDP_RETRY_INTERVAL_MS
const RETRY_LOG_EVERY_N_ATTEMPTS = 10

// A first page waits on these, so they are shorter than an eval command's.
const BACKGROUND_DOCUMENT_WAIT_MS = 2000
const BACKGROUND_RESULT_POLL_MS = 10

// Per process, which is one session: every install attempt reads it.
const companionRefusalsSaid = new Set<string>()

export class RemoteFirefox {
  private readonly options: PluginInterface & {
    browserVersionLine?: string
    // The already-resolved RDP port the browser launched on; used verbatim.
    // Deriving from it would double-apply the offset. See resolveRdpPort.
    resolvedRdpPort?: number
    launchProfilePath?: string
    launchBinaryPath?: string
    launchBinaryProvenance?: 'managed' | 'pinned' | 'system' | 'snapshot'
    launchBinaryPinnedBy?: string
    isBrowserGone?: () => boolean
  }
  private client: MessagingClient | null = null
  private loggingAttached = false
  private cachedAddonsActor: string | undefined
  private lastInstalledAddonPath: string | undefined
  private derivedExtensionId: string | undefined
  private extensionBaseUrl: string | undefined
  private addonInstallRefusalReason: string | undefined
  private companionsRefused: Array<{path: string; reason: string}> = []
  private lastPrintedConnectError: string | undefined

  // Gecko's own words for why it threw the add-on out, or null when the
  // install never got an answer. Read by the launcher after a failed install.
  public getAddonInstallRefusalReason(): string | null {
    return this.addonInstallRefusalReason || null
  }

  // The companions Gecko threw out on the last install. The session went on
  // without them, so the launcher takes them off the list of what is loaded.
  public getCompanionsRefused(): Array<{path: string; reason: string}> {
    return [...this.companionsRefused]
  }

  // The id Firefox reported for the installed user add-on, the same one the
  // boot card prints. Read by the launcher to stamp the ready contract.
  public getDerivedExtensionId(): string | undefined {
    return this.derivedExtensionId
  }

  // The moz-extension:// address Firefox serves the installed add-on from,
  // which the launcher stamps on the ready contract beside the id.
  public getExtensionBaseUrl(): string | undefined {
    return this.extensionBaseUrl
  }

  private selectPrimaryAddonPath(
    compilation: CompilationLike,
    candidateAddonPaths: string[]
  ): string | undefined {
    const normalizedOutputPath = String(
      compilation?.options?.output?.path || ''
    ).replace(/\\/g, '/')

    if (normalizedOutputPath) {
      const matchingAddonPath = candidateAddonPaths.find(
        (candidateAddonPath) =>
          String(candidateAddonPath || '').replace(/\\/g, '/') ===
          normalizedOutputPath
      )
      if (matchingAddonPath) return matchingAddonPath
    }

    return candidateAddonPaths[candidateAddonPaths.length - 1]
  }

  constructor(
    configOptions: PluginInterface & {
      browserVersionLine?: string
      resolvedRdpPort?: number
      launchProfilePath?: string
      launchBinaryPath?: string
      launchBinaryProvenance?: 'managed' | 'pinned' | 'system' | 'snapshot'
      launchBinaryPinnedBy?: string
      isBrowserGone?: () => boolean
    }
  ) {
    this.options = configOptions
  }

  private resolveRdpPort(compilation?: CompilationLike): number {
    const instanceId = this.options?.instanceId
    // A concrete launch port wins outright and must NOT be re-derived: deriving
    // folds the per-instance offset in a SECOND time and dials a dead port.
    const resolvedRdpPort = this.options?.resolvedRdpPort

    if (typeof resolvedRdpPort === 'number' && resolvedRdpPort > 0) {
      const pinned = resolvePortForInstance(instanceId, 'rdp', resolvedRdpPort)

      return typeof pinned === 'number' && pinned > 0 ? pinned : resolvedRdpPort
    }

    const devPort = compilation?.options?.devServer?.port
    const optionPort = this.options?.port
    const normalizedOptionPort =
      typeof optionPort === 'string' ? parseInt(optionPort, 10) : optionPort
    const basePort = (normalizedOptionPort as number) || devPort
    // `desired` is a deterministic per-instance derived port, a safe fallback.
    // The process-wide last-launched RDP port caused chrome+edge cross-talk.
    const desired = deriveDebugPortWithInstance(basePort, instanceId)

    const resolved = resolvePortForInstance(instanceId, 'rdp', desired)

    return typeof resolved === 'number' && resolved > 0 ? resolved : desired
  }

  private async connectClient(port: number) {
    let lastError: unknown

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      // Nothing will answer on this port once the process has left, and the
      // dial would otherwise keep trying for minutes.
      if (this.options.isBrowserGone?.()) {
        throw Object.assign(
          new Error(
            messages.browserExitedBeforeDebugger(
              this.options.browser,
              pinnedBinaryExitNote({
                path: this.options.launchBinaryPath,
                pinnedBy: this.options.launchBinaryPinnedBy
              })
            )
          ),
          {code: CODES.E_BROWSER_LAUNCH}
        )
      }

      try {
        const client = new MessagingClient()
        await client.connect(port)
        this.client = client
        // A new RDP connection invalidates prior actor IDs (namespaced per
        // connection); clear caches so a retry never targets a dead actor.
        this.invalidateConnectionScopedCaches()
        client.on('reconnected', () => {
          this.invalidateConnectionScopedCaches()

          // Console actors belong to the old connection. The message listener
          // survives, so only the actor-side listeners need starting again.
          if (this.loggingAttached) void attachConsoleListeners(client)
        })

        return client
      } catch (error: unknown) {
        if (isErrorWithCode('ECONNREFUSED', error)) {
          lastError = error

          // ECONNREFUSED is the expected "server not up yet" case, but a silent
          // loop hides a dead port; name the port periodically so it's diagnosable.
          if (isDebug() && attempt % RETRY_LOG_EVERY_N_ATTEMPTS === 0) {
            humanLine(
              messages.waitingForBrowserDebugger(
                this.options.browser,
                port,
                attempt,
                MAX_RETRIES
              )
            )
          }

          await new Promise((resolve) => setTimeout(resolve, RETRY_INTERVAL))
        } else {
          const err = error as Error

          // The setup retries this dial, and the same reason said once per
          // attempt is one failure printed five times.
          if (this.lastPrintedConnectError !== err.message) {
            this.lastPrintedConnectError = err.message
            // The reason is the line that helps. The stack is for the author.
            humanError(
              messages.generalBrowserError(
                this.options.browser,
                isDebug() ? err.stack || err : err
              )
            )
          }

          // A socket error such as a reset carries Node's code, not ours.
          throw launchFailureCode(err)
            ? err
            : Object.assign(new Error(err.message), {
                code: CODES.E_BROWSER_CONNECT,
                cause: err
              })
        }
      }
    }

    // Thrown as the block itself, coded. Printed here and rethrown bare, it
    // showed once per outer retry and then again as a stack.
    throw Object.assign(
      new Error(messages.errorConnectingToBrowser(this.options.browser, port)),
      {code: CODES.E_BROWSER_CONNECT, cause: lastError}
    )
  }

  // Actor IDs belong to a specific Firefox connection; once we reconnect
  // they must be re-resolved via getRoot.
  private invalidateConnectionScopedCaches(): void {
    this.cachedAddonsActor = undefined
  }

  // Closes the live RDP connection, so a finished session or a fresh install
  // attempt leaves no socket and no reconnect loop behind.
  public disconnect(): void {
    const client = this.client
    this.client = null
    this.loggingAttached = false
    this.invalidateConnectionScopedCaches()
    client?.disconnect()
  }

  public async installAddons(compilation: CompilationLike) {
    this.disconnect()
    const {devtools} = this.options

    const rawExtensions = toExtensionLoadList(this.options.extension)
    const unique: string[] = Array.from(
      new Set(
        (rawExtensions as string[]).filter(
          (p): p is string => typeof p === 'string' && p.length > 0
        )
      )
    )

    // A path holding extensions/<browser>-manager is the manager, written with
    // either separator so a Windows path reads the same.
    const userFirst = unique.sort((a: string, b: string): number => {
      const isAManager = /extensions[\\/][a-z-]+-manager/.test(a)
      const isBManager = /extensions[\\/][a-z-]+-manager/.test(b)
      if (isAManager && !isBManager) return 1
      if (!isAManager && isBManager) return -1

      return 0
    })
    const extensionsToLoad = userFirst
    const port = this.resolveRdpPort(compilation)
    const client = await this.connectClient(port)
    const addonsActor: string | undefined = await getAddonsActorWithRetry(
      client,
      this.cachedAddonsActor
    )
    if (addonsActor) this.cachedAddonsActor = addonsActor

    const candidateAddonPaths: string[] = computeCandidateAddonPaths(
      compilation,
      extensionsToLoad
    )
    const primaryAddonPath = this.selectPrimaryAddonPath(
      compilation,
      candidateAddonPaths
    )

    for (const addonPath of candidateAddonPaths) {
      try {
        const ready = await waitForStableExtensionOutput(addonPath, {
          timeoutMs: 10000,
          pollIntervalMs: 150,
          stableReadsRequired: 2,
          engine: 'gecko'
        })

        if (!ready && isDebug()) {
          humanWarn(
            `[browser] Firefox add-on output did not fully settle before install: ${addonPath}`
          )
        }
      } catch {
        // Ignore
      }
    }

    if (isDebug()) {
      try {
        humanLine('[browser] Firefox add-on paths:', candidateAddonPaths)
      } catch {
        // Ignore
      }
    }

    let primaryUserAddonId: string | undefined
    this.companionsRefused = []

    for (const [index, addonPath] of candidateAddonPaths.entries()) {
      const isManager = /extensions\/[a-z-]+-manager/.test(String(addonPath))
      const isDevtoolsEnabled = index === 0 && Boolean(devtools)

      try {
        const installResponse = await installTemporaryAddon(
          client,
          String(addonsActor || ''),
          addonPath,
          isDevtoolsEnabled
        )

        const maybeIdRaw = installResponse?.addon?.id
        const maybeId =
          typeof maybeIdRaw === 'string' && maybeIdRaw.length > 0
            ? maybeIdRaw
            : null

        if (
          primaryAddonPath &&
          String(addonPath) === String(primaryAddonPath) &&
          maybeId
        ) {
          primaryUserAddonId = maybeId
        }

        if (isManager) {
          await waitForManagerWelcome(client)
        }
      } catch (err) {
        // Keep Gecko's own verdict before it is flattened into a string: the
        // launcher reports it and stamps the contract, as Chromium does.
        const outcome = classifyAddonInstallFailure(err)

        // A companion Gecko refuses is left out and said, under its own
        // folder: the verdict is not about the project's build.
        if (
          outcome.status === 'refused' &&
          String(addonPath) !== String(primaryAddonPath)
        ) {
          this.companionsRefused.push({path: addonPath, reason: outcome.reason})
          this.warnCompanionRefused(compilation, addonPath, outcome.reason)

          continue
        }

        if (outcome.status === 'refused') {
          this.addonInstallRefusalReason = outcome.reason
        }

        const message = requestErrorToMessage(err)

        // A wire that died keeps its own code; anything else is the install.
        throw Object.assign(
          new Error(messages.addonInstallError(this.options.browser, message)),
          {code: launchFailureCode(err) ?? CODES.E_ADDON_INSTALL}
        )
      }
    }

    if (primaryUserAddonId) {
      this.derivedExtensionId = primaryUserAddonId
    }

    // Best-effort: if no explicit id yet, infer from any moz-extension URL target.
    // Author mode surfaces a missing install-reply id instead of degrading silently.
    try {
      if (!this.derivedExtensionId) {
        this.derivedExtensionId = await deriveMozExtensionId(client)

        if (isDebug() && !this.derivedExtensionId) {
          humanWarn(
            '[browser] Firefox: could not resolve a unique add-on id for the banner (install response had none; multiple or zero moz-extension targets).'
          )
        }
      }
    } catch {
      // Ignore
    }

    this.extensionBaseUrl = await readExtensionBaseUrl(
      client,
      this.derivedExtensionId
    )

    this.lastInstalledAddonPath = primaryAddonPath

    // The card names the first add-on it can, and a companion comes earlier
    // in the load order, so the project's own add-on is handed over first.
    const bannerPrinted = await printRunningInDevelopmentSummary(
      primaryAddonPath
        ? [
            primaryAddonPath,
            ...candidateAddonPaths.filter((each) => each !== primaryAddonPath)
          ]
        : candidateAddonPaths,
      this.options.browser,
      this.derivedExtensionId,
      this.options.browserVersionLine,
      {
        profilePath: this.options.launchProfilePath,
        binaryPath: this.options.launchBinaryPath,
        binaryProvenance: this.options.launchBinaryProvenance,
        binaryPinnedBy: this.options.launchBinaryPinnedBy
      }
    )

    if (!bannerPrinted) {
      throw new Error(
        messages.addonInstallError(
          this.options.browser,
          'Failed to print runningInDevelopment banner; add-on may not be installed.'
        )
      )
    }
  }

  // A recompile after a refused build installs everything again, and the
  // companion's verdict is the same each time, so it is said once.
  private warnCompanionRefused(
    compilation: CompilationLike,
    addonPath: string,
    reason: string
  ) {
    const said = `${addonPath}\n${reason}`
    if (companionRefusalsSaid.has(said)) return

    companionRefusalsSaid.add(said)
    humanWarn(
      messages.companionRefused(
        this.options.browser,
        companionFolderLabel(compilation?.options?.context, addonPath),
        reason
      )
    )
  }

  // Installs the project's add-on over the copy the browser holds, on the
  // live connection, so nothing else the session loaded is touched.
  public async installAgain(): Promise<ExtensionLoadRetryResult> {
    const client = this.client
    const addonPath = this.lastInstalledAddonPath
    if (!client || !addonPath) return {status: 'unknown'}

    try {
      const addonsActor = await getAddonsActorWithRetry(
        client,
        this.cachedAddonsActor
      )

      await installTemporaryAddon(
        client,
        String(addonsActor || ''),
        addonPath,
        false
      )

      return {status: 'loaded'}
    } catch (error) {
      const outcome = classifyAddonInstallFailure(error)

      return outcome.status === 'refused'
        ? {status: 'refused', reason: outcome.reason}
        : {status: 'unknown'}
    }
  }

  // Opens a new tab through the manager add-on over the live RDP
  // connection; false when no session or manager is reachable.
  public async openNewTab(): Promise<boolean> {
    if (!this.client) return false

    return await openManagerNewTab(this.client)
  }

  public async openStartingUrl(
    url: string,
    beforeNavigate?: () => void
  ): Promise<boolean> {
    if (!this.client) return false

    const client = this.client

    const outcome = await openStartingUrlAfterBackground({
      client: {request: (payload) => client.request(payload)},
      extensionId: this.derivedExtensionId,
      url,
      beforeNavigate,
      openInNewTab: (address) => openManagerTabAt(client, address)
    })

    return outcome !== 'unavailable'
  }

  // The add-on's background document, found once over the live connection
  // and kept for every read until it is released. Undefined when not found.
  public async openBackgroundSession(): Promise<BackgroundSession | undefined> {
    const client = this.client
    if (!client || !this.derivedExtensionId) return undefined

    const evaluating = client as unknown as Parameters<
      typeof watchExtensionDocument
    >[0]['client']
    const watched = await watchExtensionDocument({
      client: evaluating,
      extensionId: this.derivedExtensionId,
      context: 'background',
      pagePath: installedBackgroundPagePath(this.lastInstalledAddonPath),
      timeoutMs: BACKGROUND_DOCUMENT_WAIT_MS
    })

    if (!('consoleActor' in watched)) return undefined

    return {
      evaluate: async (expression, timeoutMs) => {
        // A session the launcher replaced owns actors that are gone.
        if (this.client !== client) return undefined

        const outcome = await evaluateInConsole({
          client: evaluating,
          consoleActor: watched.consoleActor,
          expression,
          timeoutMs,
          where: 'the background document',
          pollIntervalMs: BACKGROUND_RESULT_POLL_MS
        })

        return outcome.ok ? outcome.value : undefined
      },
      release: watched.release
    }
  }

  // Unified logging via Firefox RDP (parity with Chromium CDP)
  // Emits LogEvent-like lines to stdout according to filters/format
  public async enableUnifiedLogging(opts: {
    level?: string
    contexts?: string[] | undefined
    urlFilter?: string | undefined
    tabFilter?: number | string | undefined
    format?: 'pretty' | 'json' | 'ndjson'
    timestamps?: boolean
    color?: boolean
  }) {
    try {
      if (this.loggingAttached) return

      const rdpPort = this.resolveRdpPort()
      const client = this.client || (await this.connectClient(rdpPort))

      await attachConsoleListeners(client)

      const wantLevel = String(opts.level || 'info').toLowerCase()
      const wantContexts = Array.isArray(opts.contexts)
        ? opts.contexts.map((s) => String(s))
        : undefined
      const urlFilter = String(opts.urlFilter || '')
      const tabFilter =
        typeof opts.tabFilter === 'number' || typeof opts.tabFilter === 'string'
          ? String(opts.tabFilter)
          : ''
      const fmt = (opts.format as 'pretty' | 'json' | 'ndjson') || 'pretty'
      const showTs = opts.timestamps !== false
      const color = !!opts.color

      subscribeUnifiedLogging(client, {
        level: wantLevel,
        contexts: wantContexts,
        urlFilter,
        tabFilter,
        format: fmt,
        timestamps: showTs,
        color
      })

      this.loggingAttached = true
    } catch (error) {
      // The dial throws its block now. Nothing above prints it on this path.
      const message = error instanceof Error ? error.message : ''

      if (hasChannelPrefix(message)) humanError(message)
    }
  }
}
