import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {project} from '../../../__spec__/helpers/private-files-project'
import {build} from './helpers/private-files-project'

// A sheet a style block of a page imports stays as written, so it ships
// beside the built page with the files it names itself.

const TIMEOUT = 120_000

const read = (root: string, file: string) =>
  fs.readFileSync(path.join(root, 'dist', 'chrome', file), 'utf8')

const under = (shipped: string[], folder: string) =>
  shipped.filter((name) => name.startsWith(folder)).sort()

describe('the sheets a page imports in its own style blocks', () => {
  it(
    'ships each one beside a page of the manifest, with what the sheet names',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'inline-import',
          version: '1.0.0',
          action: {default_popup: 'popup.html'}
        }),
        'popup.html': [
          '<!doctype html><html><head><style>',
          '/* @import "styles/commented.css"; */',
          '@import url("styles/theme.css") screen;',
          "@import 'styles/my sheet.css';",
          '@import url(styles/bare.css);',
          '@import url(https://example.com/remote.css);',
          'body{margin:0}',
          '</style></head><body></body></html>'
        ].join('\n'),
        'styles/theme.css':
          '@import "nested.css";\n.t{background:url(img/bg.png)}\n',
        'styles/nested.css': '.n{background:url(img/nested.png)}\n',
        'styles/my sheet.css': '.m{color:red}\n',
        'styles/bare.css': '.b{color:blue}\n',
        'styles/commented.css': '.c{color:gray}\n',
        'styles/img/bg.png': 'png-bg',
        'styles/img/nested.png': 'png-nested'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(result.missing).toEqual([])
      expect(under(result.shipped, 'action/')).toEqual([
        'action/styles/bare.css',
        'action/styles/img/bg.png',
        'action/styles/img/nested.png',
        'action/styles/my sheet.css',
        'action/styles/nested.css',
        'action/styles/theme.css'
      ])

      expect(read(root, 'action/styles/theme.css')).toBe(
        '@import "nested.css";\n.t{background:url(img/bg.png)}\n'
      )

      expect(read(root, 'action/index.html')).toContain(
        [
          '@import url("styles/theme.css") screen;',
          "@import 'styles/my sheet.css';",
          '@import url(styles/bare.css);',
          '@import url(https://example.com/remote.css);'
        ].join('\n')
      )
    },
    TIMEOUT
  )

  it(
    'ships them beside a page a page of the manifest links to',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'inline-import-linked',
          version: '1.0.0',
          action: {default_popup: 'popup.html'}
        }),
        'popup.html':
          '<!doctype html><html><head></head><body><a href="pages/about.html">about</a></body></html>',
        'pages/about.html':
          '<!doctype html><html><head><style>@import "styles/about.css";</style></head><body></body></html>',
        'pages/styles/about.css': '.a{background:url(../img/about.png)}\n',
        'pages/img/about.png': 'png-about'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(under(result.shipped, 'pages/')).toEqual([
        'pages/about.html',
        'pages/img/about.png',
        'pages/styles/about.css'
      ])

      expect(read(root, 'pages/about.html')).toContain(
        '@import "styles/about.css";'
      )
    },
    TIMEOUT
  )

  it(
    'names a sheet a style block imports that the project does not hold',
    async () => {
      const root = project({
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'inline-import-missing',
          version: '1.0.0',
          action: {default_popup: 'popup.html'}
        }),
        'popup.html':
          '<!doctype html><html><head><style>@import "styles/gone.css";</style></head><body></body></html>'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(result.printed).toContain(
        "The page references a stylesheet that doesn't exist."
      )

      expect(result.printed).toContain(path.join('styles', 'gone.css'))
      expect(result.printed).toContain(
        "in the page's style block to point to a file that exists."
      )

      expect(result.printed).not.toContain('href to point to a file')
    },
    TIMEOUT
  )
})
