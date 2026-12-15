import {describe, expect, it, vi} from 'vitest'

// What the resolver answers for a package the project lists and Node cannot
// find. This workspace has its own less, which a fixture would resolve to.
vi.mock('../../../lib/optional-deps-resolver', async (original) => ({
  ...(await original<object>()),
  ensureOptionalContractPackageResolved: async (input: {projectPath: string}) =>
    input.projectPath
}))

import {resolveLessLoader} from '../../css-tools/less'

describe('a less the project lists and has not installed', () => {
  it('stops the build with the command that installs it', async () => {
    const error = await resolveLessLoader('/no/such/project').catch(
      (reason: Error & {code?: string}) => reason
    )

    expect(error).toMatchObject({code: 'E_OPTIONAL_DEP_UNRESOLVED'})
    expect((error as Error).message).toMatch(/install -D less|add -D less/)
  })
})
