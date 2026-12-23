// ██╗  ██╗████████╗███╗   ███╗██╗
// ██║  ██║╚══██╔══╝████╗ ████║██║
// ███████║   ██║   ██╔████╔██║██║
// ██╔══██║   ██║   ██║╚██╔╝██║██║
// ██║  ██║   ██║   ██║ ╚═╝ ██║███████╗
// ╚═╝  ╚═╝   ╚═╝   ╚═╝     ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as parse5utilities from 'parse5-utilities'
import {isHttpLike, isSpecialScheme} from './utils'

interface RemoteRef {
  url: string
  kind: 'script' | 'style'
}

// The rel values whose file the page runs or styles itself with. Every
// other link is a hint, an icon or plain metadata the CSP has no say over.
const LOADING_REL_TOKENS = ['stylesheet', 'preload', 'modulepreload']

function linkRelLoadsCode(rel: string | undefined): boolean {
  return (rel || '')
    .toLowerCase()
    .split(/\s+/)
    .some((token) => LOADING_REL_TOKENS.includes(token))
}

type Node = ReturnType<typeof parse5utilities.createNode>

// The remote scripts and stylesheets a page asks the browser to load.
export function remoteRefsFromHtml(html: string): RemoteRef[] {
  const refs: RemoteRef[] = []
  const attr = (node: Node, name: string) =>
    node.attrs?.find((candidate) => candidate.name === name)?.value

  const walk = (node: Node) => {
    const url =
      node.nodeName === 'script'
        ? attr(node, 'src')
        : node.nodeName === 'link' && linkRelLoadsCode(attr(node, 'rel'))
          ? attr(node, 'href')
          : undefined

    if (url && isHttpLike(url) && !isSpecialScheme(url)) {
      refs.push({url, kind: node.nodeName === 'script' ? 'script' : 'style'})
    }

    for (const child of node.childNodes || []) walk(child as Node)
  }

  walk(parse5utilities.parse(html) as Node)

  return refs
}

// The default extension policy names scripts and objects only, so a remote
// stylesheet is refused only when the manifest's own policy speaks of styles.
export function policyRestrictsStyles(manifest: {
  content_security_policy?: unknown
}): boolean {
  const declared = manifest.content_security_policy
  const policy =
    typeof declared === 'string'
      ? declared
      : (declared as {extension_pages?: unknown} | undefined)?.extension_pages

  if (typeof policy !== 'string') return false

  return policy
    .split(';')
    .map((directive) => directive.trim().split(/\s+/)[0].toLowerCase())
    .some((name) =>
      ['default-src', 'style-src', 'style-src-elem'].includes(name)
    )
}
