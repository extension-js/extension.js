import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {project} from '../../../__spec__/helpers/private-files-project'
import {build} from './helpers/private-files-project'

// The sheet a page's links compile to sits where the author linked it, so
// a style block written after the link still comes after it.

const TIMEOUT = 120_000

const page = (head: string, body = '') =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`

const manifest = (name: string) =>
  JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    action: {default_popup: 'popup.html'}
  })

// The sheets and style blocks of a built page's head, in document order.
function headOrder(root: string, file = 'action/index.html') {
  const html = fs.readFileSync(path.join(root, 'dist', 'chrome', file), 'utf8')
  const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'))

  return [...head.matchAll(/<link rel="stylesheet" href="([^"]+)"|<style>/g)]
    .map((match) => match[1] || 'style')
    .map((name) => name.replace(/\.[0-9a-f]{8}\./, '.HASH.'))
}

describe('where a built page links its compiled sheet', () => {
  it(
    'keeps it ahead of a style block the author wrote after the link',
    async () => {
      const root = project({
        'manifest.json': manifest('sheet-then-block'),
        'popup.html': page(
          '<title>t</title><link rel="stylesheet" href="base.css"><style>.x{color:green}</style><script src="popup.js"></script>'
        ),
        'base.css': '.x{color:red}\n',
        'popup.js': 'console.log(1)\n'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(headOrder(root)).toEqual(['/action/index.css', 'style'])
    },
    TIMEOUT
  )

  it(
    'keeps it after a style block the author wrote before the link',
    async () => {
      const root = project({
        'manifest.json': manifest('block-then-sheet'),
        'popup.html': page(
          '<style>.x{color:green}</style><link rel="stylesheet" href="base.css">'
        ),
        'base.css': '.x{color:red}\n'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(headOrder(root)).toEqual(['style', '/action/index.css'])
    },
    TIMEOUT
  )

  it(
    'puts one sheet for two links where the last of them sat',
    async () => {
      const root = project({
        'manifest.json': manifest('two-sheets'),
        'popup.html': page(
          '<link rel="stylesheet" href="a.css"><style>.first{}</style><link rel="stylesheet" href="b.css"><style>.second{}</style>'
        ),
        'a.css': '.a{color:red}\n',
        'b.css': '.b{color:blue}\n'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(headOrder(root)).toEqual(['style', '/action/index.css', 'style'])
    },
    TIMEOUT
  )

  it(
    'closes the head with it when only a script names the sheet',
    async () => {
      const root = project({
        'manifest.json': manifest('script-sheet'),
        'popup.html': page(
          '<style>.x{color:green}</style><script src="popup.js"></script>'
        ),
        'popup.js': 'import "./base.css"\n',
        'base.css': '.x{color:red}\n'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(headOrder(root)).toEqual(['style', '/action/index.css'])
    },
    TIMEOUT
  )

  it(
    'closes the head with it when the only link sits in the body',
    async () => {
      const root = project({
        'manifest.json': manifest('body-sheet'),
        'popup.html': page(
          '<style>.x{color:green}</style>',
          '<link rel="stylesheet" href="base.css"><p class="x">x</p>'
        ),
        'base.css': '.x{color:red}\n'
      })
      const result = await build(root)
      const html = fs.readFileSync(
        path.join(root, 'dist', 'chrome', 'action', 'index.html'),
        'utf8'
      )

      expect(result.errors).toBe(0)
      expect(headOrder(root)).toEqual(['style', '/action/index.css'])
      expect(html.slice(html.indexOf('<body>'))).not.toContain('<link')
    },
    TIMEOUT
  )

  it(
    'keeps the place on a page a page of the manifest links to',
    async () => {
      const root = project({
        'manifest.json': manifest('linked-page-sheet'),
        'popup.html': page('', '<a href="pages/about.html">about</a>'),
        'pages/about.html': page(
          '<link rel="stylesheet" href="about.css"><style>.x{color:green}</style>'
        ),
        'pages/about.css': '.x{color:red}\n'
      })
      const result = await build(root)

      expect(result.errors).toBe(0)
      expect(headOrder(root, 'pages/about.html')).toEqual([
        '/pages/about.css',
        'style'
      ])
    },
    TIMEOUT
  )
})
