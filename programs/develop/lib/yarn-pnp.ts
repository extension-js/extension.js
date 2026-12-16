// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as nodeModule from 'node:module'
import * as path from 'node:path'

// The part of Yarn's Plug'n'Play API read here. Paths end in a slash when
// they name a folder, as Yarn writes them.
export interface PnpApi {
  resolveToUnqualified(
    request: string,
    issuer: string,
    options?: {considerBuiltins?: boolean}
  ): string | null
  resolveRequest(request: string, issuer: string | null): string | null
}

// The install map that covers a folder, or nothing in a project that was not
// installed with Plug'n'Play. Yarn adds this lookup to Node's module API.
export function findPnpApi(dir: string): PnpApi | undefined {
  if (!process.versions.pnp) return undefined

  const find = (
    nodeModule as unknown as {
      default?: {findPnpApi?: (from: string) => PnpApi | null}
    }
  ).default?.findPnpApi

  try {
    return find?.(path.join(dir, path.sep)) || undefined
  } catch {
    return undefined
  }
}

// A .js file with module syntax and no "type" in its package.json makes Node
// require() an ES module while Yarn's own hook is importing it, which Node
// refuses as a cycle. Named a module up front, it loads as it does elsewhere.
export const ES_MODULE_SOURCE_HOOK = `
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {Script} from 'node:vm'

function parsesAsCommonJs(source) {
  try {
    new Script(
      '(function (exports, require, module, __filename, __dirname) {' +
        source.replace(/^#!.*/, '') +
        '\\n})'
    )

    return true
  } catch {
    return false
  }
}

export async function load(url, context, nextLoad) {
  if (
    !url.startsWith('file:') ||
    context.format === 'module' ||
    !/\\.js$/.test(new URL(url).pathname) ||
    /\\/node_modules\\//.test(url)
  ) {
    return nextLoad(url, context)
  }

  let source

  try {
    source = readFileSync(fileURLToPath(url), 'utf8')
  } catch {
    return nextLoad(url, context)
  }

  if (parsesAsCommonJs(source)) return nextLoad(url, context)

  return {format: 'module', source, shortCircuit: true}
}
`

let esModuleSourceHookRegistered = false

// Called before a config file is imported. Outside Plug'n'Play Node reads
// these files on its own, so nothing is registered there.
export function readEsModuleSourceUnderPnp(): void {
  if (!process.versions.pnp || esModuleSourceHookRegistered) return

  try {
    nodeModule.register(
      `data:text/javascript,${encodeURIComponent(ES_MODULE_SOURCE_HOOK)}`
    )

    esModuleSourceHookRegistered = true
  } catch {
    // Ignore: the import still runs and fails with Node's own reason.
  }
}
