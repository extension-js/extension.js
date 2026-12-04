// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import type {BackgroundSession} from '../../../browsers-lib/built-boot-registrations'
import type {BrowserType, CompilationLike} from '../../../browsers-types'
import {wakeExtensionBackground} from '../evaluate-extension-document'
import {RemoteFirefox} from '../remote-firefox'

type PluginLike = {
  isBrowserGone?: () => boolean
  extension: string | string[]
  browser: BrowserType
  browserFlags?: string[]
  profile?: string | false
  preferences?: Record<string, unknown>
  startingUrl?: string
  geckoBinary?: string
  instanceId?: string
  source?: string | boolean
  watchSource?: boolean
  port?: number | string
  browserVersionLine?: string
  launchProfilePath?: string
  launchBinaryPath?: string
  launchBinaryProvenance?: 'managed' | 'pinned' | 'system' | 'snapshot'
  launchBinaryPinnedBy?: string
  addonPathForBrowser?: (localPath: string) => string
}

export class FirefoxRDPController {
  private readonly remote: RemoteFirefox
  private readonly debugPort: number

  constructor(plugin: PluginLike, debugPort: number) {
    const normalizedDebugPort =
      typeof debugPort === 'string' ? parseInt(debugPort, 10) : debugPort
    this.remote = new RemoteFirefox({
      extension: plugin.extension,
      browser: plugin.browser,
      browserFlags: plugin.browserFlags,
      profile: plugin.profile,
      preferences: plugin.preferences,
      startingUrl: plugin.startingUrl,
      chromiumBinary: undefined,
      geckoBinary: plugin.geckoBinary,
      instanceId: plugin.instanceId,
      port: debugPort,
      // The launcher hands us the concrete port Firefox started with; pin it so the
      // add-on install connects to THAT port instead of re-deriving it.
      resolvedRdpPort: normalizedDebugPort,
      browserVersionLine: plugin.browserVersionLine,
      launchProfilePath: plugin.launchProfilePath,
      launchBinaryPath: plugin.launchBinaryPath,
      launchBinaryProvenance: plugin.launchBinaryProvenance,
      launchBinaryPinnedBy: plugin.launchBinaryPinnedBy,
      addonPathForBrowser: plugin.addonPathForBrowser,
      isBrowserGone: plugin.isBrowserGone
    })

    this.debugPort = normalizedDebugPort
  }

  async ensureLoaded(compilation: CompilationLike): Promise<void> {
    await this.remote.installAddons(compilation)
  }

  getAddonInstallRefusalReason(): string | null {
    return this.remote.getAddonInstallRefusalReason()
  }

  async openNewTab(): Promise<boolean> {
    return await this.remote.openNewTab()
  }

  async openStartingUrl(
    url: string,
    beforeNavigate?: () => void
  ): Promise<boolean> {
    return await this.remote.openStartingUrl(url, beforeNavigate)
  }

  async openBackgroundSession(): Promise<BackgroundSession | undefined> {
    return await this.remote.openBackgroundSession()
  }

  async reloadAddon(): Promise<boolean> {
    return await this.remote.reloadInstalledAddon()
  }

  async uninstallAddon(): Promise<boolean> {
    return await this.remote.uninstallInstalledAddon()
  }

  disconnect(): void {
    this.remote.disconnect()
  }

  getExtensionId(): string | undefined {
    return this.remote.getDerivedExtensionId()
  }

  getExtensionBaseUrl(): string | undefined {
    return this.remote.getExtensionBaseUrl()
  }

  async wakeBackground(timeoutMs: number): Promise<boolean> {
    const extensionId = this.getExtensionId()
    if (!extensionId || !this.debugPort) return false

    return await wakeExtensionBackground({
      rdpPort: this.debugPort,
      extensionId,
      timeoutMs
    })
  }

  async enableUnifiedLogging(opts: {
    level?: string
    contexts?: string[] | undefined
    urlFilter?: string | undefined
    tabFilter?: number | string | undefined
    format?: 'pretty' | 'json' | 'ndjson'
    timestamps?: boolean
    color?: boolean
  }): Promise<void> {
    await this.remote.enableUnifiedLogging(opts)
  }
}
