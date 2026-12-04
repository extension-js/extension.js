// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {describe, expect, it} from 'vitest'
import {findNoncharacters} from '../steps/escape-noncharacters'

// Each one is a character Chrome will not accept raw in a content script.
const NONCHARACTERS = [
  '\uFDD0',
  '\uFDEF',
  '\uFFFE',
  '\uFFFF',
  '\u{1FFFE}',
  '\u{8FFFF}',
  '\u{10FFFE}',
  '\u{10FFFF}'
]

// The text a build ships once every reported edit is applied.
function escapeNoncharacters(
  source: string,
  syntax: 'script' | 'sheet' = 'script'
): string {
  let escaped = ''
  let from = 0

  for (const {start, end, text} of findNoncharacters(source, syntax)) {
    escaped += source.slice(from, start) + text
    from = end
  }

  return escaped + source.slice(from)
}

const evaluate = (expression: string) =>
  new Function(`return ${expression}`)() as unknown

const isAscii = (text: string) => !/[^\0-\x7f]/.test(text)

describe('findNoncharacters', () => {
  it('writes every noncharacter of a string as an escape that names the same character', () => {
    for (const character of NONCHARACTERS) {
      const escaped = escapeNoncharacters(`"a${character}b"`)

      expect(isAscii(escaped)).toBe(true)
      expect(evaluate(escaped)).toBe(`a${character}b`)
    }
  })

  it('keeps the meaning of a template and of a regular expression with or without the u flag', () => {
    const template = escapeNoncharacters('`a\uFFFF$' + '{1}\u{1FFFE}`')
    const range = escapeNoncharacters('/[\uFDD0-\uFDEF]/')
    const astral = escapeNoncharacters('/^[\u{1FFFE}]$/u')

    expect(isAscii(template + range + astral)).toBe(true)
    expect(evaluate(template)).toBe('a\uFFFF1\u{1FFFE}')
    expect((evaluate(range) as RegExp).test('\uFDD5')).toBe(true)
    expect((evaluate(range) as RegExp).test('\uFDF0')).toBe(false)
    expect((evaluate(astral) as RegExp).test('\u{1FFFE}')).toBe(true)
  })

  it('takes the place of a backslash that escapes the character and follows one that is itself escaped', () => {
    const escapedCharacter = escapeNoncharacters('"\\\uFFFF"')
    const escapedBackslash = escapeNoncharacters('"\\\\\uFFFF"')

    expect(escapedCharacter).toBe('"\\uFFFF"')
    expect(evaluate(escapedCharacter)).toBe('\uFFFF')
    expect(escapedBackslash).toBe('"\\\\\\uFFFF"')
    expect(evaluate(escapedBackslash)).toBe('\\\uFFFF')
  })

  it('ends a sheet escape with a space so the next character stays its own', () => {
    expect(escapeNoncharacters('a::after{content:"\uFFFFA"}', 'sheet')).toBe(
      'a::after{content:"\\FFFF A"}'
    )

    expect(escapeNoncharacters('a{content:"\u{10FFFE} x"}', 'sheet')).toBe(
      'a{content:"\\10FFFE  x"}'
    )

    expect(escapeNoncharacters('a{content:"\\\uFDD0"}', 'sheet')).toBe(
      'a{content:"\\FDD0 "}'
    )
  })

  it('returns text Chrome accepts untouched, other non-ASCII characters included', () => {
    for (const text of [
      'const s = "plain"',
      'const s = "\u738B\u4F1F \u2026 \u00E9"',
      'const s = "\uFFFD\uFEFF\uE000\uFDCF\uFDF0\u{1F600}\u{1FFFD}"',
      'const s = "\\uFFFF"'
    ]) {
      expect(findNoncharacters(text)).toEqual([])
      expect(escapeNoncharacters(text)).toBe(text)
    }
  })

  it('reports where each character sits so a source map can follow the edit', () => {
    expect(findNoncharacters('ab\uFFFFcd\\\u{1FFFE}')).toEqual([
      {start: 2, end: 3, text: '\\uFFFF'},
      {start: 5, end: 8, text: '\\uD83F\\uDFFE'}
    ])
  })
})
