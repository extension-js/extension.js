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

- **A missing framework says what to install**: a `.svelte` or `.vue` file in a project without `svelte` or `vue` now fails the build with "The svelte package isn't installed" and the command to install it, where it failed with "JavaScript parse error: Unexpected token '<'".
- **No uncompiled styles in a production build**: `extension build` stops when `sass` or the Tailwind PostCSS plugin is missing and names the package to install, where it shipped the file uncompiled or without Tailwind's styles and only warned.
- **Security: `cross-spawn` 7.1.2**: closes a command injection on Windows when a batch file such as `npm.cmd` is run with crafted arguments.

## Also

- A Safari build keeps a page that a script opens when the manifest key that named it is one Safari drops.
- The welcome page updates when your extension is reloaded, turned on or off, or removed.
- A failed build prints a loader's report without the loader's file path and without a second "Warning" or "Error" label.

## Upgrade notes

- A production build that passed on 4.4.2 with a "shipped uncompiled" Sass warning, or with a Tailwind PostCSS plugin that could not be resolved, now fails. Install the package the error names. `extension dev` still warns and keeps running.
