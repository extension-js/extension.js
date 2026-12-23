//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import colors from 'pintor'
import {type WithheldKind, withheldFileLines} from '../withheld-file'

// The same path from the project root names a real file, so the reference
// is misplaced and not dead. The reader gets both paths and the fix.
export interface MisplacedCssRef {
  lookedAt: string
  foundAt: string
  rewritten: string
}

// Under strict refs the reader already set the variable the hint names.
export function deadCssUrlRef(
  issuerPath: string,
  request: string,
  strict = false,
  misplaced?: MisplacedCssRef
) {
  const strictHint = strict
    ? []
    : [
        `Set ${colors.blue('EXTENSION_STRICT_REFS=true')} to make this a build error.`
      ]

  if (misplaced) {
    return [
      `A ${colors.blue(`url(${request})`)} reference points to ${colors.underline(misplaced.lookedAt)}, and no file is there.`,
      `${colors.gray('PATH')} ${colors.underline(issuerPath)}`,
      `${colors.gray('NOT FOUND')} ${colors.underline(misplaced.lookedAt)}`,
      `${colors.gray('FOUND')} ${colors.underline(misplaced.foundAt)}`,
      `A url() path is read from the folder of the stylesheet that holds it. Write it as ${colors.blue(`url(${misplaced.rewritten})`)} to load that file.`,
      ...strictHint
    ].join('\n')
  }

  return [
    `A ${colors.blue(`url(${request})`)} reference points to a file that exists nowhere in the project.`,
    `${colors.gray('PATH')} ${colors.underline(issuerPath)}`,
    `${colors.gray('NOT FOUND')} ${colors.underline(request)}`,
    `Chrome applies the rest of the stylesheet and 404s this reference silently, so it's likely dead code.`,
    ...strictHint
  ].join('\n')
}

// A file that is there and stays out, by a url() or an @import alike. Under
// strict refs the reader already set the variable the hint names.
export function withheldCssRef(
  issuerPath: string,
  request: string,
  kind: WithheldKind,
  strict = false,
  writtenIn?: string
) {
  return [
    ...withheldFileLines(request, kind, {
      check: `Check the ${colors.blue('url()')} or ${colors.blue('@import')} that names it in this stylesheet.`,
      holds: 'contents'
    }),
    `${colors.gray('PATH')} ${colors.underline(issuerPath)}`,
    ...(writtenIn && writtenIn !== issuerPath
      ? [`${colors.gray('WRITTEN IN')} ${colors.underline(writtenIn)}`]
      : []),
    // No word here may be one the summary files a warning under.
    'The rest of the stylesheet ships, and this reference loads nothing.',
    ...(strict
      ? []
      : [
          `Set ${colors.blue('EXTENSION_STRICT_REFS=true')} to make this a build error.`
        ])
  ].join('\n')
}
