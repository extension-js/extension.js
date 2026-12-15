import * as fs from 'node:fs'
import {createRequire} from 'node:module'
import * as path from 'node:path'
import {type RuleSetRule, rspack} from '@rspack/core'
import {describe, expect, it} from 'vitest'
import {markProjectPlugins} from '../../../lib/project-plugins'
import type {JsFrameworkLoaderRule} from '../../../types'
import {JsFrameworksPlugin} from '../../index'
import {
  maybeUseVue,
  resolveVueBundlerEntry,
  VueFeatureFlagsPlugin
} from '../../js-tools/vue'
import {fakePackage, makeProject} from '../project-fixture'

// The loader is not in the fixture, so it resolves from Extension.js.
const fromDevelop = createRequire(
  path.join(__dirname, '..', '..', '..', 'x.js')
)

function vueThreeProject(files: Record<string, string | object> = {}) {
  const root = makeProject({
    'package.json': {dependencies: {vue: '^3.5.0'}},
    ...files
  })

  for (const name of [
    'vue',
    '@vue/runtime-dom',
    '@vue/runtime-core',
    '@vue/shared'
  ]) {
    fakePackage(
      root,
      name,
      {version: '3.5.0', main: 'index.js', module: 'dist/esm-bundler.js'},
      {'index.js': '', 'dist/esm-bundler.js': ''}
    )
  }

  return root
}

function vueTwoProject() {
  const root = makeProject({
    'package.json': {name: 'vue2-fixture', dependencies: {vue: '^2.7.16'}}
  })
  const vueDir = fakePackage(
    root,
    'vue',
    {version: '2.7.16', main: 'index.js', module: 'dist/vue.runtime.esm.js'},
    {'index.js': '', 'dist/vue.runtime.esm.js': ''}
  )

  return {root, vueDir}
}

// The two hooks the refusal taps, run by hand over a list of modules.
function finishModules(plugin: unknown, context: string, modules: unknown[]) {
  const errors: Array<Error & {file?: string}> = []
  const compilation = {
    errors,
    hooks: {
      finishModules: {
        tap: (_name: string, fn: (m: unknown[]) => void) => fn(modules)
      }
    }
  }

  ;(plugin as {apply(compiler: unknown): void}).apply({
    context,
    hooks: {
      thisCompilation: {
        tap: (_name: string, fn: (c: unknown) => void) => fn(compilation)
      }
    }
  })

  return errors
}

describe('maybeUseVue', () => {
  it('returns the vue-loader rule, VueLoaderPlugin, the feature flags and runtime-only aliases', async () => {
    const root = vueThreeProject({
      'vue.loader.mjs': 'export default {foo: 1}\n'
    })
    const result = await maybeUseVue(root, 'development')
    const [rule] = result?.loaders || []

    expect(rule).toMatchObject({
      test: /\.vue$/,
      loader: fromDevelop.resolve('rspack-vue-loader'),
      options: {experimentalInlineMatchResource: true, foo: 1}
    })

    // A .vue file in a dependency is source too, the way .svelte is.
    expect(rule.include).toBeUndefined()
    expect(rule.exclude).toBeUndefined()

    const [loaderPlugin, flagsPlugin] = result?.plugins || []
    expect(loaderPlugin).toBeInstanceOf(
      fromDevelop('rspack-vue-loader').VueLoaderPlugin
    )

    expect(flagsPlugin).toBeInstanceOf(VueFeatureFlagsPlugin)
    expect((flagsPlugin as unknown as VueFeatureFlagsPlugin).flags).toEqual({
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'true',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true'
    })

    const esm = (name: string) =>
      path.join(root, 'node_modules', name, 'dist', 'esm-bundler.js')
    expect(result?.alias).toEqual({
      vue$: esm('vue'),
      '@vue/runtime-dom': esm('@vue/runtime-dom'),
      '@vue/runtime-core': esm('@vue/runtime-core'),
      '@vue/shared': esm('@vue/shared')
    })
  })

  it('compiles with the vue-loader the project lists, and not with the one shipped', async () => {
    const root = vueThreeProject({
      'package.json': {
        dependencies: {vue: '^3.5.0'},
        devDependencies: {'vue-loader': '^17.4.2'}
      }
    })
    const own = fakePackage(
      root,
      'vue-loader',
      {version: '17.4.2', main: 'index.js'},
      {'index.js': 'exports.VueLoaderPlugin = class OwnPlugin {}\n'}
    )
    fakePackage(root, 'webpack', {version: '5.0.0'})
    const result = await maybeUseVue(root, 'development')

    expect(fs.realpathSync(String(result?.loaders?.[0].loader))).toBe(
      fs.realpathSync(path.join(own, 'index.js'))
    )

    expect(result?.plugins?.[0].constructor.name).toBe('OwnPlugin')
  })

  it('compiles with the shipped loader when the listed vue-loader finds no webpack', async () => {
    const root = vueThreeProject({
      'package.json': {
        dependencies: {vue: '^3.5.0'},
        devDependencies: {'vue-loader': '^17.4.2'}
      }
    })
    fakePackage(
      root,
      'vue-loader',
      {version: '17.4.2', main: 'index.js'},
      {'index.js': "require('webpack/lib/NormalModule')\n"}
    )

    // Present and closed, so a copy on NODE_PATH cannot answer.
    fakePackage(root, 'webpack', {version: '5.0.0', exports: {}})
    const result = await maybeUseVue(root, 'development')

    expect(result?.loaders?.[0].loader).toBe(
      fromDevelop.resolve('rspack-vue-loader')
    )
  })

  it('leaves a flag the project defines to the project, through the define option', async () => {
    const root = vueThreeProject()
    const result = await maybeUseVue(root, 'production', {
      __VUE_OPTIONS_API__: false
    })
    const flagsPlugin = result?.plugins?.[1] as unknown as VueFeatureFlagsPlugin
    const compiler = rspack({mode: 'production', context: root, entry: {}})

    flagsPlugin.apply(compiler)

    const ours = (
      compiler as unknown as {
        __internal__builtinPlugins: Array<{name: string; options: object}>
      }
    ).__internal__builtinPlugins.filter(
      (plugin) =>
        plugin.name === 'DefinePlugin' &&
        '__VUE_PROD_DEVTOOLS__' in plugin.options
    )

    expect(ours).toHaveLength(1)
    expect(Object.keys(ours[0].options).sort()).toEqual([
      '__VUE_PROD_DEVTOOLS__',
      '__VUE_PROD_HYDRATION_MISMATCH_DETAILS__'
    ])
  })

  it('turns the production devtools flags off in a production build', async () => {
    const result = await maybeUseVue(vueThreeProject(), 'production')
    const flagsPlugin = result?.plugins?.[1] as unknown as VueFeatureFlagsPlugin

    expect(flagsPlugin.flags).toEqual({
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false'
    })
  })

  it('keeps the nested loader option defaults', async () => {
    const root = vueThreeProject({
      'vue.loader.mjs':
        "export default {compilerOptions: {whitespace: 'preserve'}}\n"
    })
    const result = await maybeUseVue(root, 'development')
    const rule = result?.loaders?.[0] as JsFrameworkLoaderRule

    expect(rule.options).toEqual({
      experimentalInlineMatchResource: true,
      compilerOptions: {whitespace: 'preserve'}
    })
  })

  it('returns undefined when vue is not a dependency', async () => {
    expect(await maybeUseVue(makeProject({'package.json': {}}))).toBeUndefined()
  })
})

describe('Vue 2', () => {
  // No vue-loader in the result is how the Vue 2 branch shows: the Vue 3
  // branch always returns the vue-loader rule and VueLoaderPlugin.
  it('builds a Vue 2 project without vue-loader instead of refusing it', async () => {
    const {root, vueDir} = vueTwoProject()
    const result = await maybeUseVue(root)

    expect(result?.alias).toEqual({
      vue$: path.join(vueDir, 'dist', 'vue.runtime.esm.js')
    })

    expect(result?.loaders).toEqual([{test: /\.vue$/, type: 'asset/source'}])
    expect(result?.plugins).toHaveLength(1)

    const errors = finishModules(result?.plugins?.[0], root, [
      {resource: path.join(root, 'src', 'main.js'), type: 'javascript/auto'}
    ])

    expect(errors).toEqual([])
  })

  it('refuses a Vue 2 single-file component once, by file, with no stack', async () => {
    const {root} = vueTwoProject()
    const result = await maybeUseVue(root)
    const errors = finishModules(result?.plugins?.[0], root, [
      {resource: path.join(root, 'src', 'main.js'), type: 'javascript/auto'},
      {resource: path.join(root, 'src', 'B.vue'), type: 'asset/source'},
      {resource: path.join(root, 'src', 'A.vue?x=1'), type: 'asset/source'}
    ])

    expect(errors).toHaveLength(1)
    expect(errors[0].message).toMatch(
      /Vue 2\.7\.16 is installed, and Extension\.js compiles \.vue files for Vue 3 only/
    )

    expect(errors[0].message).toContain(`- ${path.join('src', 'A.vue')}`)
    expect(errors[0].message).toContain(`- ${path.join('src', 'B.vue')}`)
    expect(errors[0].message).not.toContain(root)
    expect(errors[0].file).toBe(path.join('src', 'A.vue'))
    expect(errors[0].stack).toBe('')
  })

  describe('ahead of a project plugin that needs vue-loader', () => {
    // What VuetifyLoaderPlugin 1 does when no rule uses vue-loader.
    const vuetifyLike = {
      apply() {
        throw new Error(
          '[VuetifyLoaderPlugin Error] No matching rule for vue-loader found.'
        )
      }
    }

    // The framework plugin first and the project's after it, the order
    // extension.config.js appends in. Setup waits for beforeRun.
    function compilerFor(
      root: string,
      rules: RuleSetRule[] = [],
      projectPlugin: {apply(): void} = vuetifyLike
    ) {
      // The config loader marks what extension.config.js added.
      markProjectPlugins({plugins: []}, {plugins: [vuetifyLike]})

      return () =>
        rspack({
          context: root,
          mode: 'production',
          entry: {},
          output: {path: path.join(root, 'dist')},
          module: {rules},
          plugins: [
            new JsFrameworksPlugin({
              manifestPath: path.join(root, 'manifest.json'),
              mode: 'production'
            }),
            projectPlugin
          ]
        })
    }

    it('names Vue 2 and the .vue files before that plugin throws', async () => {
      const {root} = vueTwoProject()
      fs.mkdirSync(path.join(root, 'src'), {recursive: true})
      fs.writeFileSync(path.join(root, 'src', 'App.vue'), '<template/>')
      fs.mkdirSync(path.join(root, 'dist'), {recursive: true})
      fs.writeFileSync(path.join(root, 'dist', 'Old.vue'), '')

      const create = compilerFor(root)
      let thrown: (Error & {code?: string}) | undefined

      try {
        create()
      } catch (error) {
        thrown = error as Error & {code?: string}
      }

      expect(thrown?.code).toBe('E_COMPILE_FATAL')
      expect(thrown?.message).toMatch(
        /Vue 2\.7\.16 is installed, and Extension\.js compiles \.vue files for Vue 3 only/
      )

      expect(thrown?.message).toContain(`- ${path.join('src', 'App.vue')}`)
      expect(thrown?.message).not.toContain(root)
      expect(thrown?.message).not.toContain('Old.vue')
      expect(thrown?.message).not.toContain('VuetifyLoaderPlugin')
    })

    it('lists five files by project path and counts the rest', async () => {
      const {root} = vueTwoProject()
      fs.mkdirSync(path.join(root, 'src'), {recursive: true})

      for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) {
        fs.writeFileSync(path.join(root, 'src', `${name}.vue`), '<template/>')
      }

      let message = ''

      try {
        compilerFor(root)()
      } catch (error) {
        message = (error as Error).message
      }

      expect(message).toContain(`- ${path.join('src', 'E.vue')}`)
      expect(message).not.toContain('F.vue')
      expect(message).toContain('- +2 more')
    })

    it('leaves an unimported .vue file alone when the project adds no plugin', async () => {
      const {root} = vueTwoProject()
      fs.mkdirSync(path.join(root, 'tests'), {recursive: true})
      fs.writeFileSync(path.join(root, 'tests', 'Stray.vue'), '<template/>')

      // A plugin the config loader never marked stands for the base list.
      const create = compilerFor(root, [], {apply() {}})

      expect(create).not.toThrow()
    })

    it('leaves a Vue 2 project with no .vue file to the plugin', async () => {
      const {root} = vueTwoProject()
      const create = compilerFor(root)

      expect(create).toThrow(/No matching rule for vue-loader/)
    })

    it('leaves a project with its own vue-loader rule to its own pipeline', async () => {
      const {root} = vueTwoProject()
      fs.mkdirSync(path.join(root, 'src'), {recursive: true})
      fs.writeFileSync(path.join(root, 'src', 'App.vue'), '<template/>')

      const create = compilerFor(root, [
        {test: /\.vue$/, oneOf: [{loader: 'vue-loader'}]}
      ])

      expect(create).toThrow(/No matching rule for vue-loader/)
    })
  })

  it('leaves a .vue file the project compiles with its own loader alone', async () => {
    const {root} = vueTwoProject()
    const result = await maybeUseVue(root)
    const errors = finishModules(result?.plugins?.[0], root, [
      {resource: path.join(root, 'src', 'A.vue'), type: 'javascript/auto'}
    ])

    expect(errors).toEqual([])
  })
})

describe('resolveVueBundlerEntry', () => {
  function project(vueManifest: Record<string, unknown>, files: string[]) {
    const root = makeProject({'package.json': {name: 'app'}})
    fakePackage(
      root,
      'vue',
      vueManifest,
      Object.fromEntries(files.map((file) => [file, '']))
    )

    return createRequire(path.join(root, 'package.json'))
  }

  it('picks the runtime ESM build named by package.json module', () => {
    const req = project(
      {main: 'index.js', module: 'dist/vue.runtime.esm-bundler.js'},
      ['index.js', 'dist/vue.runtime.esm-bundler.js']
    )

    expect(resolveVueBundlerEntry(req, 'vue')).toBe(
      path.join(
        path.dirname(req.resolve('vue/package.json')),
        'dist',
        'vue.runtime.esm-bundler.js'
      )
    )
  })

  it('falls back to the main entry when module is missing or absent on disk', () => {
    const req = project({main: 'index.js', module: 'dist/gone.js'}, [
      'index.js'
    ])

    expect(resolveVueBundlerEntry(req, 'vue')).toBe(
      path.join(path.dirname(req.resolve('vue/package.json')), 'index.js')
    )

    expect(resolveVueBundlerEntry(req, 'not-installed')).toBeUndefined()
  })
})
