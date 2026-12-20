import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const realScript = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'build-extensions.cjs'
)
const PACKAGES = ['extension-js-devtools', 'extension-js-theme']
const ALL_ENGINES = ['chromium', 'chrome', 'edge', 'firefox']

// No run loads the theme on Edge, so its package has no Edge build.
const enginesOf = (name) =>
  name === 'extension-js-theme'
    ? ALL_ENGINES.filter((engine) => engine !== 'edge')
    : ALL_ENGINES

// The devtools companion pins its permissions and IDs in src/manifest.json,
// and the fake build copies the fields each engine resolves from it.
const PINNED_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtest'
const PINNED_SOURCE = {
  name: 'Extension.js',
  'chromium:key': PINNED_KEY,
  'chromium:permissions': ['management', 'tabs', 'storage'],
  'firefox:permissions': ['management', 'tabs', 'storage'],
  'firefox:browser_specific_settings': {gecko: {id: 'devtools@extension.js'}}
}
const PINNED_BUILT = {
  chromium: {permissions: ['management', 'tabs', 'storage'], key: PINNED_KEY},
  firefox: {
    permissions: ['management', 'tabs', 'storage'],
    browser_specific_settings: {gecko: {id: 'devtools@extension.js'}}
  }
}

const fakeBuilder = [
  "const fs = require('node:fs')",
  "const path = require('node:path')",
  'const engine = process.argv[2]',
  "const family = engine === 'firefox' ? 'firefox' : 'chromium'",
  "const fieldsPath = path.join(__dirname, 'built-fields.json')",
  'const fields = fs.existsSync(fieldsPath) ? JSON.parse(fs.readFileSync(fieldsPath, "utf8"))[family] : {}',
  "const dir = path.join(__dirname, 'dist', engine)",
  'fs.mkdirSync(dir, {recursive: true})',
  "fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({name: 'fresh-' + engine, version: '1.0.0', ...fields}))",
  ''
].join('\n')

function freshManifest(name, engine) {
  const family = engine === 'firefox' ? 'firefox' : 'chromium'
  const fields =
    name === 'extension-js-devtools' ? PINNED_BUILT[family] : undefined

  return {name: `fresh-${engine}`, version: '1.0.0', ...fields}
}

function scaffold() {
  const root = mkdtempSync(path.join(tmpdir(), 'extjs-build-extensions-'))

  mkdirSync(path.join(root, 'scripts'), {recursive: true})
  copyFileSync(realScript, path.join(root, 'scripts', 'build-extensions.cjs'))
  mkdirSync(path.join(root, 'node_modules'), {recursive: true})
  writeFileSync(path.join(root, 'node_modules', '.keep'), '')
  mkdirSync(path.join(root, 'programs', 'develop', 'dist'), {recursive: true})
  writeFileSync(
    path.join(root, 'programs', 'develop', 'dist', 'index.js'),
    'module.exports = "pipeline v1"\n'
  )

  for (const name of PACKAGES) {
    const pkgRoot = path.join(root, 'extensions', name)
    mkdirSync(pkgRoot, {recursive: true})
    writeFileSync(path.join(pkgRoot, 'build.cjs'), fakeBuilder)

    if (name === 'extension-js-devtools') {
      mkdirSync(path.join(pkgRoot, 'src'), {recursive: true})
      writeFileSync(
        path.join(pkgRoot, 'src', 'manifest.json'),
        JSON.stringify(PINNED_SOURCE)
      )

      writeFileSync(
        path.join(pkgRoot, 'built-fields.json'),
        JSON.stringify(PINNED_BUILT)
      )
    }

    for (const engine of ALL_ENGINES) {
      mkdirSync(path.join(pkgRoot, 'dist', engine), {recursive: true})
      writeFileSync(
        path.join(pkgRoot, 'dist', engine, 'manifest.json'),
        JSON.stringify({name: 'STALE-FROM-LAST-MONTH', version: '0.0.1'})
      )
    }
  }

  return root
}

function setBuildScripts(root, outcome) {
  for (const name of PACKAGES) {
    const scripts = Object.fromEntries(
      enginesOf(name).map((engine) => [
        `build:${engine}`,
        outcome === 'fail'
          ? 'node -e "process.exit(1)"'
          : `node build.cjs ${engine}`
      ])
    )

    writeFileSync(
      path.join(root, 'extensions', name, 'package.json'),
      JSON.stringify({name, version: '1.0.0', private: true, scripts})
    )
  }
}

function runScript(root) {
  return spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'build-extensions.cjs')],
    {cwd: root, encoding: 'utf8', env: process.env}
  )
}

function mirroredManifest(root, name, engine) {
  return path.join(
    root,
    'programs',
    'develop',
    'dist',
    name,
    engine,
    'manifest.json'
  )
}

function readStamp(root, name) {
  return JSON.parse(
    readFileSync(
      path.join(root, 'programs', 'develop', 'dist', name, 'build-stamp.json'),
      'utf8'
    )
  )
}

test('a failing companion build exits non-zero, names the target and mirrors nothing', () => {
  const root = scaffold()

  try {
    setBuildScripts(root, 'fail')
    const result = runScript(root)

    assert.notEqual(result.status, 0)
    assert.match(
      result.stderr,
      /extension-js-devtools build:chromium failed with exit code 1/
    )

    assert.match(
      result.stderr,
      /Bundled extension build failed for: extension-js-devtools, extension-js-theme/
    )

    for (const name of PACKAGES) {
      assert.equal(
        existsSync(path.join(root, 'programs', 'develop', 'dist', name)),
        false
      )
    }

    assert.deepEqual(
      readdirSync(path.join(root, 'programs', 'develop', 'dist')),
      ['index.js']
    )
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

test('a successful rebuild mirrors the fresh bytes with a stamp for the current pipeline', () => {
  const root = scaffold()

  try {
    setBuildScripts(root, 'pass')
    const first = runScript(root)

    assert.equal(first.status, 0, first.stderr)

    assert.equal(
      existsSync(mirroredManifest(root, 'extension-js-theme', 'edge')),
      false,
      'the stale Edge theme from the last build is not mirrored'
    )

    for (const name of PACKAGES) {
      for (const engine of enginesOf(name)) {
        assert.deepEqual(
          JSON.parse(
            readFileSync(mirroredManifest(root, name, engine), 'utf8')
          ),
          freshManifest(name, engine)
        )
      }

      const stamp = readStamp(root, name)
      assert.match(stamp.pipeline, /^[0-9a-f]{64}$/)
      assert.ok(Number.isFinite(Date.parse(stamp.builtAt)))
    }

    const second = runScript(root)
    assert.equal(second.status, 0, second.stderr)
    assert.equal(
      readStamp(root, 'extension-js-theme').pipeline,
      readStamp(root, 'extension-js-devtools').pipeline
    )
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

test('a mirrored copy built against another pipeline fails verification instead of passing on presence', () => {
  const root = scaffold()

  try {
    setBuildScripts(root, 'pass')
    assert.equal(runScript(root).status, 0)
    const before = readStamp(root, 'extension-js-devtools').pipeline

    writeFileSync(
      path.join(root, 'programs', 'develop', 'dist', 'index.js'),
      'module.exports = "pipeline v2"\n'
    )

    setBuildScripts(root, 'fail')
    const result = runScript(root)

    assert.notEqual(result.status, 0)
    assert.match(
      result.stderr,
      /extension-js-devtools was built against another develop pipeline/
    )

    assert.match(
      result.stderr,
      /extension-js-theme was built against another develop pipeline/
    )

    assert.equal(readStamp(root, 'extension-js-devtools').pipeline, before)
    assert.deepEqual(
      JSON.parse(
        readFileSync(
          mirroredManifest(root, 'extension-js-devtools', 'firefox'),
          'utf8'
        )
      ),
      freshManifest('extension-js-devtools', 'firefox')
    )
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

test('a devtools build that widens its permissions or drops its key is refused and not mirrored', () => {
  const root = scaffold()

  try {
    setBuildScripts(root, 'pass')
    writeFileSync(
      path.join(
        root,
        'extensions',
        'extension-js-devtools',
        'built-fields.json'
      ),
      JSON.stringify({
        chromium: {permissions: ['management', 'tabs', 'storage', 'scripting']},
        firefox: {permissions: ['management', 'tabs', 'storage']}
      })
    )

    const result = runScript(root)

    assert.notEqual(result.status, 0)
    assert.match(
      result.stderr,
      /extension-js-devtools build changed its pinned manifest: chromium permissions are \[management, scripting, storage, tabs\], the source manifest has \[management, storage, tabs\]\./
    )

    assert.match(
      result.stderr,
      /edge lost the key that pins its extension ID\./
    )

    assert.match(
      result.stderr,
      /firefox lost the add-on ID devtools@extension\.js\./
    )

    assert.equal(
      existsSync(
        path.join(root, 'programs', 'develop', 'dist', 'extension-js-devtools')
      ),
      false
    )

    assert.deepEqual(
      JSON.parse(
        readFileSync(
          mirroredManifest(root, 'extension-js-theme', 'chrome'),
          'utf8'
        )
      ),
      freshManifest('extension-js-theme', 'chrome')
    )
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})
