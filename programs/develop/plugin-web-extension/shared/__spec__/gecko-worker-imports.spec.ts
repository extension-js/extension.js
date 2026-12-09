import {describe, expect, it} from 'vitest'
import {
  GECKO_IMPORT_SCRIPTS_SHIM,
  geckoImportScriptsShim,
  listWorkerImportsInGeckoScripts
} from '../gecko-worker-imports'

function runShim(files: string[]) {
  const scope: {importScripts?: (...names: unknown[]) => void} = {}
  const document = {
    currentScript: {src: 'moz-extension://id/background/import-scripts.js'}
  }

  new Function('globalThis', 'document', geckoImportScriptsShim(files))(
    scope,
    document
  )

  return scope.importScripts as (...names: unknown[]) => void
}

describe('the importScripts stand-in of a Firefox build', () => {
  it('does nothing for a file the build listed, however the call spells it', () => {
    const importScripts = runShim(['background/helpers.js', 'vendor/lib.js'])

    expect(() =>
      importScripts('helpers.js', './helpers.js', '/vendor/lib.js')
    ).not.toThrow()

    expect(() => importScripts('../vendor/lib.js')).not.toThrow()
  })

  it('throws, naming the file, for one the build did not list', () => {
    const importScripts = runShim(['background/helpers.js'])

    expect(() => importScripts('helpers.js', 'other.js')).toThrow(
      /importScripts\("other\.js"\) names a file this Firefox build did not list/
    )
  })
})

describe('listing worker imports in background.scripts', () => {
  it('puts the stand-in first, then the imports, then the entry', () => {
    expect(
      listWorkerImportsInGeckoScripts(
        {background: {scripts: ['background/service_worker.js']}},
        ['background/deep.js', 'background/helpers.js']
      ).background
    ).toEqual({
      scripts: [
        GECKO_IMPORT_SCRIPTS_SHIM,
        'background/deep.js',
        'background/helpers.js',
        'background/service_worker.js'
      ]
    })
  })

  it('leaves a manifest with no imports or no scripts list alone', () => {
    const noImports = {background: {scripts: ['a.js']}}
    const noScripts = {background: {page: 'bg.html'}}

    expect(listWorkerImportsInGeckoScripts(noImports, [])).toBe(noImports)
    expect(listWorkerImportsInGeckoScripts(noScripts, ['b.js'])).toBe(noScripts)
  })
})
