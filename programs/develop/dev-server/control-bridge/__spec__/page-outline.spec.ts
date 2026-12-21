import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {
  OUTLINE_DEFAULT_MAX_CHARS,
  OUTLINE_FIT_FUNCTION,
  OUTLINE_MOST_MAX_CHARS,
  OUTLINE_READABLE_FIELD_FUNCTION,
  outlineOptions,
  PAGE_OUTLINE_FUNCTION,
  pageOutlineExpression
} from '../page-outline'
import {
  buildBridgeProducerSource,
  buildBridgeRelaySource
} from '../producer-runtime'

interface OutlineFieldInfo {
  type: string
  autocomplete: string
  labels: string[]
  masked: boolean
  maxLength: number
  toggles: string[]
}

interface OutlineLine {
  text: string
  prio: number
  area: number
  interactive?: boolean
  reading?: boolean
  heading?: boolean
  important?: boolean
  areaRoot?: boolean
}

interface OutlineArea {
  ref: string
  role: string
  line?: number
  parent?: number
}

interface OutlineFit {
  text: string
  truncated: boolean
  omitted: number
  omittedInteractive: number
}

const readable = vm.runInNewContext(`(${OUTLINE_READABLE_FIELD_FUNCTION})`) as (
  field: OutlineFieldInfo | null,
  name: string
) => boolean

const fitLines = vm.runInNewContext(`(${OUTLINE_FIT_FUNCTION})`) as (
  lines: OutlineLine[],
  areas: OutlineArea[],
  maxChars: number,
  notice?: string,
  rootRef?: string
) => OutlineFit

const field = (over: Partial<OutlineFieldInfo> = {}): OutlineFieldInfo => ({
  type: 'text',
  autocomplete: '',
  labels: [],
  masked: false,
  maxLength: -1,
  toggles: [],
  ...over
})

describe('the rule for a field value an outline may print', () => {
  it('prints a plain field', () => {
    expect(readable(field({labels: ['city']}), 'City')).toBe(true)
    expect(readable(field({type: 'email'}), 'Passenger name')).toBe(true)
  })

  it('hides a field it could not describe', () => {
    expect(readable(null, 'City')).toBe(false)
    expect(readable({} as OutlineFieldInfo, 'City')).toBe(false)
  })

  it.each([
    ['a password', field({type: 'password'})],
    ['a file', field({type: 'file'})],
    ['a field the page masks', field({masked: true})],
    ['a one-character code cell', field({type: 'tel', maxLength: 1})],
    ['a one-time code', field({autocomplete: 'one-time-code'})],
    ['a card number', field({autocomplete: 'section-pay CC-NUMBER'})],
    ['a field labeled as a token', field({labels: ['', 'apiKey']})],
    ['a password its button shows', field({toggles: ['Hide password']})]
  ])('hides %s', (_label, info) => {
    expect(readable(info, 'Field')).toBe(false)
  })

  it('hides a field whose name alone says it is secret', () => {
    expect(readable(field(), 'Verification code')).toBe(false)
    expect(readable(field(), 'PIN')).toBe(false)
    expect(readable(field(), 'Pinned tabs')).toBe(true)
  })
})

const line = (text: string, over: Partial<OutlineLine> = {}): OutlineLine => ({
  text,
  prio: 5,
  area: -1,
  ...over
})

describe('the lines an outline keeps under its cap', () => {
  it('keeps every line and adds no footer when all of it fits', () => {
    const made = fitLines([line('a'), line('b')], [], 100)

    expect(made).toEqual({
      text: 'a\nb',
      truncated: false,
      omitted: 0,
      omittedInteractive: 0
    })
  })

  it('keeps a dialog and the main content before a long navigation', () => {
    const areas: OutlineArea[] = [
      {ref: 'e1', role: 'navigation', line: 0, parent: -1},
      {ref: 'e2', role: 'main', line: 41, parent: -1}
    ]
    const lines = [
      line('@e1 [navigation]', {prio: 4, area: 0, areaRoot: true}),
      ...Array.from({length: 40}, (_, i) =>
        line(`  @n${i} [link] "Page ${i}"`, {
          prio: 4,
          area: 0,
          interactive: true
        })
      ),
      line('@e2 [main]', {prio: 2, area: 1, areaRoot: true}),
      line('  @e50 [button] "Save"', {prio: 2, area: 1, interactive: true}),
      line('@e60 [button] "Yes"', {prio: 1, interactive: true})
    ]
    const made = fitLines(lines, areas, 400)
    const kept = made.text.split('\n')

    expect(made.text.length).toBeLessThanOrEqual(400)
    expect(kept).toContain('@e2 [main]')
    expect(kept).toContain('  @e50 [button] "Save"')
    expect(kept).toContain('@e60 [button] "Yes"')
    expect(made.truncated).toBe(true)
    expect(made.omitted).toBeGreaterThan(0)
    expect(made.omittedInteractive).toBe(made.omitted)
    expect(kept[kept.length - 1]).toMatch(
      /^… \d+ lines omitted \(\d+ interactive\): @e1 \[navigation\] \d+\. Read one container with --root @e1, or raise --max-chars\.$/
    )
  })

  it('prints the kept lines in document order', () => {
    const lines = [
      line('low', {prio: 5}),
      line('dialog', {prio: 1}),
      line('main', {prio: 2})
    ]

    expect(fitLines(lines, [], 100).text).toBe('low\ndialog\nmain')
  })

  it('puts a focused or checked line before its neighbors', () => {
    const lines = [
      ...Array.from({length: 30}, (_, i) => line(`[link] "row ${i}"`)),
      line('[checkbox] "Sync" checked', {important: true})
    ]

    expect(fitLines(lines, [], 160).text).toContain('[checkbox] "Sync" checked')
  })

  it('keeps a quarter of the cap for headings and text', () => {
    const lines = [
      ...Array.from({length: 30}, (_, i) =>
        line(`@b${i} [button] "Action ${i}"`, {prio: 1, interactive: true})
      ),
      line('[heading] "Billing" level=1', {reading: true, heading: true})
    ]

    expect(fitLines(lines, [], 300).text).toContain(
      '[heading] "Billing" level=1'
    )
  })

  it('keeps a container line with the first child it keeps', () => {
    const areas: OutlineArea[] = [
      {ref: 'e1', role: 'form', line: 0, parent: -1}
    ]
    const lines = [
      line('@e1 [form] "Account"', {prio: 3, area: 0, areaRoot: true}),
      line('  @e2 [textbox] "Email"', {
        prio: 3,
        area: 0,
        interactive: true,
        important: true
      })
    ]

    expect(fitLines(lines, areas, 100).text).toBe(
      '@e1 [form] "Account"\n  @e2 [textbox] "Email"'
    )
  })

  it('does not send the reader back to the container already asked for', () => {
    const areas: OutlineArea[] = [
      {ref: 'e3', role: 'navigation', line: 0, parent: -1}
    ]
    const lines = [
      line('@e3 [navigation]', {prio: 4, area: 0, areaRoot: true}),
      ...Array.from({length: 40}, (_, i) =>
        line(`  @n${i} [link] "Page ${i}"`, {area: 0, interactive: true})
      )
    ]
    const made = fitLines(lines, areas, 300, '', '@e3')

    expect(made.text).toMatch(/Raise --max-chars to read them\.$/)
    expect(made.text).not.toContain('--root')
  })

  it('says so when the walk stopped early', () => {
    const made = fitLines(
      [line('a')],
      [],
      200,
      'The walk stopped at 20000 elements.'
    )

    expect(made.truncated).toBe(true)
    expect(made.text).toBe('a\n… The walk stopped at 20000 elements.')
  })
})

describe('the outline options', () => {
  it('answers the default cap for a missing or bad one', () => {
    expect(outlineOptions({})).toEqual({maxChars: OUTLINE_DEFAULT_MAX_CHARS})
    expect(outlineOptions({maxChars: Number.NaN})).toEqual({
      maxChars: OUTLINE_DEFAULT_MAX_CHARS
    })
  })

  it('holds a cap to the most one result carries', () => {
    expect(outlineOptions({maxChars: 5000000, root: '@e4'})).toEqual({
      maxChars: OUTLINE_MOST_MAX_CHARS,
      root: '@e4'
    })
  })
})

describe('the outline source a page runs', () => {
  it('parses as one function', () => {
    expect(typeof vm.runInNewContext(`(${PAGE_OUTLINE_FUNCTION})`)).toBe(
      'function'
    )

    expect(
      () => new vm.Script(pageOutlineExpression({root: '@e1'}))
    ).not.toThrow()
  })

  it('is part of the bridge and of the surface relay, which still parse', () => {
    const producer = buildBridgeProducerSource({
      controlPort: 9333,
      instanceId: 'abc'
    })
    const relay = buildBridgeRelaySource({context: 'popup'})

    for (const source of [producer, relay]) {
      expect(source).toContain('__extjsOutlineRefs')
      expect(() => new vm.Script(source)).not.toThrow()
    }
  })
})
