import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A warning about a page's stylesheet states only what the build checked: a
// path that misses a real file, and a remote sheet no policy stands against.
const tempFolder = trackTempFolders()
const REMOTE_SHEET = 'https://cdn.example.com/framework.min.css'

function project(policy?: string) {
  const root = tempFolder('extjs-page-reference-wording-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'page-reference-wording',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'page-reference-wording',
      version: '1.0.0',
      action: {default_popup: 'src/popup.html'},
      ...(policy ? {content_security_policy: {extension_pages: policy}} : {})
    }),
    'fonts/inter.woff2': 'wOF2',
    'src/popup.html': `<!doctype html><html><head><link rel="stylesheet" href="${REMOTE_SHEET}"><link rel="stylesheet" href="./popup/styles.css"></head><body>popup</body></html>`,
    'src/popup/styles.css':
      "@font-face { font-family: Inter; src: url(../fonts/inter.woff2) format('woff2'); }\nbody { font-family: Inter; background: url(./gone.png); }\n"
  })

  return root
}

async function warningsOf(root: string) {
  const summary = await buildProject(root, {mode: 'production'})
  expect(summary.errors_count).toBe(0)

  return (summary.warnings || []).join('\n\n')
}

describe('a stylesheet url() that misses a file the project holds', () => {
  it('names the path it read, the file it found and the path to write', async () => {
    const text = await warningsOf(project())

    expect(text).toContain(
      'A url(../fonts/inter.woff2) reference points to src/fonts/inter.woff2, and no file is there.'
    )

    expect(text).toContain('NOT FOUND src/fonts/inter.woff2')
    expect(text).toContain('FOUND fonts/inter.woff2')
    expect(text).toContain('url(../../fonts/inter.woff2)')
    expect(text).not.toContain(
      'A url(../fonts/inter.woff2) reference points to a file that exists nowhere'
    )
  }, 180_000)

  it('keeps the dead reference wording for a file that is nowhere', async () => {
    const text = await warningsOf(project())

    expect(text).toContain(
      'A url(./gone.png) reference points to a file that exists nowhere in the project.'
    )
  }, 180_000)
})

describe('a remote stylesheet link in a page', () => {
  it('does not blame a policy the manifest does not set', async () => {
    const text = await warningsOf(project())

    expect(text).toContain(
      'The page loads a remote <link>, so that file is fetched from the network each time the page opens.'
    )

    expect(text).toContain(REMOTE_SHEET)
    expect(text).not.toContain('which the CSP can block')
  }, 180_000)

  it('says the policy can block it when the policy names styles', async () => {
    const text = await warningsOf(
      project("script-src 'self'; object-src 'self'; style-src 'self'")
    )

    expect(text).toContain(
      'The page loads a remote <link>, which the CSP can block.'
    )
  }, 180_000)
})
