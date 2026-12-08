// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import {createRequire} from 'node:module'
import * as path from 'node:path'
import packageJson from '../package.json'
import {debugLine} from './messaging'
import {parseJsonSafe} from './parse-json-safe'

const cjsRequire = createRequire(import.meta.url)

if (!process.env.EXTENSION_JS_OPTIONAL_DEPS_VERSION) {
  process.env.EXTENSION_JS_OPTIONAL_DEPS_VERSION = packageJson.version
}

function resolveDevelopRootFromDir(dir: string): string | undefined {
  try {
    const packageJsonPath = path.join(dir, 'package.json')
    if (!fs.existsSync(packageJsonPath)) return undefined

    const pkg = parseJsonSafe<{name?: unknown} | null>(
      fs.readFileSync(packageJsonPath, 'utf8')
    )
    if (pkg?.name === 'extension-develop') return dir
  } catch {
    return undefined
  }

  return undefined
}

function findDevelopRootFrom(startDir: string): string | undefined {
  let currentDir = startDir
  const maxDepth = 6

  for (let i = 0; i < maxDepth; i++) {
    const root = resolveDevelopRootFromDir(currentDir)
    if (root) return root

    const parent = path.dirname(currentDir)
    if (parent === currentDir) break

    currentDir = parent
  }

  return undefined
}

export function findExtensionDevelopRoot(
  startDir: string = __dirname
): string | null {
  const envRoot = process.env.EXTENSION_DEVELOP_ROOT

  if (envRoot) {
    const resolvedEnvRoot = resolveDevelopRootFromDir(path.resolve(envRoot))
    if (resolvedEnvRoot) return resolvedEnvRoot
  }

  return findDevelopRootFrom(startDir) || null
}

export function resolveDevelopInstallRoot(): string | undefined {
  const directRoot = findExtensionDevelopRoot()
  if (directRoot) return directRoot

  try {
    const pkgPath = cjsRequire.resolve('extension-develop/package.json', {
      paths: [__dirname]
    })

    return resolveDevelopRootFromDir(path.dirname(pkgPath))
  } catch {
    return undefined
  }
}

export function resolveDevelopDistRoot(): string {
  const installRoot = resolveDevelopInstallRoot()

  return installRoot
    ? path.join(installRoot, 'dist')
    : path.resolve(__dirname, '..')
}

export function resolveDevelopDistFile(stem: string): string {
  const installRoot = resolveDevelopInstallRoot()
  const distRoot = resolveDevelopDistRoot()
  const base = path.join(distRoot, stem)
  const candidates = [`${base}.js`, `${base}.cjs`, `${base}.mjs`, base]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      if (process.env.EXTENSION_DEBUG_DEVELOP_ROOT === '1') {
        debugLine(
          `[extjs:develop-root] ${stem} -> ${candidate} (installRoot=${installRoot || '<none>'})`
        )
      }

      return candidate
    }
  }

  if (process.env.EXTENSION_DEBUG_DEVELOP_ROOT === '1') {
    debugLine(
      `[extjs:develop-root] ${stem} -> ${base} (fallback, installRoot=${installRoot || '<none>'})`
    )
  }

  return base
}
