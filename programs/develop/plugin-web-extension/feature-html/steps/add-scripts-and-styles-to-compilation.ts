// ██╗  ██╗████████╗███╗   ███╗██╗
// ██║  ██║╚══██╔══╝████╗ ████║██║
// ███████║   ██║   ██╔████╔██║██║
// ██╔══██║   ██║   ██║╚██╔╝██║██║
// ██║  ██║   ██║   ██║ ╚═╝ ██║███████╗
// ╚═╝  ╚═╝   ╚═╝   ╚═╝     ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Compiler} from '@rspack/core'
import type {FilepathList, PluginInterface} from '../../../types'
import {EXTENSIONJS_SANDBOX_LAYER} from '../../feature-scripts/contracts'
import {classicConcatEntry, isClassicScript} from '../../shared/classic-concat'
import type {HtmlPage} from '../../shared/html-page-extensions'
import {planLinkedSheets, setLinkedSheets} from '../html-lib/linked-sheets'
import {readHtmlText} from '../html-lib/read-html'
import {sourceMayShip} from '../html-lib/source-may-ship'
import * as htmlUtils from '../html-lib/utils'

export class AddScriptsAndStylesToCompilation {
  public readonly manifestPath: string
  public readonly includeList?: FilepathList
  public readonly browser?: string
  // Every page that got an entry, filled when the step applies.
  public readonly pages: HtmlPage[] = []

  // Set when a sheet two pages link must stay in each page's own entry.
  private readonly keepSheetsInPages: boolean

  constructor(options: PluginInterface, keepSheetsInPages = false) {
    this.manifestPath = options.manifestPath
    this.includeList = options.includeList
    this.browser = options.browser
    this.keepSheetsInPages = keepSheetsInPages
  }

  public apply(compiler: Compiler) {
    const htmlEntries = this.includeList || {}
    const manifestDir = path.dirname(this.manifestPath)
    const projectRoot = (compiler.options.context as string) || manifestDir

    const pageSheets = new Map<string, string[]>()

    for (const field of Object.entries(htmlEntries)) {
      const [feature, resource] = field

      if (resource) {
        if (!fs.existsSync(resource as string)) continue

        const htmlAssets = htmlUtils.getAssetsFromHtml(resource as string)
        // Parity with special-folders and @feature-scripts: exclude only public-root
        // URL refs (leading '/') that do NOT exist on disk; remote URLs too.
        const isRemoteUrl = (p: string) => /^(https?:)?\/\//i.test(p)
        // A leading '/' is an EXTENSION-ROOT reference (Chrome semantics), never a
        // module to bundle; the file is served from the output root instead.
        const looksLikePublicRootUrl = (p: string) =>
          p.startsWith('/public/') ||
          htmlUtils.isWrittenAsRootUrl(p, projectRoot, htmlAssets?.authored)
        // Chrome silently 404s a missing <script src>/<link href> and runs the page;
        // drop missing local files from the entry instead of failing the build.
        const isMissingLocalFile = (p: string) =>
          path.isAbsolute(p) && !fs.existsSync(p)
        // The bundler compiles an entry into the page's bundle, so a file
        // the build never copies is dropped here, before it is one.
        const isWithheld = (p: string) =>
          path.isAbsolute(p) && !sourceMayShip(p, projectRoot, manifestDir)
        const isEntry = (asset: string) =>
          !looksLikePublicRootUrl(asset) &&
          !isRemoteUrl(asset) &&
          !isMissingLocalFile(asset) &&
          !isWithheld(asset)
        const jsAssets = (htmlAssets?.js || []).filter(isEntry)
        const cssAssets = (htmlAssets?.css || []).filter(isEntry)

        // Classic <script src> tags share one global scope; when every page script is
        // classic (or one classic file has inline consumers), use the classic-concat loader.
        const moduleJsAssets = new Set(htmlAssets?.moduleJs || [])
        const hasInlineScript = (() => {
          try {
            const html = readHtmlText(resource as string)
            const inlineRe =
              /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi
            let match: RegExpExecArray | null

            while ((match = inlineRe.exec(html))) {
              if (match[1]?.trim()) return true
            }
          } catch {
            // Ignore
          }

          return false
        })()
        const concatenateClassic =
          (jsAssets.length > 1 || (jsAssets.length === 1 && hasInlineScript)) &&
          jsAssets.every(
            (asset) =>
              !moduleJsAssets.has(asset) &&
              /\.(js|cjs)$/i.test(asset) &&
              isClassicScript(asset)
          )
        // Beside a module script a classic one still owns the global scope,
        // which the module reads, so the classic ones stay one classic unit.
        const classicBesideModule = jsAssets.some((asset) =>
          moduleJsAssets.has(asset)
        )
          ? jsAssets.filter(
              (asset) =>
                !moduleJsAssets.has(asset) &&
                /\.(js|cjs)$/i.test(asset) &&
                isClassicScript(asset)
            )
          : []
        const jsImports = concatenateClassic
          ? [classicConcatEntry(feature, jsAssets)]
          : classicBesideModule.length > 0
            ? [
                classicConcatEntry(feature, classicBesideModule),
                ...jsAssets.filter(
                  (asset) => !classicBesideModule.includes(asset)
                )
              ]
            : jsAssets

        // A page has two timings when some scripts run where they are
        // written and others wait for the document: one bundle for each.
        const deferredJs = new Set(htmlAssets?.deferredJs || [])
        const plainScripts = jsAssets.filter((asset) => !deferredJs.has(asset))
        const waitingScripts = jsAssets.filter((asset) => deferredJs.has(asset))
        const twoTimings = plainScripts.length > 0 && waitingScripts.length > 0

        // Each bundle bridges its classic names to the global for the other.
        const timedUnit = (name: string, scripts: string[]) => {
          const classic = scripts.filter(
            (asset) =>
              !moduleJsAssets.has(asset) &&
              /\.(js|cjs)$/i.test(asset) &&
              isClassicScript(asset)
          )

          return classic.length > 0
            ? [
                classicConcatEntry(name, classic),
                ...scripts.filter((asset) => !classic.includes(asset))
              ]
            : scripts
        }

        // A plain script in the body sees the elements above it and one in
        // the head sees none, so each place keeps a bundle of its own.
        const bodyJs = new Set(htmlAssets?.bodyJs || [])
        const headScripts = plainScripts.filter((asset) => !bodyJs.has(asset))
        const bodyScripts = plainScripts.filter((asset) => bodyJs.has(asset))
        const twoPlaces = headScripts.length > 0 && bodyScripts.length > 0
        const bodyEntry = htmlUtils.bodyEntryName(feature)
        const deferredEntry = htmlUtils.deferredEntryName(feature)
        const layer = feature.startsWith('sandbox/')
          ? {layer: EXTENSIONJS_SANDBOX_LAYER}
          : {}

        const fileAssets = [
          ...(twoPlaces
            ? timedUnit(feature, headScripts)
            : twoTimings
              ? timedUnit(feature, plainScripts)
              : jsImports),
          ...cssAssets
        ]

        if (fs.existsSync(resource as string)) {
          pageSheets.set(feature, cssAssets)

          compiler.options.entry = {
            ...compiler.options.entry,
            [feature]: {import: fileAssets, ...layer},
            ...(twoPlaces
              ? {
                  [bodyEntry]: {
                    import: timedUnit(bodyEntry, bodyScripts),
                    ...layer
                  }
                }
              : {}),
            ...(twoTimings
              ? {
                  [deferredEntry]: {
                    import: timedUnit(deferredEntry, waitingScripts),
                    ...layer
                  }
                }
              : {})
          }

          this.pages.push({
            entry: feature,
            file: resource as string,
            scripts: (htmlAssets?.js || []).filter((script) =>
              path.isAbsolute(script)
            )
          })
        }
      }
    }

    if (this.keepSheetsInPages) return

    const linked = planLinkedSheets(pageSheets)
    const entries = compiler.options.entry as Record<string, {import: string[]}>

    for (const [feature, page] of linked.pages) {
      const sheets = pageSheets.get(feature) || []
      const own = new Set(sheets.slice(0, sheets.indexOf(page.first)))

      entries[feature].import = entries[feature].import.filter(
        (file) => !sheets.includes(file) || own.has(file)
      )
    }

    for (const [name, sheet] of linked.entries) {
      entries[name] = {import: [sheet]}
    }

    setLinkedSheets(compiler, linked)
  }
}
