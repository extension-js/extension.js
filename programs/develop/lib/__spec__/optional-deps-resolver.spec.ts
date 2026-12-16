import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '')

let developInstallRoot: string | undefined

vi.mock('../develop-context', () => ({
  resolveDevelopInstallRoot: () => developInstallRoot
}))

function writeJson(filePath: string, value: unknown) {
  fs.mkdirSync(path.dirname(filePath), {recursive: true})
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8')
}

function createPackage(rootDir: string, packageId: string, source: string) {
  const packageDir = path.join(rootDir, 'node_modules', ...packageId.split('/'))
  fs.mkdirSync(packageDir, {recursive: true})
  writeJson(path.join(packageDir, 'package.json'), {
    name: packageId,
    version: '0.0.0',
    main: 'index.js'
  })

  fs.writeFileSync(path.join(packageDir, 'index.js'), source, 'utf8')
}

describe('optional-deps-resolver', () => {
  let projectPath: string
  let runtimePath: string
  let auxPaths: string[]

  beforeEach(() => {
    vi.resetModules()
    projectPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-extjs-project-'))
    runtimePath = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-extjs-runtime-'))
    auxPaths = []
    writeJson(path.join(projectPath, 'package.json'), {name: 'test-project'})
    writeJson(path.join(runtimePath, 'package.json'), {
      name: 'extension-develop',
      version: '0.0.0'
    })

    developInstallRoot = runtimePath
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete process.env.EXTENSION_JS_PACKAGE_MANAGER
    delete process.env.EXTENSION_VERBOSE
    fs.rmSync(projectPath, {recursive: true, force: true})
    fs.rmSync(runtimePath, {recursive: true, force: true})

    for (const extraPath of auxPaths) {
      fs.rmSync(extraPath, {recursive: true, force: true})
    }

    developInstallRoot = undefined
  })

  it('names the Babel a Solid preset cannot reach from where it sits', async () => {
    const {getContractVerificationFailuresFromKnownLocations} = await import(
      '../optional-deps-resolver'
    )
    const {getOptionalDependencyContract} = await import(
      '../optional-deps-contracts'
    )
    const missing = () =>
      getContractVerificationFailuresFromKnownLocations(
        getOptionalDependencyContract('solid'),
        projectPath
      )

    // Extension.js carries its own loader and Babel, the project the presets.
    createPackage(runtimePath, 'babel-loader', '')
    createPackage(runtimePath, '@babel/core', '')
    createPackage(projectPath, 'babel-preset-solid', '')
    createPackage(projectPath, '@babel/preset-typescript', '')
    expect(missing()).toEqual(['@babel/core'])

    createPackage(projectPath, '@babel/core', '')
    expect(missing()).toEqual([])
  })

  it('resolves optional package from project root when already installed', async () => {
    const dependencyId = '@extjs-test/postcss-loader'
    createPackage(
      projectPath,
      dependencyId,
      'module.exports = {name: "postcss-loader"}'
    )

    const {ensureOptionalPackageResolved} = await import(
      '../optional-deps-resolver'
    )
    const resolvedPath = await ensureOptionalPackageResolved({
      integration: 'PostCSS',
      projectPath,
      dependencyId
    })

    expect(resolvedPath).toContain(
      `${path.sep}node_modules${path.sep}@extjs-test${path.sep}postcss-loader${path.sep}index.js`
    )
  })

  it('resolves from extension-develop root when absent from project', async () => {
    const dependencyId = '@extjs-test/postcss-loader'
    createPackage(
      runtimePath,
      dependencyId,
      'module.exports = {name: "postcss-loader"}'
    )

    const {ensureOptionalPackageResolved} = await import(
      '../optional-deps-resolver'
    )
    const resolvedPath = await ensureOptionalPackageResolved({
      integration: 'PostCSS',
      projectPath,
      dependencyId
    })

    expect(resolvedPath).toContain('postcss-loader')
    expect(resolvedPath).toContain('tmp-extjs-runtime-')
  })

  it('resolves from install root package exports', async () => {
    const dependencyId = '@extjs-test/exported-loader'
    const packageDir = path.join(
      runtimePath,
      'node_modules',
      ...dependencyId.split('/')
    )

    fs.mkdirSync(path.join(packageDir, 'dist'), {recursive: true})
    writeJson(path.join(packageDir, 'package.json'), {
      name: dependencyId,
      version: '0.0.0',
      exports: {
        '.': {
          require: './dist/index.cjs'
        }
      }
    })

    fs.writeFileSync(
      path.join(packageDir, 'dist', 'index.cjs'),
      'module.exports = {name: "exported-loader"}',
      'utf8'
    )

    const {ensureOptionalPackageResolved} = await import(
      '../optional-deps-resolver'
    )
    const resolvedPath = await ensureOptionalPackageResolved({
      integration: 'PostCSS',
      projectPath,
      dependencyId
    })

    expect(resolvedPath).toContain(
      `${path.sep}node_modules${path.sep}@extjs-test${path.sep}exported-loader${path.sep}dist${path.sep}index.cjs`
    )
  })

  it('rejects when package is missing everywhere', async () => {
    const {ensureOptionalPackageResolved} = await import(
      '../optional-deps-resolver'
    )

    await expect(
      ensureOptionalPackageResolved({
        integration: 'PostCSS',
        projectPath,
        dependencyId: '@extjs-test/missing'
      })
    ).rejects.toThrow(/could not be resolved/)
  })

  it('codes a package missing everywhere as E_OPTIONAL_DEP_UNRESOLVED on both resolve paths', async () => {
    const {
      ensureOptionalPackageResolved,
      resolveOptionalPackageWithoutInstall
    } = await import('../optional-deps-resolver')

    await expect(
      ensureOptionalPackageResolved({
        integration: 'PostCSS',
        projectPath,
        dependencyId: '@extjs-test/missing'
      })
    ).rejects.toMatchObject({code: 'E_OPTIONAL_DEP_UNRESOLVED'})

    expect(() =>
      resolveOptionalPackageWithoutInstall({
        integration: 'PostCSS',
        projectPath,
        dependencyId: '@extjs-test/missing'
      })
    ).toThrow(expect.objectContaining({code: 'E_OPTIONAL_DEP_UNRESOLVED'}))
  })

  it('codes a package that resolves and then throws on load as E_OPTIONAL_DEP_LOAD on both load paths', async () => {
    createPackage(
      projectPath,
      '@extjs-test/throws-on-load',
      'throw new Error("lane-broken-on-load")'
    )

    const {ensureOptionalModuleLoaded, loadOptionalModuleWithoutInstall} =
      await import('../optional-deps-resolver')

    await expect(
      ensureOptionalModuleLoaded({
        integration: 'Vue',
        projectPath,
        dependencyId: '@extjs-test/throws-on-load'
      })
    ).rejects.toMatchObject({
      code: 'E_OPTIONAL_DEP_LOAD',
      message: expect.stringContaining('could not be loaded'),
      cause: expect.objectContaining({message: 'lane-broken-on-load'})
    })

    expect(() =>
      loadOptionalModuleWithoutInstall({
        integration: 'Vue',
        projectPath,
        dependencyId: '@extjs-test/throws-on-load'
      })
    ).toThrow(
      expect.objectContaining({
        code: 'E_OPTIONAL_DEP_LOAD',
        cause: expect.objectContaining({message: 'lane-broken-on-load'})
      })
    )
  })

  it('carries the cause when a copy outside the project throws on load, on both load paths', async () => {
    createPackage(
      runtimePath,
      '@extjs-test/runtime-throws',
      'throw new Error("runtime-copy-broken")'
    )

    const {ensureOptionalModuleLoaded, loadOptionalModuleWithoutInstall} =
      await import('../optional-deps-resolver')
    const input = {
      integration: 'Vue',
      projectPath,
      dependencyId: '@extjs-test/runtime-throws'
    }
    const coded = expect.objectContaining({
      code: 'E_OPTIONAL_DEP_LOAD',
      message: expect.stringContaining('could not be loaded after it resolved'),
      cause: expect.objectContaining({message: 'runtime-copy-broken'})
    })

    await expect(ensureOptionalModuleLoaded(input)).rejects.toEqual(coded)
    expect(() => loadOptionalModuleWithoutInstall(input)).toThrow(coded)
  })

  it('refuses a broken project copy and never loads another install in its place', async () => {
    const dependencyId = '@extjs-test/broken-in-project'
    process.env.EXTENSION_JS_PACKAGE_MANAGER = 'npm'
    const ranFile = path.join(projectPath, 'ran.txt')

    createPackage(
      projectPath,
      dependencyId,
      `require('node:fs').appendFileSync(${JSON.stringify(ranFile)}, 'ran\\n')
throw new Error('project-copy-broken.\\nRequire stack:\\n- index.js')`
    )

    createPackage(
      runtimePath,
      dependencyId,
      'module.exports = {from: "another-install"}'
    )

    const {ensureOptionalModuleLoaded, loadOptionalModuleWithoutInstall} =
      await import('../optional-deps-resolver')
    const input = {integration: 'Vue', projectPath, dependencyId}
    const brokenEntry = path.join(
      fs.realpathSync(projectPath),
      'node_modules',
      '@extjs-test',
      'broken-in-project',
      'index.js'
    )

    const refusal = await ensureOptionalModuleLoaded(input).then(
      (loaded) => ({loaded}),
      (error) => ({error})
    )

    expect(refusal).not.toHaveProperty('loaded')
    expect((refusal as {error: unknown}).error).toMatchObject({
      code: 'E_OPTIONAL_DEP_LOAD',
      message:
        `[Vue] ${dependencyId} at ${brokenEntry} could not be loaded: project-copy-broken. ` +
        `Reinstall it with: npm install -D ${dependencyId}`,
      cause: expect.objectContaining({
        message: expect.stringContaining('project-copy-broken')
      })
    })

    // One attempt, so a package with side effects on load runs them once.
    expect(fs.readFileSync(ranFile, 'utf8')).toBe('ran\n')

    expect(() => loadOptionalModuleWithoutInstall(input)).toThrow(
      expect.objectContaining({
        code: 'E_OPTIONAL_DEP_LOAD',
        message: expect.stringContaining(
          `at ${brokenEntry} could not be loaded`
        )
      })
    )
  })

  it('still loads the copy of another install when the project has none', async () => {
    const dependencyId = '@extjs-test/only-in-runtime'

    createPackage(
      runtimePath,
      dependencyId,
      'module.exports = {from: "another-install"}'
    )

    const {ensureOptionalModuleLoaded} = await import(
      '../optional-deps-resolver'
    )

    await expect(
      ensureOptionalModuleLoaded({
        integration: 'Vue',
        projectPath,
        dependencyId
      })
    ).resolves.toEqual({from: 'another-install'})
  })

  // A second install outside the project: the folder the command runs in.
  function installOutsideProject(dependencyId: string, source: string) {
    const cwdPath = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-extjs-cwd-'))
    )

    auxPaths.push(cwdPath)
    writeJson(path.join(cwdPath, 'package.json'), {name: 'runs-here'})
    createPackage(cwdPath, dependencyId, source)
    vi.spyOn(process, 'cwd').mockReturnValue(cwdPath)

    return path.join(cwdPath, 'node_modules', ...dependencyId.split('/'))
  }

  it('says which copy failed, why, and which one is used when another install stands in', async () => {
    const dependencyId = '@extjs-test/falls-back'
    const ranFile = path.join(runtimePath, 'ran.txt')

    createPackage(
      runtimePath,
      dependencyId,
      `require('node:fs').appendFileSync(${JSON.stringify(ranFile)}, 'ran\\n')
throw new Error('runtime-copy-broken.\\nRequire stack:\\n- index.js')`
    )

    const brokenEntry = path.join(
      fs.realpathSync(runtimePath),
      'node_modules',
      ...dependencyId.split('/'),
      'index.js'
    )
    const usedEntry = path.join(
      installOutsideProject(
        dependencyId,
        'module.exports = {from: "the-folder-it-runs-in"}'
      ),
      'index.js'
    )
    const printed = vi.spyOn(console, 'log').mockImplementation(() => {})

    const {ensureOptionalModuleLoaded, loadOptionalModuleWithoutInstall} =
      await import('../optional-deps-resolver')
    const input = {integration: 'Vue', projectPath, dependencyId}

    await expect(ensureOptionalModuleLoaded(input)).resolves.toEqual({
      from: 'the-folder-it-runs-in'
    })

    const lines = () =>
      printed.mock.calls
        .map((call) => stripAnsi(String(call[0])))
        .filter((line) => line.includes(dependencyId))

    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toContain(
      `${dependencyId} could not be loaded from ${brokenEntry} (runtime-copy-broken). ` +
        `The copy at ${usedEntry} is used instead.`
    )

    // The broken copy runs once per load, and the line is said once.
    expect(fs.readFileSync(ranFile, 'utf8')).toBe('ran\n')
    expect(loadOptionalModuleWithoutInstall(input)).toEqual({
      from: 'the-folder-it-runs-in'
    })

    expect(lines()).toHaveLength(1)
  })

  it('lists every copy and its cause when each install outside the project throws', async () => {
    const dependencyId = '@extjs-test/broken-everywhere'
    process.env.EXTENSION_JS_PACKAGE_MANAGER = 'npm'

    createPackage(
      runtimePath,
      dependencyId,
      "throw new Error('runtime-copy-broken\\nRequire stack:\\n- index.js')"
    )

    const runtimeEntry = path.join(
      fs.realpathSync(runtimePath),
      'node_modules',
      ...dependencyId.split('/'),
      'index.js'
    )
    const cwdEntry = path.join(
      installOutsideProject(dependencyId, "throw new Error('cwd-copy-broken')"),
      'index.js'
    )
    const printed = vi.spyOn(console, 'log').mockImplementation(() => {})

    const {ensureOptionalModuleLoaded, loadOptionalModuleWithoutInstall} =
      await import('../optional-deps-resolver')
    const input = {integration: 'Vue', projectPath, dependencyId}
    const coded = expect.objectContaining({
      code: 'E_OPTIONAL_DEP_LOAD',
      message:
        `[Vue] ${dependencyId} could not be loaded after it resolved: ` +
        `${runtimeEntry} (runtime-copy-broken), ${cwdEntry} (cwd-copy-broken). ` +
        `Install it with: npm install -D ${dependencyId}`,
      resolvedPath: runtimeEntry,
      cause: expect.objectContaining({
        message: expect.stringContaining('runtime-copy-broken')
      })
    })

    await expect(ensureOptionalModuleLoaded(input)).rejects.toEqual(coded)
    expect(() => loadOptionalModuleWithoutInstall(input)).toThrow(coded)
    expect(printed).not.toHaveBeenCalled()
  })

  it('treats install-root rules as resolved when the project package.json declares the dependency', async () => {
    const dependencyId = '@extjs-test/preact-like'
    writeJson(path.join(projectPath, 'package.json'), {
      name: 'project-using-preact-like',
      dependencies: {[dependencyId]: '^10.0.0'}
    })

    const {getContractVerificationFailuresFromKnownLocations} = await import(
      '../optional-deps-resolver'
    )

    const failures = getContractVerificationFailuresFromKnownLocations(
      {
        id: 'test-preact-like',
        integration: 'PreactLike',
        installPackages: [`${dependencyId}@10.0.0`],
        verificationRules: [{type: 'install-root', packageId: dependencyId}]
      },
      projectPath
    )

    expect(failures).toEqual([])
  })

  it('treats module-context-resolve failures as resolved when the project declares the missing peer', async () => {
    const pluginId = '@extjs-test/plugin-framework-refresh'
    const peerId = '@extjs-test/framework'
    createPackage(
      runtimePath,
      pluginId,
      'module.exports = class FrameworkRefreshPlugin {}'
    )

    writeJson(path.join(projectPath, 'package.json'), {
      name: 'project-with-framework',
      dependencies: {[peerId]: '^1.0.0'}
    })

    const {getContractVerificationFailuresFromKnownLocations} = await import(
      '../optional-deps-resolver'
    )

    const failures = getContractVerificationFailuresFromKnownLocations(
      {
        id: 'test-framework-refresh',
        integration: 'FrameworkRefresh',
        installPackages: [`${pluginId}@1.0.0`, `${peerId}@1.0.0`],
        verificationRules: [
          {type: 'install-root', packageId: pluginId},
          {type: 'install-root', packageId: peerId},
          {
            type: 'module-context-resolve',
            fromPackage: pluginId,
            packageId: peerId
          }
        ]
      },
      projectPath
    )

    expect(failures).toEqual([])
  })

  it('still reports module-context-resolve failures when the project does not declare the missing peer', async () => {
    const pluginId = '@extjs-test/plugin-strict-peer'
    const peerId = '@extjs-test/strict-peer'
    createPackage(
      runtimePath,
      pluginId,
      'module.exports = class StrictPeerPlugin {}'
    )

    writeJson(path.join(projectPath, 'package.json'), {
      name: 'project-without-peer'
    })

    const {getContractVerificationFailuresFromKnownLocations} = await import(
      '../optional-deps-resolver'
    )

    const failures = getContractVerificationFailuresFromKnownLocations(
      {
        id: 'test-strict-peer',
        integration: 'StrictPeer',
        installPackages: [`${pluginId}@1.0.0`, `${peerId}@1.0.0`],
        verificationRules: [
          {type: 'install-root', packageId: pluginId},
          {
            type: 'module-context-resolve',
            fromPackage: pluginId,
            packageId: peerId
          }
        ]
      },
      projectPath
    )

    expect(failures).toEqual([peerId])
  })

  it('still reports install-root failures when the project package.json does not declare the dependency', async () => {
    const dependencyId = '@extjs-test/never-installed'

    const {getContractVerificationFailuresFromKnownLocations} = await import(
      '../optional-deps-resolver'
    )

    const failures = getContractVerificationFailuresFromKnownLocations(
      {
        id: 'test-never-installed',
        integration: 'NeverInstalled',
        installPackages: [`${dependencyId}@1.0.0`],
        verificationRules: [{type: 'install-root', packageId: dependencyId}]
      },
      projectPath
    )

    expect(failures).toEqual([dependencyId])
  })

  function writeLockfile(rootDir: string, pm: 'pnpm' | 'yarn' | 'npm' | 'bun') {
    const lockfileByPm: Record<string, string> = {
      pnpm: 'pnpm-lock.yaml',
      yarn: 'yarn.lock',
      npm: 'package-lock.json'
    }

    if (pm === 'bun') {
      process.env.EXTENSION_JS_PACKAGE_MANAGER = 'bun'

      return
    }

    fs.writeFileSync(path.join(rootDir, lockfileByPm[pm]), '', 'utf8')
  }

  it('default-mode error is a single human-readable line carrying a pnpm install hint', async () => {
    delete process.env.EXTENSION_VERBOSE
    writeLockfile(projectPath, 'pnpm')

    const {ensureOptionalPackageResolved} = await import(
      '../optional-deps-resolver'
    )

    let message = ''

    try {
      await ensureOptionalPackageResolved({
        integration: 'SASS',
        projectPath,
        dependencyId: '@extjs-test/missing-sass'
      })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }

    expect(message.split('\n')).toHaveLength(1)
    expect(message).not.toContain('{')
    expect(message).toContain('[SASS]')
    expect(message).toContain('@extjs-test/missing-sass')
    expect(message).toContain('pnpm add -D @extjs-test/missing-sass')
  })

  it('install hint adapts to the detected package manager (pnpm vs npm)', async () => {
    delete process.env.EXTENSION_VERBOSE

    const captureMessage = async () => {
      const {ensureOptionalPackageResolved} = await import(
        '../optional-deps-resolver'
      )

      try {
        await ensureOptionalPackageResolved({
          integration: 'SASS',
          projectPath,
          dependencyId: '@extjs-test/missing-sass'
        })
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }

      return ''
    }

    writeLockfile(projectPath, 'pnpm')
    const pnpmMessage = await captureMessage()
    expect(pnpmMessage).toContain('pnpm add -D @extjs-test/missing-sass')

    fs.rmSync(path.join(projectPath, 'pnpm-lock.yaml'), {force: true})
    vi.resetModules()
    writeLockfile(projectPath, 'npm')
    const npmMessage = await captureMessage()
    expect(npmMessage).toContain('npm install -D @extjs-test/missing-sass')
    expect(npmMessage).not.toContain('add -D')
  })

  it('verbose-mode error still carries the structured payload that round-trips through JSON.parse', async () => {
    process.env.EXTENSION_VERBOSE = '1'
    writeLockfile(projectPath, 'pnpm')

    const {ensureOptionalPackageResolved} = await import(
      '../optional-deps-resolver'
    )

    let message = ''

    try {
      await ensureOptionalPackageResolved({
        integration: 'SASS',
        projectPath,
        dependencyId: '@extjs-test/missing-sass'
      })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }

    const newlineIndex = message.indexOf('\n')
    expect(newlineIndex).toBeGreaterThan(0)
    const jsonBody = message.slice(newlineIndex + 1)
    const parsed = JSON.parse(jsonBody)

    expect(Object.keys(parsed).sort()).toEqual(
      [
        'contractId',
        'dependencyId',
        'installDependencies',
        'integration',
        'missing',
        'projectPath',
        'resolutionBases',
        'verifyPackageIds'
      ].sort()
    )

    expect(parsed.dependencyId).toBe('@extjs-test/missing-sass')
  })

  it('routes the without-install load path through the same dual-mode hint', async () => {
    delete process.env.EXTENSION_VERBOSE
    writeLockfile(projectPath, 'yarn')

    const {resolveOptionalPackageWithoutInstall} = await import(
      '../optional-deps-resolver'
    )

    let message = ''

    try {
      resolveOptionalPackageWithoutInstall({
        integration: 'SASS',
        projectPath,
        dependencyId: '@extjs-test/missing-sass'
      })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }

    expect(message.split('\n')).toHaveLength(1)
    expect(message).toContain('yarn add -D')
  })

  it('install hint matches each detectable package manager (pnpm/yarn/npm/bun)', async () => {
    delete process.env.EXTENSION_VERBOSE

    const expectations: Array<{
      pm: 'pnpm' | 'yarn' | 'npm' | 'bun'
      hint: string
    }> = [
      {pm: 'pnpm', hint: 'pnpm add -D @extjs-test/missing-sass'},
      {pm: 'yarn', hint: 'yarn add -D @extjs-test/missing-sass'},
      {pm: 'npm', hint: 'npm install -D @extjs-test/missing-sass'},
      {pm: 'bun', hint: 'bun add -D @extjs-test/missing-sass'}
    ]

    for (const {pm, hint} of expectations) {
      const pmProjectPath = fs.mkdtempSync(
        path.join(os.tmpdir(), 'tmp-extjs-pm-')
      )
      auxPaths.push(pmProjectPath)
      writeJson(path.join(pmProjectPath, 'package.json'), {name: 'pm-project'})
      writeLockfile(pmProjectPath, pm)
      vi.resetModules()

      const {ensureOptionalPackageResolved} = await import(
        '../optional-deps-resolver'
      )

      let message = ''

      try {
        await ensureOptionalPackageResolved({
          integration: 'SASS',
          projectPath: pmProjectPath,
          dependencyId: '@extjs-test/missing-sass'
        })
      } catch (error) {
        message = error instanceof Error ? error.message : String(error)
      }

      expect(message, `hint for ${pm}`).toContain(hint)
      delete process.env.EXTENSION_JS_PACKAGE_MANAGER
    }
  })

  it('loads optional module with adapter after deterministic resolution', async () => {
    const dependencyId = '@extjs-test/plugin-react-refresh'
    createPackage(
      runtimePath,
      dependencyId,
      'module.exports = { default: class ReactRefreshPlugin {} }'
    )

    const {ensureOptionalModuleLoaded} = await import(
      '../optional-deps-resolver'
    )
    const pluginCtor = await ensureOptionalModuleLoaded<unknown>({
      integration: 'React',
      projectPath,
      dependencyId,
      installDependencies: [dependencyId],
      verifyPackageIds: [dependencyId],
      moduleAdapter: (mod: unknown) =>
        (mod as {default?: unknown}).default || mod
    })

    expect(typeof pluginCtor).toBe('function')
  })
})
