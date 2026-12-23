import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A page the code opens and the build cannot find needs a place in the
// project, since a page copied from public/ has nothing compiled.
const tempFolder = trackTempFolders()

function project() {
  const root = tempFolder('extjs-missing-page-advice-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'missing-page-advice',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'missing-page-advice',
      version: '1.0.0',
      background: {service_worker: 'background.js'},
      action: {default_title: 'Open'}
    }),
    'background.js':
      "chrome.action.onClicked.addListener(() => {\n  chrome.action.setPopup({popup: 'popup/index.html'})\n  chrome.tabs.create({url: chrome.runtime.getURL('tutorial/index.html')})\n  fetch(chrome.runtime.getURL('data/table.json'))\n})\n"
  })

  return root
}

describe('a file the code names that is not in the output', () => {
  it('sends a page to its path in the project, not to public/', async () => {
    const summary = await buildProject(project(), {mode: 'production'})
    const text = (summary.warnings || []).join('\n\n')

    expect(summary.errors_count).toBe(0)

    for (const page of ['popup/index.html', 'tutorial/index.html']) {
      expect(text).toContain(`Put the page at ${page} in the project`)
      expect(text).not.toContain(`Move the file to ${page} or public/`)
    }

    expect(text).toContain(
      'A page in public/ ships as written, with nothing compiled.'
    )
  }, 180_000)

  it('keeps the move advice for a file that is not a page', async () => {
    const summary = await buildProject(project(), {mode: 'production'})
    const text = (summary.warnings || []).join('\n\n')

    expect(text).toContain('Move the file to data/table.json or public/')
  }, 180_000)
})
