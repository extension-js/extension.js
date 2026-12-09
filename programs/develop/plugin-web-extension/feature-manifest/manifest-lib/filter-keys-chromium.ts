// ███╗   ███╗ █████╗ ███╗   ██╗██╗███████╗███████╗███████╗████████╗
// ████╗ ████║██╔══██╗████╗  ██║██║██╔════╝██╔════╝██╔════╝╚══██╔══╝
// ██╔████╔██║███████║██╔██╗ ██║██║█████╗  █████╗  ███████╗   ██║
// ██║╚██╔╝██║██╔══██║██║╚██╗██║██║██╔══╝  ██╔══╝  ╚════██║   ██║
// ██║ ╚═╝ ██║██║  ██║██║ ╚████║██║██║     ███████╗███████║   ██║
// ╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝╚═╝╚═╝     ╚══════╝╚══════╝   ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {isChromiumBasedBrowser} from '../../../lib/constants'
import type {DevOptions, Manifest} from '../../../types'

// Chromium reads nothing under this key and lists it as an unrecognized
// manifest key on its extensions page, so a Chromium build ships without it.
export function dropChromiumUnreadKeys(
  manifest: Manifest,
  browser: DevOptions['browser']
): Manifest {
  if (!isChromiumBasedBrowser(String(browser))) return manifest
  if (!('browser_specific_settings' in (manifest as object))) return manifest

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const {browser_specific_settings, ...rest} = manifest as Record<
    string,
    unknown
  >

  return rest as Manifest
}
