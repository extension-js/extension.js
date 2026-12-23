import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// An icon path joined from a start, a value and an ending names the files
// that start that way. The ending alone is not a file to look for.

const tempFolder = trackTempFolders()

describe('an icon path a script joins at runtime', () => {
  it('ships the icons and warns about no file named by the ending', async () => {
    const root = tempFolder('extjs-set-icon-joined-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'set-icon-joined',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'set-icon-joined',
        version: '1.0.0',
        background: {service_worker: 'bg.js'}
      }),
      'bg.js':
        'const WAIT = "img/wait"\nfunction show(n) { chrome.action.setIcon({path: WAIT + n + ".png"}) }\nchrome.runtime.onMessage.addListener((m) => show(m.n))\n',
      'img/wait0.png': 'PNG',
      'img/wait1.png': 'PNG'
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(summary.warnings_count).toBe(0)
    expect(
      fs.readdirSync(path.join(root, 'dist', 'chrome', 'img')).sort()
    ).toEqual(['wait0.png', 'wait1.png'])
  }, 120_000)
})
