<!--
  RELEASE HIGHLIGHTS, the curated, user-facing summary for the NEXT stable release.

  ## Highlights: at most five bullets, ONE sentence each, describing what users
  can now DO. Lead with the capability, not the implementation
  ("`extension publish`, share a live build via a URL", not "Add publish command
  relay over the control websocket"). Link to docs where it helps. Keep it to the
  things worth pinging @everyone about.

  ## Also: everything else a user can notice, one change per bullet. Printed
  folded. A change with no line here is not in the notes: once any section has
  a bullet, no commit subject is printed, only a link to the commits.

  ## Upgrade notes: one bullet per thing a user must do or a script must read
  differently (renamed codes, new exit codes, removed entries, a build that
  now fails). Printed first and open, since it answers "is this bump safe".

  The notes are read by people reviewing a version bump of `extension` in
  their own project. Leave out what they cannot notice: docs, specs, CI,
  release scripts, refactors and dev dependency bumps. Runtime dependency
  changes are added for you as one "Dependencies" line.

  The highlights lead the GitHub Release, the Discord announcement, the
  website changelog and the tweet. Upgrade notes and the folded list appear
  in the GitHub Release and the changelog only.

  Leave a section empty, or leave it out, to ship without it. With all three
  empty, the commits that change a published package are listed as written.
  This file is reset to this template automatically after each stable release.

  Example:
  ## Highlights

  - **`extension publish`**, share a live, installable build through a single URL. [Docs](https://extension.js.org/docs/publish)
  - **Safari (alpha)**, `extension dev --browser=safari` now scaffolds and launches a Safari build.

  ## Also

  - `build --zip` no longer packages the previous build after compile errors.

  ## Upgrade notes

  - The dev reload socket moved from `/ws` to `/ws/<instance id>`.
-->

## Highlights

- **A smaller install**, `extension` now brings half as many packages and takes about 89 MB on disk instead of 150.
- **Your framework's own compiler**, Vue, Svelte and Less files compile with the version your project installs, so upgrading the framework upgrades its compiler too.

## Also

- A Vue component in an extension page keeps its state when you edit its template or styles in Chromium browsers.
- Vue, Svelte and Tailwind projects build under Yarn Plug'n'Play with its default shared cache.
- `extension.config.js`, `vue.loader.js` and `svelte.loader.js` load under Yarn Plug'n'Play when `package.json` has no `"type"`.
- A Solid project under Yarn Plug'n'Play is told to install `@babel/core`, where the build used to fail inside Babel.
- `vue-loader`, `svelte-loader` and `less-loader` are no longer needed in your project. A copy your project lists is still used.
- A Vue project that lists `vue-loader` builds under Yarn without `webpack` installed.
- `extension start` and `extension preview` with `--allow-control` load a static theme in Firefox, which refused it before.
- A project with more than one manifest says which one the build reads and which it ignores.
- The warning about remote WebAssembly skips a library's fallback address when your own code sets `locateFile`.

## Upgrade notes

- Solid projects need two packages of their own: `npm install -D babel-preset-solid @babel/preset-typescript`. The build names them when they are missing.
- Vue projects older than 3.2.13 need `@vue/compiler-sfc` at the same version as `vue`, or a newer `vue`.
- `extension` no longer installs `webpack`, `axios`, `vue`, `vue-loader`, `svelte`, `svelte-loader`, `less` or `less-loader` along with it. An `extension.config.js` that imports one of them needs it listed in the project's own `package.json`.
