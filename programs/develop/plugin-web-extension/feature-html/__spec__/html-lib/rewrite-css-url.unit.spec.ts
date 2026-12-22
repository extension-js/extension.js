import {describe, expect, it} from 'vitest'
import {rewriteCssUrl} from '../../html-lib/parse-html'

describe('rewriteCssUrl', () => {
  it('points every spelling of one target at the new address and keeps its quotes', () => {
    const css = [
      '.a{background:url("img/a.png")}',
      ".b{background:url( 'img/a.png' )}",
      '.c{background:URL(img/a.png), url(img/b.png)}'
    ].join('\n')

    expect(rewriteCssUrl(css, 'img/a.png', '/assets/a.1234.png')).toBe(
      [
        '.a{background:url("/assets/a.1234.png")}',
        ".b{background:url('/assets/a.1234.png')}",
        '.c{background:url(/assets/a.1234.png), url(img/b.png)}'
      ].join('\n')
    )
  })

  it('leaves a target that differs by its query or its hash', () => {
    const css =
      '.a{mask:url(i.svg#a)} .b{mask:url(i.svg#b)} .c{mask:url(i.svg)}'

    expect(rewriteCssUrl(css, 'i.svg#b', '/assets/i.9.svg#b')).toBe(
      '.a{mask:url(i.svg#a)} .b{mask:url(/assets/i.9.svg#b)} .c{mask:url(i.svg)}'
    )
  })

  it('quotes a bare target whose new address holds a space', () => {
    expect(
      rewriteCssUrl('a{b:url(x.png)}', 'x.png', '/assets/my x.1.png')
    ).toBe('a{b:url("/assets/my x.1.png")}')
  })

  it('leaves the sheet an @import names', () => {
    const css = '@import url("x.css"); @import url(x.css) screen;'

    expect(rewriteCssUrl(css, 'x.css', '/assets/x.1.css')).toBe(css)
  })
})
