// ███████╗ █████╗ ███████╗ █████╗ ██████╗ ██╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗██╔══██╗██║
// ███████╗███████║█████╗  ███████║██████╔╝██║
// ╚════██║██╔══██║██╔══╝  ██╔══██║██╔══██╗██║
// ███████║██║  ██║██║     ██║  ██║██║  ██║██║
// ╚══════╝╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import type {PluginInterface} from '../browsers-types'
import type {SafariPipelineTools} from './safari-launch/tools'
import type {SafariUiTools} from './safari-ui/tools'

export type SafariPluginLike = Pick<
  PluginInterface,
  'extension' | 'noOpen' | 'instanceId' | 'dryRun'
> & {
  browser: PluginInterface['browser']
  safariBinary?: string
  developmentTeam?: string
  appName?: string
  bundleId?: string
  macOsOnly?: boolean
  // Absolute path of a square PNG the app icon set is made from, unchanged.
  appIcon?: string
  // What an App Store submission reads off the app: its category, its
  // export compliance answer and a build number of its own.
  appCategory?: string
  usesNonExemptEncryption?: boolean
  buildNumber?: string | number
  forceRegenerate?: boolean
  // Opened in the automation window once the dev session holds one.
  startingUrl?: string
  // Dev sessions announce the identity card and ready line after the first
  // full package; build/preview packaging stays quiet.
  announceDevReady?: boolean
  // The processes the pipeline drives. Unset means the real xcrun,
  // xcodebuild, open, osascript and pluginkit.
  tools?: SafariPipelineTools
  enableExtension?: boolean
  uiTools?: SafariUiTools
  // How long the enable step reads the unsigned box for an answered prompt.
  promptWaitMs?: number
  // How often a dev session checks that Safari still lists an ad-hoc row.
  rowWatchMs?: number
  // How long a dev run waits for the container app it opened to show up.
  raiseWaitMs?: number
}

export interface SafariBuildConfig {
  extensionDir: string
  projectLocation: string
  appName: string
  bundleIdentifier: string
  bundleIdDerived: boolean
  // Stamped as MARKETING_VERSION, and as CURRENT_PROJECT_VERSION when no
  // build number is set. See xcodeAppVersion in safari-config.
  appVersion: string
  macOsOnly: boolean
  language: 'swift' | 'objc'
  open: boolean
  safariBinary?: string
  developmentTeam?: string
  appIcon?: string
  // Stamped as CURRENT_PROJECT_VERSION. Unset, the app version is.
  buildNumber?: string
  // Written as LSApplicationCategoryType, such as
  // public.app-category.productivity.
  appCategory?: string
  // Written as ITSAppUsesNonExemptEncryption. Unset, the key is left out.
  usesNonExemptEncryption?: boolean
}
