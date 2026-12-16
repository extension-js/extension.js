import {spawnSync} from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {ES_MODULE_SOURCE_HOOK, findPnpApi} from '../yarn-pnp'

const folders: string[] = []

afterEach(() => {
  for (const folder of folders.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

// Yarn's hook names an untyped .js file CommonJS, which is all this one does.
const YARN_STAND_IN = `export async function load(url, context, nextLoad) {
  return nextLoad(
    url,
    url.endsWith('.js') ? {...context, format: 'commonjs'} : context
  )
}`

function importThroughHooks(files: Record<string, string>, hooks: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-pnp-hook-'))
  folders.push(dir)

  for (const [name, source] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), source)
  }

  const registered = hooks
    .map(
      (hook) =>
        `register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)})`
    )
    .join('\n')

  fs.writeFileSync(
    path.join(dir, 'run.mjs'),
    `import {register} from 'node:module'
${registered}
import('./config.js').then(
  (loaded) => console.log(JSON.stringify(loaded.default)),
  (error) => console.log(error.code || error.name)
)
`
  )

  const run = spawnSync(process.execPath, ['run.mjs'], {
    cwd: dir,
    encoding: 'utf8',
    env: {...process.env, NODE_OPTIONS: ''}
  })

  return run.stdout.trim()
}

describe("a config file read while Yarn Plug'n'Play is on", () => {
  const esModule = {
    'package.json': '{"name": "probe"}',
    'config.js': 'import {a} from "./helper.js"\nexport default {a}\n',
    'helper.js': 'export const a = 1\n'
  }

  it('is refused as a cycle by Node without the hook', () => {
    expect(importThroughHooks(esModule, [YARN_STAND_IN])).toBe(
      'ERR_REQUIRE_CYCLE_MODULE'
    )
  })

  it('loads with its own imports when it has module syntax', () => {
    expect(
      importThroughHooks(esModule, [YARN_STAND_IN, ES_MODULE_SOURCE_HOOK])
    ).toBe('{"a":1}')
  })

  it('stays CommonJS when it is written that way', () => {
    expect(
      importThroughHooks(
        {
          'package.json': '{"name": "probe"}',
          'config.js':
            '#!/usr/bin/env node\nmodule.exports = {a: typeof __dirname, b: require("./helper.js").b}\n',
          'helper.js': 'exports.b = 2\n'
        },
        [YARN_STAND_IN, ES_MODULE_SOURCE_HOOK]
      )
    ).toBe('{"a":"string","b":2}')
  })
})

describe('findPnpApi', () => {
  it('finds nothing in a project installed without it', () => {
    expect(findPnpApi(process.cwd())).toBeUndefined()
  })
})
