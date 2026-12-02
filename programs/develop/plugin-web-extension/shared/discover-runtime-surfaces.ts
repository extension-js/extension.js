// ██╗    ██╗███████╗██████╗       ███████╗██╗  ██╗████████╗███████╗███╗   ██╗███████╗██╗ ██████╗ ███╗   ██╗
// ██║    ██║██╔════╝██╔══██╗      ██╔════╝╚██╗██╔╝╚══██╔══╝██╔════╝████╗  ██║██╔════╝██║██╔═══██╗████╗  ██║
// ██║ █╗ ██║█████╗  ██████╔╝█████╗█████╗   ╚███╔╝    ██║   █████╗  ██╔██╗ ██║███████╗██║██║   ██║██╔██╗ ██║
// ██║███╗██║██╔══╝  ██╔══██╗╚════╝██╔══╝   ██╔██╗    ██║   ██╔══╝  ██║╚██╗██║╚════██║██║██║   ██║██║╚██╗██║
// ╚███╔███╔╝███████╗██████╔╝      ███████╗██╔╝ ██╗   ██║   ███████╗██║ ╚████║███████║██║╚██████╔╝██║ ╚████║
//  ╚══╝╚══╝ ╚══════╝╚═════╝       ╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝╚═╝  ╚═══╝╚══════╝╚═╝ ╚═════╝ ╚═╝  ╚═══╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as path from 'node:path'
import {isWebkitBasedBrowser} from '../../lib/constants'
import {readManifest} from '../../lib/manifest/source-manifest'
import {filterKeysForThisBrowser} from '../../lib/manifest-utils'
import type {DevOptions, FilepathList} from '../../types'
import {webkitDroppedSurfacePages} from '../feature-manifest/manifest-lib/webkit-unsupported-keys'
import {
  extractGetURLLiterals,
  extractRuntimeSurfaceLiterals
} from '../feature-scripts/steps/trace-runtime-loaded-files'
import {namesPagePath} from './kept-page-paths'
import {
  rootRelativePages,
  scanPageScripts,
  scanScriptGraph
} from './script-graph'

const MAX_PAGE_HOPS = 4

function seedFiles(list: FilepathList): string[] {
  return Object.values(list).flatMap((value) =>
    Array.isArray(value) ? value : value ? [value] : []
  )
}

function literalsFrom(
  file: string,
  projectDir: string,
  collect: (source: string) => string[] = extractRuntimeSurfaceLiterals
): string[] {
  return /\.html?$/i.test(file)
    ? scanPageScripts(file, projectDir, collect)
    : scanScriptGraph(file, collect)
}

function openedPageLiterals(source: string): string[] {
  return [
    ...extractGetURLLiterals(source),
    ...extractRuntimeSurfaceLiterals(source)
  ]
}

// Pages opened only at runtime (setPopup, setOptions, createDocument) never
// appear in the manifest, so they are found from the scripts it names.
export function discoverRuntimeSurfacePages(
  manifestPath: string,
  manifestScripts: FilepathList,
  manifestPages: FilepathList
): FilepathList {
  const projectDir = path.dirname(manifestPath)
  const declared = new Set(seedFiles(manifestPages).map((p) => path.resolve(p)))
  const pages: Record<string, string> = {}
  const visited = new Set<string>()
  let frontier = [...seedFiles(manifestScripts), ...seedFiles(manifestPages)]

  for (let hop = 0; hop < MAX_PAGE_HOPS && frontier.length; hop++) {
    const next: string[] = []

    for (const file of frontier) {
      const abs = path.resolve(file)
      if (visited.has(abs)) continue

      visited.add(abs)

      const found = rootRelativePages(literalsFrom(abs, projectDir), projectDir)

      for (const [key, page] of Object.entries(found)) {
        if (declared.has(path.resolve(page)) || pages[key]) continue

        pages[key] = page
        next.push(page)
      }
    }

    frontier = next
  }

  return pages
}

// Safari drops side_panel, sidebar_action and sandbox, and with them the pages
// they named. A page the extension's own scripts still open, such as a
// sidebar opened in a tab, keeps compiling at the path the script asks for.
export function discoverWebkitOpenedDroppedPages(
  manifestPath: string,
  browser: DevOptions['browser'],
  manifestScripts: FilepathList,
  manifestPages: FilepathList
): FilepathList {
  if (!isWebkitBasedBrowser(String(browser))) return {}

  let dropped: ReturnType<typeof webkitDroppedSurfacePages>

  try {
    dropped = webkitDroppedSurfacePages(
      filterKeysForThisBrowser(readManifest(manifestPath), browser) as Record<
        string,
        unknown
      >
    )
  } catch {
    return {}
  }

  if (dropped.length === 0) return {}

  const projectDir = path.dirname(manifestPath)
  const declared = new Set(seedFiles(manifestPages).map((p) => path.resolve(p)))
  const seeds = new Set([
    ...seedFiles(manifestScripts).map((p) => path.resolve(p)),
    ...declared
  ])
  const literals = [...seeds].flatMap((file) =>
    literalsFrom(file, projectDir, openedPageLiterals)
  )
  const opened = dropped
    .map((page) => page.path)
    .filter((page) => literals.some((literal) => namesPagePath(literal, page)))

  return Object.fromEntries(
    Object.entries(rootRelativePages(opened, projectDir)).filter(
      ([, page]) => !declared.has(path.resolve(page))
    )
  )
}
