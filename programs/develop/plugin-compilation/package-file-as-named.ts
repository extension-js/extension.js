import * as fs from 'node:fs'
import type {Compiler} from '@rspack/core'

const TYPESCRIPT_FILE = /\.([cm]?)tsx?$/i
const IN_A_PACKAGE = /[\\/]node_modules[\\/]/

interface CreateData {
  resource?: string
  request?: string
  userRequest?: string
}

function isFile(target: string): boolean {
  try {
    return fs.statSync(target).isFile()
  } catch {
    return false
  }
}

// A project's ./env.js import means env.ts, so the resolver tries the
// TypeScript name first. A package ships the JavaScript file it names.
export class PackageFileAsNamedPlugin {
  public static readonly name: string =
    'plugin-compilation:package-file-as-named'

  public apply(compiler: Compiler) {
    compiler.hooks.normalModuleFactory.tap(
      PackageFileAsNamedPlugin.name,
      (factory) => {
        factory.hooks.afterResolve.tap(
          PackageFileAsNamedPlugin.name,
          (data) => {
            const created = (data as {createData?: CreateData}).createData
            const resource = created?.resource

            if (!created || !resource || !IN_A_PACKAGE.test(resource)) return

            const [file, ...rest] = resource.split('?')
            const kind = TYPESCRIPT_FILE.exec(file)
            if (!kind) return

            const named = file.replace(TYPESCRIPT_FILE, `.${kind[1]}js`)
            if (!isFile(named)) return

            const swap = (text: string) => text.split(file).join(named)

            created.resource = [named, ...rest].join('?')
            if (created.request) created.request = swap(created.request)

            if (created.userRequest) {
              created.userRequest = swap(created.userRequest)
            }
          }
        )
      }
    )
  }
}
