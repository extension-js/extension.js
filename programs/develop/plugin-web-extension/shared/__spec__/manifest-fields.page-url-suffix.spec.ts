import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {getResolvedManifestFieldsData} from '../manifest-fields'

const roots: string[] = []

function makeProject(manifest: Record<string, unknown>, files: string[] = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-page-suffix-'))
  roots.push(dir)

  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true})
    fs.writeFileSync(path.join(dir, file), '<!doctype html>')
  }

  const manifestPath = path.join(dir, 'manifest.json')
  fs.writeFileSync(manifestPath, JSON.stringify(manifest))

  return {dir, manifestPath}
}

function htmlOf(manifestPath: string, browser: 'chrome' | 'firefox') {
  const html = getResolvedManifestFieldsData({manifestPath, browser}).html

  return Object.fromEntries(
    Object.entries(html as Record<string, unknown>).filter(([, file]) => file)
  )
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, {recursive: true, force: true})
  }
})

describe('page keys that carry a query or a fragment', () => {
  it('resolves every Manifest V3 page to the file in front of the suffix', () => {
    const {dir, manifestPath} = makeProject({
      manifest_version: 3,
      name: 'x',
      version: '1.0.0',
      action: {default_popup: 'index.html#popup'},
      options_ui: {page: 'opts.html?tab=a#x'},
      devtools_page: 'devtools.html#dt',
      side_panel: {default_path: 'ui/panel.html#/route/a'},
      chrome_url_overrides: {
        newtab: 'index.html',
        history: 'history.html?h=1',
        bookmarks: '/bm.html#b'
      },
      sandbox: {pages: ['one.html#1', 'two.html']}
    })

    expect(htmlOf(manifestPath, 'chrome')).toEqual({
      'action/index': path.join(dir, 'index.html'),
      'options/index': path.join(dir, 'opts.html'),
      'devtools/index': path.join(dir, 'devtools.html'),
      'sidebar/index': path.join(dir, 'ui', 'panel.html'),
      'chrome_url_overrides/newtab': path.join(dir, 'index.html'),
      'chrome_url_overrides/history': path.join(dir, 'history.html'),
      'chrome_url_overrides/bookmarks': path.join(dir, 'bm.html'),
      'sandbox/page-0': path.join(dir, 'one.html'),
      'sandbox/page-1': path.join(dir, 'two.html')
    })
  })

  it('resolves the Manifest V2 and Firefox page keys the same way', () => {
    const {dir, manifestPath} = makeProject({
      manifest_version: 2,
      name: 'x',
      version: '1.0.0',
      browser_action: {default_popup: 'popup.html#popup'},
      page_action: {default_popup: 'pa.html?p=1'},
      options_page: 'options.html#o',
      sidebar_action: {default_panel: 'side.html#s'},
      background: {page: 'bg.html#bg'}
    })

    expect(htmlOf(manifestPath, 'firefox')).toEqual({
      'action/index': path.join(dir, 'popup.html'),
      'page_action/index': path.join(dir, 'pa.html'),
      'options/index': path.join(dir, 'options.html'),
      'sidebar/index': path.join(dir, 'side.html'),
      'background/index': path.join(dir, 'bg.html')
    })
  })

  it('keeps two keys on one page when only their suffixes differ', () => {
    const shared = {
      manifest_version: 2,
      name: 'x',
      version: '1.0.0',
      browser_action: {default_popup: 'shared.html'},
      page_action: {default_popup: './shared.html'},
      side_panel: {default_path: 'panel.html'},
      sidebar_action: {default_panel: 'panel.html'}
    }
    const bare = makeProject(shared)
    const suffixed = makeProject({
      ...shared,
      browser_action: {default_popup: 'shared.html#a'},
      page_action: {default_popup: './shared.html?b=1'},
      side_panel: {default_path: 'panel.html#home'},
      sidebar_action: {default_panel: 'panel.html?s'}
    })
    const relative = (project: {dir: string; manifestPath: string}) =>
      Object.fromEntries(
        Object.entries(htmlOf(project.manifestPath, 'firefox')).map(
          ([slot, file]) => [slot, path.relative(project.dir, String(file))]
        )
      )

    expect(relative(suffixed)).toEqual(relative(bare))
    expect(relative(suffixed)).toEqual({
      'action/index': 'shared.html',
      'sidebar/index': 'panel.html'
    })
  })

  it('reads the page in front of the suffix even when a file bears the whole name', () => {
    const {dir, manifestPath} = makeProject(
      {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        action: {default_popup: 'index.html#popup'},
        devtools_page: 'devtools.html#dt'
      },
      ['index.html', 'index.html#popup', 'devtools.html', 'devtools.html#dt']
    )

    expect(htmlOf(manifestPath, 'chrome')).toEqual({
      'action/index': path.join(dir, 'index.html'),
      'devtools/index': path.join(dir, 'devtools.html')
    })
  })

  it('leaves a page that lives in public/ to the copier', () => {
    const {manifestPath} = makeProject(
      {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        action: {default_popup: 'pub.html#from-public'},
        devtools_page: 'public/dt.html#dt'
      },
      ['public/pub.html', 'public/dt.html']
    )

    expect(htmlOf(manifestPath, 'chrome')).toEqual({})
  })
})
