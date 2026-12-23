import {markUmdGlobalImports, UMD_GLOBAL_QUERY} from './umd-global-import'

interface LoaderContext {
  resourcePath: string
  resourceQuery?: string
  addDependency(file: string): void
}

export default function umdGlobalImportLoader(
  this: LoaderContext,
  source: string
): string {
  // The marked file itself: `this` at its top is the global object, as in a
  // script tag, which is where its wrapper hangs the library.
  if (this.resourceQuery?.includes(UMD_GLOBAL_QUERY)) {
    return `;(function () {\n${source}\n}).call(typeof globalThis !== 'undefined' ? globalThis : self);\n`
  }

  return markUmdGlobalImports(source, this.resourcePath, (file) =>
    this.addDependency(file)
  )
}
