# `plugin-browsers`

`plugin-browsers` runs the browser of an `extension dev` session from the
compiler's `done` hook. It handles browsers only. What an edit must reload is
answered by `plugin-reload`, session restarts belong to `dev-server`, and the
launchers themselves live in the CLI (`programs/extension/browsers`). This
folder never imports `programs/extension`: the CLI injects the launcher and
the Safari packager.

## Public API

Exported from `index.ts` and `safari-dev-plugin.ts`, and through `module.ts`
for library callers:

- `BrowsersPlugin`, for Chromium and Gecko browsers. The first build that
  compiles calls the injected `BrowserLauncherFn` with
  `BrowserLaunchOptions` and keeps the `BrowserController` it returns. Each
  later build asks `plugin-reload` what to reload and sends it over the
  reload broker the dev server hands in.
  `reopenBrowser()` launches the browser again on the newest build with the
  options the session started with, after a build that is compiling ends. It
  answers `reopened`, `failed` (the launcher reported why) or `unavailable`
  (no build yet, or a launch already running). `setReopenable(true)` makes the
  launcher's exit line name the way back.
- `SafariDevPlugin`, for Safari. It has no `reopenBrowser`: Safari is opened
  by the system and its exit is not watched. The first build runs the full package
  (convert, xcodebuild, open, guided enable). Each later build runs a resync,
  awaited by that build. Builds that end while a package still runs collapse
  into one follow-up, which never starts while a build is compiling.
- `BuildEmitter`, the `emitter` both plugins expose and `extensionDev`
  returns. It emits `compiled` for a build the browser has, with
  `isFirstCompile` true once, for the build a browser came up with, and the
  `reloadInstruction` the save sent. It emits `error` for a failed compile,
  launch or package, with the launcher's `code` when it gave one.

## The launcher contract

- The launcher stamps the session's `ready.json` itself and may throw an
  error carrying `code` and `printed: true`, so the plugin prints nothing it
  already said.
- Nothing writes the dist while a browser reads it. The launch and each
  Safari package are awaited inside `done`, which holds a rebuild a file
  save starts. A rebuild asked for through the dev server starts while
  `done` is still out, so each plugin also holds it in `watchRun` until
  the launch or the package that is running ends or reaches its bound.
- Every wait inside a compiler hook is bounded: the launch and the log
  capture at `BROWSER_LAUNCH_TIMEOUT_MS`, a retry of a refused load and a
  background wake at `BROWSER_REQUEST_TIMEOUT_MS`, the first Safari package
  at `SAFARI_FIRST_PACKAGE_TIMEOUT_MS`, a resync at
  `SAFARI_RESYNC_TIMEOUT_MS`. Past a bound the hook returns, the plugin
  stamps what nothing else could (`launch-timeout-stamp.ts`), and a late
  finish is still picked up. The reload itself is bounded by `plugin-reload`
  and the broker.
- The dev server hands each plugin what it owns through setters before the
  first compile: the reload broker, the restart hold, the log sink, the
  instance id, the emulator viewer URL and the ready and launch settled
  listeners.

## Boundary

Allowed imports: `plugin-reload` (its public `index.ts`), `lib/` and
`types.ts`. Whether a MAIN world restart replaces a build is the dev
server's answer, handed in through `setRestartHold`, so nothing here reads
session restart state.

## Tests

`__spec__/` drives both plugins on `programs/develop/__spec__/helpers/fake-compiler.ts`, a watching compiler
with no bundler under it, with stand-in launchers and packagers.
`safari-package-hold.spec.ts` and `launch-holds-rebuild.spec.ts` also run
the plugins under a real watching compiler. Nothing there launches a
browser.
