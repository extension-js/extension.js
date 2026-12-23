// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {type Compilation, type Compiler, WebpackError} from '@rspack/core'
import * as messages from '../messages'
import {
  blankComments,
  liveMarkup,
  skipString,
  skipTemplateExpression
} from './source-literals'

const ASSET_EXTENSIONS = new Set([
  '.less',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.avif',
  '.ico',
  '.bmp',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp3',
  '.wav',
  '.ogg',
  '.mp4',
  '.webm',
  '.json',
  '.txt',
  '.csv',
  '.wasm'
])

const CODE_EXTENSIONS = new Set([
  '.js',
  '.cjs',
  '.mjs',
  '.jsx',
  '.mjsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.mtsx',
  '.vue',
  '.svelte',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.map'
])

const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'public'])

// Files a tool reads at the project root. A library that spells one of
// these names means its own, never a file of the extension.
const PROJECT_FILE =
  /^(?:package(?:-lock)?|npm-shrinkwrap|composer|deno|bun|biome|renovate|vercel|lerna|nx|turbo|components|[jt]sconfig(?:\.[\w-]+)?|[\w-]+\.config)\.json$/i

// Whether a script that names this whole path names a file to ship. At the
// root the project's own tool files are left where they are.
export function isShippableNamedFile(file: string): boolean {
  return file.includes('/') || !PROJECT_FILE.test(file)
}

const MAX_LITERAL_LENGTH = 200
const MAX_FOLDERS_REPORTED = 10

interface RuntimePathReference {
  literal: string
  folder: string
  namePrefix: string
  file?: string
}

interface UnshippedFolder {
  folder: string
  literal: string
  assetName: string
  missing: string[]
}

function hasAssetExtension(name: string): boolean {
  return ASSET_EXTENSIONS.has(path.posix.extname(name).toLowerCase())
}

// Not code or markup, which the build compiles and never copies as named.
function isDataFileName(name: string): boolean {
  const extension = path.posix.extname(name).toLowerCase()

  return /^\.[a-z0-9]{1,8}$/.test(extension) && !CODE_EXTENSIONS.has(extension)
}

// A project's own papers, with or without .txt, which sit beside assets.
const PROJECT_FILE_RE =
  /^(?:licen[sc]e|copying|notice|authors|contributors|changelog|changes|history|readme|makefile|dockerfile)(?:[-.][\w.-]*)?$/i

// Neither code, which the build compiles, nor a note or a dotfile, which no
// script loads.
function isOddlyNamedAsset(name: string): boolean {
  const extension = path.posix.extname(name).toLowerCase()

  return (
    !name.startsWith('.') &&
    !PROJECT_FILE_RE.test(name) &&
    !CODE_EXTENSIONS.has(extension) &&
    !['.md', '.markdown'].includes(extension)
  )
}

function stripLeadingNavigation(literal: string): string {
  let rel = literal

  while (/^(?:\.{1,2}\/|\/)/.test(rel)) {
    rel = rel.replace(/^(?:\.{1,2}\/|\/)/, '')
  }

  return rel
}

// Quoted strings and template heads in emitted JS or HTML. A template head
// is the text before the first `${`, which is the folder part of the path.
export function extractPathLiterals(text: string): string[] {
  const found: string[] = []

  readPathLiterals(text, 0, text.length, found)

  return found
}

function readPathLiterals(
  text: string,
  from: number,
  cap: number,
  found: string[]
) {
  const keep = (value: string) => {
    if (value && value.length <= MAX_LITERAL_LENGTH) found.push(value)
  }

  for (let i = from; i < cap; i++) {
    const quote = text[i]

    if (quote === '`') {
      // The whole template is stepped over, so the backtick that closes one
      // is never read as the one that opens the next.
      const end = skipString(text, i, cap)
      if (end >= cap) continue

      const head = /^[^\\$\n\r]*/.exec(text.slice(i + 1, end))?.[0] ?? ''
      const headEnd = i + 1 + head.length

      if (headEnd === end || text.startsWith('${', headEnd)) keep(head)

      // Strings written inside an interpolation are read like any other.
      for (let j = i + 1; j < end; j++) {
        if (text[j] === '\\') {
          j++
        } else if (text.startsWith('${', j)) {
          const close = skipTemplateExpression(text, j + 2, end)

          readPathLiterals(text, j + 2, close, found)
          j = close
        }
      }

      i = end
      continue
    }

    if (quote !== '"' && quote !== "'") continue

    const end = quotedStringEnd(text, i, cap)
    // An apostrophe in prose opens nothing, so the walk moves on by one.
    if (end === -1) continue

    const value = text.slice(i + 1, end)

    if (!value.includes('\\')) keep(value)

    i = end
  }
}

// The index of the quote that closes the string opened at this index, or -1
// when the line ends first.
function quotedStringEnd(text: string, open: number, cap: number): number {
  const quote = text[open]

  for (let i = open + 1; i < cap; i++) {
    const char = text[i]

    if (char === '\n' || char === '\r') return -1
    if (char === '\\') i++
    else if (char === quote) return i
  }

  return -1
}

// What a path is spelled with, a space inside a name included.
const PATH_TEXT = /^[\w@./ -]+$/

// The path a literal names once its escapes are read the way a browser
// reads them, so `%20` is the space of a folder name. Undefined for no path.
export function spelledPath(literal: string): string | undefined {
  let spelled = literal

  if (literal.includes('%')) {
    try {
      spelled = decodeURIComponent(literal)
    } catch {
      return undefined
    }
  }

  return PATH_TEXT.test(spelled) ? spelled : undefined
}

export function toRuntimePathReference(
  literal: string
): RuntimePathReference | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(literal)) return undefined

  const spelled = spelledPath(literal)
  if (!spelled) return undefined

  const rel = stripLeadingNavigation(spelled)
  if (!rel || rel.startsWith('.')) return undefined

  const segments = rel.split('/')

  if (segments.some((segment) => segment === '..' || segment === '.')) {
    return undefined
  }

  // A name never starts or ends on a space, which is how prose reads. The
  // last part may be cut short by the script, so only its start is held.
  if (
    segments.some((segment, index) =>
      index === segments.length - 1
        ? segment !== segment.trimStart()
        : segment !== segment.trim()
    )
  ) {
    return undefined
  }

  if (SKIPPED_FOLDERS.has(segments[0])) return undefined

  const lastSlash = rel.lastIndexOf('/')
  const folder = lastSlash === -1 ? '' : rel.slice(0, lastSlash)
  const tail = rel.slice(lastSlash + 1)

  // Inside a folder any data file counts, whatever its extension. At the
  // root only known asset types do, since a bare dotted word is rarely a path.
  if (tail && (hasAssetExtension(tail) || (folder && isDataFileName(tail)))) {
    return {literal, folder, namePrefix: tail, file: rel}
  }

  if (!folder) return undefined

  return {literal, folder, namePrefix: tail}
}

// The asset files of a folder whose names start with what a script spells
// before the part it builds at runtime.
export function assetFilesNamedBy(
  extensionRoot: string,
  reference: {folder: string; namePrefix: string},
  options: {foldersToo?: boolean} = {}
): string[] {
  const dir = path.join(extensionRoot, reference.folder)
  const cache = new Map<string, string[]>()
  const named = listAssetFiles(dir, cache).filter((name) =>
    name.startsWith(reference.namePrefix)
  )

  if (!options.foldersToo) return named.sort()

  // The part a script builds holds a folder too, so the files one folder
  // down whose folder starts the same way are named as well.
  for (const folder of subfoldersOf(dir)) {
    if (!folder.startsWith(reference.namePrefix)) continue

    for (const name of listAssetFiles(path.join(dir, folder), cache)) {
      named.push(`${folder}/${name}`)
    }
  }

  return named.sort()
}

function subfoldersOf(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, {withFileTypes: true})
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

function listAssetFiles(dir: string, cache: Map<string, string[]>): string[] {
  const cached = cache.get(dir)
  if (cached) return cached

  let names: string[] = []

  try {
    const files = fs
      .readdirSync(dir, {withFileTypes: true})
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
    // In a folder of assets a file is one of them whatever its name ends
    // on: an icon named for its site, sentry.io, is a PNG.
    const holdsAssets = files.some(hasAssetExtension)

    names = files.filter(
      (name) =>
        hasAssetExtension(name) || (holdsAssets && isOddlyNamedAsset(name))
    )
  } catch {
    names = []
  }

  cache.set(dir, names)

  return names
}

export function findUnshippedFolders(options: {
  extensionRoot: string
  sources: Array<{assetName: string; text: string}>
  isShipped: (distRel: string) => boolean
  isBundled: (absolutePath: string) => boolean
}): UnshippedFolder[] {
  const byFolder = new Map<string, UnshippedFolder>()
  const checked = new Set<string>()
  const listings = new Map<string, string[]>()

  for (const {assetName, text} of options.sources) {
    for (const literal of extractPathLiterals(text)) {
      const reference = toRuntimePathReference(literal)
      if (!reference) continue
      if (reference.file && !isShippableNamedFile(reference.file)) continue

      const key = `${reference.folder}\0${reference.file ?? reference.namePrefix}`
      if (checked.has(key)) continue

      checked.add(key)

      const folderPath = path.join(options.extensionRoot, reference.folder)
      const names = reference.file
        ? [path.posix.basename(reference.file)]
        : listAssetFiles(folderPath, listings).filter((name) =>
            name.startsWith(reference.namePrefix)
          )

      for (const name of names) {
        const distRel = reference.folder ? `${reference.folder}/${name}` : name
        const absolutePath = path.join(options.extensionRoot, distRel)

        if (!fs.existsSync(absolutePath)) continue
        if (!fs.statSync(absolutePath).isFile()) continue
        if (options.isShipped(distRel)) continue
        if (options.isBundled(absolutePath)) continue

        const entry = byFolder.get(reference.folder) ?? {
          folder: reference.folder,
          literal,
          assetName,
          missing: []
        }

        if (!entry.missing.includes(distRel)) entry.missing.push(distRel)

        byFolder.set(reference.folder, entry)
      }
    }
  }

  return foldNestedFolders([...byFolder.values()])
}

// Moving a folder to public/ moves its subfolders too, so a subfolder is
// reported inside the nearest reported folder above it.
function foldNestedFolders(entries: UnshippedFolder[]): UnshippedFolder[] {
  const sorted = [...entries].sort(
    (a, b) =>
      a.folder.length - b.folder.length || a.folder.localeCompare(b.folder)
  )
  const kept: UnshippedFolder[] = []

  for (const entry of sorted) {
    const parent = kept.find(
      (candidate) =>
        candidate.folder !== '' &&
        entry.folder.startsWith(`${candidate.folder}/`)
    )

    if (parent) parent.missing.push(...entry.missing)
    else kept.push(entry)
  }

  return kept.sort((a, b) => a.folder.localeCompare(b.folder))
}

function collectBundledFiles(compilation: Compilation): Set<string> {
  const bundled = new Set<string>()

  for (const file of compilation.fileDependencies) bundled.add(file)

  for (const module of compilation.modules) {
    const resource = (module as {resource?: string}).resource
    if (resource) bundled.add(resource.split('?')[0])
  }

  return bundled
}

// A path built or kept as a string at runtime is not traced, so its files
// stay out of the build. Name the folder and point to public/.
export class WarnUnshippedRuntimeAssets {
  public readonly manifestPath: string

  constructor(options: {manifestPath: string}) {
    this.manifestPath = options.manifestPath
  }

  apply(compiler: Compiler) {
    compiler.hooks.thisCompilation.tap(
      WarnUnshippedRuntimeAssets.name,
      (compilation) => {
        compilation.hooks.afterProcessAssets.tap(
          WarnUnshippedRuntimeAssets.name,
          () => this.report(compilation)
        )
      }
    )
  }

  private report(compilation: Compilation) {
    const extensionRoot = path.dirname(this.manifestPath)
    const shipped = new Set(
      compilation.getAssets().map((asset) => asset.name.replace(/\\/g, '/'))
    )
    let bundled: Set<string> | undefined

    const sources = compilation
      .getAssets()
      .filter((asset) => /\.(?:m?js|html?)$/i.test(asset.name))
      .map((asset) => ({
        assetName: asset.name.replace(/\\/g, '/'),
        // Comments and patterns hold quotes that pair up wrongly, and a
        // path left in a comment is loaded by nothing, so both are read out.
        text: /\.m?js$/i.test(asset.name)
          ? blankComments(asset.source.source().toString())
          : liveMarkup(asset.source.source().toString())
      }))

    const folders = findUnshippedFolders({
      extensionRoot,
      sources,
      isShipped: (distRel) => shipped.has(distRel),
      isBundled: (absolutePath) => {
        bundled ??= collectBundledFiles(compilation)

        return bundled.has(absolutePath)
      }
    })

    for (const folder of folders.slice(0, MAX_FOLDERS_REPORTED)) {
      const warning = new WebpackError(
        messages.runtimeAssetFolderNotShipped(
          folder.assetName,
          folder.literal,
          folder.folder,
          folder.missing
        )
      ) as Error & {file?: string}
      warning.name = 'RuntimeAssetFolderNotShipped'
      warning.file = folder.assetName
      compilation.warnings.push(warning)
    }
  }
}
