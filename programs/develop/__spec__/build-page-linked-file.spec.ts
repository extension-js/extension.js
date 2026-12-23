import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// An options page links to a text file kept beside it. The page moves into
// its own folder in the output, and the browser asks for the file there.

const tempFolder = trackTempFolders()

describe('a file a page links to that is no page', () => {
  it('ships beside the page, and only when the project holds it', async () => {
    const root = tempFolder('extjs-page-linked-file-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'page-linked-file',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'page-linked-file',
        version: '1.0.0',
        options_ui: {page: 'options.html'}
      }),
      'options.html':
        '<!doctype html><html><body><a href="acknowledgment.txt" target="_blank">thanks</a><a href="doc.pdf?x=1#p">doc</a><a href="gone.txt">gone</a><a href="package.json">meta</a><a href="https://example.com/a.txt">far</a><!-- <a href="hidden.txt">h</a> --></body></html>\n',
      'acknowledgment.txt': 'thanks\n',
      'doc.pdf': 'pdf\n',
      'hidden.txt': 'hidden\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const options = path.join(root, 'dist', 'chrome', 'options')

    expect(summary.errors_count).toBe(0)
    expect(
      (summary.warnings ?? []).filter((warning) =>
        warning.includes('NOT SHIPPED')
      )
    ).toEqual([])

    expect(
      fs
        .readdirSync(options)
        .filter((name) => /\.(?:txt|pdf|json)$/.test(name))
        .sort()
    ).toEqual(['acknowledgment.txt', 'doc.pdf'])

    expect(
      fs.readFileSync(path.join(options, 'acknowledgment.txt'), 'utf8')
    ).toBe('thanks\n')
  }, 120_000)
})
