// ███████╗ █████╗ ███████╗ █████╗ ██████╗ ██╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗██╔══██╗██║
// ███████╗███████║█████╗  ███████║██████╔╝██║
// ╚════██║██╔══██║██╔══╝  ██╔══██║██╔══██╗██║
// ███████║██║  ██║██║     ██║  ██║██║  ██║██║
// ╚══════╝╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {
  describeLaunchFailure,
  launchFailureCode,
  readReadyRunId,
  stampReadyBrowserLaunchFailed
} from '../browsers-lib/ready-stamp'
import type {BrowserLogger} from '../browsers-types'
import {
  packageSafariExtension,
  type SafariPackageResult,
  type SafariPipelineMode,
  type SafariPipelineTools
} from './safari-launch'
import type {SafariUiTools} from './safari-ui/tools'

export interface SafariPackagerOverrides {
  appName?: string
  bundleId?: string
  developmentTeam?: string
  macOsOnly?: boolean
  appIcon?: string
  appCategory?: string
  usesNonExemptEncryption?: boolean
  buildNumber?: string | number
  forceRegenerate?: boolean
  safariBinary?: string
  noOpen?: boolean
  startingUrl?: string
}

export interface SafariPackagerOptions extends SafariPackagerOverrides {
  browser?: 'safari' | 'webkit-based'
  announceDevReady?: boolean
  noOpen?: boolean
  dryRun?: boolean
  logger?: BrowserLogger
  tools?: SafariPipelineTools
  enableExtension?: boolean
  uiTools?: SafariUiTools
}

export type SafariPackagerFn = (
  distPath: string,
  mode?: SafariPipelineMode,
  overrides?: SafariPackagerOverrides
) => Promise<SafariPackageResult>

// An override that was never set must not erase a value the caller configured
// on the factory, and develop always sends the full override record with
// `undefined` in the slots the user left alone.
function withoutUndefined<T extends object>(input?: T): Partial<T> {
  if (!input) return {}

  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined)
  ) as Partial<T>
}

export function createSafariPackager(
  options: SafariPackagerOptions = {}
): SafariPackagerFn {
  const {
    browser = 'safari',
    noOpen = true,
    dryRun = false,
    logger,
    tools,
    enableExtension = false,
    uiTools,
    ...identity
  } = options

  return async (distPath, mode = 'full', overrides) => {
    // Only a dev session's first package is a launch. A build reports its own
    // failure, and a resync keeps the earlier build running.
    const isLaunch = mode === 'full' && options.announceDevReady === true
    const runId = isLaunch ? readReadyRunId(distPath) : undefined

    try {
      return await packageSafariExtension(
        {
          extension: [distPath],
          browser,
          noOpen,
          dryRun,
          tools,
          enableExtension,
          uiTools,
          ...withoutUndefined(identity),
          ...withoutUndefined(overrides)
        },
        distPath,
        logger,
        mode
      )
    } catch (error) {
      // Nothing runs the extension now, which the contract says the way
      // every launcher does.
      if (isLaunch) {
        stampReadyBrowserLaunchFailed(
          distPath,
          describeLaunchFailure(error),
          runId,
          launchFailureCode(error)
        )
      }

      throw error
    }
  }
}
