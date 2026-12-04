const env = process.env

// The suites assert on exact human-readable output. A caller's FORCE_COLOR
// wraps that output in ANSI and breaks the assertions, so color is forced
// off before any message module loads: monochrome is the test contract.
// Spawned CLI children inherit this environment too.
env.FORCE_COLOR = '0'
env.NO_COLOR = '1'

// Same contract for verbosity: author-mode envs add debug lines that break
// exact-output assertions. Specs that test debug behavior set these
// themselves per-test; the suite baseline is the default tier.
Reflect.deleteProperty(env, 'EXTENSION_AUTHOR_MODE')
Reflect.deleteProperty(env, 'EXTENSION_DEBUG')
Reflect.deleteProperty(env, 'EXTENSION_VERBOSITY')
Reflect.deleteProperty(env, 'EXTENSION_VERBOSITY_HOLDS')
