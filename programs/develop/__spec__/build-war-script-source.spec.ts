import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page-world script is listed in web_accessible_resources and injected by
// a tag whose address is built at runtime, so no import or call names it.

const tempFolder = trackTempFolders()

describe('a TypeScript file listed in web_accessible_resources', () => {
  it('builds beside the manifest and stays listed, by either spelling', async () => {
    const root = tempFolder('extjs-war-script-source-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'war-script-source',
        version: '0.0.0'
      }),
      'src/manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'war-script-source',
        version: '1.0.0',
        web_accessible_resources: [
          {
            resources: ['override.ts', 'lib/patch.js', 'plain.js', 'gone.js'],
            matches: ['<all_urls>']
          }
        ]
      }),
      'src/override.ts':
        'const n: number = 1\n;(window as unknown as {OVERRIDE: number}).OVERRIDE = n\n',
      'src/lib/patch.ts':
        'const label: string = "PATCH_RAN"\ndocument.title = label\n',
      'src/plain.js': 'window.PLAIN = 1\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')
    const read = (file: string) => fs.readFileSync(path.join(out, file), 'utf8')

    expect(summary.errors_count).toBe(0)
    expect(read('override.js')).toContain('OVERRIDE')
    expect(read('override.js')).not.toContain(': number')
    expect(read('lib/patch.js')).toContain('PATCH_RAN')
    expect(read('plain.js')).toContain('window.PLAIN')
    expect(
      JSON.parse(read('manifest.json')).web_accessible_resources[0].resources
    ).toEqual(['lib/patch.js', 'override.js', 'plain.js'])
  }, 120_000)
})
