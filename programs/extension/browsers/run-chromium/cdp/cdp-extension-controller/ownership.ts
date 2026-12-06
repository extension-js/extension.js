// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  projectOutputs,
  rememberProjectOutput
} from '../../../../../develop/lib/project-outputs'
import {expectedChromiumExtensionId} from '../../../browsers-lib/banner'
import {
  earlierManagedProfileBaseDir,
  managedProfileBaseDir,
  sessionRootFor
} from '../../../browsers-lib/ready-stamp'
import {realPath} from '../../../browsers-lib/real-path'
import {isSessionArtifactsRoot} from '../../../browsers-lib/resolve-profile'
import {isManagedEphemeralProfile} from '../../../browsers-lib/shared-utils'

// Ownership is a tri-state, not a boolean: a fresh profile may not have
// flushed Preferences yet. 'unknown' is NOT a yes; callers resolve it explicitly.
export type OwnershipVerdict = 'mine' | 'not_mine' | 'unknown'

function normalizePath(input: string): string {
  try {
    return fs.realpathSync(path.resolve(input))
  } catch {
    return path.resolve(input)
  }
}

// Every Preferences file Chrome may have written (root, Default, Profile N);
// shared by ownership classification and stale-load detection.
function collectPreferenceFiles(profilePath: string): string[] {
  const prefCandidates: string[] = []

  const addPrefCandidate = (dir: string) => {
    const prefPath = path.join(dir, 'Preferences')
    if (fs.existsSync(prefPath)) prefCandidates.push(prefPath)
  }

  try {
    addPrefCandidate(profilePath)
    addPrefCandidate(path.join(profilePath, 'Default'))

    for (const entry of fs.readdirSync(profilePath)) {
      if (!/^Profile\s+\d+$/i.test(entry)) continue

      addPrefCandidate(path.join(profilePath, entry))
    }
  } catch {
    // Ignore
  }

  return prefCandidates
}

// Where chrome://extensions and Extensions.loadUnpacked record a load. Chrome
// starts these by itself on the next launch, and no other unpacked kind.
const UNPACKED_LOCATION = 4

// The project's session root, or undefined for a profile the CLI does not
// manage, which is never touched.
function managingSessionRoot(
  profilePath: string,
  outPath: string,
  browser: string
): string | undefined {
  const sessionRoot = sessionRootFor(outPath)
  if (!isSessionArtifactsRoot(sessionRoot)) return undefined

  const profile = realPath(profilePath)
  const isManaged = [
    managedProfileBaseDir(outPath, browser),
    earlierManagedProfileBaseDir(outPath, browser)
  ].some(
    (base) =>
      base !== undefined &&
      path.dirname(profile) === realPath(base) &&
      (path.basename(profile) === 'dev' || isManagedEphemeralProfile(profile))
  )

  return isManaged ? sessionRoot : undefined
}

export function rememberDevOutput(
  profilePath: string | undefined,
  outPath: string,
  browser: string
): void {
  if (!profilePath) return

  const sessionRoot = managingSessionRoot(profilePath, outPath, browser)
  if (sessionRoot) rememberProjectOutput(sessionRoot, browser, outPath)
}

// macOS and Windows keep the extension records in Secure Preferences, Linux
// keeps them in Preferences.
function collectExtensionRecordFiles(profilePath: string): string[] {
  return collectPreferenceFiles(profilePath).flatMap((file) => [
    file,
    path.join(path.dirname(file), 'Secure Preferences')
  ])
}

// Ids of the other copies of this project a managed profile starts by itself.
// Only folders this project's own runs wrote count, by exact path.
export function findStaleUnpackedExtensionIds(
  profilePath: string | undefined,
  outPath: string,
  browser: string
): string[] {
  if (!profilePath) return []

  const sessionRoot = managingSessionRoot(profilePath, outPath, browser)
  if (!sessionRoot) return []

  const ownFolders = new Set(projectOutputs(sessionRoot, browser))
  ownFolders.delete(realPath(outPath))

  // A manifest key gives every copy one id, so the record can still name the
  // old folder while the browser already runs the new one under it.
  const drivenId = expectedChromiumExtensionId(outPath)
  const stale = new Set<string>()

  for (const prefPath of collectExtensionRecordFiles(profilePath)) {
    try {
      const prefs = JSON.parse(fs.readFileSync(prefPath, 'utf-8'))
      const settings = prefs?.extensions?.settings
      if (!settings || typeof settings !== 'object') continue

      for (const [id, info] of Object.entries(settings)) {
        const record = info as {path?: unknown; location?: unknown} | null
        const storedPath = String(record?.path || '')

        if (id === drivenId || record?.location !== UNPACKED_LOCATION) continue
        // A store install records a path relative to the profile.
        if (!path.isAbsolute(storedPath)) continue

        if (ownFolders.has(realPath(storedPath))) stale.add(id)
      }
    } catch {
      // Ignore
    }
  }

  return [...stale]
}

// Decide whether `extensionId`, as recorded in the on-disk Chrome profile,
// belongs to the extension built at `outPath`.
//
//  - 'mine'      a `Preferences` file maps the id to `outPath`.
//  - 'not_mine'  a `Preferences` file maps the id to a DIFFERENT path
//                (verifiably someone else's extension).
//  - 'unknown'   cannot tell yet: no profile path, no `Preferences` file on
//                disk, or the id is absent from every `Preferences` file (a
//                freshly created profile has not written its bookkeeping).
//
// This is the one place the question is answered. Every call site resolves
// through this decision so the tri-state is never re-interpreted per spot.
export function classifyExtensionOwnership(
  profilePath: string | undefined,
  outPath: string,
  extensionId: string
): OwnershipVerdict {
  if (!profilePath || !extensionId) return 'unknown'

  // The id this folder's key or path gives it. The profile is flushed seconds
  // after a launch, and with a key it can still name an earlier folder.
  if (extensionId === expectedChromiumExtensionId(outPath)) return 'mine'

  const normalizedOutPath = normalizePath(outPath)

  for (const prefPath of collectExtensionRecordFiles(profilePath)) {
    try {
      const prefs = JSON.parse(fs.readFileSync(prefPath, 'utf-8'))
      const settings = prefs?.extensions?.settings
      const info = settings?.[extensionId]
      const storedPath = String(info?.path || '')
      if (!storedPath) continue

      return normalizePath(storedPath) === normalizedOutPath
        ? 'mine'
        : 'not_mine'
    } catch {
      // Ignore
    }
  }

  return 'unknown'
}
