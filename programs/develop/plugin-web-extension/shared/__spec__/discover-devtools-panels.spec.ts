import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {writeProjectFiles} from '../../../__spec__/helpers/extension-project'
import {discoverDevtoolsPanelPages} from '../discover-devtools-panels'

describe('discoverDevtoolsPanelPages', () => {
  const roots: string[] = []

  function makeProject(files: Record<string, string>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-panels-'))
    roots.push(root)

    writeProjectFiles(root, files)

    return root
  }

  afterEach(() => {
    for (const root of roots.splice(0)) {
      fs.rmSync(root, {recursive: true, force: true})
    }
  })

  it('finds a panel page referenced from the devtools script', () => {
    const root = makeProject({
      'manifest.json': JSON.stringify({devtools_page: 'devtools.html'}),
      'devtools.html': '<script src="devtools.js"></script>',
      'devtools.js':
        'chrome.devtools.panels.create("P", "", "panel.html", function() {})',
      'panel.html': '<html></html>'
    })

    expect(
      discoverDevtoolsPanelPages(path.join(root, 'manifest.json'))
    ).toEqual({panel: path.join(root, 'panel.html')})
  })

  it('reads the devtools page in front of a query or a fragment', () => {
    const root = makeProject({
      'manifest.json': JSON.stringify({devtools_page: 'devtools.html?d=1#dt'}),
      'devtools.html': '<script src="devtools.js"></script>',
      'devtools.js':
        'chrome.devtools.panels.create("P", "", "panel.html", function() {})',
      'panel.html': '<html></html>'
    })

    expect(
      discoverDevtoolsPanelPages(path.join(root, 'manifest.json'))
    ).toEqual({panel: path.join(root, 'panel.html')})
  })

  it('resolves nested panel paths against the extension root', () => {
    const root = makeProject({
      'manifest.json': JSON.stringify({
        devtools_page: 'devtools/devtools.html'
      }),
      'devtools/devtools.html': '<script src="devtools.js"></script>',
      'devtools/devtools.js':
        'chrome.devtools.panels.create("P", "", "devtools/panel/panel.html", cb)',
      'devtools/panel/panel.html': '<html></html>'
    })

    expect(
      discoverDevtoolsPanelPages(path.join(root, 'manifest.json'))
    ).toEqual({
      'devtools/panel/panel': path.join(root, 'devtools/panel/panel.html')
    })
  })

  it('follows relative imports and TypeScript source siblings', () => {
    const root = makeProject({
      'manifest.json': JSON.stringify({devtools_page: 'devtools.html'}),
      'devtools.html': '<script src="devtools.js"></script>',
      'devtools.ts': 'import "./register-panel"',
      'register-panel.ts':
        'chrome.devtools.panels.create("P", "", "panel.html", () => {})',
      'panel.html': '<html></html>'
    })

    expect(
      discoverDevtoolsPanelPages(path.join(root, 'manifest.json'))
    ).toEqual({panel: path.join(root, 'panel.html')})
  })

  it('ignores missing pages, non-html literals and escapes above the root', () => {
    const root = makeProject({
      'manifest.json': JSON.stringify({devtools_page: 'devtools.html'}),
      'devtools.html': '<script src="devtools.js"></script>',
      'devtools.js': [
        'chrome.devtools.panels.create("A", "", "missing.html", cb)',
        'chrome.devtools.panels.create("B", "", "panel.js", cb)',
        'chrome.devtools.panels.create("C", "", "../outside.html", cb)'
      ].join('\n'),
      'panel.js': ''
    })

    expect(
      discoverDevtoolsPanelPages(path.join(root, 'manifest.json'))
    ).toEqual({})
  })

  it('finds panels behind a browser-prefixed devtools page', () => {
    const files = {
      'devtools.html': '<script src="devtools.js"></script>',
      'devtools.js':
        'chrome.devtools.panels.create("P", "", "panel.html", function() {})',
      'panel.html': '<html></html>'
    }
    const gecko = makeProject({
      ...files,
      'manifest.json': JSON.stringify({
        'firefox:devtools_page': 'devtools.html'
      })
    })
    expect(
      discoverDevtoolsPanelPages(path.join(gecko, 'manifest.json'), 'firefox')
    ).toEqual({panel: path.join(gecko, 'panel.html')})

    // A chromium: key covers the whole chromium family, edge included.
    const chromium = makeProject({
      ...files,
      'manifest.json': JSON.stringify({
        'chromium:devtools_page': 'devtools.html'
      })
    })
    expect(
      discoverDevtoolsPanelPages(path.join(chromium, 'manifest.json'), 'edge')
    ).toEqual({panel: path.join(chromium, 'panel.html')})

    // Another browser's prefix stays out of this build.
    expect(
      discoverDevtoolsPanelPages(path.join(gecko, 'manifest.json'), 'chrome')
    ).toEqual({})
  })

  it('returns nothing without a devtools page', () => {
    const root = makeProject({
      'manifest.json': JSON.stringify({name: 'no devtools'})
    })
    expect(
      discoverDevtoolsPanelPages(path.join(root, 'manifest.json'))
    ).toEqual({})
  })
})
