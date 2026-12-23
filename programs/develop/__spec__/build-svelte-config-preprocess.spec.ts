import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'
import {workspacePackage} from './helpers/workspace-package'

// svelte.config.js is where a Svelte project names its preprocessors. The
// build reads that key from it, and svelte.loader.js still has the last word.

const tempFolder = trackTempFolders()
const svelte = workspacePackage('svelte')

const preprocessTo = (marker: string) =>
  `export default {kit: {}, preprocess: {markup: ({content}) => ({code: content.replace("AS_WRITTEN", "${marker}")})}}\n`

async function build(files: Record<string, string>) {
  const root = tempFolder('extjs-svelte-config-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'svelte-config',
      type: 'module',
      devDependencies: {svelte: '*'}
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'svelte-config',
      version: '1.0.0',
      action: {default_popup: 'popup/popup.html'}
    }),
    'popup/popup.html':
      '<!doctype html><html><head></head><body><div id="app"></div><script type="module" src="./main.js"></script></body></html>\n',
    'popup/main.js':
      'import {mount} from "svelte"\nimport App from "./App.svelte"\nmount(App, {target: document.getElementById("app")})\n',
    'popup/App.svelte': '<p>AS_WRITTEN</p>\n',
    ...files
  })

  fs.mkdirSync(path.join(root, 'node_modules'), {recursive: true})
  fs.symlinkSync(
    svelte as string,
    path.join(root, 'node_modules', 'svelte'),
    'dir'
  )

  const summary = await buildProject(root, {mode: 'production'})

  return {
    errors: summary.errors_count,
    bundle: fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'action', 'index.js'),
      'utf8'
    )
  }
}

describe.skipIf(!svelte)('the preprocessors a Svelte project names', () => {
  it('runs the ones svelte.config.js names', async () => {
    const {errors, bundle} = await build({
      'svelte.config.js': preprocessTo('FROM_SVELTE_CONFIG')
    })

    expect(errors).toBe(0)
    expect(bundle).toContain('FROM_SVELTE_CONFIG')
    expect(bundle).not.toContain('AS_WRITTEN')
  }, 120_000)

  it('lets svelte.loader.js name them instead', async () => {
    const {errors, bundle} = await build({
      'svelte.config.js': preprocessTo('FROM_SVELTE_CONFIG'),
      'svelte.loader.js': preprocessTo('FROM_LOADER_FILE')
    })

    expect(errors).toBe(0)
    expect(bundle).toContain('FROM_LOADER_FILE')
    expect(bundle).not.toContain('FROM_SVELTE_CONFIG')
  }, 120_000)

  it('builds past a svelte.config.js that cannot be loaded', async () => {
    const {errors, bundle} = await build({
      'svelte.config.js':
        'import adapter from "an-adapter-this-project-lacks"\nexport default {kit: {adapter}}\n'
    })

    expect(errors).toBe(0)
    expect(bundle).toContain('AS_WRITTEN')
  }, 120_000)
})
