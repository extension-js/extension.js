import {existsSync} from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {sync as spawnSync} from 'cross-spawn'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {
  fixtureExtensionFiles,
  serveExamplesCatalog
} from './examples-catalog-fixture'

// Scaffolding into a directory that is already someone's repository keeps
// what is theirs: the ignore rules they wrote, the paths they ignore, and a
// branch with history that gets no commit they did not ask for. An empty
// folder and a bare repository with a licence scaffold as they always did.
const savedEnv = {
  GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_SYSTEM: process.env.GIT_CONFIG_SYSTEM,
  EXTENSION_ENV: process.env.EXTENSION_ENV
}

let root = ''
const logs: string[] = []
const logger = {
  log: (...a: unknown[]) => logs.push(a.map(String).join(' ')),
  error: (...a: unknown[]) => logs.push(a.map(String).join(' '))
}

function git(cwd: string, args: string[]): string {
  return String(
    spawnSync('git', args, {cwd, encoding: 'utf8'}).stdout || ''
  ).trim()
}

const OWNER_MCP_CONFIG = '{"mcpServers":{"mine":{"command":"true"}}}'
const OWNER_AGENTS_FILE = 'my own rules'
const TEMPLATE_AGENTS_FILE = '# rules the template ships\n'
const TEMPLATE_MCP_CONFIG = '{"mcpServers":{"shipped":{"command":"true"}}}\n'

async function runCreate(
  dir: string,
  template = 'javascript',
  options: {git?: boolean} = {}
) {
  const {extensionCreate} = await import('../module')

  try {
    await extensionCreate(dir, {
      template,
      install: false,
      ...options,
      cliVersion: '4.1.12',
      logger
    })

    return {ok: true, error: ''}
  } catch (err) {
    return {ok: false, error: String(err)}
  }
}

const R: Record<string, string> = {}

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'extjs-create-existing-'))
  const configPath = path.join(root, 'gitconfig')
  await fs.writeFile(
    configPath,
    '[user]\n\tname = Existing Owner\n\temail = owner@example.com\n[init]\n\tdefaultBranch = main\n'
  )

  process.env.GIT_CONFIG_GLOBAL = configPath
  process.env.GIT_CONFIG_SYSTEM = '/dev/null'
  process.env.EXTENSION_ENV = 'test'

  const adopted = path.join(root, 'adopted')
  await fs.mkdir(path.join(adopted, '.idea'), {recursive: true})
  await fs.mkdir(path.join(adopted, '.github', 'workflows'), {recursive: true})
  git(adopted, ['init', '--quiet'])
  await fs.writeFile(
    path.join(adopted, '.gitignore'),
    '# my rules\n.idea/\n.env.local\n'
  )

  await fs.writeFile(path.join(adopted, '.idea', 'workspace.xml'), '<p/>\n')
  await fs.writeFile(path.join(adopted, '.env.local'), 'SECRET=1\n')
  await fs.writeFile(
    path.join(adopted, '.github', 'workflows', 'ci.yml'),
    'name: ci\n'
  )

  await fs.writeFile(path.join(adopted, 'LICENSE'), 'MIT\n')
  git(adopted, ['add', '--all'])
  git(adopted, [
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '--no-verify',
    '--message',
    'my own first commit'
  ])

  R.adopted = adopted

  const empty = path.join(root, 'empty')
  await fs.mkdir(empty, {recursive: true})
  R.empty = empty

  const bare = path.join(root, 'bare-repo')
  await fs.mkdir(bare, {recursive: true})
  git(bare, ['init', '--quiet'])
  await fs.writeFile(path.join(bare, 'LICENSE'), 'MIT\n')
  R.bare = bare

  for (const dir of [adopted, empty, bare]) {
    const result = await runCreate(dir)
    expect(result, dir).toEqual({ok: true, error: ''})
  }

  R.adoptedLogs = logs.join('\n')

  // A workspace whose own repository has no commit yet, and a package in it.
  const workspace = path.join(root, 'workspace')
  await fs.mkdir(workspace, {recursive: true})
  git(workspace, ['init', '--quiet'])
  R.workspace = workspace
  R.nested = path.join(workspace, 'packages', 'my-extension')
  logs.length = 0
  expect(await runCreate(R.nested)).toEqual({ok: true, error: ''})
  R.nestedLogs = logs.join('\n')

  R.withoutGit = path.join(root, 'without-git')
  logs.length = 0
  expect(await runCreate(R.withoutGit, 'javascript', {git: false})).toEqual({
    ok: true,
    error: ''
  })

  R.withoutGitLogs = logs.join('\n')

  // The same owner file meets both copies: the bundled template, and a
  // catalog template that arrives as an archive.
  const catalog = await serveExamplesCatalog({
    'ships-mcp': {
      ...fixtureExtensionFiles('ships-mcp'),
      '.mcp.json': TEMPLATE_MCP_CONFIG,
      'AGENTS.md': TEMPLATE_AGENTS_FILE
    }
  })

  try {
    process.env.EXTENSION_CREATE_TEMPLATE_URL = catalog.url
    process.env.EXTENSION_ALLOW_HTTP_TEMPLATE = 'true'

    for (const [key, template] of [
      ['mcpBundled', 'javascript'],
      ['mcpCatalog', 'ships-mcp'],
      ['mcpFresh', 'ships-mcp']
    ]) {
      const dir = path.join(root, key)
      await fs.mkdir(dir, {recursive: true})

      if (key !== 'mcpFresh') {
        await fs.writeFile(path.join(dir, '.mcp.json'), OWNER_MCP_CONFIG)
        await fs.writeFile(path.join(dir, 'AGENTS.md'), OWNER_AGENTS_FILE)
      }

      logs.length = 0
      const result = await runCreate(dir, template)
      expect(result, dir).toEqual({ok: true, error: ''})
      R[key] = dir
      R[`${key}Logs`] = logs.join('\n')
    }
  } finally {
    delete process.env.EXTENSION_CREATE_TEMPLATE_URL
    delete process.env.EXTENSION_ALLOW_HTTP_TEMPLATE
    await catalog.close()
  }
}, 300_000)

afterAll(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }

  await fs.rm(root, {recursive: true, force: true})
})

describe('create into a directory that is already a repository', () => {
  it('accounts for the hidden files it keeps', () => {
    expect(R.adoptedLogs).toMatch(/\.gitignore/)
  })

  it('keeps the rules the owner wrote and adds the template rules', async () => {
    const contents = await fs.readFile(
      path.join(R.adopted, '.gitignore'),
      'utf8'
    )
    expect(contents).toContain('# my rules')
    expect(contents).toContain('.idea/')
    expect(contents).toContain('node_modules')
  })

  it('leaves ignored paths out of the index and adds no commit to existing history', () => {
    expect(git(R.adopted, ['ls-files'])).not.toMatch(/\.idea\//)
    expect(git(R.adopted, ['rev-list', '--count', 'HEAD'])).toBe('1')
    expect(existsSync(path.join(R.adopted, 'src', 'manifest.json'))).toBe(true)
  })

  it('still scaffolds and commits an empty folder and a bare repository with a licence', () => {
    expect(existsSync(path.join(R.empty, 'src', 'manifest.json'))).toBe(true)
    expect(git(R.empty, ['rev-list', '--count', 'HEAD'])).toBe('1')
    expect(existsSync(path.join(R.bare, 'src', 'manifest.json'))).toBe(true)
    expect(git(R.bare, ['rev-list', '--count', 'HEAD'])).toBe('1')
  })

  it('creates no repository inside the work tree of another one, and says so', () => {
    expect(existsSync(path.join(R.nested, 'src', 'manifest.json'))).toBe(true)
    expect(existsSync(path.join(R.nested, '.git'))).toBe(false)
    expect(git(R.workspace, ['rev-list', '--all', '--count'])).toBe('0')
    expect(git(R.workspace, ['status', '--porcelain'])).toContain('packages/')
    expect(R.nestedLogs).toMatch(/is inside a git repository/)
  })

  it('leaves git alone when the caller asks for no repository', () => {
    expect(existsSync(path.join(R.withoutGit, 'src', 'manifest.json'))).toBe(
      true
    )

    expect(existsSync(path.join(R.withoutGit, '.git'))).toBe(false)
    expect(existsSync(path.join(R.withoutGit, '.gitignore'))).toBe(true)
    expect(R.withoutGitLogs).not.toMatch(/git repository|git init/)
  })

  it('keeps the MCP client file the owner wrote, byte for byte, and says so', async () => {
    for (const key of ['mcpBundled', 'mcpCatalog']) {
      const kept = await fs.readFile(path.join(R[key], '.mcp.json'), 'utf8')
      expect.soft(kept, key).toBe(OWNER_MCP_CONFIG)
      expect.soft(R[`${key}Logs`], key).toMatch(/already has a .*\.mcp\.json/)
      expect(existsSync(path.join(R[key], 'src', 'manifest.json'))).toBe(true)
    }
  })

  it('keeps the AGENTS.md the owner wrote, byte for byte, and says so', async () => {
    for (const key of ['mcpBundled', 'mcpCatalog']) {
      const kept = await fs.readFile(path.join(R[key], 'AGENTS.md'), 'utf8')
      expect.soft(kept, key).toBe(OWNER_AGENTS_FILE)
      expect.soft(R[`${key}Logs`], key).toMatch(/already has an .*AGENTS\.md/)
    }
  })

  it('keeps the AGENTS.md a template ships', async () => {
    const shipped = await fs.readFile(
      path.join(R.mcpFresh, 'AGENTS.md'),
      'utf8'
    )
    expect(shipped).toBe(TEMPLATE_AGENTS_FILE)
  })

  it('commits the AGENTS.md it writes with the rest of the project', () => {
    expect(git(R.empty, ['ls-files', 'AGENTS.md'])).toBe('AGENTS.md')
    expect(git(R.empty, ['status', '--porcelain'])).toBe('')
  })

  it('still gives a folder without one the MCP client file the template ships', async () => {
    const shipped = await fs.readFile(
      path.join(R.mcpFresh, '.mcp.json'),
      'utf8'
    )
    expect(shipped).toBe(TEMPLATE_MCP_CONFIG)
    expect(R.mcpFreshLogs).not.toMatch(/\.mcp\.json/)
  })
})
