import {describe, expect, it} from 'vitest'
import {
  compileProject,
  configure,
  fakePackage,
  MANIFEST,
  makeProject,
  swcOptionsFor,
  swcRules
} from './project-fixture'

const CREATE_ELEMENT =
  'function createElement(type, props) {\n' +
  '  return {type: type, props: props, children: [].slice.call(arguments, 2)}\n' +
  '}\n' +
  "module.exports = {createElement: createElement, Fragment: 'fragment'}\n"

const VIEW =
  "import * as React from 'react'\n" +
  'const view = <div className="a"><span>hi</span></div>\n' +
  'console.log(view)\n'

// A React from before the JSX runtime existed: createElement and nothing else.
function withOldReact(root: string) {
  fakePackage(
    root,
    'react',
    {version: '16.8.6', main: 'index.js'},
    {'index.js': CREATE_ELEMENT}
  )
}

function reactTransformOf(rules: ReturnType<typeof swcRules>) {
  return swcOptionsFor(rules.pages, 'view.tsx').jsc.transform.react
}

describe('the JSX runtime follows the installed React and the tsconfig', () => {
  it('compiles JSX to createElement when React ships no JSX runtime', async () => {
    const root = makeProject({
      'package.json': {name: 'fixture', dependencies: {react: '16.8.6'}},
      'manifest.json': MANIFEST,
      'tsconfig.json': {compilerOptions: {jsx: 'react'}},
      'view.tsx': VIEW
    })
    withOldReact(root)

    const {errors, read} = await compileProject(
      root,
      {view: './view.tsx'},
      'production'
    )

    expect(errors).toEqual([])
    expect(read('view')).toContain('createElement("div"')
    expect(read('view')).not.toContain('jsx-runtime')
  }, 60_000)

  it('goes classic for an old React whatever the tsconfig says', async () => {
    const root = makeProject({
      'package.json': {name: 'fixture', dependencies: {react: '16.8.6'}},
      'manifest.json': MANIFEST,
      'tsconfig.json': {compilerOptions: {jsx: 'react-jsx'}}
    })
    withOldReact(root)

    expect(reactTransformOf(swcRules(await configure(root)))).toMatchObject({
      runtime: 'classic'
    })
  })

  it('stays automatic for a React that ships the JSX runtime', async () => {
    const root = makeProject({
      'package.json': {name: 'fixture', dependencies: {react: '16.14.0'}},
      'manifest.json': MANIFEST,
      'tsconfig.json': {compilerOptions: {jsx: 'react-jsx'}}
    })
    fakePackage(
      root,
      'react',
      {version: '16.14.0', main: 'index.js'},
      {'index.js': CREATE_ELEMENT, 'jsx-runtime.js': 'exports.jsx = 1\n'}
    )

    expect(reactTransformOf(swcRules(await configure(root)))).toMatchObject({
      runtime: 'automatic',
      importSource: 'react'
    })
  })

  it('stays automatic for a current React under a bare jsx: react', async () => {
    const root = makeProject({
      'package.json': {name: 'fixture', dependencies: {react: '16.14.0'}},
      'manifest.json': MANIFEST,
      'tsconfig.json': {compilerOptions: {jsx: 'react'}}
    })
    fakePackage(
      root,
      'react',
      {version: '16.14.0', main: 'index.js'},
      {'index.js': CREATE_ELEMENT, 'jsx-runtime.js': 'exports.jsx = 1\n'}
    )

    expect(reactTransformOf(swcRules(await configure(root)))).toMatchObject({
      runtime: 'automatic',
      importSource: 'react'
    })
  })

  it('takes the factory names a classic tsconfig sets', async () => {
    const root = makeProject({
      'package.json': {name: 'fixture', dependencies: {preact: '10.0.0'}},
      'manifest.json': MANIFEST,
      'tsconfig.json': {
        compilerOptions: {
          jsx: 'react',
          jsxFactory: 'h',
          jsxFragmentFactory: 'Fragment'
        }
      }
    })

    const react = reactTransformOf(swcRules(await configure(root)))

    expect(react).toMatchObject({
      runtime: 'classic',
      pragma: 'h',
      pragmaFrag: 'Fragment'
    })

    expect(react).not.toHaveProperty('importSource')
  })
})
