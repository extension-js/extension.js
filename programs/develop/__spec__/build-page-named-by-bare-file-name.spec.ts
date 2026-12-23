import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {extractPageNameLiterals} from '../plugin-web-extension/feature-scripts/steps/trace-runtime-loaded-files'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A project opens its pages through a helper of its own, so the names sit
// in a constant, a class field or an argument and no browser call holds them.

const tempFolder = trackTempFolders()

describe('a page named by a bare file name', () => {
  it('reads a whole string and a name a query follows', () => {
    expect(
      extractPageNameLiterals(
        [
          "const A = 'changelog.html'",
          `open(\`migrate.html?\${params}\`)`,
          'open("guide.html#top")',
          "const site = 'https://example.com/index.html'",
          "const kind = '.html'",
          '// open("commented.html")'
        ].join('\n')
      )
    ).toEqual(['changelog.html', 'migrate.html', 'guide.html'])
  })

  it('ships each page the worker names and none a content script names', async () => {
    const root = tempFolder('extjs-page-bare-name-')
    const page = (name: string) =>
      `<!doctype html><html><body>${name}</body></html>\n`

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'page-bare-name',
        version: '0.0.0'
      }),
      'src/manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'page-bare-name',
        version: '1.0.0',
        background: {service_worker: 'lib/bg.js'},
        content_scripts: [{matches: ['https://example.com/*'], js: ['cs.js']}]
      }),
      'src/lib/paths.js': "export const ChangelogPagePath = 'changelog.html'\n",
      'src/lib/tabs.js':
        "export const openTab = (file) => chrome.tabs.create({url: chrome.runtime.getURL(file ?? '')})\n",
      'src/lib/bg.js': [
        "import {ChangelogPagePath} from './paths'",
        "import {openTab} from './tabs'",
        'class OffscreenService {',
        "  static PATH = 'offscreen.html'",
        '  create() {',
        "    return chrome.offscreen.createDocument({url: OffscreenService.PATH, reasons: ['CLIPBOARD'], justification: 'copy'})",
        '  }',
        '}',
        'const params = new URLSearchParams({a: String(Date.now())})',
        'openTab(ChangelogPagePath)',
        `openTab(\`migrate.html?\${params}\`)`,
        'new OffscreenService().create()',
        ''
      ].join('\n'),
      'src/cs.js': "location.pathname.endsWith('site.html')\n",
      'src/changelog.html': page('changelog'),
      'src/migrate.html': page('migrate'),
      'src/offscreen.html':
        '<!doctype html><html><body><script type="module" src="lib/off.js"></script></body></html>\n',
      'src/lib/off.js': "document.title = 'OFFSCREEN_RAN'\n",
      'src/site.html': page('site'),
      'src/unnamed.html': page('unnamed')
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')

    expect(summary.errors_count).toBe(0)
    expect(
      fs
        .readdirSync(out)
        .filter((name) => name.endsWith('.html'))
        .sort()
    ).toEqual(['changelog.html', 'migrate.html', 'offscreen.html'])

    // The script the page names ships where the page asks for it.
    expect(fs.readFileSync(path.join(out, 'lib', 'off.js'), 'utf8')).toContain(
      'OFFSCREEN_RAN'
    )
  }, 120_000)
})
