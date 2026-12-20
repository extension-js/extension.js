// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {spawnSync} from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import buildExtensions from './build-extensions.cjs'

// Ensure spawned processes find node/npm/pnpm (cross-platform, e.g. Windows CI)
const nodeDir = dirname(process.execPath)
const pathDelim = process.platform === 'win32' ? ';' : ':'
const childEnv = {
  ...process.env,
  PATH: `${nodeDir}${pathDelim}${process.env.PATH || process.env.Path || ''}`
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    stdio: 'pipe',
    env: childEnv,
    ...opts
  })

  if (res.error) throw res.error

  if ((res.status || 0) !== 0) {
    const out = (res.stdout || Buffer.alloc(0)).toString()
    const err = (res.stderr || Buffer.alloc(0)).toString()

    throw new Error(
      `[${cmd} ${args.join(' ')}] failed with code ${res.status}\n${out}\n${err}`
    )
  }

  return res
}

// All four workspace packages are packed together: pnpm pack rewrites the
// CLI's workspace:* specifiers to concrete versions (npm pack does not and
// produces an uninstallable tarball), and installing the sibling tarballs as
// top-level file: deps satisfies those requirements without falling back to
// the registry's published versions. Every package is compiled first so the
// smoke exercises this checkout; --fast packs the dist already there and
// names each reused one with its build time.
export const workspacePackages = [
  'programs/extension',
  'programs/create',
  'programs/develop',
  'programs/install'
]

export function parseSmokeOptions(argv) {
  const options = {fast: false}

  for (const arg of argv) {
    if (arg === '--fast') {
      options.fast = true
    } else {
      throw new Error(`Unknown option ${arg}. The only option is --fast.`)
    }
  }

  return options
}

export function newestMtime(dir) {
  /** @type {Date | null} */
  let newest = null

  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name)
    const candidate = entry.isDirectory()
      ? newestMtime(full)
      : entry.isFile()
        ? statSync(full).mtime
        : null

    if (candidate && (!newest || candidate > newest)) newest = candidate
  }

  return newest
}

export function describeReusedDist(packageName, distDir, builtAt) {
  const when = builtAt ? builtAt.toISOString() : 'an empty dist'

  return `--fast: reusing the existing dist for ${packageName} at ${distDir} (built ${when}), not the source in this checkout`
}

// The companions ship inside extension-develop's dist, and a tarball packed
// before they were built still installs without an error.
export function missingCompanionManifests(
  tarballFiles,
  packages = buildExtensions.BUNDLED_PACKAGES,
  enginesOf = buildExtensions.enginesOf
) {
  const packed = new Set(
    tarballFiles.map((file) => file.trim().replace(/^package\//, ''))
  )

  return packages.flatMap((name) =>
    enginesOf(name)
      .map((engine) => `dist/${name}/${engine}/manifest.json`)
      .filter((file) => !packed.has(file))
  )
}

export function assertCompanionsPacked(tarballName, tarballFiles) {
  const missing = missingCompanionManifests(tarballFiles)

  if (missing.length > 0) {
    throw new Error(
      `${tarballName} is missing the bundled companion manifests:\n  ${missing.join('\n  ')}\nRun node scripts/build-extensions.cjs after compiling extension-develop, then pack again.`
    )
  }
}

// What an install weighs without rspack's own binary, whose size moves with
// the platform and with each rspack release.
export const INSTALL_LIMIT_MB = 40

// Packages an install must not bring back.
export const UNWANTED_PACKAGES = [
  'webpack',
  'terser',
  'axios',
  'vue',
  'svelte',
  'less'
]

// Each project brings its own framework. `proof` is text only that framework's
// compiler can put in the build.
export const FRAMEWORK_PROJECTS = [
  {
    name: 'vue',
    dependencies: {vue: '^3.5.0'},
    files: {
      'App.vue':
        '<script setup lang="ts">\nconst label: string = "SMOKE"\n</script>\n<template><p class="a">{{ label }}</p></template>\n<style scoped>.a { color: red }</style>\n',
      'page.js':
        'import {createApp} from "vue"\nimport App from "./App.vue"\ncreateApp(App).mount("#app")\n'
    },
    proof: /\[data-v-[0-9a-f]{8}\]/
  },
  {
    name: 'svelte',
    dependencies: {svelte: '^5.0.0'},
    files: {
      'App.svelte': '<p>SMOKE</p>\n<style>\n  p { color: red }\n</style>\n',
      'page.js':
        'import {mount} from "svelte"\nimport App from "./App.svelte"\nmount(App, {target: document.body})\n'
    },
    proof: /p\.svelte-[0-9a-z]+/
  },
  {
    name: 'svelte 4',
    dependencies: {svelte: '^4.2.0'},
    files: {
      'App.svelte': '<p>SMOKE</p>\n<style>\n  p { color: red }\n</style>\n',
      'page.js':
        'import App from "./App.svelte"\nnew App({target: document.body})\n'
    },
    proof: /p\.svelte-[0-9a-z]+/
  },
  {
    name: 'solid',
    dependencies: {
      'solid-js': '^1.9.0',
      'babel-preset-solid': '^1.9.0',
      '@babel/preset-typescript': '^7.27.0'
    },
    files: {
      'App.tsx':
        'export const App = (props: {label: string}) => <p>{props.label}</p>\n',
      'page.js':
        'import {render, createComponent} from "solid-js/web"\nimport {App} from "./App"\nrender(() => createComponent(App, {label: "SMOKE"}), document.body)\n'
    },
    proof: /<p>/
  },
  {
    name: 'less',
    dependencies: {less: '^4.4.0'},
    files: {
      'page.less': '@tone: rgb(1, 2, 3);\n.a { .b { color: @tone } }\n',
      'page.js': 'import "./page.less"\n'
    },
    proof: /\.a \.b/
  },
  {
    name: 'sass',
    dependencies: {sass: '^1.90.0'},
    files: {
      'page.scss': '$tone: rgb(1, 2, 3);\n.a { .b { color: $tone } }\n',
      'page.js': 'import "./page.scss"\n'
    },
    proof: /\.a \.b/
  }
]

export function writeFrameworkProject(dir, {name, dependencies, files}) {
  const all = {
    'package.json': JSON.stringify({
      name: `smoke-${name.replace(/\s/g, '')}`,
      private: true,
      dependencies
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: `Smoke ${name}`,
      version: '1.0.0',
      action: {default_popup: 'page.html'}
    }),
    'page.html':
      '<!doctype html><div id="app"></div><script type="module" src="./page.js"></script>',
    ...files
  }

  mkdirSync(dir, {recursive: true})

  for (const [file, content] of Object.entries(all)) {
    writeFileSync(join(dir, file), content)
  }
}

export function readBuild(distDir) {
  return readdirSync(distDir, {recursive: true})
    .map(String)
    .filter((file) => /\.(js|css)$/.test(file))
    .map((file) => readFileSync(join(distDir, file), 'utf8'))
    .join('\n')
}

export function measureInstall(nodeModulesDir) {
  let bytes = 0

  const walk = (dir) => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const full = join(dir, entry.name)

      if (entry.isDirectory()) {
        if (/[\\/]@rspack[\\/]binding-[^\\/]+$/.test(full)) continue

        walk(full)
      } else if (entry.isFile()) {
        bytes += statSync(full).size
      }
    }
  }

  walk(nodeModulesDir)

  return bytes / 1e6
}

export function assertLeanInstall(nodeModulesDir, limit = INSTALL_LIMIT_MB) {
  const unwanted = UNWANTED_PACKAGES.filter((name) =>
    existsSync(join(nodeModulesDir, name))
  )

  if (unwanted.length > 0) {
    throw new Error(
      `The install pulled in ${unwanted.join(', ')}, which Extension.js does not use. Run npm explain ${unwanted[0]} in an install of the packed tarballs to see which dependency asks for it.`
    )
  }

  const size = measureInstall(nodeModulesDir)

  if (size > limit) {
    throw new Error(
      `The install weighs ${size.toFixed(1)} MB without the rspack binary, over the ${limit} MB limit in scripts/smoke-npx.mjs.`
    )
  }

  return size
}

function main() {
  const {fast} = parseSmokeOptions(process.argv.slice(2))
  const root = resolve(process.cwd())
  const cliDir = resolve(root, 'programs/extension')
  // Only the `javascript` template ships inside the extension-create tarball;
  // it is the one template guaranteed buildable without any network fetch.
  const templateJavascript = resolve(
    root,
    'programs/create/templates/javascript'
  )

  const compileOrder = [
    'programs/develop',
    'programs/create',
    'programs/install',
    'programs/extension'
  ]

  if (fast) {
    console.log('Compiling CLI...')
    run('pnpm', ['-C', cliDir, 'run', 'compile'])
  } else {
    for (const pkgRel of compileOrder) {
      console.log(`Compiling ${pkgRel}...`)
      run('pnpm', ['-C', resolve(root, pkgRel), 'run', 'compile'])
    }

    console.log(
      'Rebuilding the bundled extensions into programs/develop/dist...'
    )

    run(process.execPath, [resolve(root, 'scripts/build-extensions.cjs')], {
      cwd: root
    })
  }

  console.log('Packing workspace tarballs...')
  const packDest = mkdtempSync(join(tmpdir(), 'extjs-smoke-tarballs-'))
  const tarballs = []

  for (const pkgRel of workspacePackages) {
    const pkgDir = resolve(root, pkgRel)
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    const distDir = join(pkgDir, 'dist')

    if (fast && pkgRel !== 'programs/extension') {
      if (existsSync(distDir)) {
        console.log(describeReusedDist(pkg.name, distDir, newestMtime(distDir)))
      } else {
        console.log(`compiling ${pkg.name} (no dist found)...`)
        run('pnpm', ['-C', pkgDir, 'run', 'compile'])
      }
    }

    run('pnpm', ['--dir', pkgDir, 'pack', '--pack-destination', packDest])

    const tgz = join(packDest, `${pkg.name}-${pkg.version}.tgz`)

    if (!existsSync(tgz)) {
      throw new Error(`pnpm pack did not produce expected tarball: ${tgz}`)
    }

    if (pkg.name === 'extension-develop') {
      const listing = run('tar', ['-tzf', tgz]).stdout.toString()
      assertCompanionsPacked(
        `${pkg.name}-${pkg.version}.tgz`,
        listing.split('\n')
      )
    }

    tarballs.push(tgz)
    console.log(`packed: ${pkg.name}-${pkg.version}.tgz`)
  }

  function installTarballs(cwd) {
    run('npm', ['init', '-y'], {cwd})
    run('npm', ['i', '--no-audit', '--no-fund', ...tarballs], {cwd})
  }

  // Scenario A: install packed tarballs, ensure help works
  {
    const tmp = mkdtempSync(join(tmpdir(), 'extjs-smoke-a-'))

    try {
      installTarballs(tmp)

      const size = assertLeanInstall(join(tmp, 'node_modules'))
      console.log(
        `Install size ok: ${size.toFixed(1)} MB without the rspack binary`
      )

      const out = run('npx', ['extension', '--help'], {cwd: tmp}).stdout
      const text = out.toString()

      if (!/Usage:\s+extension\s+/i.test(text)) {
        throw new Error('Help output missing Usage: extension')
      }

      console.log('Scenario A ok: extension --help works from packed tarballs')
    } finally {
      rmSync(tmp, {recursive: true, force: true})
    }
  }

  // Scenario B: build the bundled javascript template from packed tarballs
  {
    const tmp = mkdtempSync(join(tmpdir(), 'extjs-smoke-b-'))

    try {
      const projectDir = join(tmp, 'project')
      cpSync(templateJavascript, projectDir, {recursive: true})

      installTarballs(tmp)

      const env = {
        ...childEnv,
        EXTENSION_DEBUG: '1'
      }

      run(
        'npx',
        [
          'extension',
          'build',
          projectDir,
          '--browser=chromium',
          '--silent',
          'true'
        ],
        {cwd: tmp, env}
      )

      const distManifest = join(projectDir, 'dist', 'chromium', 'manifest.json')

      if (!existsSync(distManifest)) {
        throw new Error(`Build produced no dist manifest at ${distManifest}`)
      }

      console.log('Scenario B ok: build runs from packed tarballs')
    } finally {
      rmSync(tmp, {recursive: true, force: true})
    }
  }

  // Scenario C: the CLI sits apart from the project, the way npx runs it, and
  // every framework compiles with the copy the project installs.
  {
    const tmp = mkdtempSync(join(tmpdir(), 'extjs-smoke-c-'))

    try {
      const cliDir = join(tmp, 'cli')
      mkdirSync(cliDir)
      installTarballs(cliDir)
      const cli = join(cliDir, 'node_modules', 'extension', 'dist', 'cli.cjs')

      for (const project of FRAMEWORK_PROJECTS) {
        const projectDir = join(tmp, project.name.replace(/\s/g, '-'))
        writeFrameworkProject(projectDir, project)
        run('npm', ['i', '--no-audit', '--no-fund'], {cwd: projectDir})
        run(
          process.execPath,
          [cli, 'build', projectDir, '--browser=chromium'],
          {cwd: projectDir}
        )

        const built = readBuild(join(projectDir, 'dist', 'chromium'))

        if (!project.proof.test(built)) {
          throw new Error(
            `The ${project.name} project built, but ${project.proof} is nowhere in its output`
          )
        }
      }

      console.log(
        `Scenario C ok: ${FRAMEWORK_PROJECTS.map(({name}) => name).join(', ')} build with the project's own compilers`
      )
    } finally {
      rmSync(tmp, {recursive: true, force: true})
    }
  }

  rmSync(packDest, {recursive: true, force: true})
  console.log('Smoke tests passed.')
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main()
}
