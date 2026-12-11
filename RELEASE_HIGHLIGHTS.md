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

- **`extension eval` and `extension inspect` say where they ran**: with `--output json` the answer carries `document`, which names the kind of document (`tab`, `popup` and so on), its URL, and the tab id for a tab.
- **A Firefox popup eval runs once, in the popup**: with the toolbar popup open and a tab also showing the popup page, `eval` and `inspect` with `--context popup` now run in the toolbar popup only, where both copies ran the expression.
- **`ready.json` says whether your config preferences reached the profile**: the new `configPreferences` field reads `written`, `already-set`, `skipped-existing-profile` or `write-failed`, and a launch that skips them or fails to write them warns once.

## Also

- A dev session no longer leaves "WebSocket is already in CLOSING or CLOSED state." in the extension's background errors when its own control socket closes.
- `extension open popup` and `extension open action` on a Firefox popup that is already open now say what was found, in `alreadyOpenView`, and that `openPopup` was refused.
- The `tab` object in the answer of `extension open popup` and `extension open action` carries the tab `id` and `windowId`, so two tabs on one URL can be told apart.
- A Firefox build of a service worker that calls `importScripts` now lists the imported files in `background.scripts` ahead of the worker, where the call threw a ReferenceError at startup.
- A Chromium, Chrome or Edge build no longer carries `browser_specific_settings`, which those browsers list as an unrecognized manifest key.
- A Chromium browser that exits while the session waits for the extension now ends on the same "exited before the extension loaded" line as one that exits earlier, and no longer draws a warning about its debugging port.
- `extension open popup` and `extension open action` on a manifest with no toolbar action now say so and name the key to add, where Firefox answered that the API was missing and Chrome reported a click as success.

## Upgrade notes

- On Firefox, `extension eval` in a view that closes during its own evaluation, such as a popup that runs `window.close()`, can now fail with the new code `E_TARGET_CLOSED`, where it answered `E_CONTROL_UNAVAILABLE`.
