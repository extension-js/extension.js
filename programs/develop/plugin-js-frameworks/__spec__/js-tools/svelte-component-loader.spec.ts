import * as path from 'node:path'
import {describe, expect, it, vi} from 'vitest'
import svelteComponentLoader from '../../js-tools/svelte-component-loader'
import {makeProject} from '../project-fixture'

const RESOURCE = path.join(path.sep, 'p', 'App.svelte')

function compilerFile(version: string, body = '') {
  const root = makeProject({
    'compiler.cjs': `
      exports.VERSION = ${JSON.stringify(version)}
      exports.walk = () => {}
      exports.preprocess = async (source, preprocessors, options) => {
        const list = Array.isArray(preprocessors) ? preprocessors : [preprocessors]
        for (const {markup} of list) {
          if (markup) source = markup({content: source, filename: options.filename}).code
        }
        return {toString: () => source, dependencies: ['/p/dep.css']}
      }
      exports.compileModule = (source, options) => ({js: {code: 'module ' + JSON.stringify(options)}, warnings: []})
      exports.compile = (source, options) => {
        ${body}
        return {
          js: {code: '/* ' + source + ' */ const App = ' + JSON.stringify(options) + ';\\nexport default App;'},
          css: {code: '.a{color:red}'},
          warnings: ['unused selector'],
          vars: [],
          ast: {}
        }
      }
    `
  })

  return path.join(root, 'compiler.cjs')
}

function run(
  options: Record<string, unknown>,
  source = '<p/>',
  resourcePath = RESOURCE,
  context: {
    target?: string
    mode?: string
    rootContext?: string
    _compilation?: ReturnType<typeof buildInProgress>
  } = {}
) {
  const addDependency = vi.fn()
  const emitWarning = vi.fn()

  return new Promise<{
    error: Error | null
    code: string
    addDependency: typeof addDependency
    emitWarning: typeof emitWarning
  }>((resolve) => {
    svelteComponentLoader.call(
      {
        resourcePath,
        context: path.dirname(resourcePath),
        target: 'web',
        mode: 'development',
        ...context,
        getOptions: () => options as never,
        async: () => (error, code) =>
          resolve({error, code: code as string, addDependency, emitWarning}),
        addDependency,
        emitWarning,
        utils: {contextify: () => './svelte-component-loader.mjs'}
      },
      source
    )
  })
}

// A compiler that reports the same deprecation twice and one real warning.
function deprecatingCompiler() {
  return compilerFile(
    '5.59.1',
    `return {
      js: {code: 'export default 1'},
      css: null,
      warnings: [
        {code: 'event_directive_deprecated', toString: () => 'on:click is deprecated'},
        {code: 'event_directive_deprecated', toString: () => 'on:click is deprecated'},
        {code: 'a11y_missing_attribute', toString: () => 'img needs alt'}
      ]
    }`
  )
}

function buildInProgress() {
  const finished: Array<() => void> = []

  return {
    warnings: [] as Error[],
    hooks: {
      finishModules: {
        tap: (_name: string, fn: () => void) => void finished.push(fn)
      }
    },
    finish: () => {
      for (const fn of finished) fn()
    }
  }
}

describe('a deprecation Svelte repeats', () => {
  it('is listed once and counted in one line for the build', async () => {
    const build = buildInProgress()
    const compilerPath = deprecatingCompiler()
    const root = path.join(path.sep, 'p')
    const listed: string[] = []

    for (const name of ['App.svelte', 'Row.svelte']) {
      const {emitWarning} = await run(
        {compilerPath},
        '<p/>',
        path.join(root, name),
        {rootContext: root, _compilation: build}
      )

      listed.push(...emitWarning.mock.calls.map(([warning]) => String(warning)))
    }

    expect(listed).toEqual([
      'Error: on:click is deprecated',
      'Error: img needs alt',
      'Error: img needs alt'
    ])

    build.finish()

    expect(build.warnings.map((warning) => warning.message)).toEqual([
      'Svelte reported event_directive_deprecated 3 more times, in App.svelte, Row.svelte.\n' +
        'Only the first is listed. Set onwarn in svelte.config.js to list or silence each one.'
    ])
  })

  it('goes whole to a handler the project sets', async () => {
    const build = buildInProgress()
    const onwarn = vi.fn()

    await run({compilerPath: deprecatingCompiler(), onwarn}, '<p/>', RESOURCE, {
      _compilation: build
    })

    expect(onwarn).toHaveBeenCalledTimes(3)

    build.finish()

    expect(build.warnings).toEqual([])
  })

  it('is listed every time when the build cannot be told the count', async () => {
    const {emitWarning} = await run({compilerPath: deprecatingCompiler()})

    expect(emitWarning).toHaveBeenCalledTimes(3)
  })
})

describe('the Svelte component loader', () => {
  it.each([
    ['3.59.2', '"css":false', '"format":"esm"'],
    ['4.2.20', '"css":"external"', '"css":"external"'],
    ['5.59.1', '"css":"external"', '"css":"external"']
  ])('asks svelte %s for its stylesheet apart from the script', async (version, css, extra) => {
    const {code, error, addDependency, emitWarning} = await run({
      compilerPath: compilerFile(version),
      emitCss: true
    })

    expect(error).toBe(null)
    expect(code).toContain(css)
    expect(code).toContain(extra)
    expect(addDependency).toHaveBeenCalledWith('/p/dep.css')
    expect(String(emitWarning.mock.calls[0][0])).toContain('unused selector')
  })

  it('serves the stylesheet to the request it wrote, once', async () => {
    const {code} = await run({
      compilerPath: compilerFile('5.59.1'),
      emitCss: true
    })
    const cssPath = /\?cssPath=([^!]+)!/.exec(code)?.[1]

    expect(cssPath).toMatch(/App\.svelte\.\d+\.css$/)
    expect((await run({cssPath})).code).toBe('.a{color:red}')
    expect((await run({cssPath})).code).toBeUndefined()
  })

  it('compiles a rune module without a component', async () => {
    const {code} = await run(
      {compilerPath: compilerFile('5.59.1'), compilerOptions: {dev: true}},
      'let a = $state(0)',
      path.join(path.sep, 'p', 'state.svelte.ts')
    )

    expect(code).toMatch(/^module .*"dev":true/)
  })

  const TYPED = '<script lang="ts">\n  let el: HTMLFormElement\n</script>\n'
  const THROWS =
    'throw Object.assign(new Error("Unexpected token"), {name: "ParseError"})'

  it('says a typed script needs a preprocessor before Svelte 5', async () => {
    const {error} = await run(
      {compilerPath: compilerFile('4.2.20', THROWS)},
      TYPED
    )

    expect(String(error)).toContain('ParseError')
    expect(String(error)).toContain('svelte.config.js')
    expect(String(error)).toContain('svelte-preprocess')
  })

  it('adds no hint when a preprocessor ran or the script is plain', async () => {
    const preprocessed = await run(
      {
        compilerPath: compilerFile('4.2.20', THROWS),
        preprocess: {
          markup: ({content}: {content: string}) => ({code: content})
        }
      },
      TYPED
    )
    const plain = await run(
      {compilerPath: compilerFile('4.2.20', THROWS)},
      '<script>\n  let el\n</script>\n'
    )

    expect(String(preprocessed.error)).not.toContain('svelte.config.js')
    expect(String(plain.error)).not.toContain('svelte.config.js')
  })

  it('reports a compile error instead of throwing', async () => {
    const {error} = await run({
      compilerPath: compilerFile(
        '5.59.1',
        "throw Object.assign(new Error('bad tag'), {name: 'CompileError'})"
      )
    })

    expect(error?.message).toBe('CompileError: bad tag')
  })

  const rename = {
    markup: ({content, filename}: {content: string; filename: string}) => ({
      code: content.replace('NAME', path.basename(filename))
    })
  }

  it.each([
    ['one preprocessor', rename],
    ['a list of them', [{}, rename]]
  ])('runs %s over the component', async (_label, preprocess) => {
    const {code} = await run(
      {compilerPath: compilerFile('5.59.1'), preprocess},
      '<p>NAME</p>'
    )

    expect(code).toContain('<p>App.svelte</p>')
  })

  it.each([
    ['a production build', {mode: 'production'}, {}],
    ['a server target', {target: 'node'}, {}],
    ['a server-rendered component', {}, {generate: 'ssr'}]
  ])('leaves hot reload out of %s that asks for it', async (_label, context, compilerOptions) => {
    const {code} = await run(
      {
        compilerPath: compilerFile('4.2.20'),
        hotReload: true,
        compilerOptions
      },
      '<p/>',
      RESOURCE,
      context
    )

    expect(code).toContain('const App')
    expect(code).not.toContain('svelte-hot-api')
  })
})
