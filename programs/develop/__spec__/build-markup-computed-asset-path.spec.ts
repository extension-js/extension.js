import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {extractMarkupAttributePrefixes} from '../plugin-web-extension/feature-scripts/steps/trace-runtime-loaded-files'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A popup script writes an <img> whose path it builds from a name, and the
// build moves the popup to action/.

const tempFolder = trackTempFolders()

const TEMPLATE = [
  'for (const name of ["anna"]) {',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the script's own source
  '  document.body.innerHTML += `<img src="personas/${name}/${name}.png">`',
  '}',
  ''
].join('\n')

const CONCATENATED = [
  'for (const name of ["anna"]) {',
  "  document.body.innerHTML += '<img src=\"personas/' + name + '/' + name + '.png\">'",
  '}',
  ''
].join('\n')

describe('an image path a popup script builds inside markup', () => {
  it.each([
    ['a template string', TEMPLATE],
    ['joined strings', CONCATENATED]
  ])(
    'ships the files beside the moved popup for %s',
    async (_, script) => {
      const root = tempFolder('extjs-markup-computed-path-')

      writeProjectFiles(root, {
        'package.json': JSON.stringify({
          private: true,
          name: 'markup-computed-path',
          version: '0.0.0'
        }),
        'manifest.json': JSON.stringify({
          manifest_version: 3,
          name: 'markup-computed-path',
          version: '1.0.0',
          action: {default_popup: 'popup.html'}
        }),
        'popup.html':
          '<!doctype html><html><body><script src="popup.js"></script></body></html>\n',
        'popup.js': script,
        'personas/anna/anna.png': 'PNG',
        'personas/ben/ben.png': 'PNG'
      })

      const summary = await buildProject(root, {mode: 'production'})
      const out = path.join(root, 'dist', 'chrome')

      expect(summary.errors_count).toBe(0)
      expect(
        fs.existsSync(path.join(out, 'action/personas/anna/anna.png'))
      ).toBe(true)

      expect(fs.existsSync(path.join(out, 'action/personas/ben/ben.png'))).toBe(
        true
      )

      // The page alone reads the path, so no second copy sits at the root.
      expect(fs.existsSync(path.join(out, 'personas'))).toBe(false)
    },
    120_000
  )
})

describe('extractMarkupAttributePrefixes', () => {
  it('reads the folder a computed name sits in', () => {
    expect(
      extractMarkupAttributePrefixes(
        `el.innerHTML = \`<img src="flags/\${code}.png">\``
      )
    ).toEqual([{literal: 'flags/', foldersToo: false}])
  })

  it.each([
    [`el.innerHTML = \`<img src="\${url}">\``],
    [`el.innerHTML = \`<a href="https://example.com/\${id}">x</a>\``],
    ['el.innerHTML = \'<img src="flags/br.png">\''],
    [`// el.innerHTML = \`<img src="flags/\${code}.png">\``]
  ])('reads nothing from %s', (source) => {
    expect(extractMarkupAttributePrefixes(source)).toEqual([])
  })
})
