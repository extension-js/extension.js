import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

afterEach(() => {
  vi.restoreAllMocks()
})

// `widget.js` is reached only through a string, so the build compiles it
// after the first scan of the worker, and its sheet is written then too.
function project(background: string) {
  const root = tempFolder('extjs-miss-after-compile-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'miss-after-compile',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'miss-after-compile',
      version: '1.0.0',
      permissions: ['scripting'],
      host_permissions: ['<all_urls>'],
      background: {service_worker: 'background.js'},
      web_accessible_resources: [
        {resources: ['widget.*'], matches: ['<all_urls>']}
      ]
    }),
    'background.js': background,
    'widget.js': "import './styles/widget-part.css'\nconsole.log('widget')\n",
    'styles/widget-part.css': '.widget { color: red; }\n'
  })

  return root
}

async function buildAndRead(root: string) {
  const spies = [
    vi.spyOn(console, 'log').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  ]

  await buildProject(root, {silent: false, mode: 'production'})

  return spies
    .flatMap((spy) => spy.mock.calls)
    .map((call) => call.map(String).join(' '))
    .join('\n')
}

const LOADS_WIDGET = "console.log(chrome.runtime.getURL('widget.js'))\n"

describe('a file that a later compile of the same build writes', () => {
  it('is not reported missing when a script injects it', async () => {
    const root = project(
      `chrome.scripting.insertCSS({target: {tabId: 1}, files: ['widget.css']})\n${LOADS_WIDGET}`
    )
    const output = await buildAndRead(root)

    expect(fs.existsSync(path.join(root, 'dist/chrome/widget.css'))).toBe(true)
    expect(output).not.toContain('NOT FOUND')
  })

  it('is not reported missing when a script fetches it or builds its URL', async () => {
    const root = project(
      `fetch('/widget.css')\nconsole.log(chrome.runtime.getURL('widget.css'))\n${LOADS_WIDGET}`
    )
    const output = await buildAndRead(root)

    expect(fs.existsSync(path.join(root, 'dist/chrome/widget.css'))).toBe(true)
    expect(output).not.toContain('NOT FOUND')
  })

  it('still reports a file no compile writes', async () => {
    const root = project(
      `chrome.scripting.insertCSS({target: {tabId: 1}, files: ['absent.css']})\n${LOADS_WIDGET}`
    )
    const output = await buildAndRead(root)

    expect(output).toContain('NOT FOUND absent.css')
    expect(output).not.toContain('NOT FOUND widget.css')
  })
})
