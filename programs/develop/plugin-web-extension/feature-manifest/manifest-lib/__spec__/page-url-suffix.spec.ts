import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import type {Manifest} from '../../../../types'
import {buildCanonicalManifestWithOverrides} from '../manifest'

const roots: string[] = []

function project(files: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-built-suffix-'))
  roots.push(root)

  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
    fs.writeFileSync(path.join(root, file), '<!doctype html>')
  }

  return root
}

function canonical(
  root: string,
  manifest: Record<string, unknown>,
  browser: string
) {
  return buildCanonicalManifestWithOverrides(
    path.join(root, 'manifest.json'),
    manifest as unknown as Manifest,
    browser as never,
    root
  ).manifest as unknown as Record<string, unknown>
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, {recursive: true, force: true})
  }
})

describe('a built manifest whose page keys carry a query or a fragment', () => {
  const mv3 = {
    manifest_version: 3,
    name: 'x',
    version: '1.0.0',
    action: {default_popup: 'index.html#popup'},
    options_ui: {page: 'opts.html?tab=a#x'},
    devtools_page: 'devtools.html#dt',
    side_panel: {default_path: 'panel.html#/route/a'},
    chrome_url_overrides: {newtab: 'index.html', history: 'history.html?h=1'},
    sandbox: {pages: ['one.html#1', 'two.html']}
  }
  const pages = [
    'index.html',
    'opts.html',
    'devtools.html',
    'panel.html',
    'history.html',
    'one.html',
    'two.html'
  ]

  it.each([
    'chrome',
    'edge'
  ])('names the compiled page and keeps each suffix for %s', (browser) => {
    const result = canonical(project(pages), mv3, browser)

    expect(result.action).toEqual({default_popup: 'action/index.html#popup'})
    expect(result.options_ui).toEqual({page: 'options/index.html?tab=a#x'})
    expect(result.devtools_page).toBe('devtools/index.html#dt')
    expect(result.side_panel).toEqual({
      default_path: 'sidebar/index.html#/route/a'
    })

    expect(result.chrome_url_overrides).toEqual({
      newtab: 'chrome_url_overrides/newtab.html',
      history: 'chrome_url_overrides/history.html?h=1'
    })

    expect(result.sandbox).toEqual({
      pages: ['sandbox/page-0.html#1', 'sandbox/page-1.html']
    })
  })

  it('carries the suffix onto the key a Firefox build folds the panel into', () => {
    const result = canonical(project(pages), mv3, 'firefox')

    expect(result).not.toHaveProperty('side_panel')
    expect(result.sidebar_action).toEqual({
      default_panel: 'sidebar/index.html#/route/a'
    })

    expect(result.action).toEqual({default_popup: 'action/index.html#popup'})
  })

  it('keeps each key its own suffix when two keys share one page', () => {
    const result = canonical(
      project(['shared.html', 'bg.html']),
      {
        manifest_version: 2,
        name: 'x',
        version: '1.0.0',
        browser_action: {default_popup: 'shared.html#a'},
        page_action: {default_popup: './shared.html?b=1'},
        options_page: 'shared.html',
        background: {page: 'bg.html#bg'}
      },
      'firefox'
    )

    expect(result.browser_action).toEqual({
      default_popup: 'action/index.html#a'
    })

    expect(result.page_action).toEqual({default_popup: 'action/index.html?b=1'})
    expect(result.options_page).toBe('options/index.html')
    expect(result.background).toEqual({page: 'background/index.html#bg'})
  })

  it('names the copy public/ ships and keeps the suffix on it', () => {
    const result = canonical(
      project(['public/pub.html', 'public/dt.html']),
      {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        action: {default_popup: 'pub.html#from-public'},
        devtools_page: 'public/dt.html?d=1'
      },
      'chrome'
    )

    expect(result.action).toEqual({default_popup: 'pub.html#from-public'})
    expect(result.devtools_page).toBe('dt.html?d=1')
  })

  it('leaves an address in a startup page list whole', () => {
    const result = canonical(
      project(['start.html']),
      {
        manifest_version: 2,
        name: 'x',
        version: '1.0.0',
        chrome_settings_overrides: {
          startup_pages: ['https://example.com/?s#p', 'start.html#local']
        }
      },
      'firefox'
    )

    expect(result.chrome_settings_overrides).toEqual({
      startup_pages: [
        'https://example.com/?s#p',
        'chrome_settings_overrides/startup-1.html#local'
      ]
    })
  })
})
