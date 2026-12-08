// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

const slashed = (file: string) => file.replace(/\\/g, '/')

// A loader keeps its name as the package it ships in, or as the file when
// it sits in no package.
export function loaderName(loaderPath: string): string {
  const file = slashed(loaderPath).replace(/\?\?.*$/, '')
  const inPackage = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)

  return inPackage ? inPackage[1] : file.slice(file.lastIndexOf('/') + 1)
}

// The package name covers an install the bundler reached through a link,
// where the printed path is not under the root this process resolved.
export function isOwnLoader(loaderPath: string, ownRoot: string): boolean {
  const root = slashed(ownRoot).replace(/\/+$/, '').toLowerCase()
  const file = slashed(loaderPath).toLowerCase()

  return (
    (!!root && file.startsWith(`${root}/`)) ||
    loaderName(loaderPath) === 'extension-develop'
  )
}
