import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'
import {workspacePackage} from './helpers/workspace-package'

// The manifest sits two folders below the package.json that lists svelte,
// and that package.json does not name Extension.js. An import of svelte
// resolves upward all the same, so the check for it reads upward too.

const tempFolder = trackTempFolders()
const svelte = workspacePackage('svelte')

function project(packageJson: Record<string, unknown>) {
  const root = tempFolder('extjs-framework-above-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify(packageJson),
    'src/entry-points/manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'framework-above',
      version: '1.0.0',
      action: {default_popup: 'popup/popup.html'}
    }),
    'src/entry-points/popup/popup.html':
      '<!doctype html><html><head></head><body><div id="app"></div><script type="module" src="./main.js"></script></body></html>\n',
    'src/entry-points/popup/main.js':
      'import {mount} from "svelte"\nimport App from "./App.svelte"\nmount(App, {target: document.getElementById("app")})\n',
    'src/entry-points/popup/App.svelte':
      '<script>\n  let name = "FOUND_ABOVE"\n</script>\n<p>{name}</p>\n'
  })

  fs.mkdirSync(path.join(root, 'node_modules'), {recursive: true})
  fs.symlinkSync(
    svelte as string,
    path.join(root, 'node_modules', 'svelte'),
    'dir'
  )

  return root
}

describe.skipIf(!svelte)('a framework listed above the manifest folder', () => {
  it('compiles a Svelte file when the package.json above lists svelte', async () => {
    const root = project({
      private: true,
      name: 'framework-above',
      devDependencies: {svelte: '*'}
    })
    const entryPoints = path.join(root, 'src', 'entry-points')

    const summary = await buildProject(entryPoints, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(
      fs.readFileSync(
        path.join(entryPoints, 'dist', 'chrome', 'action', 'index.js'),
        'utf8'
      )
    ).toContain('FOUND_ABOVE')
  }, 120_000)

  it('still says so when no package.json lists it', async () => {
    const root = project({private: true, name: 'framework-above'})

    await expect(
      buildProject(path.join(root, 'src', 'entry-points'), {
        mode: 'production'
      })
    ).rejects.toThrow()
  }, 120_000)
})
