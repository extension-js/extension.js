// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {errorLine, humanLine, warnLine} from './messaging'

const BUNDLER_NAME = /rspack|webpack/i

export function scrubBrand(txt: string, brand = 'Extension.js'): string {
  if (!txt) return txt

  const safeBrand = brand.replace(/\$/g, '$$$$')
  const preserved: string[] = []

  const preserve = (value: string) => {
    const token = `__EXT_BRAND_PRESERVE_${preserved.length}__`
    preserved.push(value)

    return token
  }

  let output = txt
    // Keep upstream optimization warnings pointing to the actual bundler/docs.
    .replace(/\bRspack\b(?=\s+performance recommendations:)/gi, preserve)
    .replace(/https?:\/\/rspack\.(?:rs|dev)\/[^\s)]+/gi, preserve)
    // A name the reader types into a config file stays as written: a code
    // span, the quoted or destructured key, and a member such as rspack.X.
    .replace(/`[^`\n]*`/g, (span) =>
      BUNDLER_NAME.test(span) ? preserve(span) : span
    )
    .replace(/(['"])rspack\1/g, preserve)
    .replace(/\{\s*rspack\s*\}/g, preserve)
    .replace(/\brspack(?=\.(?!config\b)[A-Za-z_$])/g, preserve)
    .replace(/(?<!@)\bRspack\b/gi, safeBrand)
    .replace(/(?<!@)\bWebpack\b/gi, safeBrand)
    .replace(/(?<!@)\bwebpack-dev-server\b/gi, `${safeBrand} dev server`)
    .replace(/(?<!@)\bRspackDevServer\b/gi, `${safeBrand} dev server`)
    .replace(/ModuleBuildError:\s*/g, '')
    .replace(/ModuleParseError:\s*/g, '')
    .replace(/Error:\s*Module\s+build\s+failed.*?\n/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n{2}(?=WARNING in )/g, '\n')

  preserved.forEach((value, index) => {
    output = output.replace(`__EXT_BRAND_PRESERVE_${index}__`, () => value)
  })

  return output
}

export function makeSanitizedConsole(brand = 'Extension.js') {
  const sanitize = (a: unknown) =>
    typeof a === 'string' ? scrubBrand(a, brand) : a

  // The bundler's infrastructure logger prints through this facade, so its
  // stdout levels follow the human line off a machine-owned stdout.
  return {
    log: (...args: unknown[]) => humanLine(...args.map(sanitize)),
    info: (...args: unknown[]) => humanLine(...args.map(sanitize)),
    warn: (...args: unknown[]) => warnLine(...args.map(sanitize)),
    error: (...args: unknown[]) => errorLine(...args.map(sanitize))
  }
}
