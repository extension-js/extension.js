import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A script names a folder and builds the file name at runtime, so every
// asset of the folder ships. An icon named for its site, sentry.io, is one
// of them, and its ending is not on any list of image types.

const tempFolder = trackTempFolders()

describe('a folder of assets a script names by its start', () => {
  it('ships a file whose name ends on no known asset type', async () => {
    const root = tempFolder('extjs-prefix-odd-extension-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'prefix-odd-extension',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'prefix-odd-extension',
        version: '1.0.0',
        action: {default_popup: 'popup.html'}
      }),
      'popup.html':
        '<!doctype html><html><body><img id="icon"><script src="js/popup.js"></script></body></html>\n',
      'js/popup.js':
        'const app = {icon: location.hash.slice(1)}\ndocument.getElementById("icon").src = "apps/" + app.icon\n',
      'apps/react.png': 'PNG',
      'apps/sentry.io': 'PNG',
      'apps/README.md': 'notes',
      'apps/LICENSE': 'MIT',
      'apps/Makefile': 'all:',
      'apps/github': 'PNG',
      'apps/.DS_Store': 'x',
      'apps/make-icons.js': 'console.log("tool")\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const shipped = fs
      .readdirSync(path.join(root, 'dist', 'chrome', 'action', 'apps'))
      .sort()

    expect(summary.errors_count).toBe(0)
    expect(shipped).toEqual(['github', 'react.png', 'sentry.io'])
  }, 120_000)
})
