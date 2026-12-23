import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A raw artwork file sits in a folder the manifest opens to pages with a
// pattern. The config excludes it, and the pattern must not bring it back.

const tempFolder = trackTempFolders()

const shipped = (root: string) => {
  const out = path.join(root, 'dist', 'chrome')
  const walk = (dir: string): string[] =>
    fs
      .readdirSync(dir, {withFileTypes: true})
      .flatMap((entry) =>
        entry.isDirectory()
          ? walk(path.join(dir, entry.name))
          : [path.relative(out, path.join(dir, entry.name)).replace(/\\/g, '/')]
      )

  return walk(out)
    .filter((name) => name.startsWith('img/'))
    .sort()
}

describe('a file the config excludes inside a web accessible pattern', () => {
  for (const [label, resources] of [
    ['a pattern', ['img/*']],
    ['a folder', ['img/']]
  ] as const) {
    it(`stays out of what ${label} copies`, async () => {
      const root = tempFolder('extjs-war-glob-exclude-')

      writeProjectFiles(root, {
        'package.json': JSON.stringify({
          private: true,
          name: 'war-glob-exclude',
          version: '0.0.0'
        }),
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'war-glob-exclude',
          version: '1.0.0',
          web_accessible_resources: [{resources, matches: ['<all_urls>']}]
        }),
        'extension.config.mjs':
          'export default {exclude: ["img/art/raw.png"]}\n',
        'img/icon.png': 'icon',
        'img/art/raw.png': 'raw',
        'img/art/kept.png': 'kept'
      })

      const summary = await buildProject(root, {mode: 'production'})

      expect(summary.errors_count).toBe(0)
      expect(shipped(root)).toEqual(['img/art/kept.png', 'img/icon.png'])
    }, 120_000)
  }
})
