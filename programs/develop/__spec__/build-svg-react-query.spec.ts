import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import svgReactComponentLoader, {
  svgParts
} from '../plugin-static-assets/svg-react-component-loader'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// `import Icon from './icon.svg?react'` is how a Vite project asks for a
// component. An asset rule that ignores the query hands React a data URL,
// which it then tries to use as a tag name.

const tempFolder = trackTempFolders()

const ICON =
  '<?xml version="1.0"?>\n<!-- drawn by hand -->\n<svg xmlns="http://www.w3.org/2000/svg" class="icon" viewBox="0 0 8 8" stroke-width="2" aria-hidden="true" style="fill: red; --gap: 2px"><path d="M0 0h8v8z" data-kind="SVG_REACT_MARKER"/></svg>\n'

describe('an SVG imported with ?react', () => {
  it('is read into props React accepts and the markup inside', () => {
    expect(svgParts(ICON)).toEqual({
      props: {
        xmlns: 'http://www.w3.org/2000/svg',
        className: 'icon',
        viewBox: '0 0 8 8',
        strokeWidth: '2',
        'aria-hidden': 'true',
        style: {fill: 'red', '--gap': '2px'}
      },
      inner: '<path d="M0 0h8v8z" data-kind="SVG_REACT_MARKER"/>'
    })

    expect(svgParts('<svg viewBox="0 0 1 1"/>')).toEqual({
      props: {viewBox: '0 0 1 1'},
      inner: ''
    })

    expect(() => svgReactComponentLoader('<p>no drawing</p>')).toThrow(
      'has to hold an <svg> element'
    )
  })

  it('builds into a component, and a plain import stays a URL', async () => {
    const root = tempFolder('extjs-svg-react-query-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'svg-react-query',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'svg-react-query',
        version: '1.0.0',
        chrome_url_overrides: {newtab: 'newtab.html'}
      }),
      'newtab.html':
        '<!doctype html><html><body><div id="root"></div><script type="module" src="newtab.js"></script></body></html>\n',
      'newtab.js':
        'import Icon from "./icon.svg?react"\nimport url from "./icon.svg"\nglobalThis.shown = [typeof Icon, Icon.kind, url]\n',
      'icon.svg': ICON,
      // A stand-in for the package, enough to see what the import yields.
      'node_modules/react/package.json': JSON.stringify({
        name: 'react',
        version: '0.0.0',
        main: 'index.js'
      }),
      'node_modules/react/index.js':
        'exports.createElement = (tag, props) => ({tag, props})\nexports.forwardRef = (render) => ({kind: "STAND_IN_FORWARD_REF", render})\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const script = fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'chrome_url_overrides', 'newtab.js'),
      'utf8'
    )

    expect(summary.errors_count).toBe(0)
    expect(script).toContain('SVG_REACT_MARKER')
    expect(script).toContain('dangerouslySetInnerHTML')
    expect(script).toContain('data:image/svg+xml')
  }, 120_000)
})
