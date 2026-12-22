import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A browser cuts an icon path at ? or # and loads the file before it. The
// build looked for a file with the query in its name and stopped.

const tempFolder = trackTempFolders()

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>\n'

function project(manifest: Record<string, unknown>) {
  const root = tempFolder('extjs-icon-query-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'icon-query',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'icon-query',
      version: '1.0.0',
      ...manifest
    }),
    'icons/icon.svg': SVG,
    'icons/small.svg': SVG
  })

  return root
}

const built = (root: string) =>
  JSON.parse(
    fs.readFileSync(path.join(root, 'dist', 'chrome', 'manifest.json'), 'utf8')
  )

describe('a manifest icon path with a query or a fragment', () => {
  it('ships the file and keeps the path as written', async () => {
    const root = project({
      icons: {48: 'icons/icon.svg?nocache'},
      action: {
        default_icon: {16: 'icons/small.svg?v=2', 32: 'icons/icon.svg#dark'}
      }
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(built(root).icons).toEqual({48: 'icons/icon.svg?nocache'})
    expect(built(root).action.default_icon).toEqual({
      16: 'icons/small.svg?v=2',
      32: 'icons/icon.svg#dark'
    })

    for (const file of ['icons/icon.svg', 'icons/small.svg']) {
      expect(fs.existsSync(path.join(root, 'dist', 'chrome', file))).toBe(true)
    }
  }, 120_000)

  it('still stops for an icon whose file is missing', async () => {
    const root = project({icons: {48: 'icons/absent.svg?nocache'}})

    await expect(buildProject(root, {mode: 'production'})).rejects.toThrow()
  }, 120_000)
})
