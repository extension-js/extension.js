// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance
import * as path from 'node:path'
import {Compilation, type Compiler} from '@rspack/core'
import {resolveDevelopDistFile} from '../../../lib/develop-context'
import {IMPORT_META_URL_RUNTIME} from '../../../lib/import-meta-url'

// The opening of the stand-in the bundler writes for an import() it has no
// folder of modules for. Its body only ever throws "Cannot find module".
export const EMPTY_CONTEXT_OPENING =
  'function __rspack_empty_async_context(req) {'

// The same for a request read at once: `new URL(expr, import.meta.url)` and
// `require(expr)` both end here, and only the first may be answered.
export const EMPTY_SYNC_CONTEXT_OPENING =
  'function __rspack_empty_context(req) {'

const SYNC_CONTEXT_ID =
  /__rspack_empty_context\.id = ("[^"]*"|'[^']*'|[\w.-]+);/

// Where the native call goes in each stand-in of the text, as offsets that
// follow the opening brace.
export function emptyContextBodies(
  text: string,
  opening: string = EMPTY_CONTEXT_OPENING
): number[] {
  const at: number[] = []
  let from = text.indexOf(opening)

  while (from !== -1) {
    at.push(from + opening.length)
    from = text.indexOf(opening, at[at.length - 1])
  }

  return at
}

// The module id a stand-in that opens at the offset carries, read from the
// line the bundler writes under its body.
export function syncContextIdAt(text: string, at: number): string | undefined {
  const id = SYNC_CONTEXT_ID.exec(text.slice(at, at + 600))?.[1]

  return id?.replace(/^["']|["']$/g, '')
}

interface ContextRequest {
  resource: string
  regExp: RegExp | undefined
  dependencies: Array<{category?: string; critical?: unknown}>
}

// A package's `import(url)` reaches the bundle as a stand-in that always
// throws. The browser can load that URL, so the stand-in hands it the call.
export class KeepUnplaceableImportsNative {
  public static readonly name: string =
    'scripts:keep-unplaceable-imports-native'

  public apply(compiler: Compiler): void {
    // A folder of ours that holds no module, so every `new URL(expr)` shares
    // one stand-in that no `require(expr)` can be given.
    const runtimeUrlFolder = path.dirname(
      resolveDevelopDistFile('feature-scripts-native-geturl-import-loader')
    )

    compiler.hooks.contextModuleFactory.tap(
      KeepUnplaceableImportsNative.name,
      (factory) => {
        factory.hooks.afterResolve.tap(
          KeepUnplaceableImportsNative.name,
          (data) => {
            const request = data as unknown as ContextRequest | false

            if (!request || request.regExp !== undefined) return data

            const [dependency] = request.dependencies

            if (dependency?.category !== 'url') return data

            request.resource = runtimeUrlFolder
            // The URL is made as written at run time, nothing is left to warn of.
            dependency.critical = false

            return data
          }
        )
      }
    )

    compiler.hooks.thisCompilation.tap(
      KeepUnplaceableImportsNative.name,
      (compilation) => {
        compilation.hooks.processAssets.tap(
          {
            name: KeepUnplaceableImportsNative.name,
            // Before minification, while the stand-in still has its name.
            stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONS
          },
          () => {
            const {ReplaceSource} = compiler.rspack.sources
            const urlStandIns = new Set<string>()

            for (const module of compilation.modules) {
              if (!module.identifier().startsWith(`${runtimeUrlFolder}|`)) {
                continue
              }

              urlStandIns.add(
                String(compilation.chunkGraph.getModuleId(module))
              )
            }

            for (const asset of compilation.getAssets()) {
              if (!/\.m?js$/i.test(asset.name)) continue

              const text = asset.source.source().toString()
              const imports = emptyContextBodies(text)
              const urls = emptyContextBodies(
                text,
                EMPTY_SYNC_CONTEXT_OPENING
              ).filter((at) => {
                const id = syncContextIdAt(text, at)

                return id !== undefined && urlStandIns.has(id)
              })

              if (imports.length + urls.length === 0) continue

              const next = new ReplaceSource(asset.source)

              for (const at of imports) next.insert(at, ' return import(req);')

              for (const at of urls) {
                next.insert(
                  at,
                  ` return new URL(req, ${IMPORT_META_URL_RUNTIME});`
                )
              }

              compilation.updateAsset(asset.name, next)
            }
          }
        )
      }
    )
  }
}
