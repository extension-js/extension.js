//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {type DenoConfig, parseJsoncSafe} from '../lib/deno-manifest'
import {readTemplatePackageJson} from '../lib/find-manifest-json'
import {describeJsonReadFailure} from '../lib/json-parse-position'
import * as messages from '../lib/messages'
import {CODES, isDebug} from '../lib/messaging'
import {isDenoRuntime} from '../lib/package-manager'
import {CreateError, failStep} from '../lib/utils'
import {
  getTemplateAwareScripts,
  resolveExtensionBinary,
  resolveExtensionDevDependencyVersion
} from './write-package-json'

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target)

    return true
  } catch {
    return false
  }
}

function renderJsoncEntries(entries: Record<string, string>): string {
  const pairs = Object.entries(entries)

  return pairs
    .map(([name, value], index) => {
      const separator = index < pairs.length - 1 ? ',' : ''

      return `    ${JSON.stringify(name)}: ${JSON.stringify(value)}${separator}`
    })
    .join('\n')
}

// Deno refuses npm versions younger than 24 hours, and a project made on
// release day asks for the release that just shipped. Only these skip it.
const EXTENSION_PACKAGES = [
  'npm:extension',
  'npm:extension-create',
  'npm:extension-develop',
  'npm:extension-install'
]

// Keeps the template's own age and exclusions, adding the Extension.js ones.
function withExtensionAgeExclusion(current: unknown) {
  const setting =
    current && typeof current === 'object' && !Array.isArray(current)
      ? (current as {age?: unknown; exclude?: unknown})
      : current === undefined
        ? {}
        : {age: current}
  const exclude = Array.isArray(setting.exclude) ? setting.exclude : []

  return {
    ...setting,
    exclude: [...new Set([...exclude, ...EXTENSION_PACKAGES])]
  }
}

// In primary mode deno.jsonc IS the project manifest (npm: specifiers in
// imports, nodeModulesDir auto); in companion mode package.json stays.
function renderDenoJsonc(
  tasks: Record<string, string>,
  imports?: Record<string, string>
): string {
  const importsSection = imports
    ? `  // npm dependencies, declared as npm: specifiers. \`deno install\`\n` +
      `  // resolves them, and the Extension.js toolchain reads them for\n` +
      `  // framework, CSS, and TypeScript detection.\n` +
      `  "imports": {\n` +
      `${renderJsoncEntries(imports)}\n` +
      `  },\n` +
      `\n`
    : `  // Dependencies stay declared in package.json, \`deno install\` resolves\n` +
      `  // them from there, and the Extension.js toolchain reads them for\n` +
      `  // framework detection. Keep Deno-native settings and tasks here.\n` +
      `\n`

  return (
    `{\n` +
    `  // Deno configuration for this Extension.js project.\n` +
    `\n` +
    importsSection +
    `  // Materialize npm dependencies in a real node_modules directory;\n` +
    `  // the bundler resolves project dependencies from it at dev/build time.\n` +
    `  "nodeModulesDir": "auto",\n` +
    `\n` +
    `  // Deno installs no npm version younger than 24 hours. Extension.js\n` +
    `  // packages skip that wait so a project made on release day installs,\n` +
    `  // and every other dependency keeps it.\n` +
    `  "minimumDependencyAge": {\n` +
    `    "exclude": [\n` +
    `${EXTENSION_PACKAGES.map((name) => `      ${JSON.stringify(name)}`).join(',\n')}\n` +
    `    ]\n` +
    `  },\n` +
    `\n` +
    `  // \`deno task <name>\` also finds binaries in node_modules/.bin,\n` +
    `  // so these run the locally installed Extension.js CLI.\n` +
    `  "tasks": {\n` +
    `${renderJsoncEntries(tasks)}\n` +
    `  }\n` +
    `}\n`
  )
}

function toNpmSpecifier(name: string, version: string): string {
  // Template dependencies occasionally point at other registries already.
  if (version.startsWith('npm:') || version.startsWith('jsr:')) return version

  return `npm:${name}@${version}`
}

async function collectTemplateImports(
  projectPath: string,
  cliVersion?: string
): Promise<Record<string, string>> {
  // Web-only remote templates may not include package.json.
  const templatePackageJson = readTemplatePackageJson(projectPath) ?? {}

  const declared: Record<string, string> = {
    ...(templatePackageJson.dependencies || {}),
    ...(templatePackageJson.devDependencies || {})
  }
  delete declared.extension

  const imports: Record<string, string> = {}

  for (const [name, version] of Object.entries(declared)) {
    if (typeof version !== 'string') continue

    imports[name] = toNpmSpecifier(name, version)
  }

  // Mirrors overridePackageJson: the local CLI in repo author mode, an exact
  // prerelease pin for canaries, a caret range otherwise.
  const extensionVersion =
    process.env.EXTENSION_ENV === 'development'
      ? '*'
      : resolveExtensionDevDependencyVersion(cliVersion)
  imports.extension = `npm:extension@${extensionVersion}`

  return imports
}

interface WriteDenoJsoncOptions {
  template?: string
  cliVersion?: string
  // When true, deno.jsonc becomes the project's only manifest: template deps
  // move into `imports` and package.json is removed (issue #482).
  primary?: boolean
}

async function readTemplateDenoConfig(configPath: string): Promise<DenoConfig> {
  const refuse = (reason: string, cause: unknown) =>
    new CreateError(
      messages.templateFileNotReadable(configPath, reason),
      CODES.E_TEMPLATE_NOT_FOUND,
      cause
    )
  let text: string
  let parsed: unknown

  try {
    text = await fs.readFile(configPath, 'utf8')
  } catch (error) {
    throw refuse(describeJsonReadFailure(error), error)
  }

  // parseJsoncSafe says where the text stops parsing and quotes none of it.
  try {
    parsed = parseJsoncSafe(text)
  } catch (error) {
    throw refuse((error as Error).message, error)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const reason = 'it does not hold a JSON object'

    throw refuse(reason, new TypeError(reason))
  }

  return parsed as DenoConfig
}

export async function writeDenoJsonc(
  projectPath: string,
  {template = 'javascript', cliVersion, primary = false}: WriteDenoJsoncOptions,
  logger: {log(...args: unknown[]): void; error(...args: unknown[]): void}
) {
  if (!isDenoRuntime()) {
    return
  }

  // Respect a Deno config the template itself ships. Deno's own discovery
  // prefers deno.json over deno.jsonc, so target the file Deno will read.
  let existingConfig: string | undefined

  for (const candidate of ['deno.json', 'deno.jsonc']) {
    if (await pathExists(path.join(projectPath, candidate))) {
      existingConfig = candidate
      break
    }
  }

  if (existingConfig && !primary) {
    return
  }

  const extensionBinary = await resolveExtensionBinary()
  const tasks = getTemplateAwareScripts(template, extensionBinary)
  const imports = primary
    ? await collectTemplateImports(projectPath, cliVersion)
    : undefined
  const configPath = existingConfig
    ? path.join(projectPath, existingConfig)
    : path.join(projectPath, 'deno.jsonc')
  // The template's own config is read before anything is written, so a broken
  // one is the template's file to fix and never a write that failed.
  const config = existingConfig
    ? await readTemplateDenoConfig(configPath)
    : undefined

  try {
    if (isDebug()) logger.log(messages.writingDenoJsonc())

    if (config) {
      // Primary mode with a template-shipped config: the config still has to
      // become the only manifest, with the `extension` import folded in and
      // package.json retired, or `deno task dev` never finds the CLI (#482).
      // Template imports stay authoritative for everything they pin, except
      // `extension`: that always matches the CLI doing the scaffold, same as
      // overridePackageJson rewrites devDependencies.extension. An old
      // template pin would otherwise install a CLI the rest of the scaffold
      // no longer speaks to.
      config.imports = {...(imports || {}), ...(config.imports || {})}

      if (imports?.extension) {
        config.imports.extension = imports.extension
      }

      // Always materialize a real node_modules: scaffold tasks invoke the
      // Extension.js CLI from node_modules/.bin. A template that sets
      // nodeModulesDir to "none"/"manual"/false would ship a config whose
      // tasks cannot resolve their tooling.
      config.nodeModulesDir = 'auto'
      config.minimumDependencyAge = withExtensionAgeExclusion(
        config.minimumDependencyAge
      )

      // Scaffold defaults first, template tasks on top, same order as
      // overridePackageJson scripts. A template that only adds fmt keeps
      // dev/build/…; a template that already defines dev keeps its version.
      config.tasks = {
        ...tasks,
        ...((config.tasks as Record<string, string> | undefined) || {})
      }

      await fs.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`)
    } else {
      await fs.writeFile(configPath, renderDenoJsonc(tasks, imports))
    }

    if (primary) {
      // The Deno config replaces package.json as the manifest.
      await fs.rm(path.join(projectPath, 'package.json'), {force: true})
    }
  } catch (error) {
    throw failStep(
      messages.writingDenoJsoncError(error, path.basename(configPath)),
      error,
      CODES.E_DESTINATION_NOT_WRITABLE
    )
  }
}
