import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A classic script may assign a name it never declared, which makes a
// global. A package of "type": "module" turned every .js file into a strict
// module, where that assignment throws.

const tempFolder = trackTempFolders()

async function leakedAfterBuild(type: 'module' | 'commonjs') {
  const root = tempFolder('extjs-classic-sloppy-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'classic-sloppy',
      version: '0.0.0',
      type
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'classic-sloppy',
      version: '1.0.0',
      action: {default_popup: 'popup.html'}
    }),
    'popup.html':
      '<!doctype html><html><head><script src="setup.js"></script></head><body><script src="main.js"></script></body></html>\n',
    'setup.js': 'function setup() { leaked = "IMPLICIT" }\nsetup()\n',
    'main.js': 'window.RESULT = typeof leaked\n'
  })

  const summary = await buildProject(root, {mode: 'production'})
  const context = vm.createContext({})
  const html = fs.readFileSync(
    path.join(root, 'dist', 'chrome', 'action', 'index.html'),
    'utf8'
  )

  context.window = context

  for (const [, src] of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/gi)) {
    vm.runInContext(
      fs.readFileSync(path.join(root, 'dist', 'chrome', src), 'utf8'),
      context
    )
  }

  return {errors: summary.errors_count, result: context.RESULT}
}

describe('a classic page script that assigns an undeclared name', () => {
  it.each([
    'module',
    'commonjs'
  ] as const)('makes a global in a package of type %s', async (type) => {
    const {errors, result} = await leakedAfterBuild(type)

    expect(errors).toBe(0)
    expect(result).toBe('string')
  }, 120_000)
})
