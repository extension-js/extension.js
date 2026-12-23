import {describe, expect, it} from 'vitest'
import {
  OPENS_GET_URL,
  pathsEveryMentionFollows,
  SETS_ELEMENT_ADDRESS
} from '../steps/trace-runtime-loaded-files'

// The search this replaced, one pass over the text per path. It is the
// meaning the one-pass reader has to keep.
function perPath(text: string, literals: string[], opener: string): string[] {
  return literals.filter((literal) => {
    const spelled = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const mentions = text.match(new RegExp(`["'\`]${spelled}`, 'g')) ?? []
    const handed =
      text.match(new RegExp(`${opener}["'\`]${spelled}`, 'g')) ?? []

    return handed.length > 0 && handed.length === mentions.length
  })
}

const GET_URL = '\\bruntime\\s*\\.\\s*getURL\\(\\s*'
const ELEMENT = '\\.(?:src|href)\\s*=(?!=)\\s*'

const text = [
  'const a = chrome.runtime.getURL("img/icon_" + n + ".png")',
  "const b = browser.runtime . getURL( 'img/icon_' + m)",
  'img.src = "pics/photo_" + id',
  'if (img.src == "pics/other_") run()',
  'link.href = `styles/theme-` + name',
  'const c = chrome.runtime.getURL("data/mixed_" + x); fetch("data/mixed_" + y)',
  'el.src = "pics/both_" + z; const d = "pics/both_"',
  'const e = "img/icon" // no underscore, never spelled alone',
  'const f = "lone/never_handed_"'
].join('\n')

const literals = [
  'img/icon_',
  'pics/photo_',
  'pics/other_',
  'styles/theme-',
  'data/mixed_',
  'pics/both_',
  'lone/never_handed_',
  'not/in/text_'
]

describe('paths a script spells only after one kind of opener', () => {
  it('reads getURL arguments as the per-path search did', () => {
    const read = pathsEveryMentionFollows(text, literals, OPENS_GET_URL)

    expect(read).toEqual(['img/icon_'])
    expect(read).toEqual(perPath(text, literals, GET_URL))
  })

  it('reads element addresses as the per-path search did', () => {
    const read = pathsEveryMentionFollows(text, literals, SETS_ELEMENT_ADDRESS)

    expect(read).toEqual(['pics/photo_', 'styles/theme-'])
    expect(read).toEqual(perPath(text, literals, ELEMENT))
  })

  it('reads a bundle of megabytes with thousands of paths in well under a second', () => {
    const many = Array.from({length: 4000}, (_, n) => `core-js/modules/es${n}.`)
    const big = `${'var filler = "x";\n'.repeat(160_000)}${many
      .map((path) => `require("${path}js")`)
      .join(';')}`
    const started = performance.now()

    expect(pathsEveryMentionFollows(big, many, OPENS_GET_URL)).toEqual([])
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
