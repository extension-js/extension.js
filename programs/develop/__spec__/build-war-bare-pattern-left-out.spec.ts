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

function project(resources: string[]) {
  const root = tempFolder('extjs-war-bare-pattern-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'war-bare-pattern',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'war-bare-pattern',
      version: '1.0.0',
      icons: {16: 'images/icon.png'},
      background: {service_worker: 'background.js'},
      web_accessible_resources: [{resources, matches: ['<all_urls>']}]
    }),
    'background.js':
      "import './lib.js'\nconsole.log(chrome.runtime.getURL('/player/video.css'))\n",
    'lib.js': "console.log('lib')\n",
    'images/icon.png': 'icon',
    'player/video.css': '.player { color: red; }\n',
    'player/video.js': "console.log('player')\n"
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

describe('a web_accessible_resources pattern with no folder', () => {
  it('names the one file beside the manifest that the build left out', async () => {
    const root = project(['*'])
    const output = await buildAndRead(root)

    expect(fs.existsSync(path.join(root, 'dist/chrome/player/video.js'))).toBe(
      false
    )

    expect(output).toContain('NOT SHIPPED player/video.js')
    expect(output).toContain('player/*')
    // What the build bundled, copied or traced is in the package already.
    expect(output).not.toContain('NOT SHIPPED lib.js')
    expect(output).not.toContain('NOT SHIPPED background.js')
    expect(output).not.toContain('NOT SHIPPED images/icon.png')
    expect(output).not.toContain('NOT SHIPPED player/video.css')
  })

  it('says nothing once the folder is named and its files ship', async () => {
    const root = project(['*', 'player/*'])
    const output = await buildAndRead(root)

    expect(fs.existsSync(path.join(root, 'dist/chrome/player/video.js'))).toBe(
      true
    )

    expect(output).not.toContain('NOT SHIPPED')
  })
})
