// ███████╗██╗  ██╗ █████╗ ██████╗ ███████╗██████╗
// ██╔════╝██║  ██║██╔══██╗██╔══██╗██╔════╝██╔══██╗
// ███████╗███████║███████║██████╔╝█████╗  ██║  ██║
// ╚════██║██╔══██║██╔══██║██╔══██╗██╔══╝  ██║  ██║
// ███████║██║  ██║██║  ██║██║  ██║███████╗██████╔╝
// ╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

export const GECKO_IMPORT_SCRIPTS_SHIM = 'background/import-scripts.js'

// The scripts step learns which files the worker loads with importScripts,
// and the manifest step lists them, so the answer rides on the compilation.
const WORKER_IMPORTS = new WeakMap<object, string[]>()

export function setWorkerImports(compilation: object, files: string[]) {
  WORKER_IMPORTS.set(compilation, files)
}

export function workerImportsOf(compilation: object): string[] {
  return WORKER_IMPORTS.get(compilation) || []
}

// A Firefox background page has no importScripts. The files it names are in
// background.scripts already, so a call for one of them has nothing to do.
export function geckoImportScriptsShim(files: string[]): string {
  return [
    ';(function () {',
    `  var listed = ${JSON.stringify(files.map((file) => `/${file}`))};`,
    '  var base = document.currentScript && document.currentScript.src;',
    '  globalThis.importScripts = function () {',
    '    for (var i = 0; i < arguments.length; i++) {',
    '      var asked = new URL(String(arguments[i]), base).pathname;',
    '      if (listed.indexOf(asked) === -1) {',
    '        throw new Error(',
    "          'importScripts(' + JSON.stringify(String(arguments[i])) + ') ' +",
    "          'names a file this Firefox build did not list under background.scripts. ' +",
    "          'Firefox background pages have no importScripts, so name the file with a string literal.'",
    '        );',
    '      }',
    '    }',
    '  };',
    '})();',
    ''
  ].join('\n')
}

// Firefox runs background.scripts in order, so a file loads ahead of the one
// that imports it, and the stand-in for importScripts loads ahead of all.
export function listWorkerImportsInGeckoScripts<
  T extends {background?: unknown}
>(manifest: T, files: string[]): T {
  const background = manifest.background as {scripts?: unknown} | undefined
  const scripts = background?.scripts

  if (files.length === 0 || !Array.isArray(scripts)) return manifest

  const entries = scripts.filter((script) => !files.includes(String(script)))

  return {
    ...manifest,
    background: {
      ...background,
      scripts: [GECKO_IMPORT_SCRIPTS_SHIM, ...files, ...entries]
    }
  }
}
