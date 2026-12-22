// ██╗  ██╗████████╗███╗   ███╗██╗
// ██║  ██║╚══██╔══╝████╗ ████║██║
// ███████║   ██║   ██╔████╔██║██║
// ██╔══██║   ██║   ██║╚██╔╝██║██║
// ██║  ██║   ██║   ██║ ╚═╝ ██║███████╗
// ╚═╝  ╚═╝   ╚═╝   ╚═╝     ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {type Compilation, sources} from '@rspack/core'
import * as parse5utilities from 'parse5-utilities'
import {publicContainmentRoot} from '../../../lib/special-folders/resolve-public-folder'
import type {FilepathList} from '../../../types'
import {reportToCompilation} from '../../shared/compilation-issues'
import {isFolder} from '../../shared/paths'
import {handleStaticAsset, isWithheldPageAsset} from './assets'
import {bakeBaseHref} from './base-href'
import {findCompiledRootRefSource} from './compiled-root-ref'
import {createScriptTag, injectJsScript, scriptTagAttrs} from './inject'
import {injectCssLink} from './inject-css-link'
import {linkedSheetsOf} from './linked-sheets'
import * as messages from './messages'
import {injectOptionsDialogFloor} from './options-dialog-floor'
import {parseHtml} from './parse-html'
import {readHtmlText} from './read-html'
import {resolveCssAsset} from './resolve-css-asset'
import {
  applyRewrittenStaticUrl,
  cleanAssetUrl,
  getBaseHref,
  getExtname,
  getFilePath,
  htmlStaticAssetOutputName,
  isInBody,
  resolveHtmlRefPath,
  resolveStaticAttributeName,
  runsAfterParsing
} from './utils'

function warnIfPublicRootAssetMissing(
  compilation: Compilation,
  htmlEntry: string,
  cleanPath: string,
  manifestDir?: string
): void {
  const projectDir = manifestDir || path.dirname(path.dirname(htmlEntry))
  // The folder the copier ships from, which `folders` can move.
  const publicDir = publicContainmentRoot(
    path.join(projectDir, 'manifest.json'),
    compilation.compiler?.options?.context || projectDir
  )
  const publicCandidate = path.join(publicDir, cleanPath.slice(1))

  if (fs.existsSync(publicCandidate)) return
  // emitRootAbsoluteRefs ships a root file as-is and compiles the source
  // sibling of a missing .js to that path, so neither is a dead ref.
  if (fs.existsSync(path.join(projectDir, cleanPath.slice(1)))) return
  if (findCompiledRootRefSource(cleanPath, projectDir, publicDir)) return

  // The same text and the same name the top page gets for a root URL, said
  // once per page however many tags or rebuilds repeat the reference.
  reportToCompilation(
    compilation,
    compilation.compiler,
    messages.fileNotFound(
      htmlEntry,
      path.join(projectDir, cleanPath.slice(1)),
      {publicRootHint: true, refLabel: cleanPath}
    ),
    'warning',
    manifestDir ? path.relative(manifestDir, htmlEntry) : htmlEntry,
    'HtmlPublicAssetMissing'
  )
}

// Inserts a node right before a sibling inside the same parent.
function insertBefore(
  reference: parse5utilities.ParsedNode,
  node: ReturnType<typeof parse5utilities.createNode>
): void {
  const parent = (reference as {parentNode?: {childNodes: unknown[]}})
    .parentNode
  if (!parent || !Array.isArray(parent.childNodes)) return

  const index = parent.childNodes.indexOf(reference)
  if (index === -1) return
  ;(node as {parentNode?: unknown}).parentNode = parent
  parent.childNodes.splice(index, 0, node)
}

// siblingScripts are the root-absolute chunk files the page must load before
// its own bundle, in load order. Empty when the entry is a single file.
// html is the markup to patch when the caller already holds the current
// asset, so earlier processAssets work on it survives. htmlEntry then only
// anchors relative refs. Without it the source file is read from disk.
// optionsDialogFloor asks for the min-height style Chrome's embedded options
// dialog needs, decided by the caller from the manifest and browser.
type ScriptAttrs = Array<{name: string; value: string}>

const SCRIPT_FILE = /\.(?:c|m)?[jt]sx?$/i

// Whether the config gives this page's entry a script file to bundle.
function entryImportsScript(compilation: Compilation, feature: string) {
  const entry = (
    compilation.options?.entry as
      | Record<string, {import?: string[]} | undefined>
      | undefined
  )?.[feature]

  return (entry?.import || []).some((file) =>
    SCRIPT_FILE.test(String(file).split('?')[0])
  )
}

// entryScript is the emitted file of the entry chunk when the caller read it
// from the chunk graph. Without it the file is named after the entry.
export function patchHtml(
  compilation: Compilation,
  feature: string,
  htmlEntry: string,
  includeList: FilepathList,
  manifestDir?: string,
  siblingScripts: string[] = [],
  html?: string,
  options: {
    optionsDialogFloor?: boolean
    entryScript?: string
    deferred?: {entryScript: string; siblingScripts: string[]}
    body?: {entryScript: string; siblingScripts: string[]}
  } = {}
): string {
  const htmlFile = typeof html === 'string' ? html : readHtmlText(htmlEntry)
  const htmlDocument = parse5utilities.parse(htmlFile)
  const baseHref = getBaseHref(htmlDocument)

  // A link goes in only for a sheet the build emitted: a page whose every
  // stylesheet is missing has none, and its dead tags are dropped below.
  const cssAsset = resolveCssAsset(compilation, feature)
  const hasCssEntry = cssAsset.found
  const cssHrefOverride = cssAsset.href

  // The sheets this page links as their own files, in the place of each tag.
  const linkedSheets = linkedSheetsOf(compilation.compiler, feature)
  let firstLinkedNode: parse5utilities.ParsedNode | undefined
  // Removed last: the first of them may be where the page's own link goes.
  const deadLinkedNodes: parse5utilities.ParsedNode[] = []
  // The authored links the page's own sheet bundles, removed last as well.
  const bundledLinkNodes: parse5utilities.ParsedNode[] = []
  let headNode: Parameters<typeof parse5utilities.append>[0] | undefined

  const entryScript = options.entryScript || getFilePath(feature, '.js', true)

  let hasJsEntry = false
  let firstScriptAttrs: Array<{name: string; value: string}> | undefined
  let firstLinkAttrs: Array<{name: string; value: string}> | undefined
  // Bundled <script src> tags collected during the walk. The bundle tag replaces
  // the LAST of them IN PLACE so inline consumers below still find it executed.
  const bundledScriptNodes: parse5utilities.ParsedNode[] = []
  let bodyNode: Parameters<typeof parse5utilities.append>[0] | undefined

  for (const node of htmlDocument.childNodes) {
    if (node.nodeName !== 'html') continue

    for (const htmlChildNode of node.childNodes) {
      if (
        htmlChildNode.nodeName === 'head' ||
        htmlChildNode.nodeName === 'body'
      ) {
        parseHtml(
          htmlChildNode,
          ({filePath, childNode, assetType, attributeName}) => {
            const {cleanPath, hash, search} = cleanAssetUrl(filePath)
            const absolutePath = resolveHtmlRefPath(
              htmlEntry,
              baseHref,
              cleanPath
            )
            const extname = getExtname(absolutePath)

            let thisChildNode: parse5utilities.ParsedNode = childNode

            switch (assetType) {
              case 'script': {
                if (cleanPath.startsWith('/')) {
                  thisChildNode = parse5utilities.setAttribute(
                    thisChildNode,
                    'src',
                    cleanPath + (search || '') + (hash || '')
                  )
                } else {
                  if (!firstScriptAttrs) {
                    firstScriptAttrs = Array.isArray(
                      (thisChildNode as {attrs?: unknown}).attrs
                    )
                      ? [
                          ...(
                            thisChildNode as {
                              attrs: Array<{name: string; value: string}>
                            }
                          ).attrs
                        ]
                      : []
                  }

                  bundledScriptNodes.push(thisChildNode)
                  hasJsEntry = true
                }

                break
              }

              case 'css': {
                if (cleanPath.startsWith('/')) {
                  thisChildNode = parse5utilities.setAttribute(
                    thisChildNode,
                    'href',
                    cleanPath + (search || '') + (hash || '')
                  )
                } else if (
                  linkedSheets &&
                  (firstLinkedNode || absolutePath === linkedSheets.first)
                ) {
                  const entry = linkedSheets.entries.get(absolutePath)
                  const sheet = entry
                    ? resolveCssAsset(compilation, entry)
                    : undefined

                  firstLinkedNode ||= thisChildNode

                  if (sheet?.found) {
                    thisChildNode = parse5utilities.setAttribute(
                      parse5utilities.setAttribute(
                        thisChildNode,
                        'rel',
                        'stylesheet'
                      ),
                      'href',
                      sheet.href || `/${entry}.css`
                    )
                  } else {
                    deadLinkedNodes.push(thisChildNode)
                  }
                } else {
                  if (!firstLinkAttrs) {
                    firstLinkAttrs = Array.isArray(
                      (thisChildNode as {attrs?: unknown}).attrs
                    )
                      ? [
                          ...(
                            thisChildNode as {
                              attrs: Array<{name: string; value: string}>
                            }
                          ).attrs
                        ]
                      : []
                  }

                  bundledLinkNodes.push(thisChildNode)
                }

                break
              }

              case 'staticHref':

              case 'staticSrc': {
                thisChildNode = handleStaticAsset(
                  compilation,
                  htmlEntry,
                  absolutePath,
                  assetType,
                  cleanPath,
                  search,
                  hash,
                  includeList,
                  extname,
                  thisChildNode,
                  attributeName,
                  manifestDir
                )

                break
              }

              default:
                break
            }
          }
        )
      }

      if (htmlChildNode.nodeName === 'head') {
        headNode = htmlChildNode as Parameters<typeof parse5utilities.append>[0]

        if (options.optionsDialogFloor) {
          injectOptionsDialogFloor(
            htmlChildNode as Parameters<typeof parse5utilities.prepend>[0]
          )
        }
      }

      if (htmlChildNode.nodeName === 'body') {
        bodyNode = htmlChildNode as Parameters<typeof parse5utilities.append>[0]
      }
    }

    // The page's own sheet takes the place of the last sheet its head
    // linked, so a style block the author wrote after it still wins.
    const lastHeadLink = bundledLinkNodes
      .filter(
        (link) =>
          (link as {parentNode?: {nodeName?: string}}).parentNode?.nodeName ===
          'head'
      )
      .pop()

    // Without one it comes before the first sheet the page links as a file.
    if (hasCssEntry && headNode) {
      injectCssLink(
        headNode,
        feature,
        firstLinkAttrs,
        cssHrefOverride,
        lastHeadLink || firstLinkedNode
      )
    }

    for (const dead of [...bundledLinkNodes, ...deadLinkedNodes]) {
      parse5utilities.remove(
        dead as Parameters<typeof parse5utilities.remove>[0]
      )
    }

    // One script tag for the page's bundle. An entry may import a script
    // the page never names, and the page has to load that bundle too.
    if (hasJsEntry || entryImportsScript(compilation, feature)) {
      // An entry whose every script is missing builds no file, so the tag
      // below would 404. An empty file stands in for the bundle.
      const entryFile = entryScript.replace(/^\/+/, '')

      if (
        typeof compilation.emitAsset === 'function' &&
        !compilation.getAsset(entryFile)
      ) {
        compilation.emitAsset(entryFile, new sources.RawSource(''))
      }

      const waits = (node: parse5utilities.ParsedNode) =>
        runsAfterParsing((node as {attrs?: ScriptAttrs}).attrs)
      // A page with two timings has a bundle for each, and each takes the
      // place and the attributes of the scripts it was built from.
      const {deferred, body} = options
      const inDeferred = (node: parse5utilities.ParsedNode) =>
        Boolean(deferred) && waits(node)
      // A plain script of the body has a bundle of its own when the head
      // has plain scripts too, so each runs where it was written.
      const inBodyBundle = (node: parse5utilities.ParsedNode) =>
        Boolean(body) && !inDeferred(node) && isInBody(node)
      const bundles = [
        {
          nodes: bundledScriptNodes.filter(
            (node) => !inDeferred(node) && !inBodyBundle(node)
          ),
          src: entryScript,
          siblings: siblingScripts
        },
        ...(body
          ? [
              {
                nodes: bundledScriptNodes.filter(inBodyBundle),
                src: body.entryScript,
                siblings: body.siblingScripts
              }
            ]
          : []),
        ...(deferred
          ? [
              {
                nodes: bundledScriptNodes.filter(inDeferred),
                src: deferred.entryScript,
                siblings: deferred.siblingScripts
              }
            ]
          : [])
      ]

      if (bundledScriptNodes.length > 0) {
        for (const bundle of bundles) {
          if (bundle.nodes.length === 0) continue

          const tagAttrs =
            bundles.length > 1
              ? [...((bundle.nodes[0] as {attrs?: ScriptAttrs}).attrs || [])]
              : firstScriptAttrs

          // Swap the last original tag for the bundle tag in place; drop the rest.
          // Execution order relative to inline and preserved tags stays the author's.
          for (const scriptNode of bundle.nodes.slice(0, -1)) {
            parse5utilities.remove(
              scriptNode as Parameters<typeof parse5utilities.remove>[0]
            )
          }

          const lastScriptNode = bundle.nodes[
            bundle.nodes.length - 1
          ] as ReturnType<typeof parse5utilities.createNode>

          // Sibling chunks go right before the entry tag so they keep the
          // author's position relative to inline and preserved scripts.
          for (const src of bundle.siblings) {
            insertBefore(lastScriptNode, createScriptTag(src, tagAttrs))
          }

          lastScriptNode.attrs = scriptTagAttrs(bundle.src, tagAttrs)
        }
      } else if (bodyNode) {
        injectJsScript(bodyNode, entryScript, firstScriptAttrs, siblingScripts)
      }
    }

    bakeBaseHref(htmlDocument)

    return parse5utilities.stringify(htmlDocument)
  }

  return ''
}

// Patches a nested HTML: its tags stay, each file it names is rewritten to
// the name its copy ships under, and a missing public-root file warns.
export function patchHtmlNested(
  compilation: Compilation,
  htmlEntry: string,
  manifestDir?: string
): string {
  const htmlFile = readHtmlText(htmlEntry)
  const htmlDocument = parse5utilities.parse(htmlFile)
  const baseHref = getBaseHref(htmlDocument)

  for (const node of htmlDocument.childNodes) {
    if (node.nodeName !== 'html') continue

    for (const htmlChildNode of node.childNodes) {
      if (
        htmlChildNode.nodeName === 'head' ||
        htmlChildNode.nodeName === 'body'
      ) {
        parseHtml(
          htmlChildNode,
          ({filePath, childNode, assetType, attributeName}) => {
            const {cleanPath, hash, search} = cleanAssetUrl(filePath)
            const absolutePath = resolveHtmlRefPath(
              htmlEntry,
              baseHref,
              cleanPath
            )
            const attrName =
              assetType === 'staticSrc' || assetType === 'staticHref'
                ? resolveStaticAttributeName(assetType, attributeName)
                : undefined

            let thisChildNode: parse5utilities.ParsedNode = childNode

            // A nested page's files are copied as they are, under the name
            // this returns. A file the build leaves out keeps its reference.
            const copiedName = (): string | undefined => {
              if (
                !fs.existsSync(absolutePath) ||
                isFolder(absolutePath) ||
                isWithheldPageAsset(compilation, absolutePath, manifestDir)
              ) {
                return undefined
              }

              return getFilePath(
                htmlStaticAssetOutputName(
                  manifestDir,
                  htmlEntry,
                  absolutePath,
                  compilation.outputOptions,
                  compilation
                ),
                '',
                true
              )
            }

            switch (assetType) {
              case 'script': {
                if (cleanPath.startsWith('/')) {
                  warnIfPublicRootAssetMissing(
                    compilation,
                    htmlEntry,
                    cleanPath,
                    manifestDir
                  )

                  thisChildNode = parse5utilities.setAttribute(
                    thisChildNode,
                    'src',
                    cleanPath + (search || '') + (hash || '')
                  )
                } else if (copiedName()) {
                  thisChildNode = parse5utilities.setAttribute(
                    thisChildNode,
                    'src',
                    copiedName() + (search || '') + (hash || '')
                  )
                }

                break
              }

              case 'css': {
                if (cleanPath.startsWith('/')) {
                  warnIfPublicRootAssetMissing(
                    compilation,
                    htmlEntry,
                    cleanPath,
                    manifestDir
                  )

                  thisChildNode = parse5utilities.setAttribute(
                    thisChildNode,
                    'href',
                    cleanPath + (search || '') + (hash || '')
                  )
                } else if (copiedName()) {
                  thisChildNode = parse5utilities.setAttribute(
                    thisChildNode,
                    'href',
                    copiedName() + (search || '') + (hash || '')
                  )
                }

                break
              }

              case 'staticHref':

              case 'staticSrc': {
                if (cleanPath.startsWith('/')) {
                  warnIfPublicRootAssetMissing(
                    compilation,
                    htmlEntry,
                    cleanPath,
                    manifestDir
                  )

                  thisChildNode = applyRewrittenStaticUrl(
                    thisChildNode,
                    attrName || resolveStaticAttributeName(assetType),
                    cleanPath,
                    cleanPath + (search || '') + (hash || '')
                  )
                } else {
                  if (copiedName()) {
                    thisChildNode = applyRewrittenStaticUrl(
                      thisChildNode,
                      attrName || resolveStaticAttributeName(assetType),
                      cleanPath,
                      copiedName() + (search || '') + (hash || '')
                    )
                  }
                }

                break
              }

              default:
                break
            }
          }
        )
      }
    }

    bakeBaseHref(htmlDocument)

    return parse5utilities.stringify(htmlDocument)
  }

  return ''
}
