//  ██████╗ ██████╗ ███╗   ███╗██████╗ ██╗██╗      █████╗ ████████╗██╗ ██████╗ ███╗   ██╗
// ██╔════╝██╔═══██╗████╗ ████║██╔══██╗██║██║     ██╔══██╗╚══██╔══╝██║██╔═══██╗████╗  ██║
// ██║     ██║   ██║██╔████╔██║██████╔╝██║██║     ███████║   ██║   ██║██║   ██║██╔██╗ ██║
// ██║     ██║   ██║██║╚██╔╝██║██╔═══╝ ██║██║     ██╔══██║   ██║   ██║██║   ██║██║╚██╗██║
// ╚██████╗╚██████╔╝██║ ╚═╝ ██║██║     ██║███████╗██║  ██║   ██║   ██║╚██████╔╝██║ ╚████║
//  ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝     ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚═╝ ╚═════╝ ╚═╝  ╚═══╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Compiler} from '@rspack/core'
import {type Zippable, zipSync} from 'fflate'
import ignore from 'ignore'
import glob from 'tiny-glob'
import {resolveDevelopInstallRoot} from '../lib/develop-context'
import {resolveLocalizedManifestName} from '../lib/localized-manifest-name'
import {readManifest as readSourceManifest} from '../lib/manifest/source-manifest'
import * as messages from '../lib/messages'
import {debugLine, isDebug} from '../lib/messaging'
import {isKnownBrowserName} from '../lib/paths'
import {
  SESSION_ARTIFACT_FILES,
  SESSION_ARTIFACT_SUBDIRS,
  SESSION_ARTIFACTS_DIR
} from '../lib/session-contract'
import {REMOTE_SOURCE_PROVENANCE_FILE} from '../lib/zip'
import type {DevOptions} from '../types'
import * as compilationMessages from './compilation-lib/messages'
import {recordZipArtifact, recordZipFailure} from './zip-artifacts'
import {dropEdgeStoreKey} from './zip-edge-key'
import {
  isInside,
  LOCKFILE_NAMES,
  planSourceTree,
  ROOT_INSTALL_FILES
} from './zip-source-tree'

interface ZipPluginOptions {
  manifestPath?: string
  browser: DevOptions['browser']
  zipData?: {
    zip?: boolean
    zipSource?: boolean
    zipFilename?: string
    // Absolute folder for the archives, the build output's parent when unset.
    zipDir?: string
    zipSourceInclude?: string[]
    zipSourceExclude?: string[]
  }
}

// Letters NFKD does not split into a base letter plus a mark
const LATIN_LIGATURES: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th'
}

function transliterate(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[ßæœøłđðþ]/g, (letter) => LATIN_LIGATURES[letter])
}

// Transliterates before stripping, so "análise" keeps its letters as "analise".
// A hyphen or underscore in the name stays, so "tab-manager" is not "tabmanager".
export function sanitize(input: string): string {
  const slug = transliterate(input)
    .replace(/[^a-z0-9 _-]/gi, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-+|-+$/g, '')

  return slug || 'extension'
}

// A version keeps its dots and dashes, so "1.2.0 Beta 3" reads 1.2.0-beta-3.
export function sanitizeVersion(input: string): string {
  return transliterate(input)
    .replace(/[^a-z0-9.+_ -]/gi, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^\.+|\.+$/g, '')
}

const ZIP_FILENAME_TOKENS = [
  'name',
  'version',
  'versionName',
  'browser'
] as const

type ZipFilenameToken = (typeof ZIP_FILENAME_TOKENS)[number]

// Fills {name}, {version}, {versionName} and {browser} in a configured file
// name. A token it does not know stays as written and is reported.
export function fillZipFilenameTokens(
  template: string,
  values: Record<ZipFilenameToken, string>
): {filename: string; unknown: string[]} {
  const unknown: string[] = []
  const filename = template.replace(/\{([A-Za-z_]+)\}/g, (whole, token) => {
    if ((ZIP_FILENAME_TOKENS as readonly string[]).includes(token)) {
      return values[token as ZipFilenameToken]
    }

    unknown.push(whole)

    return whole
  })

  return {filename, unknown}
}

// An explicit --zip-filename keeps its dashes and case: only path separators,
// reserved characters and trailing dots are stripped.
function explicitZipFilename(input: string): string {
  const flat = path.basename(input.trim())
  const safe = flat
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\.+$/, '')
    .trim()
  if (!safe) return 'extension.zip'

  return /\.zip$/i.test(safe) ? safe : `${safe}.zip`
}

// Every archive name carries its browser, so two browsers built with one
// explicit name in separate runs never write over each other.
function withBrowserSuffix(zipName: string, browser: string): string {
  const stem = zipName.replace(/\.zip$/i, '')
  const suffix = `-${browser}`

  if (stem.toLowerCase().endsWith(suffix.toLowerCase())) return `${stem}.zip`

  return `${stem}${suffix}.zip`
}

const toPosix = (p: string): string => p.replace(/\\/g, '/')

// The first instant a zip can record, in local fields as the format stores
// them, so the bytes are the same in every time zone.
const REBUILT_ENTRY_TIME = new Date(1980, 0, 1, 0, 0, 0)

// One zip entry per real file. A source file keeps its own mode and mtime.
// A built file would record the build's clock and umask, so it gets neither.
function zipEntryFor(absPath: string, rebuilt: boolean): Zippable[string] {
  const stat = fs.statSync(absPath)
  const mode = rebuilt
    ? stat.mode & 0o111
      ? 0o755
      : 0o644
    : stat.mode & 0o7777

  return [
    new Uint8Array(fs.readFileSync(absPath)),
    {
      mtime: rebuilt ? REBUILT_ENTRY_TIME : stat.mtime,
      os: 3,
      attrs: ((mode | 0o100000) << 16) >>> 0
    }
  ]
}

function writeZipFile(
  zipPath: string,
  entries: Array<{name: string; absPath: string; content?: Uint8Array}>,
  rebuilt = false
): void {
  const zippable: Zippable = {}

  for (const entry of entries) {
    const file = zipEntryFor(entry.absPath, rebuilt)

    if (entry.content) file[0] = entry.content

    zippable[toPosix(entry.name)] = file
  }

  fs.mkdirSync(path.dirname(zipPath), {recursive: true})
  fs.writeFileSync(zipPath, zipSync(zippable))
}

function listFilesUnder(root: string, skipNames: Set<string>): string[] {
  const out: string[] = []
  const stack: string[] = ['']

  while (stack.length) {
    const relDir = stack.pop() as string
    const absDir = path.join(root, relDir)
    let entries: fs.Dirent[] = []

    try {
      entries = fs.readdirSync(absDir, {withFileTypes: true})
    } catch {
      continue
    }

    for (const entry of entries) {
      const rel = relDir ? path.join(relDir, entry.name) : entry.name

      if (entry.isDirectory()) {
        stack.push(rel)
      } else if (entry.isFile() && !skipNames.has(toPosix(rel))) {
        out.push(rel)
      }
    }
  }

  return inArchiveOrder(out)
}

// Ordered by the name the archive stores. Sorting the platform's own
// spelling put a folder after its dotted and dashed siblings on Windows.
export function inArchiveOrder(files: string[]): string[] {
  const named = files.map((file) => ({file, name: toPosix(file)}))

  named.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  return named.map(({file}) => file)
}

// Companion extensions under ./extensions are loaded beside yours for local
// debugging and are somebody else's code, so they are never part of your
// source. Relying on .gitignore to keep them out is not enough: the ignore
// file is written by whatever placed the companion, it is absent in a project
// that is not a repository, and a source zip is published. A companion that
// carries broad host permissions would otherwise ship inside a release
// someone downloads and trusts.
const COMPANION_DIR = 'extensions'

// A project can itself live under ./extensions. The folder that holds its
// own manifest is its source, and only the folders beside it are companions.
export function isCompanionExtension(
  file: string,
  ownFolder?: string
): boolean {
  const posix = toPosix(file)
  const [first] = posix.split('/')

  if (first !== COMPANION_DIR) return false

  return !(ownFolder && isUnder(posix, toPosix(ownFolder)))
}

// The source zip is the artifact the share feature hands to strangers, so
// exclusion cannot depend on the user having written a correct .gitignore.
// This deny list is the security boundary; the root .gitignore is only a
// courtesy supplement on top of it. `.git` also matches the worktree case
// where `.git` is a file, and matching any path segment covers nested
// repositories and nested node_modules too. The two stamps are files the
// tooling wrote about a tree, not the author's source, so neither is published.
const DENIED_SEGMENTS = new Set([
  '.git',
  '.extension-js',
  'node_modules',
  '.extension-create.json',
  REMOTE_SOURCE_PROVENANCE_FILE
])

// dist holds the compiled build, the archives of earlier runs and, under
// dist/extension-js, managed browser profiles (cookies, logins) and session
// logs. None of it is source, and its self-ignore is invisible to a root scan.
const DEFAULT_OUTPUT_DIR = 'dist'

// Env files hold the secrets the framework itself tells users to put there
// (config-loader and EnvPlugin load .env, .env.development, .env.local).
// Only the shareable *.example variants may ship.
function isDeniedEnvFile(basename: string): boolean {
  if (!basename.startsWith('.env')) return false

  return !basename.endsWith('.example')
}

// Staging dirs exist while the zip hook runs (the promote happens after the
// done hooks), so they must be denied by name or they leak into the zip.
const STAGING_DIR_PREFIX = '.extension-build-'

// Names are compared in lower case: Windows and macOS open KEY.PEM as key.pem.
function lowerBasename(file: string): string {
  const posix = toPosix(file)

  return posix.slice(posix.lastIndexOf('/') + 1).toLowerCase()
}

// What an operating system writes into any folder it shows. Nobody misses it.
const OS_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])

// Folders a tool keeps for one machine, never packed.
const MACHINE_LOCAL_DIRS = new Set(['.vercel'])

// Agent and editor config (a .mcp.json can name tokens) and the docs that
// `extension docs` saves are not source. An include brings them back.
const LOCAL_TOOL_DIRS = new Set([
  '.claude',
  '.cursor',
  '.vscode',
  '.idea',
  '.extension-js-docs'
])
const LOCAL_TOOL_FILES = new Set(['.mcp.json'])
const SAVED_DOCS_STAMP = 'docs.json'
const SAVED_DOCS_GENERATOR = 'extension docs'

// `extension docs --dir <path>` saves under any name, so a saved copy is
// known by the stamp it carries and not by its folder.
function findSavedDocsFolders(projectDir: string, files: string[]): string[] {
  const folders: string[] = []

  for (const file of files) {
    const posix = toPosix(file)

    if (lowerBasename(posix) !== SAVED_DOCS_STAMP || !posix.includes('/')) {
      continue
    }

    try {
      const stamp = JSON.parse(
        fs.readFileSync(path.join(projectDir, posix), 'utf8')
      )

      if (stamp?.generator === SAVED_DOCS_GENERATOR) {
        folders.push(posix.slice(0, posix.lastIndexOf('/')))
      }
    } catch {
      // Not a stamp of ours: the folder is the project's own.
    }
  }

  return folders
}

export function isLocalToolConfig(file: string): boolean {
  const posix = toPosix(file)
  const folders = posix.split('/').slice(0, -1)

  if (folders.some((name) => LOCAL_TOOL_DIRS.has(name.toLowerCase()))) {
    return true
  }

  const basename = lowerBasename(posix)

  return LOCAL_TOOL_FILES.has(basename) || basename.endsWith('.local.json')
}

// A .gitignore that lists the lockfile would leave a reviewer resolving other
// versions than the build used, so the root lockfile is packed regardless.
function isRootLockfile(file: string): boolean {
  return LOCKFILE_NAMES.includes(toPosix(file))
}

export function isDeniedFromSourceZip(file: string): boolean {
  const posix = toPosix(file)
  const segments = posix.split('/')
  if (segments.some((segment) => DENIED_SEGMENTS.has(segment))) return true

  if (segments.some((segment) => segment.startsWith(STAGING_DIR_PREFIX))) {
    return true
  }

  if (segments.some((name) => MACHINE_LOCAL_DIRS.has(name.toLowerCase()))) {
    return true
  }

  const basename = lowerBasename(posix)

  if (isDeniedEnvFile(basename) || OS_FILES.has(basename)) return true

  return isUnder(posix, DEFAULT_OUTPUT_DIR)
}

type LeftOutReason =
  | 'key'
  | 'registry'
  | 'registry-outside'
  | 'archive'
  | 'build'
  | 'env'

interface LeftOut {
  reason: LeftOutReason
  path: string
}

// Containers of a private key by format or by fixed name. Public material a
// build may need (.pub, .crt, .cer) is packed.
const KEY_EXTENSIONS = [
  '.pem',
  '.crx',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.ppk'
]
const KEY_BASENAMES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'])

function isKeyFileName(basename: string): boolean {
  return (
    KEY_BASENAMES.has(basename) ||
    KEY_EXTENSIONS.some((extension) => basename.endsWith(extension))
  )
}

// The two names this plugin writes: <name>-source.zip, and a name that ends
// in a version and a browser, or an explicit name with any browser after it.
// Any other zip can be a fixture or an asset.
export function isOwnArchiveName(file: string, explicitStem?: string): boolean {
  const basename = lowerBasename(file)

  if (!basename.endsWith('.zip')) return false

  if (basename.endsWith('-source.zip')) return true

  const stem = basename.slice(0, -'.zip'.length)
  const ownStem = explicitStem?.toLowerCase()

  if (ownStem && stem === ownStem) return true

  const parts = stem.split('-')

  // A browser name holds at most one dash, as in chromium-based.
  return [1, 2].some((taken) => {
    if (parts.length <= taken) return false
    if (!isKnownBrowserName(parts.slice(-taken).join('-'))) return false

    const before = parts.slice(0, -taken)

    if (ownStem && before.join('-') === ownStem) return true

    // A version may hold dashes (1.0.0-beta.1), so it starts at any part
    // after the name and runs to the browser.
    return before.some(
      (part, index) =>
        index > 0 &&
        /^\d[\w.+]*$/.test(part) &&
        before.slice(index + 1).every((rest) => /^[\w.+]+$/.test(rest))
    )
  })
}

const BUILD_DIR_NAMES = new Set(['dist', 'build'])

// A build writes <dist or build>/<browser>/manifest.json. Only that browser
// folder is named, so whatever else the parent holds is still packed.
export function findNestedBuildFolders(files: string[]): string[] {
  const folders = new Set<string>()

  for (const file of files) {
    const segments = toPosix(file).split('/')
    const [parent, browser, basename] = segments
      .slice(-3)
      .map((segment) => segment.toLowerCase())

    if (
      segments.length >= 3 &&
      basename === 'manifest.json' &&
      isKnownBrowserName(browser) &&
      BUILD_DIR_NAMES.has(parent)
    ) {
      folders.add(segments.slice(0, -1).join('/'))
    }
  }

  return inArchiveOrder([...folders])
}

// The folder web-ext writes its archives into.
const WEB_EXT_ARTIFACTS_DIR = 'web-ext-artifacts'

export function leftOutOfSourceByName(
  listed: string,
  buildFolders: string[],
  explicitStem?: string
): LeftOut | undefined {
  const file = toPosix(listed)
  const segments = file.split('/')

  if (isKeyFileName(lowerBasename(file))) return {reason: 'key', path: file}

  const artifacts = segments.findIndex(
    (segment, index) =>
      index < segments.length - 1 &&
      segment.toLowerCase() === WEB_EXT_ARTIFACTS_DIR
  )

  if (artifacts !== -1) {
    return {
      reason: 'archive',
      path: segments.slice(0, artifacts + 1).join('/')
    }
  }

  if (isOwnArchiveName(file, explicitStem)) {
    return {reason: 'archive', path: file}
  }

  const buildFolder = buildFolders.find((folder) => isUnder(file, folder))

  return buildFolder ? {reason: 'build', path: buildFolder} : undefined
}

const REGISTRY_FILES = new Set(['.npmrc', '.yarnrc', '.yarnrc.yml'])
const AUTH_ENTRY =
  /(?:^|[^A-Za-z0-9])(?:_authToken|_auth|_password|npmAuthToken|npmAuthIdent)["']?\s*(?:=|:|\s)\s*(.*)$/
const ENV_REFERENCE = /\$\{[A-Za-z_][A-Za-z0-9_]*(?::?-|\?)?\}/g

// True when an auth entry carries a value of its own. A value that only
// reads the environment, as in ${NPM_TOKEN}, holds nothing to keep back.
export function holdsRegistrySecret(text: string): boolean {
  return text.split(/\r?\n/).some((line) => {
    const entry = line.trim()

    if (entry.startsWith('#') || entry.startsWith(';')) return false

    const match = AUTH_ENTRY.exec(entry)

    if (!match) return false

    const value = match[1]
      .replace(/\s+#.*$/, '')
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2')

    return !/^:?$/.test(value.replace(ENV_REFERENCE, '').trim())
  })
}

const PRIVATE_KEY_HEADER = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/

// Read only for the few names whose text decides: a registry file, and a
// .key file, which is a private key for some tools and a slide deck for others.
function leftOutOfSourceByText(
  projectDir: string,
  file: string
): LeftOut | undefined {
  const basename = lowerBasename(file)
  const isRegistryFile = REGISTRY_FILES.has(basename)

  if (!isRegistryFile && !basename.endsWith('.key')) return undefined

  let text = ''

  try {
    text = fs.readFileSync(path.join(projectDir, file), 'latin1')
  } catch {
    return undefined
  }

  if (isRegistryFile) {
    return holdsRegistrySecret(text)
      ? {reason: 'registry', path: file}
      : undefined
  }

  return PRIVATE_KEY_HEADER.test(text) ? {reason: 'key', path: file} : undefined
}

// The output folder takes whatever the public folder holds, dotfiles too.
export function leftOutOfExtensionZip(
  file: string,
  explicitStem?: string
): LeftOut | 'silent' | undefined {
  const basename = lowerBasename(file)

  if (OS_FILES.has(basename)) return 'silent'

  if (isDeniedEnvFile(basename)) return {reason: 'env', path: toPosix(file)}

  return isOwnArchiveName(file, explicitStem)
    ? {reason: 'archive', path: toPosix(file)}
    : undefined
}

function addLeftOut(list: LeftOut[], entry: LeftOut): void {
  const known = list.some(
    (other) => other.reason === entry.reason && other.path === entry.path
  )

  if (!known) list.push(entry)
}

function isUnder(file: string, root: string | undefined): boolean {
  if (!root) return false

  return file === root || file.startsWith(`${root}/`)
}

// A build writes its session folder beside the browser folder of whatever
// output it used, so one can sit anywhere a build once ran.
const SESSION_DIR = SESSION_ARTIFACTS_DIR
const SESSION_SUBDIRS = new Set(SESSION_ARTIFACT_SUBDIRS)
const SESSION_FILES = new Set(SESSION_ARTIFACT_FILES)

interface SessionDirFacts {
  ownPackage: boolean
  sessionFiles: boolean
}

function sessionDirFacts(files: string[]): Map<string, SessionDirFacts> {
  const facts = new Map<string, SessionDirFacts>()

  for (const file of files) {
    const segments = toPosix(file).split('/')

    for (let index = 0; index < segments.length - 1; index++) {
      if (segments[index] !== SESSION_DIR) continue

      const dir = segments.slice(0, index + 1).join('/')
      const rest = segments.slice(index + 1)
      const known = facts.get(dir) || {ownPackage: false, sessionFiles: false}

      if (rest.length === 1 && rest[0] === 'package.json') {
        known.ownPackage = true
      }

      if (
        (rest.length > 1 && SESSION_SUBDIRS.has(rest[0])) ||
        (rest.length === 2 && SESSION_FILES.has(rest[1]))
      ) {
        known.sessionFiles = true
      }

      facts.set(dir, known)
    }
  }

  return facts
}

// In source the name alone decides, unless the folder is a package of its
// own. In build output only session files do, so a same-named asset ships.
export function findSessionFolders(
  files: string[],
  within: 'source' | 'output'
): string[] {
  const folders = new Set<string>()

  for (const [dir, known] of sessionDirFacts(files)) {
    const parent = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''
    const parentName = parent.slice(parent.lastIndexOf('/') + 1)
    // A dist that holds the folder is a build: the whole of it goes.
    const insideDist = within === 'source' && parentName === DEFAULT_OUTPUT_DIR
    const isSession =
      known.sessionFiles ||
      insideDist ||
      (within === 'source' && !known.ownPackage)

    if (isSession) folders.add(insideDist ? parent : dir)
  }

  const sorted = inArchiveOrder([...folders])

  return sorted.filter(
    (folder) =>
      !sorted.some((other) => other !== folder && isUnder(folder, other))
  )
}

function isUnderAny(file: string, folders: string[]): boolean {
  const posix = toPosix(file)

  return folders.some((folder) => isUnder(posix, folder))
}

function relativeWithin(
  projectDir: string,
  target: string
): string | undefined {
  const relative = toPosix(path.relative(projectDir, target))
  const outside =
    relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)

  return outside ? undefined : relative
}

interface BuildOutput {
  outPath: string
  archives: string[]
  // Where a project sends its archives, when not beside the build output.
  archiveDir?: string
  // An explicit --zip-filename without .zip: its archives for every browser.
  explicitStem?: string
}

// A user config may point the output anywhere in the project. The previous
// run's build and the archives beside it are never source either.
function isBuildOutput(
  file: string,
  projectDir: string,
  output: BuildOutput
): boolean {
  const posix = toPosix(file)

  if (isUnder(posix, relativeWithin(projectDir, output.outPath))) return true

  const sessionDir = path.join(path.dirname(output.outPath), SESSION_DIR)

  if (isUnder(posix, relativeWithin(projectDir, sessionDir))) return true

  const fileDir = posix.includes('/')
    ? posix.slice(0, posix.lastIndexOf('/'))
    : ''
  const artifactDirs = [path.dirname(output.outPath), output.archiveDir]
    .filter((dir): dir is string => typeof dir === 'string')
    .map((dir) => relativeWithin(projectDir, dir))

  if (/\.zip$/i.test(posix) && artifactDirs.includes(fileDir)) return true

  return output.archives.some(
    (archive) => relativeWithin(projectDir, archive) === posix
  )
}

interface IgnoreLevel {
  // The folder the file sits in, from the project, and '' for the root one.
  dir: string
  rules: ReturnType<typeof ignore>
}

// A folder the tooling fills with a browser profile ignores itself with a
// file of its own, which a reading of the root file alone never sees.
function nestedIgnoreRules(projectDir: string, files: string[]): IgnoreLevel[] {
  const nested: IgnoreLevel[] = []

  for (const file of files) {
    if (!file.endsWith('/.gitignore') || isDeniedFromSourceZip(file)) continue

    try {
      const content = fs.readFileSync(path.join(projectDir, file), 'utf8')
      const dir = file.slice(0, -'/.gitignore'.length)

      nested.push({dir, rules: ignore().add(content)})
    } catch {
      // Ignore: an unreadable file adds no exclusions of its own.
    }
  }

  return nested
}

// Reads the files the way git does: the deepest file with a rule for a path
// decides, and nothing inside an ignored folder is taken back.
function gitIgnoreReader(levels: IgnoreLevel[]): (file: string) => boolean {
  const shallowFirst = [...levels].sort(
    (a, b) => a.dir.split('/').length - b.dir.split('/').length
  )
  const folders = new Map<string, boolean>()

  const decide = (target: string): boolean => {
    let ignored = false

    for (const {dir, rules} of shallowFirst) {
      if (dir && !target.startsWith(`${dir}/`)) continue

      const local = dir ? target.slice(dir.length + 1) : target

      if (!local) continue

      const verdict = rules.test(local)

      if (verdict.ignored) ignored = true
      else if (verdict.unignored) ignored = false
    }

    return ignored
  }

  const folderIgnored = (folder: string): boolean => {
    const known = folders.get(folder)

    if (known !== undefined) return known

    const slash = folder.lastIndexOf('/')
    const answer =
      (slash > 0 && folderIgnored(folder.slice(0, slash))) ||
      decide(`${folder}/`)

    folders.set(folder, answer)

    return answer
  }

  return (file) => {
    const slash = file.lastIndexOf('/')

    return (slash > 0 && folderIgnored(file.slice(0, slash))) || decide(file)
  }
}

export async function getFilesToZip(
  projectDir: string,
  output?: BuildOutput,
  manifestPath?: string,
  // A package beside the project keeps a folder of its own named extensions.
  keepCompanions = false
): Promise<{
  files: string[]
  skippedLinks: string[]
  skippedFolders: string[]
  leftOut: LeftOut[]
}> {
  const gitignorePath = path.join(projectDir, '.gitignore')
  const ig = ignore()

  try {
    const content = fs.readFileSync(gitignorePath, 'utf8')
    if (content) ig.add(content)
  } catch {
    // Ignore: the deny list stays the boundary, a project without a
    // readable .gitignore only loses its own extra exclusions.
  }

  // filesOnly drops directory entries (they only added noise to the zip)
  // and flush bypasses tiny-glob's module-global cache,
  // which would go stale in a long-lived watch process.
  // tiny-glob emits native separators and the ignore package only reads
  // POSIX paths, so a nested gitignored file on Windows would ship otherwise.
  const files = (
    await glob('**/*', {
      cwd: projectDir,
      dot: true,
      filesOnly: true,
      flush: true
    })
  ).map(toPosix)

  const isGitIgnored = gitIgnoreReader([
    {dir: '', rules: ig},
    ...nestedIgnoreRules(projectDir, files)
  ])
  const ownFolder = manifestPath
    ? relativeWithin(projectDir, path.dirname(manifestPath))
    : undefined
  const savedDocs = findSavedDocsFolders(projectDir, files)
  const candidates = files.filter(
    (file) =>
      !isDeniedFromSourceZip(file) &&
      !(output && isBuildOutput(file, projectDir, output)) &&
      !isLocalToolConfig(file) &&
      !isUnderAny(file, savedDocs) &&
      (isRootLockfile(file) || !isGitIgnored(file)) &&
      !(!keepCompanions && isCompanionExtension(file, ownFolder))
  )
  // Read from the whole listing, so an ignore rule cannot hide the files
  // that tell a session folder apart. Only folders that lost a file are named.
  const skippedFolders = findSessionFolders(files, 'source').filter((folder) =>
    candidates.some((file) => isUnder(file, folder))
  )
  const kept = candidates.filter((file) => !isUnderAny(file, skippedFolders))
  const buildFolders = findNestedBuildFolders(files)
  // tiny-glob lists a symlink as a regular file and does not descend into it,
  // so reading one threw EISDIR or ENOENT and took the whole archive down.
  const regularFiles: string[] = []
  const skippedLinks: string[] = []
  // Named only for a file that would have been packed, so the warning lists
  // what this run removed and nothing an ignore rule already covered.
  const leftOut: LeftOut[] = []

  for (const file of kept) {
    const byName = leftOutOfSourceByName(
      file,
      buildFolders,
      output?.explicitStem
    )

    if (byName) {
      addLeftOut(leftOut, byName)
      continue
    }

    if (!isRegularFile(path.join(projectDir, file))) {
      skippedLinks.push(file)
      continue
    }

    const byText = leftOutOfSourceByText(projectDir, file)

    if (byText) addLeftOut(leftOut, byText)
    else regularFiles.push(file)
  }

  return {files: regularFiles, skippedLinks, skippedFolders, leftOut}
}

function isRegularFile(absPath: string): boolean {
  try {
    return fs.lstatSync(absPath).isFile()
  } catch {
    return false
  }
}

interface Globbed {
  files: string[]
  unmatched: string[]
}

// Globs are read from the project folder and may climb out of it with ../.
// A pattern that names a folder takes everything in it.
async function matchProjectGlobs(
  projectDir: string,
  patterns: string[] | undefined
): Promise<Globbed> {
  const files = new Set<string>()
  const unmatched: string[] = []

  for (const pattern of patterns || []) {
    const asked = toPosix(String(pattern).trim()).replace(/\/+$/, '')

    if (!asked) continue

    let matches: string[] = []

    try {
      const isFolder = fs
        .statSync(path.resolve(projectDir, asked), {throwIfNoEntry: false})
        ?.isDirectory()

      matches = await glob(isFolder ? `${asked}/**/*` : asked, {
        cwd: projectDir,
        dot: true,
        filesOnly: true,
        flush: true,
        absolute: true
      })
    } catch {
      // Ignore: a pattern whose base folder is missing matches nothing.
    }

    if (!matches.length) unmatched.push(asked)

    for (const match of matches) files.add(path.resolve(match))
  }

  return {files: [...files], unmatched}
}

// Every ignore file between the root of the zip and a file added above
// the project applies to that file, the deepest one deciding.
function ignoredAbove(
  root: string,
  files: string[]
): (file: string) => boolean {
  const dirs = new Set<string>([''])

  for (const file of files) {
    let dir = toPosix(path.relative(root, path.dirname(file)))

    while (dir && !dirs.has(dir)) {
      dirs.add(dir)
      dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''
    }
  }

  const levels: IgnoreLevel[] = []

  for (const dir of dirs) {
    try {
      const content = fs.readFileSync(
        path.join(root, dir, '.gitignore'),
        'utf8'
      )

      levels.push({dir, rules: ignore().add(content)})
    } catch {
      // Ignore: a folder without an ignore file adds no rules.
    }
  }

  return gitIgnoreReader(levels)
}

interface SourceZipRequest {
  output?: BuildOutput
  manifestPath?: string
  // Every file the build read, as the compilation lists them.
  fileDependencies?: Iterable<string>
  include?: string[]
  exclude?: string[]
  // Where the tooling itself lives when it runs from outside node_modules.
  toolingDirs?: string[]
}

interface SourceZipContents {
  entries: Array<{name: string; absPath: string}>
  // Set when the zip starts above the project folder.
  root?: string
  projectInRoot?: string
  outsideCount: number
  skippedLinks: string[]
  skippedFolders: string[]
  leftOut: LeftOut[]
  unreachable: string[]
  unmatchedIncludes: string[]
}

// The project's files plus what a rebuild needs from above the project:
// packages installed from disk, files the build read, and the root manifests.
async function getSourceZipContents(
  projectDir: string,
  request: SourceZipRequest = {}
): Promise<SourceZipContents> {
  let realProject = projectDir

  try {
    realProject = fs.realpathSync(projectDir)
  } catch {
    // Ignore: the path as given is read instead.
  }

  const project = await getFilesToZip(
    projectDir,
    request.output,
    request.manifestPath
  )
  const leftOut = [...project.leftOut]
  const skippedLinks = [...project.skippedLinks]
  const skippedFolders = [...project.skippedFolders]
  const explicitStem = request.output?.explicitStem
  const fromProject = (absPath: string) =>
    toPosix(path.relative(realProject, absPath))

  // The rules no include and no ignore file lifts. A registry file above
  // the project never travels, whatever it holds.
  const keptOut = (absPath: string, base: string, asked: boolean): boolean => {
    const file = toPosix(path.relative(base, absPath))
    const label = fromProject(absPath)
    const outside = base !== realProject

    if (isDeniedFromSourceZip(file)) return true

    const byName = leftOutOfSourceByName(file, [], explicitStem)

    if (byName) {
      addLeftOut(leftOut, {reason: byName.reason, path: label})

      return true
    }

    if (!isRegularFile(absPath)) {
      if (!skippedLinks.includes(label)) skippedLinks.push(label)

      return true
    }

    if (outside && REGISTRY_FILES.has(lowerBasename(file))) {
      if (asked) addLeftOut(leftOut, {reason: 'registry-outside', path: label})

      return true
    }

    const byText = leftOutOfSourceByText(base, file)

    if (byText) addLeftOut(leftOut, {reason: byText.reason, path: label})

    return Boolean(byText)
  }

  const picked = new Set(
    project.files.map((file) => path.join(realProject, file))
  )
  const included = await matchProjectGlobs(realProject, request.include)
  const includedOutside: string[] = []

  for (const absPath of included.files) {
    const inProject = relativeWithin(realProject, absPath)

    if (inProject === undefined) {
      includedOutside.push(absPath)
      continue
    }

    if (
      request.output &&
      isBuildOutput(inProject, projectDir, request.output)
    ) {
      continue
    }

    if (!keptOut(absPath, realProject, true)) picked.add(absPath)
  }

  const tree = planSourceTree({
    projectDir: realProject,
    fileDependencies: request.fileDependencies || [],
    includedFiles: includedOutside,
    toolingDirs: request.toolingDirs || []
  })
  const excluded = new Set(
    (await matchProjectGlobs(realProject, request.exclude)).files
  )
  const kept = (absPath: string) => !excluded.has(absPath)
  const outside = new Set<string>()

  if (tree.root) {
    const root = tree.root
    const asked = new Set(includedOutside)
    const candidates: string[] = []

    for (const dir of tree.packages) {
      const scan = await getFilesToZip(dir, undefined, undefined, true)

      candidates.push(...scan.files.map((file) => path.join(dir, file)))

      for (const entry of scan.leftOut) {
        addLeftOut(leftOut, {
          reason: entry.reason,
          path: fromProject(path.join(dir, entry.path))
        })
      }

      skippedLinks.push(
        ...scan.skippedLinks.map((file) => fromProject(path.join(dir, file)))
      )

      skippedFolders.push(
        ...scan.skippedFolders.map((file) => fromProject(path.join(dir, file)))
      )
    }

    candidates.push(...tree.files)

    const installFiles = ROOT_INSTALL_FILES.map((name) => path.join(root, name))
    const isIgnored = ignoredAbove(root, [...candidates, ...installFiles])

    const take = (absPath: string) => {
      if (isInside(realProject, absPath) || !fs.existsSync(absPath)) return

      if (!kept(absPath) || keptOut(absPath, root, asked.has(absPath))) return

      if (
        !asked.has(absPath) &&
        !installFiles.includes(absPath) &&
        isIgnored(toPosix(path.relative(root, absPath)))
      ) {
        return
      }

      outside.add(absPath)
    }

    for (const absPath of candidates) take(absPath)

    // The root manifests only travel with something that needs the root.
    if (outside.size || tree.forLockfile) {
      for (const absPath of installFiles) take(absPath)
    }
  }

  const outsideKept = [...outside]
  const base = tree.root && outsideKept.length ? tree.root : realProject
  const entries = [...[...picked].filter(kept), ...outsideKept].map(
    (absPath) => ({name: toPosix(path.relative(base, absPath)), absPath})
  )

  // A project with nothing above it keeps the order it always had.
  if (base !== realProject) {
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  return {
    entries,
    root: base === realProject ? undefined : base,
    projectInRoot:
      base === realProject
        ? undefined
        : toPosix(path.relative(base, realProject)),
    outsideCount: outsideKept.length,
    skippedLinks,
    skippedFolders,
    leftOut,
    unreachable: tree.unreachable.map(fromProject),
    unmatchedIncludes: included.unmatched
  }
}

type ManifestLike = {
  name?: unknown
  version?: unknown
  version_name?: unknown
  default_locale?: unknown
}

function readManifest(manifestPath: string): ManifestLike {
  return readSourceManifest<ManifestLike>(manifestPath, {emptyAsObject: true})
}

// A missing default-locale folder makes the zip store-rejectable; warn up
// front so the root cause is visible before upload.
function warnOnMissingDefaultLocale(
  stats: {compilation: {warnings: unknown[]}} | undefined,
  manifest: ManifestLike,
  localeRoot: string
): void {
  if (!manifest.default_locale) return

  const messagesPath = path.join(
    localeRoot,
    '_locales',
    String(manifest.default_locale),
    'messages.json'
  )

  if (fs.existsSync(messagesPath)) return

  stats?.compilation.warnings.push(
    new Error(
      compilationMessages.zipMissingDefaultLocale(
        String(manifest.default_locale),
        messagesPath
      )
    )
  )
}

export class ZipPlugin {
  private readonly browser: DevOptions['browser']
  private readonly zipData: {
    zip?: boolean
    zipSource?: boolean
    zipFilename?: string
    zipDir?: string
    zipSourceInclude?: string[]
    zipSourceExclude?: string[]
  }

  constructor(private readonly options: ZipPluginOptions) {
    this.browser = this.options.browser || 'chrome'
    this.zipData = this.options.zipData ?? {}
  }

  apply(compiler: Compiler) {
    compiler.hooks.done.tapPromise('plugin-zip', async (stats) => {
      if (!(this.zipData.zip || this.zipData.zipSource)) return

      // A failed compile emits nothing, so the output folder is the build
      // before this one. Packaging it would hand over the wrong extension.
      if (stats?.hasErrors?.()) return

      const outDir = compiler.options.output?.path as string
      // Known once the names are worked out, for a failure before that.
      const planned = {
        source: path.dirname(outDir || '.'),
        dist: path.dirname(outDir || '.')
      }

      try {
        const created: Array<{
          kind: 'source' | 'dist'
          path: string
          files: string[]
          root?: string
          projectInRoot?: string
          outsideCount?: number
        }> = []
        const outPath = compiler.options.output?.path as string
        const packageJsonDir = compiler.options.context as string
        const sourceManifestPath =
          this.options.manifestPath ||
          path.join(packageJsonDir, 'manifest.json')
        const distManifestPath = path.join(outPath, 'manifest.json')

        // The emitted manifest is the one the pipeline finished: vendor
        // prefixes resolved, env placeholders filled, version coerced.
        const distManifest =
          this.zipData.zip || fs.existsSync(distManifestPath)
            ? readManifest(distManifestPath)
            : undefined
        const template = this.zipData.zipFilename || ''
        const sourceManifest =
          this.zipData.zipSource || template.includes('{versionName}')
            ? readManifest(sourceManifestPath)
            : undefined

        if (sourceManifest && this.zipData.zipSource) {
          warnOnMissingDefaultLocale(stats, sourceManifest, packageJsonDir)
        }

        if (distManifest && this.zipData.zip) {
          warnOnMissingDefaultLocale(stats, distManifest, outPath)
        }

        const manifest = distManifest || sourceManifest || {}
        // The zip carries the localized name, and the folder name stands in
        // when no messages file resolves it.
        const base = sanitize(
          resolveLocalizedManifestName(
            manifest,
            [outPath, path.dirname(sourceManifestPath), packageJsonDir],
            {whenUnresolved: path.basename(packageJsonDir)}
          ) || path.basename(packageJsonDir)
        )
        const name = `${base}-${manifest.version || '0.0.0'}`
        const version = sanitizeVersion(String(manifest.version || '0.0.0'))
        // A browser that drops version_name from its manifest still gets
        // the one the source declares.
        const versionName = sanitizeVersion(
          String(manifest.version_name ?? sourceManifest?.version_name ?? '')
        )
        const filled = fillZipFilenameTokens(template, {
          name: base,
          version,
          versionName: versionName || version,
          browser: String(this.browser)
        })

        if (filled.unknown.length) {
          stats?.compilation.warnings.push(
            new Error(
              compilationMessages.zipFilenameUnknownTokens(filled.unknown, [
                ...ZIP_FILENAME_TOKENS
              ])
            )
          )
        }

        const explicitName = template
          ? explicitZipFilename(filled.filename)
          : undefined
        const explicitStem = explicitName?.replace(/\.zip$/i, '')
        // A name that places the browser itself gets no second one appended.
        const zipName = explicitName
          ? template.includes('{browser}')
            ? explicitName
            : withBrowserSuffix(explicitName, String(this.browser))
          : `${name}-${this.browser}.zip`
        // An explicit name governs both archives. The source is the same for
        // every browser, so its name carries none, as the default name does.
        const sourceName = explicitName
          ? explicitName.replace(/\.zip$/i, '-source.zip')
          : `${name}-source.zip`
        // Beside the browser folder, never inside it: dist/<browser> is
        // what a store upload or a load-unpacked takes whole, and a zip
        // left inside it ships in the next package of itself.
        const archiveDir = this.zipData.zipDir || path.dirname(outPath)
        const sourcePath = path.join(archiveDir, sourceName)
        const distPath = path.join(archiveDir, zipName)
        planned.source = sourcePath
        planned.dist = distPath

        // One archive's failure is not the other's: the source zip used to
        // take the dist zip down with it, and neither was reported as missing.
        if (this.zipData.zipSource) {
          try {
            const toolingRoot = resolveDevelopInstallRoot()
            const contents = await getSourceZipContents(packageJsonDir, {
              output: {
                outPath,
                archives: [sourcePath, distPath],
                archiveDir: this.zipData.zipDir,
                explicitStem
              },
              manifestPath: sourceManifestPath,
              fileDependencies: stats?.compilation?.fileDependencies,
              include: this.zipData.zipSourceInclude,
              exclude: this.zipData.zipSourceExclude,
              toolingDirs: toolingRoot ? [toolingRoot] : []
            })
            const {entries, skippedLinks, skippedFolders, leftOut} = contents

            if (!entries.length) {
              stats?.compilation.warnings.push(
                new Error(compilationMessages.zipSourceEmpty())
              )
            }

            if (leftOut.length) {
              stats?.compilation.warnings.push(
                new Error(compilationMessages.zipLeftOut('source', leftOut))
              )
            }

            if (skippedFolders.length) {
              stats?.compilation.warnings.push(
                new Error(
                  compilationMessages.zipLeftOutSessionFolders(
                    'source',
                    skippedFolders
                  )
                )
              )
            }

            if (skippedLinks.length) {
              stats?.compilation.warnings.push(
                new Error(messages.zipSkippedSymlinks(skippedLinks))
              )
            }

            if (contents.unreachable.length) {
              stats?.compilation.warnings.push(
                new Error(
                  compilationMessages.zipSourceUnreachable(contents.unreachable)
                )
              )
            }

            if (contents.unmatchedIncludes.length) {
              stats?.compilation.warnings.push(
                new Error(
                  compilationMessages.zipSourceIncludeUnmatched(
                    contents.unmatchedIncludes
                  )
                )
              )
            }

            if (isDebug()) {
              debugLine(messages.packagingSourceFiles(sourcePath))
            }

            writeZipFile(sourcePath, entries)

            created.push({
              kind: 'source',
              path: sourcePath,
              files: entries.map((entry) => entry.name),
              root: contents.root,
              projectInRoot: contents.projectInRoot,
              outsideCount: contents.outsideCount
            })
          } catch (error) {
            recordZipFailure(stats?.compilation, {
              kind: 'source',
              path: sourcePath,
              reason: String((error as Error)?.message || error)
            })
          }
        }

        if (this.zipData.zip) {
          try {
            if (isDebug()) {
              debugLine(messages.packagingDistributionFiles(distPath))
            }

            const edgeKey = distManifest
              ? dropEdgeStoreKey(distManifest, this.browser)
              : {manifest: undefined, dropped: false}

            // An output a config points at dist itself, or at the project,
            // has the session folder inside it and not beside it.
            // Both archives of this run are skipped by name when the archive
            // folder is the output folder itself.
            const built = listFilesUnder(
              outPath,
              new Set([toPosix(zipName), toPosix(sourceName)])
            )
            const sessionFolders = findSessionFolders(built, 'output')
            const leftOut: LeftOut[] = []
            const shipped = built
              .filter((file) => !isUnderAny(file, sessionFolders))
              .filter((file) => {
                const found = leftOutOfExtensionZip(file, explicitStem)

                if (found && found !== 'silent') leftOut.push(found)

                return !found
              })

            if (leftOut.length) {
              stats?.compilation.warnings.push(
                new Error(compilationMessages.zipLeftOut('dist', leftOut))
              )
            }

            if (sessionFolders.length) {
              stats?.compilation.warnings.push(
                new Error(
                  compilationMessages.zipLeftOutSessionFolders(
                    'dist',
                    sessionFolders
                  )
                )
              )
            }

            // A store zip carries the extension, not its debugging aids: a
            // development-mode build leaves maps in dist for the author.
            const packed = shipped.filter((file) => !file.endsWith('.map'))

            writeZipFile(
              distPath,
              packed.map((file) => ({
                name: file,
                absPath: path.join(outPath, file),
                content:
                  edgeKey.dropped && toPosix(file) === 'manifest.json'
                    ? new TextEncoder().encode(
                        `${JSON.stringify(edgeKey.manifest, null, 2)}\n`
                      )
                    : undefined
              })),
              true
            )

            if (edgeKey.dropped) {
              stats?.compilation.warnings.push(
                new Error(messages.zipEdgeKeyDropped(distPath))
              )
            }

            created.push({
              kind: 'dist',
              path: distPath,
              files: packed.map(toPosix)
            })
          } catch (error) {
            recordZipFailure(stats?.compilation, {
              kind: 'dist',
              path: distPath,
              reason: String((error as Error)?.message || error)
            })
          }
        }

        for (const artifact of created) {
          let size = 0

          try {
            size = fs.statSync(artifact.path).size
          } catch {
            // Ignore
          }

          recordZipArtifact(stats?.compilation, {
            kind: artifact.kind,
            path: artifact.path,
            size,
            files: artifact.files,
            root: artifact.root,
            projectInRoot: artifact.projectInRoot,
            outsideCount: artifact.outsideCount
          })
        }

        if (isDebug()) {
          const sourceItem = created.find((c) => c.kind === 'source')
          const distItem = created.find((c) => c.kind === 'dist')

          if (sourceItem && distItem) {
            debugLine(
              messages.treeWithSourceAndDistFiles(
                this.browser,
                name,
                sourceItem.path,
                distItem.path
              )
            )
          } else if (sourceItem) {
            debugLine(
              messages.treeWithSourceFiles(
                name,
                'zip',
                this.browser,
                sourceItem.path
              )
            )
          } else if (distItem) {
            debugLine(
              messages.treeWithDistFilesBrowser(
                name,
                'zip',
                this.browser,
                distItem.path
              )
            )
          }
        }
      } catch (error) {
        // A step shared by both archives failed: each one asked for is
        // missing, so the command fails instead of exiting 0 with no zip.
        const reason = String((error as Error)?.message || error)

        if (this.zipData.zipSource) {
          recordZipFailure(stats?.compilation, {
            kind: 'source',
            path: planned.source,
            reason
          })
        }

        if (this.zipData.zip) {
          recordZipFailure(stats?.compilation, {
            kind: 'dist',
            path: planned.dist,
            reason
          })
        }
      }
    })
  }
}
