import {describe, expect, it} from 'vitest'
import type {CdpSession} from '../../run-chromium/cdp/evaluate-tab-document'
import {
  pickTabTarget,
  triggerChromiumAction
} from '../../run-chromium/cdp/trigger-action'

const ID = 'cjkdemgecilcgjlalbpknmcgmlocljhg'
const POPUP = `chrome-extension://${ID}/action/index.html`
const PANEL = `chrome-extension://${ID}/sidebar/index.html`

interface Sent {
  method: string
  params?: Record<string, unknown>
}

// Target lists answered in turn, the last one repeated. Each page says what
// it is when asked, and one with no kind never answers.
function fakeBrowser(
  lists: Array<Array<Record<string, unknown>>>,
  refuse: Record<string, string> = {},
  kinds: Record<string, string> = {}
) {
  const sent: Sent[] = []
  let calls = 0
  let closed = 0
  const session: CdpSession = {
    send: async (method, params) => {
      sent.push({method, params})

      if (refuse[method]) throw new Error(refuse[method])

      if (method === 'Target.getTargets') {
        const list = lists[Math.min(calls, lists.length - 1)]
        calls++

        return {targetInfos: list}
      }

      return {}
    },
    close: () => {
      closed++
    }
  }

  return {
    sent,
    closed: () => closed,
    options: {
      cdpPort: 9222,
      extensionId: ID,
      timeoutMs: 1000,
      popupWaitMs: 50,
      browserSocketUrl: async () => 'ws://127.0.0.1:9222/devtools/browser/x',
      browserVersion: async (): Promise<string | undefined> => undefined,
      connect: async (url: string): Promise<CdpSession> => {
        const pageId = /\/devtools\/page\/(.+)$/.exec(url)?.[1]
        if (!pageId) return session

        return {
          send: async () => ({result: {value: kinds[pageId]}}),
          close: () => {}
        }
      }
    }
  }
}

const tab = (targetId: string, url: string) => ({targetId, type: 'tab', url})
const page = (targetId: string, url: string) => ({targetId, type: 'page', url})

describe('pickTabTarget', () => {
  it('takes the tab target on the active url, never its page target', () => {
    expect(
      pickTabTarget(
        [page('P1', 'https://example.com/'), tab('T1', 'https://example.com/')],
        ID,
        'https://example.com/'
      )
    ).toEqual({targetId: 'T1', url: 'https://example.com/'})
  })

  it('without a url takes the one browser tab, an open popup aside', () => {
    expect(
      pickTabTarget([tab('T1', 'https://a.test/'), tab('T2', POPUP)], ID, '')
    ).toEqual({targetId: 'T1', url: 'https://a.test/'})

    expect(
      pickTabTarget(
        [tab('T1', 'https://a.test/'), tab('T2', 'https://b.test/')],
        ID,
        undefined
      )
    ).toBeUndefined()
  })
})

describe('triggerChromiumAction', () => {
  it('activates the tab, clicks the action on it and finds the popup', async () => {
    const before = [tab('T1', 'https://example.com/')]
    const browser = fakeBrowser(
      [before, [...before, page('P9', POPUP), tab('T9', POPUP)]],
      {},
      {P9: 'popup'}
    )

    const outcome = await triggerChromiumAction({
      ...browser.options,
      tabUrl: 'https://example.com/'
    })

    expect(outcome).toEqual({
      ok: true,
      tabUrl: 'https://example.com/',
      page: {url: POPUP, kind: 'popup'}
    })

    expect(
      browser.sent.filter((s) => s.method !== 'Target.getTargets')
    ).toEqual([
      {method: 'Target.activateTarget', params: {targetId: 'T1'}},
      {method: 'Extensions.triggerAction', params: {id: ID, targetId: 'T1'}}
    ])

    expect(browser.closed()).toBe(1)
  })

  const click = (
    lists: Array<Array<Record<string, unknown>>>,
    kinds: Record<string, string>
  ) =>
    triggerChromiumAction({
      ...fakeBrowser(lists, {}, kinds).options,
      tabUrl: 'https://example.com/'
    })
  const site = tab('T1', 'https://example.com/')

  it('tells a side panel from a popup by what the page says', async () => {
    expect(
      await click([[site], [site, page('P9', PANEL)]], {P9: 'sidebar'})
    ).toEqual({
      ok: true,
      tabUrl: 'https://example.com/',
      page: {url: PANEL, kind: 'sidebar'}
    })
  })

  it('names the side panel a second click closed', async () => {
    expect(
      await click([[site, page('P9', PANEL)], [site]], {P9: 'sidebar'})
    ).toEqual({
      ok: true,
      tabUrl: 'https://example.com/',
      closedSidebarUrl: PANEL
    })
  })

  it('a popup that went away is not a closed side panel', async () => {
    expect(
      await click([[site, page('P9', POPUP)], [site]], {P9: 'popup'})
    ).toEqual({ok: true, tabUrl: 'https://example.com/'})
  })

  it('a tab that onClicked opened is neither', async () => {
    expect(
      await click([[site], [site, page('P9', PANEL)]], {P9: 'other'})
    ).toEqual({ok: true, tabUrl: 'https://example.com/'})
  })

  it('carries a page that never said what it is, with no kind', async () => {
    expect(await click([[site], [site, page('P9', PANEL)]], {})).toEqual({
      ok: true,
      tabUrl: 'https://example.com/',
      page: {url: PANEL}
    })
  })

  it('names no popup when the click opened none, so onClicked took it', async () => {
    const browser = fakeBrowser([[tab('T1', 'https://example.com/')]])

    expect(
      await triggerChromiumAction({
        ...browser.options,
        tabUrl: 'https://example.com/'
      })
    ).toEqual({ok: true, tabUrl: 'https://example.com/'})
  })

  it('an extension page already open is not taken for the popup', async () => {
    const list = [tab('T1', 'https://example.com/'), page('P1', POPUP)]
    const browser = fakeBrowser([list])

    const outcome = await triggerChromiumAction({
      ...browser.options,
      tabUrl: 'https://example.com/'
    })

    expect(outcome).toEqual({ok: true, tabUrl: 'https://example.com/'})
  })

  it('carries the browser refusal when triggerAction is missing', async () => {
    const browser = fakeBrowser([[tab('T1', 'https://example.com/')]], {
      'Extensions.triggerAction': "'Extensions.triggerAction' wasn't found"
    })

    const outcome = await triggerChromiumAction({
      ...browser.options,
      tabUrl: 'https://example.com/'
    })

    expect(outcome.ok).toBe(false)
    expect(outcome.ok === false && outcome.reason).toContain(
      "'Extensions.triggerAction' wasn't found"
    )

    expect(browser.closed()).toBe(1)
  })

  it.each([
    'Method not allowed',
    "'Extensions.triggerAction' wasn't found"
  ])('names the version found and the one needed for %s', async (answer) => {
    const browser = fakeBrowser([[tab('T1', 'https://example.com/')]], {
      'Extensions.triggerAction': answer
    })

    const outcome = await triggerChromiumAction({
      ...browser.options,
      browser: 'chromium',
      browserVersion: async () => '146.0.7670.0',
      tabUrl: 'https://example.com/'
    })

    expect(outcome).toEqual({
      ok: false,
      browserTooOld: true,
      reason: `the browser refused Extensions.triggerAction (${answer}). This session runs Chromium 146.0.7670.0, and the simulated toolbar click needs Chromium 149 or later over the debugging port`
    })
  })

  it('still names the version needed when the browser hides its own', async () => {
    const browser = fakeBrowser([[tab('T1', 'https://example.com/')]], {
      'Extensions.triggerAction': 'Method not allowed'
    })

    const outcome = await triggerChromiumAction({
      ...browser.options,
      browserVersion: async () => {
        throw new Error('gone')
      },
      tabUrl: 'https://example.com/'
    })

    expect(outcome).toEqual({
      ok: false,
      browserTooOld: true,
      reason:
        'the browser refused Extensions.triggerAction (Method not allowed). The simulated toolbar click needs Chromium 149 or later over the debugging port'
    })
  })

  it('blames no version when a new enough browser refuses', async () => {
    const browser = fakeBrowser([[tab('T1', 'https://example.com/')]], {
      'Extensions.triggerAction': 'Method not allowed'
    })

    const outcome = await triggerChromiumAction({
      ...browser.options,
      browserVersion: async () => '158.0.8104.0',
      tabUrl: 'https://example.com/'
    })

    expect(outcome).toEqual({
      ok: false,
      reason:
        'the browser refused Extensions.triggerAction (Method not allowed)'
    })
  })

  it('adds no version advice to a refusal about the tab', async () => {
    const browser = fakeBrowser([[tab('T1', 'https://example.com/')]], {
      'Extensions.triggerAction':
        'Action can only be triggered on a tab target.'
    })

    const outcome = await triggerChromiumAction({
      ...browser.options,
      tabUrl: 'https://example.com/'
    })

    expect(outcome).toEqual({
      ok: false,
      reason:
        'the browser refused Extensions.triggerAction (Action can only be triggered on a tab target.)'
    })
  })

  it('says so when no tab shows the active url', async () => {
    const browser = fakeBrowser([[tab('T1', 'https://other.test/')]])

    const outcome = await triggerChromiumAction({
      ...browser.options,
      tabUrl: 'https://example.com/'
    })

    expect(outcome).toEqual({
      ok: false,
      reason:
        'no browser tab shows https://example.com/, the active tab the extension reported'
    })

    expect(browser.sent.map((s) => s.method)).not.toContain(
      'Extensions.triggerAction'
    )
  })

  it('names the port when the debugger does not answer', async () => {
    const outcome = await triggerChromiumAction({
      cdpPort: 9222,
      extensionId: ID,
      timeoutMs: 100,
      browserSocketUrl: async () => {
        throw new Error('connect ECONNREFUSED')
      }
    })

    expect(outcome).toEqual({
      ok: false,
      reason:
        'the browser debugger on port 9222 did not answer (connect ECONNREFUSED)'
    })
  })
})
