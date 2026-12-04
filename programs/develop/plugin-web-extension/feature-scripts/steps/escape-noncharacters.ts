// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {Compilation, type Compiler, sources} from '@rspack/core'

const SCRIPT_ASSET = /\.[cm]?js$/i
const SHEET_ASSET = /\.css$/i

// Chrome refuses a content script or its sheet over a raw Unicode noncharacter,
// U+FDD0 to U+FDEF or the last two code points of a plane, and with it the extension.
const NONCHARACTER =
  /[\uFDD0-\uFDEF\uFFFE\uFFFF]|[\uD83F\uD87F\uD8BF\uD8FF\uD93F\uD97F\uD9BF\uD9FF\uDA3F\uDA7F\uDABF\uDAFF\uDB3F\uDB7F\uDBBF\uDBFF][\uDFFE\uDFFF]/g

type NoncharacterSyntax = 'script' | 'sheet'

interface NoncharacterEscape {
  start: number
  end: number
  text: string
}

function scriptEscape(characters: string): string {
  let escaped = ''

  for (let index = 0; index < characters.length; index++) {
    const unit = characters.charCodeAt(index).toString(16).toUpperCase()
    escaped += `\\u${unit.padStart(4, '0')}`
  }

  return escaped
}

// The space ends the escape, so a hex digit that follows stays its own character.
function sheetEscape(characters: string): string {
  return `\\${Number(characters.codePointAt(0)).toString(16).toUpperCase()} `
}

// Where each raw noncharacter sits and the escape that names the same
// character in a string, a template, a regular expression or a sheet.
export function findNoncharacters(
  source: string,
  syntax: NoncharacterSyntax = 'script'
): NoncharacterEscape[] {
  const found: NoncharacterEscape[] = []

  for (const match of source.matchAll(NONCHARACTER)) {
    const at = match.index
    let backslashes = 0

    while (source.charCodeAt(at - backslashes - 1) === 0x5c) backslashes++

    // An odd run of backslashes ends in one that escapes the character
    // itself, so the escape takes its place instead of following it.
    const start = backslashes % 2 === 1 ? at - 1 : at

    found.push({
      start,
      end: at + match[0].length,
      text: syntax === 'sheet' ? sheetEscape(match[0]) : scriptEscape(match[0])
    })
  }

  return found
}

// Runs twice: once ahead of the source maps so they describe the escaped
// text, and once after the last step that can add or rewrite a file.
export class EscapeNoncharacters {
  apply(compiler: Compiler): void {
    compiler.hooks.thisCompilation.tap(
      'scripts:escape-noncharacters',
      (compilation) => {
        const escapeEveryFile = () => {
          const assets =
            typeof compilation.getAssets === 'function'
              ? compilation.getAssets()
              : []

          for (const asset of assets) {
            const name = asset?.name || ''
            const syntax = SCRIPT_ASSET.test(name)
              ? 'script'
              : SHEET_ASSET.test(name)
                ? 'sheet'
                : undefined

            if (!syntax) continue

            let source = ''

            try {
              source = asset.source?.source?.().toString() || ''
            } catch {
              continue
            }

            const found = findNoncharacters(source, syntax)
            if (found.length === 0) continue

            const escaped = new sources.ReplaceSource(asset.source)

            for (const {start, end, text} of found) {
              escaped.replace(start, end - 1, text)
            }

            compilation.updateAsset(name, escaped)
          }
        }

        compilation.hooks.processAssets.tap(
          {
            name: 'scripts:escape-noncharacters',
            stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE + 3
          },
          escapeEveryFile
        )

        compilation.hooks.processAssets.tap(
          {
            name: 'scripts:escape-noncharacters',
            stage: Compilation.PROCESS_ASSETS_STAGE_REPORT + 790
          },
          escapeEveryFile
        )
      }
    )
  }
}
