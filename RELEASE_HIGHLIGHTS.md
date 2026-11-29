<!--
  RELEASE HIGHLIGHTS, the curated, user-facing summary for the NEXT stable release.

  ## Highlights: at most five bullets, ONE sentence each, describing what users
  can now DO. Lead with the capability, not the implementation
  ("`extension publish`, share a live build via a URL", not "Add publish command
  relay over the control websocket"). Link to docs where it helps. Keep it to the
  things worth pinging @everyone about.

  ## Also: everything else worth a line, one change per bullet. Printed folded.

  ## Upgrade notes: one bullet per thing a user must do or a script must read
  differently (renamed codes, new exit codes, removed entries). Printed folded.

  The highlights appear at the TOP of the GitHub Release, the Discord
  announcement, the website changelog, and the tweet. The two folded lists
  follow them in the GitHub Release and the changelog only, above the
  auto-generated commit list.

  Leave a section empty, or leave it out, to ship without it.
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

- **Chrome keeps your extension on**: a session on a kept profile no longer ends with the extension turned off, because developer mode is now switched on in the live browser, and the warning names the reason when Chrome itself turned the extension off.
- **Ctrl+C answers at once**: `preview` and `start` quit as the browser process ends, in well under a second where it took five, and on Windows a quit in the first seconds of a session no longer waits on a process table read.
- **A clean window on Edge and Chromium**: no "Installed theme, Undo" bar on Edge, also when Edge is launched through `--chromium-binary`, and no "unsupported command-line flag" bar on the extensions tab or the `--starting-url` tab.
- **Installs that pass on pnpm 11**: with `EXTENSION_ALLOW_INSTALL_SCRIPTS=true` an install no longer fails on a build script nobody approved, and a first `build` in a folder with no `node_modules` works when `extension.config.js` resolves a declared package.
- **`--no-open` on the browser's own profile**: `dev --no-open --profile false` no longer ends with the browser quitting on its first run.

## Also

- `extension install edge` on Linux runs without a terminal when `sudo` asks for no password, as on a CI runner or in a container.
- A second `extension install` on Windows no longer fails with a raw `EPERM` while another install is removing the lock folder.
- Edge opens the welcome page when it starts offline, and when it is launched through `--chromium-binary`.
- `extension build --mode development` and a session with `EXTENSION_NO_RELOAD=true` no longer compile in the React Refresh runtime or Svelte hot reload code.
- An extension that takes a few seconds to start its service worker is no longer loaded a second time over the debugger, which restarted it and cleared its session storage.
- The extensions tab opens again when the one found at launch closes, and a start tab that reports no address in the first moments is read again.
- A CSS file the parser rejects keeps its own warning code on newer Rspack versions.
- The `STORE.md` starter names the `## Listing (pt-BR)` form for an extension that ships more than one language.
- The browser that `extension.config.js` names is kept when the config is loaded again after an install.

## Upgrade notes

- `--starting-url` now opens in a new tab and the launch tab closes, so a tool that held the launch tab's target id finds it gone.
- On Windows, `ready.json` can name `browserPid` for about a second before `browserStartedAt` appears.
