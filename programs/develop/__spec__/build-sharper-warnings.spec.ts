import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A project copied from a template still has its placeholder key, a stray
// brace in a stylesheet, and an injection that names the output folder.

const tempFolder = trackTempFolders()

describe('warnings that name the exact place and a fix that can be made', () => {
  it('names the placeholder fields, the CSS line, and no move into dist/', async () => {
    const root = tempFolder('extjs-sharper-warnings-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'sharper-warnings',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'sharper-warnings',
        version: '1.0.0',
        key: 'YOUR_EXTENSION_PUBLIC_KEY',
        update_url: 'process.env.update_url',
        permissions: ['scripting', 'activeTab'],
        action: {},
        background: {service_worker: 'bg.js'},
        content_scripts: [
          {matches: ['https://example.com/*'], css: ['content.css']}
        ]
      }),
      'bg.js': [
        'chrome.action.onClicked.addListener((tab) => {',
        "  chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['dist/content.js']})",
        '})',
        ''
      ].join('\n'),
      'content.css': 'a { color: red }\nb { color: blue }\n}\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const warnings = (summary.warnings || []) as string[]
    const about = (text: string) =>
      warnings.filter((warning) => warning.includes(text))

    expect(summary.errors_count).toBe(0)
    expect(about('not a value the browser can use')).toHaveLength(2)
    expect(about("doesn't parse")[0]).toContain('content.css:3:1')
    expect(about('via executeScript/insertCSS')[0]).toContain(
      'is the folder this build writes'
    )

    expect(about('via executeScript/insertCSS')[0]).not.toContain(
      'Move the file to'
    )
  }, 120_000)
})
