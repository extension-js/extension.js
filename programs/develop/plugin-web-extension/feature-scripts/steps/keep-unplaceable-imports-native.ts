// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance
import {Compilation, type Compiler} from '@rspack/core'

// The opening of the stand-in the bundler writes for an import() it has no
// folder of modules for. Its body only ever throws "Cannot find module".
export const EMPTY_CONTEXT_OPENING =
  'function __rspack_empty_async_context(req) {'

// Where the native call goes in each stand-in of the text, as offsets that
// follow the opening brace.
export function emptyContextBodies(text: string): number[] {
  const at: number[] = []
  let from = text.indexOf(EMPTY_CONTEXT_OPENING)

  while (from !== -1) {
    at.push(from + EMPTY_CONTEXT_OPENING.length)
    from = text.indexOf(EMPTY_CONTEXT_OPENING, at[at.length - 1])
  }

  return at
}

// A package's `import(url)` reaches the bundle as a stand-in that always
// throws. The browser can load that URL, so the stand-in hands it the call.
export class KeepUnplaceableImportsNative {
  public static readonly name: string =
    'scripts:keep-unplaceable-imports-native'

  public apply(compiler: Compiler): void {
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

            for (const asset of compilation.getAssets()) {
              if (!/\.m?js$/i.test(asset.name)) continue

              const text = asset.source.source().toString()
              const bodies = emptyContextBodies(text)

              if (bodies.length === 0) continue

              const next = new ReplaceSource(asset.source)

              for (const at of bodies) next.insert(at, ' return import(req);')

              compilation.updateAsset(asset.name, next)
            }
          }
        )
      }
    )
  }
}
