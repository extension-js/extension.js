//      ██╗███████╗      ███████╗██████╗  █████╗ ███╗   ███╗███████╗██╗    ██╗ ██████╗ ██████╗ ██╗  ██╗███████╗
//      ██║██╔════╝      ██╔════╝██╔══██╗██╔══██╗████╗ ████║██╔════╝██║    ██║██╔═══██╗██╔══██╗██║ ██╔╝██╔════╝
//      ██║███████╗█████╗█████╗  ██████╔╝███████║██╔████╔██║█████╗  ██║ █╗ ██║██║   ██║██████╔╝█████╔╝ ███████╗
// ██   ██║╚════██║╚════╝██╔══╝  ██╔══██╗██╔══██║██║╚██╔╝██║██╔══╝  ██║███╗██║██║   ██║██╔══██╗██╔═██╗ ╚════██║
// ╚█████╔╝███████║      ██║     ██║  ██║██║  ██║██║ ╚═╝ ██║███████╗╚███╔███╔╝╚██████╔╝██║  ██║██║  ██╗███████║
//  ╚════╝ ╚══════╝      ╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝╚══════╝ ╚══╝╚══╝  ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {pathToFileURL} from 'node:url'
import {codedError} from '../../lib/coded-error'
import {CODES, debugLine, isDebug} from '../../lib/messaging'
import type {AnyModule} from '../../lib/optional-deps-resolver'
import {findNearestProjectManifestDirSync} from '../../lib/project-manifest'
import {readEsModuleSourceUnderPnp} from '../../lib/yarn-pnp'
import * as messages from './messages'
import type {Notice} from './session-notices'

export function resolveLoaderConfigPath(
  projectPath: string,
  framework: 'vue' | 'svelte'
) {
  const candidates = [
    path.join(projectPath, `${framework}.loader.ts`),
    path.join(projectPath, `${framework}.loader.mts`),
    path.join(projectPath, `${framework}.loader.js`),
    path.join(projectPath, `${framework}.loader.mjs`)
  ]

  return candidates.find((p) => fs.existsSync(p)) || null
}

// The file every Svelte project keeps its preprocessors in. It is read for
// that key alone: the rest of it configures tools this build does not run.
export async function loadSvelteConfigPreprocess(
  projectPath: string
): Promise<unknown> {
  const above = findNearestProjectManifestDirSync(projectPath)
  const folders =
    above && above !== projectPath ? [projectPath, above] : [projectPath]
  const configPath = folders
    .flatMap((folder) =>
      ['svelte.config.js', 'svelte.config.mjs', 'svelte.config.cjs'].map(
        (name) => path.join(folder, name)
      )
    )
    .find((candidate) => fs.existsSync(candidate))

  if (!configPath) return undefined

  try {
    readEsModuleSourceUnderPnp()

    const module = await import(pathToFileURL(configPath).href)

    return (module.default || module)?.preprocess
  } catch {
    // A config written for another tool can import what this project
    // lacks. The build goes on as if it named no preprocessor.
    return undefined
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// One level deep, user keys winning. A top-level spread let a project that set
// `compilerOptions.runes` drop the `dev` flag the build mode had just decided.
export function mergeLoaderOptions(
  defaults: Record<string, unknown>,
  custom: AnyModule
): Record<string, unknown> {
  if (!isPlainObject(custom)) return {...defaults}

  const merged: Record<string, unknown> = {...defaults, ...custom}

  for (const [key, value] of Object.entries(custom)) {
    if (isPlainObject(defaults[key]) && isPlainObject(value)) {
      merged[key] = {...(defaults[key] as Record<string, unknown>), ...value}
    }
  }

  return merged
}

export async function loadLoaderOptions(
  projectPath: string,
  framework: 'vue' | 'svelte',
  notice?: Notice
): Promise<AnyModule> {
  const configPath = resolveLoaderConfigPath(projectPath, framework)

  if (configPath) {
    if (notice && !notice.delivered && isDebug()) {
      const display = path.basename(configPath)
      debugLine(messages.isUsingCustomLoader(display))
      notice.delivered = true
    }

    try {
      readEsModuleSourceUnderPnp()

      const module = await import(pathToFileURL(configPath).href)

      return module.default || module
    } catch (cause: unknown) {
      // The options file is the author's to fix, so the build stops with the
      // same class a broken extension.config.js gets, said once by the caller.
      throw Object.assign(
        codedError(
          CODES.E_CONFIG_LOAD,
          messages.loaderOptionsLoadFailed(configPath, cause)
        ),
        {cause}
      )
    }
  }

  return null
}
