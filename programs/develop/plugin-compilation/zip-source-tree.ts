//  ██████╗ ██████╗ ███╗   ███╗██████╗ ██╗██╗      █████╗ ████████╗██╗ ██████╗ ███╗   ██╗
// ██╔════╝██╔═══██╗████╗ ████║██╔══██╗██║██║     ██╔══██╗╚══██╔══╝██║██╔═══██╗████╗  ██║
// ██║     ██║   ██║██╔████╔██║██████╔╝██║██║     ███████║   ██║   ██║██║   ██║██╔██╗ ██║
// ██║     ██║   ██║██║╚██╔╝██║██╔═══╝ ██║██║     ██╔══██║   ██║   ██║██║   ██║██║╚██╗██║
// ╚██████╗╚██████╔╝██║ ╚═╝ ██║██║     ██║███████╗██║  ██║   ██║   ██║╚██████╔╝██║ ╚████║
//  ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝     ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚═╝ ╚═════╝ ╚═╝  ╚═══╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

// What pins the versions an install resolves, one name per package manager.
export const LOCKFILE_NAMES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb'
]

const hasNodeModulesSegment = (file: string): boolean =>
  /(^|[\\/])node_modules([\\/]|$)/.test(file)

export function isInside(dir: string, target: string): boolean {
  const relative = path.relative(dir, target)

  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  )
}

function realPathOf(target: string): string | undefined {
  try {
    return fs.realpathSync(target)
  } catch {
    return undefined
  }
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))

    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false
  }
}

// The nearest folder above the project that declares workspaces. An install
// of the project alone fails without it, so it becomes the root of the zip.
function findWorkspaceRoot(projectDir: string): string | undefined {
  let current = path.dirname(projectDir)

  while (true) {
    if (fs.existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current

    if (readJson(path.join(current, 'package.json'))?.workspaces) {
      return current
    }

    const parent = path.dirname(current)

    if (parent === current) return undefined

    current = parent
  }
}

const LOCAL_SPEC = /^(?:file|link|portal):(.+)$/
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies'
]

// A workspace member is installed as a link. A package from the registry is
// a real folder, or a link whose target sits inside node_modules.
function linkedPackageDir(fromDir: string, name: string): string | undefined {
  let current = fromDir

  while (true) {
    const candidate = path.join(current, 'node_modules', name)

    try {
      if (fs.lstatSync(candidate).isSymbolicLink()) {
        const real = realPathOf(candidate)

        return real && !hasNodeModulesSegment(real) && isDirectory(real)
          ? real
          : undefined
      }

      return undefined
    } catch {
      // Not installed at this level: the folder above is read next.
    }

    const parent = path.dirname(current)

    if (parent === current) return undefined

    current = parent
  }
}

interface LocalDependencies {
  // Folders of the packages the project installs from disk, the ones those
  // packages install from disk included.
  packages: string[]
  // A dependency that names one file on disk, such as a packed tarball.
  files: string[]
}

function findLocalDependencies(projectDir: string): LocalDependencies {
  const packages = new Set<string>()
  const files = new Set<string>()
  const queue = [projectDir]

  while (queue.length) {
    const packageDir = queue.shift() as string
    const manifest = readJson(path.join(packageDir, 'package.json'))

    if (!manifest) continue

    for (const field of DEPENDENCY_FIELDS) {
      const dependencies = manifest[field]

      if (!dependencies || typeof dependencies !== 'object') continue

      for (const [name, spec] of Object.entries(dependencies)) {
        const local = LOCAL_SPEC.exec(String(spec))
        const target = local
          ? realPathOf(path.resolve(packageDir, local[1]))
          : linkedPackageDir(packageDir, name)

        if (!target || hasNodeModulesSegment(target)) continue

        if (!isDirectory(target)) {
          files.add(target)
          continue
        }

        // A folder that holds the project is not a package beside it.
        if (packages.has(target) || isInside(target, projectDir)) continue

        packages.add(target)
        queue.push(target)
      }
    }
  }

  return {packages: [...packages], files: [...files]}
}

// The files the build read that an install does not bring back: everything
// outside the project that is neither registry content nor the tooling.
function outsideFilesRead(
  fileDependencies: Iterable<string>,
  projectDir: string,
  toolingDirs: string[]
): string[] {
  const outside = new Set<string>()

  for (const dependency of fileDependencies) {
    if (!path.isAbsolute(dependency) || hasNodeModulesSegment(dependency)) {
      continue
    }

    if (isInside(projectDir, dependency)) continue

    const real = realPathOf(dependency)

    if (!real || hasNodeModulesSegment(real)) continue

    if (isInside(projectDir, real)) continue

    if (toolingDirs.some((dir) => isInside(dir, real))) continue

    outside.add(real)
  }

  return [...outside]
}

function commonRoot(paths: string[]): string {
  let root = paths[0]

  for (const target of paths.slice(1)) {
    while (!isInside(root, target)) {
      const parent = path.dirname(root)

      if (parent === root) return root

      root = parent
    }
  }

  return root
}

// A root at the top of the disk or above the home folder would write the
// names of personal folders into an archive that is handed to a stranger.
function isPersonalRoot(root: string): boolean {
  const home = realPathOf(os.homedir()) || os.homedir()

  return path.dirname(root) === root || isInside(root, home)
}

interface SourceTree {
  // Set when the zip has to start above the project folder.
  root?: string
  // Set when the root holds the lockfile the project installs from, so the
  // root manifests travel even when nothing else above the project does.
  forLockfile?: boolean
  packages: string[]
  files: string[]
  // Read by the build and impossible to place under a root.
  unreachable: string[]
}

function holdsLockfile(dir: string): boolean {
  return LOCKFILE_NAMES.some((name) => fs.existsSync(path.join(dir, name)))
}

// A workspace member without a lockfile of its own installs from the root
// one, so the zip starts there or a reviewer resolves other versions.
function lockfileTree(
  projectDir: string,
  unreachable: string[] = []
): SourceTree {
  const empty: SourceTree = {packages: [], files: [], unreachable}

  if (holdsLockfile(projectDir)) return empty

  const workspaceRoot = findWorkspaceRoot(projectDir)

  if (!workspaceRoot || !holdsLockfile(workspaceRoot)) return empty

  if (isPersonalRoot(workspaceRoot)) return empty

  return {...empty, root: workspaceRoot, forLockfile: true}
}

export function planSourceTree(input: {
  // The real path of the project folder.
  projectDir: string
  fileDependencies: Iterable<string>
  includedFiles: string[]
  toolingDirs: string[]
}): SourceTree {
  const {projectDir} = input
  const local = findLocalDependencies(projectDir)
  const read = outsideFilesRead(
    input.fileDependencies,
    projectDir,
    input.toolingDirs
  )
  const loose = [...new Set([...local.files, ...read, ...input.includedFiles])]
    .filter((file) => !isInside(projectDir, file))
    .filter((file) => !local.packages.some((dir) => isInside(dir, file)))

  if (!local.packages.length && !loose.length) {
    return lockfileTree(projectDir)
  }

  const workspaceRoot = findWorkspaceRoot(projectDir)
  const root =
    workspaceRoot || commonRoot([projectDir, ...local.packages, ...loose])

  if (isPersonalRoot(root)) {
    return lockfileTree(projectDir, [...local.packages, ...loose])
  }

  const reachable = (target: string) => isInside(root, target)
  const packages = local.packages.filter(reachable)
  const files = loose.filter(reachable)
  const unreachable = [...local.packages, ...loose].filter(
    (target) => !reachable(target)
  )

  if (!packages.length && !files.length) {
    return lockfileTree(projectDir, unreachable)
  }

  const forLockfile =
    root === workspaceRoot &&
    !holdsLockfile(projectDir) &&
    holdsLockfile(workspaceRoot)

  return {root, forLockfile, packages, files, unreachable}
}

// What an install at the root reads. A registry file such as .npmrc is not
// in this list, so it never travels with the files added above the project.
export const ROOT_INSTALL_FILES = [
  'package.json',
  'pnpm-workspace.yaml',
  ...LOCKFILE_NAMES
]
