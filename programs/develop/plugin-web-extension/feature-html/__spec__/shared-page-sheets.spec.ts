import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {listOutput} from '../../../__spec__/helpers/compile-harness'
import {project} from '../../../__spec__/helpers/private-files-project'
import {build} from './helpers/private-files-project'

// A stylesheet several pages link ships once, and every page still applies
// its sheets in the order its markup names them.

const TIMEOUT = 120_000

const page = (head: string, body = '') =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`

const sheet = (href: string, more = '') =>
  `<link rel="stylesheet"${more} href="${href}">`

// The stylesheets a built page links, in order.
function linkedSheets(root: string, name: string): string[] {
  const html = fs.readFileSync(path.join(root, 'dist', 'chrome', name), 'utf8')

  return [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/g)]
    .map(([, href]) => href)
    .filter((href) => !href.endsWith('dialog-floor.css'))
}

describe('a stylesheet more than one page links', () => {
  it(
    'is emitted once, in the place each page linked it',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'shared-sheets',
          version: '1.0.0',
          action: {default_popup: 'popup/index.html'},
          options_ui: {page: 'options/index.html'}
        }),
        'css/theme.css': '.theme{background:url(./bg.png)}\n',
        'css/bg.png': 'png'.repeat(4000),
        'popup/index.html': page(
          sheet('./reset.css') +
            sheet('../css/theme.css', ' media="screen"') +
            sheet('./popup.css'),
          '<script src="./popup.js"></script>'
        ),
        'popup/reset.css': '.reset{margin:0}\n',
        'popup/popup.css': '.popup{color:red}\n',
        'popup/popup.js': 'import "./from-script.css"\nconsole.log(1)\n',
        'popup/from-script.css': '.from-script{color:green}\n',
        'options/index.html': page(sheet('../css/theme.css')),
        'pages/deep/solo.html': page(sheet('./solo.css')),
        'pages/deep/solo.css': '.solo{color:blue}\n',
        'pages/deep/late.html': page('', sheet('../../css/theme.css'))
      })
      const result = await build(root)
      const out = listOutput(path.join(root, 'dist', 'chrome'))
      const holding = (text: string) =>
        Object.keys(out)
          .filter((name) => name.endsWith('.css') && out[name].includes(text))
          .sort()

      expect(result.errors).toBe(0)
      expect(holding('.theme')).toEqual(['shared/styles/theme.css'])
      expect(holding('.popup')).toEqual(['action/index.popup.css'])
      expect(holding('.solo')).toEqual(['pages/deep/solo.css'])
      expect(out['action/index.css']).toMatch(/\.from-script.*\.reset/s)

      expect(linkedSheets(root, 'action/index.html')).toEqual([
        'action/index.css',
        'shared/styles/theme.css',
        'action/index.popup.css'
      ])

      expect(
        fs.readFileSync(
          path.join(root, 'dist', 'chrome', 'action', 'index.html'),
          'utf8'
        )
      ).toContain(
        '<link rel="stylesheet" media="screen" href="/shared/styles/theme.css">'
      )

      expect(linkedSheets(root, 'options/index.html')).toEqual([
        'shared/styles/theme.css'
      ])

      expect(linkedSheets(root, 'pages/deep/solo.html')).toEqual([
        'pages/deep/solo.css'
      ])

      expect(linkedSheets(root, 'pages/deep/late.html')).toEqual([
        'shared/styles/theme.css'
      ])

      // The image the shared sheet names is found from where the sheet ships.
      const [, image] =
        out['shared/styles/theme.css'].match(/url\(\/([^)]+)\)/) || []

      expect(
        image && fs.existsSync(path.join(root, 'dist', 'chrome', image))
      ).toBe(true)
    },
    TIMEOUT
  )
})
