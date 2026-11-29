import {describe, expect, it} from 'vitest'
import {
  EMPTY_CONTEXT_OPENING,
  EMPTY_SYNC_CONTEXT_OPENING,
  emptyContextBodies,
  syncContextIdAt
} from '../steps/keep-unplaceable-imports-native'

describe('the stand-in the bundler writes for an import it cannot place', () => {
  it('is found once for each time the text holds it', () => {
    const one = `${EMPTY_CONTEXT_OPENING}\n  return Promise.resolve()\n}\n`
    const text = `var a = 1\n${one}var b = 2\n${one}`
    const bodies = emptyContextBodies(text)

    expect(bodies).toHaveLength(2)

    for (const at of bodies) {
      expect(text.slice(at - EMPTY_CONTEXT_OPENING.length, at)).toBe(
        EMPTY_CONTEXT_OPENING
      )
    }
  })

  it('is not found in a text that only names it', () => {
    expect(
      emptyContextBodies('__rspack_empty_async_context.keys = () => []\n')
    ).toEqual([])

    expect(emptyContextBodies('')).toEqual([])
  })
})

describe('the stand-in for a request read at once', () => {
  const standIn = (id: string) =>
    `${EMPTY_SYNC_CONTEXT_OPENING}\n  var e = new Error("Cannot find module '" + req + "'");\n  throw e;\n}\n` +
    '__rspack_empty_context.keys = () => ([]);\n' +
    '__rspack_empty_context.resolve = __rspack_empty_context;\n' +
    `__rspack_empty_context.id = ${id};\n`

  it('is told from the import one, and names the module it stands for', () => {
    const text = `${standIn('291')}var gap = 1\n${standIn('"./src sync"')}`
    const bodies = emptyContextBodies(text, EMPTY_SYNC_CONTEXT_OPENING)

    expect(emptyContextBodies(text)).toEqual([])
    expect(bodies.map((at) => syncContextIdAt(text, at))).toEqual([
      '291',
      './src sync'
    ])
  })

  it('names nothing when no id line follows', () => {
    expect(syncContextIdAt(`${EMPTY_SYNC_CONTEXT_OPENING} }`, 0)).toBe(
      undefined
    )
  })
})
