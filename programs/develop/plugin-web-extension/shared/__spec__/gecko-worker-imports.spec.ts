import {describe, expect, it} from 'vitest'
import {
  GECKO_IMPORT_SCRIPTS_SHIM,
  geckoImportScriptsShim,
  listWorkerImportsInGeckoScripts,
  workerImportLoadOrder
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

describe('the order a worker loads its importScripts files in', () => {
  const entry = 'background/service_worker.js'

  it('loads a chained file after the ones named before its importer', () => {
    expect(
      workerImportLoadOrder(
        [
          {importer: entry, file: 'background/a.js'},
          {importer: entry, file: 'background/b.js'},
          {importer: 'background/b.js', file: 'background/c.js'}
        ],
        entry
      )
    ).toEqual(['background/a.js', 'background/c.js', 'background/b.js'])
  })

  it('loads each file once, where the first call for it stands', () => {
    expect(
      workerImportLoadOrder(
        [
          {importer: entry, file: 'a.js'},
          {importer: entry, file: 'b.js'},
          {importer: 'a.js', file: 'shared.js'},
          {importer: 'b.js', file: 'shared.js'},
          {importer: 'shared.js', file: 'a.js'}
        ],
        entry
      )
    ).toEqual(['shared.js', 'a.js', 'b.js'])
  })

  it('loads the files of a script no chain reaches ahead of the rest', () => {
    expect(
      workerImportLoadOrder(
        [
          {importer: entry, file: 'a.js'},
          {importer: 'background/compiled.js', file: 'deep.js'}
        ],
        entry
      )
    ).toEqual(['deep.js', 'a.js'])
  })
})
