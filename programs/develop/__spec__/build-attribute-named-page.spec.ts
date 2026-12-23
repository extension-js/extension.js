import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A button carries the page it opens in an attribute of the author's own,
// and a script reads it. No rule follows such an attribute, so the build
// names the page it leaves out.

const tempFolder = trackTempFolders()

const page = (body: string) =>
  `<!doctype html><html><body>${body}<script src="popup.js"></script></body></html>\n`

const files = (name: string, body: string) => ({
  'package.json': JSON.stringify({private: true, name, version: '0.0.0'}),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    action: {default_popup: 'popup.html'}
  }),
  'popup.html': page(body),
  'popup.js':
    'document.querySelectorAll("[go]").forEach((b) => { b.onclick = () => chrome.tabs.create({url: b.getAttribute("go")}) })\n',
  'mpd.html': '<!doctype html><html><body>mpd</body></html>\n',
  'linked.html': '<!doctype html><html><body>linked</body></html>\n'
})

const named = (summary: {warnings?: string[]}) =>
  (summary.warnings ?? []).filter((warning) =>
    warning.includes('the path of a page of this project')
  )

describe('a page only an attribute of the author names', () => {
  it('is named in a warning when the build leaves it out', async () => {
    const root = tempFolder('extjs-attribute-named-page-')

    writeProjectFiles(
      root,
      files(
        'attribute-named-page',
        '<button go="mpd.html?x=1">open</button><button go="gone.html">x</button><!-- <i go="linked.html"> -->'
      )
    )

    const summary = await buildProject(root, {mode: 'production'})
    const warnings = named(summary)

    expect(summary.errors_count).toBe(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('go="mpd.html"')
    expect(warnings[0]).toContain('NOT SHIPPED mpd.html')
    expect(
      fs.existsSync(path.join(root, 'dist', 'chrome', 'action', 'mpd.html'))
    ).toBe(false)
  }, 120_000)

  it('says nothing about a page a link already ships', async () => {
    const root = tempFolder('extjs-attribute-named-page-linked-')

    writeProjectFiles(
      root,
      files(
        'attribute-named-page-linked',
        '<a href="linked.html">l</a><button go="linked.html">open</button>'
      )
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(named(summary)).toEqual([])
    expect(
      fs.existsSync(path.join(root, 'dist', 'chrome', 'action', 'linked.html'))
    ).toBe(true)
  }, 120_000)
})
