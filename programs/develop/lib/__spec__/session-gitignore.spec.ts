import {spawnSync} from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {
  checkIgnoreSource,
  controlPortFilePath,
  ensureSessionArtifactsIgnoreFile,
  ensureSessionStateIgnoreFile,
  ensureSessionStateInProjectGitignore,
  ensureTypesFileInProjectGitignore
} from '../session-paths'

const realpathMode = vi.hoisted(() => ({unexpanded: false}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const realpathSync = ((target: fs.PathLike, options?: never) =>
    realpathMode.unexpanded
      ? String(target)
      : actual.realpathSync(target, options)) as typeof actual.realpathSync
  realpathSync.native = actual.realpathSync.native

  return {...actual, realpathSync, default: {...actual, realpathSync}}
})

const created: string[] = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-gitignore-'))
  created.push(dir)

  return dir
}

afterEach(() => {
  for (const dir of created) {
    try {
      fs.rmSync(dir, {recursive: true, force: true})
    } catch {
      // Ignore
    }
  }

  created.length = 0
})

describe('ensureSessionStateInProjectGitignore', () => {
  it('appends .extension-js to an adopted project gitignore', () => {
    const root = makeTempDir()
    const gitignorePath = path.join(root, '.gitignore')
    fs.writeFileSync(gitignorePath, 'node_modules\ndist\n')

    ensureSessionStateInProjectGitignore(root)

    const contents = fs.readFileSync(gitignorePath, 'utf8')
    expect(contents.startsWith('node_modules\ndist\n')).toBe(true)
    expect(contents.split('\n')).toContain('.extension-js')
  })

  it('is idempotent and respects an existing .extension-js line', () => {
    const root = makeTempDir()
    const gitignorePath = path.join(root, '.gitignore')
    fs.writeFileSync(gitignorePath, 'dist\n.extension-js\n')

    ensureSessionStateInProjectGitignore(root)
    expect(fs.readFileSync(gitignorePath, 'utf8')).toBe('dist\n.extension-js\n')

    fs.writeFileSync(gitignorePath, 'dist\n.extension-js/\n')
    ensureSessionStateInProjectGitignore(root)
    expect(fs.readFileSync(gitignorePath, 'utf8')).toBe(
      'dist\n.extension-js/\n'
    )
  })

  it('appends only once across repeated dev sessions', () => {
    const root = makeTempDir()
    const gitignorePath = path.join(root, '.gitignore')
    fs.writeFileSync(gitignorePath, 'dist')

    ensureSessionStateInProjectGitignore(root)
    const first = fs.readFileSync(gitignorePath, 'utf8')
    ensureSessionStateInProjectGitignore(root)
    const second = fs.readFileSync(gitignorePath, 'utf8')

    expect(second).toBe(first)
    expect(first.match(/\.extension-js/g)?.length).toBe(1)
  })

  // Regression: a monorepo ignores the path once at its root, so appending per
  // project turned every build in a 53-example repo into a dirty working tree.
  it('skips the append when an outer .gitignore already covers the path', () => {
    const repoRoot = makeTempDir()
    const git = (...args: string[]) =>
      spawnSync('git', args, {cwd: repoRoot, stdio: 'ignore'})

    git('init')
    fs.writeFileSync(path.join(repoRoot, '.gitignore'), '.extension-js/\n')
    git('add', '.gitignore')

    const projectPath = path.join(repoRoot, 'examples', 'content')
    fs.mkdirSync(projectPath, {recursive: true})
    const gitignorePath = path.join(projectPath, '.gitignore')
    fs.writeFileSync(gitignorePath, 'dist\n')

    ensureSessionStateInProjectGitignore(projectPath)

    expect(fs.readFileSync(gitignorePath, 'utf8')).toBe('dist\n')
  })

  describe('a rule a clone never sees still gets the line appended', () => {
    const makeRepoProject = () => {
      const repoRoot = fs.realpathSync(makeTempDir())
      const git = (...args: string[]) =>
        spawnSync('git', args, {cwd: repoRoot, stdio: 'ignore'})
      git('init')
      const projectPath = path.join(repoRoot, 'apps', 'ext')
      fs.mkdirSync(projectPath, {recursive: true})
      const gitignorePath = path.join(projectPath, '.gitignore')
      fs.writeFileSync(gitignorePath, 'dist\n')

      return {repoRoot, projectPath, gitignorePath, git}
    }

    it('appends when only .git/info/exclude names the path', () => {
      const {repoRoot, projectPath, gitignorePath} = makeRepoProject()
      fs.appendFileSync(
        path.join(repoRoot, '.git', 'info', 'exclude'),
        '\n.extension-js\n'
      )

      ensureSessionStateInProjectGitignore(projectPath)

      expect(fs.readFileSync(gitignorePath, 'utf8').split('\n')).toContain(
        '.extension-js'
      )
    })

    it('appends when only a global excludes file names the path', () => {
      const {projectPath, gitignorePath, git} = makeRepoProject()
      const globalExcludes = path.join(makeTempDir(), 'global-ignore')
      fs.writeFileSync(globalExcludes, '.extension-js/\n')
      git('config', 'core.excludesFile', globalExcludes)

      ensureSessionStateInProjectGitignore(projectPath)

      expect(fs.readFileSync(gitignorePath, 'utf8').split('\n')).toContain(
        '.extension-js'
      )
    })

    it('appends when the covering root .gitignore is not tracked', () => {
      const {repoRoot, projectPath, gitignorePath} = makeRepoProject()
      fs.writeFileSync(path.join(repoRoot, '.gitignore'), '.extension-js/\n')

      ensureSessionStateInProjectGitignore(projectPath)

      expect(fs.readFileSync(gitignorePath, 'utf8').split('\n')).toContain(
        '.extension-js'
      )
    })

    it('still skips through a symlinked checkout of a tracked rule', () => {
      const {repoRoot, gitignorePath, git} = makeRepoProject()
      fs.writeFileSync(path.join(repoRoot, '.gitignore'), '.extension-js/\n')
      git('add', '.gitignore')
      const link = path.join(makeTempDir(), 'checkout')
      fs.symlinkSync(repoRoot, link, 'junction')

      ensureSessionStateInProjectGitignore(path.join(link, 'apps', 'ext'))

      expect(fs.readFileSync(gitignorePath, 'utf8')).toBe('dist\n')
    })

    it('still skips when the project path is an unexpanded alias of the repo', () => {
      const {repoRoot, gitignorePath, git} = makeRepoProject()
      fs.writeFileSync(path.join(repoRoot, '.gitignore'), '.extension-js/\n')
      git('add', '.gitignore')
      const alias = path.join(makeTempDir(), 'RUNNER~1')
      fs.symlinkSync(repoRoot, alias, 'junction')
      realpathMode.unexpanded = true

      try {
        ensureSessionStateInProjectGitignore(path.join(alias, 'apps', 'ext'))
      } finally {
        realpathMode.unexpanded = false
      }

      expect(fs.readFileSync(gitignorePath, 'utf8')).toBe('dist\n')
    })
  })

  it('never creates a .gitignore where none exists', () => {
    const root = makeTempDir()

    ensureSessionStateInProjectGitignore(root)

    expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false)
  })
})

describe('the append is announced', () => {
  it('prints the gitignore path once the line is added', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-gitignore-say-'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')

    ensureSessionStateInProjectGitignore(dir)
    ensureSessionStateInProjectGitignore(dir)

    const printed = log.mock.calls.map((call) => String(call[0])).join('\n')
    expect(printed).toContain('.extension-js')
    expect(printed).toContain(path.join(dir, '.gitignore'))
    expect(log).toHaveBeenCalledTimes(1)
    log.mockRestore()
    fs.rmSync(dir, {recursive: true, force: true})
  })

  it('keeps the line off stdout when stdout belongs to a machine', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-gitignore-json-'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
    vi.stubEnv('EXTENSION_OUTPUT', 'json')

    try {
      ensureSessionStateInProjectGitignore(dir)

      expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain(
        '.extension-js'
      )

      expect(log).not.toHaveBeenCalled()
      expect(stderr).toHaveBeenCalledTimes(1)
      expect(String(stderr.mock.calls[0][0])).toContain(
        path.join(dir, '.gitignore')
      )
    } finally {
      vi.unstubAllEnvs()
      log.mockRestore()
      stderr.mockRestore()
      fs.rmSync(dir, {recursive: true, force: true})
    }
  })
})

describe('ensureSessionArtifactsIgnoreFile', () => {
  it('says what dist/extension-js is, also where an older run left only the ignore file', () => {
    const root = makeTempDir()
    fs.writeFileSync(path.join(root, 'package.json'), '{}')
    const sessionRoot = path.join(root, 'dist', 'extension-js')
    fs.mkdirSync(sessionRoot, {recursive: true})
    fs.writeFileSync(path.join(sessionRoot, '.gitignore'), '*\n')

    ensureSessionArtifactsIgnoreFile(root)

    const readme = fs.readFileSync(path.join(sessionRoot, 'README.md'), 'utf8')
    expect(readme).toContain('Extension.js writes this folder')
    expect(readme).toContain('ready.json')
    expect(readme).toContain('profiles/')
    expect(fs.readFileSync(path.join(sessionRoot, '.gitignore'), 'utf8')).toBe(
      '*\n'
    )
  })
})

describe('ensureSessionStateIgnoreFile', () => {
  // An adopted repository with no .gitignore of its own gets no appended
  // line, so the folder has to keep its own files out of `git status`.
  it('keeps the control port file out of git status in a repository with no ignore file', () => {
    const root = makeTempDir()
    const git = (...args: string[]) =>
      spawnSync('git', args, {cwd: root, encoding: 'utf8', stdio: 'pipe'})

    git('init', '-q')
    fs.writeFileSync(path.join(root, 'package.json'), '{}')

    const write = () => {
      for (const browser of ['chrome', 'firefox']) {
        const file = controlPortFilePath(root, browser)
        fs.mkdirSync(path.dirname(file), {recursive: true})
        fs.writeFileSync(file, '9333\n')
      }
    }

    write()
    expect(git('status', '--porcelain', '-uall').stdout).toContain(
      '.extension-js/control-port-chrome'
    )

    ensureSessionStateIgnoreFile(root)
    ensureSessionStateIgnoreFile(root)

    expect(
      fs.readFileSync(path.join(root, '.extension-js', '.gitignore'), 'utf8')
    ).toMatch(/^\*$/m)

    expect(git('status', '--porcelain', '-uall').stdout).not.toContain(
      '.extension-js'
    )

    expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false)
  })

  it('leaves an ignore file the project already wrote alone', () => {
    const root = makeTempDir()
    const ignoreFile = path.join(root, '.extension-js', '.gitignore')
    fs.mkdirSync(path.dirname(ignoreFile), {recursive: true})
    fs.writeFileSync(ignoreFile, 'control-token-*\n')

    ensureSessionStateIgnoreFile(root)

    expect(fs.readFileSync(ignoreFile, 'utf8')).toBe('control-token-*\n')
  })
})

describe('checkIgnoreSource', () => {
  it('reads a relative source', () => {
    expect(
      checkIgnoreSource(
        '.gitignore:1:.extension-js/\tapps/ext/.extension-js/\n'
      )
    ).toBe('.gitignore')
  })

  it('keeps the drive letter of an absolute Windows source', () => {
    expect(
      checkIgnoreSource(
        'C:/Users/runneradmin/.config/git/ignore:3:.extension-js/\tapps/.extension-js/\n'
      )
    ).toBe('C:/Users/runneradmin/.config/git/ignore')
  })

  it('returns nothing for output it cannot read', () => {
    expect(checkIgnoreSource('')).toBeUndefined()
  })
})

describe('ensureTypesFileInProjectGitignore', () => {
  it('appends the generated types file to an adopted project gitignore, once', () => {
    const root = makeTempDir()
    const gitignorePath = path.join(root, '.gitignore')
    fs.writeFileSync(gitignorePath, 'node_modules\ndist\n')

    ensureTypesFileInProjectGitignore(root)
    ensureTypesFileInProjectGitignore(root)

    const contents = fs.readFileSync(gitignorePath, 'utf8')
    expect(contents.startsWith('node_modules\ndist\n')).toBe(true)
    expect(contents.match(/^extension-env\.d\.ts$/gm)).toHaveLength(1)
  })

  it('writes no gitignore where the project has none', () => {
    const root = makeTempDir()

    ensureTypesFileInProjectGitignore(root)

    expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false)
  })

  it('leaves the gitignore alone when the repository tracks the file', () => {
    const root = makeTempDir()
    const git = (...args: string[]) =>
      spawnSync('git', args, {cwd: root, stdio: 'ignore'})
    const gitignorePath = path.join(root, '.gitignore')

    git('init')
    fs.writeFileSync(gitignorePath, 'dist\n')
    fs.writeFileSync(path.join(root, 'extension-env.d.ts'), '// types\n')
    git('add', 'extension-env.d.ts')

    ensureTypesFileInProjectGitignore(root)

    expect(fs.readFileSync(gitignorePath, 'utf8')).toBe('dist\n')
  })

  it('skips the append when an outer tracked gitignore covers the file', () => {
    const repoRoot = makeTempDir()
    const git = (...args: string[]) =>
      spawnSync('git', args, {cwd: repoRoot, stdio: 'ignore'})

    git('init')
    fs.writeFileSync(path.join(repoRoot, '.gitignore'), 'extension-env.d.ts\n')
    git('add', '.gitignore')

    const projectPath = path.join(repoRoot, 'examples', 'content')
    fs.mkdirSync(projectPath, {recursive: true})
    const gitignorePath = path.join(projectPath, '.gitignore')
    fs.writeFileSync(gitignorePath, 'dist\n')

    ensureTypesFileInProjectGitignore(projectPath)

    expect(fs.readFileSync(gitignorePath, 'utf8')).toBe('dist\n')
  })
})
