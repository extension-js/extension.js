import {describe, expect, it} from 'vitest'
import {checkLoaderOptions} from '../check-loader-options'

const kinds = {
  file: 'string',
  live: 'boolean',
  names: 'string[]',
  entries: 'object[]',
  folder: 'path-or-false'
} as const

function check(options: object, settings?: {allowUnknown?: boolean}) {
  return () => checkLoaderOptions('own-loader', options, kinds, settings)
}

describe('checkLoaderOptions', () => {
  it('accepts every kind, an absent option and an undefined one', () => {
    expect(
      check({
        file: 'a.js',
        live: false,
        names: ['a'],
        entries: [{}],
        folder: false
      })
    ).not.toThrow()

    expect(check({folder: 'scripts', live: undefined})).not.toThrow()
    expect(check({})).not.toThrow()
  })

  it.each([
    [{file: 1}, 'own-loader needs "file" to be a string.'],
    [{live: 'yes'}, 'own-loader needs "live" to be a boolean.'],
    [{names: ['a', 2]}, 'own-loader needs "names" to be an array of strings.'],
    [
      {entries: [null]},
      'own-loader needs "entries" to be an array of objects.'
    ],
    [{folder: true}, 'own-loader needs "folder" to be a string or false.']
  ])('refuses %o', (options, message) => {
    expect(check(options)).toThrow(message)
  })

  it('refuses an option it does not know unless told otherwise', () => {
    expect(check({extra: 1})).toThrow('own-loader has no option named "extra".')
    expect(check({extra: 1}, {allowUnknown: true})).not.toThrow()
  })
})
