import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {
  bundledFileToken,
  EXTENSION_ROOT_PLACEHOLDER,
  toRuntimeStylesheetModule
} from '../inline-content-script-css'
import {
  REGISTERED_PROPERTIES_ATTRIBUTE,
  readRegisteredProperties
} from '../registered-css-properties'

const SHADOW =
  '@property --tw-shadow{syntax:"*";inherits:false;initial-value:0 0 #0000}'
const RING = '@property --tw-ring-color { syntax: "*"; inherits: false; }'

describe('readRegisteredProperties', () => {
  it('reads every @property rule of a sheet, in order, as written', () => {
    expect(
      readRegisteredProperties(
        `.a{box-shadow:var(--tw-shadow)}${SHADOW}\n.b { color: red; }\n${RING}`
      )
    ).toEqual([SHADOW, RING])
  })

  it('answers nothing for a sheet that registers no property', () => {
    expect(readRegisteredProperties('.a { --tw-shadow: 0 0 #0000; }')).toEqual(
      []
    )
  })

  it('reads a rule out of a layer without naming the layer', () => {
    expect(
      readRegisteredProperties(`@layer base { .a { color: red; } ${SHADOW} }`)
    ).toEqual([SHADOW])
  })

  it('keeps a rule inside the conditions it was written under', () => {
    expect(
      readRegisteredProperties(
        `@layer base{@supports (color: lab(0 0 0)){@media (min-width: 40em){${SHADOW}}}}`
      )
    ).toEqual([
      `@supports (color: lab(0 0 0)){@media (min-width: 40em){${SHADOW}}}`
    ])
  })

  it('leaves out a rule a browser would not honor where it stands', () => {
    expect(
      readRegisteredProperties(
        [
          `.a { ${SHADOW} }`,
          `@container (min-width: 10em) { ${SHADOW} }`,
          `@scope (.a) { ${SHADOW} }`
        ].join('\n')
      )
    ).toEqual([])
  })

  it('reads no rule out of a string or a comment', () => {
    expect(
      readRegisteredProperties(
        [
          `/* ${SHADOW} */`,
          `.a::after { content: "${SHADOW.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"; }`,
          `.b::after { content: "}"; } ${RING}`
        ].join('\n')
      )
    ).toEqual([RING])
  })

  it('reads a rule whose value holds a brace in a string', () => {
    const rule =
      '@property --label { syntax: "*"; inherits: false; initial-value: "}"; }'

    expect(readRegisteredProperties(`${rule} .a { color: red; }`)).toEqual([
      rule
    ])
  })
})

interface FakeElement {
  attributes: Record<string, string>
  textContent: string
  sheet: object | null
  parentNode: FakeParent | null
  nextSibling: FakeElement | string | null
  setAttribute(name: string, value: string): void
}

interface FakeParent {
  children: Array<FakeElement | string>
  firstChild: FakeElement | string | null
  insertBefore(element: FakeElement, before: FakeElement | string | null): void
}

class FakeSheet {
  text = ''

  replaceSync(text: string) {
    this.text = text
  }
}

// The page's own sheets stand in as plain names, so order is all they show.
function fakeDocument(pageSheets: string[] = [], refuses = false) {
  const head: FakeParent = {
    children: [...pageSheets],
    get firstChild() {
      return this.children[0] ?? null
    },
    insertBefore(element, before) {
      const from = this.children.indexOf(element)
      if (from !== -1) this.children.splice(from, 1)

      const at = before === null ? -1 : this.children.indexOf(before)
      if (at === -1) this.children.push(element)
      else this.children.splice(at, 0, element)

      element.parentNode = this
    }
  }

  const placed = () =>
    head.children.filter(
      (child): child is FakeElement => typeof child !== 'string'
    )

  const document = {
    head,
    documentElement: head,
    adoptedStyleSheets: [] as Array<FakeSheet | string>,
    createElement: (): FakeElement => ({
      attributes: {},
      textContent: '',
      sheet: refuses ? null : {},
      parentNode: null,
      get nextSibling() {
        return head.children[head.children.indexOf(this) + 1] ?? null
      },
      setAttribute(name, value) {
        this.attributes[name] = value
      }
    }),
    querySelectorAll: () => placed(),
    querySelector: (selector: string) =>
      placed().find(
        (element) =>
          selector ===
          `style[${REGISTERED_PROPERTIES_ATTRIBUTE}="${element.attributes[REGISTERED_PROPERTIES_ATTRIBUTE]}"]`
      ) || null
  }

  return {document, head, placed}
}

function evaluateModule(code: string, globals: Record<string, unknown>) {
  const module = {exports: ''}
  vm.runInNewContext(code, {module, ...globals})

  return String(module.exports)
}

function sheetText(exported: string) {
  return decodeURIComponent(exported.split(',').slice(1).join(','))
}

class CSSPropertyRule {}

const supported = {CSSPropertyRule, CSSStyleSheet: FakeSheet}

describe('a content script sheet that registers CSS properties', () => {
  const css = `.a{box-shadow:var(--tw-shadow)}${SHADOW}${RING}`

  it('puts the @property rules in a document sheet, ahead of the sheets of the page', () => {
    const {document, head, placed} = fakeDocument(['page-a', 'page-b'])

    evaluateModule(toRuntimeStylesheetModule(css), {document, ...supported})

    expect(placed()).toHaveLength(1)
    expect(placed()[0].textContent).toBe(`${SHADOW}\n${RING}`)
    expect(head.children.slice(1)).toEqual(['page-a', 'page-b'])
  })

  it('still answers the whole sheet, rules included, for the shadow root', () => {
    const {document} = fakeDocument()

    expect(
      sheetText(
        evaluateModule(toRuntimeStylesheetModule(css), {
          document,
          ...supported
        })
      )
    ).toBe(css)
  })

  it('adds nothing to the module of a sheet that registers no property', () => {
    const code = toRuntimeStylesheetModule('.a{--tw-shadow:0 0 #0000}')

    expect(code).not.toContain(REGISTERED_PROPERTIES_ATTRIBUTE)
    expect(code).not.toContain('CSSPropertyRule')
  })

  it('adds nothing to the page when the same rules are already placed', () => {
    const {document, placed} = fakeDocument(['page-a'])
    const code = toRuntimeStylesheetModule(css)

    evaluateModule(code, {document, ...supported})
    evaluateModule(code, {document, ...supported})

    expect(placed()).toHaveLength(1)
  })

  it('places an edited set after the one before it, so the edit wins, and both stay ahead of the page', () => {
    const {document, head, placed} = fakeDocument(['page-a'])
    const edited = SHADOW.replace('0 0 #0000', '0 0 #000f')

    evaluateModule(toRuntimeStylesheetModule(SHADOW), {
      document,
      ...supported
    })

    evaluateModule(toRuntimeStylesheetModule(edited), {
      document,
      ...supported
    })

    expect(placed().map((element) => element.textContent)).toEqual([
      SHADOW,
      edited
    ])

    expect(head.children[2]).toBe('page-a')
  })

  it('moves a set that comes back to the end, so it wins again', () => {
    const {document, placed} = fakeDocument()
    const edited = SHADOW.replace('0 0 #0000', '0 0 #000f')
    const run = (sheet: string) =>
      evaluateModule(toRuntimeStylesheetModule(sheet), {
        document,
        ...supported
      })

    run(SHADOW)
    run(edited)
    run(SHADOW)

    expect(placed().map((element) => element.textContent)).toEqual([
      edited,
      SHADOW
    ])
  })

  it('adopts a constructed sheet, ahead of the ones the page adopted, where the page refuses the element', () => {
    const {document} = fakeDocument([], true)
    document.adoptedStyleSheets = ['page-adopted']

    evaluateModule(toRuntimeStylesheetModule(css), {document, ...supported})

    expect(document.adoptedStyleSheets).toHaveLength(2)
    expect((document.adoptedStyleSheets[0] as FakeSheet).text).toBe(
      `${SHADOW}\n${RING}`
    )

    expect(document.adoptedStyleSheets[1]).toBe('page-adopted')
  })

  it('adopts nothing where the element was accepted', () => {
    const {document} = fakeDocument()

    evaluateModule(toRuntimeStylesheetModule(css), {document, ...supported})

    expect(document.adoptedStyleSheets).toEqual([])
  })

  it('touches no document in a browser that has no @property', () => {
    const {document, placed} = fakeDocument()

    expect(
      sheetText(evaluateModule(toRuntimeStylesheetModule(css), {document}))
    ).toBe(css)

    expect(placed()).toEqual([])
  })

  it('still answers the sheet where there is no document', () => {
    expect(sheetText(evaluateModule(toRuntimeStylesheetModule(css), {}))).toBe(
      css
    )
  })

  it('does the same in a Gecko build', () => {
    const {document, placed} = fakeDocument()

    evaluateModule(toRuntimeStylesheetModule(css, [], undefined, true), {
      document,
      ...supported
    })

    expect(placed().map((element) => element.textContent)).toEqual([
      `${SHADOW}\n${RING}`
    ])
  })

  it('leaves out a rule whose value names a file of the extension', () => {
    const {document, placed} = fakeDocument()
    const named = (address: string) =>
      `@property --mark{syntax:"<url>";inherits:false;initial-value:url("${address}")}`

    evaluateModule(
      toRuntimeStylesheetModule(
        `${named(`${EXTENSION_ROOT_PLACEHOLDER}img/a.png`)}${named(bundledFileToken(0))}${SHADOW}`,
        ['./b.png']
      ).replace(/import\.meta\.url/g, '"https://page.example/"'),
      {document, URL, ...supported}
    )

    expect(placed().map((element) => element.textContent)).toEqual([SHADOW])
  })

  it('leaves a component style block, which is a document sheet already, as it was', () => {
    expect(toRuntimeStylesheetModule(css, [], 'block-a')).not.toContain(
      REGISTERED_PROPERTIES_ATTRIBUTE
    )
  })
})
