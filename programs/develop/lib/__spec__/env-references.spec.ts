import dotenv from 'dotenv'
import {describe, expect, it} from 'vitest'
import {expandEnvReferences, parseEnvFile} from '../env-references'

const valuesOf = (source: string, outer: Record<string, string> = {}) =>
  expandEnvReferences(parseEnvFile(source), outer).values

const namesIn = (map: Map<string, Set<string>>, name: string) =>
  [...(map.get(name) || [])].sort()

describe('parseEnvFile', () => {
  it('reads every value as dotenv does and marks the single-quoted ones', () => {
    const source = [
      'PLAIN=one',
      "SINGLE='two $PLAIN'",
      'DOUBLE="three $PLAIN"',
      'export BACKTICK=`four`',
      "MULTILINE='five",
      "six'",
      "AGAIN='seven'",
      'AGAIN=eight # the last line wins',
      'EMPTY=',
      ''
    ].join('\r\n')
    const entries = parseEnvFile(Buffer.from(source))

    expect(
      Object.fromEntries(
        Object.entries(entries).map(([key, entry]) => [key, entry.value])
      )
    ).toEqual(dotenv.parse(source))

    expect(Object.keys(entries).filter((key) => entries[key].literal)).toEqual([
      'SINGLE',
      'MULTILINE'
    ])
  })
})

describe('expandEnvReferences', () => {
  it('fills a braced and a bare reference to another variable of the files', () => {
    expect(
      valuesOf(`A=one\nB=\${A}/two\nC=$A/three\nD="\${A} and $B"\n`)
    ).toEqual({A: 'one', B: 'one/two', C: 'one/three', D: 'one and one/two'})
  })

  it('fills a reference to a variable defined later and one reached through another', () => {
    expect(valuesOf(`C=\${B}/c\nB=\${A}/b\nA=a\n`)).toEqual({
      C: 'a/b/c',
      B: 'a/b',
      A: 'a'
    })
  })

  it('reads a name the real environment sets from there, even when a file sets it too', () => {
    expect(
      valuesOf(`HOME=/from-file\nBIN=$HOME/bin\nUSER_DIR=\${HOME}/me\n`, {
        HOME: '/from-shell'
      })
    ).toMatchObject({BIN: '/from-shell/bin', USER_DIR: '/from-shell/me'})
  })

  it(`takes the fallback of \${NAME:-fallback} for an unset or empty name and of \${NAME-fallback} for an unset one`, () => {
    expect(
      valuesOf(
        [
          'EMPTY=',
          'SET=yes',
          `A=\${MISSING:-fallback}`,
          `B=\${EMPTY:-fallback}`,
          `C=\${EMPTY-fallback}`,
          `D=\${SET:-fallback}`,
          `E=\${MISSING:-\${SET}/nested}`,
          `F=\${MISSING:-}`
        ].join('\n')
      )
    ).toMatchObject({
      A: 'fallback',
      B: 'fallback',
      C: '',
      D: 'yes',
      E: 'yes/nested',
      F: ''
    })
  })

  it('reads \\$ as a dollar sign and leaves a single-quoted value as written', () => {
    expect(
      valuesOf(`A=one\nPRICE=\\$5 and \\\${A}\nQUOTED='\${A} costs $A'\n`)
    ).toEqual({A: 'one', PRICE: `$5 and \${A}`, QUOTED: `\${A} costs $A`})
  })

  it('keeps a reference to a name nothing sets as written and reports it', () => {
    const expanded = expandEnvReferences(
      parseEnvFile(`URL=https://\${HOST}/v1\nHASH=$2b$10$abc\nVIA=\${URL}\n`)
    )

    expect(expanded.values).toEqual({
      URL: `https://\${HOST}/v1`,
      HASH: '$2b$10$abc',
      VIA: `https://\${HOST}/v1`
    })

    expect(namesIn(expanded.unset, 'URL')).toEqual(['HOST'])
    expect(namesIn(expanded.unset, 'HASH')).toEqual(['abc'])
    expect(namesIn(expanded.unset, 'VIA')).toEqual(['HOST'])
  })

  it('leaves a dollar sign that starts no reference alone', () => {
    expect(
      valuesOf(`A=one\nB=cost$ 5$\nC=^a$|\${A\nD=\${1A}\nE=\${A:+x}\n`)
    ).toEqual({
      A: 'one',
      B: 'cost$ 5$',
      C: `^a$|\${A`,
      D: `\${1A}`,
      E: `\${A:+x}`
    })
  })

  it('ends on variables that refer to each other, keeps each as written and names the loop', () => {
    const expanded = expandEnvReferences(
      parseEnvFile(
        `A=\${B}\nB=\${A}\nSELF=$SELF\nX=\${Y}\nY=\${Z}\nZ=\${X}\nOUTSIDE=\${A}!\n`
      )
    )

    expect(expanded.values).toEqual({
      A: `\${B}`,
      B: `\${A}`,
      SELF: '$SELF',
      X: `\${Y}`,
      Y: `\${Z}`,
      Z: `\${X}`,
      OUTSIDE: `\${B}!`
    })

    expect(expanded.cycles).toEqual([['A', 'B'], ['SELF'], ['X', 'Y', 'Z']])
  })

  it('lets the real environment break a loop a file would make', () => {
    expect(valuesOf(`PATH=\${PATH}:/extra\n`, {PATH: '/bin'})).toEqual({
      PATH: '/bin:/extra'
    })
  })

  it('lists every name a value took in, directly or through another variable', () => {
    const expanded = expandEnvReferences(
      parseEnvFile(
        `EXTENSION_PUBLIC_URL=https://\${MID}@host\nMID=\${API_TOKEN}\nAPI_TOKEN=shh\nALONE=x\n`
      )
    )

    expect(expanded.values.EXTENSION_PUBLIC_URL).toBe('https://shh@host')
    expect(namesIn(expanded.referenced, 'EXTENSION_PUBLIC_URL')).toEqual([
      'API_TOKEN',
      'MID'
    ])

    expect(namesIn(expanded.referenced, 'ALONE')).toEqual([])
  })

  it('never writes to the environment it reads from', () => {
    const outer = Object.freeze({HOME: '/h'})

    expect(valuesOf(`A=$HOME\nB=\${A}\n`, outer)).toEqual({A: '/h', B: '/h'})
    expect(outer).toEqual({HOME: '/h'})
  })
})
