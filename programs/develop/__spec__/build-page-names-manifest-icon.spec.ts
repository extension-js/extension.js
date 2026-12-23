import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

// Over the size the build reports a repeated file from.
const ICON_BYTES = Buffer.concat([
  Buffer.from('manifest-icon-'),
  Buffer.alloc(16 * 1024, 5)
])
const OTHER_BYTES = Buffer.concat([
  Buffer.from('page-only-image-'),
  Buffer.alloc(16 * 1024, 6)
])

function project(manifest: Record<string, unknown>, manifestRel: string) {
  const root = tempFolder('extjs-page-manifest-icon-')
  const base = path.posix.dirname(manifestRel)
  const at = (file: string) => (base === '.' ? file : `${base}/${file}`)

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'page-manifest-icon',
      version: '0.0.0'
    }),
    [manifestRel]: JSON.stringify({
      manifest_version: 3,
      name: 'page-manifest-icon',
      version: '1.0.0',
      ...manifest
    }),
    [at('popup/index.html')]:
      '<!doctype html><html><head><link rel="icon" href="../icons/icon-16.png"></head>' +
      '<body><img src="../icons/icon-48.png"><img src="../images/other.png"></body></html>\n',
    [at('welcome/welcome.html')]:
      '<!doctype html><html><body><img src="../icons/icon-48.png"></body></html>\n'
  })

  for (const icon of ['icons/icon-16.png', 'icons/icon-48.png']) {
    fs.mkdirSync(path.dirname(path.join(root, at(icon))), {recursive: true})
    fs.writeFileSync(path.join(root, at(icon)), ICON_BYTES)
  }

  fs.mkdirSync(path.join(root, at('images')), {recursive: true})
  fs.writeFileSync(path.join(root, at('images/other.png')), OTHER_BYTES)

  return root
}

function outputFiles(dir: string, base = dir): string[] {
  return fs
    .readdirSync(dir, {withFileTypes: true})
    .flatMap((entry) =>
      entry.isDirectory()
        ? outputFiles(path.join(dir, entry.name), base)
        : [path.relative(base, path.join(dir, entry.name)).replace(/\\/g, '/')]
    )
    .sort()
}

describe('a page that shows an icon the manifest also names', () => {
  it.each([
    ['manifest.json'],
    ['src/manifest.json']
  ])('ships each icon once and points the page at that copy (%s)', async (manifestRel) => {
    const root = project(
      {
        icons: {16: 'icons/icon-16.png', 48: 'icons/icon-48.png'},
        action: {
          default_popup: 'popup/index.html',
          default_icon: {16: 'icons/icon-16.png'}
        },
        options_ui: {page: 'welcome/welcome.html'}
      },
      manifestRel
    )

    const summary = await buildProject(root, {mode: 'production'})
    const dist = path.join(root, 'dist/chrome')
    const images = outputFiles(dist).filter((file) => file.endsWith('.png'))
    const popup = fs.readFileSync(path.join(dist, 'action/index.html'), 'utf8')
    const welcome = fs.readFileSync(
      path.join(dist, 'options/index.html'),
      'utf8'
    )

    expect(summary.errors_count).toBe(0)
    // The image only a page names keeps the bundler's name.
    expect(images).toEqual([
      expect.stringMatching(/^assets\/other\.[0-9a-f]{8}\.png$/),
      'icons/icon-16.png',
      'icons/icon-48.png'
    ])

    expect(popup).toContain('href="/icons/icon-16.png"')
    expect(popup).toContain('src="/icons/icon-48.png"')
    expect(welcome).toContain('src="/icons/icon-48.png"')
    // The two icons are the author's one picture under two names, so the
    // only repeat left to report is the author's own.
    expect(
      (summary.warnings || []).filter((line) => line.includes('assets/icon-'))
    ).toEqual([])
  })
})
