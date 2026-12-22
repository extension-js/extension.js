import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A packaged AMD build installs define and require on the global, then
// calls define by its bare name. A UMD library beside it must still find
// no module system and set its global.

const tempFolder = trackTempFolders()

const OWN_LOADER = [
  '(function () {',
  '  var root = (function () { return this })()',
  '  var modules = {}',
  '  root.define = function (name, factory) { modules[name] = factory() }',
  '  root.require = function (name) { return modules[name] }',
  '})()',
  'define("greeting", function () { return "HELLO" })',
  'window.greeting = window.require("greeting")',
  ''
].join('\n')

const UMD =
  '!function(t,e){"object"==typeof exports&&"undefined"!=typeof module?module.exports=e():"function"==typeof define&&define.amd?define(e):(t=globalThis||self).Widget=e()}(this,function(){return "WIDGET"});\n'

async function globalsAfterBuild(files: Record<string, string>, head: string) {
  const root = tempFolder('extjs-classic-own-loader-')

  writeProjectFiles(root, {
    'package.json': JSON.stringify({
      private: true,
      name: 'classic-own-loader',
      version: '0.0.0'
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'classic-own-loader',
      version: '1.0.0',
      action: {default_popup: 'popup.html'}
    }),
    'popup.html': `<!doctype html><html><head>${head}</head><body></body></html>\n`,
    ...files
  })

  const summary = await buildProject(root, {mode: 'production'})
  const context = vm.createContext({})

  context.window = context
  vm.runInContext(
    fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'action', 'index.js'),
      'utf8'
    ),
    context
  )

  return {errors: summary.errors_count, context}
}

describe('classic scripts and the module names around them', () => {
  it('lets a script call the define it installed on the global', async () => {
    const {errors, context} = await globalsAfterBuild(
      {'main.js': 'var started = true\n', 'loader.js': OWN_LOADER},
      '<script src="main.js"></script><script src="loader.js"></script>'
    )

    expect(errors).toBe(0)
    expect(context.greeting).toBe('HELLO')
    expect(context.started).toBe(true)
  }, 120_000)

  it('still gives a UMD library no module system to export to', async () => {
    const {errors, context} = await globalsAfterBuild(
      {'main.js': 'var started = true\n', 'widget.js': UMD},
      '<script src="main.js"></script><script src="widget.js"></script>'
    )

    expect(errors).toBe(0)
    expect(context.Widget).toBe('WIDGET')
  }, 120_000)
})
