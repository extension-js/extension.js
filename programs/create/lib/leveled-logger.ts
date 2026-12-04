//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import type {CreateLogger} from '../module'
import {prints} from './messaging'

type WarningLogger = CreateLogger & {
  warn?: (...args: unknown[]) => void
}

// The injected logger has one sink for progress and one for failures, so the
// level is checked in front of it and the host keeps both of its sinks.
export function leveledLogger(logger: CreateLogger): CreateLogger {
  const leveled: WarningLogger = {
    log: (...args) => {
      if (prints('info')) logger.log(...args)
    },
    warn: (...args) => {
      if (prints('warn')) logger.log(...args)
    },
    error: (...args) => {
      if (prints('error')) logger.error(...args)
    }
  }

  return leveled
}

// A warning leaves through the progress sink, as it did before levels, and
// stays when the level drops the progress lines around it.
export function logWarning(logger: CreateLogger, ...args: unknown[]): void {
  const warn = (logger as WarningLogger).warn

  if (warn) warn(...args)
  else logger.log(...args)
}
