// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import type {Configuration} from '@rspack/core'

const projectPlugins = new WeakSet<object>()

// Plugins the project's own config added on top of the base config, so a
// check can tell them from the ones Extension.js brings.
export function markProjectPlugins(
  base: Configuration,
  changed: Configuration
) {
  const own = new Set<unknown>(base.plugins || [])

  for (const plugin of changed.plugins || []) {
    if (plugin && typeof plugin === 'object' && !own.has(plugin)) {
      projectPlugins.add(plugin)
    }
  }
}

export function hasProjectPlugin(plugins: unknown): boolean {
  return (
    Array.isArray(plugins) &&
    plugins.some(
      (plugin) =>
        plugin && typeof plugin === 'object' && projectPlugins.has(plugin)
    )
  )
}
