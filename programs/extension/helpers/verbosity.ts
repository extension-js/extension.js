//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import type {Command} from 'commander'
import {exitWithFailure} from './exit-after-drain'
import * as messages from './messages'
import {
  CODES,
  ENVELOPE,
  fatalLine,
  parseVerbosity,
  setVerbosity,
  VERBOSITY_LEVELS,
  type Verbosity
} from './messaging'
import type {reportCommandFailureNow} from './telemetry-cli'

export const VERBOSITY_FLAG = `--verbosity <${VERBOSITY_LEVELS.join('|')}>`

export const VERBOSITY_HELP =
  'how much the command prints. `silent` keeps only the message of a failure that ends the run, so a compile error a dev session survives shows from `error` up. `error` adds errors, `warn` adds warnings and `debug` adds maintainer diagnostics. Machine output is never filtered. Defaults to `info`'

type Asked = {flag: string; level: Verbosity}

// Every flag of the run that names a level. --silent and --debug predate
// --verbosity and stay as its spellings of two of the levels.
function levelsAsked(opts: Record<string, unknown>): Asked[] | string {
  const asked: Asked[] = []

  if (opts.verbosity !== undefined) {
    const level = parseVerbosity(opts.verbosity)

    if (!level) {
      return messages.invalidChoiceValue(
        '--verbosity',
        String(opts.verbosity),
        [...VERBOSITY_LEVELS]
      )
    }

    asked.push({flag: '--verbosity', level})
  }

  if (opts.silent === true) asked.push({flag: '--silent', level: 'silent'})
  if (opts.debug === true) asked.push({flag: '--debug', level: 'debug'})

  if (opts.authorMode === true) {
    asked.push({flag: '--author-mode', level: 'debug'})
  }

  const other = asked.find((entry) => entry.level !== asked[0].level)

  if (other) {
    return messages.conflictingVerbosityFlags(
      asked[0].flag,
      asked[0].level,
      other.flag,
      other.level
    )
  }

  return asked
}

// A caller that asked for frames gets the refusal as one, in every format a
// command can frame: json everywhere and ndjson where records stream.
const FRAMED_OUTPUTS = ['json', 'ndjson']

function framed(output: unknown): boolean {
  return FRAMED_OUTPUTS.includes(
    String(output ?? '')
      .trim()
      .toLowerCase()
  )
}

// The preAction hook of every command that takes --verbosity. It runs before
// the action so the first line the command prints already obeys the level.
export function applyVerbosity({
  reportFailure
}: {
  reportFailure?: typeof reportCommandFailureNow
} = {}): (command: Command, actionCommand: Command) => void {
  return (_command, actionCommand) => {
    const opts = actionCommand.opts()
    const asked = levelsAsked(opts)

    if (typeof asked === 'string') {
      if (framed(opts.output)) {
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify(
            ENVELOPE.fail(actionCommand.name(), 'usage', {
              code: CODES.E_INVALID_OPTION,
              message: asked
            })
          )
        )
      } else {
        fatalLine(messages.usageRefusal(asked))
      }

      exitWithFailure(CODES.E_INVALID_OPTION, 1, reportFailure)

      return
    }

    if (asked.length === 0) return

    const level = asked[0].level
    const has = (long: string) =>
      actionCommand.options.some((option) => option.long === long)

    setVerbosity(level)

    // The actions still read the two older options, so the level sets them.
    if (level === 'debug' && has('--debug')) {
      actionCommand.setOptionValue('debug', true)
    }

    if (level === 'silent' && has('--silent')) {
      actionCommand.setOptionValue('silent', true)
    }
  }
}
