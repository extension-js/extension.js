import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import contentScriptWrapper, {
  type ContentScriptLoaderContext
} from '../steps/add-content-script-wrapper/content-script-wrapper'

const tempDirs: string[] = []

afterEach(() => {
  for (const tempFolder of tempDirs.splice(0)) {
    fs.rmSync(tempFolder, {recursive: true, force: true})
  }
})

const SHARES = 'Object.defineProperty(globalThis, name, '
const CLASSIC = 'function Lib() {}\nvar count = 1\n'

// The wrapper against one file of a project, with the manifest given.
function wrap(
  file: string,
  source: string,
  options: {
    manifest?: Record<string, unknown>
    mode?: string
    mainWorldScripts?: string[]
    // The query the scripts step puts on the entry of such a file.
    resourceQuery?: string
  } = {}
) {
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-shared-names-'))
  )
  tempDirs.push(root)

  const manifestPath = path.join(root, 'manifest.json')
  const resourcePath = path.join(root, file)

  fs.mkdirSync(path.dirname(resourcePath), {recursive: true})
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"fixture"}\n')
  fs.writeFileSync(resourcePath, source)
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({manifest_version: 3, ...options.manifest})
  )

  const emitWarning = vi.fn()
  const context = {
    resourcePath,
    resourceQuery: options.resourceQuery,
    _compilation: {},
    emitWarning,
    getOptions: () => ({
      manifestPath,
      mode: options.mode ?? 'production',
      mainWorldScripts: (options.mainWorldScripts ?? []).map((name) =>
        path.join(root, name)
      )
    })
  }

  return {
    text: String(
      contentScriptWrapper.call(
        context as unknown as ContentScriptLoaderContext,
        source
      )
    ),
    warnings: emitWarning.mock.calls.map(([warning]) =>
      String((warning as Error).message)
    )
  }
}

describe('the names a scripts/ file leaves for the files injected with it', () => {
  it.each([
    'production',
    'development'
  ])('are shared after the file itself in a %s build', (mode) => {
    const {text} = wrap('scripts/lib.js', CLASSIC, {mode})

    expect(text).toContain('share("Lib", function () { return Lib }')
    expect(text).toContain('share("count", function () { return count }')
    expect(text.indexOf(SHARES)).toBeGreaterThan(text.indexOf(CLASSIC))
  })

  it('are shared from a TypeScript file as it is written', () => {
    const {text} = wrap(
      'scripts/typed.ts',
      'interface Shape {side: number}\nconst shape: Shape = {side: 2}\n'
    )

    expect(text).toContain('share("shape", function () { return shape });')
  })

  it('are shared from a vendored minified file, which stays unwrapped', () => {
    const vendored = 'var MinLib=function(){return{}}();\n'
    const {text} = wrap('scripts/vendor/lib.min.js', vendored)

    expect(text.startsWith(vendored)).toBe(true)
    expect(text).toContain('share("MinLib", function () { return MinLib }')
    expect(text).not.toContain('__EXTENSIONJS_BUNDLE_KEY')
  })

  it('stay private to a file with an import, an export or a require() call', () => {
    for (const source of [
      'import {helper} from "../helper.js"\nconst kept = helper()\n',
      'export const kept = 1\n',
      'const dep = require("dep")\nfunction kept() {}\n'
    ]) {
      expect(wrap('scripts/mod.js', source).text).not.toContain(SHARES)
    }
  })

  it('stay private to a content script the manifest declares', () => {
    const {text} = wrap('scripts/lib.js', CLASSIC, {
      manifest: {
        content_scripts: [{matches: ['<all_urls>'], js: ['scripts/lib.js']}]
      }
    })

    expect(text).not.toContain(SHARES)
  })

  it('stay private to a file registered into the MAIN world', () => {
    const {text} = wrap('scripts/lib.js', CLASSIC, {
      mainWorldScripts: ['scripts/lib.js']
    })

    expect(text).not.toContain(SHARES)
  })

  it('stay private to a file outside scripts/', () => {
    expect(wrap('lib/lib.js', CLASSIC).text).not.toContain(SHARES)
  })

  it('are shared from a file with a guarded export, with no warning', () => {
    const {text, warnings} = wrap(
      'scripts/vendor/lib.js',
      'function Lib() {}\nif (typeof module === "object") module.exports = Lib\n'
    )

    expect(text).toContain('share("Lib", function () { return Lib }')
    expect(warnings).toEqual([])
  })
})

const ENTRY = '?__extensionjs_classic_entry__'
const AS_CLASSIC = ';(function (module, exports, define) {'
const UMD =
  '(function (root, factory) {\n' +
  '  if (typeof module === "object") module.exports = factory()\n' +
  '  else root.UmdLib = factory()\n' +
  '})(this, function () { return {} })\n'

describe('a scripts/ file that asks for a module system', () => {
  it.each([
    'production',
    'development'
  ])('finds none as the entry of a %s build, and `this` is the global', (mode) => {
    const {text, warnings} = wrap('scripts/vendor/umd.js', UMD, {
      mode,
      resourceQuery: ENTRY
    })

    expect(text).toContain(AS_CLASSIC)
    expect(text.indexOf('root.UmdLib = factory()')).toBeGreaterThan(
      text.indexOf(AS_CLASSIC)
    )

    expect(text).toContain('\n}).call(globalThis);')
    expect(warnings).toEqual([])
  })

  it('shares its names from inside the same scope', () => {
    const {text} = wrap(
      'scripts/vendor/lib.js',
      'function Lib() {}\nif (typeof module === "object") module.exports = Lib\n',
      {resourceQuery: ENTRY}
    )

    expect(text.indexOf('share("Lib"')).toBeGreaterThan(
      text.indexOf(AS_CLASSIC)
    )

    expect(text.indexOf('share("Lib"')).toBeLessThan(
      text.indexOf('}).call(globalThis);')
    )
  })

  it('finds none in a vendored minified file either', () => {
    const {text} = wrap('scripts/vendor/umd.min.js', UMD, {
      resourceQuery: ENTRY
    })

    expect(text.startsWith(`${AS_CLASSIC}${UMD}`)).toBe(true)
  })

  it("keeps the bundle's own when another module imports it", () => {
    expect(wrap('scripts/vendor/umd.js', UMD).text).not.toContain(AS_CLASSIC)
  })

  it("keeps the bundle's own in the MAIN world", () => {
    const {text} = wrap('scripts/vendor/umd.js', UMD, {
      resourceQuery: ENTRY,
      mainWorldScripts: ['scripts/vendor/umd.js']
    })

    expect(text).not.toContain(AS_CLASSIC)
  })

  it("keeps the bundle's own once the file calls require()", () => {
    const {text} = wrap(
      'scripts/vendor/umd.js',
      'if (typeof module === "object") module.exports = require("dep")\n',
      {resourceQuery: ENTRY}
    )

    expect(text).not.toContain(AS_CLASSIC)
  })

  it('is left as it is when it never asks', () => {
    const {text} = wrap('scripts/lib.js', CLASSIC, {resourceQuery: ENTRY})

    expect(text).not.toContain(AS_CLASSIC)
  })
})
