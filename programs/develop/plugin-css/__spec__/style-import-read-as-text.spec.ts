import {describe, expect, it} from 'vitest'
import {findStyleImportsReadAsText} from '../css-lib/unplaced-style-imports'

describe('findStyleImportsReadAsText', () => {
  it.each([
    ['style.textContent = css'],
    ['sheet.replaceSync(css)'],
    ['chrome.scripting.insertCSS({target, css: css})'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the script's own source
    ['host.innerHTML = `<style>${css}</style><div></div>`']
  ])('names a plain sheet set as text by %s', (use) => {
    expect(
      findStyleImportsReadAsText(`import css from './card.css'\n${use}\n`)
    ).toEqual([{name: 'css', request: './card.css', line: 1}])
  })

  it.each([
    ["import css from './card.css?inline'\nstyle.textContent = css\n"],
    ["import css from './card.module.css'\nstyle.textContent = css.card\n"],
    ["import href from './card.css'\nlink.href = href\n"],
    ["import css from './card.css'\nstyle.textContent = css.trim()\n"],
    ["// import css from './card.css'\nstyle.textContent = css\n"]
  ])('leaves %j alone', (source) => {
    expect(findStyleImportsReadAsText(source)).toEqual([])
  })
})
