import {createRequire} from 'node:module'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {shareProjectVueCompiler} from '../../js-tools/vue'
import {fakePackage, makeProject} from '../project-fixture'

// A loader folder outside the project, the way an isolated install keeps it.
function loaderApart() {
  const root = makeProject({
    'loader/index.js': '',
    'loader/compiler.js': 'throw new Error("looked up its own compiler")'
  })

  return path.join(root, 'loader', 'index.js')
}

function sharedCompiler(loader: string) {
  return createRequire(loader)('./compiler.js').compiler
}

describe('the compiler the Vue loader uses', () => {
  it('is the one the project vue brings', () => {
    const root = makeProject({'package.json': {dependencies: {vue: '3'}}})
    fakePackage(
      root,
      'vue',
      {version: '3.5.0'},
      {'compiler-sfc/index.js': 'module.exports = {from: "project vue"}'}
    )

    const loader = loaderApart()

    shareProjectVueCompiler(root, loader)

    expect(sharedCompiler(loader)).toEqual({from: 'project vue'})
  })

  it('is @vue/compiler-sfc for a vue that brings none', () => {
    const root = makeProject({'package.json': {dependencies: {vue: '3.2.0'}}})
    fakePackage(
      root,
      'vue',
      {version: '3.2.0', exports: {'.': './index.js'}},
      {'index.js': ''}
    )

    fakePackage(
      root,
      '@vue/compiler-sfc',
      {version: '3.2.0', main: 'index.js'},
      {'index.js': 'module.exports = {from: "project compiler"}'}
    )

    const loader = loaderApart()

    shareProjectVueCompiler(root, loader)

    expect(sharedCompiler(loader)).toEqual({from: 'project compiler'})
  })

  it('names what to install when the project has no compiler', () => {
    const root = makeProject({
      'package.json': {dependencies: {vue: '3.2.0'}},
      'loader/index.js': '',
      'loader/compiler.js': ''
    })

    // Present and closed, so a copy on NODE_PATH cannot answer for either.
    for (const name of ['vue', '@vue/compiler-sfc']) {
      fakePackage(root, name, {
        version: '3.2.0',
        exports: {'./package.json': './package.json'}
      })
    }

    expect(() =>
      shareProjectVueCompiler(root, path.join(root, 'loader', 'index.js'))
    ).toThrow(/@vue\/compiler-sfc@3\.2\.0/)
  })
})
