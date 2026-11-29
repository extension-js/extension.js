import {describe, expect, it} from 'vitest'
import {
  EMPTY_CONTEXT_OPENING,
  emptyContextBodies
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
