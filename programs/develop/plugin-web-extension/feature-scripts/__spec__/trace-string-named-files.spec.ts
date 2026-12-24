import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {writeProjectFiles} from '../../../__spec__/helpers/extension-project'
import {asCompiler, type TapCallback} from '../../__spec__/helpers/rspack-fakes'
import {
  extractMarkupAttributePaths,
  extractPageLinkLiterals,
  extractPagePathLiterals,
  TraceRuntimeLoadedFiles
} from '../steps/trace-runtime-loaded-files'

// A diagnostic as the step under test reports it.
type Reported = Error & {file?: string}

// An asset as the fake compilation keeps it.
type EmittedAsset = {name: string; source: {source(): string | Buffer}}

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, {recursive: true, force: true})
  }
})

const MANIFEST = {
  action: {default_popup: 'popup/popup.html'},
  options_ui: {page: 'options/options.html'},
  background: {service_worker: 'background.js'}
}

function createTempProject(
  files: Record<string, string>,
  manifest: Record<string, unknown> = MANIFEST
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-string-named-'))
  tempDirs.push(dir)
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({manifest_version: 3, name: 'fixture', ...manifest}),
    'utf8'
  )

  writeProjectFiles(dir, {
    'popup/popup.html': '',
    'options/options.html': '',
    'background.js': '',
    ...files
  })

  return dir
}

async function runTrace(
  projectDir: string,
  assets: Record<string, string>,
  options: {
    browser?: 'chrome' | 'firefox'
    mode?: 'production' | 'development'
    modules?: string[]
  } = {}
) {
  const emitted = new Map<string, EmittedAsset>(
    Object.entries(assets).map(([name, src]) => [
      name,
      {name, source: {source: () => src}}
    ])
  )
  const given = new Set(emitted.keys())
  const compilation = {
    warnings: [] as Reported[],
    errors: [] as Reported[],
    fileDependencies: new Set<string>(),
    missingDependencies: new Set<string>(),
    modules: (options.modules ?? []).map((rel) => ({
      resource: path.join(projectDir, rel)
    })),
    entrypoints: new Map(),
    getAsset: (name: string) => emitted.get(name),
    getAssets: () => Array.from(emitted.values()),
    emitAsset: (name: string, source: EmittedAsset['source']) => {
      emitted.set(name, {name, source})
    },
    updateAsset: (name: string, source: EmittedAsset['source']) => {
      emitted.set(name, {name, source})
    },
    createChildCompiler: () => {
      throw new Error('unexpected child compilation in a unit fixture')
    },
    hooks: {
      processAssets: {tapPromise: (_opts: unknown, fn: TapCallback) => fn()}
    }
  }
  const compiler = asCompiler({
    options: {entry: {}, mode: options.mode ?? 'production'},
    hooks: {
      thisCompilation: {tap: (_n: string, fn: TapCallback) => fn(compilation)}
    }
  })

  new TraceRuntimeLoadedFiles({
    manifestPath: path.join(projectDir, 'manifest.json'),
    browser: options.browser ?? 'chrome'
  }).apply(compiler)

  await Promise.resolve()

  const textOf = (name: string) =>
    String(emitted.get(name)?.source.source() ?? '')
  // The files the trace added to what the build had emitted.
  const shipped = [...emitted.keys()].filter((name) => !given.has(name)).sort()
  const watched = [...compilation.fileDependencies]
    .map((file) => path.relative(projectDir, file).replace(/\\/g, '/'))
    .sort()

  return {emitted, compilation, textOf, shipped, watched}
}

const WORKER = 'background/service_worker.js'
const POPUP_SCRIPT = 'action/index.js'
// The popup and options pages as the build emits them, away from where
// their author wrote them.
const popup = (body = '') => ({
  'action/index.html': `<html><body>${body}<script src="/action/index.js"></script></body></html>`
})
const options = (body = '') => ({
  'options/index.html': `<html><body>${body}<script src="/options/index.js"></script></body></html>`
})

describe('reading a page spelled as a path', () => {
  it('reads a whole string and the run of a template a query follows', () => {
    const source = [
      'const a = "api-panel/api-panel.html"',
      "const b = '/pages/deep/help.html'",
      `open(\`\${origin}/panel/custom.html?providerId=\${id}\`)`,
      'open(`views/list.html#top`)',
      'const c = "./views/../odd.html"',
      '// const d = "commented/out.html"'
    ].join('\n')

    expect(extractPagePathLiterals(source)).toEqual([
      'api-panel/api-panel.html',
      '/pages/deep/help.html',
      '/panel/custom.html',
      'views/list.html'
    ])
  })

  it('leaves a bare name, prose, a remote address and other files alone', () => {
    const source = [
      'const a = "privacy.html"',
      'const b = "./privacy.html"',
      'const c = "Open settings/page.html to continue"',
      'const d = "https://example.com/docs/page.html"',
      'const e = "//cdn.example.com/docs/page.html"',
      'const f = "data/list.json"',
      `const g = \`\${folder}/page.html\``,
      'const h = "page.html.bak/x"'
    ].join('\n')

    expect(extractPagePathLiterals(source)).toEqual([])
  })
})

describe('reading the markup a string holds', () => {
  it('reads src, href and poster of each tag, in any quote style', () => {
    const source = [
      `a.innerHTML = '<img src="../../assets/sun.svg" alt="light">'`,
      'b.innerHTML = "<img src=\\"icons/moon.svg\\">"',
      `c.innerHTML = \`<video class="\${cls}" src="media/clip.mp4" poster="media/still.png"></video>\``,
      `d.innerHTML = "<a href='/docs/guide.html?tab=1#top'>Guide</a>"`,
      `e.innerHTML = '<link rel="stylesheet" href="theme.css">'`
    ].join('\n')

    expect(extractMarkupAttributePaths(source)).toEqual([
      '../../assets/sun.svg',
      'icons/moon.svg',
      'media/clip.mp4',
      'media/still.png',
      '/docs/guide.html?tab=1#top',
      'theme.css'
    ])
  })

  it('leaves code, scripts, remote files and built values alone', () => {
    const source = [
      'for (let i = 0; i < n; i++) { const src = "icons/a.png" }',
      'if (a < b) el.src = "icons/b.png"',
      `a.innerHTML = '<script src="lib/widget.js"></script>'`,
      `b.innerHTML = '<img src="https://example.com/a.png">'`,
      `c.innerHTML = '<img src="//example.com/a.png">'`,
      `d.innerHTML = \`<img src="\${base}/a.png">\``,
      `e.innerHTML = '<img data-src="icons/lazy.png">'`,
      `f.innerHTML = '<a href="#top">Top</a><a href="mailto:a@b.co">Mail</a>'`,
      `g.innerHTML = '<a href="notes.md">Notes</a>'`,
      `// h.innerHTML = '<img src="icons/commented.png">'`
    ].join('\n')

    expect(extractMarkupAttributePaths(source)).toEqual([])
  })
})

describe('reading the links of a page', () => {
  it('reads the local pages an anchor, an area or a form names', () => {
    const html = [
      '<a class="x" href="privacy.html">Privacy</a>',
      `<area shape="rect" href='../help/map.html#north'>`,
      '<form method="get" action="search.html?q=1"></form>',
      '<a href="privacy.html">Again</a>'
    ].join('\n')

    expect(extractPageLinkLiterals(html)).toEqual([
      'privacy.html',
      '../help/map.html#north',
      'search.html?q=1'
    ])
  })

  it('leaves a fragment, a mail link, a remote page and a file alone', () => {
    const html = [
      '<a href="#section">Jump</a>',
      '<a href="?tab=2">Tab</a>',
      '<a href="mailto:someone@example.com">Mail</a>',
      '<a href="https://example.com/page.html">Remote</a>',
      '<a href="//example.com/page.html">Remote</a>',
      '<a href="files/manual.pdf">Manual</a>',
      '<a data-href="hidden.html">Data</a>',
      '<button formaction="post.html">Send</button>',
      '<!-- <a href="old.html">Old</a> -->'
    ].join('\n')

    expect(extractPageLinkLiterals(html)).toEqual([])
  })
})

describe('a page a constant path names', () => {
  const PANEL = {
    'api-panel/api-panel.html':
      '<link rel="stylesheet" href="api-panel.css"><script src="api-panel.js"></script>',
    'api-panel/api-panel.css': 'body{background:url(bg.png)}',
    'api-panel/api-panel.js': 'console.log("panel")',
    'api-panel/bg.png': 'PNG'
  }

  it('ships the page a folded template names, with what it loads', async () => {
    const dir = createTempProject(PANEL)
    const {shipped, compilation, watched} = await runTrace(dir, {
      [WORKER]: `let e=chrome.runtime.getURL("").replace(/\\/$/,"");reply(\`\${e}/api-panel/api-panel.html?providerId=\${t.id}\`)`
    })

    expect(shipped).toEqual([
      'api-panel/api-panel.css',
      'api-panel/api-panel.html',
      'api-panel/api-panel.js',
      'api-panel/bg.png'
    ])

    expect(watched).toContain('api-panel/api-panel.html')
    expect(compilation.warnings).toHaveLength(0)
  })

  it.each([
    'chrome',
    'firefox'
  ] as const)('ships the page a kept constant names, on %s', async (browser) => {
    const dir = createTempProject(PANEL)
    const {shipped, compilation} = await runTrace(
      dir,
      {
        [WORKER]:
          'const CUSTOM_API_PANEL_PATH = "api-panel/api-panel.html"\nreply(origin + "/" + CUSTOM_API_PANEL_PATH)'
      },
      {browser}
    )

    expect(shipped).toContain('api-panel/api-panel.html')
    expect(shipped).toContain('api-panel/api-panel.css')
    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships a page a page script names beside itself, where it asks', async () => {
    const dir = createTempProject({
      'popup/views/help.html':
        '<img src="help.png"><img src="/shared/logo.png">',
      'popup/views/help.png': 'PNG',
      'shared/logo.png': 'PNG'
    })
    const {shipped, compilation} = await runTrace(dir, {
      ...popup(),
      [POPUP_SCRIPT]: 'location.href = "views/help.html"'
    })

    // The popup runs from action/, so the page and its image ship there.
    expect(shipped).toEqual([
      'action/views/help.html',
      'action/views/help.png',
      'shared/logo.png'
    ])

    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships nothing for a path with no file or a source, and the page a bare name holds', async () => {
    const dir = createTempProject({
      'privacy.html': '',
      'package.json': '{}',
      'README.md': '',
      'src/app.ts': 'export {}',
      'node_modules/pkg/demo/page.html': '',
      '.cache/kept/page.html': '',
      'dist/chrome/old/page.html': '',
      'public/static/page.html': '',
      'pages/about.html': '<p>about</p>'
    })
    const {shipped, compilation} = await runTrace(dir, {
      [WORKER]: [
        'const a = "privacy.html"',
        'const b = "package.json"',
        'const c = "README.md"',
        'const d = "src/app.ts"',
        'const e = "node_modules/pkg/demo/page.html"',
        'const f = ".cache/kept/page.html"',
        'const g = "dist/chrome/old/page.html"',
        'const h = "public/static/page.html"',
        'const i = "missing/page.html"',
        'const j = "https://example.com/docs/page.html"',
        'const k = "pages/about.html"'
      ].join('\n')
    })

    // A helper of the project may open the bare name, which proves no call.
    expect(shipped).toEqual(['privacy.html'])
    expect(compilation.warnings).toHaveLength(0)
  })

  it('leaves a page the manifest ships to the step that keeps its path', async () => {
    const dir = createTempProject({'popup/popup.html': '<p>source</p>'})
    const {emitted, compilation} = await runTrace(dir, {
      ...popup('<p>built</p>'),
      [WORKER]: 'const page = "popup/popup.html"'
    })

    // Never the source as written: the compiled page answers at that path.
    expect(String(emitted.get('popup/popup.html')?.source.source())).toContain(
      '<p>built</p>'
    )

    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships nothing for a module a development bundle names', async () => {
    const dir = createTempProject({'views/panel.html': '<p>panel</p>'})
    const {shipped} = await runTrace(
      dir,
      {[WORKER]: '__webpack_modules__["./views/panel.html"] = 1'},
      {mode: 'development', modules: ['views/panel.html']}
    )

    expect(shipped).toEqual([])
  })
})

describe('a file the markup in a string asks for', () => {
  const ICONS = {
    'assets/images/sun.svg': '<svg id="sun"/>',
    'assets/images/moon.svg': '<svg id="moon"/>'
  }
  const THEMES =
    `const themes={light:{icon:'<img src="../../assets/images/sun.svg" alt="light">'},` +
    `dark:{icon:'<img src="../../assets/images/moon.svg" alt="dark">'}};t.innerHTML=themes[k].icon`

  it.each([
    'chrome',
    'firefox'
  ] as const)('ships an image where the moved page asks for it, on %s', async (browser) => {
    const dir = createTempProject(ICONS)
    const {shipped, compilation, watched, textOf} = await runTrace(
      dir,
      {...popup(), [POPUP_SCRIPT]: THEMES},
      {browser}
    )

    // A path that climbs above the root is clamped to the root.
    expect(shipped).toEqual(['assets/images/moon.svg', 'assets/images/sun.svg'])
    expect(textOf('assets/images/sun.svg')).toBe('<svg id="sun"/>')
    expect(textOf(POPUP_SCRIPT)).toBe(THEMES)
    expect(watched).toContain('assets/images/sun.svg')
    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships a file kept beside the page under the folder the page moved to', async () => {
    const dir = createTempProject({
      'popup/icons/star.png': 'STAR',
      'popup/icons/lock.svg': '<svg id="lock"/>',
      'popup/theme.css': 'body{background:url(icons/back.png)}',
      'popup/icons/back.png': 'BACK'
    })
    const {shipped, compilation} = await runTrace(dir, {
      ...popup(),
      [POPUP_SCRIPT]: `a.innerHTML = \`<link rel="stylesheet" href="theme.css"><img class="\${c}" src="icons/star.png"><img src="icons/lock.svg">\``
    })

    expect(shipped).toEqual([
      'action/icons/back.png',
      'action/icons/lock.svg',
      'action/icons/star.png',
      'action/theme.css'
    ])

    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships once for each folder a shared script is run from', async () => {
    const dir = createTempProject({'assets/logo.png': 'LOGO'})
    const shared = `a.innerHTML = '<img src="../assets/logo.png">'`
    const {shipped, compilation} = await runTrace(dir, {
      ...popup(),
      ...options(),
      [POPUP_SCRIPT]: shared,
      'options/index.js': shared
    })

    expect(shipped).toEqual(['assets/logo.png'])
    expect(compilation.warnings).toHaveLength(0)
  })

  it('reads a path with a leading slash from the root, whatever runs it', async () => {
    const dir = createTempProject({'assets/logo.png': 'LOGO'})
    const {shipped, compilation} = await runTrace(dir, {
      [WORKER]: `send('<img src="/assets/logo.png?v=2">')`
    })

    expect(shipped).toEqual(['assets/logo.png'])
    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships at the root and says so when no page runs the script', async () => {
    const dir = createTempProject({'assets/logo.png': 'LOGO'})
    const {shipped, compilation} = await runTrace(dir, {
      [WORKER]: `send('<img src="../assets/logo.png">')`
    })

    expect(shipped).toEqual(['assets/logo.png'])
    expect(compilation.warnings.map((warning) => warning.name)).toEqual([
      'MarkupStringFileAddressGuessed'
    ])

    const said = compilation.warnings[0].message

    expect(said).toContain('assets/logo.png')
    expect(said).toContain('public/')
    expect(compilation.warnings[0].file).toBe(WORKER)
  })

  it('names a file the build may not copy, and public/ as the way out', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-outside-'))
    tempDirs.push(outside)
    fs.writeFileSync(path.join(outside, 'secret.png'), 'SECRET')

    const dir = createTempProject({'assets/keep.txt': ''})
    fs.symlinkSync(
      path.join(outside, 'secret.png'),
      path.join(dir, 'assets/linked.png')
    )

    const {shipped, compilation} = await runTrace(dir, {
      ...popup(),
      [POPUP_SCRIPT]: `a.innerHTML = '<img src="../assets/linked.png">'`
    })

    expect(shipped).toEqual([])
    expect(compilation.warnings.map((warning) => warning.name)).toEqual([
      'CodeNamedFileNotShipped'
    ])

    expect(compilation.warnings[0].message).toContain('assets/linked.png')
    expect(compilation.warnings[0].message).toContain('public/')
  })

  it('ships nothing for a script, a tooling file or a missing file', async () => {
    const dir = createTempProject({
      'popup/lib/widget.js': 'self.widget = 1',
      'popup/app.ts': 'export {}',
      'package.json': '{}',
      'popup/package.json': '{}',
      'popup/tsconfig.json': '{}',
      'popup/vite.config.json': '{}',
      'popup/package-lock.json': '{}',
      'popup/README.md': '',
      'node_modules/pkg/logo.png': 'PNG',
      '.github/logo.png': 'PNG'
    })
    const {shipped, compilation} = await runTrace(dir, {
      ...popup(),
      [POPUP_SCRIPT]: [
        `a.innerHTML = '<script src="lib/widget.js"></script>'`,
        `b.innerHTML = '<script src="app.ts"></script>'`,
        `c.innerHTML = '<a href="package.json">Package</a>'`,
        `d.innerHTML = '<a href="../package.json">Package</a>'`,
        `e.innerHTML = '<a href="../manifest.json">Manifest</a>'`,
        `f.innerHTML = '<a href="tsconfig.json">Config</a>'`,
        `g.innerHTML = '<a href="vite.config.json">Config</a>'`,
        `o.innerHTML = '<a href="package-lock.json">Lock</a>'`,
        `h.innerHTML = '<a href="README.md">Read me</a>'`,
        `i.innerHTML = '<img src="../node_modules/pkg/logo.png">'`,
        `j.innerHTML = '<img src="../.github/logo.png">'`,
        `k.innerHTML = '<img src="icons/missing.png">'`,
        `l.innerHTML = '<img src="https://example.com/logo.png">'`,
        `m.innerHTML = '<a href="#top">Top</a>'`,
        `n.innerHTML = '<a href="mailto:someone@example.com">Mail</a>'`
      ].join('\n')
    })

    expect(shipped).toEqual([])
    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships nothing for markup a content script puts in a web page', async () => {
    const dir = createTempProject({'assets/logo.png': 'LOGO'})
    const {shipped, compilation} = await runTrace(dir, {
      'content_scripts/content-0.js': `a.innerHTML = '<img src="assets/logo.png">'`
    })

    expect(shipped).toEqual([])
    expect(compilation.warnings).toHaveLength(0)
  })
})

describe('a page a compiled page links to', () => {
  it.each([
    'chrome',
    'firefox'
  ] as const)('ships the linked page with what it loads, on %s', async (browser) => {
    const dir = createTempProject({
      'options/privacy.html':
        '<link rel="stylesheet" href="privacy.css"><img src="../assets/seal.png">',
      'options/privacy.css': 'body{color:red}',
      'assets/seal.png': 'SEAL'
    })
    const page = options('<a href="privacy.html">Privacy</a>')
    const {shipped, compilation, textOf, watched} = await runTrace(
      dir,
      {...page, 'options/index.js': ''},
      {browser}
    )

    expect(shipped).toEqual([
      'assets/seal.png',
      'options/privacy.css',
      'options/privacy.html'
    ])

    // The markup of the compiled page is left as the page pipeline wrote it.
    expect(textOf('options/index.html')).toBe(page['options/index.html'])
    expect(watched).toContain('options/privacy.html')
    expect(compilation.warnings).toHaveLength(0)
  })

  it('names a script and a sheet a linked page loads that do not exist', async () => {
    const dir = createTempProject({
      'popup/video.html':
        '<link rel="stylesheet" href="video.css"><img src="gone.png"><script src="lib/player.js"></script><script src="/served.js"></script>'
    })
    const {shipped, compilation} = await runTrace(dir, {
      ...popup('<a href="video.html">Video</a>'),
      [POPUP_SCRIPT]: ''
    })

    // A miss is said once the round ends, after the files are in.
    await new Promise((resolve) => setImmediate(resolve))

    expect(shipped).toEqual(['action/video.html'])

    const said = compilation.warnings.map((warning) => warning.message)

    expect(said).toHaveLength(2)
    expect(compilation.warnings.map((warning) => warning.name)).toEqual([
      'CopiedPageFileMissing',
      'CopiedPageFileMissing'
    ])

    expect(said[0]).toContain(
      "popup/video.html ships as written and loads 'video.css'"
    )

    expect(said[1]).toContain(
      "popup/video.html ships as written and loads 'lib/player.js'"
    )

    expect(said[1]).toContain('Point the tag at a file that exists')
  })

  it('stays quiet when the linked page loads files that exist', async () => {
    const dir = createTempProject({
      'popup/video.html': '<script src="lib/player.js"></script>',
      'popup/lib/player.js': 'console.log("play")'
    })
    const {shipped, compilation} = await runTrace(dir, {
      ...popup('<a href="video.html">Video</a>'),
      [POPUP_SCRIPT]: ''
    })

    await new Promise((resolve) => setImmediate(resolve))

    expect(shipped).toEqual(['action/lib/player.js', 'action/video.html'])
    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships a link of a moved page where that page now asks for it', async () => {
    const dir = createTempProject({
      'popup/about.html':
        '<link rel="stylesheet" href="about.css"><img src="pic.png"><img src="/assets/logo.png"><form action="sent.html"></form><script src="about.js"></script>',
      'popup/about.css': 'body{background:url(tile.png)}',
      'popup/tile.png': 'TILE',
      'popup/pic.png': 'PIC',
      'popup/about.js': 'console.log("about")',
      'assets/logo.png': 'LOGO',
      'popup/sent.html': '<p>sent</p>'
    })
    const {shipped, compilation, textOf} = await runTrace(dir, {
      ...popup('<form action="about.html?from=popup"></form>'),
      [POPUP_SCRIPT]: ''
    })

    // popup/popup.html is emitted as action/index.html, so the browser
    // asks for action/about.html and for each file beside it.
    expect(shipped).toEqual([
      'action/about.css',
      'action/about.html',
      'action/about.js',
      'action/pic.png',
      'action/sent.html',
      'action/tile.png',
      'assets/logo.png'
    ])

    expect(textOf('action/pic.png')).toBe('PIC')
    expect(compilation.warnings).toHaveLength(0)
  })

  it('follows the links of a linked page and stops at a loop', async () => {
    const dir = createTempProject({
      'options/one.html': '<a href="two.html">Two</a>',
      'options/two.html':
        '<a href="one.html">One</a><a href="three.html">Three</a><a href="two.html">Self</a>',
      'options/three.html': '<a href="options.html">Back</a>'
    })
    const {shipped, compilation, emitted} = await runTrace(dir, {
      ...options('<a href="one.html">One</a>'),
      'options/index.js': ''
    })

    expect(shipped).toEqual([
      'options/one.html',
      'options/options.html',
      'options/three.html',
      'options/two.html'
    ])

    // The link back to the options page opens the compiled page.
    expect(String(emitted.get('options/options.html')?.source.source())).toBe(
      String(emitted.get('options/index.html')?.source.source())
    )

    expect(compilation.warnings).toHaveLength(0)
  })

  it('stops following links at the depth guard', async () => {
    const chain = Object.fromEntries(
      Array.from({length: 12}, (_unused, index) => [
        `options/p${index}.html`,
        `<a href="p${index + 1}.html">Next</a>`
      ])
    )
    const dir = createTempProject(chain)
    const {shipped} = await runTrace(dir, {
      ...options('<a href="p0.html">Start</a>'),
      'options/index.js': ''
    })

    expect(shipped).toEqual(
      Array.from({length: 8}, (_unused, index) => `options/p${index}.html`)
    )
  })

  it('serves the compiled page for a link to a page the manifest ships', async () => {
    const dir = createTempProject({
      'options/options.html': '<p>options source</p>'
    })
    const built = options('<p>options built</p>')
    const {shipped, emitted, compilation} = await runTrace(dir, {
      ...popup('<a href="../options/options.html">Options</a>'),
      ...built,
      [POPUP_SCRIPT]: '',
      'options/index.js': ''
    })

    expect(shipped).toEqual(['options/options.html'])
    expect(String(emitted.get('options/options.html')?.source.source())).toBe(
      built['options/index.html']
    )

    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships nothing for a link the build already answers', async () => {
    const dir = createTempProject({'public/legal/terms.html': '<p>terms</p>'})
    const {shipped, compilation} = await runTrace(dir, {
      ...popup(
        '<a href="/options/index.html">Options</a><a href="/legal/terms.html">Terms</a>'
      ),
      ...options(),
      'legal/terms.html': '<p>terms</p>',
      [POPUP_SCRIPT]: '',
      'options/index.js': ''
    })

    expect(shipped).toEqual([])
    expect(compilation.warnings).toHaveLength(0)
  })

  it('ships a linked file that is no page, and nothing for a fragment, a mail link, a remote or missing page', async () => {
    const dir = createTempProject({
      'options/manual.pdf': 'PDF',
      'node_modules/pkg/page.html': '',
      'options/.drafts/page.html': ''
    })
    const {shipped, compilation} = await runTrace(dir, {
      ...options(
        [
          '<a href="#section">Jump</a>',
          '<a href="mailto:someone@example.com">Mail</a>',
          '<a href="https://example.com/page.html">Remote</a>',
          '<a href="missing.html">Missing</a>',
          '<a href="manual.pdf">Manual</a>',
          '<a href="../node_modules/pkg/page.html">Package</a>',
          '<a href=".drafts/page.html">Draft</a>',
          '<!-- <a href="old.html">Old</a> -->'
        ].join('')
      ),
      'options/index.js': ''
    })

    expect(shipped).toEqual(['options/manual.pdf'])
    expect(compilation.warnings).toHaveLength(0)
    // The build runs again once the missing page is written.
    expect(
      [...compilation.missingDependencies].map((file) =>
        path.relative(dir, file).replace(/\\/g, '/')
      )
    ).toEqual(['options/missing.html'])
  })

  it('leaves the links of a page with a base element to the browser', async () => {
    const dir = createTempProject({'options/privacy.html': '<p>privacy</p>'})
    const {shipped} = await runTrace(dir, {
      'options/index.html':
        '<html><head><base href="/elsewhere/"></head><body><a href="privacy.html">Privacy</a></body></html>'
    })

    expect(shipped).toEqual([])
  })
})

describe('a tag left in an HTML comment', () => {
  it('is not read in the markup a string holds', () => {
    expect(
      extractMarkupAttributePaths(
        'el.innerHTML = \'<!-- <img src="img/old.png"> --><img src="img/new.png">\''
      )
    ).toEqual(['img/new.png'])

    // Two halves that form a comment once the one between them is gone.
    expect(
      extractMarkupAttributePaths(
        'el.innerHTML = \'<!-<!-- x -->- <img src="img/old.png"> --><p>hi</p>\''
      )
    ).toEqual([])
  })

  it('ships nothing for it in a page the trace copies', async () => {
    const dir = createTempProject({
      'views/help.html':
        '<html><body><!-- <img src="old.png"> --><img src="new.png"></body></html>',
      'views/old.png': 'old',
      'views/new.png': 'new'
    })

    const {shipped} = await runTrace(dir, {
      [WORKER]: 'chrome.tabs.create({url: "views/help.html"})'
    })

    expect(shipped).toContain('views/new.png')
    expect(shipped).not.toContain('views/old.png')
  })

  it('does not make a page the loader of a script it comments out', async () => {
    const dir = createTempProject({
      'options/data/held.json': '{}'
    })

    // Were the options page a loader, the file kept beside it would ship
    // under options/, where nothing asks for it.
    const {shipped} = await runTrace(dir, {
      ...popup(),
      'options/index.html':
        '<html><body><!-- <script src="/action/index.js"></script> --></body></html>',
      [POPUP_SCRIPT]: 'const held = "data/held.json"; load(held)'
    })

    expect(shipped).toEqual([])
  })

  it('is not read in a link of a compiled page', () => {
    expect(
      extractPageLinkLiterals(
        '<!-- <a href="old/about.html">old</a> --><a href="new/about.html">new</a>'
      )
    ).toEqual(['new/about.html'])
  })
})

describe('a path with a space in a folder or file name', () => {
  it('is read in the markup a string holds, escaped or not', () => {
    expect(
      extractMarkupAttributePaths(
        'el.innerHTML = \'<img src="../img/my icons/logo.png"><img src="img/my%20icons/b.png">\''
      )
    ).toEqual(['../img/my icons/logo.png', 'img/my%20icons/b.png'])

    // A value that starts or ends on a space is no path.
    expect(
      extractMarkupAttributePaths('el.innerHTML = \'<img src=" img/a.png ">\'')
    ).toEqual([])
  })

  it('is read in a page spelled as a path', () => {
    expect(
      extractPagePathLiterals('open("my panels/api panel.html?id=1")')
    ).toEqual(['my panels/api panel.html'])

    expect(extractPagePathLiterals('say("see docs/ page.html")')).toEqual([])
  })

  it('ships a file a constant names, where its sibling ships', async () => {
    const dir = createTempProject({
      'data/item price table/stats.min.json': '{}',
      'data/query.json': '{}'
    })

    const {shipped, compilation} = await runTrace(dir, {
      [WORKER]:
        'const files = ["./data/item price table/stats.min.json", "./data/query.json"]; for (const file of files) load(file)'
    })

    expect(shipped).toEqual([
      'data/item price table/stats.min.json',
      'data/query.json'
    ])

    expect(compilation.warnings).toEqual([])
  })

  it('ships a file an escaped space names, under the name on disk', async () => {
    const dir = createTempProject({'data/pct files/pct.json': '{}'})

    const {shipped} = await runTrace(dir, {
      [WORKER]: 'const held = "./data/pct%20files/pct.json"; load(held)'
    })

    expect(shipped).toEqual(['data/pct files/pct.json'])
  })

  it('ships the files of a spaced folder a prefix names', async () => {
    const dir = createTempProject({
      'data/lang packs/en_stats.json': '{}',
      'data/lang packs/ru_stats.json': '{}',
      'data/lang packs/notes.md': 'no asset'
    })

    const {shipped} = await runTrace(dir, {
      [WORKER]: 'load("./data/lang packs/" + lang + "_stats.json")'
    })

    expect(shipped).toEqual([
      'background/data/lang packs/en_stats.json',
      'background/data/lang packs/ru_stats.json',
      'data/lang packs/en_stats.json',
      'data/lang packs/ru_stats.json'
    ])
  })

  it('ships a file the markup in a string asks for', async () => {
    const dir = createTempProject({'img/my icons/logo.png': 'png'})

    const {shipped} = await runTrace(dir, {
      ...popup(),
      [POPUP_SCRIPT]:
        'root.innerHTML = \'<img src="../img/my icons/logo.png">\''
    })

    expect(shipped).toEqual(['img/my icons/logo.png'])
  })

  it('ships nothing for prose that names no file of the project', async () => {
    const dir = createTempProject({'data/query.json': '{}'})

    const {shipped} = await runTrace(dir, {
      [WORKER]:
        'log("Loading data/query.json now"); log("and/or more"); log("read the data/query file")'
    })

    expect(shipped).toEqual([])
  })
})
