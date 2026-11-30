import {describe, expect, it} from 'vitest'
import loader, {
  annotateGetURLDynamicImports,
  nameBundledWorkers
} from '../steps/native-geturl-import-loader'

describe('native-geturl-import-loader', () => {
  it('annotates import(chrome.runtime.getURL(...)) with webpackIgnore', () => {
    const out = annotateGetURLDynamicImports(
      "import(chrome.runtime.getURL('common.js')).then((m) => m.run())\n"
    )
    expect(out).toBe(
      "import(/* webpackIgnore: true */ chrome.runtime.getURL('common.js')).then((m) => m.run())\n"
    )
  })

  it('annotates browser.runtime.getURL and computed wrappers around it', () => {
    const out = annotateGetURLDynamicImports(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
      'import(browser.runtime.getURL(`js/${name}.js`)).catch(noop)\n' +
        "import(new URL(chrome.runtime.getURL('a.js')).href)\n"
    )
    expect(out.match(/webpackIgnore/g)).toHaveLength(2)
  })

  it('leaves an import whose request holds a string to the bundler', () => {
    const source = [
      "import x from './x.js'",
      "import('./lazy.js').then(console.log)",
      "import('./locales/' + name + '.js')",
      "import(name + '.js')",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the source under test is a template
      'import(`./pages/${name}.js`)',
      "import(String('./local.js'))",
      'const y = import.meta.url',
      ''
    ].join('\n')
    expect(annotateGetURLDynamicImports(source)).toBe(source)
  })

  it('keeps an import native when its request has no string in it', () => {
    expect(annotateGetURLDynamicImports('import(someVariable)\n')).toBe(
      'import(/* webpackIgnore: true */ someVariable)\n'
    )

    expect(
      annotateGetURLDynamicImports('const m = await import(config.urls[0])\n')
    ).toBe('const m = await import(/* webpackIgnore: true */ config.urls[0])\n')

    expect(
      annotateGetURLDynamicImports("import(url, {with: {type: 'json'}})\n")
    ).toBe("import(/* webpackIgnore: true */ url, {with: {type: 'json'}})\n")
  })

  it('keeps an import native when it carries the Vite ignore comment', () => {
    expect(
      annotateGetURLDynamicImports(
        'self.core = (await import(/* @vite-ignore */ _coreURL)).default\n'
      )
    ).toBe(
      'self.core = (await import(/* webpackIgnore: true */ /* @vite-ignore */ _coreURL)).default\n'
    )

    expect(
      annotateGetURLDynamicImports(
        "import(/* @vite-ignore */ base + '/plugin.js')\n"
      )
    ).toBe(
      "import(/* webpackIgnore: true */ /* @vite-ignore */ base + '/plugin.js')\n"
    )
  })

  it('annotates an import of an identifier bound to runtime.getURL', () => {
    const out = annotateGetURLDynamicImports(
      "const moduleUrl = chrome.runtime.getURL('content/injected-ui.js');\n" +
        'const {mountUI} = await import(moduleUrl);\n'
    )
    expect(out).toContain('await import(/* webpackIgnore: true */ moduleUrl)')
    expect(annotateGetURLDynamicImports(out)).toBe(out)
  })

  it('annotates an import of an identifier assigned runtime.getURL later', () => {
    const out = annotateGetURLDynamicImports(
      "let u\nu = browser.runtime.getURL('x.js')\nimport(u)\n"
    )
    expect(out.match(/webpackIgnore/g)).toHaveLength(1)
  })

  it('is idempotent and respects an existing webpackIgnore', () => {
    const once = annotateGetURLDynamicImports(
      "import(chrome.runtime.getURL('a.js'))\n"
    )
    expect(annotateGetURLDynamicImports(once)).toBe(once)
    const manual =
      "import(/* webpackIgnore: false */ chrome.runtime.getURL('a.js'))\n"
    expect(annotateGetURLDynamicImports(manual)).toBe(manual)
  })

  it('ignores matches inside strings, comments, and regex literals', () => {
    const source = [
      'const s = "import(chrome.runtime.getURL(\'x.js\'))"',
      "const t = `import(chrome.runtime.getURL('y.js'))`",
      "// import(chrome.runtime.getURL('z.js'))",
      "/* import(chrome.runtime.getURL('w.js')) */",
      'const re = /[\'"]import\\(/',
      ''
    ].join('\n')
    expect(annotateGetURLDynamicImports(source)).toBe(source)
  })

  it('annotates a real call that follows a division and a template literal', () => {
    const source = [
      'const half = total / 2',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text, the placeholder is literal
      'const label = `count: ${items.length / 2}`',
      "import(chrome.runtime.getURL('mod.js'))",
      ''
    ].join('\n')
    const out = annotateGetURLDynamicImports(source)
    expect(out).toContain(
      "import(/* webpackIgnore: true */ chrome.runtime.getURL('mod.js'))"
    )
  })

  it('loader entry rewrites a file with no getURL in it', () => {
    expect(loader.call({}, 'import(/* @vite-ignore */ url)\n')).toBe(
      'import(/* webpackIgnore: true */ /* @vite-ignore */ url)\n'
    )
  })

  it('loader entry fast-paths files without getURL untouched', () => {
    const source = "import('./plain.js')\n"
    expect(loader.call({}, source)).toBe(source)
  })
})

describe('names for the workers the build bundles', () => {
  const named = (source: string, file = 'src/page.js') =>
    nameBundledWorkers(source, file)

  it('names a worker after its file and where it is started', () => {
    const out = named(
      "const w = new Worker(new URL('./jobs/sqlite-worker.ts', import.meta.url), {type: 'module'})\n"
    )

    expect(out).toMatch(
      /new Worker\(\/\* webpackChunkName: "sqlite-worker\.[0-9a-f]{8}" \*\/ new URL\('\.\/jobs\/sqlite-worker\.ts'/
    )
  })

  it('gives the same name from any folder, and another per file or place', () => {
    const source =
      "new Worker(new URL('./a.js', import.meta.url))\nnew SharedWorker(new URL('./a.js', import.meta.url))\n"
    const names = (text: string) =>
      [...text.matchAll(/webpackChunkName: "([^"]+)"/g)].map((m) => m[1])
    const here = names(named(source))

    expect(names(named(source))).toEqual(here)
    expect(new Set(here).size).toBe(2)
    expect(names(named(source, 'src/other.js'))).not.toEqual(here)
  })

  it('never starts a name with a character an extension file may not', () => {
    const out = named(
      "new Worker(new URL('./_private.worker.js', import.meta.url))\n"
    )

    expect(out).toMatch(/webpackChunkName: "private-worker\.[0-9a-f]{8}"/)
  })

  it('leaves alone what the author named, kept out, or did not bundle', () => {
    for (const source of [
      "new Worker(new URL('./a.js', import.meta.url), {name: 'mine'})\n",
      'new Worker(/* webpackChunkName: "mine" */ new URL(\'./a.js\', import.meta.url))\n',
      "new Worker(/* webpackIgnore: true */ new URL('./a.js', import.meta.url))\n",
      'new Worker(url)\n',
      "// new Worker(new URL('./a.js', import.meta.url))\n",
      'const text = "new Worker(new URL(\'./a.js\', import.meta.url))"\n'
    ]) {
      expect(named(source)).toBe(source)
    }
  })

  it('names in a production build only', () => {
    const source = "new Worker(new URL('./a.js', import.meta.url))\n"
    const run = (mode: string) =>
      loader.call(
        {mode, rootContext: '/project', resourcePath: '/project/src/page.js'},
        source
      )

    expect(run('development')).toBe(source)
    expect(run('production')).toContain('webpackChunkName: "a.')
  })
})
