//  ██████╗ ██████╗ ███╗   ███╗██████╗ ██╗██╗      █████╗ ████████╗██╗ ██████╗ ███╗   ██╗
// ██╔════╝██╔═══██╗████╗ ████║██╔══██╗██║██║     ██╔══██╗╚══██╔══╝██║██╔═══██╗████╗  ██║
// ██║     ██║   ██║██╔████╔██║██████╔╝██║██║     ███████║   ██║   ██║██║   ██║██╔██╗ ██║
// ██║     ██║   ██║██║╚██╔╝██║██╔═══╝ ██║██║     ██╔══██║   ██║   ██║██║   ██║██║╚██╗██║
// ╚██████╗╚██████╔╝██║ ╚═╝ ██║██║     ██║███████╗██║  ██║   ██║   ██║╚██████╔╝██║ ╚████║
//  ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝     ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚═╝ ╚═════╝ ╚═╝  ╚═══╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as path from 'node:path'
import type {Compiler} from '@rspack/core'
import {isInsidePath} from '../lib/real-path'
import {findPnpApi, type PnpApi} from '../lib/yarn-pnp'

interface ResolveRequest {
  context?: unknown
  request?: unknown
  dependencyType?: unknown
}

type ResolveSync = (context: string, request: string) => string | false

// A package name, scoped or not, then an optional subpath and query.
const PACKAGE_REQUEST =
  /^((?:@[^/?#!:\\]+\/)?[^/?#!:\\.@][^/?#!:\\]*)(\/[^?#!]*)?(\?[^#!]*)?$/

// Returns the file a package of the shared cache means by a request, or
// nothing when the bundler finds it by itself or Yarn does not know it.
export function placeSharedCacheRequest(
  request: string,
  context: string,
  pnp: PnpApi,
  resolve: ResolveSync
): string | undefined {
  const match = PACKAGE_REQUEST.exec(request)
  if (!match) return undefined

  const [, name, subpath = '', query = ''] = match

  // An alias, a `browser` field and a fallback are the bundler's to apply.
  try {
    resolve(context, `${name}${subpath}`)

    return undefined
  } catch {
    // Not found from here, which is what Yarn's own map answers.
  }

  let packageDir: string | null

  try {
    packageDir = pnp.resolveToUnqualified(name, path.join(context, path.sep), {
      considerBuiltins: false
    })
  } catch {
    return undefined
  }

  if (!packageDir) return undefined

  // Asked by name from inside the package, its exports map answers. One
  // without a map is asked by path, which reads its main fields.
  for (const target of [
    `${name}${subpath}`,
    path.join(packageDir, subpath || '.')
  ]) {
    try {
      const file = resolve(packageDir, target)

      if (file) return `${file}${query}`
    } catch {
      // Ignore
    }
  }

  return undefined
}

// Yarn keeps packages in a cache outside the project by default. The bundler
// looks for the install map above the importing file, so a package of that
// cache finds none and its own dependencies read as missing.
export class PnpSharedCachePlugin {
  public static readonly name: string = 'plugin-compilation:pnp-shared-cache'

  public apply(compiler: Compiler): void {
    // A stand-in compiler without a module factory resolves nothing.
    if (typeof compiler.hooks?.normalModuleFactory?.tap !== 'function') return

    const pnp = findPnpApi(String(compiler.options?.context || process.cwd()))
    const mapFile = pnp?.resolveRequest('pnpapi', null)
    if (!pnp || !mapFile) return

    const mapDir = path.dirname(mapFile)

    compiler.hooks.normalModuleFactory.tap(PnpSharedCachePlugin.name, (nmf) => {
      nmf.hooks.beforeResolve.tap(
        PnpSharedCachePlugin.name,
        (data: ResolveRequest) => {
          const context = String(data?.context || '')
          if (!context || isInsidePath(mapDir, context)) return

          const dependencyType = String(data?.dependencyType || 'esm')
          const placed = placeSharedCacheRequest(
            String(data?.request || ''),
            context,
            pnp,
            (from, request) =>
              nmf
                .getResolver('normal', {dependencyType})
                .resolveSync({}, from, request)
          )

          if (placed) data.request = placed
        }
      )
    })
  }
}
