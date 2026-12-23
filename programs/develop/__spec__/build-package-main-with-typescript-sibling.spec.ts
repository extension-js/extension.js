import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// An older package ships its compiled file next to the TypeScript it was
// compiled from, and names the compiled one in `main`.

const tempFolder = trackTempFolders()

describe('a package whose main file has a TypeScript sibling', () => {
  it('bundles the file the package names', async () => {
    const root = tempFolder('extjs-package-main-ts-sibling-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'package-main-ts-sibling',
        version: '0.0.0'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'package-main-ts-sibling',
        version: '1.0.0',
        background: {service_worker: 'bg.js'}
      }),
      'bg.js':
        'import {mark} from "standin-summary"\nimport {own} from "./own.js"\nconsole.log(mark, own)\n',
      'own.ts': 'export const own: string = "PROJECT_TYPESCRIPT"\n',
      'node_modules/standin-summary/package.json': JSON.stringify({
        name: 'standin-summary',
        version: '0.1.1',
        main: 'src/summary.js'
      }),
      'node_modules/standin-summary/src/summary.js':
        'exports.mark = "PACKAGE_JAVASCRIPT"\n',
      'node_modules/standin-summary/src/summary.ts':
        'interface StringMap<T> { [key: string]: T }\nexport const mark: string = "PACKAGE_TYPESCRIPT"\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const worker = fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'),
      'utf8'
    )

    expect(summary.errors_count).toBe(0)
    expect(worker).toContain('PACKAGE_JAVASCRIPT')
    expect(worker).toContain('PROJECT_TYPESCRIPT')
  }, 120_000)
})
