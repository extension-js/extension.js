// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as messages from '../../browsers-lib/messages'
import {
  type CdpEvent,
  type CdpSession,
  connectSession
} from './evaluate-tab-document'

const PAGE_KIND_TIMEOUT_MS = 1000
const TAB_SIGHT_TIMEOUT_MS = 500

interface TargetInfo {
  targetId?: unknown
  type?: unknown
  url?: unknown
}

export type ClickedPageKind = 'popup' | 'sidebar'

export type TriggerActionOutcome =
  | {
      ok: true
      tabUrl: string
      // The popup or side panel page the click opened. No kind when the page
      // did not say which one it is.
      page?: {url: string; kind?: ClickedPageKind}
      // The side panel page a second click closed.
      closedSidebarUrl?: string
      // The popup that was open before the click, and went away with it.
      closedPopupUrl?: string
      // The popup was open before the click and is still the one showing.
      popupAlreadyOpen?: true
    }
  | {ok: false; reason: string; browserTooOld?: boolean}

export interface TriggerChromiumActionOptions {
  cdpPort: number
  extensionId: string
  // The url of the tab the click lands on, as the extension reads it.
  tabUrl?: string
  timeoutMs: number
  popupWaitMs?: number
  browserSocketUrl?: (cdpPort: number, timeoutMs: number) => Promise<string>
  // The session's browser name, so a version is said as "Chromium 146.0.7670.0".
  browser?: string
  browserVersion?: (
    cdpPort: number,
    timeoutMs: number
  ) => Promise<ChromiumBuild | undefined>
  connect?: (webSocketUrl: string, timeoutMs: number) => Promise<CdpSession>
}

async function readBrowserSocketUrl(
  cdpPort: number,
  timeoutMs: number
): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
    signal: AbortSignal.timeout(timeoutMs)
  })
  const version = (await response.json()) as {webSocketDebuggerUrl?: unknown}
  const url = version?.webSocketDebuggerUrl

  if (typeof url !== 'string' || !url) {
    throw new Error('the debugger named no browser endpoint')
  }

  return url
}

// The Chromium build a session runs. `base` marks a browser that numbers its
// own releases, where only the Chromium it is built on is known.
export interface ChromiumBuild {
  version: string
  base?: true
}

// "HeadlessChrome/146.0.7670.0" is the Chromium build itself. A browser with
// numbers of its own ("Opera/125.0") names its Chromium in the user agent,
// which keeps the major alone ("Chrome/141.0.0.0").
export function chromiumBuildOf(version: {
  Browser?: unknown
  'User-Agent'?: unknown
}): ChromiumBuild | undefined {
  const product = /^([^/]+)\/(\d+(?:\.\d+){1,3})/.exec(
    String(version?.Browser ?? '').trim()
  )

  if (product && /^(?:Headless)?Chrom(?:e|ium)$/i.test(product[1])) {
    return {version: product[2]}
  }

  const base = /\bChrom(?:e|ium)\/(\d+)/.exec(
    String(version?.['User-Agent'] ?? '')
  )?.[1]

  return base ? {version: base, base: true} : undefined
}

async function readBrowserVersion(
  cdpPort: number,
  timeoutMs: number
): Promise<ChromiumBuild | undefined> {
  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
    signal: AbortSignal.timeout(timeoutMs)
  })

  return chromiumBuildOf(
    (await response.json()) as {Browser?: unknown; 'User-Agent'?: unknown}
  )
}

// The answers a browser too old for the click gives over the port.
const TOO_OLD_ANSWER = /method not allowed|wasn't found/i

async function refusedClick(
  options: TriggerChromiumActionOptions,
  answer: string
): Promise<TriggerActionOutcome> {
  if (!TOO_OLD_ANSWER.test(answer)) {
    return {ok: false, reason: messages.triggerActionRefused(answer)}
  }

  const build = await (options.browserVersion || readBrowserVersion)(
    options.cdpPort,
    Math.min(options.timeoutMs, PAGE_KIND_TIMEOUT_MS)
  ).catch(() => undefined)

  // A browser new enough for the click refused it for another reason.
  if (
    build &&
    Number(build.version.split('.')[0]) >=
      messages.TRIGGER_ACTION_PORT_MIN_VERSION
  ) {
    return {ok: false, reason: messages.triggerActionRefused(answer)}
  }

  return {
    ok: false,
    browserTooOld: true,
    reason: messages.triggerActionNeedsNewerChromium(
      answer,
      build ? {browser: options.browser || 'chromium', ...build} : undefined
    )
  }
}

async function listTargets(session: CdpSession): Promise<TargetInfo[]> {
  const listed = await session.send('Target.getTargets', {filter: [{}]})

  return Array.isArray(listed.targetInfos)
    ? (listed.targetInfos as TargetInfo[])
    : []
}

interface TabTarget {
  targetId: string
  url: string
}

// Only a tab target takes the click: the page target inside it is refused
// with "Action can only be triggered on a tab target."
function tabCandidates(
  targets: readonly TargetInfo[],
  extensionId: string,
  tabUrl: string | undefined
): TabTarget[] {
  const popupPrefix = `chrome-extension://${extensionId}/`
  const tabs = targets
    .filter(
      (target): target is {targetId: string; type: 'tab'; url: string} =>
        target.type === 'tab' &&
        typeof target.targetId === 'string' &&
        typeof target.url === 'string'
    )
    .map((tab) => ({targetId: tab.targetId, url: tab.url}))

  if (tabUrl) return tabs.filter((tab) => tab.url === tabUrl)

  // An open popup is a tab target too, and never the tab a click lands on.
  return tabs.filter((tab) => !tab.url.startsWith(popupPrefix))
}

export function pickTabTarget(
  targets: readonly TargetInfo[],
  extensionId: string,
  tabUrl: string | undefined
): TabTarget | undefined {
  const candidates = tabCandidates(targets, extensionId, tabUrl)

  // Two tabs on the reported url are told apart by tabInSight. Without a
  // url there is nothing to prefer one tab by.
  return tabUrl || candidates.length === 1 ? candidates[0] : undefined
}

const TAB_SIGHT_EXPRESSION =
  "(document.visibilityState === 'visible' ? 1 : 0) + (document.hasFocus() ? 2 : 0)"

// How much a tab is the one in front: 3 shown and focused, 1 shown in a
// window that is not, 0 behind another tab, undefined when it never said.
async function tabSight(
  session: CdpSession,
  targetId: string,
  timeoutMs: number
): Promise<number | undefined> {
  if (!session.onEvent) return undefined

  let tabSession: string | undefined
  let timer: NodeJS.Timeout | undefined
  let stop: (() => void) | undefined

  try {
    const attached = await session.send('Target.attachToTarget', {
      targetId,
      flatten: true
    })

    tabSession = String(attached.sessionId || '')
    if (!tabSession) return undefined

    // The document lives in the page target under the tab, which the tab
    // session announces once it is told to attach to its children.
    const page = new Promise<string | undefined>((resolve) => {
      stop = session.onEvent?.((event: CdpEvent) => {
        const info = event.params.targetInfo as {type?: unknown} | undefined

        if (
          event.method === 'Target.attachedToTarget' &&
          event.sessionId === tabSession &&
          info?.type === 'page' &&
          typeof event.params.sessionId === 'string'
        ) {
          resolve(event.params.sessionId)
        }
      })

      timer = setTimeout(() => resolve(undefined), timeoutMs)
    })

    await session.send(
      'Target.setAutoAttach',
      {autoAttach: true, waitForDebuggerOnStart: false, flatten: true},
      tabSession
    )

    const pageSession = await page
    if (!pageSession) return undefined

    const answer = await session.send(
      'Runtime.evaluate',
      {expression: TAB_SIGHT_EXPRESSION, returnByValue: true},
      pageSession
    )
    const sight = (answer.result as {value?: unknown} | undefined)?.value

    return typeof sight === 'number' ? sight : undefined
  } catch {
    // A tab that cannot be asked takes no part in the choice
    return undefined
  } finally {
    if (timer) clearTimeout(timer)

    stop?.()

    // Detaching from the tab lets go of the page under it as well.
    if (tabSession) {
      await session
        .send('Target.detachFromTarget', {sessionId: tabSession})
        .catch(() => {})
    }
  }
}

// The tab the user sees among several that the url cannot tell apart.
async function tabInSight(
  session: CdpSession,
  candidates: readonly TabTarget[],
  timeoutMs: number
): Promise<TabTarget | undefined> {
  const sights: Array<number | undefined> = []

  // One at a time: each attach is let go before the next tab is asked.
  for (const candidate of candidates) {
    sights.push(await tabSight(session, candidate.targetId, timeoutMs))
  }

  const best = Math.max(...sights.map((sight) => sight ?? 0))
  if (best === 0) return undefined

  const front = candidates.filter((_, index) => sights[index] === best)

  return front.length === 1 ? front[0] : undefined
}

function extensionPageIds(
  targets: readonly TargetInfo[],
  extensionId: string
): Map<string, string> {
  const prefix = `chrome-extension://${extensionId}/`
  const pages = new Map<string, string>()

  for (const target of targets) {
    if (
      target.type === 'page' &&
      typeof target.targetId === 'string' &&
      typeof target.url === 'string' &&
      target.url.startsWith(prefix)
    ) {
      pages.set(target.targetId, target.url)
    }
  }

  return pages
}

// The page knows what it is, whatever the manifest says: setPopup and
// setOptions change both paths at runtime, and onClicked can open a plain tab.
const PAGE_KIND_EXPRESSION = `(async () => {
  if (chrome.extension.getViews({type: 'popup'}).includes(window)) return 'popup'
  if (!chrome.tabs || (await chrome.tabs.getCurrent())) return 'other'
  const panels = await chrome.runtime.getContexts({contextTypes: ['SIDE_PANEL']})
  return panels.length > 0 ? 'sidebar' : 'other'
})()`

async function readPageKind(
  connect: (webSocketUrl: string, timeoutMs: number) => Promise<CdpSession>,
  webSocketUrl: string,
  timeoutMs: number
): Promise<ClickedPageKind | 'other' | undefined> {
  let session: CdpSession | undefined
  let timer: NodeJS.Timeout | undefined

  try {
    session = await connect(webSocketUrl, timeoutMs)

    const answer = await Promise.race([
      session.send('Runtime.evaluate', {
        expression: PAGE_KIND_EXPRESSION,
        awaitPromise: true,
        returnByValue: true
      }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs)
      })
    ])
    const kind = (answer?.result as {value?: unknown} | undefined)?.value

    return kind === 'popup' || kind === 'sidebar' || kind === 'other'
      ? kind
      : undefined
  } catch {
    // A page still loading, or already gone, has no answer
    return undefined
  } finally {
    if (timer) clearTimeout(timer)

    session?.close()
  }
}

function errorText(error: unknown): string {
  return (error as Error | undefined)?.message || String(error)
}

// Extensions.triggerAction is the toolbar click itself, so the popup opens
// with activeTab granted, the side panel toggles, or action.onClicked fires.
export async function triggerChromiumAction(
  options: TriggerChromiumActionOptions
): Promise<TriggerActionOutcome> {
  const {cdpPort, extensionId, tabUrl, timeoutMs} = options
  const popupWaitMs = options.popupWaitMs ?? Math.min(timeoutMs, 2000)
  const browserSocketUrl = options.browserSocketUrl || readBrowserSocketUrl
  const connect = options.connect || connectSession

  let session: CdpSession

  try {
    session = await connect(
      await browserSocketUrl(cdpPort, timeoutMs),
      timeoutMs
    )
  } catch (error) {
    return {
      ok: false,
      reason: `the browser debugger on port ${cdpPort} did not answer (${errorText(error)})`
    }
  }

  try {
    const before = await listTargets(session)
    const candidates = tabCandidates(before, extensionId, tabUrl)
    const tab =
      (candidates.length > 1
        ? await tabInSight(
            session,
            candidates,
            Math.min(timeoutMs, TAB_SIGHT_TIMEOUT_MS)
          )
        : undefined) ?? pickTabTarget(before, extensionId, tabUrl)

    if (!tab) {
      return {
        ok: false,
        reason: tabUrl
          ? `no browser tab shows ${tabUrl}, the active tab the extension reported`
          : 'the active tab could not be told apart from the other open tabs'
      }
    }

    const kindOf = (targetId: string) =>
      readPageKind(
        connect,
        `ws://127.0.0.1:${cdpPort}/devtools/page/${targetId}`,
        Math.min(timeoutMs, PAGE_KIND_TIMEOUT_MS)
      )

    const knownPages = extensionPageIds(before, extensionId)
    const openPanels = new Map<string, string>()
    const openPopups = new Map<string, string>()

    await Promise.all(
      [...knownPages].map(async ([targetId, url]) => {
        const kind = await kindOf(targetId)

        if (kind === 'sidebar') openPanels.set(targetId, url)
        if (kind === 'popup') openPopups.set(targetId, url)
      })
    )

    try {
      await session.send('Target.activateTarget', {targetId: tab.targetId})
      await session.send('Extensions.triggerAction', {
        id: extensionId,
        targetId: tab.targetId
      })
    } catch (error) {
      return await refusedClick(options, errorText(error))
    }

    // The click answers before the popup document exists, so the new
    // extension page is looked for over a short window.
    const deadline = Date.now() + popupWaitMs
    let unnamedPage: string | undefined
    let pages = knownPages

    while (true) {
      pages = extensionPageIds(await listTargets(session), extensionId)

      unnamedPage = undefined

      for (const [targetId, url] of pages) {
        if (knownPages.has(targetId)) continue

        const kind = await kindOf(targetId)

        if (kind === 'other') {
          knownPages.set(targetId, url)
        } else if (kind) {
          return {ok: true, tabUrl: tab.url, page: {url, kind}}
        } else {
          unnamedPage = url
        }
      }

      for (const [targetId, url] of openPanels) {
        if (!pages.has(targetId) && !unnamedPage) {
          return {ok: true, tabUrl: tab.url, closedSidebarUrl: url}
        }
      }

      if (Date.now() >= deadline) break

      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    if (unnamedPage) {
      return {ok: true, tabUrl: tab.url, page: {url: unnamedPage}}
    }

    // A popup open before the click either went away with it or stayed, and
    // neither is a click that reached action.onClicked.
    const [openPopup] = openPopups

    if (!openPopup) return {ok: true, tabUrl: tab.url}

    const [targetId, url] = openPopup

    return pages.has(targetId)
      ? {
          ok: true,
          tabUrl: tab.url,
          page: {url, kind: 'popup'},
          popupAlreadyOpen: true
        }
      : {ok: true, tabUrl: tab.url, closedPopupUrl: url}
  } catch (error) {
    return {
      ok: false,
      reason: `the browser debugger connection failed (${errorText(error)})`
    }
  } finally {
    session.close()
  }
}
