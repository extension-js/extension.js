import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

function write(root: string, rel: string, contents: string) {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, contents)
}

function page(title: string): string {
  return `<!doctype html><html><head><title>${title}</title></head><body><script src="./app.js"></script></body></html>`
}

function project(manifest: Record<string, unknown>) {
  const root = tempFolder('extjs-page-url-suffix-')

  write(
    root,
    'package.json',
    JSON.stringify({private: true, name: 'page-url-suffix', version: '0.0.0'})
  )

  write(
    root,
    'manifest.json',
    JSON.stringify({
      manifest_version: 3,
      name: 'page-url-suffix',
      version: '1.0.0',
      ...manifest
    })
  )

  write(root, 'index.html', page('index'))
  write(root, 'opts.html', page('options'))
  write(root, 'app.js', 'console.log("app")\n')

  return root
}

function filesOf(dist: string): string[] {
  return (fs.readdirSync(dist, {recursive: true}) as string[])
    .filter((file) => fs.statSync(path.join(dist, file)).isFile())
    .map((file) => file.split(path.sep).join('/'))
    .sort()
}

function builtManifest(dist: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(dist, 'manifest.json'), 'utf-8'))
}

const suffixed = {
  action: {default_popup: 'index.html#popup'},
  chrome_url_overrides: {newtab: 'index.html'},
  options_ui: {page: 'opts.html?tab=a#x'}
}

const bare = {
  action: {default_popup: 'index.html'},
  chrome_url_overrides: {newtab: 'index.html'},
  options_ui: {page: 'opts.html'}
}

describe('manifest page keys with a query or a fragment', () => {
  it.each([
    'chrome',
    'firefox'
  ] as const)('builds the pages and keeps the suffix on %s', async (browser) => {
    const root = project(suffixed)
    const summary = await buildProject(root, {mode: 'production', browser})
    const dist = path.join(root, 'dist', browser)
    const manifest = builtManifest(dist)

    expect(summary.errors_count).toBe(0)
    expect(manifest.action).toEqual({default_popup: 'action/index.html#popup'})
    expect(manifest.options_ui).toEqual({page: 'options/index.html?tab=a#x'})
    expect(manifest.chrome_url_overrides).toEqual({
      newtab: 'chrome_url_overrides/newtab.html'
    })

    for (const file of [
      'action/index.html',
      'action/index.js',
      'options/index.html',
      'options/index.js',
      'chrome_url_overrides/newtab.html',
      'chrome_url_overrides/newtab.js'
    ]) {
      expect(fs.existsSync(path.join(dist, file)), file).toBe(true)
    }

    // The compiled page loads its script, so the popup opens to a live page.
    expect(
      fs.readFileSync(path.join(dist, 'action/index.html'), 'utf-8')
    ).toMatch(/<script[^>]+src="[^"]*action\/index\.js"/)
  })

  it.each([
    'chrome',
    'firefox'
  ] as const)('ships what the same manifest ships without the suffix on %s', async (browser) => {
    const withSuffix = project(suffixed)
    const without = project(bare)

    await buildProject(withSuffix, {mode: 'production', browser})
    await buildProject(without, {mode: 'production', browser})

    const suffixedDist = path.join(withSuffix, 'dist', browser)
    const bareDist = path.join(without, 'dist', browser)

    expect(filesOf(suffixedDist)).toEqual(filesOf(bareDist))

    for (const file of filesOf(bareDist)) {
      if (file === 'manifest.json') continue

      expect(
        fs.readFileSync(path.join(suffixedDist, file), 'utf-8'),
        file
      ).toBe(fs.readFileSync(path.join(bareDist, file), 'utf-8'))
    }

    expect(builtManifest(suffixedDist)).toEqual({
      ...builtManifest(bareDist),
      action: {default_popup: 'action/index.html#popup'},
      options_ui: {page: 'options/index.html?tab=a#x'}
    })
  })

  it('builds the split page when a file bears the whole name too', async () => {
    const root = project(suffixed)

    write(root, 'index.html#popup', page('decoy'))

    await buildProject(root, {mode: 'production'})

    const dist = path.join(root, 'dist', 'chrome')

    expect(builtManifest(dist).action).toEqual({
      default_popup: 'action/index.html#popup'
    })

    expect(
      fs.readFileSync(path.join(dist, 'action/index.html'), 'utf-8')
    ).toContain('<title>index</title>')
  })

  it('still fails for a page that is missing', async () => {
    const root = project({action: {default_popup: 'gone.html#popup'}})

    await expect(buildProject(root, {mode: 'production'})).rejects.toThrow(
      'Build failed with errors'
    )
  })
})
