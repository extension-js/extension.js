//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {readFileSync} from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {readTemplatePackageJson} from '../lib/find-manifest-json'
import {logWarning} from '../lib/leveled-logger'
import * as messages from '../lib/messages'
import {CODES, isDebug} from '../lib/messaging'
import {
  declarePackageManager,
  type PackageManagerDeclaration,
  resolveProjectPackageManager,
  type ScaffoldPackageManager,
  type VersionProbe
} from '../lib/package-manager'
import {failStep} from '../lib/utils'

export async function resolveExtensionBinary(): Promise<string> {
  const developRoot = process.env.EXTENSION_CREATE_DEVELOP_ROOT

  if (developRoot) {
    // In repo author mode, route scaffolded scripts to the local CLI build so
    // `npm run dev` exercises current source changes instead of npm-published bits.
    const localCliPath = path.resolve(
      developRoot,
      '..',
      'cli',
      'dist',
      'cli.cjs'
    )

    try {
      await fs.access(localCliPath)

      return `node "${localCliPath}"`
    } catch {
      // Fall through to installed package binary path.
    }
  }

  if (process.env.EXTENSION_ENV === 'development') {
    return 'node node_modules/extension'
  }

  return 'extension'
}

function extensionJsPackageJsonScripts(extensionBinary: string) {
  return {
    dev: `${extensionBinary} dev`,
    start: `${extensionBinary} start`,
    build: `${extensionBinary} build`,
    preview: `${extensionBinary} preview`,
    'build:chrome': `${extensionBinary} build --browser chrome`,
    'build:firefox': `${extensionBinary} build --browser firefox`,
    'build:edge': `${extensionBinary} build --browser edge`
  }
}

// Monorepo templates keep manifest under packages/extension/src, so every
// command run from the root must target that package path explicitly.
export function extensionPackagePath(template: string): string | undefined {
  return String(template).toLowerCase().includes('monorepo')
    ? 'packages/extension'
    : undefined
}

export function getTemplateAwareScripts(
  template: string,
  extensionBinary: string
): Record<string, string> {
  const target = extensionPackagePath(template)

  if (target) {
    return {
      dev: `${extensionBinary} dev ${target}`,
      start: `${extensionBinary} start ${target}`,
      build: `${extensionBinary} build ${target}`,
      preview: `${extensionBinary} preview ${target}`,
      'build:chrome': `${extensionBinary} build ${target} --browser chrome`,
      'build:firefox': `${extensionBinary} build ${target} --browser firefox`,
      'build:edge': `${extensionBinary} build ${target} --browser edge`
    }
  }

  return extensionJsPackageJsonScripts(extensionBinary)
}

interface OverridePackageJsonOptions {
  template?: string
  cliVersion?: string
  // The name npm takes, which create derives from the folder name.
  packageName?: string
  packageManager?: ScaffoldPackageManager
  // False writes no packageManager field of our own, true unless given.
  declarePackageManager?: boolean
  // How the installed manager is asked its version, cross-spawn unless given.
  probeVersion?: VersionProbe
}

/* @invariant less rides in transitively and its postinstall is a no-op outside
 * less.js's own monorepo, so pnpm's "Ignored build scripts" note is noise. The
 * suppression is a pnpm field, so it is written only for a scaffold pnpm will
 * install; every other scaffold would carry a settings block for a package
 * manager it never runs. */
const BUILD_NOOP_DEPENDENCIES = ['less']

// Native packages that MUST run their install script or break at runtime
// (transformers ML stack); pnpm/bun need pre-approval, npm/yarn run by default.
const ML_NATIVE_BUILD_DEPENDENCIES = ['onnxruntime-node', 'sharp', 'protobufjs']
const ML_DEP_TRIGGERS = ['@huggingface/transformers', '@xenova/transformers']

const uniq = (values: Array<string | undefined>): string[] =>
  Array.from(new Set(values.filter(Boolean) as string[]))

// Engine-version override for callers that don't thread cliVersion (chiefly
// the MCP); "latest" would silently override a pinned/canary engine.
function engineVersionOverrideFromEnv(): string | undefined {
  const raw = (
    process.env.EXTENSION_CREATE_ENGINE_VERSION ||
    process.env.EXTENSION_MCP_CLI_VERSION ||
    ''
  ).trim()

  return raw || undefined
}

// extension-create publishes in lockstep with extension, so our own version is
// the RESOLVED engine version to pin when the caller gave none.
function ownCreatePackageVersion(): string | undefined {
  try {
    const pkg = JSON.parse(
      readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')
    )

    return typeof pkg.version === 'string' && pkg.version
      ? pkg.version
      : undefined
  } catch {
    return undefined
  }
}

export function resolveExtensionDevDependencyVersion(
  cliVersion?: string
): string {
  // Precedence: caller-provided version (the invoking CLI passes its own) →
  // explicit env override → our own lockstep version → floating `latest`.
  const resolved =
    cliVersion || engineVersionOverrideFromEnv() || ownCreatePackageVersion()

  if (!resolved) {
    return 'latest'
  }

  // Prerelease ranges like ^3.8.7-canary... can resolve to stable releases
  // with npm semver range matching; pin prereleases exactly.
  return resolved.includes('-') ? resolved : `^${resolved}`
}

export interface OverridePackageJsonResult {
  // The packageManager field as written, absent when the file has none.
  packageManagerSpec?: string
}

export async function overridePackageJson(
  projectPath: string,
  options: OverridePackageJsonOptions,
  logger: {log(...args: unknown[]): void; error(...args: unknown[]): void}
): Promise<OverridePackageJsonResult> {
  const {template = 'javascript', cliVersion} = options
  const packageName = options.packageName ?? path.basename(projectPath)
  const extensionBinary = await resolveExtensionBinary()

  // Web-only remote templates may not include package.json, so a missing one
  // starts from a minimal base. One that exists and does not parse is refused.
  const packageJson: Record<string, unknown> = readTemplatePackageJson(
    projectPath
  ) ?? {
    name: packageName,
    private: true,
    scripts: {},
    dependencies: {},
    devDependencies: {}
  }

  packageJson.scripts = packageJson.scripts || {}
  packageJson.dependencies = packageJson.dependencies || {}
  packageJson.devDependencies = {
    ...(packageJson.devDependencies || {}),
    // During development, we want to use the local version of Extension.js
    extension:
      process.env.EXTENSION_ENV === 'development'
        ? '*'
        : resolveExtensionDevDependencyVersion(cliVersion)
  }

  const packageManager =
    options.packageManager ?? resolveProjectPackageManager(projectPath)
  // Left out on request, so nothing is asked and nothing is warned about. A
  // pin the template ships is still in its fields and is kept.
  const declaration: PackageManagerDeclaration =
    options.declarePackageManager === false
      ? {}
      : await declarePackageManager(
          projectPath,
          packageManager,
          options.probeVersion,
          (waitedSeconds, limitSeconds) => {
            if (packageManager === 'deno') return

            logger.log(
              messages.packageManagerAskedAgain(
                packageManager,
                waitedSeconds,
                limitSeconds
              )
            )
          }
        )
  const packageManagerSpec = declaration.spec

  // Pre-approve dependency build scripts so one install just works on pnpm/bun;
  // native ML builds only approved when the project pulls the transformers stack.
  const declaredDeps = {
    ...((packageJson.dependencies as Record<string, string>) || {}),
    ...((packageJson.devDependencies as Record<string, string>) || {})
  }
  const usesMlNativeDeps = ML_DEP_TRIGGERS.some((dep) => declaredDeps[dep])
  const nativeBuildDeps = usesMlNativeDeps ? ML_NATIVE_BUILD_DEPENDENCIES : []

  const existingPnpm = (
    packageJson.pnpm && typeof packageJson.pnpm === 'object'
      ? packageJson.pnpm
      : {}
  ) as {ignoredBuiltDependencies?: string[]; onlyBuiltDependencies?: string[]}
  const installsWithPnpm = packageManager === 'pnpm'
  const ignoredBuilt = uniq([
    ...(existingPnpm.ignoredBuiltDependencies || []),
    ...(installsWithPnpm ? BUILD_NOOP_DEPENDENCIES : [])
  ])
  const onlyBuilt = uniq([
    ...(existingPnpm.onlyBuiltDependencies || []),
    ...nativeBuildDeps
  ])
  const trustedDeps = uniq([
    ...((packageJson.trustedDependencies as string[]) || []),
    ...nativeBuildDeps
  ])

  const pnpmSettings = {
    ...existingPnpm,
    ...(ignoredBuilt.length ? {ignoredBuiltDependencies: ignoredBuilt} : {}),
    ...(onlyBuilt.length ? {onlyBuiltDependencies: onlyBuilt} : {})
  }

  // The template author is the template's, never the scaffold's. A fresh
  // scaffold has no author yet, so the field is dropped rather than guessed.
  const templateFields: Record<string, unknown> = {...packageJson}
  delete templateFields.author

  // A pin kept here is one the project does not use, and the line printed
  // below says the file has no such field.
  if (declaration.undeclared) delete templateFields.packageManager

  const packageMetadata = {
    ...templateFields,
    name: packageName,
    private: true,
    ...(packageManagerSpec ? {packageManager: packageManagerSpec} : {}),
    scripts: {
      ...getTemplateAwareScripts(template, extensionBinary),
      ...((packageJson.scripts as Record<string, string>) || {})
    },
    dependencies: packageJson.dependencies,
    devDependencies: packageJson.devDependencies,
    ...(Object.keys(pnpmSettings).length ? {pnpm: pnpmSettings} : {}),
    ...(trustedDeps.length ? {trustedDependencies: trustedDeps} : {})
  }

  try {
    if (isDebug()) logger.log(messages.writingPackageJsonMetadata())

    await fs.writeFile(
      path.join(projectPath, 'package.json'),
      `${JSON.stringify(packageMetadata, null, 2)}\n`
    )
  } catch (error) {
    throw failStep(
      messages.writingPackageJsonMetadataError(error),
      error,
      CODES.E_DESTINATION_NOT_WRITABLE
    )
  }

  // The field is left out only when no version could be learned, and the
  // file that lacks it is on disk by now, so this is where the create says so.
  if (declaration.undeclared && packageManager !== 'deno') {
    logWarning(
      logger,
      messages.packageManagerUndeclared(packageManager, declaration.undeclared)
    )
  }

  const written = (packageMetadata as {packageManager?: unknown}).packageManager

  return typeof written === 'string' && written
    ? {packageManagerSpec: written}
    : {}
}
