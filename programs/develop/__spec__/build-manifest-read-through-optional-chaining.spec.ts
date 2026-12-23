import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// Code shared by the worker and the options page reads the extension's own
// manifest, spelling the call with optional chaining.

const tempFolder = trackTempFolders()

describe('a script that fetches its own manifest through chrome?.runtime?.getURL', () => {
  it('leaves the source manifest out of the page folder', async () => {
    const root = tempFolder('extjs-manifest-optional-chain-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'manifest-optional-chain',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'manifest-optional-chain',
        version: '1.0.0',
        background: {service_worker: 'src/background.ts'},
        options_ui: {page: 'options.html'}
      }),
      'options.html':
        '<!doctype html><html><body><script type="module" src="src/options.ts"></script></body></html>\n',
      'src/common.ts': [
        'export async function version() {',
        '  const uri = chrome?.runtime?.getURL("manifest.json")',
        '  const response = await fetch(uri)',
        '  return (await response.json()).version',
        '}',
        ''
      ].join('\n'),
      'src/options.ts':
        'import {version} from "./common"\nversion().then((v) => { document.title = v })\n',
      'src/background.ts': 'import {version} from "./common"\nversion()\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')
    const manifests = fs
      .readdirSync(out, {recursive: true})
      .map(String)
      .filter((file) => path.basename(file) === 'manifest.json')

    expect(summary.errors_count).toBe(0)
    expect(manifests).toEqual(['manifest.json'])
    expect(
      JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'))
        .background.service_worker
    ).not.toContain('.ts')
  }, 120_000)
})
