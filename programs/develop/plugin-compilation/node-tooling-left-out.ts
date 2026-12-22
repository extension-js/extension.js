import * as path from 'node:path'
import type {Compilation, Compiler} from '@rspack/core'
import {sayPendingAfterCompile} from '../lib/pending-diagnostics'
import {isNodeToolingScript} from '../lib/special-folders/get-data'
import * as messages from './compilation-lib/messages'

// An import() with a computed path takes in every file of its folder. A
// Node.js tool kept in scripts/ is one of them and can never be a module.
export class NodeToolingLeftOut {
  public static readonly name: string = 'warn-node-tooling-left-out'
  private readonly files = new Set<string>()
  private readonly asked = new Map<string, boolean>()

  constructor(private readonly projectRoot: string) {}

  // Whether the file a computed import reaches is such a tool, noted if so.
  leavesOut(file: string): boolean {
    const relative = path
      .relative(this.projectRoot, file)
      .split(path.sep)
      .join('/')

    if (relative.startsWith('..') || !/(?:^|\/)scripts\//.test(relative)) {
      return false
    }

    if (/(?:^|\/)node_modules\//.test(relative)) return false

    let tooling = this.asked.get(file)

    if (tooling === undefined) {
      tooling = isNodeToolingScript(file)
      this.asked.set(file, tooling)
    }

    if (tooling) this.files.add(relative)

    return tooling
  }

  apply(compiler: Compiler): void {
    sayPendingAfterCompile(
      compiler,
      NodeToolingLeftOut.name,
      (compilation: Compilation) => {
        if (this.files.size === 0) return

        const ErrorCtor = compiler.rspack?.WebpackError || Error
        const warning = new ErrorCtor(
          messages.nodeToolingLeftOutOfImport([...this.files].sort())
        )

        warning.name = 'NodeToolingLeftOutWarning'
        compilation.warnings.push(warning)

        this.files.clear()
        this.asked.clear()
      }
    )
  }
}
