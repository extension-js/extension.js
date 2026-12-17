// ██████╗ ███████╗██╗   ██╗████████╗ ██████╗  ██████╗ ██╗     ███████╗
// ██╔══██╗██╔════╝██║   ██║╚══██╔══╝██╔═══██╗██╔═══██╗██║     ██╔════╝
// ██║  ██║█████╗  ██║   ██║   ██║   ██║   ██║██║   ██║██║     ███████╗
// ██║  ██║██╔══╝  ╚██╗ ██╔╝   ██║   ██║   ██║██║   ██║██║     ╚════██║
// ██████╔╝███████╗ ╚████╔╝    ██║   ╚██████╔╝╚██████╔╝███████╗███████║
// ╚═════╝ ╚══════╝  ╚═══╝     ╚═╝    ╚═════╝  ╚═════╝ ╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

export type SessionFlags = {
  noOpen: boolean
  // The session opens a starting URL, so the welcome page stays behind it.
  startingUrl: boolean
  // The project's icon as a data URL, written by the CLI for Firefox.
  icon?: string
}

// The build ships this file from public/ with noOpen false. Under --no-open
// the CLI stages a per-session copy of this extension and overwrites the file
// beside its manifest, so the shared dist always says the session may open.
export const SESSION_FLAGS_FILE = 'extension-js-session.json'

// The build inlines the browser this copy of the companion was made for.
export function sessionBrowser(): string | undefined {
  return (import.meta as {env?: {EXTENSION_BROWSER?: string}}).env
    ?.EXTENSION_BROWSER
}

export function parseSessionFlags(raw: unknown): SessionFlags {
  const record =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}

  const icon =
    typeof record.icon === 'string' && record.icon.startsWith('data:image/')
      ? record.icon
      : undefined

  return {
    noOpen: record.noOpen === true,
    startingUrl: record.startingUrl === true,
    ...(icon ? {icon} : {})
  }
}

export async function readSessionFlags(): Promise<SessionFlags> {
  try {
    // A root-relative fetch resolves against the extension origin in both a
    // service worker and a background page.
    const response = await fetch(`/${SESSION_FLAGS_FILE}`)
    if (!response.ok) return parseSessionFlags(undefined)

    return parseSessionFlags(await response.json())
  } catch {
    // No file, or a runtime without fetch for extension URLs: open as before.
    return parseSessionFlags(undefined)
  }
}
