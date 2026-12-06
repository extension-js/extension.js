// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {type CdpSession, connectSession} from './evaluate-tab-document'

interface TargetInfo {
  targetId?: unknown
  type?: unknown
  url?: unknown
}

export type TriggerActionOutcome =
  | {ok: true; tabUrl: string; popupUrl?: string}
  | {ok: false; reason: string}

export interface TriggerChromiumActionOptions {
  cdpPort: number
  extensionId: string
  // The url of the tab the click lands on, as the extension reads it.
  tabUrl?: string
  timeoutMs: number
  popupWaitMs?: number
  browserSocketUrl?: (cdpPort: number, timeoutMs: number) => Promise<string>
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

function errorText(error: unknown): string {
  return (error as Error | undefined)?.message || String(error)
}

// Extensions.triggerAction is the toolbar click itself, so the popup opens
// with activeTab granted, or action.onClicked fires when there is no popup.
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

    const knownPages = extensionPageIds(before, extensionId)

    try {
      await session.send('Target.activateTarget', {targetId: tab.targetId})
      await session.send('Extensions.triggerAction', {
        id: extensionId,
        targetId: tab.targetId
      })
    } catch (error) {
      return {
        ok: false,
        reason: `the browser refused Extensions.triggerAction (${errorText(error)})`
      }
    }

    // The click answers before the popup document exists, so the new
    // extension page is looked for over a short window.
    const deadline = Date.now() + popupWaitMs

    while (true) {
      const pages = extensionPageIds(await listTargets(session), extensionId)

      for (const [targetId, url] of pages) {
        if (!knownPages.has(targetId)) {
          return {ok: true, tabUrl: tab.url, popupUrl: url}
        }
      }

      if (Date.now() >= deadline) break

      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    return {ok: true, tabUrl: tab.url}
  } catch (error) {
    return {
      ok: false,
      reason: `the browser debugger connection failed (${errorText(error)})`
    }
  } finally {
    session.close()
  }
}
