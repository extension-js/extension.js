// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as messages from '../../browsers-lib/messages'
import {type CdpSession, connectSession} from './evaluate-tab-document'

const PAGE_KIND_TIMEOUT_MS = 1000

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
  ) => Promise<string | undefined>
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

// "HeadlessChrome/146.0.7670.0" names the build whatever the product is.
async function readBrowserVersion(
  cdpPort: number,
  timeoutMs: number
): Promise<string | undefined> {
  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
    signal: AbortSignal.timeout(timeoutMs)
  })
  const version = (await response.json()) as {Browser?: unknown}

  return /\/(\d+(?:\.\d+){1,3})/.exec(String(version?.Browser ?? ''))?.[1]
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

  const version = await (options.browserVersion || readBrowserVersion)(
    options.cdpPort,
    Math.min(options.timeoutMs, PAGE_KIND_TIMEOUT_MS)
  ).catch(() => undefined)

  // A browser new enough for the click refused it for another reason.
  if (
    version &&
    Number(version.split('.')[0]) >= messages.TRIGGER_ACTION_PORT_MIN_VERSION
  ) {
    return {ok: false, reason: messages.triggerActionRefused(answer)}
  }

  return {
    ok: false,
    browserTooOld: true,
    reason: messages.triggerActionNeedsNewerChromium(
      answer,
      version ? {browser: options.browser || 'chromium', version} : undefined
    )
  }
}

async function listTargets(session: CdpSession): Promise<TargetInfo[]> {
  const listed = await session.send('Target.getTargets', {filter: [{}]})

  return Array.isArray(listed.targetInfos)
    ? (listed.targetInfos as TargetInfo[])
    : []
}

// Only a tab target takes the click: the page target inside it is refused
// with "Action can only be triggered on a tab target."
export function pickTabTarget(
  targets: readonly TargetInfo[],
  extensionId: string,
  tabUrl: string | undefined
): {targetId: string; url: string} | undefined {
  const popupPrefix = `chrome-extension://${extensionId}/`
  const tabs = targets.filter(
    (target): target is {targetId: string; type: 'tab'; url: string} =>
      target.type === 'tab' &&
      typeof target.targetId === 'string' &&
      typeof target.url === 'string'
  )

  if (tabUrl) {
    const hit = tabs.find((tab) => tab.url === tabUrl)

    return hit ? {targetId: hit.targetId, url: hit.url} : undefined
  }

  // An open popup is a tab target too, and never the tab a click lands on.
  const browserTabs = tabs.filter((tab) => !tab.url.startsWith(popupPrefix))

  return browserTabs.length === 1
    ? {targetId: browserTabs[0].targetId, url: browserTabs[0].url}
    : undefined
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
    const tab = pickTabTarget(before, extensionId, tabUrl)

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

    await Promise.all(
      [...knownPages].map(async ([targetId, url]) => {
        if ((await kindOf(targetId)) === 'sidebar') {
          openPanels.set(targetId, url)
        }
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

    while (true) {
      const pages = extensionPageIds(await listTargets(session), extensionId)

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

    return {
      ok: true,
      tabUrl: tab.url,
      ...(unnamedPage ? {page: {url: unnamedPage}} : {})
    }
  } catch (error) {
    return {
      ok: false,
      reason: `the browser debugger connection failed (${errorText(error)})`
    }
  } finally {
    session.close()
  }
}
