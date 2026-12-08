// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {execFileSync} from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {CODES} from '../../helpers/messaging'
import * as messages from './messages'
import {createPathComparisons} from './real-path'

// What the confinement rules read off the machine. A spec hands its own.
export interface SnapProbes {
  platform: NodeJS.Platform
  home: () => string
  resolveLinks: (target: string) => string
  // The Snap's own description, where it says how it is confined.
  describeSnap?: (name: string) => string
  // The table `snap connections <name>` prints, which needs no root.
  listConnections?: (name: string) => string
  // The text of a small file, or nothing for a program or a missing file.
  readScript?: (target: string) => string
}

export const snapProbes: SnapProbes = {
  platform: process.platform,
  home: () => os.homedir(),
  resolveLinks: (target) => (fs.realpathSync.native || fs.realpathSync)(target),
  describeSnap: (name) =>
    fs.readFileSync(`/snap/${name}/current/meta/snap.yaml`, 'utf8'),
  listConnections: (name) =>
    execFileSync('snap', ['connections', name], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore']
    }),
  readScript: (target) =>
    fs.statSync(target).size > WRAPPER_SIZE_LIMIT
      ? ''
      : fs.readFileSync(target, 'utf8')
}

// A classic Snap runs unconfined and reads what any program reads.
function isClassicSnap(name: string, probes: SnapProbes): boolean {
  try {
    return /^confinement:\s*classic\s*$/m.test(
      probes.describeSnap?.(name) ?? ''
    )
  } catch {
    return false
  }
}

// Ubuntu's /usr/bin/firefox and /usr/bin/chromium-browser are short shell
// scripts that hand over to the Snap, so the browser that runs is confined.
const WRAPPER_SIZE_LIMIT = 8 * 1024
const WRAPPER_PATH = /^\/usr\/bin\/[^/]+$/
const WRAPPER_HANDOVER = /^\s*(?:exec\s+)?\/snap\/bin\/([^/.\s"']+)/m

function snapBehindWrapper(binary: string, probes: SnapProbes): string | null {
  if (!WRAPPER_PATH.test(binary)) return null

  try {
    const script = probes.readScript?.(binary) ?? ''

    if (!script.startsWith('#!')) return null

    return WRAPPER_HANDOVER.exec(script)?.[1] ?? null
  } catch {
    return null
  }
}

const SNAP_COMMAND = /^\/snap\/bin\/([^/.]+)(?:\.[^/]+)?$/
const SNAP_PROGRAM = /^\/snap\/(?!bin\/)([^/]+)\/[^/]+\//

// /snap/bin/<name> links to the snap command, so the link target says nothing.
// The program a running Snap shows sits under /snap/<name>/<revision>.
// Only a confined Snap counts, the rules below are its confinement.
export function snapNameOf(
  binaryPath: string | null | undefined,
  probes: SnapProbes = snapProbes
): string | null {
  if (probes.platform !== 'linux') return null

  const binary = String(binaryPath || '').trim()
  const name =
    (SNAP_COMMAND.exec(binary) || SNAP_PROGRAM.exec(binary))?.[1] ??
    snapBehindWrapper(binary, probes)

  if (!name || isClassicSnap(name, probes)) return null

  return name
}

function placeUnder(root: string, target: string, probes: SnapProbes) {
  const {realPath} = createPathComparisons(probes.resolveLinks)
  const relative = path.relative(realPath(root), realPath(target))
  const inside = !relative.startsWith('..') && !path.isAbsolute(relative)

  return {inside, firstFolder: inside ? relative.split(path.sep)[0] : ''}
}

// A strict Snap reads the regular folders of the home folder.
export function snapCanRead(
  target: string,
  probes: SnapProbes = snapProbes
): boolean {
  const place = placeUnder(probes.home(), target, probes)

  return place.inside && !place.firstFolder.startsWith('.')
}

// Mounts a Snap reads only with its removable-media plug connected.
const MOUNT_ROOTS = ['/mnt', '/media', '/run/media']
const MOUNT_PLUG = 'removable-media'

export function snapPathIsOnMount(
  target: string,
  probes: SnapProbes = snapProbes
): boolean {
  return MOUNT_ROOTS.some((root) => placeUnder(root, target, probes).inside)
}

// Only a plug the table shows with no slot is closed. A table that can't be
// read, or that has no such plug, leaves the launch to the browser.
export function snapMountPlugIsOff(
  name: string,
  probes: SnapProbes = snapProbes
): boolean {
  try {
    const table = probes.listConnections?.(name) ?? ''
    const row = table
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .find((cells) => cells[1] === `${name}:${MOUNT_PLUG}`)

    return row?.[2] === '-'
  } catch {
    return false
  }
}

// The Snap sees its own root, not the machine's, so it is shut out of a dot
// folder of the home folder and of every folder outside it but the mounts.
export function snapIsShutOutOf(
  target: string,
  probes: SnapProbes = snapProbes
): boolean {
  const place = placeUnder(probes.home(), target, probes)

  if (place.inside) return place.firstFolder.startsWith('.')

  return !snapPathIsOnMount(target, probes)
}

const BUNDLED_COMPANION_DIRS = ['extension-js-devtools', 'extension-js-theme']

function bundledCompanionDir(extensionPath: string): string | null {
  const parent = path.basename(path.dirname(extensionPath))

  return BUNDLED_COMPANION_DIRS.includes(parent) ? parent : null
}

// The answers a launch needs, bound to one set of probes.
export interface SnapConfinement {
  nameOf: (binaryPath: string | null | undefined) => string | null
  canRead: (target: string) => boolean
  isShutOutOf: (target: string) => boolean
  isOnMount: (target: string) => boolean
  mountPlugIsOff: (name: string) => boolean
}

type SnapFit = Pick<SnapConfinement, 'canRead' | 'isShutOutOf'> &
  Partial<Pick<SnapConfinement, 'isOnMount' | 'mountPlugIsOff'>>

export function snapConfinementWith(
  probes: SnapProbes = snapProbes
): SnapConfinement {
  return {
    nameOf: (binaryPath) => snapNameOf(binaryPath, probes),
    canRead: (target) => snapCanRead(target, probes),
    isShutOutOf: (target) => snapIsShutOutOf(target, probes),
    isOnMount: (target) => snapPathIsOnMount(target, probes),
    mountPlugIsOff: (name) => snapMountPlugIsOff(name, probes)
  }
}

export interface SnapSessionPaths {
  profilePath?: string
  extensionPaths: string[]
}

// npx and a global install keep the bundled companions in a dot folder. The
// profile is the session's own, so a copy there is one the Snap reads.
export function stageCompanionsForSnap(
  session: SnapSessionPaths,
  snap: Pick<SnapConfinement, 'canRead' | 'isShutOutOf'>,
  provision = true
): string[] {
  const {profilePath, extensionPaths} = session

  if (!profilePath || snap.isShutOutOf(profilePath)) return extensionPaths

  return extensionPaths.map((extensionPath) => {
    const companionDir = bundledCompanionDir(extensionPath)

    if (!companionDir || snap.canRead(extensionPath)) return extensionPath

    const staged = path.join(
      profilePath,
      companionDir,
      path.basename(extensionPath)
    )

    // A companion the session already copied there is the copy to load.
    if (path.resolve(staged) === path.resolve(extensionPath)) {
      return extensionPath
    }

    if (!provision) return staged

    try {
      fs.rmSync(staged, {recursive: true, force: true})
      fs.cpSync(extensionPath, staged, {recursive: true})

      return staged
    } catch {
      // Without the copy the path stays, and the launch refuses it by name.
      return extensionPath
    }
  })
}

export function pathsSnapCannotRead(
  session: SnapSessionPaths,
  isShutOutOf: SnapConfinement['isShutOutOf']
): string[] {
  const profileShut = Boolean(
    session.profilePath && isShutOutOf(session.profilePath)
  )
  // With no profile to copy them into, the companions are not the cause.
  const extensionPaths = profileShut
    ? session.extensionPaths.filter((each) => !bundledCompanionDir(each))
    : session.extensionPaths
  const handed = [session.profilePath, ...extensionPaths].filter(
    (each): each is string => Boolean(each)
  )

  return [...new Set(handed)].filter((each) => isShutOutOf(each))
}

// A Snap that cannot read its profile hangs with no word, and one that cannot
// read an extension never loads it, so the launch is refused before both.
export function fitSessionToSnap(input: {
  browser: string
  snapName: string
  session: SnapSessionPaths
  snap: SnapFit
  provision?: boolean
}): string[] {
  const {session, snap} = input
  const onMount = [
    ...new Set([session.profilePath, ...session.extensionPaths])
  ].filter((each): each is string => Boolean(each && snap.isOnMount?.(each)))

  // Asked only for a session on a mount, and before anything is copied.
  if (onMount.length > 0 && snap.mountPlugIsOff?.(input.snapName)) {
    throw Object.assign(
      new Error(
        messages.snapBrowserMountPlugOff(input.browser, input.snapName, onMount)
      ),
      {code: CODES.E_BROWSER_LAUNCH}
    )
  }

  const extensionPaths = stageCompanionsForSnap(
    session,
    snap,
    input.provision !== false
  )
  const unreadable = pathsSnapCannotRead(
    {...session, extensionPaths},
    snap.isShutOutOf
  )

  if (unreadable.length > 0) {
    throw Object.assign(
      new Error(
        messages.snapBrowserCannotRead(
          input.browser,
          input.snapName,
          unreadable
        )
      ),
      {code: CODES.E_BROWSER_LAUNCH}
    )
  }

  return extensionPaths
}

const PROFILE_FLAG = '--user-data-dir='
const LOAD_FLAG = '--load-extension='

// The same fit for a Chromium argv, where the profile and the load list are
// two flags and the CDP setup reads the list back off the flag.
export function fitChromiumFlagsToSnap(input: {
  browser: string
  snapName: string
  flags: string[]
  snap: SnapFit
  provision?: boolean
}): string[] {
  const flagValue = (name: string) =>
    input.flags
      .find((flag) => flag.startsWith(name))
      ?.slice(name.length)
      .replace(/^"|"$/g, '')
  const loadList = flagValue(LOAD_FLAG)
  const fitted = fitSessionToSnap({
    browser: input.browser,
    snapName: input.snapName,
    session: {
      profilePath: flagValue(PROFILE_FLAG),
      extensionPaths: loadList ? loadList.split(',') : []
    },
    snap: input.snap,
    provision: input.provision
  })

  return input.flags.map((flag) =>
    flag.startsWith(LOAD_FLAG) ? `${LOAD_FLAG}${fitted.join()}` : flag
  )
}
