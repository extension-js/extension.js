// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {codedError} from './coded-error'
import * as messages from './messages'
import {CODES, holdVerbosity, parseVerbosity} from './messaging'

// The level a commands block asks for, held until the caller releases it. A
// level asked for by flag still wins, since the level source reads it first.
export function holdConfigVerbosity(
  command: string,
  layer: unknown
): (() => void) | undefined {
  const value = (layer as {verbosity?: unknown} | null | undefined)?.verbosity
  if (value === undefined || value === null) return undefined

  const level = parseVerbosity(value)

  if (!level) {
    throw codedError(
      CODES.E_INVALID_OPTION,
      messages.invalidConfigVerbosity(command, String(value))
    )
  }

  return holdVerbosity(level)
}
