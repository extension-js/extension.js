import {describe, expect, it} from 'vitest'
import {findRefusedShortcuts} from '../plugin-web-extension/feature-manifest/steps/warn-refused-shortcuts'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// Firefox takes Ctrl+Alt in a suggested key. Chromium refuses the whole
// extension over it, so a build for Chromium says which key it is.

const tempFolder = trackTempFolders()

const files = (commands: Record<string, unknown>) => ({
  'package.json': JSON.stringify({
    private: true,
    name: 'refused-shortcut',
    version: '0.0.0'
  }),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name: 'refused-shortcut',
    version: '1.0.0',
    background: {service_worker: 'bg.js'},
    ...commands
  }),
  'bg.js': 'chrome.commands.onCommand.addListener(() => {})\n'
})

const shortcutWarnings = (summary: {warnings?: string[]}) =>
  (summary.warnings ?? []).filter((warning) =>
    warning.includes('suggests a shortcut')
  )

describe('a suggested shortcut that holds Ctrl and Alt', () => {
  it('finds the pair per system, and Command for Ctrl on macOS', () => {
    expect(
      findRefusedShortcuts({
        commands: {
          save: {suggested_key: {default: 'Ctrl+Alt+S', mac: 'Ctrl+Alt+S'}},
          open: {
            suggested_key: {linux: 'Alt + Ctrl + O', mac: 'MacCtrl+Alt+O'}
          },
          fine: {
            suggested_key: {default: 'Ctrl+Shift+Y', mac: 'Command+Alt+Y'}
          },
          bare: {description: 'no key'}
        }
      })
    ).toEqual([
      {command: 'save', platform: 'default', value: 'Ctrl+Alt+S'},
      {command: 'open', platform: 'linux', value: 'Alt + Ctrl + O'},
      {command: 'open', platform: 'mac', value: 'MacCtrl+Alt+O'}
    ])
  })

  it('warns on a Chromium build and names the command', async () => {
    const root = tempFolder('extjs-refused-shortcut-')

    writeProjectFiles(
      root,
      files({commands: {save: {suggested_key: {default: 'Ctrl+Alt+S'}}}})
    )

    const summary = await buildProject(root, {mode: 'production'})
    const warnings = shortcutWarnings(summary)

    expect(summary.errors_count).toBe(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('commands.save.suggested_key.default')
  }, 120_000)

  it('says nothing on Firefox, or when the key is under a Firefox prefix', async () => {
    const firefox = tempFolder('extjs-refused-shortcut-firefox-')
    const prefixed = tempFolder('extjs-refused-shortcut-prefixed-')

    writeProjectFiles(
      firefox,
      files({commands: {save: {suggested_key: {default: 'Ctrl+Alt+S'}}}})
    )

    writeProjectFiles(
      prefixed,
      files({
        commands: {save: {suggested_key: {default: 'Ctrl+Shift+S'}}},
        'firefox:commands': {save: {suggested_key: {default: 'Ctrl+Alt+S'}}}
      })
    )

    const onFirefox = await buildProject(firefox, {
      mode: 'production',
      browser: 'firefox'
    })
    const onChrome = await buildProject(prefixed, {mode: 'production'})

    expect(shortcutWarnings(onFirefox)).toEqual([])
    expect(shortcutWarnings(onChrome)).toEqual([])
  }, 120_000)
})
