// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Readable, Writable} from 'node:stream'
import {CODES, humanWarn, isDebug} from '../../../../helpers/messaging'
import {expectedChromiumExtensionId} from '../../../browsers-lib/banner'
import {loadsExtensionsOverCdpOnly} from '../../../browsers-lib/browser-family'
import type {BackgroundSession} from '../../../browsers-lib/built-boot-registrations'
import {stampReadyExtensionId} from '../../../browsers-lib/ready-stamp'
import {LAUNCH_TAB_URL} from '../../../browsers-lib/runtime-options'
import type {BrowserLogSink} from '../../../browsers-types'
import type {CdpProtocolMessage} from '../../chromium-types'
import type {CDPClient} from '../cdp-client'
import {codedError, declaredCode} from '../coded-error'
import {type DebugPortOwner, debugPortOwner} from '../debug-port-owner'
import {
  type DeveloperModeOutcome,
  ensureDeveloperMode,
  readGuestDisableReasons
} from '../ensure-developer-mode'
import {
  ensureStartupNewTab,
  type StartupNewTabOutcome
} from '../ensure-startup-new-tab'
import {
  type ExtensionTargetAttacher,
  registerExtensionTargetAttach
} from './attach'
import {connectToChromeCdp, connectToChromeCdpViaPipe} from './connect'
import {deriveExtensionIdFromTargetsHelper} from './derive-id'
import {
  declaresBackgroundContext,
  type LoadUnpackedOutcome,
  loadUnpacked,
  readManifestInfo,
  uninstallStaleUnpackedLoads
} from './ensure'
import {registerAutoEnableLogging} from './logging'
import {classifyExtensionOwnership, rememberDevOutput} from './ownership'

interface ExtensionInfoResult {
  extensionId: string
  name?: string
  version?: string
}

// The companion's id comes from its manifest key where the build keeps one
// and from the path the browser hashes where it does not (Edge drops the key).
export function devtoolsCompanionWelcomeUrl(companionPath: string): string {
  return `chrome-extension://${expectedChromiumExtensionId(companionPath)}/pages/welcome.html`
}

// A fork's onboarding surfaces, by the url the browser opens them on. Vivaldi
// serves its UI from an extension with a fixed id, so its wizard is a
// chrome-extension:// page and a scheme check would take it for ours.
const FORK_FIRST_RUN_PAGES: Record<string, RegExp> = {
  vivaldi:
    /^chrome-extension:\/\/mpognobbkildjkofajifpdfhcoklimli\/components\/welcome\//
}

// An expression that bounds itself answers at its bound, so the command
// waits a little longer than that for the answer to cross.
const EVALUATE_ANSWER_SLACK_MS = 200

// Where an extension's background runs: a worker, or a page before those.
const BACKGROUND_TARGET_TYPES = new Set(['service_worker', 'background_page'])

const __fileReadCache = new Map<string, {key: string; text: string}>()

function readTextFileCached(filePath: string): string {
  try {
    const stat = fs.statSync(filePath)
    const key = `${stat.mtimeMs}:${stat.size}`
    const cached = __fileReadCache.get(filePath)

    if (cached && cached.key === key) return cached.text

    const text = fs.readFileSync(filePath, 'utf-8')
    __fileReadCache.set(filePath, {key, text})

    return text
  } catch {
    return fs.readFileSync(filePath, 'utf-8')
  }
}

const GUEST_LOOK_STEPS = 30
const GUEST_LOOK_STEP_MS = 200

// The page a browser opens by itself when the launch names no URL.
const BROWSER_NEW_TAB_PAGE = /^chrome:\/\/(?:newtab|new-tab-page)\/?$/

export class CDPExtensionController {
  private readonly outPath: string
  private readonly browser: string
  private readonly cdpPort: number
  private readonly profilePath?: string
  private readonly extensionPaths?: string[]
  private readonly companionPath?: string
  private readonly dropsCommandLineExtensions: boolean
  private readonly pipeIn?: Readable
  private readonly pipeOut?: Writable
  private readonly logSink?: BrowserLogSink
  private readonly runId?: string
  private cdp: CDPClient | null = null
  private targetAttacher: ExtensionTargetAttacher | null = null
  public onTransportGone: ((reason: string) => void) | undefined
  private extensionIdValue: string | null = null
  private loadRefusalReason: string | null = null

  constructor(args: {
    outPath: string
    browser: string
    cdpPort: number
    profilePath?: string
    extensionPaths?: string[]
    companionPath?: string
    // A branded Chrome pinned by path ignores --load-extension like the forks.
    dropsCommandLineExtensions?: boolean
    pipeIn?: Readable
    pipeOut?: Writable
    logSink?: BrowserLogSink
    // The run this browser was launched for, so its stamps stay off a later one.
    runId?: string
  }) {
    this.outPath = args.outPath
    this.dropsCommandLineExtensions =
      args.dropsCommandLineExtensions ??
      loadsExtensionsOverCdpOnly(args.browser)

    this.runId = args.runId
    this.browser = args.browser
    this.cdpPort = args.cdpPort
    this.profilePath = args.profilePath
    this.extensionPaths = args.extensionPaths
    this.companionPath = args.companionPath
    this.pipeIn = args.pipeIn
    this.pipeOut = args.pipeOut
    this.logSink = args.logSink
  }

  // Several paths learn the id (CDP targets, the profile, the expected key
  // hash); whichever lands first also attaches the targets it owns.
  private get extensionId(): string | null {
    return this.extensionIdValue
  }

  private set extensionId(value: string | null) {
    const changed = value !== this.extensionIdValue
    this.extensionIdValue = value

    if (value && changed) {
      void this.targetAttacher?.attachOwned().catch(() => {})
    }
  }

  async connect(): Promise<void> {
    if (this.cdp) return

    await this.connectFreshClient()
  }

  // Only a session on the pipe can tell: one that dialed the port itself is
  // talking to whatever answered there.
  async debugPortOwner(): Promise<DebugPortOwner | 'unknown'> {
    const cdp = this.cdp
    if (!cdp || !this.pipeIn || !this.pipeOut) return 'unknown'

    return debugPortOwner(this.cdpPort, async () =>
      (await cdp.getTargets()).map((target) => String(target.targetId))
    )
  }

  // Chromium reads the developer-mode toggle from a MAC-protected pref the
  // profile seed cannot reach, so the session clicks it over the WebUI once.
  async ensureDeveloperMode(): Promise<DeveloperModeOutcome> {
    if (!this.cdp) return 'unavailable'

    return ensureDeveloperMode({transport: this.cdp})
  }

  // Why the browser holds the guest turned off, for a session that never
  // heard from it. Undefined when the browser could not be asked.
  async guestDisableReasons(): Promise<string[] | undefined> {
    if (!this.cdp || !this.outPath) return undefined

    return readGuestDisableReasons({
      transport: this.cdp,
      extensionPath: this.outPath
    })
  }

  // The startup choice sits behind the same MAC as the developer-mode toggle,
  // so a kept profile gets it through the settings WebUI once.
  async ensureStartupNewTab(): Promise<StartupNewTabOutcome> {
    if (!this.cdp) return 'unavailable'

    return ensureStartupNewTab({transport: this.cdp})
  }

  // Open a fresh tab after registration so chrome_url_overrides.newtab takes
  // effect (it only applies to tabs created AFTER registration). Best-effort.
  async openTab(url: string): Promise<void> {
    if (!this.cdp) return

    await this.cdp.sendCommand('Target.createTarget', {url})
  }

  // The launch tab opened on about:blank so the starting page waits for the
  // extension: opened once its background target is up, so the page gets
  // the document_start content scripts and CSS. The page opens in a new tab
  // and the launch tab closes, since Chromium pins its launch warning bars
  // to that tab. A background that never shows still gets the page.
  async openStartingUrl(
    url: string,
    options: {
      attempts?: number
      intervalMs?: number
      beforeNavigate?: () => void
    } = {}
  ): Promise<'navigated' | 'opened' | 'replaced' | 'unavailable'> {
    if (!this.cdp) return 'unavailable'

    const extensionId =
      this.extensionId || expectedChromiumExtensionId(this.outPath)

    if (extensionId && declaresBackgroundContext(this.outPath)) {
      await this.waitForExtensionTarget(
        extensionId,
        options.attempts ?? 40,
        options.intervalMs ?? 100
      )
    }

    const targets = await this.cdp.getTargets()
    const launchTab = targets.find(
      (target) => target?.type === 'page' && target?.url === LAUNCH_TAB_URL
    )

    options.beforeNavigate?.()

    const created = (await this.cdp.sendCommand('Target.createTarget', {
      url
    })) as {targetId?: string} | undefined

    if (!launchTab?.targetId) return 'opened'

    // Only a launch tab whose replacement exists is closed, or the window
    // would close with its last tab.
    if (!created?.targetId) {
      const attached = (await this.cdp.sendCommand('Target.attachToTarget', {
        targetId: launchTab.targetId,
        flatten: true
      })) as {sessionId?: string} | undefined

      if (!attached?.sessionId) return 'opened'

      await this.cdp.sendCommand('Page.navigate', {url}, attached.sessionId)

      return 'navigated'
    }

    try {
      await this.cdp.sendCommand('Target.closeTarget', {
        targetId: launchTab.targetId
      })

      await this.cdp.sendCommand('Target.activateTarget', {
        targetId: created.targetId
      })
    } catch {
      // The page is open either way.
    }

    return 'replaced'
  }

  // A session on the extension's background that is this caller's alone,
  // kept for every read until it is released. Undefined with no background.
  async openBackgroundSession(
    options: {attempts?: number; intervalMs?: number} = {}
  ): Promise<BackgroundSession | undefined> {
    const cdp = this.cdp
    if (!cdp) return undefined

    const extensionId =
      this.extensionId || expectedChromiumExtensionId(this.outPath)
    if (!extensionId) return undefined

    const prefix = `chrome-extension://${extensionId}/`
    const attempts = options.attempts ?? 40
    const intervalMs = options.intervalMs ?? 100
    let targetId = ''

    for (let attempt = 0; attempt < attempts && !targetId; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
      }

      const targets = await cdp.getTargets()
      const background = targets.find(
        (target) =>
          BACKGROUND_TARGET_TYPES.has(String(target?.type || '')) &&
          String(target?.url || '').startsWith(prefix)
      )

      targetId = String(background?.targetId || '')
    }

    if (!targetId) return undefined

    const sessionId = await cdp.attachToTarget(targetId)
    if (!sessionId) return undefined

    let released = false

    return {
      evaluate: async (expression, timeoutMs) => {
        if (released) return undefined

        const response = (await cdp.sendCommand(
          'Runtime.evaluate',
          {expression, returnByValue: true, awaitPromise: true},
          sessionId,
          timeoutMs + EVALUATE_ANSWER_SLACK_MS
        )) as {result?: {value?: unknown}; exceptionDetails?: unknown}

        return response?.exceptionDetails ? undefined : response?.result?.value
      },
      release: () => {
        if (released) return

        released = true
        void cdp
          .sendCommand('Target.detachFromTarget', {sessionId})
          .catch(() => {})
      }
    }
  }

  // Yandex under --headless=new tears down its own last page target once the
  // extensions register, leaving a session with no page at all. Measured, not
  // assumed: a browser that keeps its page answers on the first listing and
  // pays nothing, and a page still arriving is waited out rather than doubled.
  async ensurePageTarget(
    url: string,
    options: {
      attempts?: number
      confirmAttempts?: number
      intervalMs?: number
    } = {}
  ): Promise<'present' | 'created' | 'refused' | 'unavailable'> {
    if (!this.cdp) return 'unavailable'

    // Every browser that keeps its page has one by the time the companions are
    // loaded, measured on chrome, edge, brave, vivaldi and a headed Yandex, so
    // the probe budget only has to outlast a single torn read.
    const attempts = Math.max(1, options.attempts ?? 2)
    const confirmAttempts = Math.max(1, options.confirmAttempts ?? 8)
    const intervalMs = Math.max(0, options.intervalMs ?? 250)

    const hasPage = async () => {
      const targets = await this.cdp?.getTargets()

      return Boolean(targets?.some((target) => target?.type === 'page'))
    }

    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
      }

      if (await hasPage()) return 'present'
    }

    await this.cdp.sendCommand('Target.createTarget', {url})

    // The browser tore the last page down once already, so the replacement is
    // confirmed from the target list rather than from the call returning.
    for (let attempt = 0; attempt < confirmAttempts; attempt++) {
      if (await hasPage()) return 'created'

      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }

    return 'refused'
  }

  // A fork can open its own onboarding over the extension on every fresh
  // profile. Vivaldi's account-signup wizard is a page of its own UI
  // extension, and no preference the profile seeds stops it (its seen-welcome
  // flag, its read-pages list and Chromium's First Run sentinel were all
  // tried), so the session repoints that tab instead. Navigated, never
  // closed: it is often the only tab, and closing the last tab ends the
  // window on Linux and Windows.
  async replaceForkFirstRunTabs(
    browser: string,
    replacementUrl: string
  ): Promise<number> {
    if (!this.cdp) return 0

    const pattern = FORK_FIRST_RUN_PAGES[String(browser || '').toLowerCase()]
    if (!pattern) return 0

    const targets = await this.cdp.getTargets()
    let replaced = 0

    for (const target of targets) {
      if (target?.type !== 'page') continue
      if (!pattern.test(String(target?.url || ''))) continue

      try {
        const attached = (await this.cdp.sendCommand('Target.attachToTarget', {
          targetId: target.targetId,
          flatten: true
        })) as {sessionId?: string} | undefined
        const sessionId = attached?.sessionId || ''
        if (!sessionId) continue

        await this.cdp.sendCommand(
          'Page.navigate',
          {url: replacementUrl},
          sessionId
        )

        replaced += 1
      } catch {
        // best-effort: the wizard stays, the session still works
      }
    }

    return replaced
  }

  // Chromium pins its launch warning bars to the tab it opened with. With no
  // starting page that tab stays, so a fresh new tab takes its place.
  async replaceLaunchNewTab(): Promise<'replaced' | 'kept' | 'unavailable'> {
    if (!this.cdp) return 'unavailable'

    const targets = await this.cdp.getTargets()
    const launchTabs = targets.filter(
      (target) =>
        target?.type === 'page' &&
        BROWSER_NEW_TAB_PAGE.test(String(target?.url || ''))
    )

    if (launchTabs.length === 0) return 'kept'

    // The replacement comes first: a window closes with its last tab.
    const created = (await this.cdp.sendCommand('Target.createTarget', {
      url: 'chrome://newtab/'
    })) as {targetId?: string} | undefined

    if (!created?.targetId) return 'kept'

    try {
      for (const target of launchTabs) {
        await this.cdp.sendCommand('Target.closeTarget', {
          targetId: target.targetId
        })
      }

      await this.cdp.sendCommand('Target.activateTarget', {
        targetId: created.targetId
      })
    } catch {
      // The fresh tab is open either way.
    }

    return 'replaced'
  }

  // The devtools companion opens its welcome page on a first run, and the
  // launch tab gets repointed at the extensions page. Under --no-open the
  // user asked for no tab at all, so close whatever opened itself.
  async closeSelfOpenedTabs(): Promise<number> {
    if (!this.cdp) return 0

    // Only the extensions this session loads for itself count: a user
    // extension that opens its own pages/welcome.html must keep that tab.
    const selfIds = new Set<string>()

    if (this.companionPath) {
      selfIds.add(expectedChromiumExtensionId(this.companionPath))
    }

    for (const extensionPath of this.extensionPaths || []) {
      if (path.resolve(extensionPath) === path.resolve(this.outPath)) continue

      selfIds.add(expectedChromiumExtensionId(extensionPath))
    }

    const targets = await this.cdp.getTargets()
    const pages = targets.filter((target) => target?.type === 'page')

    const selfOpened = pages.filter((target) => {
      const url = String(target?.url || '')
      const welcome =
        /^chrome-extension:\/\/([a-p]+)\/pages\/welcome\.html/.exec(url)

      return (
        url.startsWith('chrome://extensions') ||
        url.startsWith('edge://extensions') ||
        (welcome !== null && selfIds.has(welcome[1]))
      )
    })

    if (selfOpened.length === 0) return 0

    // The companion can have replaced the launch tab by now, so these may be
    // every tab there is. A browser quits with its last tab, so one blank tab
    // takes their place first, and without it nothing is closed.
    if (selfOpened.length === pages.length) {
      const blank = (await this.cdp.sendCommand('Target.createTarget', {
        url: 'about:blank'
      })) as {targetId?: string} | undefined

      if (!blank?.targetId) return 0
    }

    let closed = 0

    for (const target of selfOpened) {
      await this.cdp.sendCommand('Target.closeTarget', {
        targetId: target.targetId
      })

      closed += 1
    }

    return closed
  }

  // Ask the browser whether it actually accepted the dist, before anything
  // prints a banner. Chrome answers a refusal with its own reason text.
  async verifyGuestLoaded(
    options: {loadAgain?: boolean} = {}
  ): Promise<LoadUnpackedOutcome> {
    if (!this.cdp) return {status: 'unknown'}
    if (!fs.existsSync(this.outPath)) return {status: 'unknown'}

    // Look before asking: Extensions.loadUnpacked RESTARTS an extension the
    // browser already holds, so a healthy session must never reach it. Match on
    // the id Chrome derives for this exact path - the generic target derivation
    // falls back to a sibling extension's id, which is not an answer here.
    // A browser that drops --load-extension holds nothing yet, so the look
    // would only wait out its full window before the load that always follows.
    const expectedId = expectedChromiumExtensionId(this.outPath)
    const loadedFromCommandLine = !this.dropsCommandLineExtensions

    if (
      !options.loadAgain &&
      expectedId &&
      loadedFromCommandLine &&
      declaresBackgroundContext(this.outPath)
    ) {
      // Six seconds: a large extension on a busy machine can take longer than
      // two to show its worker, and a load sent then restarts it.
      const present = await this.waitForExtensionTarget(
        expectedId,
        GUEST_LOOK_STEPS,
        GUEST_LOOK_STEP_MS
      )

      if (present) {
        if (!this.extensionId) this.extensionId = expectedId

        stampReadyExtensionId(this.outPath, expectedId, this.runId)

        return {status: 'loaded', extensionId: expectedId}
      }
    }

    let outcome: LoadUnpackedOutcome

    try {
      outcome = await loadUnpacked(this.cdp, this.outPath)
    } catch {
      return {status: 'unknown'}
    }

    if (outcome.status === 'loaded') {
      // The browser's own id, so the banner stops relying on the path hash.
      if (!this.extensionId) this.extensionId = outcome.extensionId

      stampReadyExtensionId(this.outPath, outcome.extensionId, this.runId)
    }

    if (outcome.status === 'refused') {
      this.loadRefusalReason = outcome.reason
    }

    return outcome
  }

  getLoadRefusalReason(): string | null {
    return this.loadRefusalReason
  }

  // A browser that drops --load-extension never held the companions, so each
  // one is handed over the way the guest was, and its verdict comes back.
  async loadCompanions(
    extensionPaths: string[]
  ): Promise<Array<{path: string; outcome: LoadUnpackedOutcome}>> {
    if (!this.cdp) return []

    const results: Array<{path: string; outcome: LoadUnpackedOutcome}> = []

    for (const extensionPath of extensionPaths) {
      let outcome: LoadUnpackedOutcome

      try {
        outcome = await loadUnpacked(this.cdp, extensionPath)
      } catch {
        outcome = {status: 'unknown'}
      }

      results.push({path: extensionPath, outcome})
    }

    return results
  }

  // Poll for any target served by this exact extension id. A hit is proof the
  // browser accepted the dist; nothing else in the target list can fake it.
  private async waitForExtensionTarget(
    extensionId: string,
    maxRetries: number,
    backoffMs: number
  ): Promise<boolean> {
    const prefix = `chrome-extension://${extensionId}/`

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const targets = await this.cdp?.getTargets()

        if (
          (targets || []).some((t) => String(t?.url || '').startsWith(prefix))
        ) {
          return true
        }
      } catch {
        // Ignore a transient protocol hiccup and retry.
      }

      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, backoffMs))
      }
    }

    return false
  }

  // A kept profile starts the copy an earlier run left in it, next to the one
  // this run drives. A dev run also records the folder it wrote.
  async removeEarlierCopies(
    options: {devOutput?: boolean} = {}
  ): Promise<string[]> {
    if (!this.cdp || !this.profilePath) return []

    try {
      if (options.devOutput) {
        rememberDevOutput(this.profilePath, this.outPath, this.browser)
      }
    } catch {
      // A record that cannot be written must not stop the cleanup.
    }

    try {
      return await uninstallStaleUnpackedLoads(
        this.cdp,
        this.profilePath,
        this.outPath,
        this.browser
      )
    } catch {
      return []
    }
  }

  async ensureLoaded(): Promise<ExtensionInfoResult> {
    if (!this.cdp) {
      throw codedError(CODES.E_CDP_NOT_CONNECTED, 'CDP not connected')
    }

    const exists = fs.existsSync(this.outPath)
    if (!exists) throw new Error(`Output path not found: ${this.outPath}`)

    // Extensions.loadUnpacked restarts an extension the browser already holds:
    // the worker starts twice and its session storage is wiped in between. A
    // browser that honored --load-extension shows the worker, so it is kept.
    if (!this.extensionId) {
      const expectedId = expectedChromiumExtensionId(this.outPath)

      if (
        expectedId &&
        !this.dropsCommandLineExtensions &&
        declaresBackgroundContext(this.outPath) &&
        (await this.waitForExtensionTarget(expectedId, 12, 200))
      ) {
        this.extensionId = expectedId
      }
    }

    // CDP-first: try Extensions.loadUnpacked (Chrome 126+), then fall back to
    // target derivation for older Chrome or a missing CDP domain.
    if (!this.extensionId) {
      try {
        const {loadUnpackedIfNeeded} = await import('./ensure')
        const cdpId = await loadUnpackedIfNeeded(this.cdp, this.outPath)
        if (cdpId) this.extensionId = cdpId
      } catch {
        // Extensions.loadUnpacked not supported, fall through to target derivation
      }
    }

    if (!this.extensionId) {
      const id = await this.deriveExtensionIdFromTargets()
      if (id) this.extensionId = id
    }

    if (this.extensionId) {
      const ownership = this.classifyOwnership(this.extensionId)

      if (ownership === 'not_mine') {
        // Verifiably another extension, never adopt it.
        this.extensionId = null
      } else if (ownership === 'unknown' && this.profilePath) {
        // 'unknown' is not a yes: re-derive and re-check until the profile converges;
        // adopt the id only once it verifies as ours, drop it if another's.
        for (let attempt = 0; attempt < 5; attempt++) {
          await new Promise((r) => setTimeout(r, 200))
          const candidate =
            this.extensionId ||
            (await this.deriveExtensionIdFromTargets(4, 150))
          if (!candidate) continue

          const verdict = this.classifyOwnership(candidate)

          if (verdict === 'mine') {
            this.extensionId = candidate
            break
          }

          if (verdict === 'not_mine') {
            this.extensionId = null
            break
          }
        }
      }
    }

    if (this.extensionId) {
      stampReadyExtensionId(this.outPath, this.extensionId, this.runId)

      try {
        let info: {
          extensionInfo?: {name?: string; version?: string}
        } | null = null

        try {
          info = await this.cdp.getExtensionInfo(this.extensionId)
        } catch {
          // Ignore
        }

        if (!info) {
          const manifest = JSON.parse(
            readTextFileCached(path.join(this.outPath, 'manifest.json'))
          )

          return {
            extensionId: this.extensionId,
            name: manifest.name,
            version: manifest.version
          }
        }

        return {
          extensionId: this.extensionId,
          name: info?.extensionInfo?.name,
          version: info?.extensionInfo?.version
        }
      } catch {
        // Ignore
      }
    }

    try {
      if (!this.extensionId) {
        this.extensionId = this.unlessAnothers(
          await this.deriveExtensionIdFromTargets(20, 200)
        )
      }

      if (!this.extensionId) {
        throw codedError(
          CODES.E_EXTENSION_ID_UNKNOWN,
          'Failed to determine extension ID via CDP'
        )
      }

      stampReadyExtensionId(this.outPath, this.extensionId, this.runId)

      await this.enableLogging()

      let name: string | undefined
      let version: string | undefined

      try {
        const info = await this.cdp.getExtensionInfo(this.extensionId)
        name = info?.extensionInfo?.name
        version = info?.extensionInfo?.version
      } catch {
        try {
          const manifest = readManifestInfo(this.outPath)
          name = String(manifest?.name || '') || undefined
          version = String(manifest?.version || '') || undefined
        } catch (e2: unknown) {
          if (isDebug()) {
            humanWarn(
              '[CDP] Fallback manifest read failed:',
              String((e2 as Error)?.message || e2)
            )
          }
        }
      }

      return {extensionId: this.extensionId, name, version}
    } catch (error) {
      throw codedError(
        declaredCode(error) ?? CODES.E_CDP_OP_FAILED,
        `Failed to load extension from ${path.resolve(this.outPath)}: ${String(
          (error as Error).message || error
        )}`
      )
    }
  }

  private async deriveExtensionIdFromTargets(
    maxRetries = 20,
    backoffMs = 200
  ): Promise<string | null> {
    if (!this.cdp) return null

    return await deriveExtensionIdFromTargetsHelper(
      this.cdp,
      this.outPath,
      maxRetries,
      backoffMs
    )
  }

  // The one ownership question: every site resolves through this shared
  // tri-state decision ('mine' | 'not_mine' | 'unknown'); 'unknown' is not a yes.
  private classifyOwnership(extensionId: string) {
    return classifyExtensionOwnership(
      this.profilePath,
      this.outPath,
      extensionId
    )
  }

  // With the guest missing, the targets only offer a companion's id.
  private unlessAnothers(extensionId: string | null): string | null {
    return extensionId && this.classifyOwnership(extensionId) !== 'not_mine'
      ? extensionId
      : null
  }

  private async connectFreshClient(): Promise<void> {
    if (this.pipeIn && this.pipeOut && !this.pipeIn.destroyed) {
      this.cdp = await connectToChromeCdpViaPipe(
        this.pipeIn,
        this.pipeOut,
        this.cdpPort,
        '127.0.0.1',
        (reason: string) => this.onTransportGone?.(reason)
      )
    } else {
      this.cdp = await connectToChromeCdp(this.cdpPort)
    }

    // A browser that went away is reported up, so a readiness claim about it
    // can be withheld rather than printed after the fact.
    this.cdp.onTransportGone = (reason: string) => {
      this.onTransportGone?.(reason)
    }

    try {
      await this.cdp.sendCommand('Target.setDiscoverTargets', {
        discover: true
      })
    } catch {
      // Ignore
    }

    this.targetAttacher = registerExtensionTargetAttach(
      this.cdp,
      () => this.extensionId
    )

    registerAutoEnableLogging(this.cdp, () => this.extensionId, this.logSink)
  }

  onProtocolEvent(cb: (evt: CdpProtocolMessage) => void) {
    if (!this.cdp) {
      throw codedError(CODES.E_CDP_NOT_CONNECTED, 'CDP not connected')
    }

    this.cdp.onProtocolEvent((message: CdpProtocolMessage) => {
      cb(message)
    })
  }

  // Unified logging adds the extension's own pages (popup, options, sidebar)
  // to the attached set; websites are never attached.
  async enableUnifiedLogging() {
    if (!this.cdp) return

    try {
      await this.cdp.enableRuntimeAndLog()
      await this.targetAttacher?.attachOwned({pages: true})
    } catch {
      // Ignore
    }
  }

  // The id is known from here on: attach the worker targets that were
  // discovered before it was, and every owned target created since.
  private async enableLogging() {
    if (!this.cdp) return

    try {
      await this.targetAttacher?.attachOwned()
    } catch (e) {
      if (isDebug()) {
        humanWarn('[CDP] enableLogging failed:', String(e))
      }
    }
  }

  async getInfoBestEffort(): Promise<ExtensionInfoResult | null> {
    try {
      if (!this.cdp) return null

      if (!this.extensionId) {
        this.extensionId = await this.deriveExtensionIdFromTargets(6, 150)
      }

      if (this.extensionId) {
        const ownership = this.classifyOwnership(this.extensionId)

        if (ownership === 'not_mine') {
          this.extensionId = this.unlessAnothers(
            await this.deriveExtensionIdFromTargets(10, 150)
          )
        } else if (ownership === 'unknown' && this.profilePath) {
          // Best-effort: the id is not confirmed ours, so re-derive rather than report a
          // possibly-foreign extension's name/version; adopt only if not verifiably another's.
          const rederived = await this.deriveExtensionIdFromTargets(6, 150)

          if (rederived && this.classifyOwnership(rederived) !== 'not_mine') {
            this.extensionId = rederived
          }
        }
      }

      if (!this.extensionId) return null

      let name: string | undefined
      let version: string | undefined

      try {
        const info = await this.cdp.getExtensionInfo(this.extensionId)
        name = info?.extensionInfo?.name
        version = info?.extensionInfo?.version
      } catch {
        try {
          const manifest = JSON.parse(
            readTextFileCached(path.join(this.outPath, 'manifest.json'))
          )
          name = manifest?.name
          version = manifest?.version
        } catch {
          // Ignore
        }
      }

      return {extensionId: this.extensionId, name, version}
    } catch {
      return null
    }
  }
}
