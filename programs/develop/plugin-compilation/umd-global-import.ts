import * as fs from 'node:fs'
import * as path from 'node:path'

export const UMD_GLOBAL_QUERY = '__extensionjs_umd_global__'

const BARE_IMPORT =
  /(^|[;\n])([ \t]*import[ \t]*)(['"])(\.{1,2}\/[^'"\n?#]+\.[cm]?js)\3/g
const HEAD_BYTES = 4096

// The wrapper of a universal module: it asks which module system is there
// and falls back to a global. Nothing in it is an import or an export.
function isUmdShaped(text: string): boolean {
  const head = text.slice(0, HEAD_BYTES)

  return (
    /typeof exports/.test(head) &&
    /typeof module|typeof define/.test(head) &&
    !/^\s*(?:import|export)\s/m.test(head)
  )
}

function readHead(file: string): string | undefined {
  try {
    const handle = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(HEAD_BYTES)

    try {
      return buffer.toString(
        'utf8',
        0,
        fs.readSync(handle, buffer, 0, HEAD_BYTES, 0)
      )
    } finally {
      fs.closeSync(handle)
    }
  } catch {
    return undefined
  }
}

// An import that binds nothing reads the library through its global, so
// the file is marked to run with no module system in reach.
export function markUmdGlobalImports(
  source: string,
  resourcePath: string,
  onFile: (file: string) => void = () => {}
): string {
  if (!source.includes('import')) return source

  return source.replace(
    BARE_IMPORT,
    (
      whole,
      before: string,
      keyword: string,
      quote: string,
      request: string
    ) => {
      const escaped = request.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

      // The same file bound to a name elsewhere is read as a module.
      if (new RegExp(`from\\s*['"]${escaped}['"]`).test(source)) return whole

      const file = path.resolve(path.dirname(resourcePath), request)
      const head = readHead(file)
      if (head === undefined || !isUmdShaped(head)) return whole

      onFile(file)

      return `${before}${keyword}${quote}${request}?${UMD_GLOBAL_QUERY}${quote}`
    }
  )
}
