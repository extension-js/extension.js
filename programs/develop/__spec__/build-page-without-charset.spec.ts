import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {readHtml} from '../plugin-web-extension/feature-html/html-lib/read-html'
import {buildProject} from './helpers/build-project'
import {writeExtensionProject} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function project() {
  return writeExtensionProject(tempFolder('extjs-page-without-charset-'), {
    name: 'page-without-charset',
    manifest: {action: {default_popup: 'popup.html'}},
    files: {
      'popup.html':
        '<!doctype html><html><head><link rel="stylesheet" href="popup.css"></head><body><script src="popup.js"></script></body></html>',
      // Pure ASCII source, with its text written as escapes.
      'popup.js':
        "var apps = {'\\u767e\\u5ea6': 1}\ndocument.body.textContent = Object.keys(apps)[0] + '\\u7edf\\u8ba1'\n",
      'popup.css': 'body::before{content:"\\767e\\5ea6"}\n'
    }
  })
}

function page(text: string): string {
  const file = path.join(
    fs.realpathSync(tempFolder('extjs-charset-tag-')),
    'p.html'
  )

  fs.writeFileSync(file, text)

  return readHtml(file).text
}

describe('a page that names no charset', () => {
  for (const browser of ['chrome', 'firefox'] as const) {
    it(`reads its built script and sheet as written, for ${browser}`, async () => {
      const root = project()

      await buildProject(root, {mode: 'production', browser})

      const dist = path.join(root, 'dist', browser)
      const script = fs.readFileSync(path.join(dist, 'action/index.js'), 'utf8')

      // A browser with no charset to go by would read raw text as Latin-1.
      // eslint-disable-next-line no-control-regex
      expect(script).toMatch(/^[\x00-\x7F]*$/)
      expect(script).toContain('\\u767E\\u5EA6')
      // The sheet minifier writes raw text, so the page says how to read it.
      expect(
        fs.readFileSync(path.join(dist, 'action/index.html'), 'utf8')
      ).toContain('<head><meta charset="utf-8">')
    }, 120_000)
  }

  it('gets the tag first in its head, or first of all when it has none', () => {
    expect(
      page('<!doctype html><html><head><title>t</title></head></html>')
    ).toBe(
      '<!doctype html><html><head><meta charset="utf-8"><title>t</title></head></html>'
    )

    expect(page('<!doctype html><html><body>b</body></html>')).toBe(
      '<!doctype html><html><meta charset="utf-8"><body>b</body></html>'
    )

    expect(page('<p>b</p>')).toBe('<meta charset="utf-8"><p>b</p>')
  })

  it('is left alone when it names one, in either form, or opens on a byte order mark', () => {
    for (const text of [
      '<!doctype html><html><head><meta charset="UTF-8"></head></html>',
      '<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head></html>',
      '\uFEFF<html><head></head></html>'
    ]) {
      expect(page(text)).toBe(text)
    }
  })
})
