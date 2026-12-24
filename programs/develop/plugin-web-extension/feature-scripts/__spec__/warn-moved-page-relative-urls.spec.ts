import {describe, expect, it} from 'vitest'
import {
  extractUrlAttributeLiterals,
  findMovedPageRelativeUrls
} from '../steps/warn-moved-page-relative-urls'

describe('src and href literals a script sets', () => {
  it('reads a props object, the shape JSX compiles to', () => {
    expect(
      extractUrlAttributeLiterals(
        '(0,r.jsx)("img",{src:"icon128.png",alt:""}),h("a",{"href":\'docs/help.html\'})'
      )
    ).toEqual(['icon128.png', 'docs/help.html'])
  })

  it('reads an assignment, setAttribute and a JSX attribute', () => {
    expect(
      extractUrlAttributeLiterals(
        [
          'img.src = "a.png"',
          'link.setAttribute("href", "b.css")',
          'const el = <img src="c.png" />',
          'const other = <img src={"d.png"} />'
        ].join('\n')
      )
    ).toEqual(['a.png', 'c.png', 'd.png', 'b.css'])
  })

  it('reads a template up to the query or hash that closes its path', () => {
    expect(
      extractUrlAttributeLiterals(
        [
          // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
          'a.href = `options.html#/rule?id=${ruleId}`',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
          'const link = <a href={`history.html?id=${id}`} />',
          'img.src = `plain.png`',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
          'img.src = `icons/icon-${size}.png`'
        ].join('\n')
      )
    ).toEqual(['options.html#/rule?id=', 'history.html?id=', 'plain.png'])
  })

  it('reads a window the page opens and a place it goes to', () => {
    expect(
      extractUrlAttributeLiterals(
        [
          'window.open("help.html")',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
          'window.open(`options.html#/history?id=${id}`, "_blank")',
          "location.assign('welcome.html')",
          'location.replace("done.html#end")',
          'request.open("GET", "data.json")',
          'window.open(url)'
        ].join('\n')
      )
    ).toEqual([
      'help.html',
      'options.html#/history?id=',
      'welcome.html',
      'done.html#end'
    ])
  })

  it('leaves a comparison, a computed value and a comment alone', () => {
    expect(
      extractUrlAttributeLiterals(
        [
          'if (img.src == "a.png") {}',
          'if (img.src === "a.png") {}',
          'img.src = base + "a.png"',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
          'img.src = `${base}a.png`',
          '// img.src = "b.png"'
        ].join('\n')
      )
    ).toEqual([])
  })
})

describe('findMovedPageRelativeUrls', () => {
  const shipped = new Set([
    'sidebar/index.html',
    'sidebar/index.js',
    'sidebar/beside.png',
    'logo.png',
    'img/deep.svg',
    'beside.png'
  ])
  const find = (text: string, source = 'index.html') =>
    findMovedPageRelativeUrls(
      [
        {
          source,
          output: 'sidebar/index.html',
          scripts: [{assetName: 'sidebar/index.js', text}]
        }
      ],
      (distRel) => shipped.has(distRel)
    )

  it('names a file the output holds where the page was written, not beside it', () => {
    expect(
      find('h("img",{src:"logo.png"}),h("img",{src:"./img/deep.svg"})')
    ).toEqual([
      {
        page: 'sidebar/index.html',
        assetName: 'sidebar/index.js',
        literal: 'logo.png',
        requested: 'sidebar/logo.png',
        emitted: 'logo.png'
      },
      {
        page: 'sidebar/index.html',
        assetName: 'sidebar/index.js',
        literal: './img/deep.svg',
        requested: 'sidebar/img/deep.svg',
        emitted: 'img/deep.svg'
      }
    ])
  })

  it('names a page a template opens with a hash, by the path the template spells', () => {
    const pages = new Set([...shipped, 'options.html'])

    expect(
      findMovedPageRelativeUrls(
        [
          {
            source: 'popup.html',
            output: 'action/index.html',
            scripts: [
              {
                assetName: 'action/index.js',
                // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
                text: 'window.open(`options.html#/rule?id=${e}`)'
              }
            ]
          }
        ],
        (distRel) => pages.has(distRel)
      )
    ).toEqual([
      {
        page: 'action/index.html',
        assetName: 'action/index.js',
        literal: 'options.html#/rule?id=',
        requested: 'action/options.html',
        emitted: 'options.html'
      }
    ])
  })

  it('reports a literal once per page', () => {
    expect(find('a({src:"logo.png"});b({src:"logo.png"})')).toHaveLength(1)
  })

  it('leaves alone a rooted path, a url, a file beside the page and one the output lacks', () => {
    expect(
      find(
        [
          'a({src:"/logo.png"})',
          'a({src:"https://example.com/logo.png"})',
          'a({src:"data:image/png;base64,AAAA"})',
          'a({src:"beside.png"})',
          'a({src:"missing.png"})',
          'a({href:"#top"})',
          'a({href:"logo"})'
        ].join(';')
      )
    ).toEqual([])
  })

  it('leaves alone a page the build ships in the folder it was written in', () => {
    expect(find('a({src:"logo.png"})', 'sidebar/index.html')).toEqual([])
  })

  it('resolves against the folder the page was written in', () => {
    // Written in panel/, where logo.png never resolved to the root file.
    expect(find('a({src:"logo.png"})', 'panel/index.html')).toEqual([])
    // One folder deep before and after, so the climb still lands on it.
    expect(find('a({src:"../logo.png"})', 'panel/index.html')).toEqual([])
    expect(find('a({src:"../beside.png"})', 'a/b/index.html')).toEqual([])
  })
})
