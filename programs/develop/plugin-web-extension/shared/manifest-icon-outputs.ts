import * as path from 'node:path'

type IconOutputs = () => ReadonlyMap<string, string>

const iconOutputsByCompilation = new WeakMap<object, IconOutputs>()

// The icons step ships each manifest icon at a fixed name. It tells the
// compile early, so a step that runs before it can point at that one copy.
export function noteManifestIconOutputs(
  compilation: object,
  outputs: IconOutputs
) {
  iconOutputsByCompilation.set(compilation, outputs)
}

export function manifestIconOutputOf(
  compilation: object | undefined,
  absolutePath: string
): string | undefined {
  if (!compilation) return undefined

  return iconOutputsByCompilation
    .get(compilation)?.()
    .get(path.resolve(absolutePath))
}
