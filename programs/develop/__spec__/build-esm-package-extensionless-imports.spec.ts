import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function project(files: Record<string, string>, type?: 'module') {
  const root = tempFolder('extjs-esm-extensionless-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'esm-extensionless',
      version: '0.0.0',
      ...(type ? {type} : {})
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'esm-extensionless',
      version: '1.0.0',
      background: {service_worker: 'background.js'}
    }),
    ...files
  })

  return root
}

function workerOf(root: string) {
  return fs.readFileSync(
    path.join(root, 'dist/chrome/background/service_worker.js'),
    'utf8'
  )
}

describe('imports written without a file extension inside ES modules', () => {
  it('resolves a file and a folder import of a "type": "module" package', async () => {
    const root = project({
      'background.js':
        "import {fromFile, fromFolder} from 'esm-pkg'\nconsole.log(fromFile, fromFolder)\n",
      'node_modules/esm-pkg/package.json': JSON.stringify({
        name: 'esm-pkg',
        version: '1.0.0',
        type: 'module',
        main: 'es/index.js',
        module: 'es/index.js'
      }),
      'node_modules/esm-pkg/es/index.js':
        "export * from './view'\nexport * from './geometry'\n",
      'node_modules/esm-pkg/es/view.js':
        "export const fromFile = 'file-import-marker'\n",
      'node_modules/esm-pkg/es/geometry/index.js':
        "export const fromFolder = 'folder-import-marker'\n"
    })

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(workerOf(root)).toContain('file-import-marker')
    expect(workerOf(root)).toContain('folder-import-marker')
  })

  it('resolves the same import between the files of a "type": "module" project', async () => {
    const root = project(
      {
        'background.js': "import {own} from './own'\nconsole.log(own)\n",
        'own.js': "export const own = 'own-import-marker'\n"
      },
      'module'
    )

    const summary = await buildProject(root, {mode: 'production'})

    expect(summary.errors_count).toBe(0)
    expect(workerOf(root)).toContain('own-import-marker')
  })
})
