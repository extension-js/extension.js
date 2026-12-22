import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {project} from '../../../__spec__/helpers/private-files-project'
import {build} from './helpers/private-files-project'

// A file a page names by url() in its own styles ships like the file an
// <img> names, and the built page asks for it where the build put it.

const TIMEOUT = 120_000

const hashless = (text: string) => text.replace(/\.[0-9a-f]{8}\./g, '.HASH.')

const read = (root: string, file: string) =>
  fs.readFileSync(path.join(root, 'dist', 'chrome', file), 'utf8')

const assets = (shipped: string[]) =>
  shipped.filter((name) => name.startsWith('assets/')).sort()

describe('the files a page names in its own styles', () => {
  it(
    'ships each one for a page of the manifest and points the page at it',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'inline-style-files',
          version: '1.0.0',
          action: {default_popup: 'popup.html'},
          options_ui: {page: 'settings/options.html'}
        }),
        'popup.html': [
          '<!doctype html><html><head><style>',
          '.a{background: url("assets/expand-button.png") transparent}',
          '.b{background-image: url(assets/up-arrow.png)}',
          ".c{mask: url('assets/sprite.svg#mask')}",
          '.d{background: url(assets/versioned.png?v=2)}',
          '.e{background: url(data:image/png;base64,AAAA)}',
          '.f{background: url(https://example.com/remote.png)}',
          '.g{fill: url(#gradient)}',
          '</style></head>',
          '<body><p style="background: url(assets/attribute.png)">p</p>',
          '</body></html>'
        ].join('\n'),
        'settings/options.html':
          '<!doctype html><html><head><style>body{background:url(../assets/options.png)}</style></head><body></body></html>',
        'assets/expand-button.png': 'png-expand',
        'assets/up-arrow.png': 'png-arrow',
        'assets/sprite.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
        'assets/versioned.png': 'png-versioned',
        'assets/attribute.png': 'png-attribute',
        'assets/options.png': 'png-options'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(result.printed).not.toContain('NOT SHIPPED')
      expect(result.missing).toEqual([])
      expect(assets(result.shipped)).toEqual([
        'assets/attribute.<hash>.png',
        'assets/expand-button.<hash>.png',
        'assets/options.<hash>.png',
        'assets/sprite.<hash>.svg',
        'assets/up-arrow.<hash>.png',
        'assets/versioned.<hash>.png'
      ])

      const popup = hashless(read(root, 'action/index.html'))

      expect(popup).toContain(
        [
          '.a{background: url("/assets/expand-button.HASH.png") transparent}',
          '.b{background-image: url(/assets/up-arrow.HASH.png)}',
          ".c{mask: url('/assets/sprite.HASH.svg#mask')}",
          '.d{background: url(/assets/versioned.HASH.png?v=2)}',
          '.e{background: url(data:image/png;base64,AAAA)}',
          '.f{background: url(https://example.com/remote.png)}',
          '.g{fill: url(#gradient)}'
        ].join('\n')
      )

      expect(popup).toContain(
        '<p style="background: url(/assets/attribute.HASH.png)">p</p>'
      )

      expect(hashless(read(root, 'options/index.html'))).toContain(
        'body{background:url(/assets/options.HASH.png)}'
      )

      // Each address the pages spell is a file the output holds.
      for (const page of ['action/index.html', 'options/index.html']) {
        for (const match of read(root, page).matchAll(
          /url\(["']?(\/assets\/[^"')?#]+)/g
        )) {
          expect(
            fs.existsSync(path.join(root, 'dist', 'chrome', match[1]))
          ).toBe(true)
        }
      }
    },
    TIMEOUT
  )

  it(
    'ships them for a page a page of the manifest links to',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'inline-style-linked',
          version: '1.0.0',
          action: {default_popup: 'popup.html'}
        }),
        'popup.html':
          '<!doctype html><html><head></head><body><a href="pages/about.html">about</a></body></html>',
        'pages/about.html':
          '<!doctype html><html><head><style>.x{background:url(../assets/about.png)}</style></head><body><p style="background:url(../assets/about-attribute.png)">p</p></body></html>',
        'assets/about.png': 'png-about',
        'assets/about-attribute.png': 'png-about-attribute'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(result.printed).not.toContain('NOT SHIPPED')

      const about = read(root, 'pages/about.html')
      const named = [...about.matchAll(/url\((\/assets\/[^)]+)\)/g)].map(
        (match) => match[1]
      )

      expect(named.map(hashless)).toEqual([
        '/assets/about.HASH.png',
        '/assets/about-attribute.HASH.png'
      ])

      for (const address of named) {
        expect(fs.existsSync(path.join(root, 'dist', 'chrome', address))).toBe(
          true
        )
      }
    },
    TIMEOUT
  )

  it(
    'ships them for a page the build copies as it is written',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'inline-style-copied',
          version: '1.0.0',
          content_scripts: [
            {matches: ['https://example.com/*'], js: ['content.js']}
          ],
          web_accessible_resources: [
            {resources: ['ui/*'], matches: ['https://example.com/*']}
          ]
        }),
        'content.js':
          "const frame = document.createElement('iframe')\nframe.src = chrome.runtime.getURL('ui/panel.html')\ndocument.body.appendChild(frame)\n",
        'ui/panel.html':
          '<!doctype html><html><head><style>.x{background:url("../assets/up.png")}</style></head><body><p style="background:url(../assets/attribute.png)">p</p></body></html>',
        'assets/up.png': 'png-up',
        'assets/attribute.png': 'png-attribute'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(result.printed).not.toContain('NOT SHIPPED')
      expect(read(root, 'ui/panel.html')).toContain('url("../assets/up.png")')
      expect(read(root, 'assets/up.png')).toBe('png-up')
      expect(read(root, 'assets/attribute.png')).toBe('png-attribute')
    },
    TIMEOUT
  )

  it(
    'names a file a style block asks for that the project does not hold',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'inline-style-missing',
          version: '1.0.0',
          action: {default_popup: 'popup.html'}
        }),
        'popup.html':
          '<!doctype html><html><head><style>.x{background:url(assets/gone.png)}</style></head><body></body></html>'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(result.printed).toContain('assets/gone.png')
      expect(read(root, 'action/index.html')).toContain('url(assets/gone.png)')
    },
    TIMEOUT
  )
})
