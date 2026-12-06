//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

// biome-ignore lint/style/useImportType: the published module.d.ts repeats this import as written
import {type ScaffoldPackageManager} from './lib/package-manager'
import {runCreate} from './run-create'
// biome-ignore lint/style/useImportType: the published module.d.ts repeats this import as written
import {type TemplateProvenance} from './steps/import-external-template'

// Re-exported so the CLI's template listing and the resolver that actually
// downloads a template read the SAME table. Two copies would drift, and the
// drift would show up as a name the help text offers and create cannot fetch.
export {
  resolveTemplateAlias,
  TEMPLATE_ALIASES
} from './steps/import-external-template'

export interface CreateLogger {
  log: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
}

export interface CreateOptions {
  template?: string
  install?: boolean
  git?: boolean
  // Off for a host that creates the project for someone else: package.json
  // then names a package manager only when the template pins one.
  declarePackageManager?: boolean
  cliVersion?: string
  logger?: CreateLogger
}

export interface CreateResult {
  projectPath: string
  projectName: string
  // The package.json name: the folder name, or one npm takes derived from it.
  packageName: string
  template: string
  depsInstalled: boolean
  // Whole seconds the dependency install took, absent when none ran.
  installSeconds?: number
  // The package manager the scaffold was created with; programmatic hosts read
  // this to render correct next steps instead of re-deriving from a lockfile.
  packageManager: ScaffoldPackageManager
  // The packageManager field written to package.json, as `name@version`.
  // Absent when the project declares none, so a host can say so or pin it.
  packageManagerSpec?: string
  // Which template corpus the scaffold was cut from (ref/source), also stamped
  // into the project as `.extension-create.json` for reproducibility.
  templateProvenance: TemplateProvenance
}

export async function extensionCreate(
  projectNameInput: string | undefined,
  {
    cliVersion,
    template,
    install = false,
    git = true,
    declarePackageManager = true,
    logger = console
  }: CreateOptions
): Promise<CreateResult> {
  return runCreate(projectNameInput, {
    cliVersion,
    template,
    install,
    git,
    declarePackageManager,
    logger
  })
}
