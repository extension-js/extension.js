import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A project whose old bundler compiled its page templates names the
// template itself as the options page.

const tempFolder = trackTempFolders()

describe('a manifest page that is a template file', () => {
  it('says the page is no HTML file, and nothing for a real one', async () => {
    const root = tempFolder('extjs-manifest-page-template-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'manifest-page-template',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'manifest-page-template',
        version: '1.0.0',
        options_ui: {page: 'views/options.pug'},
        action: {default_popup: 'popup.html'}
      }),
      'views/options.pug': 'doctype html\nhtml\n  body\n    h1 Options\n',
      'popup.html': '<!doctype html><html><body>popup</body></html>\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const said = ((summary.warnings || []) as string[]).filter((text) =>
      text.includes('is not an HTML file')
    )

    expect(summary.errors_count).toBe(0)
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('views/options.pug')
    expect(said[0]).toContain('options')
  }, 120_000)
})
