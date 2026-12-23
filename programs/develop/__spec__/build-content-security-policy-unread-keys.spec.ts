import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeExtensionProject} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

const SAYS_UNREAD = 'reads only extension_pages and sandbox there'

async function build(policy: unknown, browser: 'chrome' | 'firefox') {
  const root = writeExtensionProject(tempFolder('extjs-csp-unread-keys-'), {
    manifest: {
      content_security_policy: policy,
      browser_specific_settings: {gecko: {id: 'csp-keys@example.com'}}
    }
  })
  const summary = await buildProject(root, {browser, mode: 'production'})

  return {
    summary,
    said: (summary.warnings || []).filter((line) => line.includes(SAYS_UNREAD)),
    manifest: JSON.parse(
      fs.readFileSync(path.join(root, 'dist', browser, 'manifest.json'), 'utf8')
    )
  }
}

describe('a Manifest V3 content_security_policy with directives as keys', () => {
  it.each([
    'chrome',
    'firefox'
  ] as const)('names the keys %s does not read', async (browser) => {
    const policy = {'script-src': 'self', 'object-src': 'self'}
    const {summary, said, manifest} = await build(policy, browser)

    expect(summary.errors_count).toBe(0)
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('script-src, object-src')
    expect(said[0]).toContain(
      `"extension_pages": "script-src 'self'; object-src 'self'"`
    )

    // The build reports the keys and leaves the author's policy as written.
    expect(manifest.content_security_policy).toEqual(policy)
  })

  it('names only the stray key beside a slot the browser reads', async () => {
    const {said} = await build(
      {extension_pages: "script-src 'self'", 'object-src': "'self'"},
      'chrome'
    )

    expect(said).toHaveLength(1)
    expect(said[0]).toContain('object-src')
    expect(said[0]).not.toContain('extension_pages, ')
  })

  it('says nothing for the two slots a browser reads', async () => {
    const {said} = await build(
      {
        extension_pages: "script-src 'self'; object-src 'self'",
        sandbox: "sandbox allow-scripts; script-src 'self'"
      },
      'chrome'
    )

    expect(said).toEqual([])
  })
})
