import {type Compilation, type Compiler, WebpackError} from '@rspack/core'
import {isGeckoBasedBrowser} from '../../../lib/constants'
import {
  type EmittedCompilation,
  readEmittedScripts
} from '../../../lib/emitted-evidence'
import type {DevOptions} from '../../../types'
import * as messages from '../messages'
import {callArgumentsAt} from './warn-gecko-unsupported-apis'

const EXECUTE_SCRIPT = /\bscripting\s*\??\.\s*executeScript\s*\(/g
const FUNCTION_KEY = /(?:^\s*\{|,)\s*(?:function|["']function["'])\s*:/

// Chrome still takes the old `function` key. Firefox knows `func` alone and
// rejects the whole call, so the build names each script that passes it.
export function usesExecuteScriptFunctionKey(text: string): boolean {
  if (!text.includes('executeScript')) return false

  for (const match of text.matchAll(EXECUTE_SCRIPT)) {
    const args = callArgumentsAt(text, match.index + match[0].length - 1)

    if (args?.[0] && FUNCTION_KEY.test(args[0])) return true
  }

  return false
}

export function reportGeckoExecuteScriptFunctionKey(
  compilation: Compilation,
  compiler: Compiler,
  browser: DevOptions['browser']
) {
  if (!isGeckoBasedBrowser(String(browser))) return
  if (compiler.options.mode !== 'production') return

  try {
    const scripts = readEmittedScripts(
      compilation as unknown as EmittedCompilation
    )

    // A worker and its event page twin hold the same code, said once.
    const said = new Set<string>()

    for (const [file, text] of scripts) {
      if (said.has(text) || !usesExecuteScriptFunctionKey(text)) continue

      said.add(text)

      const warn = new WebpackError(
        messages.geckoExecuteScriptFunctionKey(file)
      ) as Error & {file?: string; name?: string}

      warn.name = 'GeckoExecuteScriptFunctionKey'
      warn.file = file
      compilation.warnings.push(warn)
    }
  } catch {
    // Diagnostics only, never fail the compile over the scan
  }
}
