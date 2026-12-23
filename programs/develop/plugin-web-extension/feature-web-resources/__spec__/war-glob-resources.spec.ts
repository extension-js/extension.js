import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type {Compilation} from '@rspack/core'
import {afterEach, describe, expect, it} from 'vitest'
import {writeProjectFiles} from '../../../__spec__/helpers/extension-project'
import {resolveUserDeclaredWAR} from '../web-resources-lib/resolve-war'

const created: string[] = []

afterEach(() => {
  for (const dir of created.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

function project(files: Record<string, string>) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'war-glob-'))
  )
  created.push(root)

  writeProjectFiles(root, files)

  return root
}

let lastWarnings: Array<{message: string; name?: string}> = []

function resolveWith(
  root: string,
  resources: string[],
  manifestRel = 'manifest.json',
  already: {read?: string[]; shipped?: string[]} = {}
) {
  const emitted = new Map<string, string>()
  const shipped = new Set(already.shipped || [])
  const compilation = {
    options: {
      mode: 'production',
      context: root,
      output: {path: path.join(root, 'dist')}
    },
    outputOptions: {path: path.join(root, 'dist')},
    errors: [],
    warnings: [],
    assets: {},
    getAsset: (name: string) =>
      emitted.has(name) || shipped.has(name)
        ? {name, source: {source: () => emitted.get(name)}}
        : undefined,
    getAssets: () => [],
    emitAsset: (name: string, source: {source: () => unknown}) => {
      emitted.set(name, String(source.source()))
    },
    fileDependencies: new Set<string>(
      (already.read || []).map((file) => path.join(root, file))
    ),
    contextDependencies: new Set<string>()
  } as unknown as Compilation

  resolveUserDeclaredWAR(
    compilation,
    path.join(root, manifestRel),
    {
      manifest_version: 3,
      web_accessible_resources: [{matches: ['<all_urls>'], resources}]
    } as never,
    'chrome'
  )

  lastWarnings = (compilation as unknown as {warnings: typeof lastWarnings})
    .warnings

  return emitted
}

describe('web_accessible_resources globs', () => {
  it('ships every file a folder glob matches, nested files included', () => {
    const root = project({
      'manifest.json': '{}',
      'data/a.txt': 'a',
      'data/b.js': 'var b = 1',
      'data/sub/c.txt': 'c',
      'other/d.txt': 'd'
    })

    const emitted = resolveWith(root, ['data/*'])

    expect([...emitted.keys()].sort()).toEqual([
      'data/a.txt',
      'data/b.js',
      'data/sub/c.txt'
    ])

    expect(emitted.get('data/sub/c.txt')).toBe('c')
  })

  it('keeps the extension filter of a glob', () => {
    const root = project({
      'manifest.json': '{}',
      'lib/x.css': 'x',
      'lib/y.js': 'y'
    })

    expect([...resolveWith(root, ['lib/*.css']).keys()]).toEqual(['lib/x.css'])
  })

  it('leaves sources the build compiles out of the copy', () => {
    const root = project({
      'manifest.json': '{}',
      'lib/helper.ts': 'export const x: number = 1',
      'lib/view.jsx': 'export default null',
      'lib/plain.js': 'var p = 1'
    })

    expect([...resolveWith(root, ['lib/*']).keys()]).toEqual(['lib/plain.js'])
  })

  it('copies nothing for a root wildcard, which names the built output', () => {
    const root = project({'manifest.json': '{}', 'notes.txt': 'n'})

    expect(resolveWith(root, ['*']).size).toBe(0)
  })

  it('names the files a root wildcard leaves out of the build', () => {
    const root = project({
      'manifest.json': '{}',
      'package.json': '{}',
      'rspack.config.js': 'module.exports = {}',
      'player/video.js': 'var v = 1',
      'player/video.css': 'a{}',
      'player/source.ts': 'export const s: number = 1',
      'public/served.js': 'var s = 1'
    })

    const emitted = resolveWith(root, ['*'])

    expect(emitted.size).toBe(0)
    expect(lastWarnings).toHaveLength(1)
    expect(lastWarnings[0].name).toBe('WARBarePatternLeavesOut')
    expect(lastWarnings[0].message).toContain('NOT SHIPPED player/video.css')
    expect(lastWarnings[0].message).toContain('NOT SHIPPED player/video.js')
    expect(lastWarnings[0].message).toContain('like player/*')
    expect(lastWarnings[0].message).not.toContain('source.ts')
    expect(lastWarnings[0].message).not.toContain('served.js')
    expect(lastWarnings[0].message).not.toContain('config.js')
  })

  it('keeps the extension filter of a root wildcard when naming files', () => {
    const root = project({
      'manifest.json': '{}',
      'a.css': 'a{}',
      'b.js': 'var b = 1'
    })

    resolveWith(root, ['a.*'])

    expect(lastWarnings).toHaveLength(1)
    expect(lastWarnings[0].message).toContain('NOT SHIPPED a.css')
    expect(lastWarnings[0].message).not.toContain('b.js')
  })

  it('says nothing for a root wildcard when the build read every match', () => {
    const root = project({
      'manifest.json': '{}',
      'bundled.js': 'var b = 1',
      'icon.png': 'i'
    })

    resolveWith(root, ['*'], 'manifest.json', {
      read: ['bundled.js'],
      shipped: ['icon.png']
    })

    expect(lastWarnings).toEqual([])
  })

  it('copies nothing for a pattern with a parent segment and warns by name', () => {
    const root = project({
      'src/manifest.json': '{}',
      'assets/icon.png': 'i',
      'src/data/a.txt': 'a'
    })

    const emitted = resolveWith(
      root,
      ['../assets/*', 'data/*'],
      'src/manifest.json'
    )

    // Nothing lands above the output root. The sibling pattern still ships.
    expect([...emitted.keys()]).toEqual(['data/a.txt'])
    expect(lastWarnings).toHaveLength(1)
    expect(lastWarnings[0].name).toBe('WARPatternLeavesRoot')
    expect(lastWarnings[0].message).toContain('../assets/*')
    expect(lastWarnings[0].message).toContain('leaves the extension root')
    expect(lastWarnings[0].message).toContain('assets/*')
  })

  it('raises no parent-segment warning for a pattern inside the root', () => {
    const root = project({'manifest.json': '{}', 'data/a..b.txt': 'a'})

    expect([...resolveWith(root, ['data/*']).keys()]).toEqual(['data/a..b.txt'])
    expect(lastWarnings).toEqual([])
  })
})
