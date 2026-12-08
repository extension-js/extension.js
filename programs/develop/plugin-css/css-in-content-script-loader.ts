//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import type {RuleSetRule} from '@rspack/core'
import {isGeckoBasedBrowser} from '../lib/constants'
import {extensionSchemeFor} from '../lib/extension-base-from-stack'
import {extensionBaseAttributeFor} from '../lib/taken-extension-base'
import {EXTENSIONJS_CONTENT_SCRIPT_LAYER} from '../plugin-web-extension/feature-scripts/contracts'
import type {DevOptions} from '../types'
import {
  buildCssRules,
  CSS_IMPORT_DEPENDENCY,
  type PreprocessorUsage
} from './css-lib/build-css-rules'

export async function cssInContentScriptLoader(
  projectPath: string,
  manifestPath: string,
  mode: DevOptions['mode'],
  usage: PreprocessorUsage = {},
  browser: DevOptions['browser'] = 'chrome',
  registerCssPropertiesOnPage = true
): Promise<RuleSetRule[]> {
  return buildCssRules(projectPath, mode, usage, {
    registerCssPropertiesOnPage,
    gecko: isGeckoBasedBrowser(String(browser)),
    baseAttribute: extensionBaseAttributeFor(manifestPath, browser),
    baseScheme: extensionSchemeFor(String(browser)),
    nonModuleType: 'asset/inline',
    // The layer follows the whole import graph, so a component's stylesheet
    // is inlined too. A manifest-declared sheet has no issuer and stays a file.
    issuerLayer: EXTENSIONJS_CONTENT_SCRIPT_LAYER,
    issuer: /./,
    // An @import inside a sheet that ships as a file stays in that file.
    dependency: {not: CSS_IMPORT_DEPENDENCY},
    manifestPath
  })
}
