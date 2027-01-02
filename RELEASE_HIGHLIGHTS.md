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

- **`extension --ai-help --save` writes the AI help into the project**, as `extension-ai-help.md` or a file you name, so a coding agent reads it without running the CLI.
- **`extension dev --browser safari --safari-binary` drives Safari Technology Preview**, with its own WebDriver session and its own switches, so an extension can be tried on the next Safari beside the one that ships with macOS.

## Also

- A Firefox build leaves out the Chrome-only `key` and `minimum_chrome_version` manifest fields.
- A page the build copies as written now warns when it loads a script or a stylesheet that is missing.
- The warning for a page that moved in the output also covers links written as template strings and pages opened with `window.open`, `location.assign` and `location.replace`.
- A Svelte deprecation that repeats across components is listed once with a count of the rest.
- A file named by a script the service worker loads with `importScripts`, such as an icon passed to `action.setIcon`, ships beside the worker, where Chromium reads it.
- In a headed Chromium dev session, an options page the extension opens on install no longer carries the "unsupported command-line flag" bar.
- A Chromium build warns when a service worker kept in a folder names files at the extension root by a relative path, and names the leading slash that fixes it.
- `extension safari` reads the Safari a running session named with `--safari-binary`, and `--enable-extension` no longer sends its click to a window of another app that lies over Safari Settings.
- `extension safari shortcut` and `extension safari enable` open Safari Settings from a plain window when the running session holds a WebDriver session, so Safari no longer answers them with its "remotely controlled by an automated test" dialog. A Safari UI step that fails because another app took the front names that app.
- `--enable-extension` and `extension safari` reach an extension whose row sits below the visible part of Safari's Extensions list, and the website access step answers Safari's question when it comes as a dialog window.
- `ws` moves to 8.23.4, which closes four high-severity denial-of-service advisories in the WebSocket server that `dev` runs.

## Upgrade notes

- `dev --browser safari --safari-binary <app>` now drives the Safari it names, such as Safari Technology Preview: the WebDriver session comes from that app's own `safaridriver`, `--enable-extension` sets that app's switches, and the log names it. That Safari is raised by its driver, and a regular window of it opens only when it grants no session. Safari Technology Preview keeps its own Allow remote automation switch.
