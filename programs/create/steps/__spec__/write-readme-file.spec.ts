import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {writeReadmeFile} from '../write-readme-file'

async function withTempProject(
  setup: (projectPath: string) => Promise<void>,
  body: (projectPath: string) => Promise<void>
) {
  const tmpRoot = await fsp.mkdtemp(
    path.join(os.tmpdir(), 'ext-create-readme-')
  )
  const projectPath = path.join(tmpRoot, 'my-ext')

  try {
    await fsp.mkdir(projectPath, {recursive: true})
    await setup(projectPath)
    await body(projectPath)
  } finally {
    await fsp.rm(tmpRoot, {recursive: true, force: true})
  }
}

const noopLogger = {log() {}, error() {}}

describe('writeReadmeFile', () => {
  it('overwrites an existing README so the project reads as the user’s own', async () => {
    await withTempProject(
      async (projectPath) => {
        await fsp.writeFile(
          path.join(projectPath, 'manifest.json'),
          JSON.stringify({manifest_version: 3, description: 'My Description'})
        )

        await fsp.writeFile(
          path.join(projectPath, 'README.md'),
          '# Upstream Template\n\nMarketing copy from the template repo.\n'
        )
      },
      async (projectPath) => {
        await writeReadmeFile(projectPath, 'my-ext', noopLogger)
        const contents = await fsp.readFile(
          path.join(projectPath, 'README.md'),
          'utf8'
        )
        expect(contents).toContain('# my-ext')
        expect(contents).toContain('> My Description')
        expect(contents).not.toContain('Upstream Template')
        expect(contents).not.toContain('Marketing copy')
      }
    )
  })

  it('says where each build command writes and how to load that folder', async () => {
    await withTempProject(
      async (projectPath) => {
        await fsp.writeFile(
          path.join(projectPath, 'manifest.json'),
          JSON.stringify({manifest_version: 3})
        )
      },
      async (projectPath) => {
        await writeReadmeFile(projectPath, 'my-ext', noopLogger, 'pnpm')
        const contents = await fsp.readFile(
          path.join(projectPath, 'README.md'),
          'utf8'
        )

        // The plain build targets Chromium, so its folder is not dist/chrome.
        expect(contents).toContain(
          '| `pnpm run build` | `dist/chromium` | `chrome://extensions`, turn on Developer mode, Load unpacked |'
        )

        expect(contents).toContain(
          '| `pnpm run build:firefox` | `dist/firefox` | `about:debugging#/runtime/this-firefox`, Load Temporary Add-on, pick `manifest.json` |'
        )

        expect(contents).toContain(
          '| `pnpm run build:edge` | `dist/edge` | `edge://extensions`, turn on Developer mode, Load unpacked |'
        )

        expect(contents).not.toContain('extension.dev')
      }
    )
  })

  it('writes no platform section by default, so a stranger keeps no dead link', async () => {
    await withTempProject(
      async (projectPath) => {
        await fsp.writeFile(
          path.join(projectPath, 'manifest.json'),
          JSON.stringify({manifest_version: 3})
        )
      },
      async (projectPath) => {
        await writeReadmeFile(projectPath, 'my-ext', noopLogger)
        const contents = await fsp.readFile(
          path.join(projectPath, 'README.md'),
          'utf8'
        )
        expect(contents).not.toContain('## Ship it')
        expect(contents).not.toContain('utm_source=create-readme')
        expect(contents).toContain('https://extension.js.org')
      }
    )
  })

  it('embeds public/screenshot.png when present and skips the embed otherwise', async () => {
    await withTempProject(
      async (projectPath) => {
        await fsp.writeFile(
          path.join(projectPath, 'manifest.json'),
          JSON.stringify({manifest_version: 3, description: 'with screenshot'})
        )

        await fsp.mkdir(path.join(projectPath, 'public'), {recursive: true})
        await fsp.writeFile(
          path.join(projectPath, 'public', 'screenshot.png'),
          ''
        )
      },
      async (projectPath) => {
        await writeReadmeFile(projectPath, 'shot-ext', noopLogger)
        const contents = await fsp.readFile(
          path.join(projectPath, 'README.md'),
          'utf8'
        )
        expect(contents).toContain('![screenshot](./public/screenshot.png)')
      }
    )

    await withTempProject(
      async (projectPath) => {
        await fsp.writeFile(
          path.join(projectPath, 'manifest.json'),
          JSON.stringify({manifest_version: 3, description: 'no screenshot'})
        )
      },
      async (projectPath) => {
        await writeReadmeFile(projectPath, 'plain-ext', noopLogger)
        const contents = await fsp.readFile(
          path.join(projectPath, 'README.md'),
          'utf8'
        )
        expect(contents).not.toContain('![screenshot]')
      }
    )
  })

  it('embeds a project-root screenshot.png so the store zip never carries it', async () => {
    await withTempProject(
      async (projectPath) => {
        await fsp.writeFile(
          path.join(projectPath, 'manifest.json'),
          JSON.stringify({manifest_version: 3, description: 'root screenshot'})
        )

        await fsp.writeFile(path.join(projectPath, 'screenshot.png'), '')
      },
      async (projectPath) => {
        await writeReadmeFile(projectPath, 'root-shot-ext', noopLogger)
        const contents = await fsp.readFile(
          path.join(projectPath, 'README.md'),
          'utf8'
        )
        expect(contents).toContain('![screenshot](./screenshot.png)')
        expect(contents).not.toContain('./public/screenshot.png')
      }
    )
  })

  it('omits the description blockquote when manifest has no description', async () => {
    await withTempProject(
      async (projectPath) => {
        await fsp.writeFile(
          path.join(projectPath, 'manifest.json'),
          JSON.stringify({manifest_version: 3})
        )
      },
      async (projectPath) => {
        await writeReadmeFile(projectPath, 'no-desc', noopLogger)
        const contents = await fsp.readFile(
          path.join(projectPath, 'README.md'),
          'utf8'
        )
        expect(contents).toContain('# no-desc')
        expect(contents).not.toMatch(/^>\s/m)
      }
    )
  })
})
