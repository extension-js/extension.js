//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

type OptionKind =
  | 'string'
  | 'boolean'
  | 'string[]'
  | 'object[]'
  | 'path-or-false'

const CHECKS: Record<OptionKind, (value: unknown) => boolean> = {
  string: (value) => typeof value === 'string',
  boolean: (value) => typeof value === 'boolean',
  'string[]': (value) =>
    Array.isArray(value) && value.every((item) => typeof item === 'string'),
  'object[]': (value) =>
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === 'object' && item !== null && !Array.isArray(item)
    ),
  'path-or-false': (value) => value === false || typeof value === 'string'
}

const EXPECTED: Record<OptionKind, string> = {
  string: 'a string',
  boolean: 'a boolean',
  'string[]': 'an array of strings',
  'object[]': 'an array of objects',
  'path-or-false': 'a string or false'
}

// Checks the options one of our own rules hands one of our own loaders. An
// option left out is fine, one of the wrong kind names itself and the loader.
export function checkLoaderOptions(
  loader: string,
  options: object,
  kinds: Record<string, OptionKind>,
  {allowUnknown = false}: {allowUnknown?: boolean} = {}
): void {
  for (const [name, value] of Object.entries(options)) {
    const kind = kinds[name]

    if (!kind) {
      if (allowUnknown) continue

      throw new TypeError(`${loader} has no option named "${name}".`)
    }

    if (value !== undefined && !CHECKS[kind](value)) {
      throw new TypeError(`${loader} needs "${name}" to be ${EXPECTED[kind]}.`)
    }
  }
}
