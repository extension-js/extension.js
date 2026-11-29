import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {trackTempFolders} from '../../__spec__/helpers/temp-folders'
import {configFileShape, exportedNamesOf} from '../hidden-package-subpath'

import {placePackageRootQuery} from '../package-root-query'

const tempFolder = trackTempFolders()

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

  it('names nothing for the file a key gives only to a require', () => {
    expect(exportedNamesOf(pkg, './dist/umd/x.js')).toEqual([])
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

describe('the config file an alias goes in', () => {
  const folder = (files: Record<string, string>) => {
    const root = fs.realpathSync(tempFolder('extjs-config-shape-'))

    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(root, name), text)
    }

    return root
  }

  it('is a module when the package says so, and names the file to create', () => {
    const root = folder({'package.json': '{"type":"module"}'})

    expect(configFileShape(root)).toEqual({
      name: 'extension.config.js',
      dir: root,
      esm: true,
      exists: false,
      hasHook: false
    })
  })

  it('is CommonJS without a type, whatever the extension of a sibling', () => {
    const root = folder({'package.json': '{}', 'extension.config.js': ''})

    expect(configFileShape(root).esm).toBe(false)
  })

  it('follows the extension over the package type', () => {
    const cjs = folder({
      'package.json': '{"type":"module"}',
      'extension.config.cjs': ''
    })
    const mjs = folder({'package.json': '{}', 'extension.config.mjs': ''})

    expect(configFileShape(cjs)).toMatchObject({
      name: 'extension.config.cjs',
      esm: false
    })

    expect(configFileShape(mjs)).toMatchObject({
      name: 'extension.config.mjs',
      esm: true
    })
  })

  it('says whether the file is there and already has a config hook', () => {
    const settings = folder({
      'package.json': '{}',
      'extension.config.js': 'module.exports = {browser: {chrome: {}}}\n'
    })
    const method = folder({
      'package.json': '{}',
      'extension.config.js': 'module.exports = {\n  config(config) {}\n}\n'
    })
    const property = folder({
      'package.json': '{}',
      'extension.config.js': 'module.exports = {config: (c) => c}\n'
    })

    expect(configFileShape(settings)).toMatchObject({
      exists: true,
      hasHook: false
    })

    expect(configFileShape(method)).toMatchObject({exists: true, hasHook: true})
    expect(configFileShape(property)).toMatchObject({
      exists: true,
      hasHook: true
    })
  })
})
