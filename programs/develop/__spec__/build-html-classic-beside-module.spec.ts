import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A classic script of a page owns the global scope, and a module script of
// the same page reads what it left there.

const tempFolder = trackTempFolders()

const LIBRARY =
  'var VendorLib=(function(e){e.read=function(){return "LIB"};return e})({});\nfunction vendorHelper(){return "HELPER"}\n'

function project(files: Record<string, string>) {
  const root = tempFolder('extjs-classic-beside-module-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'classic-beside-module',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'classic-beside-module',
      version: '1.0.0',
      action: {default_popup: 'popup.html'}
    }),
    ...files
  })

  return root
}

// Runs the page's bundles in the browser's order, the ones that wait for
// the document last, and answers the title its scripts set.
async function titleAfterBuild(root: string) {
  const summary = await buildProject(root, {mode: 'production'})
  const out = path.join(root, 'dist', 'chrome')
  const html = fs.readFileSync(path.join(out, 'action/index.html'), 'utf8')
  const context = vm.createContext({document: {title: ''}})
  const tags = html.match(/<script[^>]*src="[^"]+"[^>]*>/gi) || []
  const src = (tag: string) => /src="([^"]+)"/.exec(tag)?.[1] || ''
  const waits = (tag: string) => /\bdefer\b|type="module"/.test(tag)

  for (const tag of [...tags.filter((t) => !waits(t)), ...tags.filter(waits)]) {
    vm.runInContext(fs.readFileSync(path.join(out, src(tag)), 'utf8'), context)
  }

  return {
    errors: summary.errors_count,
    scripts: tags.map(src),
    title: (context as {document: {title: string}}).document.title
  }
}

describe('a page with a classic script beside a module script', () => {
  it('keeps the var and the function the classic script declares on the global', async () => {
    const built = await titleAfterBuild(
      project({
        'popup.html':
          '<html><head><script src="vendor/lib.js" defer></script><script type="module" src="popup.js"></script></head><body></body></html>\n',
        'vendor/lib.js': LIBRARY,
        'popup.js':
          'import {scan} from "./scanner.js"\ndocument.title = scan()\n',
        'scanner.js':
          'export function scan() {\n  return globalThis.VendorLib.read() + ":" + globalThis.vendorHelper()\n}\n'
      })
    )

    expect(built.errors).toBe(0)
    expect(built.scripts).toEqual(['/action/index.js'])
    expect(built.title).toBe('LIB:HELPER')
  }, 120_000)

  it('lets two classic scripts share a global the module then reads', async () => {
    const built = await titleAfterBuild(
      project({
        'popup.html':
          '<html><head><script src="a.js"></script><script src="b.js"></script><script type="module" src="popup.js"></script></head><body></body></html>\n',
        'a.js': 'var shared = {parts: ["a"]}\n',
        'b.js': 'shared.parts.push("b")\n',
        'popup.js':
          'export const started = true\ndocument.title = globalThis.shared.parts.join("+")\n'
      })
    )

    expect(built.errors).toBe(0)
    expect(built.title).toBe('a+b')
  }, 120_000)

  it('runs the classic script first when the page names the module ahead of it', async () => {
    const built = await titleAfterBuild(
      project({
        'popup.html':
          '<html><head><script type="module" src="popup.js"></script><script src="vendor/lib.js"></script></head><body></body></html>\n',
        'vendor/lib.js': LIBRARY,
        'popup.js':
          'export const started = true\ndocument.title = globalThis.VendorLib.read()\n'
      })
    )

    expect(built.errors).toBe(0)
    expect(built.title).toBe('LIB')
  }, 120_000)

  it('still bundles a script tagged classic that imports like a module', async () => {
    const built = await titleAfterBuild(
      project({
        'popup.html':
          '<html><head><script src="tagged.js"></script><script type="module" src="popup.js"></script></head><body></body></html>\n',
        'tagged.js':
          'import {word} from "./word.js"\nglobalThis.tagged = word\n',
        'word.js': 'export const word = "bundled"\n',
        'popup.js':
          'export const started = true\ndocument.title = globalThis.tagged\n'
      })
    )

    expect(built.errors).toBe(0)
    expect(built.title).toBe('bundled')
  }, 120_000)
})
