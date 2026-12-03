//      ██╗███████╗      ███████╗██████╗  █████╗ ███╗   ███╗███████╗██╗    ██╗ ██████╗ ██████╗ ██╗  ██╗███████╗
//      ██║██╔════╝      ██╔════╝██╔══██╗██╔══██╗████╗ ████║██╔════╝██║    ██║██╔═══██╗██╔══██╗██║ ██╔╝██╔════╝
//      ██║███████╗█████╗█████╗  ██████╔╝███████║██╔████╔██║█████╗  ██║ █╗ ██║██║   ██║██████╔╝█████╔╝ ███████╗
// ██   ██║╚════██║╚════╝██╔══╝  ██╔══██╗██╔══██║██║╚██╔╝██║██╔══╝  ██║███╗██║██║   ██║██╔══██╗██╔═██╗ ╚════██║
// ╚█████╔╝███████║      ██║     ██║  ██║██║  ██║██║ ╚═╝ ██║███████╗╚███╔███╔╝╚██████╔╝██║  ██║██║  ██╗███████║
//  ╚════╝ ╚══════╝      ╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝╚══════╝ ╚══╝╚══╝  ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {WebpackError} from '@rspack/core'
import {toProjectRelativePath} from '../../lib/resource-path'
import * as messages from '../js-frameworks-lib/messages'

export interface MissingFrameworkLoaderOptions {
  framework: 'svelte' | 'vue'
  // The install command, in the project's package manager.
  install: () => string
}

interface MissingFrameworkLoaderContext {
  resourcePath: string
  rootContext?: string
  getOptions(): MissingFrameworkLoaderOptions
  emitError(error: Error): void
  cacheable?(flag: boolean): void
  _compilation?: {errors: Error[]}
}

export default function missingFrameworkLoader(
  this: MissingFrameworkLoaderContext
): string {
  const {framework, install} = this.getOptions()
  const file = toProjectRelativePath(this.rootContext, this.resourcePath)
  const error = Object.assign(
    new WebpackError(
      messages.frameworkNotInstalled(file, framework, install())
    ),
    {name: 'FrameworkMissing', file}
  )

  // Straight onto the compilation, so the message prints as written and
  // not under a "Module Error (from <loader>)" line naming this file.
  if (this._compilation) {
    // Read again on every rebuild, or a cached module would drop the error.
    this.cacheable?.(false)
    this._compilation.errors.push(error)
  } else {
    this.emitError(error)
  }

  // An empty component, so the parser adds no error of its own to this one.
  return 'export default {}'
}
