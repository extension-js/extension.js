import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {keepExportedAmbientConstEnums} from '../plugin-js-frameworks/js-tools/ambient-const-enum-loader'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A project whose own compiler writes the numbers of a const enum in place
// declares it with no value, and another file imports it by name.

const tempFolder = trackTempFolders()

const project = (name: string) => ({
  'package.json': JSON.stringify({private: true, name, version: '0.0.0'}),
  'tsconfig.json': JSON.stringify({
    compilerOptions: {target: 'es2020', module: 'esnext', strict: true}
  }),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name,
    version: '1.0.0',
    background: {service_worker: 'bg.ts'}
  }),
  'run.ts':
    'export declare const enum kRunOn { otherCb = 0, tabCb = 1 }\nexport const run = (n: number) => n + 40\n',
  'bg.ts':
    'import { kRunOn, run } from "./run"\nglobalThis.answer = run(kRunOn.tabCb) + kRunOn.otherCb\n'
})

describe('a const enum one file declares and another imports', () => {
  for (const mode of ['production', 'development'] as const) {
    it(`links and runs in ${mode}`, async () => {
      const root = tempFolder(`extjs-ambient-const-enum-${mode}-`)

      writeProjectFiles(root, project(`ambient-const-enum-${mode}`))

      const summary = await buildProject(root, {mode})
      const worker = fs.readFileSync(
        path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'),
        'utf8'
      )
      const scope: {answer?: number} = {}

      new Function('globalThis', 'self', worker)(scope, scope)

      expect(summary.errors_count).toBe(0)
      expect(scope.answer).toBe(41)
    }, 120_000)
  }

  it('keeps every position of the file and leaves other declarations', () => {
    const source = [
      'export declare const enum A { x = 1 }',
      '  export  declare  const  enum B {',
      'declare const enum Local { y = 2 }',
      'export declare const version: string',
      'const text = "export declare const enum C {"'
    ].join('\n')
    const kept = keepExportedAmbientConstEnums(source)

    expect(kept.length).toBe(source.length)
    expect(kept.split('\n')).toEqual([
      'export         const enum A { x = 1 }',
      '  export           const  enum B {',
      'declare const enum Local { y = 2 }',
      'export declare const version: string',
      'const text = "export declare const enum C {"'
    ])
  })
})
