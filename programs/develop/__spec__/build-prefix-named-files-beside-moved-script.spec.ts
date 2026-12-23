import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A worker kept in src/ builds a name that starts like the root assets/
// folder. From src/ it never read that folder by a relative path.

const tempFolder = trackTempFolders()

describe('a path prefix in a script kept in its own folder', () => {
  it('ships the root files once and no copy beside the moved script', async () => {
    const root = tempFolder('extjs-prefix-beside-moved-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'prefix-beside-moved',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'prefix-beside-moved',
        version: '1.0.0',
        background: {service_worker: 'src/bg.js'}
      }),
      'src/bg.js': [
        'export function nameFor(doc, index) {',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the worker's own source
        '  return `assets/${doc.slug}-${index}.png`',
        '}',
        'console.log(nameFor({slug: "x"}, 1))',
        ''
      ].join('\n'),
      'assets/a.png': 'PNG',
      'assets/b.png': 'PNG'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')

    expect(summary.errors_count).toBe(0)
    expect(fs.readdirSync(path.join(out, 'assets')).sort()).toEqual([
      'a.png',
      'b.png'
    ])

    expect(fs.readdirSync(path.join(out, 'background'))).toEqual([
      'service_worker.js'
    ])
  }, 120_000)
})
