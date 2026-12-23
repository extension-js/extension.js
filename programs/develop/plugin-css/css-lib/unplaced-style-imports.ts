//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {blankComments} from '../../lib/blank-comments'

interface UnplacedStyleImport {
  request: string
  line: number
}

const STYLE_REQUEST = /\.(?:css|scss|sass|less)$/i
const STYLE_MODULE_REQUEST = /\.module\.(?:css|scss|sass|less)$/i
const BARE_IMPORT = /(^|[;{}\n])[ \t]*import[ \t]*(['"])([^'"\n]+)\2/g
// The host a declared content script marks so its sheet reaches the root.
const SHADOW_HOST_MARKER = /\bdata-extension-root\b|\bextension-root\b/

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

// A stylesheet a script imports and binds to nothing, in a file that names
// that sheet nowhere else: no new URL(), no require, no second import.
export function findUnplacedStyleImports(
  source: string
): UnplacedStyleImport[] {
  if (!/\bimport\b/.test(source)) return []

  const code = blankComments(source)
  const bare = new Map<string, {line: number; count: number}>()

  for (const match of code.matchAll(BARE_IMPORT)) {
    const request = match[3]

    if (!STYLE_REQUEST.test(request) || STYLE_MODULE_REQUEST.test(request)) {
      continue
    }

    const seen = bare.get(request)

    if (seen) {
      seen.count++
      continue
    }

    const at = (match.index || 0) + match[0].indexOf('import')
    const line = code.slice(0, at).split('\n').length

    bare.set(request, {line, count: 1})
  }

  const unplaced: UnplacedStyleImport[] = []

  for (const [request, {line, count}] of bare) {
    const named = ['"', "'", '`'].reduce(
      (total, quote) =>
        total + countOccurrences(code, `${quote}${request}${quote}`),
      0
    )

    if (named === count) unplaced.push({request, line})
  }

  return unplaced
}

export function namesShadowHost(source: string): boolean {
  return SHADOW_HOST_MARKER.test(source)
}

const DEFAULT_IMPORT =
  /(^|[;{}\n])[ \t]*import[ \t]+([A-Za-z_$][\w$]*)[ \t]+from[ \t]*(['"])([^'"\n]+)\3/g

// The places a value lands when it is taken for the text of a sheet.
function readsAsText(code: string, name: string): boolean {
  const id = name.replace(/[\\$]/g, '\\$&')

  return [
    `\\.(?:textContent|innerHTML|innerText|cssText)\\s*=\\s*${id}\\b(?!\\s*[.(\\[])`,
    `\\b(?:replaceSync|replace|createTextNode)\\(\\s*${id}\\s*\\)`,
    `\\bcss\\s*:\\s*${id}\\b(?!\\s*[.(\\[])`,
    `<style[^>]*>\\s*\\$\\{\\s*${id}\\s*\\}`
  ].some((pattern) => new RegExp(pattern).test(code))
}

// A plain sheet bound to a name and then used as CSS text. In a content
// script the name holds a data: URL, so the text never reaches the page.
export function findStyleImportsReadAsText(
  source: string
): Array<UnplacedStyleImport & {name: string}> {
  if (!/\bimport\b/.test(source)) return []

  const code = blankComments(source)
  const found: Array<UnplacedStyleImport & {name: string}> = []

  for (const match of code.matchAll(DEFAULT_IMPORT)) {
    const [, , name, , request] = match

    if (!STYLE_REQUEST.test(request) || STYLE_MODULE_REQUEST.test(request)) {
      continue
    }

    if (!readsAsText(code, name)) continue

    const at = (match.index || 0) + match[0].indexOf('import')

    found.push({name, request, line: code.slice(0, at).split('\n').length})
  }

  return found
}
