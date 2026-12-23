// ███████╗██████╗ ███████╗ ██████╗██╗ █████╗ ██╗      ███████╗ ██████╗ ██╗     ██████╗ ███████╗██████╗ ███████╗
// ██╔════╝██╔══██╗██╔════╝██╔════╝██║██╔══██╗██║      ██╔════╝██╔═══██╗██║     ██╔══██╗██╔════╝██╔══██╗██╔════╝
// ███████╗██████╔╝█████╗  ██║     ██║███████║██║█████╗█████╗  ██║   ██║██║     ██║  ██║█████╗  ██████╔╝███████╗
// ╚════██║██╔═══╝ ██╔══╝  ██║     ██║██╔══██║██║╚════╝██╔══╝  ██║   ██║██║     ██║  ██║██╔══╝  ██╔══██╗╚════██║
// ███████║██║     ███████╗╚██████╗██║██║  ██║███████╗ ██║     ╚██████╔╝███████╗██████╔╝███████╗██║  ██║███████║
// ╚══════╝╚═╝     ╚══════╝ ╚═════╝╚═╝╚═╝  ╚═╝╚══════╝ ╚═╝      ╚═════╝ ╚══════╝╚═════╝ ╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import fs from 'node:fs'
import path from 'node:path'
import type {Compiler} from '@rspack/core'
import type {FilepathList, SpecialFoldersConfig} from '../../types'
import {debugLine, isDebug} from '../messaging'
import {isInsidePath} from '../real-path'
import {
  type EntryNameCollision,
  type ScanEntryFolder,
  scanEntryFolder
} from './entry-folders'
import {
  excludedFiles,
  foldersRoots,
  omitDevOnlyEntries,
  omitExcludedEntries,
  publicFolderSetting,
  rememberedFolders
} from './folders-config'
import * as messages from './messages'
import {guardWalkedEntries, type WalkedEntries} from './walked-entries'

// scripts/ enrolls EVERY file as a content-script-like entry, but Node build
// tooling (Node-builtin imports, node shebang) can never be one; exclude it.
const NODE_BUILTINS = new Set([
  'assert',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'dns',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'stream',
  'string_decoder',
  'timers',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'worker_threads',
  'zlib'
])

// Node-only build/dev packages commonly required by `scripts/` tooling. A
// browser content script would never depend on these.
const NODE_BUILD_TOOLS = new Set([
  'fs-extra',
  'esbuild',
  'playwright',
  'playwright-core',
  'puppeteer',
  'puppeteer-core',
  'webpack',
  'rollup',
  'vite',
  'replace-in-file',
  'zip-dir',
  'archiver',
  'adm-zip',
  'chokidar',
  'glob',
  'fast-glob',
  'rimraf',
  'yargs',
  'execa',
  'cross-spawn',
  'shelljs',
  'web-ext',
  'dotenv',
  'node-fetch',
  'minimist',
  'ora',
  'chalk',
  'gulp',
  'grunt',
  'ncp',
  'del',
  'cpy',
  'tsx',
  'ts-node',
  'nodemon',
  'concurrently'
])

function importsNodeOnly(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true

  // Strip any subpath (e.g. `fs/promises` keeps, `lodash/merge` -> `lodash`).
  const bare = specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : specifier.split('/')[0]

  return (
    NODE_BUILTINS.has(specifier) ||
    NODE_BUILTINS.has(bare) ||
    NODE_BUILD_TOOLS.has(bare)
  )
}

const SIBLING_EXTS = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts']

function resolveSibling(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier)

  for (const ext of SIBLING_EXTS) {
    const candidate = `${base}${ext}`

    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      // Try the next spelling
    }
  }

  return null
}

// A hook or CLI script can read stdin and exit without importing anything.
// A file that tests `typeof process` first also runs in a browser, so it stays.
function usesNodeProcessOnly(source: string): boolean {
  if (/\btypeof\s+process\b/.test(source)) return false

  return (
    /\bprocess\s*\.\s*(?:stdin|stdout|stderr|argv|exit|exitCode|cwd)\b/.test(
      source
    ) || /\brequire\s*\.\s*main\b/.test(source)
  )
}

// A tooling script often reaches Node through a sibling it imports, so the
// relative imports are followed too.
export function isNodeToolingScript(
  absPath: string,
  seen: Set<string> = new Set()
): boolean {
  if (seen.has(absPath)) return false

  seen.add(absPath)

  let source: string

  try {
    source = fs.readFileSync(absPath, 'utf8')
  } catch {
    return false
  }

  if (/^#!.*\bnode\b/.test(source)) return true
  if (usesNodeProcessOnly(source)) return true

  const specifierRe =
    /(?:require\s*\(\s*|(?:import|export)\b[^'"()]*?\bfrom\s*|import\s*)['"]([^'"]+)['"]/g
  let match: RegExpExecArray | null

  while ((match = specifierRe.exec(source)) !== null) {
    const specifier = match[1]
    if (importsNodeOnly(specifier)) return true
    if (!specifier.startsWith('.')) continue

    const sibling = resolveSibling(absPath, specifier)
    if (sibling && isNodeToolingScript(sibling, seen)) return true
  }

  return false
}

const BROWSER_GLOBAL = /\b(?:window|document|chrome|browser|navigator)\s*[.[]/

// A script a computed path injects is named nowhere, and still reads the page.
function usesBrowserGlobals(abs: string): boolean {
  try {
    return BROWSER_GLOBAL.test(fs.readFileSync(abs, 'utf8'))
  } catch {
    return true
  }
}

function filterNodeToolingScripts(
  list: FilepathList | undefined,
  projectRoot: string
): FilepathList {
  const next: FilepathList = {}
  const tooling = Object.values(list || {})
    .flatMap((value) => (Array.isArray(value) ? value : value ? [value] : []))
    .map(String)
    .filter((abs) => path.isAbsolute(abs) && isNodeToolingScript(abs))
  // Beside a Node helper, a file is the extension's when the extension
  // names it. Anything else there is the repository's own tooling.
  const corpus = tooling.length > 0 ? collectReferenceCorpus(projectRoot) : ''
  const namedByExtension = (abs: string) =>
    corpus === '' ||
    referenceSpellings(
      path.relative(projectRoot, abs).split(path.sep).join('/')
    ).some((spelling) => corpus.includes(spelling))

  for (const [key, value] of Object.entries(list || {})) {
    const paths = Array.isArray(value) ? value : value ? [value] : []
    const kept = paths.filter((entry) => {
      const abs = String(entry)
      if (!path.isAbsolute(abs)) return true

      if (tooling.includes(abs)) return false

      return (
        tooling.length === 0 || namedByExtension(abs) || usesBrowserGlobals(abs)
      )
    })
    if (kept.length === 0) continue

    next[key] = Array.isArray(value) ? kept : (kept[0] as (typeof next)[string])
  }

  return next
}

// A scripts/ file a package.json script runs is repo tooling, unless the
// extension references it (manifest, HTML, or runtime string path).

const REFERENCE_SOURCE_EXTS = new Set([
  '.html',
  '.htm',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.vue',
  '.svelte'
])

// Directories that never hold hand-authored reference assets. scripts/ is
// excluded too: a build script reading a data helper must not "reference" it.
const REFERENCE_SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  '.output',
  'coverage',
  '.next',
  '.cache',
  '.git',
  '.turbo',
  'scripts'
])

const REFERENCE_MAX_FILES = 4000
const REFERENCE_MAX_BYTES = 12 * 1024 * 1024

export function collectReferenceCorpus(projectRoot: string): string {
  const parts: string[] = []
  let files = 0
  let bytes = 0

  const walk = (dir: string) => {
    if (files >= REFERENCE_MAX_FILES || bytes >= REFERENCE_MAX_BYTES) return

    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(dir, {withFileTypes: true})
    } catch {
      return
    }

    for (const entry of entries) {
      if (files >= REFERENCE_MAX_FILES || bytes >= REFERENCE_MAX_BYTES) return

      const full = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        if (REFERENCE_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) {
          continue
        }

        walk(full)
        continue
      }

      if (!entry.isFile()) continue

      const ext = path.extname(entry.name).toLowerCase()
      const isManifest = /^manifest\b.*\.json$/i.test(entry.name)
      if (!isManifest && !REFERENCE_SOURCE_EXTS.has(ext)) continue

      try {
        const text = fs.readFileSync(full, 'utf8')
        parts.push(text)
        files += 1
        bytes += text.length
      } catch {
        // Ignore
      }
    }
  }

  walk(projectRoot)

  return files === 0 ? '' : parts.join('\n')
}

// Sources the compiler rewrites to .js: nobody injects `scripts/foo.ts`, they
// inject the `scripts/foo.js` the build emits.
const COMPILED_TO_JS_EXTS = new Set([
  '.ts',
  '.tsx',
  '.jsx',
  '.mts',
  '.cts',
  '.mjs',
  '.cjs'
])

export function referenceSpellings(relativePath: string): string[] {
  const ext = path.extname(relativePath).toLowerCase()
  if (!COMPILED_TO_JS_EXTS.has(ext)) return [relativePath]

  return [relativePath, `${relativePath.slice(0, -ext.length)}.js`]
}

function packageScriptsText(projectRoot: string): string {
  try {
    const raw = fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')
    const scripts = (JSON.parse(raw) as {scripts?: Record<string, unknown>})
      .scripts

    return Object.values(scripts || {})
      .map((value) => String(value))
      .join('\n')
  } catch {
    return ''
  }
}

// The scan runs several times per compilation, so a set already named in
// this process stays quiet until the set itself changes.
const reportedDroppedScripts = new Set<string>()

function filterPackageToolingScripts(
  list: FilepathList | undefined,
  projectRoot: string
): FilepathList {
  const entries = Object.entries(list || {})
  if (entries.length === 0) return list || {}

  const tooling = packageScriptsText(projectRoot)
  if (tooling === '') return list || {}

  const relativeTo = (abs: string) =>
    path.relative(projectRoot, abs).split(path.sep).join('/')
  const runByPackageScript = (entry: string) =>
    path.isAbsolute(entry) && tooling.includes(relativeTo(entry))

  const candidates = entries.flatMap(([, value]) =>
    (Array.isArray(value) ? value : value ? [value] : []).map(String)
  )
  if (!candidates.some(runByPackageScript)) return list || {}

  const corpus = collectReferenceCorpus(projectRoot)
  // Fail open: no reference assets found → we can't tell, so keep everything.
  if (corpus === '') return list || {}

  const isReferenced = (abs: string, key: string): boolean => {
    const rel = relativeTo(abs)

    // Match the project-relative path (`scripts/foo.js`) as a substring, which
    // also covers `/scripts/foo.js` runtime-injection paths. A compiled source
    // is only ever injected by its emitted name, so accept that spelling too.
    // A folder moved by the `folders` config still emits under `scripts/`, so
    // the entry name is the spelling the extension references in that case.
    const spellings = new Set([
      ...referenceSpellings(rel),
      `${key}${path.extname(rel)}`,
      `${key}.js`
    ])

    return [...spellings].some((spelling) => corpus.includes(spelling))
  }

  const next: FilepathList = {}
  const dropped: string[] = []

  for (const [key, value] of entries) {
    const paths = Array.isArray(value) ? value : value ? [value] : []
    const kept = paths.filter((entry) => {
      const abs = String(entry)

      return !runByPackageScript(abs) || isReferenced(abs, key)
    })

    for (const entry of paths) {
      if (!kept.includes(entry)) dropped.push(relativeTo(String(entry)))
    }

    if (kept.length === 0) continue

    next[key] = Array.isArray(value) ? kept : (kept[0] as (typeof next)[string])
  }

  if (dropped.length > 0 && isDebug()) {
    const signature = dropped.slice().sort().join('|')

    if (!reportedDroppedScripts.has(signature)) {
      reportedDroppedScripts.add(signature)
      debugLine(messages.packageScriptLeftOut(dropped))
    }
  }

  return next
}

function isUnderPublicDir(
  entry: string,
  projectRoot: string,
  publicDir: string
): boolean {
  if (!entry) return false

  const normalizedEntry = String(entry)
  const candidate = path.isAbsolute(normalizedEntry)
    ? normalizedEntry
    : path.join(projectRoot, normalizedEntry)

  return isInsidePath(publicDir, candidate)
}

function filterPublicEntrypoints(
  list: FilepathList | undefined,
  projectRoot: string,
  publicDir: string
): FilepathList {
  const next: FilepathList = {}

  for (const [key, value] of Object.entries(list || {})) {
    if (Array.isArray(value)) {
      const filtered = value.filter(
        (entry) => !isUnderPublicDir(String(entry), projectRoot, publicDir)
      )

      if (filtered.length > 0) {
        next[key] = filtered
      }

      continue
    }

    if (typeof value === 'string') {
      if (!isUnderPublicDir(value, projectRoot, publicDir)) {
        next[key] = value
      }
    }
  }

  return next
}

// pages/ and scripts/ are read, each from its configured place or the root
// default, and `false` reads none. public/ is the copier's alone to walk.
export type ScanSpecialFolders = ScanEntryFolder

interface ScannedFolders {
  pages: Record<string, string>
  scripts: Record<string, string>
}

function scanSpecialFolders(
  projectRoot: string,
  folders: SpecialFoldersConfig,
  scan: ScanSpecialFolders
): {
  data: ScannedFolders
  leftOut: string[]
  collisions: EntryNameCollision[]
} {
  const roots = foldersRoots(projectRoot, folders)
  const data: ScannedFolders = {pages: {}, scripts: {}}
  const leftOut: string[] = []
  const collisions: EntryNameCollision[] = []

  for (const name of ['pages', 'scripts'] as const) {
    const dir = roots[name]

    if (!dir) continue

    // Asked ahead of every step below, some of which read the file.
    const rivals: Record<string, string[]> = {}
    const walked: WalkedEntries = guardWalkedEntries(
      name,
      scan(name, dir, rivals),
      projectRoot,
      folders,
      rivals
    )

    data[name] = walked.kept
    leftOut.push(...walked.leftOut)
    collisions.push(...walked.collisions)
  }

  return {data, leftOut, collisions}
}

// The entry names more than one pages/ or scripts/ file builds under, with
// every file by its path from the project root.
export function walkedEntryCollisions(
  projectRoot: string,
  folders: SpecialFoldersConfig = rememberedFolders(projectRoot),
  {scan = scanEntryFolder}: {scan?: ScanSpecialFolders} = {}
): EntryNameCollision[] {
  const fromRoot = (file: string) =>
    path.relative(projectRoot, file).split(path.sep).join('/')

  const built = getSpecialFoldersDataForProjectRoot(
    projectRoot,
    folders,
    undefined,
    {scan}
  )

  // A scripts/ name the build leaves out as tooling collides with nothing.
  return scanSpecialFolders(projectRoot, folders, scan)
    .collisions.filter(
      ({name}) => !name.startsWith('scripts/') || name in (built.scripts || {})
    )
    .map(({name, used, dropped}) => ({
      name,
      used: fromRoot(used),
      dropped: dropped.map(fromRoot)
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

// The pages/ and scripts/ files the build leaves out for a private name or
// for a place outside the project, by their path from the project root.
export function walkedEntriesLeftOut(
  projectRoot: string,
  folders: SpecialFoldersConfig = rememberedFolders(projectRoot),
  {scan = scanEntryFolder}: {scan?: ScanSpecialFolders} = {}
): string[] {
  return scanSpecialFolders(projectRoot, folders, scan)
    .leftOut.map((file) =>
      path.relative(projectRoot, file).split(path.sep).join('/')
    )
    .sort()
}

export type CompileMode = 'development' | 'production' | 'none'

export function getSpecialFoldersDataForCompiler(
  compiler: Compiler
): SpecialFoldersData {
  const projectRoot = compiler.options.context || ''

  return getSpecialFoldersDataForProjectRoot(
    projectRoot,
    rememberedFolders(projectRoot),
    compiler.options.mode as CompileMode | undefined
  )
}

export function getSpecialFoldersDataForProjectRoot(
  projectRoot: string,
  folders: SpecialFoldersConfig = rememberedFolders(projectRoot),
  mode?: CompileMode,
  {scan = scanEntryFolder}: {scan?: ScanSpecialFolders} = {}
): SpecialFoldersData {
  const setting = publicFolderSetting(projectRoot)
  const publicDir =
    setting.kind === 'path' ? setting.dir : path.join(projectRoot, 'public')
  const {data} = scanSpecialFolders(projectRoot, folders, scan)

  return finalizeSpecialFoldersData(data, projectRoot, publicDir, mode)
}

type SpecialFoldersData = {
  pages?: FilepathList
  scripts?: FilepathList
}

const reportedDevOnlyEntries = new Set<string>()
const reportedExcludedEntries = new Set<string>()

function finalizeSpecialFoldersData(
  data: ScannedFolders,
  projectRoot: string,
  publicDir: string,
  mode?: CompileMode
): SpecialFoldersData {
  // A `*.dev.*` page or script is a development-only entry, so a production
  // compile never sees it: no HTML, no chunk, nothing for the manifest to name.
  const dropped: string[] = []
  const forThisMode = <T extends Record<string, unknown>>(list: T) =>
    mode === 'production' ? omitDevOnlyEntries(list, dropped) : list
  // A file the `exclude` config names is left out in every mode: the key is
  // how a page one browser has no use for stays out of that browser's build.
  const excluded = excludedFiles(projectRoot)
  const excludedDropped: string[] = []
  const forThisBuild = <T extends Record<string, unknown>>(list: T) =>
    omitExcludedEntries(forThisMode(list), excluded, excludedDropped)

  const next: SpecialFoldersData = {
    // public/ is copy-only; exclude nested public entries from compilation entrypoints.
    pages: forThisBuild(
      filterPublicEntrypoints(data.pages, projectRoot, publicDir)
    ),
    // Drop Node build/dev tooling living in scripts/, then the files a
    // package.json script runs, then exclude public/ entries as pages.
    scripts: forThisBuild(
      filterPublicEntrypoints(
        filterPackageToolingScripts(
          filterNodeToolingScripts(data.scripts, projectRoot),
          projectRoot
        ),
        projectRoot,
        publicDir
      )
    )
  }

  if (dropped.length > 0 && isDebug()) {
    const relative = dropped.map((abs) =>
      path.relative(projectRoot, abs).split(path.sep).join('/')
    )
    const signature = relative.slice().sort().join('|')

    if (!reportedDevOnlyEntries.has(signature)) {
      reportedDevOnlyEntries.add(signature)
      debugLine(messages.devOnlyEntriesLeftOut(relative))
    }
  }

  if (excludedDropped.length > 0 && isDebug()) {
    const relative = excludedDropped.map((abs) =>
      path.relative(projectRoot, abs).split(path.sep).join('/')
    )
    const signature = relative.slice().sort().join('|')

    if (!reportedExcludedEntries.has(signature)) {
      reportedExcludedEntries.add(signature)
      debugLine(messages.excludedEntriesLeftOut(relative))
    }
  }

  return next
}
