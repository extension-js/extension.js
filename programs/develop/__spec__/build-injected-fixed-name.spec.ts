import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {extractComputedFolderFileTails} from '../plugin-web-extension/feature-scripts/steps/trace-runtime-loaded-files'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A worker that injects `${tool}/content-script.js` names one file in each
// tool folder, so each of them ships the way a file named whole does.

const tempFolder = trackTempFolders()

// The text of a template literal whose folder is computed.
const computed = (tail: string) => ['`$', '{tool}/', tail, '`'].join('')

function project(background: string) {
  const root = tempFolder('extjs-injected-fixed-name-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'injected-fixed-name',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'injected-fixed-name',
      version: '1.0.0',
      background: {service_worker: 'background.js'},
      permissions: ['scripting', 'activeTab']
    }),
    'background.js': background,
    'json-format/content-script.js': 'console.log("JSON-FORMAT")\n',
    'json-format/content-script.css': '.json-format{color:red}\n',
    'json-format/other.js': 'console.log("OTHER")\n',
    'page-timing/content-script.js': 'console.log("PAGE-TIMING")\n',
    'plain/readme.txt': 'no script here\n'
  })

  return root
}

const shipped = (root: string) =>
  ['json-format', 'page-timing', 'plain'].flatMap((folder) => {
    const dir = path.join(root, 'dist', 'chrome', folder)

    return fs.existsSync(dir)
      ? fs.readdirSync(dir).map((file) => `${folder}/${file}`)
      : []
  })

describe('files injected by a computed folder and a fixed name', () => {
  it('reads the fixed name from a template and from a joined string', () => {
    expect(
      extractComputedFolderFileTails(
        [
          `files.push(${computed('content-script.js')})`,
          'inject({files: [tool + "/content-script.css"]})',
          `fetch(${computed('data.json')})`,
          `load(${computed('deep/er/file.js')})`,
          `// ${computed('commented.js')}`
        ].join('\n')
      )
    ).toEqual(['content-script.js', 'content-script.css'])
  })

  it('ships the file of every folder that holds one', async () => {
    const root = project(
      [
        'chrome.runtime.onMessage.addListener((tool, sender) => {',
        '  const files = []',
        `  files.push(${computed('content-script.js')})`,
        `  chrome.scripting.insertCSS({target: {tabId: sender.tab.id}, files: [${computed('content-script.css')}]})`,
        '  chrome.scripting.executeScript({target: {tabId: sender.tab.id}, files})',
        '})',
        ''
      ].join('\n')
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(shipped(root).sort()).toEqual([
      'json-format/content-script.css',
      'json-format/content-script.js',
      'page-timing/content-script.js'
    ])

    expect(
      fs.readFileSync(
        path.join(root, 'dist/chrome/page-timing/content-script.js'),
        'utf8'
      )
    ).toContain('PAGE-TIMING')
  }, 120_000)

  it('ships none of them for a project that injects no file', async () => {
    const root = project(
      `const name = (tool) => ${computed('content-script.js')}\nconsole.log(name("x"))\n`
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(shipped(root)).toEqual([])
  }, 120_000)
})
