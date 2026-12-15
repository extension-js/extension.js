import * as fs from 'node:fs'
import os from 'node:os'
import * as path from 'node:path'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi
} from 'vitest'
import {
  getProjectPath,
  getProjectStructure,
  resolveProjectStructureSync
} from '../project'

const created: string[] = []

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  created.push(dir)

  return dir
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  for (const d of created) {
    try {
      fs.rmSync(d, {recursive: true, force: true})
    } catch {
      // Ignore
    }
  }

  created.length = 0
})

describe('get-project-path', () => {
  it('resolves relative path to absolute path', async () => {
    const rel = 'some/sub/dir'
    const cwd = process.cwd()
    const abs = path.resolve(cwd, rel)
    expect(await getProjectPath(rel)).toBe(abs)
  })

  it('treats GitHub .zip URLs as direct archives', async () => {
    const root = makeTempDir('extjs-github-zip-')
    const extracted = path.join(root, 'content-react.chrome')
    const url =
      'https://github.com/extension-js/templates/releases/download/nightly/content-react.chrome.zip'
    const cwd = process.cwd()
    const downloadAndExtractZip = vi.fn(
      async (_zipUrl: string, _targetPath: string) => {
        fs.mkdirSync(extracted, {recursive: true})

        return extracted
      }
    )

    try {
      process.chdir(root)
      vi.doMock('../zip', () => ({downloadAndExtractZip}))
      const {getProjectPath: freshGetProjectPath} = await import('../project')
      const result = await freshGetProjectPath(url)
      expect(result).toBe(extracted)
      expect(downloadAndExtractZip).toHaveBeenCalledTimes(1)
      const [, targetPath] = downloadAndExtractZip.mock.calls[0]
      expect(fs.realpathSync(targetPath)).toBe(fs.realpathSync(root))
    } finally {
      process.chdir(cwd)
      vi.doUnmock('../zip')
    }
  })

  it('auto-extracts a local .zip and resolves its manifest', async () => {
    const root = makeTempDir('extjs-local-zip-')
    const {strToU8, zipSync} = await import('fflate')
    const zipPath = path.join(root, 'packed-extension.zip')
    fs.writeFileSync(
      zipPath,
      Buffer.from(zipSync({'manifest.json': strToU8('{"name":"local-zip"}')}))
    )

    const cwd = process.cwd()

    try {
      process.chdir(root)
      const extracted = await getProjectPath(zipPath)
      expect(fs.realpathSync(extracted)).toBe(
        fs.realpathSync(path.join(root, 'packed-extension'))
      )

      const structure = await getProjectStructure(zipPath)
      expect(path.basename(structure.manifestPath)).toBe('manifest.json')
    } finally {
      process.chdir(cwd)
    }
  })

  it('leaves a local folder path untouched (no .zip handling)', async () => {
    const tmp = makeTempDir('extjs-folder-passthrough-')
    expect(await getProjectPath(tmp)).toBe(path.resolve(tmp))
  })

  it('getProjectStructure finds manifest recursively and optional package.json', async () => {
    const root = makeTempDir('extjs-gps-')
    const nested = path.join(root, 'nested', 'deeper')
    fs.mkdirSync(nested, {recursive: true})
    const manifestDir = path.join(nested, 'ext')
    fs.mkdirSync(manifestDir, {recursive: true})
    fs.writeFileSync(path.join(manifestDir, 'manifest.json'), '{}')
    fs.writeFileSync(
      path.join(nested, 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    const s = await getProjectStructure(root)
    expect(path.basename(s.manifestPath)).toBe('manifest.json')
    expect(s.packageJsonPath && path.basename(s.packageJsonPath)).toBe(
      'package.json'
    )
  })

  // Pointed straight at a manifest folder inside someone else's project, the
  // package.json above it is a stranger's and the manifest folder is the project.
  it('getProjectStructure declines a package.json above the folder it was pointed at', async () => {
    const root = makeTempDir('extjs-gps-stranger-')
    const manifestDir = path.join(root, 'nested', 'deeper', 'ext')
    fs.mkdirSync(manifestDir, {recursive: true})
    fs.writeFileSync(path.join(manifestDir, 'manifest.json'), '{}')
    fs.writeFileSync(
      path.join(root, 'nested', 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      // The quiet resolutions a command runs first must not use up the line.
      resolveProjectStructureSync(manifestDir, {quiet: true})
      expect(log).not.toHaveBeenCalled()

      const s = await getProjectStructure(manifestDir)
      expect(s.packageJsonPath).toBeUndefined()

      await getProjectStructure(manifestDir)

      const printed = log.mock.calls.map((call) => String(call[0]))
      expect(printed.filter((line) => /IGNORED/.test(line))).toHaveLength(1)
      expect(printed.join('\n')).toContain('Using ext/ as the project root.')
    } finally {
      log.mockRestore()
    }
  })

  // The layouts that resolved a root before: the package.json sits at or
  // below the folder the command ran in, whatever it depends on.
  it.each([
    ['a manifest in app/', 'package.json', 'app/manifest.json'],
    ['a manifest in src/app/', 'package.json', 'src/app/manifest.json'],
    [
      'a workspace package',
      'packages/ext/package.json',
      'packages/ext/extension/manifest.json'
    ]
  ])('getProjectStructure keeps the package root for %s', async (...layout) => {
    const [, pkg, manifest] = layout
    const root = makeTempDir('extjs-gps-owned-')

    const write = (rel: string, body: string) => {
      const abs = path.join(root, ...rel.split('/'))
      fs.mkdirSync(path.dirname(abs), {recursive: true})
      fs.writeFileSync(abs, body)
    }

    write(pkg, JSON.stringify({name: 'my-existing-app'}))
    write(manifest, '{}')

    const pointedAt = path.join(root, ...pkg.split('/').slice(0, -1))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      const s = await getProjectStructure(pointedAt)

      expect(s.packageJsonPath && fs.realpathSync(s.packageJsonPath)).toBe(
        fs.realpathSync(path.join(root, ...pkg.split('/')))
      )
    } finally {
      log.mockRestore()
    }
  })

  it('getProjectStructure allows web-only (no package.json)', async () => {
    const root = makeTempDir('extjs-webonly-')
    fs.mkdirSync(root, {recursive: true})
    fs.writeFileSync(path.join(root, 'manifest.json'), '{}')
    const s = await getProjectStructure(root)
    expect(s.manifestPath.endsWith('manifest.json')).toBe(true)
    expect(s.packageJsonPath).toBeUndefined()
  })

  it('getProjectStructure ignores manifest.json under public/', async () => {
    const root = makeTempDir('extjs-public-skip-')
    const publicDir = path.join(root, 'public', 'sample')
    const srcDir = path.join(root, 'src')
    fs.mkdirSync(publicDir, {recursive: true})
    fs.mkdirSync(srcDir, {recursive: true})
    fs.writeFileSync(path.join(publicDir, 'manifest.json'), '{}')
    fs.writeFileSync(path.join(srcDir, 'manifest.json'), '{}')
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    const s = await getProjectStructure(root)
    expect(path.dirname(s.manifestPath)).toBe(fs.realpathSync(srcDir))
  })

  it('prefers src/manifest.json over root manifest.json', async () => {
    const root = makeTempDir('extjs-manifest-prefer-src-')
    const srcDir = path.join(root, 'src')
    fs.mkdirSync(srcDir, {recursive: true})
    fs.writeFileSync(path.join(root, 'manifest.json'), '{"name":"root"}')
    fs.writeFileSync(path.join(srcDir, 'manifest.json'), '{"name":"src"}')
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    const s = await getProjectStructure(root)
    expect(path.dirname(s.manifestPath)).toBe(fs.realpathSync(srcDir))
  })

  it('rejects manifest.json resolved under <packageRoot>/public', async () => {
    const root = makeTempDir('extjs-manifest-public-guard-')
    const publicDir = path.join(root, 'public', 'sample')
    fs.mkdirSync(publicDir, {recursive: true})
    fs.writeFileSync(path.join(publicDir, 'manifest.json'), '{}')
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    await expect(getProjectStructure(root)).rejects.toThrow(/manifest\.json/i)
  })

  it('auto-resolves a single nested manifest when package.json exists (workspace root)', async () => {
    const root = makeTempDir('extjs-manifest-single-candidate-')
    const nested = path.join(root, 'packages', 'ext')
    fs.mkdirSync(nested, {recursive: true})
    fs.writeFileSync(path.join(nested, 'manifest.json'), '{}')
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'workspace-root', workspaces: ['packages/*']})
    )

    fs.writeFileSync(
      path.join(nested, 'package.json'),
      JSON.stringify({name: 'ext'})
    )

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const s = await getProjectStructure(root)
    expect(path.dirname(s.manifestPath)).toBe(fs.realpathSync(nested))
    const printed = logSpy.mock.calls
      .map((call) => String(call[0] || ''))
      .join('\n')
    expect(printed).toMatch(/Workspace root detected/i)
    logSpy.mockRestore()
  })

  it('names the public/ manifest when pointed at the folder that holds it', async () => {
    const root = makeTempDir('extjs-manifest-in-public-')
    const publicDir = path.join(root, 'public')
    fs.mkdirSync(publicDir, {recursive: true})
    fs.writeFileSync(path.join(publicDir, 'manifest.json'), '{}')
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    // The file exists, so a "not found" message would send the author looking.
    await expect(getProjectStructure(publicDir)).rejects.toMatchObject({
      code: 'E_MANIFEST_IN_PUBLIC',
      message: expect.stringMatching(
        /public\/ folder[\s\S]*public[\\/]manifest\.json/
      )
    })
  })

  it('rejects when multiple nested manifests exist (ambiguous workspace)', async () => {
    const root = makeTempDir('extjs-manifest-multi-candidate-')
    const first = path.join(root, 'packages', 'ext-a')
    const second = path.join(root, 'packages', 'ext-b')
    fs.mkdirSync(first, {recursive: true})
    fs.mkdirSync(second, {recursive: true})
    fs.writeFileSync(path.join(first, 'manifest.json'), '{}')
    fs.writeFileSync(path.join(second, 'manifest.json'), '{}')
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'workspace-root', workspaces: ['packages/*']})
    )

    await expect(getProjectStructure(root)).rejects.toThrow(/manifest\.json/i)
  })

  const PWA_MANIFEST = JSON.stringify({
    name: 'My PWA',
    start_url: '/',
    display: 'standalone',
    icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}]
  })

  it('skips a root PWA web-app manifest and resolves a nested extension manifest', async () => {
    const root = makeTempDir('extjs-pwa-nested-ext-')
    const extDir = path.join(root, 'extension')
    fs.mkdirSync(extDir, {recursive: true})
    fs.writeFileSync(path.join(root, 'manifest.json'), PWA_MANIFEST)
    fs.writeFileSync(
      path.join(extDir, 'manifest.json'),
      JSON.stringify({manifest_version: 3, name: 'ext', version: '1.0.0'})
    )

    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const s = await getProjectStructure(root)
    expect(path.dirname(s.manifestPath)).toBe(fs.realpathSync(extDir))
    logSpy.mockRestore()
  })

  it('rejects a lone PWA web-app manifest with a clear message', async () => {
    const root = makeTempDir('extjs-pwa-only-')
    fs.writeFileSync(path.join(root, 'manifest.json'), PWA_MANIFEST)
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({name: 'pkg'})
    )

    await expect(getProjectStructure(root)).rejects.toThrow(
      /isn't a browser extension manifest/i
    )
  })

  it('keeps accepting minimal manifests without PWA fields', async () => {
    const root = makeTempDir('extjs-minimal-manifest-')
    fs.writeFileSync(path.join(root, 'manifest.json'), '{"name":"minimal"}')

    const s = await getProjectStructure(root)
    expect(s.manifestPath.endsWith('manifest.json')).toBe(true)
  })
})

describe('a project with more than one manifest', () => {
  const EXTENSION = JSON.stringify({
    manifest_version: 3,
    name: 'ext',
    version: '1.0.0'
  })
  const WEB_APP = JSON.stringify({
    name: 'Site',
    start_url: '/',
    display: 'standalone'
  })

  function project(files: Record<string, string>) {
    const root = fs.realpathSync(makeTempDir('extjs-two-manifests-'))

    for (const [file, text] of Object.entries({
      'package.json': '{"name":"pkg"}',
      ...files
    })) {
      fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
      fs.writeFileSync(path.join(root, file), text)
    }

    return root
  }

  // The chosen manifest, and what each of the given resolutions printed.
  function resolve(root: string, runs: Array<{quiet?: boolean}> = [{}]) {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      const chosen = runs.map(
        (options) => resolveProjectStructureSync(root, options).manifestPath
      )

      return {
        manifest: path.relative(root, chosen[0]).split(path.sep).join('/'),
        printed: logSpy.mock.calls.map((call) =>
          String(call[0]).split(path.sep).join('/')
        )
      }
    } finally {
      logSpy.mockRestore()
    }
  }

  it('names src/manifest.json and the root manifest it left out', () => {
    const {manifest, printed} = resolve(
      project({'manifest.json': EXTENSION, 'src/manifest.json': EXTENSION})
    )

    expect(manifest).toBe('src/manifest.json')
    expect(printed).toHaveLength(1)
    expect(printed[0]).toContain(
      'Using src/manifest.json as the extension manifest.'
    )

    expect(printed[0]).toMatch(/IGNORED manifest\.json\n/)
    expect(printed[0]).toContain('Keep only the one your extension ships')
  })

  it('names the extension manifest it read in place of a web app manifest', () => {
    const {manifest, printed} = resolve(
      project({'manifest.json': WEB_APP, 'ext/manifest.json': EXTENSION})
    )

    expect(manifest).toBe('ext/manifest.json')
    expect(printed).toHaveLength(1)
    expect(printed[0]).toContain(
      'Using ext/manifest.json as the extension manifest.'
    )

    expect(printed[0]).toContain('IGNORED manifest.json (a web app manifest)')
    expect(printed[0]).not.toContain('Keep only')
  })

  it('names the root manifest when the one under src/ is a web app manifest', () => {
    const {manifest, printed} = resolve(
      project({'manifest.json': EXTENSION, 'src/manifest.json': WEB_APP})
    )

    expect(manifest).toBe('manifest.json')
    expect(printed).toHaveLength(1)
    expect(printed[0]).toContain(
      'IGNORED src/manifest.json (a web app manifest)'
    )
  })

  it('says it once per run, and a quiet resolution does not use it up', () => {
    const {printed} = resolve(
      project({'manifest.json': EXTENSION, 'src/manifest.json': EXTENSION}),
      [{quiet: true}, {}, {}]
    )

    expect(printed).toHaveLength(1)
  })

  it('prints nothing for a project with one manifest', () => {
    expect(resolve(project({'src/manifest.json': EXTENSION})).printed).toEqual(
      []
    )
  })
})

describe('manifest scan with no project manifest', () => {
  const extensionManifest = (name: string) =>
    JSON.stringify({manifest_version: 3, name, version: '1.0.0'})

  function layout(files: Record<string, string>) {
    const root = fs.realpathSync(makeTempDir('extjs-manifest-scan-'))

    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(root, ...rel.split('/'))
      fs.mkdirSync(path.dirname(abs), {recursive: true})
      fs.writeFileSync(abs, content)
    }

    return root
  }

  const companionOnly = {
    'extensions/helper/manifest.json': extensionManifest('COMPANION HELPER')
  }
  const publicOnly = {
    'public/sample/manifest.json': extensionManifest('PUBLIC SAMPLE')
  }
  const withPackageJson = {'package.json': JSON.stringify({name: 'pkg'})}

  const builtInCompanionOnly = {
    'extensions/extension-js-devtools/manifest.json':
      extensionManifest('BUILT-IN COMPANION')
  }

  const resolvedManifest = async (root: string) => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      const s = await getProjectStructure(root)

      return path.relative(root, s.manifestPath).split(path.sep).join('/')
    } finally {
      logSpy.mockRestore()
    }
  }

  it('adopts the only extension of a project under extensions/ when package.json exists', async () => {
    const root = layout({...withPackageJson, ...companionOnly})

    expect(await resolvedManifest(root)).toBe('extensions/helper/manifest.json')
  })

  it('adopts the only extension of a project under extensions/ without package.json', async () => {
    const root = layout(companionOnly)

    expect(await resolvedManifest(root)).toBe('extensions/helper/manifest.json')
  })

  it('refuses a built-in companion manifest when package.json exists', async () => {
    const root = layout({...withPackageJson, ...builtInCompanionOnly})

    await expect(getProjectStructure(root)).rejects.toThrow(
      /Manifest file not found[\s\S]*COMPANION[\s\S]*extensions[\\/]extension-js-devtools/
    )
  })

  it('refuses a built-in companion manifest without package.json', async () => {
    const root = layout(builtInCompanionOnly)

    await expect(getProjectStructure(root)).rejects.toThrow(
      /Manifest file not found[\s\S]*COMPANION[\s\S]*extensions[\\/]extension-js-devtools/
    )
  })

  it('refuses to pick one of several manifests under extensions/', async () => {
    const several = {
      ...companionOnly,
      'extensions/other/manifest.json': extensionManifest('COMPANION OTHER')
    }

    await expect(
      getProjectStructure(layout({...withPackageJson, ...several}))
    ).rejects.toThrow(/Manifest file not found[\s\S]*COMPANION/)

    await expect(getProjectStructure(layout(several))).rejects.toThrow(
      /Manifest file not found[\s\S]*COMPANION/
    )
  })

  it('never adopts a manifest under public/ when package.json exists', async () => {
    const root = layout({...withPackageJson, ...publicOnly})

    await expect(getProjectStructure(root)).rejects.toThrow(
      /Manifest file not found/
    )
  })

  it('never adopts a manifest under public/ without package.json', async () => {
    const root = layout(publicOnly)

    await expect(getProjectStructure(root)).rejects.toThrow(
      /Manifest file not found/
    )
  })

  it('reads a folder named like build output when it holds the only manifest', async () => {
    const root = layout({'out/manifest.json': extensionManifest('ONLY ONE')})

    expect(await resolvedManifest(root)).toBe('out/manifest.json')
  })

  it('prefers a source folder over build output and extensions/ without package.json', async () => {
    const root = layout({
      'build/manifest.json': extensionManifest('BUILT'),
      ...companionOnly,
      'web/manifest.json': extensionManifest('THE REAL PROJECT')
    })

    expect(await resolvedManifest(root)).toBe('web/manifest.json')
  })

  it('still resolves a lone workspace package beside a companion', async () => {
    const root = layout({
      ...withPackageJson,
      ...companionOnly,
      'packages/ext/manifest.json': extensionManifest('THE REAL PROJECT')
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      const s = await getProjectStructure(root)
      expect(s.manifestPath.split(path.sep).join('/')).toBe(
        `${root.split(path.sep).join('/')}/packages/ext/manifest.json`
      )

      const printed = logSpy.mock.calls
        .map((call) => String(call[0]))
        .join('\n')
      expect(printed).toMatch(/Workspace root detected/)
    } finally {
      logSpy.mockRestore()
    }
  })
})

// A GitHub tree URL goes through go-git-it, which prints a git version line
// and an unauthenticated rate-limit warning on its own. Those must not reach
// the user unless they asked for --debug.
describe('get-project-path (GitHub source)', () => {
  const url =
    'https://github.com/GoogleChrome/chrome-extensions-samples/tree/main/functional-samples/sample.page-redder'
  const gitVersionLine = 'Using git version 9.9.9 (test)'
  const rateLimitLine =
    'GitHub API rate limit reached, continuing without connectivity check...'

  let stdoutSpy: MockInstance<typeof process.stdout.write>
  let stderrSpy: MockInstance<typeof process.stderr.write>
  let logSpy: MockInstance<typeof console.log>
  let prevDebug: string | undefined
  let prevAuthor: string | undefined

  beforeEach(() => {
    prevDebug = process.env.EXTENSION_DEBUG
    prevAuthor = process.env.EXTENSION_AUTHOR_MODE
    Reflect.deleteProperty(process.env, 'EXTENSION_DEBUG')
    Reflect.deleteProperty(process.env, 'EXTENSION_AUTHOR_MODE')
    stdoutSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((() => true) as never)

    stderrSpy = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((() => true) as never)

    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    stdoutSpy.mockRestore()
    stderrSpy.mockRestore()
    logSpy.mockRestore()
    if (prevDebug === undefined) {
      Reflect.deleteProperty(process.env, 'EXTENSION_DEBUG')
    } else process.env.EXTENSION_DEBUG = prevDebug
    if (prevAuthor === undefined) {
      Reflect.deleteProperty(process.env, 'EXTENSION_AUTHOR_MODE')
    } else process.env.EXTENSION_AUTHOR_MODE = prevAuthor

    vi.doUnmock('go-git-it')
    vi.doUnmock('../zip')
  })

  const writtenTo = (spy: MockInstance<typeof process.stdout.write>) =>
    spy.mock.calls.map((call) => String(call[0])).join('')

  // project.ts reads and writes the url-keyed provenance stamp through ../zip,
  // so a mock that replaces the whole module has to keep those helpers real.
  async function mockZipDownload(downloadAndExtractZip: unknown) {
    const actual = await vi.importActual<typeof import('../zip')>('../zip')

    vi.doMock('../zip', () => ({...actual, downloadAndExtractZip}))
  }

  // Stands in for go-git-it: writes what the real tool writes, then lands
  // the sample where the real clone would.
  function mockNoisyClone() {
    const goGitIt = vi.fn(async (_url: string, cwd: string, text: string) => {
      process.stdout.write(`${text}\n`)
      process.stdout.write(`${gitVersionLine}\n`)
      process.stderr.write(`${rateLimitLine}\n`)
      const dest = path.join(cwd, 'sample.page-redder')
      fs.mkdirSync(dest, {recursive: true})
      fs.writeFileSync(path.join(dest, 'manifest.json'), '{"name":"redder"}')
    })
    vi.doMock('go-git-it', () => ({default: goGitIt}))

    return goGitIt
  }

  it('silences go-git-it noise by default and prints no PATH row', async () => {
    const root = makeTempDir('extjs-github-tree-')
    const cwd = process.cwd()
    const goGitIt = mockNoisyClone()

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')
      const result = await fresh(url)

      expect(goGitIt).toHaveBeenCalledTimes(1)
      expect(fs.realpathSync(result)).toBe(
        fs.realpathSync(path.join(root, 'sample.page-redder'))
      )

      expect(writtenTo(stdoutSpy)).not.toContain(gitVersionLine)
      expect(writtenTo(stderrSpy)).not.toContain(rateLimitLine)

      const logged = logSpy.mock.calls.map((c) => String(c[0])).join('\n')
      expect(logged).toContain('Downloading')
      expect(logged).toContain('Creating a new browser extension')
      expect(logged).not.toContain('PATH')
      expect(logged).not.toContain(
        '/GoogleChrome/chrome-extensions-samples/tree'
      )
    } finally {
      process.chdir(cwd)
    }
  })

  it('lets go-git-it noise through under EXTENSION_DEBUG=1', async () => {
    const root = makeTempDir('extjs-github-tree-debug-')
    const cwd = process.cwd()
    mockNoisyClone()
    process.env.EXTENSION_DEBUG = '1'

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')
      await fresh(url)
      expect(writtenTo(stdoutSpy)).toContain(gitVersionLine)
      expect(writtenTo(stderrSpy)).toContain(rateLimitLine)
    } finally {
      process.chdir(cwd)
    }
  })

  it('restores stdout and falls back to the codeload zip when the clone rejects', async () => {
    const root = makeTempDir('extjs-github-tree-fallback-')
    const cwd = process.cwd()
    const goGitIt = vi.fn(async () => {
      throw new Error('Failed to connect to GitHub: offline')
    })
    vi.doMock('go-git-it', () => ({default: goGitIt}))
    const downloadAndExtractZip = vi.fn(async (zipUrl: string) => {
      expect(zipUrl).toBe(
        'https://codeload.github.com/GoogleChrome/chrome-extensions-samples/zip/main'
      )

      const sample = path.join(
        root,
        'chrome-extensions-samples-main',
        'functional-samples',
        'sample.page-redder'
      )
      fs.mkdirSync(sample, {recursive: true})
      fs.writeFileSync(path.join(sample, 'manifest.json'), '{"name":"redder"}')

      return root
    })
    await mockZipDownload(downloadAndExtractZip)

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')
      const result = await fresh(url)
      expect(downloadAndExtractZip).toHaveBeenCalledTimes(1)
      expect(fs.realpathSync(result)).toBe(
        fs.realpathSync(
          path.join(
            root,
            'chrome-extensions-samples-main',
            'functional-samples',
            'sample.page-redder'
          )
        )
      )

      // The silencer must hand stdout back even when the clone fails.
      process.stdout.write('after-fallback')
      expect(writtenTo(stdoutSpy)).toContain('after-fallback')
    } finally {
      process.chdir(cwd)
    }
  })

  // A folder named after the repo is not the repo. Adopting it built and
  // served an unrelated local project as if it had come from the url.
  const examplesUrl = 'https://github.com/extension-js/templates'

  function strangerNamedExamples(root: string) {
    const stranger = path.join(root, 'templates')
    fs.mkdirSync(stranger, {recursive: true})
    fs.writeFileSync(
      path.join(stranger, 'manifest.json'),
      '{"manifest_version":3,"name":"NOT FROM THE REMOTE","version":"9.9.9"}'
    )

    return stranger
  }

  it('refuses a same-named folder it never recorded as this url download', async () => {
    const root = makeTempDir('extjs-github-stranger-')
    const cwd = process.cwd()
    const stranger = strangerNamedExamples(root)
    const goGitIt = vi.fn(async () => {})
    vi.doMock('go-git-it', () => ({default: goGitIt}))
    const downloadAndExtractZip = vi.fn(async () => root)
    await mockZipDownload(downloadAndExtractZip)

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')
      const error = await fresh(examplesUrl).then(
        () => undefined,
        (reason: Error) => reason
      )

      expect(error?.message).toMatch(/isn't a download from this URL/i)
      expect((error as {code?: string}).code).toBe('E_DESTINATION_NOT_EMPTY')
      expect(goGitIt).not.toHaveBeenCalled()
      expect(downloadAndExtractZip).not.toHaveBeenCalled()
      expect(fs.readdirSync(stranger)).toEqual(['manifest.json'])
    } finally {
      process.chdir(cwd)
    }
  })

  // A tree url lands in a folder named after its last segment, so a folder
  // named after the repo is a bystander the clone result must not fall back to.
  it('does not adopt a repo-named folder the clone did not create', async () => {
    const root = makeTempDir('extjs-github-bystander-')
    const cwd = process.cwd()
    const stranger = strangerNamedExamples(root)
    vi.doMock('go-git-it', () => ({default: vi.fn(async () => {})}))

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')

      await expect(
        fresh(`${examplesUrl}/tree/main/examples/action`)
      ).rejects.toThrow(/Downloaded project folder not found/i)

      expect(fs.readdirSync(stranger)).toEqual(['manifest.json'])
    } finally {
      process.chdir(cwd)
    }
  })

  it('codes a clone that lands no folder as E_PROJECT_DOWNLOAD_EMPTY', async () => {
    const root = makeTempDir('extjs-github-empty-clone-')
    const cwd = process.cwd()
    vi.doMock('go-git-it', () => ({default: vi.fn(async () => {})}))

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')

      await expect(fresh(url)).rejects.toMatchObject({
        code: 'E_PROJECT_DOWNLOAD_EMPTY'
      })
    } finally {
      process.chdir(cwd)
    }
  })

  it('codes an archive without the requested folder as E_PROJECT_DOWNLOAD_EMPTY', async () => {
    const root = makeTempDir('extjs-github-empty-zip-')
    const cwd = process.cwd()
    vi.doMock('go-git-it', () => ({
      default: vi.fn(async () => {
        throw new Error('Failed to connect to GitHub: offline')
      })
    }))

    await mockZipDownload(
      vi.fn(async (zipUrl: string) => {
        if (!zipUrl.endsWith('/zip/main')) throw new Error('HTTP 404 Not Found')

        fs.mkdirSync(path.join(root, 'chrome-extensions-samples-main'), {
          recursive: true
        })

        return root
      })
    )

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')

      await expect(fresh(url)).rejects.toMatchObject({
        code: 'E_PROJECT_DOWNLOAD_EMPTY',
        message: expect.stringContaining('sample.page-redder')
      })
    } finally {
      process.chdir(cwd)
    }
  })

  // The refresh policy for a clone-shaped source: a stamped tree is reused and
  // the run says so, because that tree is the one the user edits and dev
  // watches, so refetching every restart would throw their work away.
  it('reuses a tree stamped with this url and says it did not download', async () => {
    const root = makeTempDir('extjs-github-stamped-')
    const cwd = process.cwd()
    const ours = strangerNamedExamples(root)
    const {REMOTE_SOURCE_PROVENANCE_FILE} =
      await vi.importActual<typeof import('../zip')>('../zip')
    fs.writeFileSync(
      path.join(ours, REMOTE_SOURCE_PROVENANCE_FILE),
      JSON.stringify({source: examplesUrl})
    )

    const goGitIt = vi.fn(async () => {})
    vi.doMock('go-git-it', () => ({default: goGitIt}))

    try {
      process.chdir(root)
      const {getProjectPath: fresh} = await import('../project')
      const result = await fresh(examplesUrl)

      expect(fs.realpathSync(result)).toBe(fs.realpathSync(ours))

      // A trailing slash is the same url, not a stranger's folder.
      expect(fs.realpathSync(await fresh(`${examplesUrl}/`))).toBe(
        fs.realpathSync(ours)
      )

      expect(goGitIt).not.toHaveBeenCalled()

      const logged = logSpy.mock.calls.map((c) => String(c[0])).join('\n')
      expect(logged).toContain('already downloaded here')
      expect(logged).not.toContain('Creating a new browser extension')
    } finally {
      process.chdir(cwd)
    }
  })
})

// codeload answers /zip/<ref> for a branch, a tag and a commit alike, and
// answers /zip/refs/heads/<ref> only for a branch.
describe('githubZipCandidates', () => {
  it('asks for the ref itself so a tag resolves', async () => {
    const {githubZipCandidates} = await import('../project')

    expect(
      githubZipCandidates('https://github.com/owner/repo/tree/v1.2.3/sub')[0]
    ).toEqual({
      zipUrl: 'https://codeload.github.com/owner/repo/zip/v1.2.3',
      ref: 'v1.2.3',
      subdir: 'sub'
    })

    expect(
      githubZipCandidates('https://github.com/owner/repo/tree/main/sub')[0]
    ).toEqual({
      zipUrl: 'https://codeload.github.com/owner/repo/zip/main',
      ref: 'main',
      subdir: 'sub'
    })
  })

  it('leaves a slashed branch name reachable as a later candidate', async () => {
    const {githubZipCandidates} = await import('../project')
    const candidates = githubZipCandidates(
      'https://github.com/owner/repo/tree/release/1.x/sub'
    )

    expect(candidates.map((candidate) => candidate.ref)).toEqual([
      'release',
      'release/1.x',
      'release/1.x/sub'
    ])

    expect(candidates[1].zipUrl).toBe(
      'https://codeload.github.com/owner/repo/zip/release/1.x'
    )

    expect(candidates[1].subdir).toBe('sub')
  })

  it('falls back to main for a repo root url', async () => {
    const {githubZipCandidates} = await import('../project')

    expect(githubZipCandidates('https://github.com/owner/repo')).toEqual([
      {
        zipUrl: 'https://codeload.github.com/owner/repo/zip/main',
        ref: 'main',
        subdir: ''
      }
    ])
  })
})

// A folder with no manifest and no package.json above it. One project below
// is adopted and announced. A folder of projects is refused with the list,
// since a build that picked one wrote a neighbor's dist without a word.
describe('a folder with no manifest and no package.json', () => {
  it('refuses an empty folder and names the directory it looked in', () => {
    const root = makeTempDir('extjs-gps-empty-')

    expect(() => resolveProjectStructureSync(root, {quiet: true})).toThrow(
      /Manifest file not found/
    )

    try {
      resolveProjectStructureSync(root, {quiet: true})
    } catch (error) {
      const message = String((error as Error).message)
      expect(message).toContain(path.join(root, 'manifest.json'))
      expect((error as {code?: string}).code).toBe('E_MANIFEST_NOT_FOUND')
    }

    expect(fs.readdirSync(root)).toEqual([])
  })

  it('refuses a folder of projects and lists them as paths to pass', () => {
    const root = makeTempDir('extjs-gps-neighbors-')

    for (const name of ['chrome', 'hands-free', 'leon']) {
      fs.mkdirSync(path.join(root, name), {recursive: true})
      fs.writeFileSync(
        path.join(root, name, 'manifest.json'),
        JSON.stringify({manifest_version: 3, name, version: '0.1.0'})
      )
    }

    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      expect(() => resolveProjectStructureSync(root)).toThrow(
        /Manifest file not found/
      )

      try {
        resolveProjectStructureSync(root)
      } catch (error) {
        const message = String((error as Error).message)
        expect(message).toContain('one of these workspace packages')

        for (const name of ['chrome', 'hands-free', 'leon']) {
          expect(message).toContain(`extension dev ${name}`)
        }
      }

      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }

    // Nothing was built or written on the author's behalf.
    for (const name of ['chrome', 'hands-free', 'leon']) {
      expect(fs.readdirSync(path.join(root, name))).toEqual(['manifest.json'])
    }
  })

  it('adopts the one project below and says so on the first line', () => {
    const root = makeTempDir('extjs-gps-lone-')
    fs.mkdirSync(path.join(root, 'app'), {recursive: true})
    fs.writeFileSync(path.join(root, 'app', 'manifest.json'), '{}')

    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      const structure = resolveProjectStructureSync(root)
      expect(structure.manifestPath).toBe(
        path.join(root, 'app', 'manifest.json')
      )

      const printed = log.mock.calls.map((call) => String(call[0])).join('\n')
      expect(printed).toContain('Workspace root detected')
      expect(printed).toContain('app')
    } finally {
      log.mockRestore()
    }
  })
})
