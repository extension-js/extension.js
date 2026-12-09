// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

export interface ConfigPreferencesRecord {
  names: string[]
  result:
    | 'written'
    | 'already-set'
    | 'skipped-existing-profile'
    | 'write-failed'
  // The file inside the profile that holds them, or would have.
  file: string
  error?: string
}

// The dev command merges its own appearance defaults into the config's
// preferences, and marks the names the config set under this key.
const CONFIG_PREFERENCE_NAMES = Symbol.for('extension-js.configPreferenceNames')

export function configSetPreferenceNames(preferences: unknown): string[] {
  if (!isPlainObject(preferences)) return []

  const marked = (preferences as Record<symbol, unknown>)[
    CONFIG_PREFERENCE_NAMES
  ]

  return Array.isArray(marked)
    ? marked.filter((name): name is string => typeof name === 'string')
    : Object.keys(preferences)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Chromium nests preferences, so each one is the path to a leaf.
export function preferenceLeafPaths(
  preferences: unknown,
  prefix: string[] = []
): string[][] {
  if (!isPlainObject(preferences)) return []

  const keys =
    prefix.length === 0
      ? configSetPreferenceNames(preferences)
      : Object.keys(preferences)

  return keys.flatMap((key) => {
    const value = preferences[key]
    const here = [...prefix, key]

    return isPlainObject(value) && Object.keys(value).length > 0
      ? preferenceLeafPaths(value, here)
      : [here]
  })
}

export function readPreferenceLeaf(preferences: unknown, leaf: string[]) {
  let current: unknown = preferences

  for (const key of leaf) {
    if (!isPlainObject(current)) return undefined

    current = current[key]
  }

  return current
}

export function holdsEveryPreference(
  existing: unknown,
  wanted: unknown,
  leaves: string[][]
) {
  return leaves.every(
    (leaf) =>
      JSON.stringify(readPreferenceLeaf(existing, leaf)) ===
      JSON.stringify(readPreferenceLeaf(wanted, leaf))
  )
}

export function configPreferencesNeedWarning(
  record: ConfigPreferencesRecord | undefined
): record is ConfigPreferencesRecord {
  return (
    record?.result === 'skipped-existing-profile' ||
    record?.result === 'write-failed'
  )
}
