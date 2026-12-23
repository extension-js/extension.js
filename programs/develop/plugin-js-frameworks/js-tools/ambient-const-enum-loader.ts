const AMBIENT_CONST_ENUM_RE =
  /^([ \t]*export[ \t]+)declare([ \t]+const[ \t]+enum[ \t]+[\w$]+[ \t]*\{)/gm

// The word is blanked, never cut, so every position in the file stays.
export function keepExportedAmbientConstEnums(source: string): string {
  if (!source.includes('declare')) return source

  return source.replace(
    AMBIENT_CONST_ENUM_RE,
    (_match, head: string, tail: string) => `${head}       ${tail}`
  )
}

export default function ambientConstEnumLoader(source: string): string {
  return keepExportedAmbientConstEnums(source)
}
