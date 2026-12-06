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

- `extension dev` no longer replaces the new tab page with a blank one in Chromium-based browsers, so a theme's new tab colors show and an extension that overrides the new tab page keeps the welcome page.
- `build --zip-source` packs the project's lockfile even when its .gitignore lists it, so a store reviewer who runs `npm ci` installs the versions the build used, and it leaves out agent and editor config (`.mcp.json`, `.claude`, `.cursor`, `.vscode`, `.idea`, `*.local.json`) unless `--zip-source-include` names it.
- `extension open popup` and `extension open action` now work in Chrome, Edge and other Chromium-based browsers from version 146, so an activeTab extension can be shown working without a person's click: they send a simulated toolbar click to the active tab, which opens the real popup (or fires `action.onClicked` when there is none) and grants activeTab on that tab like a real click.
- `extension storage remove --key <key>` and `extension storage clear` remove keys or empty a storage area in a running session, so it no longer takes `extension eval --allow-eval`. Clear keeps the Extension.js runtime's own keys.
- A project made with `extension create` no longer declares Firefox data collection for you, since only the owner can say what the extension collects. Its `.gitignore` keeps the lockfile, and `STORE.md` suggests a category each store accepts.
- Chrome no longer crashes a few seconds after `extension dev`, or `extension start` with a starting URL, opens a theme project or a project that loads a theme as a companion extension: the built-in Extension.js theme now stays out when another theme is loaded.

## Upgrade notes

- A source zip for a workspace member without a lockfile of its own now starts at the workspace root and carries the root `package.json`, workspace file and lockfile, with the project in its own folder inside.
