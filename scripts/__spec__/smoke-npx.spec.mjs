import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import buildExtensions from '../build-extensions.cjs'
import {
  assertCompanionsPacked,
  assertLeanInstall,
  describeReusedDist,
  missingCompanionManifests,
  newestMtime,
  parseSmokeOptions,
  readBuild,
  workspacePackages,
  writeFrameworkProject
} from '../smoke-npx.mjs'

// What tar -tzf prints for a pnpm pack tarball that holds every companion.
function fullListing() {
  const lines = ['package/package.json', 'package/dist/module.cjs']

  for (const name of ['extension-js-devtools', 'extension-js-theme']) {
    for (const engine of buildExtensions.enginesOf(name)) {
      lines.push(`package/dist/${name}/${engine}/manifest.json`)
    }
  }

  return lines
}

test('the default run compiles every package it packs', () => {
  assert.deepEqual(parseSmokeOptions([]), {fast: false})
  assert.deepEqual(workspacePackages, [
    'programs/extension',
    'programs/create',
    'programs/develop',
    'programs/install'
  ])
})

test('--fast is the only way into the dist-reusing path', () => {
  assert.deepEqual(parseSmokeOptions(['--fast']), {fast: true})
  assert.throws(() => parseSmokeOptions(['--fats']), /Unknown option --fats/)
  assert.throws(
    () => parseSmokeOptions(['--fast', 'extra']),
    /Unknown option extra/
  )
})

test('newestMtime reports the youngest file under a dist, not the folder', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'extjs-smoke-npx-'))

  try {
    mkdirSync(path.join(dir, 'nested'), {recursive: true})
    writeFileSync(path.join(dir, 'old.js'), '')
    writeFileSync(path.join(dir, 'nested', 'young.js'), '')
    const old = new Date('2024-01-01T00:00:00Z')
    const young = new Date('2025-06-01T00:00:00Z')
    utimesSync(path.join(dir, 'old.js'), old, old)
    utimesSync(path.join(dir, 'nested', 'young.js'), young, young)
    utimesSync(dir, old, old)

    assert.equal(newestMtime(dir).toISOString(), young.toISOString())
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('newestMtime of an empty dist is null', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'extjs-smoke-npx-'))

  try {
    assert.equal(newestMtime(dir), null)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('a reused dist is named with the package, its path and when it was built', () => {
  const line = describeReusedDist(
    'extension-develop',
    '/repo/programs/develop/dist',
    new Date('2025-06-01T12:30:00Z')
  )

  assert.match(line, /^--fast: reusing the existing dist for extension-develop/)
  assert.match(line, /[\\/]programs[\\/]develop[\\/]dist/)
  assert.match(line, /built 2025-06-01T12:30:00\.000Z/)
  assert.match(line, /not the source in this checkout/)
  assert.match(
    describeReusedDist('extension-create', '/repo/programs/create/dist', null),
    /built an empty dist/
  )
})

test('the companion check expects every engine the build script produces', () => {
  assert.deepEqual(buildExtensions.ENGINES, [
    'chromium',
    'chrome',
    'edge',
    'firefox'
  ])

  assert.deepEqual(buildExtensions.BUNDLED_PACKAGES, [
    'extension-js-devtools',
    'extension-js-theme'
  ])

  assert.deepEqual(buildExtensions.enginesOf('extension-js-theme'), [
    'chromium',
    'chrome',
    'firefox'
  ])

  assert.deepEqual(
    buildExtensions.enginesOf('extension-js-devtools'),
    buildExtensions.ENGINES
  )

  assert.deepEqual(missingCompanionManifests(fullListing()), [])
  assert.doesNotThrow(() =>
    assertCompanionsPacked('extension-develop-1.0.0.tgz', fullListing())
  )
})

test('a tarball without a companion manifest fails and names each missing file', () => {
  const listing = fullListing().filter(
    (line) =>
      line !== 'package/dist/extension-js-theme/firefox/manifest.json' &&
      !line.startsWith('package/dist/extension-js-devtools/')
  )

  assert.deepEqual(missingCompanionManifests(listing), [
    'dist/extension-js-devtools/chromium/manifest.json',
    'dist/extension-js-devtools/chrome/manifest.json',
    'dist/extension-js-devtools/edge/manifest.json',
    'dist/extension-js-devtools/firefox/manifest.json',
    'dist/extension-js-theme/firefox/manifest.json'
  ])

  assert.throws(
    () => assertCompanionsPacked('extension-develop-1.0.0.tgz', listing),
    (/** @type {any} */ error) => {
      assert.match(
        error.message,
        /^extension-develop-1\.0\.0\.tgz is missing the bundled companion manifests:/
      )

      assert.match(
        error.message,
        /dist\/extension-js-theme\/firefox\/manifest\.json/
      )

      assert.match(error.message, /Run node scripts\/build-extensions\.cjs/)

      return true
    }
  )
})

test('an empty listing is a failure, not a pass', () => {
  assert.equal(missingCompanionManifests([]).length, 7)
  assert.equal(missingCompanionManifests(['']).length, 7)
})

test('an install is measured without the rspack binary and held to a limit', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'extjs-smoke-npx-'))

  try {
    const binding = path.join(dir, '@rspack', 'binding-linux-x64-gnu')
    mkdirSync(binding, {recursive: true})
    writeFileSync(path.join(binding, 'rspack.node'), Buffer.alloc(3e6))
    mkdirSync(path.join(dir, 'acorn'))
    writeFileSync(path.join(dir, 'acorn', 'index.js'), Buffer.alloc(1e6))

    assert.equal(assertLeanInstall(dir, 2), 1)
    assert.throws(() => assertLeanInstall(dir, 0.5), /1\.0 MB.*0\.5 MB limit/)

    mkdirSync(path.join(dir, 'webpack'))
    assert.throws(() => assertLeanInstall(dir, 2), /pulled in webpack/)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('a framework project is written whole and its build read back', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'extjs-smoke-npx-'))

  try {
    writeFrameworkProject(dir, {
      name: 'svelte 4',
      dependencies: {svelte: '^4.2.0'},
      files: {'page.js': 'SMOKE'}
    })

    const read = (/** @type {string} */ file) =>
      JSON.parse(readFileSync(path.join(dir, file), 'utf8'))

    assert.equal(read('package.json').name, 'smoke-svelte4')
    assert.equal(read('manifest.json').action.default_popup, 'page.html')
    assert.match(readBuild(dir), /^SMOKE$/)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})
