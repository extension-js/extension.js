import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A helper the worker loads holds a function that posts to an endpoint of
// the site it later runs in, and another that reads a file of the extension.

const tempFolder = trackTempFolders()

describe('a root-absolute fetch in a script the worker loads', () => {
  it('reports a missing data file and not a server endpoint', async () => {
    const root = tempFolder('extjs-fetch-server-endpoint-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'fetch-server-endpoint',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'fetch-server-endpoint',
        version: '1.0.0',
        background: {service_worker: 'bg.js'}
      }),
      'bg.js': "importScripts('a.js')\n",
      'a.js': [
        "async function post() { await fetch('/wp-admin/admin-ajax.php') }",
        "async function read() { await fetch('/data/gone.json') }",
        ''
      ].join('\n')
    })

    const summary = await buildProject(root, {mode: 'production'})
    const missing = ((summary.warnings || []) as string[]).filter((text) =>
      text.includes('NOT FOUND')
    )

    expect(summary.errors_count).toBe(0)
    expect(missing).toHaveLength(1)
    expect(missing[0]).toContain('data/gone.json')
  }, 120_000)
})
