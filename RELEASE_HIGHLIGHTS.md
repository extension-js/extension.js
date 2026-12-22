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

- **Files your code names only by a path now ship.** A page, image, worker or data file that a script reaches through a string path, a path prefix or an injected tag is found and copied into the build.
- **A project can turn telemetry off for everyone**, with `"extension": {"telemetry": false}` in its `package.json`. It wins over the environment.
- **`extension inspect --include outline`** gives a short, readable view of a page with element references, for people and agents.
- **Manifest pages can carry a query or a fragment**, as in `"default_popup": "index.html#popup"`, and a page key may hold a web address.
- **Firefox runs headless when a `--headless` browser flag asks for it**, and `start` and `preview` end by themselves when `EXTENSION_AUTO_EXIT_MS` is set.

## Also

- A production build keeps minified scripts in ASCII, and a page that names no charset gets `<meta charset="utf-8">`, so text written as `\uXXXX` escapes no longer breaks a popup.
- A popup that moves in the build keeps finding the images its scripts name, also when the script sits in another folder.
- A file under `public/` is listed as web accessible at both of its addresses.
- A file at the extension root that a script names by a plain string now ships.
- A companion extension that the browser refuses no longer ends the session. `extensions: []` turns companions off.
- The last line of `extension build` says how to load the build, and a created project's README has the same steps.
- A file that a page reads is shipped once, and the duplicate warning skips the copies the build made itself.
- Files injected together can share a classic script's names.
- A `scripts/` file that only runs in Node is left out of the build.
- No more notice about a `_locales` or `public` folder beside a manifest that sits outside `src`.
- A browser that is closing no longer prints a missed heartbeat line.
- Commented-out markup in a page is no longer read for files to ship.

## Upgrade notes

- A page key that holds a web address used to fail the build. It now builds with a warning, and a key that holds only `#fragment` or `?query` fails with its own message.
- Every built page that names no charset now starts its head with `<meta charset="utf-8">`. A check that compares built HTML byte for byte will see that tag.
