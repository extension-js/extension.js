//      ██╗███████╗      ███████╗██████╗  █████╗ ███╗   ███╗███████╗██╗    ██╗ ██████╗ ██████╗ ██╗  ██╗███████╗
//      ██║██╔════╝      ██╔════╝██╔══██╗██╔══██╗████╗ ████║██╔════╝██║    ██║██╔═══██╗██╔══██╗██║ ██╔╝██╔════╝
//      ██║███████╗█████╗█████╗  ██████╔╝███████║██╔████╔██║█████╗  ██║ █╗ ██║██║   ██║██████╔╝█████╔╝ ███████╗
// ██   ██║╚════██║╚════╝██╔══╝  ██╔══██╗██╔══██║██║╚██╔╝██║██╔══╝  ██║███╗██║██║   ██║██╔══██╗██╔═██╗ ╚════██║
// ╚█████╔╝███████║      ██║     ██║  ██║██║  ██║██║ ╚═╝ ██║███████╗╚███╔███╔╝╚██████╔╝██║  ██║██║  ██╗███████║
//  ╚════╝ ╚══════╝      ╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝╚══════╝ ╚══╝╚══╝  ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as path from 'node:path'
import colors from 'pintor'
import {fmt, prefix} from '../../lib/messaging'

export {isUsingIntegration} from '../../lib/integration-message'

// Only a single-file component needs vue-loader, so only that is refused:
// a Vue 2 project written with render functions builds like any script.
const VUE_FILES_SHOWN = 5

export function vueTwoSingleFileComponent(
  version: string,
  files: string[],
  projectPath: string
) {
  const shown = files
    .slice(0, VUE_FILES_SHOWN)
    .map((file) => `- ${colors.underline(path.relative(projectPath, file))}`)
  const rest = files.length - shown.length
  const list = [...shown, ...(rest > 0 ? [`- +${rest} more`] : [])].join('\n')

  return (
    `Vue ${version} is installed, and Extension.js compiles .vue files for Vue 3 only.\n` +
    `${list}\n` +
    `Vue 2 reached end of life in December 2023 and vue-loader 15 cannot read the loader rules this build uses.\n` +
    `Upgrade to ${colors.yellow('vue@3')} with ${colors.yellow('vue-loader@17')}, or write these components as render functions.`
  )
}

export function frameworkNotInstalled(
  resourcePath: string,
  framework: 'svelte' | 'vue',
  install: string
) {
  const name = framework === 'svelte' ? 'Svelte' : 'Vue'

  return [
    `This ${name} file was not compiled.`,
    `${colors.gray('PATH')} ${colors.underline(resourcePath)}`,
    `The ${colors.blue(framework)} package isn't installed in this project.`,
    `Install it to build this file: ${colors.blue(install)}`
  ].join('\n')
}

export function creatingTSConfig() {
  return `${prefix('info')} Creating a default tsconfig.json…`
}

// Vue brings its compiler along from 3.2.13 on.
export function vueCompilerMissing(
  version: string | undefined,
  install: (spec: string) => string
) {
  const compiler = version
    ? `@vue/compiler-sfc@${version}`
    : '@vue/compiler-sfc'

  return (
    `[Vue] No compiler for .vue files was found next to ${colors.yellow(version ? `vue@${version}` : 'vue')}.\n` +
    `Upgrade to ${colors.yellow('vue@3.2.13')} or newer, or install the compiler with: ${install(compiler)}`
  )
}

// svelte-loader compiles with the svelte that sits beside it, so a project
// that installs another release gets output its own runtime cannot run.
export function svelteCompilerRuntimeMismatch(
  compilerVersion: string,
  projectVersion: string
) {
  return (
    `${prefix('warn')} Svelte ${colors.blue(compilerVersion)} compiles this project, ` +
    `which installs svelte ${colors.blue(projectVersion)}.\n` +
    `The build uses ${colors.blue(compilerVersion)} for both, so the page mounts. ` +
    `Remove ${colors.blue('svelte-loader')} from the project to compile with ${colors.blue(projectVersion)} instead.`
  )
}

// What a vue.loader or svelte.loader file threw while it was imported.
export function loaderOptionsLoadFailed(configPath: string, cause: unknown) {
  const thrown =
    cause instanceof Error ? cause.message.trim() : String(cause ?? '').trim()
  const reason = thrown || 'The file threw an error with no message.'

  return (
    `${prefix('error')} Couldn't load ${colors.blue(path.basename(configPath))}.\n` +
    `${fmt.label('PATH')} ${fmt.val(configPath)}\n` +
    `${colors.red(reason)}\n` +
    `Fix the loader options file, then run the command again.`
  )
}

export function isUsingCustomLoader(loaderPath: string) {
  return `${prefix('debug')} loader   custom=${loaderPath}`
}

export function jsFrameworksIntegrationsEnabled(integrations: string[]) {
  const names = integrations.length > 0 ? integrations.join(',') : 'none'

  return (
    `${prefix('debug')} js       integrations=${integrations.length} ` +
    `names=${names}`
  )
}

export function jsFrameworksConfigsDetected(
  tsConfigPath?: string,
  tsRoot?: string,
  targets?: string[]
) {
  const val = (v?: string) => v || 'none'
  const tgt = targets?.length ? targets.join(',') : 'default'

  return (
    `${prefix('debug')} js       config tsconfig=${val(tsConfigPath)} ` +
    `tsRoot=${val(tsRoot)} swcTargets="${tgt}"`
  )
}

export function jsFrameworksBabelConfig(configPath: string) {
  return `${prefix('debug')} js       babel config=${configPath}`
}

export function jsFrameworksHmrSummary(enabled: boolean, frameworks: string[]) {
  const names = frameworks.length > 0 ? frameworks.join(',') : 'none'

  return (
    `${prefix('debug')} js       hmr=${enabled ? 'enabled' : 'disabled'} ` +
    `frameworks=${names}`
  )
}
