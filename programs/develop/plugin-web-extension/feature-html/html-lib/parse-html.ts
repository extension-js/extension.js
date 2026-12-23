// ██╗  ██╗████████╗███╗   ███╗██╗
// ██║  ██║╚══██╔══╝████╗ ████║██║
// ███████║   ██║   ██╔████╔██║██║
// ██╔══██║   ██║   ██║╚██╔╝██║██║
// ██║  ██║   ██║   ██║ ╚═╝ ██║███████╗
// ╚═╝  ╚═╝   ╚═╝   ╚═╝     ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import type * as parse5utilities from 'parse5-utilities'
import {cleanAssetUrl, isUrl} from './utils'

function emitSrcsetCandidates(
  srcset: string,
  node: ReturnType<typeof parse5utilities.createNode>,
  assetType: 'staticSrc' | 'staticHref',
  attributeName: 'srcset' | 'imagesrcset',
  onResourceFound: (options: OnResourceFoundOptions) => void
) {
  for (const candidate of srcset.split(',')) {
    const url = candidate.trim().split(/\s+/)[0]
    if (!url) continue

    const {cleanPath} = cleanAssetUrl(url)

    if (cleanPath && !isUrl(cleanPath)) {
      onResourceFound({
        filePath: url,
        childNode: node,
        assetType,
        attributeName
      })
    }
  }
}

export type HtmlStaticAttribute =
  | 'src'
  | 'href'
  | 'poster'
  | 'srcset'
  | 'imagesrcset'
  | 'style'
  | 'styleText'

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g
// An @import is left as written: a sheet copied under another name would
// lose the files its own url() spells from where it sits.
const CSS_URL =
  /(?<!@import\s*)\burl\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^)'"\s]*))\s*\)/gi

const CSS_IMPORT =
  /@import\s+(?:url\(\s*)?(?:"([^"\n]+)"|'([^'\n]+)'|([^"'()\s;]+))/gi

// The local sheets a run of CSS imports, each spelling once.
function cssImportTargets(css: string): string[] {
  const targets = new Set<string>()

  for (const match of css.replace(CSS_COMMENT, '').matchAll(CSS_IMPORT)) {
    const target = (match[1] ?? match[2] ?? match[3]).trim()
    const {cleanPath} = cleanAssetUrl(target)

    if (cleanPath && !isUrl(cleanPath) && !cleanPath.startsWith('//')) {
      targets.add(target)
    }
  }

  return [...targets]
}

// The local files a run of CSS names by url(), each spelling once.
function cssUrlTargets(css: string): string[] {
  const targets = new Set<string>()

  for (const match of css.replace(CSS_COMMENT, '').matchAll(CSS_URL)) {
    const target = (match[1] ?? match[2] ?? match[3] ?? '').trim()
    const {cleanPath} = cleanAssetUrl(target)

    if (cleanPath && !isUrl(cleanPath) && !cleanPath.startsWith('//')) {
      targets.add(target)
    }
  }

  return [...targets]
}

// Point every url() that spells one target at another, quotes kept.
export function rewriteCssUrl(css: string, from: string, to: string): string {
  return css.replace(CSS_URL, (whole, double, single, bare) => {
    const target = String(double ?? single ?? bare ?? '').trim()

    if (target !== from) return whole
    if (double !== undefined) return `url("${to}")`
    if (single !== undefined) return `url('${to}')`

    return /[\s()'"]/.test(to) ? `url("${to}")` : `url(${to})`
  })
}

function styleText(node: ReturnType<typeof parse5utilities.createNode>) {
  return (node.childNodes || [])
    .map((child) =>
      child.nodeName === '#text' ? (child as {value?: string}).value || '' : ''
    )
    .join('')
}

interface OnResourceFoundOptions {
  filePath: string
  childNode: ReturnType<typeof parse5utilities.createNode>
  // An import is a sheet a style block of the page asks for by @import,
  // which stays as written and ships beside the page.
  assetType: 'script' | 'css' | 'staticSrc' | 'staticHref' | 'import'
  // Which attribute this path came from. Static rewrites must touch this
  // attribute only: video poster must not overwrite src, and a srcset
  // candidate must not replace the whole list or invent an href.
  attributeName?: HtmlStaticAttribute
}

export function parseHtml(
  node: ReturnType<typeof parse5utilities.createNode>,
  onResourceFound: (options: OnResourceFoundOptions) => void
): void {
  if (node.nodeName === '#comment' || node.nodeName === '#text') {
    return
  }

  const inlineStyle = node.attrs?.find((attr) => attr.name === 'style')?.value

  for (const target of inlineStyle ? cssUrlTargets(inlineStyle) : []) {
    onResourceFound({
      filePath: target,
      childNode: node,
      assetType: 'staticSrc',
      attributeName: 'style'
    })
  }

  if (node.nodeName === 'style') {
    for (const target of cssImportTargets(styleText(node))) {
      onResourceFound({filePath: target, childNode: node, assetType: 'import'})
    }

    for (const target of cssUrlTargets(styleText(node))) {
      onResourceFound({
        filePath: target,
        childNode: node,
        assetType: 'staticSrc',
        attributeName: 'styleText'
      })
    }

    return
  }

  if (node.nodeName === 'script') {
    const src = node.attrs?.find((attr) => attr.name === 'src')?.value

    if (!src) return
    if (isUrl(src)) return

    onResourceFound({
      filePath: src,
      childNode: node,
      assetType: 'script'
    })
  } else if (node.nodeName === 'link') {
    const href = node.attrs?.find((attr) => attr.name === 'href')?.value
    const rel = node.attrs?.find((attr) => attr.name === 'rel')?.value
    const imagesrcset = node.attrs?.find(
      (attr) => attr.name === 'imagesrcset'
    )?.value

    if (imagesrcset) {
      emitSrcsetCandidates(
        imagesrcset,
        node,
        'staticHref',
        'imagesrcset',
        onResourceFound
      )
    }

    if (!href) return
    // A protocol-relative href names a host, never a file of the project.
    if (isUrl(href) || href.startsWith('//')) return

    // rel is a space-separated, case-insensitive token list, so legacy
    // rel="shortcut icon" must match icon and never count as a stylesheet.
    const nonStylesheetRelTokens = [
      'dns-prefetch',
      'icon',
      'apple-touch-icon',
      'apple-touch-icon-precomposed',
      'mask-icon',
      'manifest',
      'modulepreload',
      'preconnect',
      'prefetch',
      'preload',
      'prerender'
    ]
    const relTokens = rel ? rel.toLowerCase().split(/\s+/) : []

    // rel="stylesheet/less" is no stylesheet to the browser: a script of the
    // page fetches the file and compiles it, so the link stays as written.
    if (relTokens.some((token) => token.startsWith('stylesheet/'))) return

    if (relTokens.some((token) => nonStylesheetRelTokens.includes(token))) {
      onResourceFound({
        filePath: href,
        childNode: node,
        assetType: 'staticHref',
        attributeName: 'href'
      })
    } else {
      onResourceFound({
        filePath: href,
        childNode: node,
        assetType: 'css'
      })
    }
  } else if (
    node.nodeName === 'audio' ||
    node.nodeName === 'embed' ||
    node.nodeName === 'iframe' ||
    node.nodeName === 'img' ||
    node.nodeName === 'input' ||
    node.nodeName === 'source' ||
    node.nodeName === 'track' ||
    node.nodeName === 'video'
  ) {
    const src = node.attrs?.find((attr) => attr.name === 'src')?.value

    // src is optional. <source srcset>, <img srcset>, and <video poster>
    // must still be collected when src is missing or a remote URL.
    if (src && !isUrl(src)) {
      onResourceFound({
        filePath: src,
        childNode: node,
        assetType: 'staticSrc',
        attributeName: 'src'
      })
    }

    const srcset = node.attrs?.find((attr) => attr.name === 'srcset')?.value

    if (srcset) {
      emitSrcsetCandidates(srcset, node, 'staticSrc', 'srcset', onResourceFound)
    }

    if (node.nodeName === 'video') {
      const poster = node.attrs?.find((attr) => attr.name === 'poster')?.value

      if (poster && !isUrl(poster)) {
        onResourceFound({
          filePath: poster,
          childNode: node,
          assetType: 'staticSrc',
          attributeName: 'poster'
        })
      }
    }
  }

  const {childNodes = []} = node

  // A callback may remove the node it was handed, so walk a snapshot.
  for (const childNode of [...childNodes]) {
    if (childNode.nodeName === '#comment' || childNode.nodeName === '#text') {
      continue
    }

    parseHtml(
      childNode as ReturnType<typeof parse5utilities.createNode>,
      onResourceFound
    )
  }
}
