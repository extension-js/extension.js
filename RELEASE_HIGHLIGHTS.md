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

## Also

- A theme project run with `--browser=opera` or `--browser=yandex` now stops before launch with one line saying the browser does not load themes, so Opera never shows its "Failed to load extension" dialog.
- `--zip-source` leaves out the `.extension-js-docs/` folder that `extension docs` saves, so a store reviewer no longer gets the saved docs. `AGENTS.md` still ships.
- The simulated toolbar click of `extension open popup` and `extension open action` needs Chromium 149 or later, not 146 as the 4.4.4 notes said. On an older browser the refusal now names 149 and asks you to update, and `open action` on a button that opens a side panel reports that refusal instead of "no popup and no action.onClicked listener".
- A Deno project made on the day of an Extension.js release now installs it, since Deno lets the Extension.js packages skip its 24-hour wait for new npm versions and keeps it for every other dependency.
- A session whose Chromium, Chrome or Edge build is older than 149 now says once at launch which binary and version it picked, and that `extension open popup` and `extension open action` need 149 for the simulated toolbar click, with `--browser=chrome` as the way to a current build.
- When `extension open popup` or `extension open action` meets a browser too old for the simulated toolbar click, the error now names the version it found, such as Chromium 146.0.7670.0, and suggests `--browser=chrome` or `extension install chrome`.

## Upgrade notes

- Vue 2 projects are not supported. A Vue 2 project with `.vue` files, Vuetify 2 included, now stops with the message naming Vue 2 instead of an error from a loader plugin such as `VuetifyLoaderPlugin`.
