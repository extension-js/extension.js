import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// An extension written with no build step keeps files in scripts/ that no
// browser loads as they are. One of them must not fail the whole build.

const tempFolder = trackTempFolders()

// The text of an import() whose file name is computed.
const computedImport = ['import(`../scripts/$', '{id}.js`)'].join('')

function project(files: Record<string, string>) {
  const root = tempFolder('extjs-scripts-strays-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'scripts-strays',
      version: '0.0.0',
      type: 'module'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'scripts-strays',
      version: '1.0.0',
      background: {service_worker: 'background.js', type: 'module'},
      action: {default_popup: 'popup/index.html'},
      permissions: ['scripting', 'activeTab']
    }),
    'background.js': 'console.log("background")\n',
    'popup/index.html':
      '<!doctype html><html><head></head><body><script type="module" src="index.js"></script></body></html>\n',
    'popup/index.js': 'console.log("popup")\n',
    ...files
  })

  return root
}

const out = (root: string, file: string) =>
  path.join(root, 'dist', 'chrome', file)

describe('files in scripts/ that cannot build as they are', () => {
  it('keeps a require() of no module as written in a module loaded by its address', async () => {
    const root = project({
      'background.js':
        'import(chrome.runtime.getURL("mods/page-world.js")).then((mod) => console.log(mod.default))\n',
      'mods/page-world.js':
        'export default function token() {\n  return require("PageOwnStore").token\n}\n'
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(fs.readFileSync(out(root, 'mods/page-world.js'), 'utf8')).toContain(
      'require("PageOwnStore")'
    )
  }, 120_000)

  it('leaves a Node tool out of an import() with a computed path', async () => {
    const root = project({
      'popup/index.js': `const load = (id) => ${computedImport}\nload(location.hash.slice(1))\n`,
      'scripts/hello.js': 'export default {name: "HELLO-SCRIPT"}\n',
      'scripts/build/extract.js':
        'import fs from "fs"\nimport {fileURLToPath} from "url"\nconsole.log(fs, fileURLToPath(import.meta.url))\n'
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)

    const scripts = (dir: string): string[] =>
      fs
        .readdirSync(dir, {withFileTypes: true})
        .flatMap((entry) =>
          entry.isDirectory()
            ? scripts(path.join(dir, entry.name))
            : entry.name.endsWith('.js')
              ? [fs.readFileSync(path.join(dir, entry.name), 'utf8')]
              : []
        )
    const bundles = scripts(out(root, '')).join('\n')

    expect(bundles).toContain('HELLO-SCRIPT')
    expect(bundles).not.toContain('fileURLToPath')
  }, 120_000)

  it('builds an empty file for a stray script with a top-level await', async () => {
    const root = project({
      'scripts/fine.js': 'console.log("FINE-SCRIPT")\n',
      'scripts/backup/old.js':
        'const page = await fetch("/a")\nconsole.log(page)\n'
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(fs.readFileSync(out(root, 'scripts/backup/old.js'), 'utf8')).toBe('')
    expect(fs.readFileSync(out(root, 'scripts/fine.js'), 'utf8')).toContain(
      'FINE-SCRIPT'
    )
  }, 120_000)
})
