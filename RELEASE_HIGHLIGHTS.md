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

- **A Vue 2 project is told so**: a project on Vue 2, Vuetify 2 included, now stops with a message that names Vue 2, where it failed with an error from a loader plugin.
- **`extension open popup` names the browser that refused the click**: on a Chromium older than 149 the error names the version it found, such as Chromium 146.0.7670.0, and offers `--browser=chrome` or `extension install chrome`. [Docs](https://extension.js.org/docs/debugging/trigger-actions-and-commands)
- **A same-day release installs under Deno**: a Deno project made on the day of an Extension.js release now installs it, since the Extension.js packages skip Deno's 24-hour wait for new npm versions and every other dependency keeps it.
- **Theme runs on Opera and Yandex stop with a reason**: a theme project run with `--browser=opera` or `--browser=yandex` stops before launch with one line saying the browser does not load themes, so Opera never shows its "Failed to load extension" dialog.
- **A release installs the minute it is out**: `extension` is now published only once the packages it needs download from npm, so `npx extension@latest create` no longer fails in the first minutes after a release.

## Also

- The simulated toolbar click of `extension open popup` and `extension open action` needs Chromium 149 or later, not 146 as the 4.4.4 notes said. `open action` on a button that opens a side panel reports that refusal instead of "no popup and no action.onClicked listener".
- A session started with `--allow-control` whose Chromium, Chrome or Edge build is older than 149 now says once at launch which binary and version it picked, and that `extension open popup` and `extension open action` need 149 for the simulated toolbar click, with `--browser=chrome` as the way to a current build.
- `--zip-source` leaves out the `.extension-js-docs/` folder that `extension docs` saves, so a store reviewer no longer gets the saved docs. `AGENTS.md` still ships.
- An addons.mozilla.org warning in a Firefox build now quotes at most a short excerpt of the code it flags, where one warning could print a whole minified function, and a check the linter could not finish reads as a limit of the linter.
- On Ubuntu, `/usr/bin/firefox` and `/usr/bin/chromium-browser` are scripts that start the Snap, and the Snap launch rules now apply to them too, so a launch the Snap cannot do is refused with its reason.
- A Chrome Beta, Dev or Canary pinned with `--chromium-binary` on Windows or Linux now loads the Extension.js devtools, theme and welcome page, as stable Chrome does.
- After `extension create` inside an existing git repository, the hint now says `git add <project folder>`, so following it stages the new project and not every change in the repository.
- With `--strict-port`, a port this user may not listen on or a host that cannot be bound is now reported as that, where every bind failure read as a port in use.
- A build error from a loader your project configured keeps the line that names the loader.
- `registerCssPropertiesOnPage: false` in `extension.config.js` stops content script sheets from registering their `@property` rules on the page they run in.
- `extension docs` checks saved docs again once they are three days old, so docs saved on the day of a release are not kept as current.
- `--zip-source` also leaves out docs that `extension docs --dir` saved under a folder name of your own.
- The reminder that addons.mozilla.org needs `data_collection_permissions` is a note with the line to add on a plain Firefox build, and a warning only when the build is zipped for the store.
- The dev session no longer writes its own records into your extension's `chrome.storage.local`, so `storage.onChanged` listeners fire only for your own changes, and `console.log` from a DevTools panel page reaches the dev log.
- With two tabs open on the same URL, the simulated toolbar click of `extension open popup` and `extension open action` lands on the tab in front, and on a browser built on Chromium the refusal names the browser and the Chromium it runs, such as "Opera on Chromium 141".
- A headless Chromium dev session whose debugging pipe times out still records the debugging port in `ready.json` when the browser answers on it.

## Upgrade notes

- Vue 2 projects are not supported. A Vue 2 project with `.vue` files, Vuetify 2 included, now stops with the message naming Vue 2 instead of an error from a loader plugin such as `VuetifyLoaderPlugin`. A Vue 2 project written with render functions still builds.
- `--strict-port` fails with the new code `E_PORT_UNAVAILABLE` when the port cannot be bound for a reason other than being in use.
- A reminder from 4.4.3 for anyone coming from an older version: an env file value that holds `$NAME` or `${NAME}` is filled from that variable, the shell's included, so `EXTENSION_PUBLIC_NOTE="path $HOME"` ships the home path in the bundle. Write `\$` or put the value in single quotes to keep the dollar sign as written.
- `extension open popup` now fails with `E_TARGET_NOT_FOUND` when the popup the manifest declares does not appear within 4 seconds, where it answered ok and said `action.onClicked` fired. `extension open action` answers ok with `triggered: "click"` and `popupObserved: false`.
