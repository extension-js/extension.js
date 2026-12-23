const NODE_NAMES = ['__filename', '__dirname'] as const

const writes = (name: string) => new RegExp(`(?<![.\\w$])${name}\\s*=(?!=)`)
// Declared on the same line as its keyword, or listed as a parameter.
const declares = (name: string) =>
  new RegExp(
    `(?:\\b(?:var|let|const|class|import)\\b[^;\\n]*|[(,]\\s*)(?<![.\\w$])${name}\\b`
  )

// A script that writes __filename means a name of its own. The bundler
// swaps the name for a string, so the file declares it and keeps the name.
export function declareWrittenNodeNames(source: string): string {
  if (!source.includes('__')) return source

  const written = NODE_NAMES.filter(
    (name) => writes(name).test(source) && !declares(name).test(source)
  )
  if (written.length === 0) return source

  return `${source}\nvar ${written.join(', ')};\n`
}

export default function writtenNodeNameLoader(source: string): string {
  return declareWrittenNodeNames(source)
}
