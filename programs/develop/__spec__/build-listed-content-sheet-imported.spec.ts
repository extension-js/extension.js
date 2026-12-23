import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A content script imports the sheet its manifest entry also lists, the way
// a project does when its old bundler extracted the file.

const tempFolder = trackTempFolders()

describe('a content sheet the manifest lists and the script imports', () => {
  it('raises no import warning and reaches only its own entry sites', async () => {
    const root = tempFolder('extjs-listed-sheet-imported-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'listed-sheet-imported',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'listed-sheet-imported',
        version: '1.0.0',
        content_scripts: [
          {
            matches: ['https://a.example/*'],
            js: ['a.js'],
            css: ['main.css']
          },
          {
            matches: ['https://b.example/*'],
            js: ['b.js'],
            css: ['other.css']
          }
        ]
      }),
      'a.js': 'import "./main.css"\ndocument.title = "a"\n',
      'b.js': 'import "./unlisted.css"\ndocument.title = "b"\n',
      'main.css': 'body { color: red }\n',
      'other.css': 'body { color: blue }\n',
      'unlisted.css': 'body { color: green }\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(root, 'dist', 'chrome', 'manifest.json'),
        'utf8'
      )
    )
    const unplaced = ((summary.warnings || []) as string[])
      .filter((text) => text.includes('imported only for its side effect'))
      .map((text) => /PATH (\S+)/.exec(text)?.[1])

    expect(summary.errors_count).toBe(0)
    expect(unplaced).toEqual(['b.js:1'])

    for (const group of manifest.web_accessible_resources || []) {
      for (const resource of group.resources) {
        const owner = /content-(\d)\.css$/.exec(resource)
        if (!owner) continue

        expect(group.matches).toEqual(
          manifest.content_scripts[Number(owner[1])].matches
        )
      }
    }
  }, 120_000)
})
