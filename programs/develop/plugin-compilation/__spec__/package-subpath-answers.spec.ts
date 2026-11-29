import {describe, expect, it} from 'vitest'
import {exportedNamesOf} from '../hidden-package-subpath'
import {placePackageRootQuery} from '../package-root-query'

describe('the names a package exports a hidden file under', () => {
  const pkg = {
    name: '@ffmpeg/core',
    exports: {
      '.': {import: './dist/esm/ffmpeg-core.js', require: './dist/umd/x.js'},
      './wasm': './dist/esm/ffmpeg-core.wasm',
      './files/*': './dist/esm/*',
      './package.json': './package.json'
    }
  }

  it('finds a string target and a target inside a condition', () => {
    expect(exportedNamesOf(pkg, './dist/esm/ffmpeg-core.wasm')).toEqual([
      '@ffmpeg/core/wasm'
    ])

    expect(exportedNamesOf(pkg, './dist/esm/ffmpeg-core.js')).toEqual([
      '@ffmpeg/core'
    ])
  })

  it('names nothing for a file only a pattern or no key reaches', () => {
    expect(exportedNamesOf(pkg, './dist/esm/worker.js')).toEqual([])
  })

  it('names nothing when exports is a bare string or the name is gone', () => {
    expect(exportedNamesOf({name: 'a', exports: './a.js'}, './a.js')).toEqual(
      []
    )

    expect(exportedNamesOf({exports: {'.': './a.js'}}, './a.js')).toEqual([])
  })
})

describe('a package root import that carries a query', () => {
  const resolve = (_context: string, request: string) => `/nm/${request}/a.js`

  it('becomes the resolved file with the query kept', () => {
    expect(placePackageRootQuery('pkg?url', '/src', resolve)).toBe(
      '/nm/pkg/a.js?url'
    )

    expect(placePackageRootQuery('@scope/pkg?raw&x=1', '/src', resolve)).toBe(
      '/nm/@scope/pkg/a.js?raw&x=1'
    )
  })

  it('leaves every other request to the resolver', () => {
    for (const request of [
      'pkg',
      'pkg/sub?url',
      './file?url',
      '/abs/file?url',
      'C:\\file?url',
      'node:fs?x',
      'data:text/javascript,1?x',
      'loader!pkg?url',
      '@scope?url'
    ]) {
      expect(placePackageRootQuery(request, '/src', resolve), request).toBe(
        undefined
      )
    }
  })

  it('leaves the request alone when the root does not resolve', () => {
    expect(placePackageRootQuery('pkg?url', '/src', () => false)).toBe(
      undefined
    )

    expect(
      placePackageRootQuery('pkg?url', '/src', () => {
        throw new Error('no')
      })
    ).toBe(undefined)
  })
})
