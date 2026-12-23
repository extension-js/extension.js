import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

const PACKAGE = JSON.stringify({private: true, name: 'named', version: '0.0.0'})

function project(files: Record<string, string>) {
  const root = tempFolder('extjs-warning-source-')

  writeProjectFiles(root, {'package.json': PACKAGE, ...files})

  return root
}

async function warningsOf(root: string, browser: 'chrome' | 'firefox') {
  const summary = await buildProject(root, {
    browser,
    mode: 'production',
    addonLint: false
  })

  expect(summary.errors_count).toBe(0)

  return summary.warnings || []
}

describe('a warning about a call names the file the author wrote', () => {
  it('names the page script source, not the script the build emitted', async () => {
    const root = project({
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'named',
        version: '1.0.0',
        permissions: ['offscreen'],
        background: {service_worker: 'src/background.ts'}
      }),
      'src/background.ts':
        'chrome.offscreen.createDocument({\n' +
        "  url: 'offscreen.html',\n" +
        "  reasons: ['WORKERS' as chrome.offscreen.Reason],\n" +
        "  justification: 'reads text'\n" +
        '})\n',
      'offscreen.html':
        '<!doctype html><html><body><script src="./src/offscreen/index.ts"></script></body></html>\n',
      'src/offscreen/index.ts':
        "const worker = new Worker(chrome.runtime.getURL('vendor/reader/worker.min.js'))\n" +
        'console.log(worker)\n'
    })

    const missing = (await warningsOf(root, 'chrome')).filter((warning) =>
      warning.includes('vendor/reader/worker.min.js')
    )

    expect(missing).toHaveLength(1)
    expect(missing[0]).toContain(
      "src/offscreen/index.ts references 'vendor/reader/worker.min.js'"
    )

    expect(missing[0]).not.toContain('offscreen.js references')
  }, 180_000)

  it('reports a call once when its source ships in several scripts', async () => {
    const page = (script: string) =>
      `<!doctype html><html><body><script type="module" src="${script}"></script></body></html>\n`
    const user = (from: string, id: number) =>
      `import {NAME, ungroupOneTab} from '${from}'\n` +
      'document.title = NAME\n' +
      `document.body.onclick = () => ungroupOneTab(${id})\n`

    const root = project({
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'named',
        version: '1.0.0',
        permissions: ['tabs'],
        browser_specific_settings: {gecko: {id: 'named@example.com'}},
        background: {service_worker: 'src/background/background.ts'},
        action: {default_popup: 'src/action.html'},
        options_ui: {page: 'src/options/options.html'}
      }),
      'src/background/background.ts':
        "export const NAME = 'named'\n" +
        'export function ungroupOneTab(tabId: number) {\n' +
        '  chrome.tabs.ungroup(tabId, () => {})\n' +
        '}\n' +
        'chrome.tabs.onCreated.addListener((tab) => ungroupOneTab(tab.id!))\n',
      'src/action.html': page('./Action.ts'),
      'src/Action.ts': user('./background/background', 1),
      'src/options/options.html': page('./index.ts'),
      'src/options/index.ts': user('../background/background', 2)
    })

    const callbacks = (await warningsOf(root, 'firefox')).filter((warning) =>
      warning.includes('passes a callback to chrome.tabs.ungroup')
    )

    expect(callbacks).toHaveLength(1)
    // The file is named with the separator of the machine that builds.
    expect(callbacks[0].replace(/\\/g, '/')).toContain(
      'src/background/background.ts passes'
    )
  }, 180_000)
})
