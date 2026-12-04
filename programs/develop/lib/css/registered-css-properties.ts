//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {createHash} from 'node:crypto'

export const REGISTERED_PROPERTIES_ATTRIBUTE = 'data-extjs-css-properties'

// A condition still decides whether its @property rule counts. A layer has
// no say in that, and naming one in the page would reorder the page's layers.
const CONDITION_BLOCKS = new Set(['media', 'supports'])
const DROPPED_BLOCKS = new Set(['layer'])

interface OpenBlock {
  // The at-rule and its condition as written, or nothing for a dropped block.
  opening?: string
  carriesProperties: boolean
}

function stringEnd(css: string, at: number): number {
  const quote = css[at]
  let end = at + 1

  while (end < css.length && css[end] !== quote && !/[\n\r\f]/.test(css[end])) {
    end += css[end] === '\\' ? 2 : 1
  }

  return Math.min(end + 1, css.length)
}

function commentEnd(css: string, at: number): number {
  const close = css.indexOf('*/', at + 2)

  return close === -1 ? css.length : close + 2
}

// Past the white space and the comments that open at `from`.
function blankEnd(css: string, from: number): number {
  let at = from

  while (at < css.length) {
    if (/\s/.test(css[at])) at++
    else if (css[at] === '/' && css[at + 1] === '*') at = commentEnd(css, at)
    else break
  }

  return at
}

// The next `{`, `}` or `;` that is CSS and not text in a string or a comment.
function nextDelimiter(css: string, from: number): number {
  let at = from

  while (at < css.length) {
    const char = css[at]

    if (char === '{' || char === '}' || char === ';') return at

    if (char === '"' || char === "'") at = stringEnd(css, at)
    else if (char === '/' && css[at + 1] === '*') at = commentEnd(css, at)
    else if (char === '\\') at += 2
    else at++
  }

  return css.length
}

function blockEnd(css: string, open: number): number {
  let depth = 0
  let at = open

  while (at < css.length) {
    at = nextDelimiter(css, at)
    if (at >= css.length) break

    if (css[at] === '{') depth++
    else if (css[at] === '}' && --depth === 0) return at + 1

    at++
  }

  return css.length
}

// Every @property rule of a sheet that a browser would honor at document
// level, in order, each inside the conditions it was written under.
export function readRegisteredProperties(css: string): string[] {
  if (!css.includes('@property')) return []

  const rules: string[] = []
  const open: OpenBlock[] = []
  let at = 0

  while (at < css.length) {
    const start = at
    const end = nextDelimiter(css, at)
    if (end >= css.length) break

    if (css[end] === ';') {
      at = end + 1
      continue
    }

    if (css[end] === '}') {
      open.pop()
      at = end + 1
      continue
    }

    const from = blankEnd(css, start)
    const prelude = css.slice(from, end)
    const name = /^@([\w-]+)/.exec(prelude)?.[1].toLowerCase()

    if (name === 'property') {
      const close = blockEnd(css, end)

      if (open.every((block) => block.carriesProperties)) {
        const wrappers = open.flatMap((block) => block.opening ?? [])

        rules.push(
          `${wrappers.map((opening) => `${opening}{`).join('')}${css.slice(from, close)}${'}'.repeat(wrappers.length)}`
        )
      }

      at = close
      continue
    }

    open.push({
      opening: name && CONDITION_BLOCKS.has(name) ? prelude.trim() : undefined,
      carriesProperties:
        name !== undefined &&
        (CONDITION_BLOCKS.has(name) || DROPPED_BLOCKS.has(name))
    })

    at = end + 1
  }

  return rules
}

// A registration counts only in a sheet of the document, never in one of a
// shadow root, so the rules go where the page's own later sheets still win.
export function registeredPropertyLines(found: string[]): string[] {
  if (found.length === 0) return []

  const rules = found.join('\n')

  const attribute = JSON.stringify(REGISTERED_PROPERTIES_ATTRIBUTE)
  const id = createHash('sha256').update(rules).digest('hex').slice(0, 12)
  const every = JSON.stringify(`style[${REGISTERED_PROPERTIES_ATTRIBUTE}]`)
  const same = JSON.stringify(
    `style[${REGISTERED_PROPERTIES_ATTRIBUTE}="${id}"]`
  )

  return [
    '(function () {',
    '  try {',
    '    if (typeof document !== "object" || !document || typeof document.createElement !== "function" || typeof CSSPropertyRule !== "function") return;',
    `    var rules = ${JSON.stringify(rules)};`,
    `    var el = document.querySelector(${same});`,
    `    var placed = document.querySelectorAll(${every});`,
    '    var last = placed.length ? placed[placed.length - 1] : null;',
    '    if (el && el === last) return;',
    '    if (!el) {',
    '      el = document.createElement("style");',
    `      el.setAttribute(${attribute}, ${JSON.stringify(id)});`,
    '      el.textContent = rules;',
    '    }',
    // The newest set follows the ones placed before it, so an edited rule
    // wins over its earlier copy, and all of them stay ahead of the page.
    '    var parent = last && last.parentNode ? last.parentNode : document.head || document.documentElement;',
    '    parent.insertBefore(el, last && last.parentNode ? last.nextSibling : parent.firstChild);',
    // A page's style-src can refuse the element, which leaves it no sheet.
    '    if (el.sheet || typeof CSSStyleSheet !== "function" || !document.adoptedStyleSheets) return;',
    '    var sheet = new CSSStyleSheet();',
    '    sheet.replaceSync(rules);',
    '    document.adoptedStyleSheets = [sheet].concat(Array.from(document.adoptedStyleSheets));',
    '  } catch (error) {}',
    '})();'
  ]
}
