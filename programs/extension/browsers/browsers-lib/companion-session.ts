// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {humanWarn, isDebug} from '../../helpers/messaging'

// The bundled devtools companion reads this file beside its manifest before it
// opens any tab. The CLI writes it only into a per-session copy, never into
// the shared dist, so two sessions with different flags never see each other.
export const COMPANION_SESSION_FLAGS_FILE = 'extension-js-session.json'

const COMPANION_DIR_NAME = 'extension-js-devtools'

export interface CompanionSessionFlags {
  noOpen: boolean
  startingUrl: boolean
  // The project's icon as a data URL, for a browser whose add-ons cannot
  // read each other's files.
  icon?: string
}

const THEME_DIR_NAME = 'extension-js-theme'

const ICON_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

// The session file is fetched whole by the companion, so a huge icon is
// left out and the welcome page keeps its own logo.
const ICON_MAX_BYTES = 512 * 1024

export function isDevtoolsCompanionPath(extensionPath: string): boolean {
  return path
    .normalize(String(extensionPath || ''))
    .split(/[\\/]+/)
    .includes(COMPANION_DIR_NAME)
}

function readManifest(extensionPath: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(extensionPath, 'manifest.json'), 'utf8')
    )

    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

// How a warning names a companion: a folder of the project reads from the
// project root, with forward slashes, and any other folder in full.
export function companionFolderLabel(
  projectPath: string | undefined,
  companionPath: string
): {label: string; fromExtensionsFolder: boolean} {
  const fromRoot = projectPath
    ? path.relative(path.resolve(projectPath), path.resolve(companionPath))
    : ''
  const outside =
    fromRoot === '' || fromRoot.startsWith('..') || path.isAbsolute(fromRoot)

  if (outside) return {label: companionPath, fromExtensionsFolder: false}

  const segments = fromRoot.split(path.sep)

  return {
    label: segments.join('/'),
    fromExtensionsFolder: segments.length > 1 && segments[0] === 'extensions'
  }
}

// The companions a browser that drops --load-extension still needs over CDP:
// everything but the user dist, and a theme where the browser refuses one.
export function companionPathsForCdpLoad(
  extensionPaths: string[],
  outPath: string,
  options: {keepTheme?: boolean} = {}
): string[] {
  return extensionPaths.filter((extensionPath) => {
    if (path.resolve(extensionPath) === path.resolve(outPath)) return false
    if (options.keepTheme) return true

    return !readManifest(extensionPath)?.theme
  })
}

// The largest icon of the project's built manifest, as a data URL. The
// project is the last path that is neither of the bundled companions.
export function projectIconDataUrl(
  extensionPaths: string[]
): string | undefined {
  const projectPath = [...extensionPaths].reverse().find((extensionPath) => {
    const segments = path.normalize(String(extensionPath || '')).split(/[\\/]+/)

    return (
      !segments.includes(COMPANION_DIR_NAME) &&
      !segments.includes(THEME_DIR_NAME)
    )
  })

  if (!projectPath) return undefined

  const icons = readManifest(projectPath)?.icons
  if (!icons || typeof icons !== 'object') return undefined

  const largest = Object.entries(icons as Record<string, unknown>)
    .filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && Number(entry[0]) > 0
    )
    .sort((a, b) => Number(b[0]) - Number(a[0]))[0]

  if (!largest) return undefined

  try {
    const root = path.resolve(projectPath)
    const file = path.resolve(root, largest[1].replace(/^[\\/]+/, ''))
    const mime = ICON_MIME_TYPES[path.extname(file).toLowerCase()]

    if (!mime || !file.startsWith(root + path.sep)) return undefined
    if (fs.statSync(file).size > ICON_MAX_BYTES) return undefined

    return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`
  } catch {
    return undefined
  }
}

// Keeps the extension-js-devtools segment so every companion filter in the
// launchers (output path, banner, addon summary) still recognizes the copy.
export function stagedCompanionPath(
  stageRoot: string,
  companionPath: string
): string {
  return path.join(stageRoot, COMPANION_DIR_NAME, path.basename(companionPath))
}

// Under --no-open the companion must not open its welcome page or the
// extensions page, and under a starting URL its welcome page must open
// behind the page the person configured. It only learns either from a flag
// file next to its manifest, so the session gets its own copy of the
// companion with the file written in. The stage root is the profile dir: a
// profile has exactly one browser at a time, so the copy is never shared and
// an ephemeral profile takes it along.
// A session on the browser's own profile has no profile folder of its own,
// so its copy goes to a temp folder named after what it loads. The same
// project and browser reuse the one folder, so nothing piles up.
export function stageRootWithoutProfile(extensionPaths: string[]): string {
  const key = createHash('sha256')
    .update(extensionPaths.map((each) => path.resolve(each)).join('\n'))
    .digest('hex')
    .slice(0, 16)

  return path.join(os.tmpdir(), 'extension-js-session', key)
}

export function stageCompanionForSession(input: {
  extensionPaths: string[]
  noOpen?: boolean
  startingUrl?: boolean
  stageRoot?: string
  provision?: boolean
  icon?: string
}): string[] {
  const {extensionPaths} = input
  const plain = !input.noOpen && !input.startingUrl && !input.icon
  if (plain || !input.stageRoot) return extensionPaths

  const index = extensionPaths.findIndex((p) => isDevtoolsCompanionPath(p))
  if (index === -1) return extensionPaths

  const source = extensionPaths[index]
  const staged = stagedCompanionPath(input.stageRoot, source)
  if (path.resolve(source) === path.resolve(staged)) return extensionPaths

  if (input.provision !== false) {
    try {
      fs.rmSync(staged, {recursive: true, force: true})
      fs.cpSync(source, staged, {recursive: true})
      const flags: CompanionSessionFlags = {
        noOpen: Boolean(input.noOpen),
        startingUrl: Boolean(input.startingUrl),
        ...(input.icon ? {icon: input.icon} : {})
      }
      fs.writeFileSync(
        path.join(staged, COMPANION_SESSION_FLAGS_FILE),
        `${JSON.stringify(flags)}\n`,
        'utf8'
      )
    } catch (error) {
      // Without the copy the companion loads from its shared dist and the CDP
      // close on the dev path stays the fallback, so never fail the launch.
      if (isDebug()) {
        humanWarn(
          `[browser] Could not stage the devtools companion for this session: ${
            (error as Error)?.message || String(error)
          }`
        )
      }

      return extensionPaths
    }
  }

  const next = [...extensionPaths]
  next[index] = staged

  return next
}
