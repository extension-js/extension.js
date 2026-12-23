import {Compilation, type Compiler, WebpackError} from '@rspack/core'
import {isChromiumBasedBrowser} from '../../../lib/constants'
import {parseJsonSafe} from '../../../lib/parse-json-safe'
import type {DevOptions} from '../../../types'
import {readManifestAssetText} from '../manifest-lib/manifest'
import * as messages from '../messages'

interface RefusedShortcut {
  command: string
  platform: string
  value: string
}

// Chromium refuses a key that holds Ctrl and Alt together, since AltGr
// sends both. On macOS "Ctrl" means Command, and MacCtrl is the Ctrl key.
function holdsCtrlAndAlt(value: string, platform: string): boolean {
  const keys = value.split('+').map((key) => key.trim().toLowerCase())
  const ctrl = platform === 'mac' ? 'macctrl' : 'ctrl'

  return keys.includes(ctrl) && keys.includes('alt')
}

export function findRefusedShortcuts(manifest: unknown): RefusedShortcut[] {
  const commands = (manifest as {commands?: unknown} | null | undefined)
    ?.commands
  if (!commands || typeof commands !== 'object') return []

  const refused: RefusedShortcut[] = []

  for (const [command, entry] of Object.entries(commands)) {
    const suggested = (entry as {suggested_key?: unknown} | null)?.suggested_key
    if (!suggested || typeof suggested !== 'object') continue

    for (const [platform, value] of Object.entries(suggested)) {
      if (typeof value === 'string' && holdsCtrlAndAlt(value, platform)) {
        refused.push({command, platform, value})
      }
    }
  }

  return refused
}

export class WarnRefusedShortcuts {
  public static readonly name: string = 'manifest:warn-refused-shortcuts'
  private readonly browser: string
  private reported = new Set<string>()

  constructor(options: {browser: DevOptions['browser']}) {
    this.browser = String(options.browser || 'chrome')
  }

  apply(compiler: Compiler) {
    if (!isChromiumBasedBrowser(this.browser)) return

    compiler.hooks.thisCompilation.tap(
      WarnRefusedShortcuts.name,
      (compilation) => {
        compilation.hooks.processAssets.tap(
          {
            name: WarnRefusedShortcuts.name,
            stage: Compilation.PROCESS_ASSETS_STAGE_REPORT
          },
          () => {
            const shipped = readManifestAssetText(compilation)
            if (!shipped) return

            let manifest: unknown

            try {
              manifest = parseJsonSafe(shipped)
            } catch {
              return
            }

            const refused = findRefusedShortcuts(manifest)
            if (!refused.length) return

            const signature = JSON.stringify(refused)

            if (compiler.options.mode === 'development') {
              if (this.reported.has(signature)) return

              this.reported.add(signature)
            }

            // Pushed only, so the build report prints it once.
            const warn = new WebpackError(
              messages.shortcutsChromiumRefuses(this.browser, refused)
            ) as Error & {file?: string; name?: string}

            warn.name = 'ManifestShortcutWarning'
            warn.file = 'manifest.json'
            compilation.warnings.push(warn)
          }
        )
      }
    )
  }
}
