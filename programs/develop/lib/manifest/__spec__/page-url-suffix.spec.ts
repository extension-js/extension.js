import {describe, expect, it} from 'vitest'
import {
  restorePageUrlSuffixes,
  splitPageUrlSuffix,
  stripPageUrlSuffixes,
  withoutPageUrlSuffix
} from '../page-url-suffix'

describe('splitPageUrlSuffix', () => {
  it.each([
    ['index.html#popup', 'index.html', '#popup'],
    ['opts.html?tab=a#x', 'opts.html', '?tab=a#x'],
    ['popup/index.html#/route/a?x=1', 'popup/index.html', '#/route/a?x=1'],
    ['/root.html?next=/a/b', '/root.html', '?next=/a/b'],
    ['public/page.html#', 'public/page.html', '#'],
    ['index.html', 'index.html', '']
  ])('cuts %s at the first ? or #', (ref, file, suffix) => {
    expect(splitPageUrlSuffix(ref)).toEqual({path: file, suffix})
    expect(withoutPageUrlSuffix(ref)).toBe(file)
  })

  it.each([
    'https://example.com/popup.html?a=1#remote',
    'chrome://version/#x',
    'moz-extension://abc/page.html#x',
    '//example.com/page.html?x'
  ])('leaves the address %s whole', (address) => {
    expect(splitPageUrlSuffix(address)).toEqual({path: address, suffix: ''})
  })

  it('leaves a reference that is only a suffix alone', () => {
    expect(splitPageUrlSuffix('#only')).toEqual({path: '#only', suffix: ''})
    expect(splitPageUrlSuffix('?q')).toEqual({path: '?q', suffix: ''})
  })
})

const authored = {
  manifest_version: 3,
  name: 'x',
  homepage_url: 'https://example.com/#home',
  icons: {16: 'icon.png?v=1'},
  action: {default_popup: 'index.html#popup', default_icon: 'a.png#i'},
  browser_action: {default_popup: 'index.html?b'},
  page_action: {default_popup: 'pa.html#pa'},
  options_ui: {page: 'opts.html?tab=a#x', open_in_tab: true},
  options_page: 'legacy.html#legacy',
  devtools_page: 'devtools.html#dt',
  side_panel: {default_path: 'panel.html#home'},
  sidebar_action: {default_panel: 'side.html?s'},
  background: {page: 'bg.html#bg', scripts: ['bg.js?x']},
  chrome_url_overrides: {
    newtab: 'index.html',
    history: 'history.html#h',
    bookmarks: 'bm.html?b'
  },
  sandbox: {pages: ['one.html#1', 'two.html']},
  chrome_settings_overrides: {
    homepage: 'https://example.com/#h',
    startup_pages: ['https://example.com/?s#p', 'start.html#local']
  },
  content_scripts: [{js: ['content.js?c'], matches: ['<all_urls>']}],
  web_accessible_resources: ['page.html#war']
}

describe('stripPageUrlSuffixes', () => {
  it('cuts every page key and leaves every other value as written', () => {
    expect(stripPageUrlSuffixes(authored)).toEqual({
      ...authored,
      action: {default_popup: 'index.html', default_icon: 'a.png#i'},
      browser_action: {default_popup: 'index.html'},
      page_action: {default_popup: 'pa.html'},
      options_ui: {page: 'opts.html', open_in_tab: true},
      options_page: 'legacy.html',
      devtools_page: 'devtools.html',
      side_panel: {default_path: 'panel.html'},
      sidebar_action: {default_panel: 'side.html'},
      background: {page: 'bg.html', scripts: ['bg.js?x']},
      chrome_url_overrides: {
        newtab: 'index.html',
        history: 'history.html',
        bookmarks: 'bm.html'
      },
      sandbox: {pages: ['one.html', 'two.html']},
      chrome_settings_overrides: {
        homepage: 'https://example.com/#h',
        startup_pages: ['https://example.com/?s#p', 'start.html']
      }
    })
  })

  it('returns the same object when no page key carries a suffix', () => {
    const bare = Object.freeze({
      action: Object.freeze({default_popup: 'index.html'}),
      sandbox: Object.freeze({pages: Object.freeze(['one.html'])})
    })

    expect(stripPageUrlSuffixes(bare)).toBe(bare)
  })

  it('never changes the manifest it was given', () => {
    const frozen = JSON.parse(JSON.stringify(authored))
    const before = JSON.stringify(frozen)

    stripPageUrlSuffixes(frozen)

    expect(JSON.stringify(frozen)).toBe(before)
  })

  it('reads a mistyped manifest without throwing', () => {
    const mistyped = {
      action: 'index.html#x',
      sandbox: {pages: 'one.html#1'},
      chrome_url_overrides: ['a.html#x'],
      options_ui: {page: 7}
    }

    expect(stripPageUrlSuffixes(mistyped)).toBe(mistyped)
    expect(stripPageUrlSuffixes(undefined)).toBeUndefined()
  })
})

describe('restorePageUrlSuffixes', () => {
  it('writes each suffix back on the path the build gave its key', () => {
    const built = {
      action: {default_popup: 'action/index.html'},
      options_ui: {page: 'options/index.html', open_in_tab: true},
      devtools_page: 'devtools/index.html',
      background: {page: 'background/index.html'},
      chrome_url_overrides: {
        newtab: 'chrome_url_overrides/newtab.html',
        history: 'chrome_url_overrides/history.html'
      },
      sandbox: {pages: ['sandbox/page-0.html', 'sandbox/page-1.html']},
      chrome_settings_overrides: {
        startup_pages: [
          'https://example.com/?s#p',
          'chrome_settings_overrides/startup-1.html'
        ]
      }
    }

    expect(restorePageUrlSuffixes(built, authored)).toEqual({
      action: {default_popup: 'action/index.html#popup'},
      options_ui: {page: 'options/index.html?tab=a#x', open_in_tab: true},
      devtools_page: 'devtools/index.html#dt',
      background: {page: 'background/index.html#bg'},
      chrome_url_overrides: {
        newtab: 'chrome_url_overrides/newtab.html',
        history: 'chrome_url_overrides/history.html#h'
      },
      sandbox: {pages: ['sandbox/page-0.html#1', 'sandbox/page-1.html']},
      chrome_settings_overrides: {
        startup_pages: [
          'https://example.com/?s#p',
          'chrome_settings_overrides/startup-1.html#local'
        ]
      }
    })
  })

  it('returns the built manifest itself when nothing carried a suffix', () => {
    const built = {action: {default_popup: 'action/index.html'}}

    expect(
      restorePageUrlSuffixes(built, {action: {default_popup: 'index.html'}})
    ).toBe(built)
  })
})
