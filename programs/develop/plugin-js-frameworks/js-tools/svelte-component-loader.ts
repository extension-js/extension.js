//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

// Derived from svelte-loader (MIT, Copyright 2016 Nico Rehwaldt).

import {createRequire} from 'node:module'
import * as path from 'node:path'
import {fileURLToPath} from 'node:url'

interface SvelteWarning {
  code?: string
  toString(): string
}

// One build, as far as the repeat count below needs it.
interface BuildInProgress {
  warnings: Error[]
  hooks?: {finishModules?: {tap(name: string, fn: () => void): void}}
}

interface RepeatedDeprecation {
  more: number
  files: Set<string>
}

// Two copies of this file can load, so the count is kept on the build.
const REPEATS = Symbol.for('extensionjs.svelte.repeatedDeprecations')

// A project moving to a newer Svelte gets the same deprecation once per use.
// The first of each kind is listed, the rest are counted in one line.
function isRepeatOfDeprecation(
  build: BuildInProgress | undefined,
  warning: SvelteWarning,
  file: string
): boolean {
  const code = warning.code
  const tap = build?.hooks?.finishModules

  if (!build || !tap || !code?.endsWith('_deprecated')) return false

  const kept = build as BuildInProgress & {
    [REPEATS]?: Map<string, RepeatedDeprecation>
  }
  let seen = kept[REPEATS]

  if (!seen) {
    const counts = new Map<string, RepeatedDeprecation>()

    seen = kept[REPEATS] = counts
    tap.tap('svelte-component-loader', () => {
      for (const [kind, {more, files}] of counts) {
        if (more === 0) continue

        const named = [...files].slice(0, 5).join(', ')
        const rest = files.size > 5 ? ` and ${files.size - 5} more` : ''

        build.warnings.push(
          new Error(
            `Svelte reported ${kind} ${more} more ${more === 1 ? 'time' : 'times'}, in ${named}${rest}.\n` +
              `Only the first is listed. Set onwarn in svelte.config.js to list or silence each one.`
          )
        )
      }
    })
  }

  const entry = seen.get(code)

  if (!entry) {
    seen.set(code, {more: 0, files: new Set()})

    return false
  }

  entry.more++
  entry.files.add(file)

  return true
}

interface CompiledCode {
  code: string
  map?: {sourcesContent?: string[]; sources?: string[]; toUrl?(): string}
}

interface SvelteCompiler {
  VERSION: string
  walk: unknown
  compile(
    source: string,
    options: Record<string, unknown>
  ): {js: CompiledCode; css?: CompiledCode | null; warnings: SvelteWarning[]}
  compileModule(
    source: string,
    options: Record<string, unknown>
  ): {js: CompiledCode; warnings: SvelteWarning[]}
  preprocess(
    source: string,
    preprocessors: unknown,
    options: {filename: string}
  ): Promise<{
    map?: unknown
    dependencies?: string[]
    toString(): string
  }>
}

interface SvelteLoaderOptions {
  // The svelte/compiler file of the svelte the project installs.
  compilerPath: string
  // Set on the request that reads a component's split-out stylesheet back.
  cssPath?: string
  emitCss?: boolean
  hotReload?: boolean
  hotOptions?: Record<string, unknown>
  compilerOptions?: Record<string, unknown>
  preprocess?: unknown
  onwarn?(
    warning: SvelteWarning,
    defaultHandler: (warning: SvelteWarning) => void
  ): void
}

interface SvelteLoaderContext {
  resourcePath: string
  context: string
  target?: string
  mode?: string
  getOptions(): SvelteLoaderOptions
  async(): (error: Error | null, code?: string, map?: unknown) => void
  addDependency(file: string): void
  emitWarning(warning: Error): void
  rootContext?: string
  _compilation?: BuildInProgress
  utils: {contextify(context: string, request: string): string}
}

type MakeHot = (
  id: string,
  code: string,
  hotOptions: Record<string, unknown>,
  compiled: unknown,
  source: string,
  compileOptions: Record<string, unknown>
) => string

const SVELTE_MODULE = /\.svelte(\.[^./\\]+)*\.(js|ts)$/
const ownPath = fileURLToPath(import.meta.url)
const requireModule = createRequire(import.meta.url)
const stylesheets = new Map<string, string>()
let stylesheetCount = 0

// A build rule names this file, so the compiler is loaded by path and not by
// name: the name would answer for this package, which installs no svelte.
function loadCompiler(compilerPath: string): SvelteCompiler {
  return requireModule(compilerPath) as SvelteCompiler
}

// svelte-hmr swaps a Svelte 3 or 4 component in place. Svelte 5 does it itself.
function makeHotFor(
  compiler: SvelteCompiler,
  hotOptions: Record<string, unknown>
): MakeHot {
  const folder = path.join(path.dirname(ownPath), 'svelte-hmr')
  const {createMakeHot} = requireModule(path.join(folder, 'index.js')) as {
    createMakeHot(input: Record<string, unknown>): MakeHot
  }

  return createMakeHot({
    walk: compiler.walk,
    meta: 'module',
    hotApi: path.join(path.dirname(ownPath), 'svelte-hot-api.mjs'),
    hotOptions
  })
}

const TYPED_SCRIPT = /<script\b[^>]*\slang\s*=\s*["']?(?:ts|typescript)\b/i

// Before Svelte 5 the compiler reads JavaScript only, and its parse error
// on a type annotation does not say so.
function typedScriptHint(source: string, major: number, bare: boolean): string {
  if (major >= 5 || !bare || !TYPED_SCRIPT.test(source)) return ''

  return (
    '\nThis file has <script lang="ts">, and Svelte ' +
    `${major} reads TypeScript only through a preprocessor.` +
    '\nInstall svelte-preprocess and name it in svelte.config.js: ' +
    'export default {preprocess: sveltePreprocess()}'
  )
}

function describeCompileError(error: unknown, major: number, hint = ''): Error {
  const text = String(error)
  if (major >= 5 && text.startsWith('CompileError:')) return new Error(text)

  return new Error(`${(error as Error)?.name}: ${text}${hint}`)
}

export default function svelteComponentLoader(
  this: SvelteLoaderContext,
  source: string,
  inputMap?: unknown
): void {
  const options = this.getOptions()
  const done = this.async()

  if (options.cssPath) {
    const css = stylesheets.get(options.cssPath)
    stylesheets.delete(options.cssPath)
    done(null, css)

    return
  }

  const svelte = loadCompiler(options.compilerPath)
  const major = Number(svelte.VERSION.split('.')[0])
  const warn = (warning: SvelteWarning) =>
    this.emitWarning(new Error(String(warning)))

  const file = path.relative(
    this.rootContext ?? process.cwd(),
    this.resourcePath
  )

  const report = (warnings: SvelteWarning[]) => {
    for (const warning of warnings) {
      // A handler of the project's own decides what it lists.
      if (options.onwarn) options.onwarn(warning, warn)
      else if (!isRepeatOfDeprecation(this._compilation, warning, file)) {
        warn(warning)
      }
    }
  }

  const compileOptions: Record<string, unknown> = {
    filename: this.resourcePath,
    css:
      major === 3
        ? !options.emitCss
        : options.emitCss
          ? 'external'
          : 'injected',
    ...options.compilerOptions
  }

  if (major >= 5 && SVELTE_MODULE.test(this.resourcePath)) {
    let js: CompiledCode

    try {
      const compiled = svelte.compileModule(source, {
        filename: this.resourcePath,
        dev: compileOptions.dev,
        generate: compileOptions.generate
      })
      js = compiled.js
      report(compiled.warnings)
    } catch (error) {
      done(describeCompileError(error, 0))

      return
    }

    done(null, js.code, js.map ?? inputMap)

    return
  }

  if (major === 3) compileOptions.format ??= 'esm'

  const compile = async (): Promise<[string, unknown]> => {
    // Passed on as written: a list of preprocessors stays a list.
    const processed = await svelte.preprocess(
      source,
      options.preprocess ?? [],
      {filename: this.resourcePath}
    )

    for (const file of processed.dependencies || []) this.addDependency(file)
    if (processed.map) compileOptions.sourcemap = processed.map

    let compiled: ReturnType<SvelteCompiler['compile']>

    try {
      compiled = svelte.compile(processed.toString(), compileOptions)
      report(compiled.warnings)
    } catch (error) {
      const bare =
        !options.preprocess ||
        (Array.isArray(options.preprocess) && options.preprocess.length === 0)

      throw describeCompileError(
        error,
        major,
        typedScriptHint(source, major, bare)
      )
    }

    const {js, css} = compiled

    if (js.map && !js.map.sourcesContent) {
      js.map.sourcesContent = [source]
      js.map.sources = [this.resourcePath]
    }

    // A project can ask for hot reload itself, and a shipped or server-rendered
    // component still goes without it.
    const canHotReload =
      this.mode !== 'production' &&
      process.env.NODE_ENV !== 'production' &&
      this.target !== 'node' &&
      compileOptions.generate !== 'ssr'

    if (options.hotReload && canHotReload && major < 5) {
      const hotOptions = {...options.hotOptions}

      js.code = makeHotFor(svelte, hotOptions)(
        JSON.stringify(path.relative(process.cwd(), this.resourcePath)),
        js.code,
        hotOptions,
        compiled,
        source,
        compileOptions
      )
    }

    if (options.emitCss && css?.code) {
      const resource = this.resourcePath.replace(/\\/g, '/')
      const cssPath = `${resource}.${stylesheetCount++}.css`
      const map = css.map?.toUrl
        ? `\n/*# sourceMappingURL=${css.map.toUrl()}*/`
        : ''
      const loader = this.utils.contextify(this.context, ownPath)
      const request = `${cssPath}!=!${loader}?cssPath=${cssPath}!${resource}`

      stylesheets.set(cssPath, css.code + map)
      js.code += `\nimport ${JSON.stringify(request)};\n`
    }

    return [js.code, js.map]
  }

  compile().then(
    ([code, map]) => done(null, code, map),
    (error: Error & {file?: string; filename?: string}) => {
      const file = error.file || error.filename

      if (typeof file === 'string' && file !== this.resourcePath) {
        this.addDependency(file)
      }

      done(error)
    }
  )
}
