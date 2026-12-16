import * as path from 'node:path'
import {describe, expect, it, vi} from 'vitest'
import type {PnpApi} from '../../lib/yarn-pnp'
import {
  PnpSharedCachePlugin,
  placeSharedCacheRequest
} from '../pnp-shared-cache'

const svelte = path.resolve('/cache/svelte.zip/node_modules/svelte')
const esmEnv = path.resolve('/cache/esm-env.zip/node_modules/esm-env')
const ms = path.resolve('/cache/ms.zip/node_modules/ms')

const pnp: PnpApi = {
  resolveToUnqualified: (request) => {
    if (request === 'esm-env') return esmEnv
    if (request === 'ms') return ms

    throw new Error(`${request} is not declared`)
  },
  resolveRequest: () => null
}

// Only what the bundler answers is found. Everything else is a miss.
function bundler(answers: Record<string, string | false>) {
  return vi.fn((from: string, request: string) => {
    const answer = answers[`${from} ${request}`]
    if (answer === undefined) throw new Error("Can't resolve")

    return answer
  })
}

describe('a request from a package in the Yarn cache shared by projects', () => {
  it('is answered by the exports map of the package it names', () => {
    const resolve = bundler({
      [`${esmEnv} esm-env/browser`]: path.join(esmEnv, 'true.js')
    })

    expect(
      placeSharedCacheRequest('esm-env/browser?x', svelte, pnp, resolve)
    ).toBe(`${path.join(esmEnv, 'true.js')}?x`)
  })

  it('is asked by path when the package has no exports map', () => {
    const resolve = bundler({[`${ms} ${ms}`]: path.join(ms, 'index.js')})

    expect(placeSharedCacheRequest('ms', svelte, pnp, resolve)).toBe(
      path.join(ms, 'index.js')
    )
  })

  it('is left alone when the bundler already answers it', () => {
    const found = bundler({[`${svelte} ms`]: '/project/alias.js'})
    const emptied = bundler({[`${svelte} ms`]: false})

    expect(placeSharedCacheRequest('ms', svelte, pnp, found)).toBeUndefined()
    expect(placeSharedCacheRequest('ms', svelte, pnp, emptied)).toBeUndefined()
  })

  it('is left alone when Yarn does not know the package', () => {
    expect(
      placeSharedCacheRequest('left-pad', svelte, pnp, bundler({}))
    ).toBeUndefined()
  })

  it.each([
    './file.js',
    '../up.js',
    '/root.js',
    'data:text/js,1',
    '!!a!b',
    '#in'
  ])('is never read as a package name when it is %s', (request) => {
    const resolve = bundler({})

    expect(
      placeSharedCacheRequest(request, svelte, pnp, resolve)
    ).toBeUndefined()

    expect(resolve).not.toHaveBeenCalled()
  })
})

describe('PnpSharedCachePlugin', () => {
  it("adds nothing to a project without Plug'n'Play", () => {
    const tap = vi.fn()

    new PnpSharedCachePlugin().apply({
      hooks: {normalModuleFactory: {tap}},
      options: {context: process.cwd()}
    } as never)

    expect(tap).not.toHaveBeenCalled()
  })
})
