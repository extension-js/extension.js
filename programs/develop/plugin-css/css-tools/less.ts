//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {codedError} from '../../lib/coded-error'
import {resolveDevelopDistFile} from '../../lib/develop-context'
import {CODES, debugLine, isDebug, prefix} from '../../lib/messaging'
import {
  ensureOptionalContractPackageResolved,
  ensureOptionalPackageResolved,
  formatInstallHint
} from '../../lib/optional-deps-resolver'
import {hasProjectDependency} from '../../lib/project-manifest'
import * as messages from '../css-lib/messages'

let userMessageDelivered = false

export function isUsingLess(projectPath: string): boolean {
  if (hasProjectDependency(projectPath, 'less')) {
    if (!userMessageDelivered) {
      if (isDebug()) {
        debugLine(`${prefix('debug')} ${messages.isUsingIntegration('LESS')}`)
      }

      userMessageDelivered = true
    }

    return true
  }

  return false
}

interface LessLoader {
  loader: string
  options: {implementation?: string}
}

// A project that lists less-loader itself compiles with its own copy. Any
// other gets the one shipped here, on the less the project installs.
export async function resolveLessLoader(
  projectPath: string
): Promise<LessLoader> {
  if (hasProjectDependency(projectPath, 'less-loader')) {
    const loader = await ensureOptionalPackageResolved({
      integration: 'LESS',
      projectPath,
      dependencyId: 'less-loader'
    })

    return {loader, options: {}}
  }

  const implementation = await ensureOptionalContractPackageResolved({
    contractId: 'less',
    projectPath,
    dependencyId: 'less'
  })

  // A listed package that Node cannot reach answers with the project folder.
  if (implementation === projectPath) {
    throw codedError(
      CODES.E_OPTIONAL_DEP_UNRESOLVED,
      messages.lessNotInstalled(formatInstallHint(projectPath, ['less']))
    )
  }

  return {
    loader: resolveDevelopDistFile('less-loader/dist/cjs/index'),
    options: {implementation}
  }
}

export async function maybeUseLess(projectPath: string): Promise<void> {
  if (!isUsingLess(projectPath)) return

  await resolveLessLoader(projectPath)
}
