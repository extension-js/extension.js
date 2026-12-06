import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {
  AGENTS_BLOCK_START,
  mergeAgentsFile,
  renderAgentsBlock
} from '../../../extension/helpers/docs-snapshot'
import type {ScaffoldPackageManager} from '../../lib/package-manager'
import {renderAgentsFile, writeAgentsFile} from '../write-agents-file'

const noopLogger = {log: () => {}, error: () => {}}
const npmInput = {template: 'javascript', packageManager: 'npm'} as const

let projectPath = ''

beforeEach(async () => {
  projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'extjs-agents-'))
  await fs.mkdir(path.join(projectPath, 'src'))
  await fs.writeFile(path.join(projectPath, 'src', 'manifest.json'), '{}')
})

afterEach(async () => {
  await fs.rm(projectPath, {recursive: true, force: true})
})

const readAgentsFile = () =>
  fs.readFile(path.join(projectPath, 'AGENTS.md'), 'utf8')

describe('writeAgentsFile', () => {
  it('names the manifest the project has and writes no CLAUDE.md', async () => {
    await writeAgentsFile(projectPath, npmInput, noopLogger)

    expect(await readAgentsFile()).toContain(
      '`src/manifest.json` is the source'
    )

    expect((await fs.readdir(projectPath)).sort()).toEqual(['AGENTS.md', 'src'])
  })

  it('leaves an AGENTS.md that is already there byte for byte', async () => {
    await fs.writeFile(path.join(projectPath, 'AGENTS.md'), 'mine')
    await writeAgentsFile(projectPath, npmInput, noopLogger)

    expect(await readAgentsFile()).toBe('mine')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'fails with the write code when the folder takes no file',
    async () => {
      await fs.chmod(projectPath, 0o555)

      try {
        await expect(
          writeAgentsFile(projectPath, npmInput, noopLogger)
        ).rejects.toMatchObject({
          code: 'E_DESTINATION_NOT_WRITABLE',
          message: expect.stringContaining("Couldn't write")
        })
      } finally {
        await fs.chmod(projectPath, 0o755)
      }
    }
  )
})

describe('renderAgentsFile', () => {
  it.each<[ScaffoldPackageManager, string, string]>([
    ['npm', '`npm run dev`', '`npx extension doctor`'],
    ['pnpm', '`pnpm run dev`', '`pnpm exec extension doctor`'],
    ['yarn', '`yarn run dev`', '`yarn run extension doctor`'],
    ['bun', '`bun run dev`', '`bunx extension doctor`'],
    ['deno', '`deno task dev`', '`deno task --eval "extension doctor"`']
  ])('runs the installed CLI through %s', (packageManager, dev, doctor) => {
    const text = renderAgentsFile('src/manifest.json', {
      template: 'javascript',
      packageManager
    })

    expect(text).toContain(dev)
    expect(text).toContain(doctor)
  })

  it('points a monorepo at its extension package, and docs at the root', () => {
    const text = renderAgentsFile('packages/extension/src/manifest.json', {
      template: 'sidebar-monorepo-nx',
      packageManager: 'pnpm'
    })

    expect(text).toContain('extension dev packages/extension --allow-control`')
    expect(text).toContain('extension storage get packages/extension`')
    expect(text).toContain('Never edit `packages/extension/dist/`')
    expect(text).toContain('`pnpm exec extension docs`')
  })

  // An agent loads the file in every session.
  it('stays within 25 lines', () => {
    const text = renderAgentsFile('src/manifest.json', npmInput)

    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(25)
  })

  it('keeps its text when extension docs adds its block, once', () => {
    const text = renderAgentsFile('src/manifest.json', npmInput)
    const block = renderAgentsBlock('.extension-js-docs', '4.4.4')
    const first = mergeAgentsFile(text, block)
    const second = mergeAgentsFile(first.content, block)

    expect(first.content.startsWith(text)).toBe(true)
    expect(second.change).toBe('unchanged')
    expect(second.content.split(AGENTS_BLOCK_START)).toHaveLength(2)
  })
})
