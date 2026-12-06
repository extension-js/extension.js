import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {fillZipFilenameTokens, sanitizeVersion} from '../zip'
import {BUILT_MANIFEST, readZip, write, zipProject} from './helpers/zip-archive'

// Every value below is a plain text marker, never a real key or token.
const TOKEN = 'FAKE-TOKEN-MARKER'

const MANIFEST = JSON.stringify({
  name: 'Packed',
  version: '1.0.0',
  manifest_version: 3
})

function writeExtension(dir: string, dependencies: Record<string, string>) {
  write(path.join(dir, 'manifest.json'), MANIFEST)
  write(
    path.join(dir, 'package.json'),
    JSON.stringify({name: 'ext', private: true, dependencies})
  )

  write(path.join(dir, 'src', 'background.ts'), 'export const a = 1')
}

function writePackage(dir: string, name: string) {
  write(
    path.join(dir, 'package.json'),
    JSON.stringify({name, main: 'index.js'})
  )

  write(path.join(dir, 'index.js'), 'export const shared = 1')
}

// The link an install leaves in node_modules for a package kept on disk.
function linkPackage(fromDir: string, name: string, target: string) {
  const link = path.join(fromDir, 'node_modules', name)

  fs.mkdirSync(path.dirname(link), {recursive: true})
  fs.symlinkSync(target, link, 'junction')
}

describe('a source zip of a project that builds from files above its folder', () => {
  let base: string
  let project: string

  beforeEach(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'zip-source-tree-'))
    )

    project = path.join(base, 'apps', 'ext')
  })

  afterEach(() => {
    fs.rmSync(base, {recursive: true, force: true})
  })

  async function sourceZip(
    zipData: {zipSourceInclude?: string[]; zipSourceExclude?: string[]} = {},
    fileDependencies: string[] = []
  ) {
    const outPath = path.join(project, 'dist', 'chrome')

    fs.mkdirSync(outPath, {recursive: true})

    const {warnings, artifacts} = await zipProject(
      project,
      outPath,
      {zipSource: true, ...zipData},
      path.join(project, 'manifest.json'),
      fileDependencies
    )
    const packed = readZip(
      path.join(project, 'dist', 'packed-1.0.0-source.zip')
    )

    return {
      warnings,
      packed,
      names: Object.keys(packed).sort(),
      artifact: artifacts.find((artifact) => artifact.kind === 'source')
    }
  }

  function writeWorkspace() {
    write(
      path.join(base, 'package.json'),
      JSON.stringify({name: 'root', private: true})
    )

    write(path.join(base, 'pnpm-workspace.yaml'), 'packages:\n  - "*/*"\n')
    write(path.join(base, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n')
    write(path.join(base, '.npmrc'), 'auto-install-peers=true\n')
    write(path.join(base, '.env'), `SECRET=${TOKEN}\n`)
    write(path.join(base, '.gitignore'), '*.log\n')
    write(path.join(base, 'README.md'), 'Not needed to install.')
    writePackage(path.join(base, 'packages', 'shared'), 'shared')
    writePackage(path.join(base, 'packages', 'unused'), 'unused')
  }

  it('starts at the workspace root and carries a workspace dependency with the root manifests', async () => {
    writeWorkspace()
    writeExtension(project, {shared: 'workspace:*'})

    const shared = path.join(base, 'packages', 'shared')

    linkPackage(project, 'shared', shared)
    write(path.join(shared, '.npmrc'), 'auto-install-peers=true\n')
    write(path.join(shared, '.env'), `SECRET=${TOKEN}\n`)
    write(path.join(shared, 'debug.log'), 'ignored by the root file')
    write(path.join(shared, 'node_modules', 'dep', 'index.js'), 'registry')

    const {names, packed, artifact, warnings} = await sourceZip()

    expect(names).toEqual([
      'apps/ext/manifest.json',
      'apps/ext/package.json',
      'apps/ext/src/background.ts',
      'package.json',
      'packages/shared/index.js',
      'packages/shared/package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml'
    ])

    expect(JSON.stringify(packed)).not.toContain(TOKEN)
    expect(artifact).toMatchObject({
      root: base,
      projectInRoot: 'apps/ext',
      outsideCount: 5,
      files: names
    })

    expect(warnings).toEqual([])
  })

  it('follows a package on disk into the packages it installs from disk', async () => {
    writeWorkspace()
    writeExtension(project, {shared: 'workspace:*'})

    const shared = path.join(base, 'packages', 'shared')
    const deep = path.join(base, 'packages', 'deep')

    writePackage(deep, 'deep')
    write(
      path.join(shared, 'package.json'),
      JSON.stringify({name: 'shared', dependencies: {deep: 'workspace:*'}})
    )

    linkPackage(project, 'shared', shared)
    linkPackage(shared, 'deep', deep)

    const {names} = await sourceZip()

    expect(names).toContain('packages/deep/index.js')
    expect(names).not.toContain('packages/unused/index.js')
  })

  it('carries a file: dependency beside the project when there is no workspace', async () => {
    writeExtension(project, {shared: 'file:../shared'})
    writePackage(path.join(base, 'apps', 'shared'), 'shared')
    write(path.join(base, 'apps', 'stranger', 'index.js'), 'not a dependency')

    const {names, artifact} = await sourceZip()

    expect(names).toEqual([
      'ext/manifest.json',
      'ext/package.json',
      'ext/src/background.ts',
      'shared/index.js',
      'shared/package.json'
    ])

    expect(artifact?.root).toBe(path.join(base, 'apps'))
  })

  it('carries a file the build read through a relative import that leaves the folder', async () => {
    writeExtension(project, {})
    write(path.join(base, 'shared', 'greet.js'), 'export const greet = 1')
    write(path.join(base, 'shared', 'unread.js'), 'never imported')
    write(path.join(base, 'node_modules', 'dep', 'index.js'), 'registry')

    const {names, artifact} = await sourceZip({}, [
      path.join(project, 'src', 'background.ts'),
      path.join(base, 'shared', 'greet.js'),
      path.join(base, 'node_modules', 'dep', 'index.js'),
      path.join(base, 'shared', 'gone.js')
    ])

    expect(names).toEqual([
      'apps/ext/manifest.json',
      'apps/ext/package.json',
      'apps/ext/src/background.ts',
      'shared/greet.js'
    ])

    expect(artifact?.outsideCount).toBe(1)
  })

  it('keeps the project folder as the root when it holds its own lockfile and uses nothing above it', async () => {
    writeWorkspace()
    writeExtension(project, {dep: '^1.0.0'})
    write(path.join(project, 'package-lock.json'), '{"lockfileVersion":3}')
    write(path.join(project, 'node_modules', 'dep', 'index.js'), 'registry')

    const {names, artifact, warnings} = await sourceZip({}, [
      path.join(project, 'src', 'background.ts'),
      path.join(project, 'node_modules', 'dep', 'index.js')
    ])

    expect(names).toEqual([
      'manifest.json',
      'package-lock.json',
      'package.json',
      'src/background.ts'
    ])

    expect(artifact?.root).toBeUndefined()
    expect(artifact?.files).toEqual(names)
    expect(warnings).toEqual([])
  })

  it('starts at the workspace root for its lockfile when the project has none', async () => {
    writeWorkspace()
    writeExtension(project, {dep: '^1.0.0'})
    write(path.join(base, '.gitignore'), 'pnpm-lock.yaml\n')

    const {names, artifact, warnings} = await sourceZip()

    expect(names).toEqual([
      'apps/ext/manifest.json',
      'apps/ext/package.json',
      'apps/ext/src/background.ts',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml'
    ])

    expect(artifact).toMatchObject({
      root: base,
      projectInRoot: 'apps/ext',
      outsideCount: 3
    })

    expect(warnings).toEqual([])
  })

  it('keeps the project folder as the root outside a workspace that has no lockfile', async () => {
    writeExtension(project, {dep: '^1.0.0'})
    write(
      path.join(base, 'package.json'),
      JSON.stringify({name: 'root', workspaces: ['apps/*']})
    )

    const {names, artifact} = await sourceZip()

    expect(names).toEqual([
      'manifest.json',
      'package.json',
      'src/background.ts'
    ])

    expect(artifact?.root).toBeUndefined()
  })

  it('names what the build uses from outside the workspace and cannot pack', async () => {
    const elsewhere = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'zip-source-elsewhere-'))
    )

    try {
      writeWorkspace()
      writeExtension(project, {})
      write(path.join(elsewhere, 'far.js'), 'export const far = 1')

      const {names, warnings} = await sourceZip({}, [
        path.join(elsewhere, 'far.js')
      ])

      expect(names).toEqual([
        'apps/ext/manifest.json',
        'apps/ext/package.json',
        'apps/ext/src/background.ts',
        'package.json',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml'
      ])

      expect(warnings.join('\n')).toMatch(/does not hold a path.*far\.js/s)
    } finally {
      fs.rmSync(elsewhere, {recursive: true, force: true})
    }
  })

  it('adds what an include names and drops what an exclude names', async () => {
    writeExtension(project, {})
    write(path.join(project, '.gitignore'), 'generated\n')
    write(path.join(project, 'generated', 'api.js'), 'needed to build')
    write(path.join(project, 'generated', 'cache.bin'), 'not needed')
    write(path.join(project, 'assets', 'raw', 'huge.psd'), 'large')
    write(path.join(project, 'assets', 'icon.png'), 'small')
    write(path.join(base, 'patches', 'dep.patch'), 'applied on install')

    const {names, artifact, warnings} = await sourceZip({
      zipSourceInclude: ['generated/**', '../../patches', 'missing/**'],
      zipSourceExclude: ['assets/raw', '**/*.bin']
    })

    expect(names).toEqual([
      'apps/ext/.gitignore',
      'apps/ext/assets/icon.png',
      'apps/ext/generated/api.js',
      'apps/ext/manifest.json',
      'apps/ext/package.json',
      'apps/ext/src/background.ts',
      'patches/dep.patch'
    ])

    expect(artifact?.outsideCount).toBe(1)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/zipSourceInclude.*matched no file.*missing/s)
  })

  it('never packs a private file, even when an include names it', async () => {
    writeWorkspace()
    writeExtension(project, {})
    write(path.join(project, '.env'), `SECRET=${TOKEN}\n`)
    write(path.join(project, '.env.local'), `SECRET=${TOKEN}\n`)
    write(path.join(project, 'key.pem'), TOKEN)
    write(path.join(project, '.npmrc'), `//registry/:_authToken=${TOKEN}\n`)
    write(path.join(project, '.git', 'config'), TOKEN)
    write(path.join(project, 'node_modules', 'dep', 'index.js'), TOKEN)
    write(path.join(project, 'dist', 'chrome', 'manifest.json'), BUILT_MANIFEST)
    write(path.join(base, '.git', 'config'), TOKEN)
    write(path.join(base, 'certs', 'store.p12'), TOKEN)

    const {names, packed, warnings} = await sourceZip({
      zipSourceInclude: [
        '.env',
        '.env.local',
        'key.pem',
        '.npmrc',
        '.git/**',
        'node_modules/**',
        'dist/**',
        '../../.npmrc',
        '../../.env',
        '../../.git/**',
        '../../certs/**'
      ]
    })
    const said = warnings.join('\n')

    expect(names).toEqual([
      'apps/ext/manifest.json',
      'apps/ext/package.json',
      'apps/ext/src/background.ts',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml'
    ])

    expect(JSON.stringify(packed)).not.toContain(TOKEN)
    expect(said).toMatch(/KEY FILE.*key\.pem/)
    expect(said).toMatch(/REGISTRY FILE.*\.\.\/\.\.\/\.npmrc/)
    expect(said).not.toContain(TOKEN)
  })
})

describe('tokens in a configured ZIP file name', () => {
  let root: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-name-tokens-'))
  })

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true})
  })

  async function zipNames(zipFilename: string, versionName?: string) {
    const outPath = path.join(root, 'dist', 'chrome')
    const manifest = JSON.stringify({
      name: 'Análise Lens',
      version: '1.2.0',
      version_name: versionName
    })

    write(path.join(root, 'manifest.json'), manifest)
    write(path.join(outPath, 'manifest.json'), manifest)

    const {warnings} = await zipProject(root, outPath, {
      zip: true,
      zipSource: true,
      zipFilename
    })

    return {
      warnings,
      zips: fs
        .readdirSync(path.join(root, 'dist'))
        .filter((name) => name.endsWith('.zip'))
        .sort()
    }
  }

  it('fills the name, the version name and the browser', async () => {
    const {zips, warnings} = await zipNames(
      '{name}-{versionName}',
      '1.2.0 Beta 3'
    )

    expect(zips).toEqual([
      'analise-lens-1.2.0-beta-3-chrome.zip',
      'analise-lens-1.2.0-beta-3-source.zip'
    ])

    expect(warnings).toEqual([])
  })

  it('appends no second browser to a name that places it', async () => {
    const {zips} = await zipNames('{browser}_{name}_v{version}')

    expect(zips).toEqual([
      'chrome_analise-lens_v1.2.0-source.zip',
      'chrome_analise-lens_v1.2.0.zip'
    ])
  })

  it('reads the version for a manifest without a version name', async () => {
    const {zips} = await zipNames('release-{versionName}')

    expect(zips).toEqual([
      'release-1.2.0-chrome.zip',
      'release-1.2.0-source.zip'
    ])
  })

  it('keeps a token it does not know and says which ones it knows', async () => {
    const {zips, warnings} = await zipNames('{name}-{versionname}')

    expect(zips).toContain('analise-lens-{versionname}-chrome.zip')
    expect(warnings.join('\n')).toMatch(/\{versionname\}.*\{versionName\}/s)
  })

  it('makes a version name safe for a file system', () => {
    expect(sanitizeVersion('1.2.0 Beta 3')).toBe('1.2.0-beta-3')
    expect(sanitizeVersion('2.0 prévia / final?')).toBe('2.0-previa-final')
    expect(sanitizeVersion('1.0.0-rc.1+build_7.')).toBe('1.0.0-rc.1+build_7')
    expect(
      fillZipFilenameTokens('{name}-{nope}', {
        name: 'a',
        version: '1',
        versionName: '1',
        browser: 'chrome'
      })
    ).toEqual({filename: 'a-{nope}', unknown: ['{nope}']})
  })
})
