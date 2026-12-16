// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import developPackageJson from '../package.json'
import {codedError} from './coded-error'
import {CODES} from './messaging'
import type {
  OptionalDependencyContract,
  OptionalDependencyVerificationRule
} from './optional-dependency-types'

// The develop package.json is the single source of truth for hint versions so
// install hints can never drift from what ships.
const BUNDLED_DEPENDENCY_VERSIONS: Record<string, string> = {
  ...((developPackageJson as {dependencies?: Record<string, string>})
    .dependencies || {})
}

// Build a name@version spec pinned to the bundled version; fall back to the
// bare name so hints stay usable rather than throwing.
function spec(packageId: string): string {
  const version = BUNDLED_DEPENDENCY_VERSIONS[packageId]

  return version ? `${packageId}@${version}` : packageId
}

function specs(packageIds: string[]): string[] {
  return packageIds.map(spec)
}

function installRootRules(
  packageIds: string[]
): OptionalDependencyVerificationRule[] {
  return packageIds.map((packageId) => ({
    type: 'install-root',
    packageId
  }))
}

function defineContract(
  contract: OptionalDependencyContract
): OptionalDependencyContract {
  return contract
}

// Deliberately no typescript contract: swc compiles sources and strips types;
// verifying it would hard-fail TS projects that don't declare the package.
const OPTIONAL_DEPENDENCY_CONTRACTS = {
  'react-refresh': defineContract({
    id: 'react-refresh',
    integration: 'React',
    installPackages: specs(['react-refresh', '@rspack/plugin-react-refresh']),
    verificationRules: [
      ...installRootRules(['react-refresh', '@rspack/plugin-react-refresh']),
      {
        type: 'module-context-resolve',
        fromPackage: '@rspack/plugin-react-refresh',
        packageId: 'react-refresh'
      }
    ]
  }),
  vue: defineContract({
    id: 'vue',
    integration: 'Vue',
    // The compiler is the one the project's own vue brings.
    installPackages: specs(['rspack-vue-loader', 'vue']),
    verificationRules: installRootRules(['rspack-vue-loader', 'vue'])
  }),
  solid: defineContract({
    id: 'solid',
    integration: 'Solid',
    // Solid's own compiler, the way vite-plugin-solid runs it. TypeScript
    // syntax in .tsx is stripped by Babel in the same pass.
    installPackages: specs([
      'babel-loader',
      '@babel/core',
      'babel-preset-solid',
      '@babel/preset-typescript'
    ]),
    verificationRules: [
      ...installRootRules([
        'babel-loader',
        '@babel/core',
        'babel-preset-solid',
        '@babel/preset-typescript'
      ]),
      // The preset loads Babel itself. Yarn's Plug'n'Play hides a copy the
      // project does not declare, and Babel then fails from deep inside.
      {
        type: 'module-context-resolve',
        fromPackage: '@babel/preset-typescript',
        packageId: '@babel/core'
      }
    ]
  }),
  svelte: defineContract({
    id: 'svelte',
    integration: 'Svelte',
    // svelte only. No typescript here: requiring it would hard-fail Svelte
    // projects that never asked for TypeScript.
    installPackages: specs(['svelte']),
    verificationRules: installRootRules(['svelte'])
  }),
  less: defineContract({
    id: 'less',
    integration: 'LESS',
    installPackages: specs(['less']),
    verificationRules: installRootRules(['less'])
  }),
  postcss: defineContract({
    id: 'postcss',
    integration: 'PostCSS',
    installPackages: specs(['postcss', 'postcss-loader']),
    verificationRules: installRootRules(['postcss', 'postcss-loader'])
  }),
  sass: defineContract({
    id: 'sass',
    integration: 'SASS',
    installPackages: specs(['postcss-loader', 'postcss-scss', 'sass-loader']),
    verificationRules: installRootRules([
      'postcss-loader',
      'postcss-scss',
      'sass-loader'
    ])
  })
} satisfies Record<string, OptionalDependencyContract>

export function getOptionalDependencyContract(contractId: string) {
  const contract =
    OPTIONAL_DEPENDENCY_CONTRACTS[
      contractId as keyof typeof OPTIONAL_DEPENDENCY_CONTRACTS
    ]

  if (!contract) {
    throw codedError(
      CODES.E_OPTIONAL_DEP_UNKNOWN,
      `Unknown optional dependency contract: ${contractId}`
    )
  }

  return contract
}

export {
  OPTIONAL_DEPENDENCY_CONTRACTS,
  type OptionalDependencyContract,
  type OptionalDependencyVerificationRule
}
