// ██╗  ██╗████████╗███╗   ███╗██╗
// ██║  ██║╚══██╔══╝████╗ ████║██║
// ███████║   ██║   ██╔████╔██║██║
// ██╔══██║   ██║   ██║╚██╔╝██║██║
// ██║  ██║   ██║   ██║ ╚═╝ ██║███████╗
// ╚═╝  ╚═╝   ╚═╝   ╚═╝     ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as path from 'node:path'
import {SHARED_CHUNK_DIR} from '../../../lib/split-chunks'

// The sheets one page links as files of their own: the first stylesheet it
// shares with another page and every sheet after it, each under its entry.
interface PageLinkedSheets {
  first: string
  entries: Map<string, string>
}

interface LinkedSheets {
  // Entry name to the sheet it compiles, once for every page that links it.
  entries: Map<string, string>
  pages: Map<string, PageLinkedSheets>
}

// A sheet two pages link is compiled once. A page bundles only what comes
// before its first such sheet, so every sheet keeps the place it was given.
export function planLinkedSheets(
  pageSheets: ReadonlyMap<string, readonly string[]>
): LinkedSheets {
  const pagesBySheet = new Map<string, number>()

  for (const sheets of pageSheets.values()) {
    for (const sheet of new Set(sheets)) {
      pagesBySheet.set(sheet, (pagesBySheet.get(sheet) || 0) + 1)
    }
  }

  const isShared = (sheet: string) => (pagesBySheet.get(sheet) || 0) > 1
  const entries = new Map<string, string>()
  const entryByOwner = new Map<string, string>()
  const pages = new Map<string, PageLinkedSheets>()

  // A shared sheet has one name for every page, any other is its page's.
  const entryFor = (page: string, sheet: string) => {
    const owner = isShared(sheet) ? sheet : `${page}\0${sheet}`
    const known = entryByOwner.get(owner)
    if (known) return known

    const stem = path.parse(sheet).name
    const base = isShared(sheet)
      ? `${SHARED_CHUNK_DIR}/styles/${stem}`
      : `${page}.${stem}`
    let name = base

    for (let count = 2; entries.has(name) || pageSheets.has(name); count++) {
      name = `${base}-${count}`
    }

    entries.set(name, sheet)
    entryByOwner.set(owner, name)

    return name
  }

  for (const [page, sheets] of pageSheets) {
    const start = sheets.findIndex(isShared)
    if (start === -1) continue

    pages.set(page, {
      first: sheets[start],
      entries: new Map(
        sheets.slice(start).map((sheet) => [sheet, entryFor(page, sheet)])
      )
    })
  }

  return {entries, pages}
}

const plans = new WeakMap<object, LinkedSheets>()

export function setLinkedSheets(compiler: object, plan: LinkedSheets): void {
  plans.set(compiler, plan)
}

export function linkedSheetsOf(
  compiler: object | undefined,
  page: string
): PageLinkedSheets | undefined {
  return compiler ? plans.get(compiler)?.pages.get(page) : undefined
}
