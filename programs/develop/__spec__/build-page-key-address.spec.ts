import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it, vi} from 'vitest'
import {
  findUnbuildablePageRefs,
  isPageAddress,
  restoreUnbuildablePageRefs,
  withoutUnbuildablePageRefs
} from '../lib/manifest/page-url-suffix'
import {buildProject} from './helpers/build-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function project(manifest: Record<string, unknown>) {
  const root = tempFolder('extjs-page-key-address-')
  const write = (rel: string, contents: string) =>
    fs.writeFileSync(path.join(root, rel), contents)

  write(
    'package.json',
    JSON.stringify({private: true, name: 'page-key-address', version: '0.0.0'})
  )

  write(
    'manifest.json',
    JSON.stringify({
      manifest_version: 3,
      name: 'page-key-address',
      version: '1.0.0',
      ...manifest
    })
  )

  write(
    'opts.html',
    '<!doctype html><html><head><title>options</title></head><body>options</body></html>'
  )

  return root
}

function filesOf(dist: string): string[] {
  return (fs.readdirSync(dist, {recursive: true}) as string[])
    .filter((file) => fs.statSync(path.join(dist, file)).isFile())
    .map((file) => file.split(path.sep).join('/'))
    .sort()
}

const addresses = {
  action: {default_popup: 'https://example.com/popup.html?x=1#y'},
  devtools_page: '//example.com/devtools.html',
  chrome_url_overrides: {newtab: 'chrome://version/'},
  options_ui: {page: 'opts.html#general'}
}

describe('a manifest page key that holds an address', () => {
  it.each([
    'chrome',
    'firefox'
  ] as const)('ships the address as written with one warning a key on %s', async (browser) => {
    const root = project(addresses)
    const summary = await buildProject(root, {mode: 'production', browser})
    const dist = path.join(root, 'dist', browser)
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dist, 'manifest.json'), 'utf-8')
    )

    expect(summary.errors_count).toBe(0)
    expect(manifest.action).toEqual(addresses.action)
    expect(manifest.devtools_page).toBe(addresses.devtools_page)
    expect(manifest.chrome_url_overrides).toEqual(
      addresses.chrome_url_overrides
    )

    // The page beside them is a file of the project and still builds.
    expect(manifest.options_ui).toEqual({page: 'options/index.html#general'})
    expect(
      filesOf(dist).filter((file) => file.endsWith('.html')),
      'no page is compiled for an address'
    ).toEqual(['options/index.html'])

    const warned = (summary.warnings || []).filter((text) =>
      text.includes('holds an address')
    )

    expect(warned).toHaveLength(3)

    for (const field of [
      'action.default_popup',
      'devtools_page',
      'chrome_url_overrides.newtab'
    ]) {
      expect(
        warned.filter((text) => text.includes(field)),
        field
      ).toHaveLength(1)
    }
  }, 120_000)

  it('fails a key that holds only a fragment, and says so', async () => {
    const root = project({action: {default_popup: '#only'}})
    const printed: string[] = []

    const capture = (...args: unknown[]) => {
      printed.push(args.map(String).join(' '))
    }

    const logSpy = vi.spyOn(console, 'log').mockImplementation(capture)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(capture)
    let failure: unknown

    try {
      await buildProject(root, {mode: 'production', exitOnError: false})
    } catch (error) {
      failure = error
    } finally {
      logSpy.mockRestore()
      errorSpy.mockRestore()
    }

    const rendered = printed.join('\n').replace(/\u001b\[[0-9;]*m/g, '')

    expect(String(failure)).toMatch(/Build failed with errors/)
    expect(rendered).toMatch(/Build failed with 1 error\./)
    expect(rendered).toContain('names no file, only a query or a fragment')
    expect(rendered).toContain('#only')
    expect(rendered).not.toContain('NOT FOUND')
  }, 120_000)
})

describe('telling an address from a file in a page key', () => {
  it('reads a scheme or a protocol-relative prefix as an address', () => {
    for (const value of [
      'https://example.com/a.html',
      'chrome://newtab/',
      'about:blank',
      'moz-extension://id/a.html',
      '//example.com/a.html',
      ' https://example.com/a.html'
    ]) {
      expect(isPageAddress(value), value).toBe(true)
    }

    for (const value of [
      'popup.html',
      './pages/popup.html',
      '/popup.html',
      'C:\\pages\\popup.html',
      'pages/a:b.html',
      'popup.html#https://example.com'
    ]) {
      expect(isPageAddress(value), value).toBe(false)
    }
  })

  it('lists single page keys only, and leaves page lists alone', () => {
    const manifest = {
      ...addresses,
      background: {page: '?only=query'},
      sandbox: {pages: ['https://example.com/s.html']},
      chrome_settings_overrides: {startup_pages: ['https://example.com/']}
    }

    expect(findUnbuildablePageRefs(manifest)).toEqual([
      {
        field: 'action.default_popup',
        value: 'https://example.com/popup.html?x=1#y',
        kind: 'address'
      },
      {field: 'background.page', value: '?only=query', kind: 'suffix-only'},
      {
        field: 'devtools_page',
        value: '//example.com/devtools.html',
        kind: 'address'
      },
      {
        field: 'chrome_url_overrides.newtab',
        value: 'chrome://version/',
        kind: 'address'
      }
    ])
  })

  it('takes the references out and writes them back as written', () => {
    const authored = {
      name: 'x',
      action: {default_popup: 'https://example.com/p.html', default_title: 't'},
      devtools_page: 'about:blank',
      options_ui: {page: 'opts.html'}
    }
    const stripped = withoutUnbuildablePageRefs(authored)

    expect(stripped).toEqual({
      name: 'x',
      action: {default_title: 't'},
      options_ui: {page: 'opts.html'}
    })

    expect(
      restoreUnbuildablePageRefs(
        {...stripped, options_ui: {page: 'options/index.html'}},
        authored
      )
    ).toEqual({...authored, options_ui: {page: 'options/index.html'}})
  })

  it('returns the manifest itself when every page key names a file', () => {
    const manifest = {action: {default_popup: 'popup.html#a'}}

    expect(withoutUnbuildablePageRefs(manifest)).toBe(manifest)
    expect(restoreUnbuildablePageRefs(manifest, manifest)).toBe(manifest)
  })
})
