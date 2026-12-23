// ███████╗██╗  ██╗ █████╗ ██████╗ ███████╗██████╗
// ██╔════╝██║  ██║██╔══██╗██╔══██╗██╔════╝██╔══██╗
// ███████╗███████║███████║██████╔╝█████╗  ██║  ██║
// ╚════██║██╔══██║██╔══██║██╔══██╗██╔══╝  ██║  ██║
// ███████║██║  ██║██║  ██║██║  ██║███████╗██████╔╝
// ╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import type {Compilation, Compiler} from '@rspack/core'

// Emits the files a page or sheet names from the extension root. The HTML
// feature hands its emitter in, so the public copier never imports it.
type RootAbsoluteRefsEmitter = (
  compilation: Compilation,
  context: string,
  publicDir: string,
  publicIsOff?: boolean,
  projectRoot?: string,
  pageSourceOf?: (assetName: string) => string | undefined
) => Promise<void>

const emitterByCompiler = new WeakMap<object, RootAbsoluteRefsEmitter>()

export function emitRootAbsoluteRefsWith(
  compiler: Compiler,
  emitter: RootAbsoluteRefsEmitter
): void {
  emitterByCompiler.set(compiler, emitter)
}

export function rootAbsoluteRefsEmitterFor(
  compiler: Compiler
): RootAbsoluteRefsEmitter | undefined {
  return emitterByCompiler.get(compiler)
}

type AfterRootAbsoluteRefs = () => Promise<void>

const afterByCompilation = new WeakMap<object, AfterRootAbsoluteRefs[]>()

// A script a page names from the root ships here, after the trace has read
// the bundles, so the trace asks to read what this step added.
export function afterRootAbsoluteRefs(
  compilation: Compilation,
  run: AfterRootAbsoluteRefs
): void {
  const waiting = afterByCompilation.get(compilation) ?? []

  waiting.push(run)
  afterByCompilation.set(compilation, waiting)
}

export async function runAfterRootAbsoluteRefs(
  compilation: Compilation
): Promise<void> {
  for (const run of afterByCompilation.get(compilation) ?? []) await run()
}
