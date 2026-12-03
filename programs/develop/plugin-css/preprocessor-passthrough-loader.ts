//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as path from 'node:path'
import {WebpackError} from '@rspack/core'
import {toProjectRelativePath} from '../lib/resource-path'
import * as messages from './css-lib/messages'

export interface PreprocessorPassthroughLoaderOptions {
  // The install command for a tool, in the project's package manager.
  install: (tool: 'sass' | 'less') => string
  // A production build stops here: its output would ship unstyled.
  fail?: boolean
}

interface PreprocessorPassthroughLoaderContext {
  resourcePath: string
  rootContext?: string
  getOptions(): PreprocessorPassthroughLoaderOptions
  emitWarning(warning: Error): void
  emitError(error: Error): void
  _compilation?: {errors: Error[]}
}

export default function preprocessorPassthroughLoader(
  this: PreprocessorPassthroughLoaderContext,
  source: string
): string {
  const ext = path.extname(this.resourcePath || '').toLowerCase()
  const tool = ext === '.less' ? 'less' : 'sass'
  const {install, fail} = this.getOptions()
  const file = toProjectRelativePath(this.rootContext, this.resourcePath)
  const report = (message: string) =>
    Object.assign(new WebpackError(message), {
      name: 'CssPreprocessorMissing',
      file
    })

  if (fail) {
    const error = report(
      messages.preprocessorMissing(file, tool, install(tool))
    )

    // Straight onto the compilation, so the message prints as written and
    // not under a "Module Error (from <loader>)" line naming this file.
    if (this._compilation) this._compilation.errors.push(error)
    else this.emitError(error)
  } else {
    this.emitWarning(
      report(messages.preprocessorShippedUncompiled(file, tool, install(tool)))
    )
  }

  return source
}
