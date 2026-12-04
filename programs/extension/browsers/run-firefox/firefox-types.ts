// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import type {
  BootRegistrationsWait,
  BrowserLogSink,
  ExtensionLoadRetryResult,
  PluginInterface
} from '../browsers-types'
import type {FirefoxRDPController} from './rdp/rdp-extension-controller'

export type FirefoxPluginLike = Pick<
  PluginInterface,
  | 'extension'
  | 'browserFlags'
  | 'profile'
  | 'profileSource'
  | 'persistProfile'
  | 'keepProfileChanges'
  | 'copyFromProfile'
  | 'preferences'
  | 'startingUrl'
  | 'noOpen'
  | 'geckoBinary'
  | 'geckoBinarySource'
  | 'instanceId'
  | 'port'
  | 'logLevel'
  | 'logContexts'
  | 'logFormat'
  | 'logTimestamps'
  | 'logColor'
  | 'logUrl'
  | 'logTab'
  | 'dryRun'
> & {
  browser: PluginInterface['browser']
}

export interface FirefoxPluginRuntime extends FirefoxPluginLike {
  rdpController?: FirefoxRDPController
  browserVersionLine?: string
  // Resolved launch identity for the dev banner: the RDP layer prints the
  // card, the launcher owns the profile and binary, these carry them across.
  launchProfilePath?: string
  launchBinaryPath?: string
  launchBinaryProvenance?: 'managed' | 'pinned' | 'system' | 'snapshot'
  launchBinaryPinnedBy?: string
  logSink?: BrowserLogSink
  // The dev server's word that the background's boot registrations answered.
  awaitBootRegistrations?: BootRegistrationsWait
  // A production run whose built background names a registration: no dev
  // server answers for it, so the launcher asks the background itself.
  bootRegistrationsFromBackground?: boolean
  // The dev session reopens a closed browser on a line typed at its terminal.
  reopenable?: boolean
  // Set by the launcher, so the debugger dial stops waiting on a browser
  // whose process has already left.
  isBrowserGone?: () => boolean
  // Gecko's reason for throwing the add-on out, set at launch. Withholds the
  // ready line, exactly as the Chromium runtime's twin field does.
  extensionLoadRefused?: string
  // Bound at the refusal so a later compile can re-offer the same dist.
  retryAddonInstall?: () => Promise<ExtensionLoadRetryResult>
}
