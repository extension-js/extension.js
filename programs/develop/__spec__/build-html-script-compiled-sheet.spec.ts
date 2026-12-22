import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// rel="stylesheet/less" is a sheet a script of the page compiles in the
// browser. The build leaves the link alone and ships the files as written.

const tempFolder = trackTempFolders()

// The text of a template literal that names a theme at runtime.
const themePath = ['`themes/$', '{themeKey}.less`'].join('')

function project(link: string) {
  const root = tempFolder('extjs-script-compiled-sheet-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'script-compiled-sheet',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'script-compiled-sheet',
      version: '1.0.0',
      action: {default_popup: 'popup/popup.html'}
    }),
    'popup/popup.html': `<!doctype html><html><head>${link}<link rel="stylesheet" href="plain.css"><script type="module" src="theme.js"></script></head><body></body></html>\n`,
    'popup/plain.css': 'body{margin:0}\n',
    'popup/theme.js': `const themeKey = localStorage.theme\ndocument.querySelector("link").href = ${themePath}\n`,
    'popup/themes/default.less':
      '@import "../styles/tooltip.less";\n@ink: red;\nbody{color:@ink;background:url("../img/bg.png")}\n',
    'popup/themes/dark.less': '@ink: white;\nbody{color:@ink}\n',
    'popup/styles/tooltip.less': '.tip{color:green}\n',
    'popup/img/bg.png': 'PNG'
  })

  return root
}

const shipped = (root: string) => {
  const out = path.join(root, 'dist', 'chrome')
  const walk = (dir: string): string[] =>
    fs
      .readdirSync(dir, {withFileTypes: true})
      .flatMap((entry) =>
        entry.isDirectory()
          ? walk(path.join(dir, entry.name))
          : [path.relative(out, path.join(dir, entry.name))]
      )

  return walk(out)
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => !file.startsWith('extension-js/'))
    .sort()
}

describe('a sheet a script of the page compiles in the browser', () => {
  it('ships the linked file as written, with what it imports and the themes beside it', async () => {
    const root = project(
      '<link rel="stylesheet/less" type="text/css" href="themes/default.less" />'
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(shipped(root)).toEqual([
      'action/img/bg.png',
      'action/index.css',
      'action/index.html',
      'action/index.js',
      'action/styles/tooltip.less',
      'action/themes/dark.less',
      'action/themes/default.less',
      'manifest.json'
    ])

    const page = fs.readFileSync(
      path.join(root, 'dist/chrome/action/index.html'),
      'utf8'
    )

    expect(page).toContain('rel="stylesheet/less"')
    expect(page).toContain('href="themes/default.less"')
    expect(
      fs.readFileSync(
        path.join(root, 'dist/chrome/action/themes/default.less'),
        'utf8'
      )
    ).toContain('@ink: red')
  }, 120_000)

  it('still compiles the sheets a page links as stylesheets', async () => {
    const root = project('')

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(
      fs.readFileSync(path.join(root, 'dist/chrome/action/index.css'), 'utf8')
    ).toContain('margin')
  }, 120_000)
})
