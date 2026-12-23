import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {
  GuardedImportHintPlugin,
  importsInsideTry
} from '../plugin-compilation/guarded-import-hint'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// An extension tries a package that only its test setup installs and falls
// back when the import fails. The build cannot resolve it, and says what
// the author can write so the browser gets to fail the import instead.

const tempFolder = trackTempFolders()

const files = (name: string, script: string) => ({
  'package.json': JSON.stringify({private: true, name, version: '0.0.0'}),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    background: {service_worker: 'bg.js', type: 'module'}
  }),
  'bg.js': script
})

const GUARDED =
  'async function load() {\n  try {\n    return await import("not-installed-pkg")\n  } catch (e) {\n    return null\n  }\n}\nload()\n'

describe('an import() of a package that is not installed', () => {
  it('tells a try block apart from the code around it', () => {
    expect(importsInsideTry(GUARDED, 'not-installed-pkg')).toBe(true)
    expect(
      importsInsideTry(
        'try { a() } catch {}\nimport("not-installed-pkg")',
        'not-installed-pkg'
      )
    ).toBe(false)

    expect(
      importsInsideTry("try { if (x) { await import('pkg') } } catch {}", 'pkg')
    ).toBe(true)

    expect(importsInsideTry('try { import("other") } catch {}', 'pkg')).toBe(
      false
    )
  })

  it('names the way out when the import sits in a try block', () => {
    const root = tempFolder('extjs-guarded-import-')

    writeProjectFiles(root, files('guarded-import', GUARDED))

    const upstream = `× Module not found: Can't resolve 'not-installed-pkg' in '${root}'`
    const guarded = {
      name: 'ModuleNotFoundError',
      message: upstream,
      module: {resource: path.join(root, 'bg.js')}
    }
    const relative = {
      name: 'ModuleNotFoundError',
      message: "× Module not found: Can't resolve './gone' in 'x'",
      module: {resource: path.join(root, 'bg.js')}
    }
    const errors: Array<{name: string; message: string}> = [guarded, relative]
    let afterCompile: ((compilation: unknown) => void) | undefined

    new GuardedImportHintPlugin().apply({
      hooks: {
        afterCompile: {
          tap: (_name: string, fn: (compilation: unknown) => void) => {
            afterCompile = fn
          }
        }
      }
    } as never)

    afterCompile?.({errors})

    expect(errors[0].name).toBe('ModuleNotFoundError')
    expect(errors[0].message).toContain("Can't resolve 'not-installed-pkg'")
    expect(errors[0].message).toContain(
      "import(/* webpackIgnore: true */ 'not-installed-pkg')"
    )

    expect(errors[0].message.startsWith('Module not found')).toBe(true)
    expect(errors[1]).toBe(relative)
  })

  it('builds once the import is left to the browser', async () => {
    const root = tempFolder('extjs-guarded-import-ignored-')

    writeProjectFiles(
      root,
      files(
        'guarded-import-ignored',
        GUARDED.replace(
          'import("not-installed-pkg")',
          'import(/* webpackIgnore: true */ "not-installed-pkg")'
        )
      )
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
  }, 120_000)
})
