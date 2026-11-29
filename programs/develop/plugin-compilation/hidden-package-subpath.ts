//  ██████╗ ██████╗ ███╗   ███╗██████╗ ██╗██╗      █████╗ ████████╗██╗ ██████╗ ███╗   ██╗
// ██╔════╝██╔═══██╗████╗ ████║██╔══██╗██║██║     ██╔══██╗╚══██╔══╝██║██╔═══██╗████╗  ██║
// ██║     ██║   ██║██╔████╔██║██████╔╝██║██║     ███████║   ██║   ██║██║   ██║██╔██╗ ██║
// ██║     ██║   ██║██║╚██╔╝██║██╔═══╝ ██║██║     ██╔══██║   ██║   ██║██║   ██║██║╚██╗██║
// ╚██████╗╚██████╔╝██║ ╚═╝ ██║██║     ██║███████╗██║  ██║   ██║   ██║╚██████╔╝██║ ╚████║
//  ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝     ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚═╝ ╚═════╝ ╚═╝  ╚═══╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance
import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Compilation, Compiler} from '@rspack/core'
import * as messages from './compilation-lib/messages'

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const SUBPATH_NOT_EXPORTED =
  /Package subpath '(\.\/[^'?]+)' is not defined by "exports" in (.+?package\.json)/

const LEADING_MARK = /^\s*×\s*/

type BuildError = Error & {
  module?: unknown
  loc?: unknown
  file?: string
}

function leaves(target: unknown): string[] {
  if (typeof target === 'string') return [target]
  if (Array.isArray(target)) return target.flatMap(leaves)

  if (target && typeof target === 'object') {
    return Object.values(target).flatMap(leaves)
  }

  return []
}

// The names a package exports the hidden file under, read from its exports
// map. A pattern key is skipped, its name cannot be spelled from the file.
export function exportedNamesOf(
  packageJson: {name?: unknown; exports?: unknown},
  subpath: string
): string[] {
  const name = String(packageJson.name || '')
  const map = packageJson.exports
  if (!name || !map || typeof map !== 'object' || Array.isArray(map)) return []

  const wanted = path.posix.normalize(subpath)

  return Object.entries(map)
    .filter(([key]) => key.startsWith('.') && !key.includes('*'))
    .filter(([, target]) =>
      leaves(target).some((leaf) => path.posix.normalize(leaf) === wanted)
    )
    .map(([key]) => path.posix.join(name, key))
}

function readPackageJson(file: string): {name?: unknown; exports?: unknown} {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

// The resolver's refusal stops at the exports field. The answer is the name
// the package exports the file under, or an alias in the config file.
export class HiddenPackageSubpathPlugin {
  public static readonly name: string =
    'plugin-compilation:hidden-package-subpath'

  public apply(compiler: Compiler): void {
    compiler.hooks.afterCompile.tap(
      HiddenPackageSubpathPlugin.name,
      (compilation: Compilation) => {
        const ErrorCtor = compiler.rspack?.WebpackError || Error
        const errors = compilation.errors as unknown as BuildError[]

        for (let index = 0; index < errors.length; index++) {
          const error = errors[index]
          const upstream = String(error?.message || '')
          const match = SUBPATH_NOT_EXPORTED.exec(upstream.replace(ANSI, ''))
          if (!match) continue

          const [, subpath, packageJsonPath] = match
          const packageJson = readPackageJson(packageJsonPath)
          const name =
            String(packageJson.name || '') ||
            path.basename(path.dirname(packageJsonPath))
          const next = new ErrorCtor(
            messages.packageSubpathIsHidden(
              // The printer adds its own mark, a second one would stand beside it.
              upstream.replace(LEADING_MARK, ''),
              path.posix.join(name, subpath),
              exportedNamesOf(packageJson, subpath)
            )
          ) as BuildError

          next.name = error.name
          if (error.module) next.module = error.module
          if (error.loc) next.loc = error.loc
          if (error.file) next.file = error.file

          errors.splice(index, 1, next)
        }
      }
    )
  }
}
