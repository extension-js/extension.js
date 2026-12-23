import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeExtensionProject} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

const PAGE = '<!doctype html><html><body>page</body></html>\n'

function warningsAbout(summary: {warnings?: string[]}, text: string) {
  return (summary.warnings || []).filter((line) => line.includes(text))
}

describe('a pages folder beside a manifest in a subfolder', () => {
  it('names each page in it that the build did not build', async () => {
    const root = writeExtensionProject(tempFolder('extjs-pages-beside-'), {
      manifestFile: 'src/manifest.json',
      manifest: {options_ui: {page: 'pages/options.html'}},
      files: {
        'src/pages/guide.html': PAGE,
        'src/pages/nested/changelog.html': PAGE,
        'src/pages/options.html': PAGE
      }
    })

    const summary = await buildProject(root, {mode: 'production'})
    const said = warningsAbout(summary, 'is not read as the pages folder')

    expect(summary.errors_count).toBe(0)
    expect(fs.existsSync(path.join(root, 'dist/chrome/pages/guide.html'))).toBe(
      false
    )

    expect(said).toHaveLength(1)
    expect(said[0]).toContain('src/pages/')
    expect(said[0]).toContain('NOT BUILT src/pages/guide.html')
    expect(said[0]).toContain('NOT BUILT src/pages/nested/changelog.html')
    expect(said[0]).toContain("folders: {pages: 'src/pages'}")
    // The manifest names this one, so the build has it.
    expect(said[0]).not.toContain('src/pages/options.html')
  })

  it('builds the pages and says nothing once the setting names the folder', async () => {
    const root = writeExtensionProject(tempFolder('extjs-pages-beside-'), {
      manifestFile: 'src/manifest.json',
      config: "{folders: {pages: 'src/pages'}}",
      files: {'src/pages/guide.html': PAGE}
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(fs.existsSync(path.join(root, 'dist/chrome/pages/guide.html'))).toBe(
      true
    )

    expect(warningsAbout(summary, 'is not read as the pages folder')).toEqual(
      []
    )
  })

  it('says nothing when the manifest sits at the project root', async () => {
    const root = writeExtensionProject(tempFolder('extjs-pages-beside-'), {
      files: {'pages/guide.html': PAGE}
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(fs.existsSync(path.join(root, 'dist/chrome/pages/guide.html'))).toBe(
      true
    )

    expect(warningsAbout(summary, 'is not read as the pages folder')).toEqual(
      []
    )
  })
})
