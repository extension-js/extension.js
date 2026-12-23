import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {parseJsoncSafe} from '../../lib/project-manifest'

type Paths = Record<string, unknown>

const DECLARATION_FILE = /\.d\.[cm]?ts$/i

function targetsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((target) => typeof target === 'string')
    : []
}

function withoutStar(text: string): string {
  return text.replace(/\/?\*$/, '')
}

function slashed(file: string): string {
  return file.split(path.sep).join('/')
}

// What the resolver reads of a tsconfig: the file itself, unless a `paths`
// entry there would send an import somewhere the type checker never does.
export function resolverTsConfig(configPath: string): {
  configFile: string
  alias: Record<string, string>
} {
  const asWritten = {configFile: configPath, alias: {}}
  let options: {baseUrl?: unknown; paths?: Paths} | undefined

  try {
    options = (
      parseJsoncSafe(fs.readFileSync(configPath, 'utf-8')) as {
        compilerOptions?: typeof options
      }
    )?.compilerOptions
  } catch {
    return asWritten
  }

  const paths = options?.paths
  if (!paths || typeof paths !== 'object') return asWritten

  const configDir = path.dirname(configPath)
  const base =
    typeof options?.baseUrl === 'string'
      ? path.resolve(configDir, options.baseUrl)
      : configDir
  const alias: Record<string, string> = {}
  const kept: Record<string, string[]> = {}
  let typesOnly = false

  for (const [key, value] of Object.entries(paths)) {
    const targets = targetsOf(value)

    // A declaration file describes a package and holds none of its code.
    if (targets.length > 0 && targets.every((t) => DECLARATION_FILE.test(t))) {
      typesOnly = true
      continue
    }

    kept[key] = targets.map((target) => slashed(path.resolve(base, target)))

    // A key that opens with a dot reads as a relative path to the resolver,
    // which never asks `paths` about one.
    if (key.startsWith('.') && targets.length > 0) {
      const to = path.resolve(base, withoutStar(targets[0]))

      alias[key.endsWith('*') ? withoutStar(key) : `${key}$`] = to
    }
  }

  if (!typesOnly) return {configFile: configPath, alias}

  const derived = path.join(
    os.tmpdir(),
    'extension-js-tsconfig',
    `${createHash('sha1').update(configPath).digest('hex').slice(0, 16)}.json`
  )
  // No `extends`: the resolver reads a drive-letter path there as a package
  // name, and `paths` with the base it hangs on is all it takes from the file.
  const text = JSON.stringify({
    compilerOptions: {
      ...(typeof options?.baseUrl === 'string' ? {baseUrl: slashed(base)} : {}),
      paths: kept
    }
  })

  try {
    fs.mkdirSync(path.dirname(derived), {recursive: true})

    if (!fs.existsSync(derived) || fs.readFileSync(derived, 'utf-8') !== text) {
      fs.writeFileSync(derived, text)
    }
  } catch {
    return {configFile: configPath, alias}
  }

  return {configFile: derived, alias}
}
