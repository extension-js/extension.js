import * as fs from 'node:fs'
import type {Compilation, Compiler} from '@rspack/core'
import * as messages from './compilation-lib/messages'
import {nodeBuiltinName} from './node-builtins'

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const CANNOT_RESOLVE = /Module not found: Can't resolve '([^']+)'/

type BuildError = Error & {
  module?: {resource?: string}
  loc?: unknown
  file?: string
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Walks back from the import to the block that holds it. A try block means
// the author wrote what happens when the package is not there.
export function importsInsideTry(source: string, request: string): boolean {
  const call = new RegExp(
    `\\bimport\\s*\\(\\s*(['"\`])${escaped(request)}\\1\\s*\\)`,
    'g'
  )

  for (const match of source.matchAll(call)) {
    let depth = 0

    for (let index = match.index - 1; index >= 0; index--) {
      const char = source[index]

      if (char === '}') depth++
      if (char !== '{') continue

      if (depth > 0) {
        depth--
        continue
      }

      if (/\btry\s*$/.test(source.slice(Math.max(0, index - 16), index))) {
        return true
      }
    }
  }

  return false
}

// The upstream error reads as a broken project. For an import the code
// already guards, it is a package the browser build was never meant to hold.
export class GuardedImportHintPlugin {
  apply(compiler: Compiler) {
    const name = GuardedImportHintPlugin.name

    compiler.hooks.afterCompile.tap(name, (compilation: Compilation) => {
      const ErrorCtor = compiler.rspack?.WebpackError || Error
      const errors = compilation.errors as unknown as BuildError[]

      for (let index = 0; index < errors.length; index++) {
        const error = errors[index]
        const text = String(error?.message || '').replace(ANSI, '')
        const request = CANNOT_RESOLVE.exec(text)?.[1]
        const issuer = String(error?.module?.resource || '').split('?')[0]

        if (!request || !issuer || /^[./]/.test(request)) continue
        if (nodeBuiltinName(request)) continue

        let source: string

        try {
          source = fs.readFileSync(issuer, 'utf8')
        } catch {
          continue
        }

        if (!importsInsideTry(source, request)) continue

        const next = new ErrorCtor(
          messages.guardedImportDoesNotResolve(
            request,
            String(error.message || '')
          )
        ) as BuildError

        next.name = error.name
        if (error.module) next.module = error.module
        if (error.loc) next.loc = error.loc
        if (error.file) next.file = error.file

        errors.splice(index, 1, next)
      }
    })
  }
}
