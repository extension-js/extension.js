import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b\[[0-9;]*m/g, '')
}

function project(literal: string, sources: Record<string, string>) {
  const root = tempFolder('extjs-injected-advice-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'fill',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'fill',
      version: '1.0.0',
      permissions: ['scripting', 'activeTab'],
      action: {default_popup: 'src/popup/popup.html'}
    }),
    'src/popup/popup.html':
      '<!doctype html><html><body><script type="module" src="./popup.ts"></script></body></html>\n',
    'src/popup/popup.ts':
      'document.body.onclick = async () => {\n' +
      '  const [tab] = await chrome.tabs.query({active: true, currentWindow: true})\n' +
      '  await chrome.scripting.executeScript({\n' +
      '    target: {tabId: tab.id!},\n' +
      `    files: ['${literal}']\n` +
      '  })\n' +
      '}\n',
    ...sources
  })

  return root
}

async function injectionWarnings(root: string) {
  const summary = await buildProject(root, {mode: 'production'})

  expect(summary.errors_count).toBe(0)

  return (summary.warnings || [])
    .map(stripAnsi)
    .filter((warning) => warning.includes('via executeScript/insertCSS'))
}

const FILL = "document.body.dataset.filled = 'yes'\n"

describe('the advice for an injected script whose source sits elsewhere', () => {
  it('names the source and a place the build compiles it from', async () => {
    const root = project('contentScript.js', {
      'src/fill/contentScript.ts': FILL
    })
    const [warning, ...rest] = await injectionWarnings(root)

    expect(rest).toEqual([])
    expect(warning).toContain('NOT FOUND contentScript.js')
    expect(warning).toContain(
      'Found src/fill/contentScript.ts, which the build compiles to contentScript.js only from the path the code names.'
    )

    expect(warning).toContain('Move it to contentScript.ts, or change the path')
    // Raw TypeScript in public/ would ship as it is and never run.
    expect(warning).not.toContain('public/')
  }, 180_000)

  it('keeps the plain advice when no source or more than one could be meant', async () => {
    const cases: Array<Record<string, string>> = [
      {},
      {'src/a/contentScript.ts': FILL, 'src/b/contentScript.tsx': FILL}
    ]

    for (const sources of cases) {
      const [warning] = await injectionWarnings(
        project('contentScript.js', sources)
      )

      expect(warning).toContain(
        'Move the file to contentScript.js or public/ so it ships with the extension.'
      )

      expect(warning).not.toContain('Found ')
    }
  }, 180_000)

  it('builds with no warning once the call names the source folder', async () => {
    const root = project('src/fill/contentScript.js', {
      'src/fill/contentScript.ts': FILL
    })

    expect(await injectionWarnings(root)).toEqual([])
  }, 180_000)
})
