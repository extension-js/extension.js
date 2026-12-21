import {Compilation, type Compiler} from '@rspack/core'
import {findUnbuildablePageRefs} from '../../../lib/manifest/page-url-suffix'
import {filterKeysForThisBrowser} from '../../../lib/manifest-utils'
import type {DevOptions} from '../../../types'
import {reportToCompilation} from '../../shared/compilation-issues'
import {getOriginalManifest} from '../manifest-lib/manifest'
import * as messages from '../messages'

// An address in a page key ships as written with one warning. A key that
// holds only a query or a fragment names nothing a browser can open.
export class WarnUnbuildablePageRefs {
  public static readonly name: string = 'manifest:warn-unbuildable-page-refs'

  public readonly browser: DevOptions['browser']

  constructor(options: {browser?: DevOptions['browser']}) {
    this.browser = options.browser || 'chrome'
  }

  apply(compiler: Compiler) {
    compiler.hooks.thisCompilation.tap(
      WarnUnbuildablePageRefs.name,
      (compilation) => {
        compilation.hooks.processAssets.tap(
          {
            name: WarnUnbuildablePageRefs.name,
            stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONS
          },
          () => {
            const authored = getOriginalManifest(compilation)
            if (!authored) return

            const refs = findUnbuildablePageRefs(
              filterKeysForThisBrowser(authored, this.browser)
            )

            for (const ref of refs) {
              const isAddress = ref.kind === 'address'

              reportToCompilation(
                compilation,
                compiler,
                isAddress
                  ? messages.pageKeyHoldsAddress(ref.field, ref.value)
                  : messages.pageKeyHoldsNoFile(ref.field, ref.value),
                isAddress ? 'warning' : 'error',
                'manifest.json',
                isAddress ? 'ManifestPageIsAddress' : 'ManifestPageNamesNoFile'
              )
            }
          }
        )
      }
    )
  }
}
