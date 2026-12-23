import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeExtensionProject} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function page(head: string, body: string) {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>\n`
}

async function build(files: Record<string, string>, manifest = {}) {
  const root = writeExtensionProject(tempFolder('extjs-public-page-refs-'), {
    manifest,
    files
  })
  const summary = await buildProject(root, {mode: 'production'})

  return {
    summary,
    said: (summary.warnings || []).filter((line) =>
      line.includes('that the build does not ship')
    )
  }
}

describe('a page in public/ that loads a script or a stylesheet', () => {
  it('names each file no part of the build ships', async () => {
    const {summary, said} = await build({
      'public/team.html': page(
        '<link rel="stylesheet" href="team.css"><link rel="icon" href="absent.ico">',
        '<script type="module" src="team.js"></script><script src="/vendor/lib.js?v=2"></script>'
      ),
      'public/nested/about.html': page('', '<script src="./about.js"></script>')
    })

    expect(summary.errors_count).toBe(0)
    expect(said).toHaveLength(2)
    expect(said[0]).toContain('public/nested/about.html')
    expect(said[0]).toContain('NOT FOUND nested/about.js')
    expect(said[1]).toContain('public/team.html loads 3 files')
    expect(said[1]).toContain('NOT FOUND team.js')
    expect(said[1]).toContain('NOT FOUND team.css')
    expect(said[1]).toContain(
      'NOT FOUND vendor/lib.js (written as /vendor/lib.js?v=2)'
    )

    // Only what stops the page from working is checked, not every link.
    expect(said[1]).not.toContain('absent.ico')
  })

  it('says nothing when public/ or the build ships every file', async () => {
    const {said} = await build(
      {
        'public/team.html': page(
          '<link rel="stylesheet" href="team.css">',
          [
            '<script src="team.js"></script>',
            '<script src="/background/service_worker.js"></script>',
            '<script src="https://cdn.example/lib.js"></script>',
            '<!-- <script src="commented-out.js"></script> -->'
          ].join('')
        ),
        'public/team.js': "console.log('team')\n",
        'public/team.css': '.team { color: red; }\n',
        'background.js': "console.log('background')\n"
      },
      {background: {service_worker: 'background.js'}}
    )

    expect(said).toEqual([])
  })
})
