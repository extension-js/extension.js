import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page names its script from the root, `/src/index.ts`, as a Vite page
// does. The script imports a stylesheet, which ships beside the script, and
// the page has to link it or it opens unstyled.

const tempFolder = trackTempFolders()

const files = (name: string, script: string) => ({
  'package.json': JSON.stringify({private: true, name, version: '0.0.0'}),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    chrome_url_overrides: {newtab: 'index.html'}
  }),
  'index.html':
    '<!doctype html><html><head><title>t</title></head><body><div id="root"></div><script type="module" src="/src/index.ts"></script></body></html>\n',
  'src/index.ts': script,
  'src/index.css': 'body { background: rgb(1, 2, 3) }\n'
})

const built = (root: string) => {
  const out = path.join(root, 'dist', 'chrome')

  return {
    page: fs.readFileSync(
      path.join(out, 'chrome_url_overrides', 'newtab.html'),
      'utf8'
    ),
    sheet: fs.existsSync(path.join(out, 'src', 'index.css'))
  }
}

describe('a page script named from the root that imports a stylesheet', () => {
  it('has its sheet linked once in the page', async () => {
    const root = tempFolder('extjs-root-absolute-script-sheet-')

    writeProjectFiles(
      root,
      files(
        'root-absolute-script-sheet',
        'import "./index.css"\ndocument.title = "styled"\n'
      )
    )

    const summary = await buildProject(root, {mode: 'production'})
    const {page, sheet} = built(root)

    expect(summary.errors_count).toBe(0)
    expect(sheet).toBe(true)
    expect(
      page.split('<link rel="stylesheet" href="/src/index.css">')
    ).toHaveLength(2)

    expect(page.indexOf('/src/index.css')).toBeLessThan(page.indexOf('</head>'))
  }, 120_000)

  it('links nothing for a script that imports no stylesheet', async () => {
    const root = tempFolder('extjs-root-absolute-script-no-sheet-')

    writeProjectFiles(
      root,
      files('root-absolute-script-no-sheet', 'document.title = "plain"\n')
    )

    const summary = await buildProject(root, {mode: 'production'})
    const {page, sheet} = built(root)

    expect(summary.errors_count).toBe(0)
    expect(sheet).toBe(false)
    expect(page).not.toContain('rel="stylesheet"')
  }, 120_000)
})
