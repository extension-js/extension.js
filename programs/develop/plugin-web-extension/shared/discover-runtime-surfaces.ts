// ██╗    ██╗███████╗██████╗       ███████╗██╗  ██╗████████╗███████╗███╗   ██╗███████╗██╗ ██████╗ ███╗   ██╗
// ██║    ██║██╔════╝██╔══██╗      ██╔════╝╚██╗██╔╝╚══██╔══╝██╔════╝████╗  ██║██╔════╝██║██╔═══██╗████╗  ██║
// ██║ █╗ ██║█████╗  ██████╔╝█████╗█████╗   ╚███╔╝    ██║   █████╗  ██╔██╗ ██║███████╗██║██║   ██║██╔██╗ ██║
// ██║███╗██║██╔══╝  ██╔══██╗╚════╝██╔══╝   ██╔██╗    ██║   ██╔══╝  ██║╚██╗██║╚════██║██║██║   ██║██║╚██╗██║
// ╚███╔███╔╝███████╗██████╔╝      ███████╗██╔╝ ██╗   ██║   ███████╗██║ ╚████║███████║██║╚██████╔╝██║ ╚████║
//  ╚══╝╚══╝ ╚══════╝╚═════╝       ╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝╚═╝  ╚═══╝╚══════╝╚═╝ ╚═════╝ ╚═╝  ╚═══╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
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
    ...extractGetURLLiterals(source, true),
    ...extractRuntimeSurfaceLiterals(source)
  ]
}

const NAMED_PAGE =
  /(["'`])((?:\.{0,2}\/)?[\w@.\-/]+\.html?)(?:[?#][^"'`\n]*)?(?:\1|\$\{)/g
const SOURCE_ONLY_SCRIPT =
  /<script\b[^>]*\ssrc\s*=\s*["']?[^"'\s>]+\.(?:jsx|tsx|ts|mts|cts|vue|svelte)(?:[?#][^"'\s>]*)?["'\s>]/i

// Every string that reads as the path of a page, held in a constant or
// handed to a function of the project's own.
function namedPageLiterals(source: string): string[] {
  return [
    ...extractGetURLLiterals(source, true),
    ...[...source.matchAll(NAMED_PAGE)].map((match) => match[2])
  ]
}

// A page whose script is source no browser runs: copied as written it
// would load nothing.
function needsCompiling(page: string): boolean {
  try {
    return SOURCE_ONLY_SCRIPT.test(fs.readFileSync(page, 'utf8'))
  } catch {
    return false
  }
}

// Pages opened only at runtime (setPopup, setOptions, createDocument) never
// appear in the manifest, so they are found from the scripts it names.
export function discoverRuntimeSurfacePages(
  manifestPath: string,
  manifestScripts: FilepathList,
  manifestPages: FilepathList,
  folderPages: FilepathList = {}
): FilepathList {
  const projectDir = path.dirname(manifestPath)
  const declared = new Set(seedFiles(manifestPages).map((p) => path.resolve(p)))
  // A pages/ folder page is compiled under the folder's own name already.
  const inFolder = new Set(seedFiles(folderPages).map((p) => path.resolve(p)))
  const pages: Record<string, string> = {}
  const visited = new Set<string>()
  let frontier = [...seedFiles(manifestScripts), ...seedFiles(manifestPages)]

  for (let hop = 0; hop < MAX_PAGE_HOPS && frontier.length; hop++) {
    const next: string[] = []

    for (const file of frontier) {
      const abs = path.resolve(file)
      if (visited.has(abs)) continue

      visited.add(abs)

      const found = {
        ...Object.fromEntries(
          Object.entries(
            rootRelativePages(
              literalsFrom(abs, projectDir, namedPageLiterals),
              projectDir
            )
          ).filter(
            ([, page]) =>
              !inFolder.has(path.resolve(page)) && needsCompiling(page)
          )
        ),
        ...rootRelativePages(literalsFrom(abs, projectDir), projectDir)
      }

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

// Safari drops side_panel, sidebar_action and sandbox with the pages they
// named. A page a script still opens keeps compiling at the path it asks for.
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
