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

- **Open the real popup from the terminal**: in Chrome, Edge and other Chromium-based browsers from version 146, `extension open popup` and `extension open action` send a simulated toolbar click that grants `activeTab` on the active tab, headless included. [Docs](https://extension.js.org/docs/debugging/trigger-actions-and-commands)
- **Reset stored state in a running session**: `extension storage remove --key <key>` deletes the keys you name and `extension storage clear` empties an area, with no need for `--allow-eval`. [Docs](https://extension.js.org/docs/commands/storage)
- **Keep a production build beside dev**: `extension dev` warns before it replaces a production build in `dist/<browser>`, and `extension dev --out-dir <path>` writes the dev output somewhere else. [Docs](https://extension.js.org/docs/commands/dev)
- **AI sidebars that ask before they send a page**: new projects from the `ai-chatgpt`, `ai-claude`, `ai-gemini` and `ai-perplexity` templates send the open page to the AI only when you check "Include this page", and their sidebar now works in Firefox too.
- **Coding agents that know your extension from the first session**: every project from `extension create` now has a short `AGENTS.md` that tells an agent how to run, check and build the extension without opening a browser window, and an `AGENTS.md` you already have stays as it is.

## Also

- `extension dev` no longer replaces the new tab page with a blank one in Chromium-based browsers, so a theme's new tab colors show and an extension that overrides the new tab page keeps the welcome page.
- `build --zip-source` packs the project's lockfile even when its .gitignore lists it, so a store reviewer who runs `npm ci` installs the versions the build used, and it leaves out agent and editor config (`.mcp.json`, `.claude`, `.cursor`, `.vscode`, `.idea`, `*.local.json`) unless `--zip-source-include` names it.
- A project made with `extension create` no longer declares Firefox data collection for you, since only the owner can say what the extension collects. Its `.gitignore` keeps the lockfile, and `STORE.md` suggests a category each store accepts.
- `extension preview`, `start` and `dev` on a kept Chrome profile no longer also run the copy of your extension an earlier run left there, so its content scripts and toolbar button do not show up twice. Extensions you added to that profile stay.
- `extension dev` says your extension is ready about a second sooner in Chrome on macOS, because it no longer waits for the profile to confirm an extension it already recognizes. That cleanup of a kept profile also covers a `build --out-dir` folder you previewed.
- Chrome no longer crashes a few seconds after `extension dev`, or `extension start` with a starting URL, opens a theme project or a project that loads a theme as a companion extension: the built-in Extension.js theme now stays out when another theme is loaded.
- A server that creates a project for someone else can pass `declarePackageManager: false` to `extensionCreate`, so `package.json` no longer names the server's package manager and `pnpm install` or `yarn install` no longer refuses the project.
- A color or image edit in a theme project now shows in Chrome and Firefox as soon as you save during `extension dev`, where the browser kept the old theme and the terminal blamed a service worker that themes do not have.
- A project that loads two themes of its own no longer crashes Chrome: the project's theme, or the first theme listed in `extensions`, is loaded, and a warning names the ones left out.
- `managedExtensions` in `ready.json` no longer lists a companion theme that was left out of the launch, or one your project's own theme replaced during `extension dev`.
- Opera no longer opens with a "Failed to load extension" dialog when a project lists a theme in `extensions`. Opera and Yandex do not load themes, so the theme is left out and a warning says so.
- `extension start` and `extension preview` load your companion extensions in Yandex and in a branded Google Chrome, where only `extension dev` did.
- Turning a theme project into an extension, or an extension into a theme, works during `extension dev` without a restart by hand.

## Upgrade notes

- A source zip for a workspace member without a lockfile of its own now starts at the workspace root and carries the root `package.json`, workspace file and lockfile, with the project in its own folder inside.
- `extension storage get` and `extension storage set` refuse a second `--key` with `E_ARGS`, where it was ignored.
- On Chromium 146 and later, `extension open action --output json` answers with `via: "trigger_action"` and `gesture: true`, and has no `listeners` count. When the click opens the side panel, `open action` and `open popup` answer `triggered: "sidebar"` with the page in `sidebarUrl`, plus `closed: true` when the click closed a panel that was open. An extension that declares `activeTab` gets it on that tab, like a real click.
