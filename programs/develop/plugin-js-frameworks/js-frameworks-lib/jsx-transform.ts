//      ██╗███████╗      ███████╗██████╗  █████╗ ███╗   ███╗███████╗██╗    ██╗ ██████╗ ██████╗ ██╗  ██╗███████╗
//      ██║██╔════╝      ██╔════╝██╔══██╗██╔══██╗████╗ ████║██╔════╝██║    ██║██╔═══██╗██╔══██╗██║ ██╔╝██╔════╝
//      ██║███████╗█████╗█████╗  ██████╔╝███████║██╔████╔██║█████╗  ██║ █╗ ██║██║   ██║██████╔╝█████╔╝ ███████╗
// ██   ██║╚════██║╚════╝██╔══╝  ██╔══██╗██╔══██║██║╚██╔╝██║██╔══╝  ██║███╗██║██║   ██║██╔══██╗██╔═██╗ ╚════██║
// ╚█████╔╝███████║      ██║     ██║  ██║██║  ██║██║ ╚═╝ ██║███████╗╚███╔███╔╝╚██████╔╝██║  ██║██║  ██╗███████║
//  ╚════╝ ╚══════╝      ╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝╚══════╝ ╚══╝╚══╝  ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import {createRequire} from 'node:module'
import * as path from 'node:path'
import {isUsingPreact} from '../js-tools/preact'
import {isUsingReact} from '../js-tools/react'
import {isUsingSolid} from '../js-tools/solid'
import {isUsingVue} from '../js-tools/vue'

export type JsxImportSource = 'react' | 'preact' | 'solid-js' | 'vue'

export function isUsingJsxFramework(projectPath: string): boolean {
  return (
    isUsingReact(projectPath) ||
    isUsingPreact(projectPath) ||
    isUsingSolid(projectPath) ||
    isUsingVue(projectPath)
  )
}

// The automatic JSX runtime is imported from the renderer the project
// installed. React comes last: Preact and Vue projects often carry React
// types without wanting react/jsx-runtime in the bundle.
export function getJsxImportSource(projectPath: string): JsxImportSource {
  if (isUsingSolid(projectPath)) return 'solid-js'
  if (isUsingPreact(projectPath) && !isUsingReact(projectPath)) return 'preact'

  if (
    isUsingVue(projectPath) &&
    !isUsingReact(projectPath) &&
    !isUsingPreact(projectPath)
  ) {
    return 'vue'
  }

  return 'react'
}

// React 17 added react/jsx-runtime and backported it to 16.14. An older
// React has none, so the automatic runtime would import a file not there.
function reactLacksJsxRuntime(projectPath: string): boolean {
  try {
    const manifest = createRequire(
      path.join(projectPath, 'package.json')
    ).resolve('react/package.json')

    return !fs.existsSync(path.join(path.dirname(manifest), 'jsx-runtime.js'))
  } catch {
    return false
  }
}

type SwcJsxRuntime =
  | {runtime: 'automatic'; importSource: string}
  | {runtime: 'classic'; pragma?: string; pragmaFrag?: string}

// A tsconfig that names its own factory asks for those calls, and an
// installed React without a JSX runtime can take nothing but createElement.
export function swcJsxRuntime(
  projectPath: string,
  importSource: string,
  flags: {jsx?: unknown; jsxFactory?: unknown; jsxFragmentFactory?: unknown}
): SwcJsxRuntime {
  const asksClassic =
    typeof flags.jsx === 'string' &&
    flags.jsx.toLowerCase() === 'react' &&
    typeof flags.jsxFactory === 'string'

  if (
    !asksClassic &&
    !(importSource === 'react' && reactLacksJsxRuntime(projectPath))
  ) {
    return {runtime: 'automatic', importSource}
  }

  return {
    runtime: 'classic',
    ...(asksClassic && typeof flags.jsxFactory === 'string'
      ? {pragma: flags.jsxFactory}
      : {}),
    ...(asksClassic && typeof flags.jsxFragmentFactory === 'string'
      ? {pragmaFrag: flags.jsxFragmentFactory}
      : {})
  }
}

interface SwcParserOptions {
  syntax: 'typescript' | 'ecmascript'
  tsx?: boolean
  jsx?: boolean
  dynamicImport: boolean
  // `using` runs as written in the browsers a build targets, and the
  // JavaScript parser refuses it unless told.
  explicitResourceManagement?: boolean
}

// The file extension decides the parser: a .ts file never holds JSX and a
// .jsx file always may, whatever tsconfig or framework the project has.
export function swcParserForFile(
  resourcePath: string,
  jsxInPlainJs: boolean
): SwcParserOptions {
  const clean = String(resourcePath || '').split('?')[0]
  const ext = path.extname(clean).toLowerCase()

  if (ext === '.tsx' || ext === '.mtsx') {
    return {syntax: 'typescript', tsx: true, dynamicImport: true}
  }

  if (ext === '.ts' || ext === '.mts' || ext === '.cts') {
    return {syntax: 'typescript', tsx: false, dynamicImport: true}
  }

  if (ext === '.jsx' || ext === '.mjsx') {
    return {
      syntax: 'ecmascript',
      jsx: true,
      dynamicImport: true,
      explicitResourceManagement: true
    }
  }

  return {
    syntax: 'ecmascript',
    jsx: jsxInPlainJs,
    dynamicImport: true,
    explicitResourceManagement: true
  }
}
