import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A worker written for Chrome passes the function to inject under the old
// `function` key.

const tempFolder = trackTempFolders()

async function warningsFor(browser: 'chrome' | 'firefox') {
  const root = tempFolder('extjs-execute-script-function-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'execute-script-function',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'execute-script-function',
      version: '1.0.0',
      permissions: ['scripting', 'activeTab'],
      action: {},
      browser_specific_settings: {gecko: {id: 'inject@example.com'}},
      background: {service_worker: 'bg.js', scripts: ['bg.js']}
    }),
    'bg.js': [
      'chrome.action.onClicked.addListener((tab) => {',
      '  chrome.scripting.executeScript({',
      '    target: {tabId: tab.id},',
      "    function: () => { document.title = 'x' }",
      '  })',
      '})',
      ''
    ].join('\n')
  })

  const summary = await buildProject(root, {browser, mode: 'production'})

  return ((summary.warnings || []) as string[]).filter((text) =>
    text.includes('a key Firefox does not know')
  )
}

describe('scripting.executeScript called with the function key', () => {
  it('warns on a Firefox build, naming the key to use', async () => {
    const said = await warningsFor('firefox')

    expect(said).toHaveLength(1)
    expect(said[0]).toContain('func')
  }, 120_000)

  it('says nothing on a Chrome build', async () => {
    expect(await warningsFor('chrome')).toEqual([])
  }, 120_000)
})
