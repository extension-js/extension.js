import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// Two `paths` entries the type checker accepts: one names a declaration
// file to fix a package's types, one uses a key that opens with dots.

const tempFolder = trackTempFolders()

describe('tsconfig paths the type checker reads its own way', () => {
  it('bundles the package itself and follows a key of dots', async () => {
    const root = tempFolder('extjs-tsconfig-paths-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'tsconfig-paths',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'tsconfig-paths',
        version: '1.0.0',
        background: {service_worker: 'src/bg.ts'}
      }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: {
            'standin-grid': ['node_modules/standin-grid/dist/index.d.ts'],
            '.../*': ['./src/*'],
            '@s/*': ['./src/*']
          }
        },
        include: ['src']
      }),
      'src/bg.ts':
        'import {Grid} from "standin-grid"\nimport {dots} from ".../lib/dots"\nimport {scoped} from "@s/lib/scoped"\nconsole.log(Grid, dots, scoped)\n',
      'src/lib/dots.ts': 'export const dots = "DOTS_KEY"\n',
      'src/lib/scoped.ts': 'export const scoped = "SCOPED_KEY"\n',
      'node_modules/standin-grid/package.json': JSON.stringify({
        name: 'standin-grid',
        version: '1.0.0',
        main: 'dist/index.js',
        types: 'dist/index.d.ts'
      }),
      'node_modules/standin-grid/dist/index.js':
        'exports.Grid = "PACKAGE_CODE"\n',
      'node_modules/standin-grid/dist/index.d.ts':
        'export { Grid } from "./src/grid";\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const worker = fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'),
      'utf8'
    )

    expect(summary.errors_count).toBe(0)
    expect(worker).toContain('PACKAGE_CODE')
    expect(worker).toContain('DOTS_KEY')
    expect(worker).toContain('SCOPED_KEY')
  }, 120_000)
})
