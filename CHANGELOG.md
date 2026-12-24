# Changelog

## Unreleased

## 4.6.0 (December 24, 2026)

### Upgrade notes

- A font a stylesheet or a script names is always written as a file. A font under 2 KB used to be inlined as a `data:` address, which the default policy of an extension page refuses, so the built CSS and the list of files differ.
- The warning for a stylesheet that does not parse ends its `PATH` line with the line and column, as in `PATH content/styles.css:2:8`. A script that reads that line as a bare path must drop the suffix.
- A project with a `.gitignore` and no `extension-env.d.ts` gets that file name added to the `.gitignore` on its first build.
- `extension preview <url>` asks the server whether a downloaded archive changed, and sends a `t` token from the address as an `Authorization` header on that request.
- Several warnings and errors have new wording. No code was renamed or removed, so a script that matches on the code reads them as before.

### Highlights

- **An SVG becomes a React component** with `import Icon from './icon.svg?react'`, and a plain import of the same file still gives its address.
- **A Svelte project's `svelte.config.js` preprocessors are read**, so the build runs the preprocessors the project already configures.
- **`extension preview <url>` fetches an archive again when its content changed**, and reuses the downloaded copy only when it is up to date.
- **More of what a page or a script names by a path now ships**: the pages a page links to, the files its own styles name, the pages a script opens with a computed query, and the files a piece of markup in a script names.
- **Build warnings name the source file and say what to do**, with new warnings for a public page that loads a file the build does not ship, a Firefox `executeScript` call with the `function` key, and `content_security_policy` keys no browser reads.

### Also in 4.6.0

<details>
<summary>49 more changes</summary>

- A vendored UMD library imported only for its effect, as in `import './lib.min.js'`, now sets its global.
- A project Babel config picks the decorators syntax.
- React projects whose React version ships no `react/jsx-runtime` build with the classic JSX runtime.
- `tsconfig.json` paths resolve to declaration files and to keys that hold a dot, as `tsc` reads them, also on Windows.
- An import without an extension resolves inside a package of type `module`.
- A file a package names wins over a TypeScript file of the same name beside it.
- A Tailwind config that mixes `export default` and `require()` is read.
- A JavaScript file can use a `using` declaration.
- A framework listed in a `package.json` above the manifest folder is found.
- A classic script stays a classic script in a package of type `module`, keeps its globals on a page that also loads a module, and can call a `define` it installed on the global.
- A plain library listed before a module script in a content script runs as a plain script, and a package a listed content script requires is linked.
- A page's plain scripts in the head and in the body stay apart, and scripts that wait for the document get their own bundle.
- A page's compiled stylesheet stays where the author linked it, and a stylesheet a page links for one of its own scripts to compile ships.
- The stylesheets a page's own style blocks import ship, and so do the files those styles name by `url()`.
- A stylesheet a content script lists in the manifest no longer warns when a script also imports it, and it is exposed only to the sites of that script.
- A page that code names only by a string, by its bare file name or by a template literal address is compiled and ships.
- The pages a kept page links to ship beside the path the page is kept at.
- Files a script injects by a computed folder and a fixed name ship, and so does an asset named by a prefix whose name ends on no known type.
- A file a compiled stylesheet names by the address of its own extension ships.
- A manifest icon path is read up to its query or fragment, and a page that shows a manifest icon points at the manifest's copy.
- `exclude` in `web_accessible_resources` settings applies to patterns and folders, and a script source listed there is compiled.
- A worker no longer pulls in a module it imports only behind a test for `document`.
- An `import()` with a fully computed path no longer pulls a page into a script.
- The source `manifest.json` is no longer copied into a page folder.
- Root files are copied beside a moved script only when the script sat at the project root.
- `extension start` previews the build it made, not the folder it was given.
- A file in `scripts/` that only Node.js can run no longer fails the build. It is left out and named in one warning.
- A missing runtime file is reported once, after the last compile round, and a fetch of a server endpoint such as `/api/data.json` is no longer reported as a missing file.
- A missing injected script points at its source when the file exists elsewhere in the project.
- A warning says when a manifest page is a template and not an HTML file, when a stylesheet import used as text holds an address, and when a `pages/` folder beside a nested manifest is not built.
- A warning names the files a resource pattern without a folder leaves out, and the calls that fail when Firefox drops a permission.
- A Firefox build warns when it calls `storage.session.setAccessLevel`.
- A production build warns about a manifest `key` or `update_url` left as template text.
- A component file (`.svelte`, `.vue`, `.astro`) is checked for tab fields that need the `tabs` permission.
- A stale `--root` answers with its code on every route, and a lowered `--max-chars` warns.
- An install the build runs for the project says when it wrote a new lockfile.
- A missing page is reported at its project path, and a localized extension name is resolved in the output.
- What a script a page names from the extension root loads at runtime now ships, and so do scripts that one file names and another file injects.
- The files a piece of markup a page loads names ship, such as the images of a fetched partial.
- Every built address of a page that two manifest keys name is followed.
- A script that joins an icon path from parts no longer has the tail of that path read as a file.
- A `LICENSE`, `README` or similar file of the project is left out of a folder of assets a script names.
- A `const enum` one file declares and another imports is linked.
- `__filename` stays a name in a script that writes to it.
- A Chromium build warns about a keyboard shortcut that holds Ctrl and Alt.
- A warning explains an `import()` in a `try` block that does not resolve, and names a page that only an attribute of the author's own points at.
- Builds of large bundles are faster: where a script spells its paths is read in one pass, which took a minute on a 3 MB bundle before.
- `--help` and the docs say that `--out-dir` keeps the session files in `dist/extension-js`.
- An eval in Firefox holds every debugger step to its timeout, so a stuck step ends with an error.

</details>

[All commits since 4.5.2](https://github.com/extension-js/extension.js/compare/v4.5.2...v4.6.0)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/51574986918)).

## 4.5.2 (December 22, 2026)

### Upgrade notes

- A page key that holds a web address used to fail the build. It now builds with a warning, and a key that holds only `#fragment` or `?query` fails with its own message.
- Every built page that names no charset now starts its head with `<meta charset="utf-8">`. A check that compares built HTML byte for byte will see that tag.

### Highlights

- **Files your code names only by a path now ship.** A page, image, worker or data file that a script reaches through a string path, a path prefix or an injected tag is found and copied into the build.
- **A project can turn telemetry off for everyone**, with `"extension": {"telemetry": false}` in its `package.json`. It wins over the environment.
- **`extension inspect --include outline`** gives a short, readable view of a page with element references, for people and agents.
- **Manifest pages can carry a query or a fragment**, as in `"default_popup": "index.html#popup"`, and a page key may hold a web address.
- **Firefox runs headless when a `--headless` browser flag asks for it**, and `start` and `preview` end by themselves when `EXTENSION_AUTO_EXIT_MS` is set.

### Also in 4.5.2

<details>
<summary>12 more changes</summary>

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

</details>

Dependencies: parse5-utilities 1.0.0 to 1.0.4.

[All commits since 4.5.1](https://github.com/extension-js/extension.js/compare/v4.5.1...v4.5.2)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/51027116603)).

## 4.5.1 (December 20, 2026)

- Emit a sheet many pages link once, skip hint links in the warning (#1626)
- Read a worker file's page paths from the root on Firefox builds (#1625)
- Write the promised empty script, find scripts above a src manifest (#1623)
- Show the project icon on the Firefox welcome tab (#1620)

[All commits since 4.5.0](https://github.com/extension-js/extension.js/compare/v4.5.0...v4.5.1)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/50661318731)).

## 4.5.0 (December 16, 2026)

### Upgrade notes

- Solid projects need two packages of their own: `npm install -D babel-preset-solid @babel/preset-typescript`. The build names them when they are missing.
- Vue projects older than 3.2.13 need `@vue/compiler-sfc` at the same version as `vue`, or a newer `vue`.
- `extension` no longer installs `webpack`, `axios`, `vue`, `vue-loader`, `svelte`, `svelte-loader`, `less` or `less-loader` along with it. An `extension.config.js` that imports one of them needs it listed in the project's own `package.json`.

- **A smaller install**, `extension` now brings half as many packages and takes about 89 MB on disk instead of 150.
- **Your framework's own compiler**, Vue, Svelte and Less files compile with the version your project installs, so upgrading the framework upgrades its compiler too.

<details>
<summary>Also in 4.5.0 (9)</summary>

- A Vue component in an extension page keeps its state when you edit its template or styles in Chromium browsers.
- Vue, Svelte and Tailwind projects build under Yarn Plug'n'Play with its default shared cache.
- `extension.config.js`, `vue.loader.js` and `svelte.loader.js` load under Yarn Plug'n'Play when `package.json` has no `"type"`.
- A Solid project under Yarn Plug'n'Play is told to install `@babel/core`, where the build used to fail inside Babel.
- `vue-loader`, `svelte-loader` and `less-loader` are no longer needed in your project. A copy your project lists is still used.
- A Vue project that lists `vue-loader` builds under Yarn without `webpack` installed.
- `extension start` and `extension preview` with `--allow-control` load a static theme in Firefox, which refused it before.
- A project with more than one manifest says which one the build reads and which it ignores.
- The warning about remote WebAssembly skips a library's fallback address when your own code sets `locateFile`.

</details>

Dependencies: removed @babel/preset-typescript, removed @vue/compiler-sfc, removed axios, removed babel-preset-solid, removed less, removed less-loader, added rspack-vue-loader 17.7.2, removed schema-utils, removed svelte-loader, removed unique-names-generator, removed vue, removed vue-loader, removed webpack-target-webextension.

[All commits since 4.4.6](https://github.com/extension-js/extension.js/compare/v4.4.6...v4.5.0)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/49838505294)).

## 4.4.6 (December 11, 2026)

### Upgrade notes

- On Firefox, `extension eval` in a view that closes during its own evaluation, such as a popup that runs `window.close()`, can now fail with the new code `E_TARGET_CLOSED`, where it answered `E_CONTROL_UNAVAILABLE`.

- **`extension eval` and `extension inspect` say where they ran**: with `--output json` the answer carries `document`, which names the kind of document (`tab`, `popup` and so on), its URL, and the tab id for a tab.
- **A Firefox popup eval runs once, in the popup**: with the toolbar popup open and a tab also showing the popup page, `eval` and `inspect` with `--context popup` now run in the toolbar popup only, where both copies ran the expression.
- **`ready.json` says whether your config preferences reached the profile**: the new `configPreferences` field reads `written`, `already-set`, `skipped-existing-profile` or `write-failed`, and a launch that skips them or fails to write them warns once.

<details>
<summary>Also in 4.4.6 (7)</summary>

- A dev session no longer leaves "WebSocket is already in CLOSING or CLOSED state." in the extension's background errors when its own control socket closes.
- `extension open popup` and `extension open action` on a Firefox popup that is already open now say what was found, in `alreadyOpenView`, and that `openPopup` was refused.
- The `tab` object in the answer of `extension open popup` and `extension open action` carries the tab `id` and `windowId`, so two tabs on one URL can be told apart.
- A Firefox build of a service worker that calls `importScripts` now lists the imported files in `background.scripts` ahead of the worker, where the call threw a ReferenceError at startup.
- A Chromium, Chrome or Edge build no longer carries `browser_specific_settings`, which those browsers list as an unrecognized manifest key.
- A Chromium browser that exits while the session waits for the extension now ends on the same "exited before the extension loaded" line as one that exits earlier, and no longer draws a warning about its debugging port.
- `extension open popup` and `extension open action` on a manifest with no toolbar action now say so and name the key to add, where Firefox answered that the API was missing and Chrome reported a click as success.

</details>

[All commits since 4.4.5](https://github.com/extension-js/extension.js/compare/v4.4.5...v4.4.6)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/48893030285)).

## 4.4.5 (December 9, 2026)

### Upgrade notes

- Vue 2 projects are not supported. A Vue 2 project with `.vue` files, Vuetify 2 included, now stops with the message naming Vue 2 instead of an error from a loader plugin such as `VuetifyLoaderPlugin`. A Vue 2 project written with render functions still builds.
- `--strict-port` fails with the new code `E_PORT_UNAVAILABLE` when the port cannot be bound for a reason other than being in use.
- A reminder from 4.4.3 for anyone coming from an older version: an env file value that holds `$NAME` or `${NAME}` is filled from that variable, the shell's included, so `EXTENSION_PUBLIC_NOTE="path $HOME"` ships the home path in the bundle. Write `\$` or put the value in single quotes to keep the dollar sign as written.
- `extension open popup` now fails with `E_TARGET_NOT_FOUND` when the popup the manifest declares does not appear within 4 seconds, where it answered ok and said `action.onClicked` fired. `extension open action` answers ok with `triggered: "click"` and `popupObserved: false`.

- **A Vue 2 project is told so**: a project on Vue 2, Vuetify 2 included, now stops with a message that names Vue 2, where it failed with an error from a loader plugin.
- **`extension open popup` names the browser that refused the click**: on a Chromium older than 149 the error names the version it found, such as Chromium 146.0.7670.0, and offers `--browser=chrome` or `extension install chrome`. [Docs](https://extension.js.org/docs/debugging/trigger-actions-and-commands)
- **A same-day release installs under Deno**: a Deno project made on the day of an Extension.js release now installs it, since the Extension.js packages skip Deno's 24-hour wait for new npm versions and every other dependency keeps it.
- **Theme runs on Opera and Yandex stop with a reason**: a theme project run with `--browser=opera` or `--browser=yandex` stops before launch with one line saying the browser does not load themes, so Opera never shows its "Failed to load extension" dialog.
- **A release installs the minute it is out**: `extension` is now published only once the packages it needs download from npm, so `npx extension@latest create` no longer fails in the first minutes after a release.

<details>
<summary>Also in 4.4.5 (16)</summary>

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

</details>

[All commits since 4.4.4](https://github.com/extension-js/extension.js/compare/v4.4.4...v4.4.5)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/48173738935)).

## 4.4.4 (December 6, 2026)

### Upgrade notes

- A source zip for a workspace member without a lockfile of its own now starts at the workspace root and carries the root `package.json`, workspace file and lockfile, with the project in its own folder inside.
- `extension storage get` and `extension storage set` refuse a second `--key` with `E_ARGS`, where it was ignored.
- On Chromium 149 and later, `extension open action --output json` answers with `via: "trigger_action"` and `gesture: true`, and has no `listeners` count. When the click opens the side panel, `open action` and `open popup` answer `triggered: "sidebar"` with the page in `sidebarUrl`, plus `closed: true` when the click closed a panel that was open. An extension that declares `activeTab` gets it on that tab, like a real click.

- **Open the real popup from the terminal**: in Chrome, Edge and other Chromium-based browsers from version 149, `extension open popup` and `extension open action` send a simulated toolbar click that grants `activeTab` on the active tab, headless included. [Docs](https://extension.js.org/docs/debugging/trigger-actions-and-commands)
- **Reset stored state in a running session**: `extension storage remove --key <key>` deletes the keys you name and `extension storage clear` empties an area, with no need for `--allow-eval`. [Docs](https://extension.js.org/docs/commands/storage)
- **Keep a production build beside dev**: `extension dev` warns before it replaces a production build in `dist/<browser>`, and `extension dev --out-dir <path>` writes the dev output somewhere else. [Docs](https://extension.js.org/docs/commands/dev)
- **AI sidebars that ask before they send a page**: new projects from the `ai-chatgpt`, `ai-claude`, `ai-gemini` and `ai-perplexity` templates send the open page to the AI only when you check "Include this page", and their sidebar now works in Firefox too.
- **Coding agents that know your extension from the first session**: every project from `extension create` now has a short `AGENTS.md` that tells an agent how to run, check and build the extension without opening a browser window, and an `AGENTS.md` you already have stays as it is.

<details>
<summary>Also in 4.4.4 (13)</summary>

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

</details>

[All commits since 4.4.3](https://github.com/extension-js/extension.js/compare/v4.4.3...v4.4.4)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/47701252345)).

## 4.4.3 (December 5, 2026)

### Upgrade notes

- A production build that passed on 4.4.2 with a "shipped uncompiled" Sass warning, or with a Tailwind PostCSS plugin that could not be resolved, now fails. Install the package the error names. `extension dev` still warns and keeps running.
- An env file value that holds `$NAME` or `${NAME}` of a variable that is set is now replaced by that variable's value, and `\$` becomes a literal `$`. Write `\$` or use single quotes to keep a dollar sign as written. A reference nothing sets stays as written, and a public value that holds one warns with the new code `W_ENV_REFERENCE_UNRESOLVED`.
- Every command except `dev`, `start` and `preview` exits as soon as its work is done. A config file that relied on an open handle to keep `build` alive no longer does.
- `events.ndjson` can carry a new `browser_reopened` event after `browser_exited`, and `ready.json` then describes the new browser.
- Under `--output json`, each `zip_artifacts` entry gains `files_count`, and the source entry gains `files`.
- On Linux with neither `DISPLAY` nor `WAYLAND_DISPLAY` set, `start` and `preview` exit 1 with the new code `E_NO_DISPLAY` before any browser is started, unless the launch is headless. Set `EXTENSION_HEADLESS=1` or run under a display server.
- Under WSL, `--chromium-binary` or `--gecko-binary` pointing at a Windows `.exe` is refused with `E_BROWSER_BINARY_INVALID`. Install a Linux browser in the distribution.
- `--silent` together with `--debug` is now an error. Pass one, or `--verbosity`.
- The zip file name keeps a hyphen or underscore the extension name has: `tab-manager` now gives `tab-manager-1.0.0-chrome.zip` where it gave `tabmanager-1.0.0-chrome.zip`. Update a script that reads the old name.

- **Tailwind v4 renders in a content script shadow root**: shadows, rings, gradients, transforms and borders that depend on `@property` rules work inside a shadow root, where they computed to nothing. [Docs](https://extension.js.org/docs/implementation-guide/shadow-dom)
- **Press Enter to reopen a closed browser**: when the browser that `extension dev` opened closes, Enter in the terminal launches it again with the current build and reload attached, where the whole command had to be restarted.
- **`extension dev` works under WSL**: a Linux browser inside the distribution is launched with WSLg or headless, where the CLI started a Windows browser it could not control and the session crashed or sat silent.
- **A source zip a reviewer can rebuild**: `build --zip-source` in a workspace packs the workspace packages, the root manifest and the lockfile the build needs, and `--zip-source-include` and `--zip-source-exclude` control the rest. [Docs](https://extension.js.org/docs/publishing/package-for-the-stores)
- **Security: `cross-spawn` 7.1.2**: closes a command injection on Windows when a batch file such as `npm.cmd` is run with crafted arguments.

<details>
<summary>Also in 4.4.3 (23)</summary>

- `extension build` stops when `sass` or the Tailwind PostCSS plugin is missing and names the package to install, where it shipped the file uncompiled or without Tailwind's styles and only warned.
- A production build no longer emits a script or stylesheet that Chrome refuses with "It isn't UTF-8 encoded" when a string holds an escape such as `"\uFFFF"`.
- A value in an env file can refer to another variable with `${NAME}`, `$NAME` or `${NAME:-fallback}`.
- `extension build` ends when the build is done even when `extension.config.js` leaves a timer or a server open, where it never exited.
- A project that installs `@types/chrome` 0.3 type checks with `skipLibCheck` off, where `browser` was declared twice.
- `extension create --no-git` leaves git alone, and `create` inside an existing repository never makes a nested one.
- `extension dev --strict-port` fails with `E_PORT_TAKEN` when the port is in use, for setups that depend on the exact port.
- Safari builds take `--app-category`, `--uses-non-exempt-encryption` and `--build-number` for App Store submission.
- `--zip-filename` takes the tokens `{name}`, `{version}`, `{versionName}` and `{browser}`, and the "Packaged" line gives the file count.
- Stable Google Chrome launched through `--chromium-binary` shows no "unsupported command-line flag" bar.
- Two saves in quick succession can no longer leave an older content script registered in dev.
- A Safari build keeps a page that a script opens when the manifest key that named it is one Safari drops.
- The welcome page updates when your extension is reloaded, turned on or off, or removed.
- A failed build prints a loader's report without the loader's file path and without a second "Warning" or "Error" label.
- A `.svelte` or `.vue` file in a project without `svelte` or `vue` fails the build with "The svelte package isn't installed" and the command to install it, where it failed with "JavaScript parse error: Unexpected token '<'".
- `--verbosity <silent|error|warn|info|debug>` on every command that prints chooses how much it prints, and `verbosity` in `extension.config.js` sets the default.
- On Linux with no display, a headed launch ends with `E_NO_DISPLAY` and how to continue, where the browser crashed. `extension dev` keeps its server running.
- A Snap Firefox or Chromium loads the extension when the CLI runs through `npx`, and a project outside the home folder or in a hidden folder of it is refused with one message that names the cause.
- A Snap browser asked to run a project under `/mnt`, `/media` or `/run/media` without its `removable-media` plug is refused with the `sudo snap connect` command that fixes it.
- Under WSL1, a Chrome or Edge that dies at startup is reported with the cause and the command that moves the distribution to WSL2.
- Stable Google Chrome launched through `--chromium-binary` opens the welcome page and loads the developer tools companion, like the managed browser.
- A Safari conversion that fails with "Error opening project" is retried once.
- `extension docs` saves the Extension.js docs into the project, with an index and a section in `AGENTS.md` that points a coding agent at them. A second run on the same version needs no network.

</details>

Dependencies: cross-spawn 7.0.6 to 7.1.2, ws 8.20.1 to 8.23.0.

[All commits since 4.4.2](https://github.com/extension-js/extension.js/compare/v4.4.2...v4.4.3)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/47556931078)).

## 4.4.2 (November 30, 2026)

<details>
<summary>Also in 4.4.2 (11)</summary>

- `import url from 'pkg?url'` now resolves a package that has an `exports` map, where it failed with `Package subpath './?url' is not defined`.
- An import of a file a package's `exports` field hides now says what to do: the name the package exports that file under, query kept, or an alias written for the module type of your `extension.config.js`.
- `import(url)` with a URL only known at run time stays a native import, in your code and inside packages such as `@ffmpeg/ffmpeg`, where it compiled into a call that always threw "Cannot find module".
- A service worker that imports from a folder by name, as in ``import(`./locales/${name}.js`)``, builds again with those files inside the worker. Since 4.2.0 it crashed the build.
- `new Worker(new URL(url, import.meta.url))` with a URL only known at run time builds that URL, in your code and inside packages, so `@ffmpeg/ffmpeg`'s `load({classWorkerURL})` starts its worker. It compiled into a call that always threw "Cannot find module".
- A JavaScript module imported with `?url` ships with the files it imports beside it, so `@ffmpeg/ffmpeg/worker?url` works as `classWorkerURL`. It shipped alone and failed silently in the browser. When a file cannot be shipped, the build says which.
- A warning about a file shipped under a content hash names the file as the output holds it.
- A worker your code starts with `new Worker(new URL('./file', import.meta.url))` gets a file named after it in a production build, such as `sqlite-worker.da2b9732.js`. Two worker files could swap their numbered names when the same project was built in another folder, so a rebuild did not match byte for byte.
- A build stops when two modules shipped through `?url` each import a different file with the same name, since one would run the other's code.
- The alias hint for a hidden package file fits the `extension.config.js` you already have: only the lines to add, and every alias of one build in one block.
- A package file imported with `?url` no longer draws a "file isn't in the output" warning for what it reads beside itself.

</details>

<details>
<summary>Other changes (1)</summary>

- Read a lock refusal that outlasts the wait as held, not as a fault (#1492) ([6b0b94d5c](https://github.com/extension-js/extension.js/commit/6b0b94d5c0d7be900c9f284078a4aeb830c785e8))
</details>

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/46473051701)).

## 4.4.1 (November 29, 2026)

### Upgrade notes

- `--starting-url` now opens in a new tab and the launch tab closes, so a tool that held the launch tab's target id finds it gone.
- On Windows, `ready.json` can name `browserPid` for about a second before `browserStartedAt` appears.

- **Chrome keeps your extension on**: a session on a kept profile no longer ends with the extension turned off, because developer mode is now switched on in the live browser, and the warning names the reason when Chrome itself turned the extension off.
- **Ctrl+C answers at once**: `preview` and `start` quit as the browser process ends, in well under a second where it took five, and on Windows a quit in the first seconds of a session no longer waits on a process table read.
- **A clean window on Edge and Chromium**: no "Installed theme, Undo" bar on Edge, also when Edge is launched through `--chromium-binary`, and no "unsupported command-line flag" bar on the extensions tab or the `--starting-url` tab.
- **Installs that pass on pnpm 11**: with `EXTENSION_ALLOW_INSTALL_SCRIPTS=true` an install no longer fails on a build script nobody approved, and a first `build` in a folder with no `node_modules` works when `extension.config.js` resolves a declared package.
- **`--no-open` on the browser's own profile**: `dev --no-open --profile false` no longer ends with the browser quitting on its first run.

<details>
<summary>Also in 4.4.1 (9)</summary>

- `extension install edge` on Linux runs without a terminal when `sudo` asks for no password, as on a CI runner or in a container.
- A second `extension install` on Windows no longer fails with a raw `EPERM` while another install is removing the lock folder.
- Edge opens the welcome page when it starts offline, and when it is launched through `--chromium-binary`.
- `extension build --mode development` and a session with `EXTENSION_NO_RELOAD=true` no longer compile in the React Refresh runtime or Svelte hot reload code.
- An extension that takes a few seconds to start its service worker is no longer loaded a second time over the debugger, which restarted it and cleared its session storage.
- The extensions tab opens again when the one found at launch closes, and a start tab that reports no address in the first moments is read again.
- A CSS file the parser rejects keeps its own warning code on newer Rspack versions.
- The `STORE.md` starter names the `## Listing (pt-BR)` form for an extension that ships more than one language.
- The browser that `extension.config.js` names is kept when the config is loaded again after an install.

</details>

### Fixes

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/46215535866)).

## 4.4.0 (November 24, 2026)

### Upgrade notes

- A binary flag for the engine you did not pick, such as `--browser firefox --chromium-binary <path>`, was ignored and is now refused with `E_INVALID_OPTION`.
- With no `--browser`, a binary flag picks its engine (`--gecko-binary` alone runs `gecko-based`), and both flags together are refused. Pass `--browser chromium-based,gecko-based` to run both.
- A script that matched the runtime's JSON wording, such as `Unexpected token`, now reads `unexpected character at line 1 column 1`.
- `binaryPinnedBy` in `ready.json` can hold a config key and file, not only a flag or variable name.

- **Faster dev rebuilds**, two steps that ran on every rebuild went from about 155 ms to under 30 ms on a large project.
- **A pinned browser binary is never ignored**, `--gecko-binary` alone runs a Gecko browser, and a failed launch names the binary and what pinned it. [Docs](https://extension.js.org/docs/browsers/running-other-browsers)
- **JSON errors say where**, a file that fails to parse is reported by line and column, never by quoting its text. [Docs](https://extension.js.org/docs/contracts/error-codes)
- **A missing file that comes back rebuilds**, creating or restoring a file a page or worker names rebuilds without a second save.
- **Windows sessions stop and recover cleanly**, Ctrl+C closes the browser at once, and a Firefox session follows the browser through a self-update.

<details>
<summary>Also in 4.4.0 (6)</summary>

- A binary set in the config file is named by its key and file, for example `browser.chrome.chromiumBinary in extension.config.js`.
- On Windows, a pinned binary's version is read in a fraction of a second, where each read could take 20 s or more.
- On Windows, a pinned binary that never answers its version probe is stopped with its child processes, and a Firefox profile path with accented or CJK characters works.
- Stopping `preview`, `start` or `dev` while the browser is still starting ends as stopped with exit 0, and `ready.json` says `stopped`.
- `extension create` scaffolds the examples with exact dependency versions, and on Windows waits for a timed-out install to end before it removes the folder.
- The manifest is read 4 times on a first build and once per rebuild, down from 51 and 14.

</details>

<details>
<summary>Other changes (2)</summary>

- Hide the renamed Dynamic module path warning from node_modules (#1405) ([802d73a72](https://github.com/extension-js/extension.js/commit/802d73a7264ead6a30b9ad643a9ec6cd62693ca8))
- Say how to create without the network in the AI help (#1404) ([04ee4cc4c](https://github.com/extension-js/extension.js/commit/04ee4cc4c54dfc6b5d4247523a7801b45a72d1f7))
</details>

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/45415640536)).

## 4.3.0 (November 21, 2026)

### Upgrade notes

- Save `package.json` as UTF-8 without a byte order mark. A file with one, or saved as UTF-16, built before and now stops with `E_PACKAGE_JSON_INVALID`.
- A leftover Babel config now runs in the build and needs `babel-loader` and `@babel/core` installed.
- `Pages/`, `Scripts/` and `Public/` must be lowercase, and a script entry with an uppercase extension such as `.JS` is no longer an entry.
- When two files claim one entry name, the last one in sort order wins with a warning.
- The dev reload socket moved from `/ws` to `/ws/<instance id>`, so a proxy rule that matches the exact path `/ws` must allow the longer one.
- `$NAME$` tokens in `_locales` messages are left for the browser, and an unquoted placeholder that breaks an inline script stops the build with `E_INLINE_SCRIPT_SYNTAX`.
- A Svelte project whose `svelte` differs from the bundled compiler runs on the compiler's runtime and warns once.
- The update notice shows only when stderr is a terminal.
- TypeScript callers of `extensionDev` can no longer pass `mode`, `sourceMaps` or the zip fields, which dev never read.
- The `extension-develop/manifest` entry, deprecated in 4.2, is removed.
- Renamed codes: an unresolved CSS `url()` is `E_CSS_DEAD_REF` in place of `E_ASSET_MISSING`, and a missing `new URL()` target in a script is `E_SCRIPT_DEP_MISSING` in place of `E_CSS_DEAD_REF`.
- Renamed codes: a missing background file is `E_ENTRY_NOT_FOUND` in place of `E_BACKGROUND_REQUIRED`, and an install failure with no known cause is `E_INTERNAL` in place of `E_BROWSER_DOWNLOAD`.
- In `--output json`, an unbuilt `preview` reports status `not-found` with `E_PREVIEW_NO_DIST`, a missing manifest reports `usage`, and usage frames no longer carry `error.name`.
- `build --zip` exits 1 with `E_ZIP_SKIPPED` when the archive step fails, and a mistyped `--log-context` item exits 1.
- `extension --output json` with no command, `doctor` on a missing folder and an orphaned `dev --parent-pid` run exit 1.
- A parser with a fixed list of event types must accept `warning` and `restart_failed`.

- **Reloads only when they are needed**, saving a file the build never read no longer reloads the extension, and saving a page reloads only the tabs that show it. [Docs](https://extension.js.org/docs/commands/dev)
- **A reload that did not land says so**, `--output json` and `events.ndjson` report a `warning` with `W_RELOAD_NOT_APPLIED`, and the reload messages in the browser console carry a code. [Docs](https://extension.js.org/docs/contracts/error-codes)
- **Each browser is built for itself**, Firefox output targets `firefox >= 98`, Safari output targets `safari >= 15.4`, and a prefixed permission such as `"gecko:tabs"` stays with its browser. [Docs](https://extension.js.org/docs/features/browser-specific-fields)
- **Your Babel config and tsconfig are followed**, a Babel config runs before SWC, tsconfig `jsxImportSource` and `useDefineForClassFields` apply, and `extension.config.js` sees the mode and browser of the command.
- **A broken package.json stops with one clear error**, `build`, `dev`, `start` and `preview` stop with `E_PACKAGE_JSON_INVALID` and say what they found. [Docs](https://extension.js.org/docs/contracts/error-codes)

<details>
<summary>Also in 4.3.0 (13)</summary>

- The reload codes in the browser console are `W_RELOAD_NOT_APPLIED`, `W_CONTENT_SCRIPT_NOT_INJECTED`, `W_CONTENT_SCRIPT_CLEANUP`, `W_CONTENT_SCRIPT_MOUNT` and `W_DEV_SERVER_SOCKET`.
- The Firefox and Safari targets apply when the project declares no floor, Safari drops `minimum_chrome_version`, and a prefixed permission left out for the other browsers gets one `W_MANIFEST_COMPAT` warning.
- `.vue` files inside `node_modules` compile, and `.env.<browser>` values reach `extension.config.js` in dev.
- `E_PACKAGE_JSON_INVALID` covers a `package.json` that is not valid JSON, has a byte order mark, is saved as UTF-16, cannot be opened or is a folder. A config file that fails to load is named by its real file name.
- Only the project manifest and its `_locales` force a full reload, and a rebuild waits while the browser is still launching or the previous reload is still landing.
- A dev restart that failed is retried on the next save of any project file, and quitting dev on macOS is prompt.
- A `--output json` run interrupted by Ctrl+C or a termination signal ends with one `stopped` frame with `E_INTERRUPTED`, and a signal that arrives after the build succeeded exits 0. [Docs](https://extension.js.org/docs/contracts/ready-json)
- `ready.json` keeps what the launcher recorded across rebuilds and drops `cdpPort` and `rdpPort` once the browser exits.
- `$EXTENSION_*` placeholders are filled in copied `.json` and `.html` files and escaped for the spot they land in. [Docs](https://extension.js.org/docs/commands/build)
- A page that declares another charset is converted to UTF-8 with a `W_HTML_NOT_UTF8` warning, and a `web_accessible_resources` file that does not exist warns in dev too.
- `build --zip` no longer packages the previous build after compile errors.
- `extension create` picks a name npm accepts while the folder keeps the name you typed, its failures carry real error codes, and a pinned template is cached for the next run.
- `extension install edge` no longer hangs on an unanswered sudo prompt, a timed-out install on Windows is ended even when `taskkill` fails, and the CLI starts under Yarn PnP on Node 22.

</details>

<details>
<summary>Other changes (16)</summary>

- Name the packages Extension.js installs in dev source maps (#1387) ([7d828ba10](https://github.com/extension-js/extension.js/commit/7d828ba10848430ae1ceb4b7d1cfe7f2ff6d1e7f))
- Declare icon_variants and the script loader context types (#1362) ([cf819b7d8](https://github.com/extension-js/extension.js/commit/cf819b7d85e5b1c1a329eba50ebc5aa7ded09683))
- Keep the update check answer when a build ends before it arrives (#1364) ([220f02fd3](https://github.com/extension-js/extension.js/commit/220f02fd3b2c39d15f54651400bd25c89791f3f4))
- Name the mode and browser on every config load (#1347) ([d58b2e557](https://github.com/extension-js/extension.js/commit/d58b2e55769ebf5f415071234b6dd165e4f266c2))
- Read the browser config of a preview under the production env (#1338) ([0b7a01b6b](https://github.com/extension-js/extension.js/commit/0b7a01b6b7f8934c3ead0862838a5fe722562d97))
- Name a MAIN world script deleted while a build is running (#1337) ([6670f2e47](https://github.com/extension-js/extension.js/commit/6670f2e47ff88c401e3be0267556e592400f714a))
- Trust the Linux process start id and frame preview stops and runs (#1331) ([2d499199f](https://github.com/extension-js/extension.js/commit/2d499199fb6e8046204cd0d57ea94fddf525dabf))
- Keep the release-age rule in the workspace file and gate the smoke (#1328) ([b41528e55](https://github.com/extension-js/extension.js/commit/b41528e553bfc0eb03849aa8bb55a61e81771faf))
- Keep the Firefox session when the browser forks on Linux (#1326) ([99b48805c](https://github.com/extension-js/extension.js/commit/99b48805c205fc6a8f37bb39597b5313be8bcf7d))
- Name a broken engine install and list every dev event name (#1322) ([05152a68a](https://github.com/extension-js/extension.js/commit/05152a68a67df21fd62c789401892d8c70a59d4e))
- Drop the Preact refresh packages nothing loads, create included (#1319) ([4be5402b2](https://github.com/extension-js/extension.js/commit/4be5402b25683023c3302ebf4483ea35fc3060c0))
- Drop the unused update-check dependency from the CLI (#1308) ([f5e878405](https://github.com/extension-js/extension.js/commit/f5e878405e34f74ff6e2e069c2785bd4ac904f37))
- Refuse non-store links in preview, name what ships (#1298) ([91d5d86e0](https://github.com/extension-js/extension.js/commit/91d5d86e09086999413d399674cc91697aecb68d))
- Code the companion entry refusals and watch linked entries (#1289) ([7b315d6d6](https://github.com/extension-js/extension.js/commit/7b315d6d69d523da95ac13b1c2600ce393328184))
- Warn when a nested page script imports a file that won't ship (#1293) ([af88745f2](https://github.com/extension-js/extension.js/commit/af88745f2800d6db5b04a589cbebb6d8babf709e))
- Rewrite pages before minify, say withheld files are not bundled (#1275) ([1d9af6caa](https://github.com/extension-js/extension.js/commit/1d9af6caaec585bdff1411883c8f4106130a789c))
</details>

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/44912782697)).

## 4.2.0 (November 20, 2026)

### Upgrade notes

- The bundler moves to rspack 2.3.3.
- Extension.js no longer ships `postcss-preset-env`. If your PostCSS config names it without installing it, run `npm install -D postcss-preset-env`, or the build skips that plugin with a warning.
- A project with no package.json now writes `dist/` at the folder you name, not beside a manifest in `src/`.
- A `perfBudgets` value that is not a positive number now stops the build with a clear error.
- A dev stop that runs past its 10 second bound now ends on `failed` with `E_SHUTDOWN_TIMEOUT` in place of `E_INTERNAL`. The exit code stays 1.
- A launch with no free debugging port from 9222 to 9271 stops with `E_PORT_UNAVAILABLE`.
- The generated `extension-env.d.ts` names `@types/chrome` only when your package.json lists it, so a project that relies on those types lists `@types/chrome` itself.
- The `commands.preview` config type no longer accepts `polyfill`, `include` or `exclude`, which preview never applied. Move them to `commands.build`.
- Every coded warning now reports a `W_` code in `--output json` details, in `warnings` and in `ready.json` `cdpFaultCode`, while errors and refusals keep their `E_` code. A script that matches a warning by code reads `W_` in place of `E_` for these 30 names: `MANAGED_DEP_CONFLICT`, `TYPES_EMIT`, `MODULE_NOT_FOUND`, `ENTRY_NOT_FOUND`, `ASSET_MISSING`, `SCRIPT_DEP_MISSING`, `CSS_PARSE`, `CSS_PREPROCESSOR_MISSING`, `CSS_DEAD_REF`, `POLYFILL_NOT_FOUND`, `LOCALES_LAYOUT`, `PROD_LOOPBACK_ORIGIN`, `NO_ENTRYPOINTS`, `REMOTE_RESOURCE_BLOCKED`, `PERF_BUDGET`, `ENV_NO_MATCH`, `LAUNCH_SKIPPED_COMPILE_ERRORS`, `UNINSTALL_NOOP`, `PORT_IN_USE`, `LOGS_STREAM_GAP`, `CDP_NOT_CONNECTED`, `CDP_TIMEOUT`, `CDP_OP_FAILED`, `BROWSER_CONNECTION_CLOSED`, `EXTENSION_ID_UNKNOWN`, `MANIFEST_INVALID`, `WAR_INVALID`, `RESERVED_FOLDER`, `INTERNAL`, `COMPANION_EXTENSION_PATH`.

- **A steadier dev loop**, a save that fixes a build error rebuilds the page, a content script file deleted and written back is rebuilt, and dev on macOS no longer misses an edit. [Docs](https://extension.js.org/docs/commands/dev)
- **Private files never ship**, files such as `.env`, `.npmrc`, `.git` and `.DS_Store` are never copied into the build, even from `public/`. [Docs](https://extension.js.org/docs/features/special-folders)
- **Build diagnostics you can match on**, named build warnings and errors carry a stable code, and `--output json` reports them without terminal layout or paths from your machine. [Docs](https://extension.js.org/docs/commands/build)
- **The polyfill stays out of page code**, with `polyfill: true`, MAIN world content scripts and sandboxed pages no longer bundle `webextension-polyfill`, which threw there.
- **Failures that say so instead of hanging**, a browser that does not start within 3 minutes is reported with `E_BROWSER_START_TIMEOUT` while rebuilds keep running. [Docs](https://extension.js.org/docs/commands/dev)

<details>
<summary>Also in 4.2.0 (11)</summary>

- A content script still waiting on the old build retires on reload, and two dev sessions in one process no longer share a host or port.
- An auto-exit session lets a slow stop finish and exits 0, and after a restart `--output json` writes `ready` again with `restarted: true`.
- The dev server answers private files as missing, and a page or stylesheet that points at one gets a single warning with a code.
- Each build issue is said once, and with color off every warning and error line says `Warning:` or `Error:`.
- Scripts the extension registers into the MAIN world at runtime skip the polyfill too, where it threw "This script should only be loaded in a browser extension." Their `browser` is the page's own global, and extension code keeps the polyfill.
- A first Safari package that takes more than 10 minutes is reported with `E_BROWSER_START_TIMEOUT`, and a failed Safari package prints why.
- A browser log capture failure is a warning and the session still reports ready, a locked browser profile leads with the fix, and a dev session ends when the process that started it is gone.
- `extension create` ends a timed-out template clone or install along with everything it started.
- Outside a content script, `import href from './panel.css?url'` gives the URL of the compiled sheet under `assets/`. A PostCSS config keeps its `parser`, `syntax`, `stringifier` and `map`, and a project rule that sets a stylesheet `type` gets a warning instead of being replaced without a word.
- `extension install chrome firefox` takes more than one browser name. The update check asks the npm registry you configured, caches the answer for an hour and stays quiet in CI, under `--output json` or with `EXTENSION_NO_UPDATE_CHECK=1`. [Docs](https://extension.js.org/docs/commands/install)
- Set `perfBudgets.onExceed: 'error'` and a production build that goes over an asset size budget fails instead of only warning. [Docs](https://extension.js.org/docs/features/extension-configuration)

</details>

### Fixes

- Guard walked scripts and ship named files from the workspace (#1183) ([ab53c96a9](https://github.com/extension-js/extension.js/commit/ab53c96a93a5a87cce198ea812c0e4014b951acd))

<details>
<summary>Other changes (67)</summary>

- Write CSS color names in a theme as arrays for Chromium (#1281) ([fbbd41063](https://github.com/extension-js/extension.js/commit/fbbd410636ef709bf5a42afa1b80024ca71abcc7))
- Keep env writes valid and code unreadable env files (#1274) ([d41d89f88](https://github.com/extension-js/extension.js/commit/d41d89f88067182a6efea4e7e89224274fd1e08e))
- Name mistyped manifest paths, drop a failed MAIN world bundle (#1272) ([81557735b](https://github.com/extension-js/extension.js/commit/81557735b41e15888a3d5325cec652541fddeb06))
- Read brackets in resource globs as names, code minifier warning (#1268) ([ea7833735](https://github.com/extension-js/extension.js/commit/ea7833735a4773bd7dd31e87c8807e14f0fea3ca))
- Name a missing public web resource entry as the author wrote it (#1227) ([3879d343a](https://github.com/extension-js/extension.js/commit/3879d343a201f7f6664b0ea24046db85af8cb0a4))
- Run the config once when the browser env file changes no name (#1235) ([1f6f57c63](https://github.com/extension-js/extension.js/commit/1f6f57c631d8ab3bf43c6836d26814df6518cab2))
- Watch locales and late page files, warn about dead pages once (#1229) ([8d9715d26](https://github.com/extension-js/extension.js/commit/8d9715d266c865e3ce90c1300caf5b42f4549ecf))
- Print only the message when a loader refuses a named error (#1215) ([89bf7f0bc](https://github.com/extension-js/extension.js/commit/89bf7f0bce0f4d67ab953457af55a9cdee42142b))
- Load chunks with the extension loader in every sessionless build (#1202) ([f4d9178d9](https://github.com/extension-js/extension.js/commit/f4d9178d944d4ffe2967e058d45839d4a47a1371))
- Leave unserved web resource entries out of the built manifest (#1203) ([4dd423353](https://github.com/extension-js/extension.js/commit/4dd4233536d4d6c63004e13520c1e4e1a0504824))
- Report the code that ended a dev session on --wait (#1207) ([62baa3c40](https://github.com/extension-js/extension.js/commit/62baa3c4069b07b4fa5186c4d146cbb7343f379f))
- Close what a failed production control start left open (#1209) ([34e103931](https://github.com/extension-js/extension.js/commit/34e1039316b69dc8a3e824220ad15d655fd71d03))
- Load a config once per run and keep two projects' env apart (#1208) ([646199624](https://github.com/extension-js/extension.js/commit/6461996240a4b3021620dd27ead90a9ec5923149))
- Port exact theme colors for Chromium and code the ones it refuses (#1196) ([5b827f45e](https://github.com/extension-js/extension.js/commit/5b827f45ec63f9d5c529e50a2dab3110d3ec032a))
- Compile a content script entry once, not through two rules (#1199) ([7f7377ef6](https://github.com/extension-js/extension.js/commit/7f7377ef681aba703001ac502b711f805101d4fa))
- See nested, function-test and one-type query user asset rules (#1195) ([efda1bf48](https://github.com/extension-js/extension.js/commit/efda1bf483758d74f288b0872400fe7c8fa7d2da))
- Offer the svelte export condition first in a Svelte project (#1192) ([240248593](https://github.com/extension-js/extension.js/commit/2402485935e1161a22ab007b0cd8a1cad679becf))
- Warn when emitted WebAssembly cannot run or is fetched remotely (#1197) ([deafe2502](https://github.com/extension-js/extension.js/commit/deafe2502314a242b85242d1054b7e4f39174333))
- Keep build output, session folders and keys out of both zips (#1171) ([50fc51a44](https://github.com/extension-js/extension.js/commit/50fc51a4452701fc59c796fa4a7727397bcc9936))
- Settle a throwing module config on Node 22.12 with one coded error (#1159) ([20f6e27b2](https://github.com/extension-js/extension.js/commit/20f6e27b216ffb1e628d57b1bcc8e268fb4c7219))
- Watch, prune and link the files a nested page references (#1201) ([dcf6b0f5c](https://github.com/extension-js/extension.js/commit/dcf6b0f5c123fd74434267cda43da5a00489e4ff))
- Use the dev build cache, rebuild on a late file, tidy the config (#1161) ([e5f15e8a3](https://github.com/extension-js/extension.js/commit/e5f15e8a318c41cace23d62168cbb1f4ee86e055))
- Contain inlined CSS imports and resolve CSS tools from the project (#1194) ([fb22b5141](https://github.com/extension-js/extension.js/commit/fb22b5141bf7fb7a6fb8ca1b73ddc702515bfab9))
- Refuse a build engine of another version than the CLI (#1189) ([8305ef024](https://github.com/extension-js/extension.js/commit/8305ef0248eea6112940b7e7f4a95c05b7ab2224))
- Count the warnings and errors of a compile, print the line last (#1168) ([e4be881b6](https://github.com/extension-js/extension.js/commit/e4be881b6380cb6f034ea3bc67c660489f8c77ca))
- Fill only public env names into emitted JSON and HTML (#1186) ([861ec0134](https://github.com/extension-js/extension.js/commit/861ec01348dcf75c535357e9d1f5383f86dc4202))
- Warn when a Firefox build or dev session has no add-on ID (#1193) ([64e4550c1](https://github.com/extension-js/extension.js/commit/64e4550c1d63ccf5fc5007cb0131680848fd533c))
- Run user loaders before the wrapper, explain top-level await (#1176) ([908c3012d](https://github.com/extension-js/extension.js/commit/908c3012d38653e4aac6d8e723bc13d57b54e4cc))
- Test the CSS plugin on real compiles, fix dead url() in watch (#1170) ([4f6276a95](https://github.com/extension-js/extension.js/commit/4f6276a95466fba401a2845ff3d7470ce385fd4b))
- Run the stack guard before rspack loads and fix the public entries (#1146) ([7b80710a9](https://github.com/extension-js/extension.js/commit/7b80710a9c4e570c3ae106c13741082f0414d61f))
- Write nested manifest.json files in dev, leave copied files alone (#1169) ([f37ae30e5](https://github.com/extension-js/extension.js/commit/f37ae30e5395d708f471b2cb06edfcd069569d7a))
- Name the Firefox background the build moves off a service worker (#1179) ([31a2e51b2](https://github.com/extension-js/extension.js/commit/31a2e51b2f47bbd2f7820c99949f3068364a9e69))
- Ask a slow package manager its version twice, warn when unset (#1165) ([2eb64b479](https://github.com/extension-js/extension.js/commit/2eb64b47962857070aeeb1332a3445a7fa0feef7))
- Generate the process module per build with public env values (#1160) ([f3fb4c438](https://github.com/extension-js/extension.js/commit/f3fb4c43869fc348fc3a7246edbcbbbb8cf48264))
- Treat every file as a module in the tsconfig the build writes (#1174) ([04a60178f](https://github.com/extension-js/extension.js/commit/04a60178fce9967c0efbd3d76df4bc31119bae65))
- Let a host forget an ended dev session run (#1177) ([8fe104bfd](https://github.com/extension-js/extension.js/commit/8fe104bfd42473cb7ecb693d9a915dcc63fdb432))
- Parse decorators and test framework plugins on real compilers (#1140) ([8ec4f88f9](https://github.com/extension-js/extension.js/commit/8ec4f88f9884884d796c79facfdbaa51967bedc8))
- Refuse dev server requests that come from another site (#1147) ([a3eb5651a](https://github.com/extension-js/extension.js/commit/a3eb5651a9f8dd2db4e7353422821fdd6e8517aa))
- Load the running mode's env files before the config, code refusals (#1151) ([b26633de4](https://github.com/extension-js/extension.js/commit/b26633de4103366d56ba16027cf1e0a447683de6))
- Honor DO_NOT_TRACK and send the resolved browser in telemetry (#1155) ([69969afd3](https://github.com/extension-js/extension.js/commit/69969afd3ed569e34bf5aa28ddab0b06b359bf20))
- Install only with the project's own manager and name each refusal (#1131) ([404b13155](https://github.com/extension-js/extension.js/commit/404b13155692b38c58bbaf091e767c96c5d5ff8d))
- Install shared optional packages once, capture development output (#1129) ([dba8f06cd](https://github.com/extension-js/extension.js/commit/dba8f06cda9983e4190ba2be76fc55e7c3c2670c))
- Retry the project install while the registry lands a new release (#1128) ([908106456](https://github.com/extension-js/extension.js/commit/908106456282c1a825f28e48bccc3707fcd2f7f6))
- Lock, time out and own browser installs, add five install codes (#1127) ([b1beb45c8](https://github.com/extension-js/extension.js/commit/b1beb45c8c6adb304b0ae1ec1c8b0e9c5ae968df))
- Say a PostCSS finding once and keep building as the warning says (#1124) ([a2360dfb7](https://github.com/extension-js/extension.js/commit/a2360dfb70071c4806f1b138c8ed2144970a9fb1))
- List a font only where it is loaded, hold ready until launch (#1123) ([cbba8d02d](https://github.com/extension-js/extension.js/commit/cbba8d02dcf5233eb17f6ea310cfac8c13896fc6))
- Build the same bytes through a symlink, keep silent builds quiet (#1118) ([c759813cb](https://github.com/extension-js/extension.js/commit/c759813cbf62dee5695d38235eeb22fa6d6f77ee))
- Ship and load what injected sheets and running code ask for (#1117) ([2a77364ad](https://github.com/extension-js/extension.js/commit/2a77364ad88b5cedaf572940de1c71015dd53118))
- Restart a dev session when a folder file goes, clear gone outputs (#1119) ([ff0533cee](https://github.com/extension-js/extension.js/commit/ff0533cee2301dbf81c89b8ec940ef33fd564dfb))
- Print a built path whole when the command runs from the root (#1115) ([a7c57e3ba](https://github.com/extension-js/extension.js/commit/a7c57e3ba8efbb77214f5a30bde70b941c335a08))
- Find an extension page tab by its context when tab URLs are hidden (#1114) ([8a365ee85](https://github.com/extension-js/extension.js/commit/8a365ee85cc462920398f721d3bf2d42899bc985))
- Report a browser load refusal the same way on every command (#1113) ([ce1832732](https://github.com/extension-js/extension.js/commit/ce1832732feebf863b392cf15011431c6d3ba499))
- Ship what a service worker imports lazily inside the worker file (#1112) ([f80fcb048](https://github.com/extension-js/extension.js/commit/f80fcb048b2fc9ec0f38a62815ffed556ca7d479))
- Write tsconfig.json and its type file together on the first build (#1111) ([82f9a0e6b](https://github.com/extension-js/extension.js/commit/82f9a0e6b0a70c5a0fed9473474d0e7fe4bba850))
- Restart the dev session when a script moves to another key (#1110) ([dafb2e6c2](https://github.com/extension-js/extension.js/commit/dafb2e6c22b31997a6dae1d0f1e6c75990b4e12b))
- Keep the dev CSP valid when it adds sources to a 'none' directive (#1109) ([8020d259e](https://github.com/extension-js/extension.js/commit/8020d259eeaead5ca92312da831525c6befa87f9))
- Build the same bytes from any CLI install path or project path (#1108) ([4aecd070d](https://github.com/extension-js/extension.js/commit/4aecd070dcf313f82b8bfa9d6f3efd44068579a9))
- Keep a page at its authored path when a script holds that path (#1106) ([1e6c15abd](https://github.com/extension-js/extension.js/commit/1e6c15abdd5e6b0449f4e49ad5c18f129fd99bf6))
- Link the options dialog floor as a file so a strict CSP allows it (#1105) ([7567094f8](https://github.com/extension-js/extension.js/commit/7567094f88b780e6f4e73611505e7c9e9b8899c5))
- Answer act verbs with the load refusal the session recorded (#1104) ([f2af69666](https://github.com/extension-js/extension.js/commit/f2af696665ff5fb2008247140136eb4eb34bc1b4))
- Scaffold a tsconfig only for TypeScript the build compiles (#1102) ([018d3cdc1](https://github.com/extension-js/extension.js/commit/018d3cdc14d9de1f82e963abbaf861b1c63c3c2c))
- Reach a Firefox background page by the path the manifest names (#1101) ([82f615b12](https://github.com/extension-js/extension.js/commit/82f615b12233439e4f27afa718d2d42a3ffe7efd))
- Ship files a script names as a plain string, past regex slashes (#1099) ([1207757b1](https://github.com/extension-js/extension.js/commit/1207757b1431c835ded2424c7818427229c51852))
- Read manifest comments as the browsers do and emit plain JSON (#1098) ([baac6c5cd](https://github.com/extension-js/extension.js/commit/baac6c5cdd3d9b4c85c61818073f58684ce44f15))
- Skip the project install when EXTENSION_SKIP_INSTALL is set (#1100) ([6b6c7cee8](https://github.com/extension-js/extension.js/commit/6b6c7cee84204b2550b0cce794d4d822f3d4392b))
- Show the version a managed Firefox reports in doctor (#1096) ([465f3b331](https://github.com/extension-js/extension.js/commit/465f3b331f56b4a7574cfe21662a27443784a758))
- Say what Safari draws for icon_variants in the build notice (#1094) ([dfe89538f](https://github.com/extension-js/extension.js/commit/dfe89538ffb30bee7a8569e7ea4b848821032635))
</details>

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/44645586546)).

## 4.1.41 (November 16, 2026)

- **The default types accept the calls the browser accepts**, a callback right after your arguments, as in `chrome.tabs.sendMessage(tabId, message, callback)`, and enum objects such as `chrome.runtime.OnInstalledReason.INSTALL` now type-check without `@types/chrome`. [Docs](https://extension.js.org/docs/languages-and-frameworks/typescript#extension-api-types)

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/43867125609)).

## 4.1.40 (November 16, 2026)

- **Firefox builds fit the store's script size limit**, a build for Firefox splits large files so addons.mozilla.org can parse every script, and names any file it cannot split. [Docs](https://extension.js.org/docs/commands/build#firefox-builds-split-large-files)
- **MAIN world scripts registered at runtime work in dev**, a file your background registers or injects into the MAIN world loads its chunks and resolves extension URLs on Chrome and Firefox. [Docs](https://extension.js.org/docs/implementation-guide/content-scripts#main-world-notes)
- **Content script styles apply and update in the open tab**, component styles, CSS modules and a Vue `<style>` block now reach the page, and a stylesheet edit lands without a reload.
- **The `browser` polyfill is off by default on Chromium**, Chromium 148 and later ship `browser` natively, so a build no longer bundles it. Pass `--polyfill` to keep it for older versions. [Docs](https://extension.js.org/docs/features/multi-platform-builds#polyfilling-browser-apis)
- **`icon_variants` builds for every browser**, light and dark icons are emitted and checked, and a browser that does not read the key yet, Safari included, gets `icons` filled from your variants. [Docs](https://extension.js.org/docs/implementation-guide/icons#icon-variants)

### Fixes

- Repair manifest keys one engine refuses and name each repair (#1084) ([003150b73](https://github.com/extension-js/extension.js/commit/003150b732594ac80b56096c205b36a9b2983679))
- Resolve node: built-ins and hand the config hook the bundler (#1066) ([edde3288c](https://github.com/extension-js/extension.js/commit/edde3288c6aff08a3e1789b23460f735e32c5207))
- Resolve every browser binary in one order and prefer stable Firefox (#1058) ([8c837a2ac](https://github.com/extension-js/extension.js/commit/8c837a2acf778e02ef9ac4b1bc40772bbd169b9b))
- Harden template links, dev bundle reads and the control channel (#993) ([5f219a2d2](https://github.com/extension-js/extension.js/commit/5f219a2d23e39c59024b9c64d091ed2691b50804))

<details>
<summary>Other changes (49)</summary>

- Type browser from chrome-types and keep @types/chrome if installed (#1089) ([8b5e75d19](https://github.com/extension-js/extension.js/commit/8b5e75d193b8a1500b6a465bc48de8ad3db6d360))
- Say what a reload does to the old content script copy per engine (#1086) ([dbe973099](https://github.com/extension-js/extension.js/commit/dbe9730991be8c65f9ff02fc3588a66bbb72176f))
- Name the Manifest V2 cutoff versions and say it once a session (#1080) ([f3399f7e6](https://github.com/extension-js/extension.js/commit/f3399f7e6208b2e2580f2e9db0b710b867482b08))
- Answer doctor on start and preview, fix refusals, ended sessions (#1077) ([704ffc219](https://github.com/extension-js/extension.js/commit/704ffc219e9158449d24ed622cd878163fac8e59))
- Minify kept CSS and included scripts, place the zip, add maps (#1075) ([f8f066352](https://github.com/extension-js/extension.js/commit/f8f066352ada4928a527b1f4ca1647e89054bc02))
- Print each diagnostic once, plain off a terminal, skip unread d.ts (#1076) ([0679941bc](https://github.com/extension-js/extension.js/commit/0679941bc590553efaf62eef2605091732e13768))
- Stamp when each pid in ready.json started so a reused pid is caught (#1074) ([3c60e20db](https://github.com/extension-js/extension.js/commit/3c60e20dbe1214a8a4cddedcb874eec7ba0bc03b))
- Keep rspack identifiers in diagnostics and hold dev ready (#1070) ([76b296724](https://github.com/extension-js/extension.js/commit/76b296724a1d103ee18048cb09751d0436004ff8))
- Sharpen the cross-browser warnings and name what a Firefox build drops (#1068) ([16c8cf546](https://github.com/extension-js/extension.js/commit/16c8cf5461e05a1758357362a23f067eedf841f1))
- Fit inspect HTML to the cap and correct two worker status lines (#1065) ([664173169](https://github.com/extension-js/extension.js/commit/6641731690b13caa8a1d3a0a41159c159c22b570))
- Hold the first page of a production run for boot registrations (#1064) ([ea2fbdd6e](https://github.com/extension-js/extension.js/commit/ea2fbdd6ee6d6a21999a385057ae41d70b8ad437))
- List the Chrome binary variables in the order they are read (#1063) ([2c8ef9733](https://github.com/extension-js/extension.js/commit/2c8ef9733f60a8693bdf1536e5c8e57b5b0dab95))
- Answer chrome.scripting in its own form, run edited injected files (#1062) ([3cce8fa63](https://github.com/extension-js/extension.js/commit/3cce8fa6385e8c69cc28daab8758d1c884e19bfe))
- Remove spec temp folders and watch a linked project by one path (#1059) ([7f30f1f10](https://github.com/extension-js/extension.js/commit/7f30f1f10d95493262996954df647b09eeceaed1))
- Hold the first page for boot registrations, keep a kept profile calm (#1061) ([a10d5b125](https://github.com/extension-js/extension.js/commit/a10d5b1258c31705c4729aa8d41df411b4c65765))
- Name the binary source, read extension pages, show the debugger bar (#1055) ([6d7870f85](https://github.com/extension-js/extension.js/commit/6d7870f85c277cd36fe8decbd0025fcb28319f07))
- Scan the watched ancestors before ready, lock every package build (#1057) ([415f67738](https://github.com/extension-js/extension.js/commit/415f67738682521c78aafed8dd5215fae9a91f99))
- Print plain links and keep each world on its own build after an edit (#1056) ([70317f030](https://github.com/extension-js/extension.js/commit/70317f030f7041ae5f9f940dbffe4d851535b42d))
- Say what dev adds, keep named pages private, show the debugger bar (#1052) ([67e628c02](https://github.com/extension-js/extension.js/commit/67e628c023ee642cf7bb2388db2d7c951bce9c7d))
- Carry a registered script edit to the tab on Firefox after an idle (#1050) ([c9c3df719](https://github.com/extension-js/extension.js/commit/c9c3df7191e1274d30796ac10847019d1ceccb1f))
- Reach copied pages, subframes and repeat saves in dev reloads (#1048) ([2bf77181e](https://github.com/extension-js/extension.js/commit/2bf77181e6b5185e83f3ccc5bd91375132143ef6))
- Copy public files byte for byte and key the base fallback (#1047) ([8a326638f](https://github.com/extension-js/extension.js/commit/8a326638feb50c38034ee64132f70631ced0fc4e))
- Print a BigInt alike in eval, load the background once per restart (#1046) ([4ebcd0e5b](https://github.com/extension-js/extension.js/commit/4ebcd0e5b664a204d075c7cb36a1686a43036053))
- Key the Firefox base per extension, match native registry errors (#1044) ([9938a66a1](https://github.com/extension-js/extension.js/commit/9938a66a107b941736e8698fd7e5ed7ea785a406))
- Follow more ways a runtime file is named in source (#1043) ([31fbb9e30](https://github.com/extension-js/extension.js/commit/31fbb9e3007f3822efad6d81db4838a17d559143))
- Reach the page after an idle or an early start in dev (#1042) ([258f0b3b6](https://github.com/extension-js/extension.js/commit/258f0b3b663bf33f6ff84886d9cdd108ab6b3930))
- Pin yarn in the smoke run and write session files whole (#1040) ([954a16a02](https://github.com/extension-js/extension.js/commit/954a16a020cac430b57647ab9e2fa0d6829b4236))
- Warn when a content script imports a stylesheet it never places (#1037) ([4c61a4331](https://github.com/extension-js/extension.js/commit/4c61a4331bd28497c781c95d1cfb7491d518c4b7))
- Keep a new session's control token when the old one exits late (#1035) ([7827d4c3b](https://github.com/extension-js/extension.js/commit/7827d4c3b18d95e23c792a92156a934d21198c02))
- Name an undeclared surface and return cycles as null in eval (#1032) ([729ad2864](https://github.com/extension-js/extension.js/commit/729ad286449bfc461707effa93a85ed3e3a10ed1))
- Return a scripts file's value from executeScript as native does (#1033) ([a004e10e6](https://github.com/extension-js/extension.js/commit/a004e10e615a290bc19311c37c8599a52866d7a1))
- Keep the tab an extension opened and drop a stray dev copy (#1030) ([b9287fed5](https://github.com/extension-js/extension.js/commit/b9287fed5a30a575e5952b17f00e54b179c26b07))
- Say how to reach the devtools page when eval finds it closed (#1029) ([54e5e1aa7](https://github.com/extension-js/extension.js/commit/54e5e1aa7de8f19752c5eff7be5c08852d49ca96))
- Open Vivaldi 8.3 on the welcome page and check for load dialogs (#1024) ([a2958cabd](https://github.com/extension-js/extension.js/commit/a2958cabdf9b0f52d91e9f4b54ca144e66585418))
- Say when the extension never comes back after a reload it acked (#1017) ([35a6ef0b0](https://github.com/extension-js/extension.js/commit/35a6ef0b05138752ee78c9067132b0e93c98051f))
- Keep matches absent for a resource group the author gave none (#1016) ([819e01bee](https://github.com/extension-js/extension.js/commit/819e01bee92aab9c0e0bc74a3064ddee49637111))
- Keep an ad-hoc Safari build listed and name an every-site grant (#1014) ([9cceb14d1](https://github.com/extension-js/extension.js/commit/9cceb14d17611f1de3f159b8b9718dd2121974d6))
- Put the owner's hidden files back when a create fails partway (#1015) ([069456622](https://github.com/extension-js/extension.js/commit/0694566226b1ad49318a6c5b5f743c94c235c363))
- Open the Safari WebDriver session before enabling the extension (#1013) ([6a0df184c](https://github.com/extension-js/extension.js/commit/6a0df184c5ae2e1964e144b41919a92e750e3da5))
- Wait on Safari's click confirmation and name an open Safari (#1012) ([b3a0277ba](https://github.com/extension-js/extension.js/commit/b3a0277bab757d8d99cfad6e12b0ae45a7824cba))
- Quote Safari's alert message, not only the address it refused (#1011) ([078026650](https://github.com/extension-js/extension.js/commit/078026650b458e5689e07ab368bb1958c793dd2a))
- Wait for Safari's unsigned prompt and name an alert that blocks (#1010) ([2a192dbf5](https://github.com/extension-js/extension.js/commit/2a192dbf5b7c78a8e7553d691ca8ef0cd1d6aa3e))
- Take rslib 1.0.6, name Chromium 148 for browser.* and guard xvfb (#1009) ([fa7ec2525](https://github.com/extension-js/extension.js/commit/fa7ec252535d293b34b50e38a250fd51a26cd3b9))
- Report when a dev session is ready and the package manager used (#1007) ([dfb6f4049](https://github.com/extension-js/extension.js/commit/dfb6f40490009be1fc31b0b8fbe38dd725618c7a))
- Ship the MCP client file in the bundled template and move the pin (#1008) ([7c116c560](https://github.com/extension-js/extension.js/commit/7c116c560d0fb62fa53a3db8e688e8cc1539ae6f))
- Report a dev run that fails after its session started as a failure (#1005) ([a02de00a2](https://github.com/extension-js/extension.js/commit/a02de00a261984cb1269adccf179d48e0bea881e))
- Warn on a store description limit and name a dropped Safari switch (#997) ([89365993c](https://github.com/extension-js/extension.js/commit/89365993c9fea483e0b12b13437a79a5c59a3c91))
- Warn on pages Safari dropped and stamp the Safari enable step (#996) ([e1e015e1a](https://github.com/extension-js/extension.js/commit/e1e015e1a1992a41ee8d9ee1d9fe178b4cdb488d))
- Skip env files named for another target and print localized names (#994) ([40f2949e4](https://github.com/extension-js/extension.js/commit/40f2949e427b9da2ef28360fbd30364d1c24e936))
</details>

Tested before publishing on Chrome, Firefox, Edge and Safari: this build compiled every buildable sample of [extension-js/corpus](https://github.com/extension-js/corpus) and passed the [extension-js/templates](https://github.com/extension-js/templates) suite ([run](https://github.com/extension-js/extension.js/actions/runs/43792012217)).

## 4.1.39 (November 6, 2026)

- **Safari builds take your own app icon**, `extension build --browser=safari --app-icon=icon.png` uses the PNG as is instead of plating the manifest icon on a white tile. [Docs](https://extension.js.org/docs/browsers/safari#app-identity-and-packaging-options)
- **A production build warns when a public env variable is named like a secret**, so an `EXTENSION_PUBLIC_API_KEY` never ships in a bundle unnoticed. [Docs](https://extension.js.org/docs/features/environment-variables#secrets-never-take-the-extension_public_-prefix)
- **SQLite in DevTools**, `npx extension@latest create my-extension --template=devtools-typescript-sqlite` starts a DevTools panel backed by SQLite in the browser.
- **Firefox content scripts run once after a reload**, the dev session no longer injects a second copy, and a missing `scripting` permission is named instead of failing quietly.
- **The Edge store zip leaves the manifest `key` out, `dist/edge` keeps it**, so an unpacked Edge install keeps the pinned id your OAuth redirects depend on.

### Features

- Add an exclude config key to leave files out of one browser build (#991) ([151892d3d](https://github.com/extension-js/extension.js/commit/151892d3daa273d34f3f2a6762fc7a3238cd5913))

### Fixes

- Resolve symlinked project paths before naming a reloaded file (#970) ([c68fe6349](https://github.com/extension-js/extension.js/commit/c68fe6349a1bf4c3f605672ff3bd2ed6ba75de51))

<details>
<summary>Other changes (13)</summary>

- Stamp the Safari app version and sharpen the build's warnings (#992) ([0f5b204fd](https://github.com/extension-js/extension.js/commit/0f5b204fd1ede3151128c1f33c29a45f6fe06644))
- Keep the controlled preview copy outside the folder it copies (#990) ([4fb2e2fb6](https://github.com/extension-js/extension.js/commit/4fb2e2fb6a5f3dc74f402dce58ad05889b3bb2ba))
- Compile a module script on a runtime-opened page as ESM (#989) ([20428c462](https://github.com/extension-js/extension.js/commit/20428c46266d78ac6b4a4aa6e0777a0bbc83d0b6))
- Name an unpruned dist file and clear what the code audit found (#985) ([1bd95a428](https://github.com/extension-js/extension.js/commit/1bd95a4281b584bc24fff105b567f14de3f6cc86))
- Declare the Safari config keys in the public config types (#975) ([0c194e2dd](https://github.com/extension-js/extension.js/commit/0c194e2dd5c8c1e124fa84d67ac07959580af31d))
- Hold a Firefox dev session at starting until its RDP port is known (#972) ([ebfda7f0f](https://github.com/extension-js/extension.js/commit/ebfda7f0f45c37de6a0bbc4891a37f1bf7ce297e))
- Name changed files and indexed modules by one project-relative path (#971) ([4e405e9fc](https://github.com/extension-js/extension.js/commit/4e405e9fcf41b0b0ca625a32e3c9e6dbb189f0a1))
- Keep emulated Chromium reloads partial and write each content script anew (#969) ([6e336f0c4](https://github.com/extension-js/extension.js/commit/6e336f0c4a71f2eac70a3f5aceab936391a16228))
- Wait for Safari, name what blocks Settings, renew WebDriver (#964) ([d584469a3](https://github.com/extension-js/extension.js/commit/d584469a3e2da05be0b2c8b8f0f23b3c75e7f9ff))
- Open the starting URL in the Safari automation window, or say why not (#960) ([5408ad895](https://github.com/extension-js/extension.js/commit/5408ad8955b2abd4ecf5c0d562ac3ad1ea181fe8))
- Read the Xcode 26 team key so the Safari remedy lists a known team (#962) ([e9fe63a9f](https://github.com/extension-js/extension.js/commit/e9fe63a9fbb1592dc8a493d88b638e7e85cbfff0))
- Park every console level before the bridge connects and replay it in order (#961) ([f062d1810](https://github.com/extension-js/extension.js/commit/f062d18101d8fddd2191ff7e5a8679f30d5280c5))
- Note a folded sidebar key and hint at a missing default export (#958) ([d2160f5be](https://github.com/extension-js/extension.js/commit/d2160f5bee2ca331cec29dfdda0fdbcfa8e0d72c))
</details>

## 4.1.38 (October 31, 2026)

- **Emulated Chromium needs no flag**, `extension dev --browser=chromium-emulator` opens the emulated browser on its own now that the engine is public, and names the engine origin when it cannot be reached instead of opening a dead page
- **The wasm budget reads the surface that fetches the file**, a `.wasm` reached only by pages and workers gets the 32 MiB budget while one a content script or the service worker reaches keeps 1 MiB and still warns, and `perfBudgets.ignore` excuses any asset by its output path or a glob

## 4.1.37 (October 31, 2026)

- **Development-only pages and scripts**, a `player.dev.html` in `pages/` or a `bench.dev.ts` in `scripts/` runs in `extension dev` and never reaches a production build, no HTML, no chunk, no manifest entry
- **Extra files in the build with `include`**, map output paths to files or folders in `extension.config.js`, model weights or an exported tree outside the project included, layered per browser and per command
- **A MAIN-world content script leaves nothing on the page**, production builds stop publishing the extension's base URL and the cleanup global to the host page, and the dev browser now passes bot checks and keeps sign-in pop-ups responsive
- **WebAssembly runtimes get their own 32 MiB budget**, an on-device ML build with onnxruntime or ffmpeg ends "compiled" instead of a budget warning it could never act on, and `perfBudgets.wasm` caps it when you want to

<details>
<summary>Other changes (7)</summary>

- Refuse a folder of projects and name versions on the build line (#953) ([232b1c981](https://github.com/extension-js/extension.js/commit/232b1c98111ab5f33ab41ca9c2c27c52d98e2c6c))
- Keep dev content-script names stable and index worker chunks (#950) ([4f7af0f6c](https://github.com/extension-js/extension.js/commit/4f7af0f6cb43efbae1fe0f198e6e91478d278537))
- Let a Chromium MAIN-world bundle find its base without the bridge (#949) ([44a41ab5a](https://github.com/extension-js/extension.js/commit/44a41ab5afcdb4146a2604f9715a9e46d5da4646))
- Transliterate accented letters in the zip file name (#947) ([12f42d6d7](https://github.com/extension-js/extension.js/commit/12f42d6d76dc964c4e4bf7754db5d6a885655013))
- Keep a use_dynamic_url resource out of a second static WAR group (#946) ([24556bf13](https://github.com/extension-js/extension.js/commit/24556bf13779b9ce38e9dcbd276156618f1098c2))
- Keep a require() aliased to false out of the bundle (#939) ([4d6fab5bd](https://github.com/extension-js/extension.js/commit/4d6fab5bdc0987b908f63463b04e5f214f383523))
- Attach the extension's own CDP targets explicitly, no auto-attach (#938) ([ed2d765ec](https://github.com/extension-js/extension.js/commit/ed2d765ec03696d4f31246e6983288a03d4cb266))
</details>

## 4.1.36 (October 27, 2026)

- **"Ready" means the extension is running**, Chrome dev sessions print ready only once the extension connects, and name the stuck profile when it never does
- **A build never overwrites a live dev session**, `extension build` into the folder a running `extension dev` serves now stops before writing anything and points to `--out-dir`, so the browser you are working in keeps its files
- **Store warnings before you upload**, a production build flags `localhost` and other loopback origins left in the manifest, and an Edge build says when its embedded settings page will be clipped to 368px, with the one-line `edge:options_ui` fix

### Fixes

- Stop the tabs permission warning on tabs.create({url}) (#920) ([eeed54671](https://github.com/extension-js/extension.js/commit/eeed546718a95ceb9b24fd9d886612c438c9f4bf))

<details>
<summary>Other changes (13)</summary>

- Say an ad-hoc Safari build needs the toggle after each relaunch (#933) ([7b6bf7fca](https://github.com/extension-js/extension.js/commit/7b6bf7fca2c7c684ddedac53ea25c5af1bc221d9))
- Stamp the build mode on every dist and prune dev files from production ([76ee34e47](https://github.com/extension-js/extension.js/commit/76ee34e47a25eedbceec677617f629e0d50be78f))
- File a copied dependency script under its package in the AMO note (#930) ([1731540f2](https://github.com/extension-js/extension.js/commit/1731540f2c2e2cfe14fa354274a5b01d4658ace1))
- Keep a module service worker alive in development builds (#928) ([fc43bf189](https://github.com/extension-js/extension.js/commit/fc43bf189e4090759ac8bb623d1b5fb736211b84))
- Record why a Safari session has no WebDriver connection yet ([396a813de](https://github.com/extension-js/extension.js/commit/396a813dec1755cef0bd07710b8e959fe5597973))
- Stamp a UTF-8 byte order mark on every WebKit script asset ([b61c8705d](https://github.com/extension-js/extension.js/commit/b61c8705df99acb3e98cd9a7724594ab4466fd36))
- List every CLI browser target in the published browser type (#927) ([92d7ee73b](https://github.com/extension-js/extension.js/commit/92d7ee73bb40874eed14213a1faf8f05eb102945))
- Read the Safari signature off the built app and name a team Xcode lacks ([3f1776ae9](https://github.com/extension-js/extension.js/commit/3f1776ae9dfb774d13a53f44b47d7d8a0be79855))
- Open the Firefox welcome page behind a configured starting URL (#922) ([9c13f68fb](https://github.com/extension-js/extension.js/commit/9c13f68fb073600ead6b9ba328a6192bbf048728))
- Keep a property read ahead of its delete in production builds (#921) ([56356f60a](https://github.com/extension-js/extension.js/commit/56356f60ab56c6f3bba16d317ed6f3d82abaf4ec))
- Let a headed Chrome dev window play sound and drop webdriver (#919) ([553de755c](https://github.com/extension-js/extension.js/commit/553de755c1c360d9a03a42d3a6a4ebb027237320))
- Drop persistent on every Safari build and stop claiming a storage reset ([b806eef2b](https://github.com/extension-js/extension.js/commit/b806eef2b53a18c71f15140c2ae5f10b9dd49b5f))
- Keep module ids stable and write the AMO reviewer note for Firefox ([e89cd091b](https://github.com/extension-js/extension.js/commit/e89cd091b7489a4ff47ed6082e05dcb17d67cb11))
</details>

## 4.1.35 (October 22, 2026)

- **Build beside a running dev session**, `extension build --out-dir <path>` writes `<path>/<browser>` and leaves `dist/<browser>` to the dev server, so a test suite or store packaging never stops the window you are working in
- **Embedded options pages open every time**, a Chromium `options_ui` page that paints empty until its data arrives used to leave Chrome's options dialog closed; builds now give it a first layout, so the dialog opens and grows with the content
- **Your `web_accessible_resources` scope wins**, a resource you already list for a few sites stays on those sites even when a `scripts/` file references it, instead of being widened to every origin

### Fixes

- Fix commit hooks in worktrees and gitignore rule provenance (#902) ([9e0037287](https://github.com/extension-js/extension.js/commit/9e00372879d1c47f19880fb397e6625aa712d17f))
- Fix browser launch reports, dev server port holds and reconnects (#901) ([e1d736bed](https://github.com/extension-js/extension.js/commit/e1d736bed8629aa1bf1bb6ece89e3c93f6cad149))
- Fix dev session state, workspace installs and Windows renames (#900) ([05b6299ff](https://github.com/extension-js/extension.js/commit/05b6299ffec3214d303ce97dba2762ef2d307b05))
- Fix asset rules, host matching, polyfill and web resources (#899) ([785bde177](https://github.com/extension-js/extension.js/commit/785bde1779d5f1ad62e311b1d9613d65f22aec91))
- Fix runtime file tracing, page scripts and dev root lookup (#898) ([2ece71246](https://github.com/extension-js/extension.js/commit/2ece71246ab3e9aee6254028b1a64615c9d11ed3))
- Fix CSS, resolve and manifest field handling in builds (#897) ([1aa9a47eb](https://github.com/extension-js/extension.js/commit/1aa9a47ebfe7f7a06fe2fd92815fa0109af28bb1))

<details>
<summary>Other changes (9)</summary>

- Name activeTab grants and resolve jsconfig path aliases (#904) ([182a83d11](https://github.com/extension-js/extension.js/commit/182a83d113060726523f7fc18a62c25d64529a7d))
- Retry the browser launch on the next compile after it fails (#896) ([402fd0537](https://github.com/extension-js/extension.js/commit/402fd0537cf51da6b4e6c42a30b2e5e46a6cd077))
- Load the fallback config copy beside its source (#895) ([3f3ca7860](https://github.com/extension-js/extension.js/commit/3f3ca786062087e5837092f346231bac6038e28e))
- Honor a leading --output and report failed act and old Node runs (#892) ([f75cf5e80](https://github.com/extension-js/extension.js/commit/f75cf5e80c10eecd2daf8f41b8525386c0b23eda))
- Ask for a project name on create and report the dependency install (#891) ([1384bc857](https://github.com/extension-js/extension.js/commit/1384bc857597ce3d8720c9fff6509934730c24df))
- Name the command and code on every failed run in telemetry (#890) ([c8a4282b2](https://github.com/extension-js/extension.js/commit/c8a4282b2a838c4d87c039b1bd98f89343cd3363))
- Re-read the dev content-script registry when a stub finds none (#884) ([e75e65232](https://github.com/extension-js/extension.js/commit/e75e65232ddbb936146335bc99138b0a165079a9))
- Rebuild only for files the build knows and refresh pages it owns (#879) ([8450c202a](https://github.com/extension-js/extension.js/commit/8450c202ada804fd8a7dfe41ca9085c02025e6fc))
- Cache previewed archives and name a refused share link (#878) ([e6044ff29](https://github.com/extension-js/extension.js/commit/e6044ff29ec4bc8238958b67d1d83ea9535d28ce))
</details>

## 4.1.34 (October 19, 2026)

- **Sidebar scaffolds name their page**, the greeting a fresh `extension create` sidebar logs now says it is the sidebar page, so a busy console reads at a glance

### Features

- Enable a Safari extension and read its UI through Accessibility (#874) ([48030be45](https://github.com/extension-js/extension.js/commit/48030be450537dc01fd1ce78f6ef5947eefa2754))

### Fixes

- Stop asking for tabs when host permissions already grant every site (#857) ([482293d0c](https://github.com/extension-js/extension.js/commit/482293d0c60aaa3fdfd1fb23238ada9e8626ac85))
- Stop managed Firefox self-updates and name the template source (#841) ([895b2efa5](https://github.com/extension-js/extension.js/commit/895b2efa53ce7024c09aa2f43cd715ee73accf51))
- Restore url override tabs after a dev extension reload (#839) ([9597c94e1](https://github.com/extension-js/extension.js/commit/9597c94e1d4565094180c3e3a9f46cb5f99d15af))

<details>
<summary>Other changes (20)</summary>

- Keep the Safari API warning quiet behind a feature check (#875) ([54f554a57](https://github.com/extension-js/extension.js/commit/54f554a578653d5c6d96a886debbccdedc20b21e))
- Find the system Edge on Windows and name the overrides when it is missed (#873) ([5f01e93dd](https://github.com/extension-js/extension.js/commit/5f01e93dda5c562d7c46f78321d44984ed567505))
- Accept publish share links up to a year and let the server set the default (#871) ([e01a1666d](https://github.com/extension-js/extension.js/commit/e01a1666d75792fb6b433f22f32da362526e2b42))
- Reach production Firefox pages through relays and the debugger (#866) ([e536a6cc7](https://github.com/extension-js/extension.js/commit/e536a6cc75274ed3f59675e78b772bbd9e3dd8c9))
- Name the compile error in doctor instead of calling the session launching (#870) ([8381a382f](https://github.com/extension-js/extension.js/commit/8381a382f5063bd3c412efd438aef89bbe51eef6))
- Write a failed compiler's error as plain text into ready.json errors (#869) ([12cd33298](https://github.com/extension-js/extension.js/commit/12cd332989e67abc9f63b83ab447a7c70f840d92))
- Let a Firefox start session connect and wake its control producer (#865) ([eff75668c](https://github.com/extension-js/extension.js/commit/eff75668c7a21f70b8fdba3a8f8df469bb535c62))
- Replay MV2 browser_action and page_action clicks in open action (#868) ([2f07dce20](https://github.com/extension-js/extension.js/commit/2f07dce205a2a7afb5cd138daf49ea6a9c091279))
- Stamp each reload dev applies after a compile into ready.json (#867) ([1bd92fa7b](https://github.com/extension-js/extension.js/commit/1bd92fa7b0910809028112779d70a30fedad817c))
- Reuse an unchanged Safari build and say when Safari resets storage (#864) ([857fc090e](https://github.com/extension-js/extension.js/commit/857fc090e28572ffaa52a460f5e8f88f6c1953de))
- Open the starting URL only after the extension is installed (#863) ([b8c277d7d](https://github.com/extension-js/extension.js/commit/b8c277d7d80abd5c7cf7dcf0b5447902d6f9d126))
- Drop the Firefox add-on manifest cache before every launch (#862) ([9b3d9da18](https://github.com/extension-js/extension.js/commit/9b3d9da18da5f90d556211a87ebab163c67e21ec))
- Let start and preview open the control channel on a production run (#858) ([b95230444](https://github.com/extension-js/extension.js/commit/b95230444c0cb1a42d29d46920e9210310e26c6c))
- Await a page eval in the tab and stop calling every failure a lost tab (#861) ([47a828eae](https://github.com/extension-js/extension.js/commit/47a828eae299da768f1b731c15d0d3e8216fa9f2))
- Reload the extension when a compile renames a bundle its manifest names (#859) ([7941aed1b](https://github.com/extension-js/extension.js/commit/7941aed1b3ad43b5cc87f0a7b324ad6712e2480e))
- Wake a suspended Firefox event page before refusing a control verb (#860) ([0f9ed7686](https://github.com/extension-js/extension.js/commit/0f9ed7686babfa2a8e240b8fdc0b45fc043adf9d))
- Accept an exact canary pin and drop the session folder notice (#843) ([418cd395c](https://github.com/extension-js/extension.js/commit/418cd395c4380ea38558bbcd7af55c7a60ddc04d))
- Bound the Windows pid probe that stalls doctor and its spec (#842) ([3762abe05](https://github.com/extension-js/extension.js/commit/3762abe050b785258693de26db0bfc0177986454))
- Confirm the browser loaded the extension in start and preview (#840) ([2a99be90f](https://github.com/extension-js/extension.js/commit/2a99be90fd74c68b6f6e8038a3aedf4fdcbd29ae))
- Refuse a missing options page and keep dev noise out of tools (#838) ([7cebaaf33](https://github.com/extension-js/extension.js/commit/7cebaaf3306852f30470312f4355a9260320ed8a))
</details>

## 4.1.33 (October 8, 2026)

- **Safari dev runs leave your Safari alone**, the app a run opens stays in the background and is the only one quit on stop. Safari guide: https://extension.js.org/docs/browsers/safari
- **Sidebar starters read the page**, every `extension create` sidebar template now asks the open tab for its title through a ready-made message channel, so a panel that follows the page starts from working code

<details>
<summary>Other changes (1)</summary>

- Point the Safari remote automation hint at Settings > Developer (#836) ([62e993305](https://github.com/extension-js/extension.js/commit/62e993305e3fac69a0641d228e6dff0b56db09d3))
</details>

## 4.1.32 (October 7, 2026)

<details>
<summary>Other changes (37)</summary>

- Escape each bundled file request in the stylesheet module (#828) ([8f6f55bd3](https://github.com/extension-js/extension.js/commit/8f6f55bd37cacb015591944ef974ac3c4b6db8fa))
- Code CDP launch failures with the four debug protocol codes (#825) ([ff24e8648](https://github.com/extension-js/extension.js/commit/ff24e8648a57db8ee3533c6b79af1ace6d1ead6f))
- Carry each compile diagnostic with its code on the failure frame (#826) ([0387fe978](https://github.com/extension-js/extension.js/commit/0387fe978206886ddf5c2d560b252f24e4c31756))
- Report manifest file errors beside a module error (#827) ([c1afd8b80](https://github.com/extension-js/extension.js/commit/c1afd8b80a85814330e7e526e0158025d37f91cf))
- Keep machine stdout clean and one dev session per browser (#824) ([2e8386c50](https://github.com/extension-js/extension.js/commit/2e8386c50ca3491f82af9c4be8a5e11e05806d58))
- Drop a content_scripts entry left without js or css by a prefix (#822) ([7eca6c463](https://github.com/extension-js/extension.js/commit/7eca6c463472ae6e3ff4ac2e95cf511ab410435b))
- One shutdown row, one first compile and human lines off JSON stdout (#820) ([c64bfc823](https://github.com/extension-js/extension.js/commit/c64bfc823236a7215e0ad06b17f2191fee0fe1d5))
- Stamp a safaridriver session into ready.json for Safari dev (#823) ([749a79b05](https://github.com/extension-js/extension.js/commit/749a79b05bac99a1ef3a091f43b0a8ec5c532fd8))
- Ship a sibling web resource once and code the carried-on warnings (#819) ([da259cfa0](https://github.com/extension-js/extension.js/commit/da259cfa0bf37f597507bdc109ef11de66dc389d))
- Drop the store submission pitch from the scaffolded STORE.md (#791) ([0819894c7](https://github.com/extension-js/extension.js/commit/0819894c735cea29aa57af890f671d03a1e05951))
- Raise the engine's Vue pins to 3.5.43 past the server-renderer advisory (#818) ([99cabbe9f](https://github.com/extension-js/extension.js/commit/99cabbe9f964834db099e743f5bb312de4c04979))
- Send debug lines to stderr when stdout carries JSON (#817) ([372433116](https://github.com/extension-js/extension.js/commit/372433116ef5aefe7326a2cc66496da00b3938e2))
- Hold start on starting until the probe passes, watch every locale (#816) ([4f0775d60](https://github.com/extension-js/extension.js/commit/4f0775d60df431efc607327ef486f7f196ca4546))
- Scope web accessible assets and refuse a second dev session (#815) ([58f1694ba](https://github.com/extension-js/extension.js/commit/58f1694bab708074cd5b9dacbb251d33863aaeba))
- Pin Corepack on install and keep a JSON build stdout to one frame (#809) ([7e122d3fd](https://github.com/extension-js/extension.js/commit/7e122d3fd8f38e70f7dd4bf830bdd1cea0933c60))
- Keep a dev session honest about its end, files and siblings (#814) ([39d446a26](https://github.com/extension-js/extension.js/commit/39d446a26dfe4d964416d67ab95d0c32ca21e0de))
- Carry launcher and interrupt codes to the stream, retire dead ones (#812) ([ac89ed211](https://github.com/extension-js/extension.js/commit/ac89ed211f5f6960ecd6b54d4d725dbe0d6c94df))
- Ship one copy of every asset and lift every sheet of a script (#811) ([17ad2d472](https://github.com/extension-js/extension.js/commit/17ad2d472d0d21c9702d8a57f4d58ef02dba4c6c))
- Keep a document_start isolated content script static in dev (#810) ([db9deaf03](https://github.com/extension-js/extension.js/commit/db9deaf0329bf6bcc01826a2caf5f505784ab29b))
- Keep unreferenced scripts/ files and drop the per-build warning (#808) ([f5908e066](https://github.com/extension-js/extension.js/commit/f5908e0668f31289af22b3a2f57d5fdb157dcb0a))
- Fail on any missing icon path and skip a locale with no messages (#807) ([03c389274](https://github.com/extension-js/extension.js/commit/03c38927445c58440caad60c347d13243d77f43a))
- Give the config hooks the target browser, mode and command (#805) ([979e7ce9b](https://github.com/extension-js/extension.js/commit/979e7ce9be2cbf0eb1c5cf9509cbf7f593955c79))
- Ask PostHog for no location on every CLI telemetry event (#804) ([9e04de574](https://github.com/extension-js/extension.js/commit/9e04de5745f46e01963b3ca12d4e1802ed595b37))
- Compile workspace siblings and warn on a constant nothing defines (#803) ([433cbe709](https://github.com/extension-js/extension.js/commit/433cbe709f7ada0bf1d1a0f9106c74118c6e2b7b))
- Fail asset namespace reads and compile pages the manifest lists (#802) ([42bf571af](https://github.com/extension-js/extension.js/commit/42bf571afef3164566a8bc868ff860af086458c7))
- Name each stylesheet file once and point emitted sheets at root (#801) ([135ca6300](https://github.com/extension-js/extension.js/commit/135ca6300c58abd9c9fc2246266a93908917f26e))
- Wire seven error codes and mark the ones no source emits (#798) ([b67f3f7cb](https://github.com/extension-js/extension.js/commit/b67f3f7cb591049e3120b50de135dda55849a392))
- Keep a dev session's dist to what its project and compile produce (#797) ([cac3d9c57](https://github.com/extension-js/extension.js/commit/cac3d9c5745adc09b67f36aab810aef36f3387f6))
- Name the install default and send Corepack to a pinned registry (#795) ([f5f89ae42](https://github.com/extension-js/extension.js/commit/f5f89ae42f6a04766d6b00ba8a8bc48386c51a0b))
- Keep build warning lines apart and shorten the _locales paths (#794) ([e710445b9](https://github.com/extension-js/extension.js/commit/e710445b90ff0dbf88b9c61c4919553466f9dd66))
- Ship no file for a key Safari drops and name store check keys (#793) ([b2198e33c](https://github.com/extension-js/extension.js/commit/b2198e33c0c3a890e7e1618544eaa88e2f7e58f6))
- Trim what a production build exposes and report its true size (#792) ([ef07204f4](https://github.com/extension-js/extension.js/commit/ef07204f4eb47dbabca9a95dbf31781337efd944))
- Read the pinned Gecko binary's version for the preview card (#790) ([84f8d4d5e](https://github.com/extension-js/extension.js/commit/84f8d4d5e6e9c026b5d22d0b5ead62dc3ed5569e))
- Make Firefox eval answer large results, statements and CSP pages (#788) ([af9e5d6d3](https://github.com/extension-js/extension.js/commit/af9e5d6d3a7486658e57833c089d7c943a5a7551))
- Refuse to launch a Gecko browser on its own profile (#787) ([52e602c75](https://github.com/extension-js/extension.js/commit/52e602c751301fabc309d8064cf8f53399c489eb))
- Let only the page entry accept a hot update so child edits render (#786) ([158c097fb](https://github.com/extension-js/extension.js/commit/158c097fb55a57cc2f12ea5d19a809fc26e24459))
- Run nightly dev smokes under Xvfb and require a loaded extension (#784) ([6995f4d49](https://github.com/extension-js/extension.js/commit/6995f4d498fcb492c8dde94ca23d17d1dd4f7330))
</details>

## 4.1.31 (October 4, 2026)

- **One sidebar or toolbar key builds for every browser.** Declare the Chrome side panel and Firefox gets a working sidebar, declare the Firefox sidebar and Chrome and Edge get the side panel, and the Firefox Manifest V2 recipe gets its toolbar button back. The build translates `side_panel`, `sidebar_action` and `action` to the key each browser reads and says so in one line.
- **Zip archives moved, so check your CI paths.** `extension build --zip` writes beside the browser folder as `dist/<name>-<version>-<browser>.zip` instead of inside `dist/<browser>/`. `--zip-filename=release` writes `dist/release-chrome.zip`, and adding `--zip-source` writes one `dist/release-source.zip` beside it, so two browsers built with the same name never write over each other.
- **The dev server answers only the hosts it knows.** A request under another name, like a Docker service, a tunnel or a `.local` address, gets a 403 that names the fix: `extension dev --allowed-hosts web,.ngrok.app`, or `commands.dev.allowedHosts` in the config.
- **Dev says what it really loaded.** A changed `.env` restarts the session with the new value and an edited `extension.config.js` asks for a restart instead of printing success. A browser that never started or quit early marks `ready.json` as an error and `--wait` exits non-zero. `extension dev <github url>` builds only a folder it downloaded itself and leaves a same-named folder of yours untouched.

### Features

- Add configResolved, a folders key, define typings and ?raw (#671) ([9e9b43b9f](https://github.com/extension-js/extension.js/commit/9e9b43b9f7990a02de6524a2d1382fcfe4836ca1))
- Add a define option, a manifest entry and whole locale trees (#665) ([f8966b2e2](https://github.com/extension-js/extension.js/commit/f8966b2e210994a01a59f7a42bed5e68e94f4c39))

### Fixes

- Resolve the Sass and Less loaders to absolute paths (#770) ([9451400b5](https://github.com/extension-js/extension.js/commit/9451400b5f178cbe27f0fb090a15c45151427297))
- Resolve a remote source to a tree this tool actually fetched (#759) ([11a99f545](https://github.com/extension-js/extension.js/commit/11a99f54518e154d34a7eed9abf29ada9d5677a9))
- Stop shipping dev reload scaffolding and duplicate bundles (#755) ([fd29e7077](https://github.com/extension-js/extension.js/commit/fd29e7077669a864259ee18456450032ee762cb3))
- Resolve locales per browser and accept _locales inside public (#729) ([eb7540873](https://github.com/extension-js/extension.js/commit/eb7540873aaca993fb72d25cc09d566397985c16))
- Stop telemetry from swallowing crashes and reprinting the notice (#723) ([e45a8b734](https://github.com/extension-js/extension.js/commit/e45a8b734afd8e4311414e6789168273d6f9154e))
- Stop the dev log relay from posing as the extension's devtools port (#720) ([4363bc925](https://github.com/extension-js/extension.js/commit/4363bc925d445ac1a3f117dfa059f740dbc49a68))
- Guard cache groups and runtimeChunk, background.page is a page (#704) ([d4fe9f6a2](https://github.com/extension-js/extension.js/commit/d4fe9f6a2d13942af9e5c73e84cb7389e72c96c7))
- Sweep only staging dirs whose owning build is gone (#681) ([2454a9afa](https://github.com/extension-js/extension.js/commit/2454a9afa4c4c3aa5d55d4adc10c86d55dad27bf))
- Resolve root-owned web accessible resources at their root path (#666) ([f556fd007](https://github.com/extension-js/extension.js/commit/f556fd0075fad6a9dda4fb3eef46e39f13b53d10))
- Fix the companion scan, unpacked preview and permission warnings (#664) ([dab685f9d](https://github.com/extension-js/extension.js/commit/dab685f9df53e5709645b50495cbc5dd4b25c558))
- Fix CSS module, JSON, extra entry and Vue loader defaults (#663) ([33064f0fb](https://github.com/extension-js/extension.js/commit/33064f0fb1eec70f5d426404137d720548ff8071))

<details>
<summary>Other changes (73)</summary>

- Stamp a silent pin on the contract and bound create fetches (#778) ([3a204a144](https://github.com/extension-js/extension.js/commit/3a204a1442bf201f861a1034116962c3efdd24c1))
- Keep thrown values out of the emulator file index error body (#777) ([2d7f7d67e](https://github.com/extension-js/extension.js/commit/2d7f7d67e4c53374870ea2805ffdd561c3c7a634))
- Bound version probes and align remote and override failures (#776) ([97f6cfca7](https://github.com/extension-js/extension.js/commit/97f6cfca795c7cbc0802417eb61df9edb5a801c6))
- Give launch, remote archive and startup failures one coded frame (#775) ([03b1680ff](https://github.com/extension-js/extension.js/commit/03b1680ffed12282e4aa943ef6f67fd18df4653b))
- Refuse a non-ZIP template URL, frame a preview launch failure (#773) ([7c038f977](https://github.com/extension-js/extension.js/commit/7c038f9773ca86d065cd5d11b7d45787348a331a))
- Stamp a browser that never spawned on the ready contract (#771) ([9cb3da42a](https://github.com/extension-js/extension.js/commit/9cb3da42ae27241b13088cafdbc987b43e75c7b6))
- Verify managed installs, withhold ready once the browser is gone (#767) ([7b648717a](https://github.com/extension-js/extension.js/commit/7b648717a7f3bb5b8e8a4e1a0a0b629d0cdee355))
- Keep raw imports, typeless configs, PostCSS order and asset types (#768) ([0055752e8](https://github.com/extension-js/extension.js/commit/0055752e8b385f606bf6bfe20868d87b4d1e30d6))
- Scaffold what the user asked for and name why a create refused (#756) ([51e5fc8ce](https://github.com/extension-js/extension.js/commit/51e5fc8ce54b69c09bab22481fc3da370f557c63))
- Handle a dead CDP pipe instead of reporting a dev server fault (#754) ([bc9b4b15a](https://github.com/extension-js/extension.js/commit/bc9b4b15aa0a57884fc49861066e71ccc52633a8))
- Refuse a managed binary an interrupted download left behind (#753) ([40e31d7f1](https://github.com/extension-js/extension.js/commit/40e31d7f13b69177f3e3783c31961b9aef5a2b36))
- Trust the install over the folder label, and name the collision (#751) ([f279e5fd3](https://github.com/extension-js/extension.js/commit/f279e5fd30d36e627d4bd7d8cfac9ca4475f6b6a))
- Reach an idled Firefox event page over the protocol (#750) ([81de79724](https://github.com/extension-js/extension.js/commit/81de79724cb3c38708c74d9162b72993c7ebf23b))
- Evaluate a config where it lives instead of a temp copy (#749) ([d78394685](https://github.com/extension-js/extension.js/commit/d78394685301bf654c8691fcd819db1e4fc8e5c7))
- Say what a --wait failure was instead of printing a stack trace (#747) ([cc074f896](https://github.com/extension-js/extension.js/commit/cc074f8965b9bd5266e9ab5c11dcbba9da63342d))
- Make a requested zip exist or fail the build (#748) ([d494fc6e1](https://github.com/extension-js/extension.js/commit/d494fc6e1a2bf63758d2c721a4d7973749070728))
- Point a built page at the public files it actually ships (#746) ([1258a32f8](https://github.com/extension-js/extension.js/commit/1258a32f82dcde31d42ea355530383c36f38b15f))
- Say what a preview run resolved on every output path (#745) ([ddb5010ef](https://github.com/extension-js/extension.js/commit/ddb5010efbc0fbae5182033cad050b288135d6ec))
- Refuse a preview the browser will not load (#744) ([5bb6e5812](https://github.com/extension-js/extension.js/commit/5bb6e58129be23430d69cf626e728fd153e0a058))
- Name the dev server, session and port refusals the table promised (#741) ([f567c630b](https://github.com/extension-js/extension.js/commit/f567c630bffec05350dfb540b866091a5517b5cd))
- Give a headless session a page and name the browser it launched (#740) ([e36e8da74](https://github.com/extension-js/extension.js/commit/e36e8da7405a83b9d72eacef580bd98a9f845991))
- Evaluate a CSP-locked Gecko extension document over the protocol (#739) ([6efc0f9cf](https://github.com/extension-js/extension.js/commit/6efc0f9cf27ebf5df4c251330f881744536f0155))
- Serve the template catalog locally in the required gates (#735) ([157142f92](https://github.com/extension-js/extension.js/commit/157142f929ac9ef265f58d1d9672f2d3b94a0c7d))
- Name the project and manifest refusals the error table promised (#737) ([b649293bf](https://github.com/extension-js/extension.js/commit/b649293bf9703d08bd0fc736f99868b51fcd1452))
- Keep a runtime-registered MAIN world script out of the dev runtime (#734) ([481cf2dd0](https://github.com/extension-js/extension.js/commit/481cf2dd01e33f28f3185f9e7381ac926afbf036))
- Compile node_modules sources and .cts, merge loader options (#733) ([e41d5fe5a](https://github.com/extension-js/extension.js/commit/e41d5fe5abd484782d2b98e501117719daa3011f))
- Read every PostCSS config spelling and URL() as url() (#731) ([7eea55388](https://github.com/extension-js/extension.js/commit/7eea55388670de932e75ec657fa44fdecae4d81a))
- Confirm a full reload only when the worker acks it (#730) ([7f916c144](https://github.com/extension-js/extension.js/commit/7f916c144d28c02839147f62f4d39aa426df7989))
- Keep dev permissions Safari-safe and drop a dead management grant (#732) ([9ec741051](https://github.com/extension-js/extension.js/commit/9ec741051d02774f465c28b2206148916e8c4edd))
- Normalize MV2-spelled keys that an MV3 build silently drops (#728) ([7ebb90a3a](https://github.com/extension-js/extension.js/commit/7ebb90a3a656768a3fc86cfd5e72d4aba29bf6d2))
- Stamp the control port bind failure into the ready contract (#727) ([6939588a8](https://github.com/extension-js/extension.js/commit/6939588a8d55ff08539ec8a1a1dff247c9c05252))
- Refuse create failures with one frame and a clean directory (#725) ([2ccf785ad](https://github.com/extension-js/extension.js/commit/2ccf785ad915fdc4b158feef26751f29084c36a7))
- Decide doctor checks on live evidence and name the session (#726) ([8ac782844](https://github.com/extension-js/extension.js/commit/8ac782844d391e77ef4a0ded5a083660f107ee1e))
- Fail a crashed dev session, cap its event log, scope its stamps (#724) ([d6be17a6b](https://github.com/extension-js/extension.js/commit/d6be17a6b71ca6b86ceff78f5d44d9a4901ee349))
- Confirm reload delivery and report a control port that cannot bind (#721) ([f969b8e57](https://github.com/extension-js/extension.js/commit/f969b8e575ca10bbff906732181bccfa43c7fb76))
- Refuse the open gesture only on Chromium, not every Gecko fork (#719) ([f4810c0a2](https://github.com/extension-js/extension.js/commit/f4810c0a23e67568d77c52077d3b5a2eae658c76))
- Adopt a project root only when it owns the manifest (#712) ([57996cdb0](https://github.com/extension-js/extension.js/commit/57996cdb0457be4adad4f84058a72d7085499e39))
- Scope the session ignore file and drop a dead preview option (#711) ([1e04a461a](https://github.com/extension-js/extension.js/commit/1e04a461ab729884fda99cae27a6b4126fb872fa))
- Route unsolicited RDP packets apart and close the client on exit (#710) ([0c782db46](https://github.com/extension-js/extension.js/commit/0c782db461308b0d65966edba70777acbbc59c66))
- Make dev content script registrations shrink, heal and stamp CSS (#709) ([fd5c9c066](https://github.com/extension-js/extension.js/commit/fd5c9c06669009bc62bd77c67a77484027a1f563))
- Honor nested gitignore rules in the source zip on Windows (#708) ([a6ace9409](https://github.com/extension-js/extension.js/commit/a6ace94095d147a9d3ce9715a3675112d6216b55))
- Strip types before Svelte compiles a .svelte.ts rune module (#706) ([3c0c90747](https://github.com/extension-js/extension.js/commit/3c0c907472862754f66536fddcd7e31496750f97))
- Give the Safari build the same config layers and gates as dev (#705) ([a9bc73af8](https://github.com/extension-js/extension.js/commit/a9bc73af8f9537732aa4209e2a673dbfdb75ccf3))
- Warn when a build uses the browser global without the polyfill (#703) ([4c965a588](https://github.com/extension-js/extension.js/commit/4c965a5882c1a6fb5ee319e8e9cd120ce23909ec))
- Report ring overflow once, fail commands when the executor leaves (#701) ([d0362772a](https://github.com/extension-js/extension.js/commit/d0362772adb3cc51ac6b4d86d1a11eb8eac71142))
- Never adopt a companion manifest as the project's own (#700) ([73d22701b](https://github.com/extension-js/extension.js/commit/73d22701bd88d35141a89b98838839a230814ac7))
- Record the Firefox store check outcome and say when it failed (#699) ([f83f132ca](https://github.com/extension-js/extension.js/commit/f83f132cace0334f2cc642f1155444889025bf97))
- Refuse unknown log filters and report dropped log events (#698) ([0c6e0aa8b](https://github.com/extension-js/extension.js/commit/0c6e0aa8b0d45b12e08eaefcc51614fe59e174fa))
- Budget every surface the build emits, shared chunk included (#697) ([58becb4b4](https://github.com/extension-js/extension.js/commit/58becb4b467f7c56c211b7e5a8d552e5ef107665))
- Declare every asset import once with scss, less, raw and url (#696) ([2e2b3c6a9](https://github.com/extension-js/extension.js/commit/2e2b3c6a9631f156996e1ea96fe4dd39e0a9dc74))
- Make publish refuse a reply without a link and code its refusals (#695) ([d9bc703c3](https://github.com/extension-js/extension.js/commit/d9bc703c39ded50138ea5448b76016c0c508c97d))
- Keep install JSON output clean and emit the declared codes (#694) ([1f7f1dc55](https://github.com/extension-js/extension.js/commit/1f7f1dc55dca401ae45c079243c0873757e1d621))
- Watch the configured special folders with the scan's own rules (#693) ([14ca0c67b](https://github.com/extension-js/extension.js/commit/14ca0c67b63aebdc3baefa09f68549c801e74a0a))
- Compile Solid JSX in plain js and ts files through babel (#692) ([9e9ca24e2](https://github.com/extension-js/extension.js/commit/9e9ca24e2633a0d737bc491674bd4653f355e996))
- Keep the shared control token mirror from naming another browser (#691) ([a94df23cf](https://github.com/extension-js/extension.js/commit/a94df23cf7092c108a5eb2ba887670072bbdf445))
- Frame build refusals as JSON and validate numeric act flags (#690) ([e268da772](https://github.com/extension-js/extension.js/commit/e268da7727f7853f3acd6361c2447007075cc0ab))
- Name why the browser quit when a preview or dev session loses it (#689) ([c16fff268](https://github.com/extension-js/extension.js/commit/c16fff268b196a38c4a0911628833b786d6aefbe))
- Name the field for folder icon refs and mistyped manifest values (#688) ([95f3a6d41](https://github.com/extension-js/extension.js/commit/95f3a6d412e6ef26fb435b0a4738ec41acef183d))
- Detect Chromium profile locks and keep user profiles intact (#687) ([19df348a3](https://github.com/extension-js/extension.js/commit/19df348a3081b727021ce1c66545d793a840b40e))
- Treat build receipts as no session and report unread peers (#686) ([24de2d7e1](https://github.com/extension-js/extension.js/commit/24de2d7e1bdfcf82fcb5cc89f4706433f24abdfc))
- Escape env values for the JSON and HTML assets they land in (#683) ([eba55af67](https://github.com/extension-js/extension.js/commit/eba55af67f74a7ab760f9e79cf80c6d4ff678695))
- Replay script injections only into the tab page they targeted (#680) ([bd7a80e9a](https://github.com/extension-js/extension.js/commit/bd7a80e9a9a268ccb8a3c87c8e5719e39545063b))
- Drop the bare registerCleanup global and count reinjects (#679) ([130188b17](https://github.com/extension-js/extension.js/commit/130188b174ed479b97f24ac70fce5e95a5b5f155))
- Keep env templates tracked and print create failures once (#678) ([d9690d412](https://github.com/extension-js/extension.js/commit/d9690d412292b43ad05025327ebdb153375f04db))
- Keep the ready contract alive across a dev restart (#677) ([02cfacead](https://github.com/extension-js/extension.js/commit/02cfaceadde87b59dd73ec5956bde96b70463ed4))
- Keep build output out of the source zip and name it from dist (#676) ([df97b2745](https://github.com/extension-js/extension.js/commit/df97b274549729dbef1cdb5c36e0b8e60314a398))
- Find the config the managed-dependency guard scans (#675) ([6f91e63bc](https://github.com/extension-js/extension.js/commit/6f91e63bce9f42eeb3e83d75007e8e8a36fb9cab))
- Preview a build archive where it landed, with no build advice (#674) ([7d673e081](https://github.com/extension-js/extension.js/commit/7d673e081c97aec8c86444123716ec388b238f25))
- Compile MAIN world content scripts apart from the HMR runtime (#673) ([087ad6ced](https://github.com/extension-js/extension.js/commit/087ad6cedb47c75611695e927e0524e1c84c9172))
- Compile Solid, refuse Vue 2, check Rspack peers, add fallbacks (#672) ([f8cd06f43](https://github.com/extension-js/extension.js/commit/f8cd06f43e792e97b267002ad3637660e1c68c0c))
- Keep the refresh runtime and DOM patches out of content scripts (#670) ([07c3f5851](https://github.com/extension-js/extension.js/commit/07c3f58514cdf582e49056fc7c8e107b797bccbc))
- Ship files named only in code and keep nested manifests quiet (#668) ([081c9a145](https://github.com/extension-js/extension.js/commit/081c9a145246eb9f5150de6ef9b199a712138004))
- Serve manifest pages and icons from the project public folder (#662) ([dbc7db2e5](https://github.com/extension-js/extension.js/commit/dbc7db2e577b8ee0dc558badaa892e7aaa727c7b))
</details>

## 4.1.30 (September 30, 2026)

<details>
<summary>Other changes (10)</summary>

- Trim the Yandex launch path and spec the companion start pages (#653) ([8143b84d](https://github.com/extension-js/extension.js/commit/8143b84d990a50225a94ea6532acfa1e32c423e1))
- Show the welcome page on Yandex by loading the companion over CDP (#652) ([ee6be5e3](https://github.com/extension-js/extension.js/commit/ee6be5e395ba2d10cf19fea84035887633d7bc48))
- Derive the companion id from its load path on every Chromium (#651) ([d9372ba9](https://github.com/extension-js/extension.js/commit/d9372ba99b540df6c801d516e797e0d1f73ac63b))
- Show the welcome page on browsers that start on their own page (#649) ([51503de7](https://github.com/extension-js/extension.js/commit/51503de77ca4335a91d644d47048bade6bdd0bd1))
- Name a closed surface on Chromium and let reload resolve its tab (#646) ([91081978](https://github.com/extension-js/extension.js/commit/9108197827d5984c2acb208ce5a208a32ca96a65))
- Name the browser exit when act verbs find no service worker (#645) ([93109099](https://github.com/extension-js/extension.js/commit/93109099567ff239d07c19259056c556a5c4a9b4))
- Name a missing tab and a refused url on every act verb (#644) ([22c85af2](https://github.com/extension-js/extension.js/commit/22c85af2255992504eadc820d50d4f6579ab789f))
- Name the rule when Firefox refuses a url from the navigate verb (#643) ([3caa57eb](https://github.com/extension-js/extension.js/commit/3caa57eb74a5677be6989996a35835e97870a9de))
- Settle a promise before a surface replies to an eval (#642) ([0aea1b6a](https://github.com/extension-js/extension.js/commit/0aea1b6a2f7726ed46c723d04566a1a3c85c5938))
- Keep a fork's own onboarding off the extension and out of Opera (#641) ([81b428aa](https://github.com/extension-js/extension.js/commit/81b428aa0f1c10ed0f950370cb496cdd547b572f))
</details>

## 4.1.29 (September 25, 2026)

### Features

- Add a browser identity lane and name a missing Chromium fork (#636) ([39117661](https://github.com/extension-js/extension.js/commit/39117661118cbde51f819b04ded7cd704d8bf285))
- Add a navigate verb that points a tab at a url without eval (#634) ([25337545](https://github.com/extension-js/extension.js/commit/25337545a1f01591f3c75ee523dd0454f3d551c4))

<details>
<summary>Other changes (4)</summary>

- Keep a Firefox pre-release marker on the dev card (#638) ([7d66b6c9](https://github.com/extension-js/extension.js/commit/7d66b6c9a58a4ed0b73a1ab88e6c9c7940bf58a1))
- Keep every Vue style block in the built sheet (#637) ([9f919a2e](https://github.com/extension-js/extension.js/commit/9f919a2e9f803e9c780401a4441a6ae2fa865f80))
- Launch Brave, Opera, Vivaldi and Yandex from their own binary (#635) ([80573865](https://github.com/extension-js/extension.js/commit/80573865d35f5602946bf0476718fbc88ed9dc98))
- Silence Zen and Floorp first-run screens on a fresh dev profile (#633) ([02d1a639](https://github.com/extension-js/extension.js/commit/02d1a639196e6fc30706f013db10d1224005237c))
</details>

## 4.1.28 (September 23, 2026)

<details>
<summary>Other changes (1)</summary>

- Name a gecko background edit after the manifest it emits (#627) ([7d029ed7](https://github.com/extension-js/extension.js/commit/7d029ed79d1cf3dc02812c82317235b512793637))
</details>

## 4.1.27 (September 22, 2026)

<details>
<summary>Other changes (5)</summary>

- Report a vanished manifest once instead of every consequence (#626) ([1ced0d5c](https://github.com/extension-js/extension.js/commit/1ced0d5c3efb50a6dab4764e5d7e5fdaa202c402))
- Drain gecko browser output and gate LibreWolf on its overrides (#625) ([cd1ae1b2](https://github.com/extension-js/extension.js/commit/cd1ae1b29425619663a23fd72cd9aad6f543a690))
- Run the browser install with yarn dlx or outside a yarn project (#624) ([2dbfe1ca](https://github.com/extension-js/extension.js/commit/2dbfe1ca034fd687913180484b25e7183bfb5167))
- Name the gecko fork on the dev card and in its not-installed hint (#622) ([2bc3fc16](https://github.com/extension-js/extension.js/commit/2bc3fc16535fb72227e684c1d319b6224897cd1e))
- Launch gecko forks from their own binary, not the managed Firefox (#620) ([d9484fb1](https://github.com/extension-js/extension.js/commit/d9484fb1aaf5c2d7eed801d9f8ab9db7b2b9ebf3))
</details>

## 4.1.26 (September 20, 2026)

- **Zen and Floorp launch by name.** `extension dev --browser=zen` and `extension dev --browser=floorp` find a stock install on macOS, Windows and Linux, the same way Waterfox and LibreWolf already do.
- **Readable Opera builds and a `--minify` switch.** `extension build --browser=opera` ships unminified production code, which Opera Add-ons asks for in review, and `--minify` or `--no-minify` overrides the default on any target.
- **Dev server and build fixes.** A one-byte file is served with its byte instead of an empty body that broke the connection, a manifest page kept under `pages/` compiles once, files named under custom manifest keys ship, and the unpacked extension id matches Chrome when the project sits behind a symlink.

<details>
<summary>Other changes (3)</summary>

- Open emulated Chromium and refuse logs, act and doctor against it ([9af2da7d](https://github.com/extension-js/extension.js/commit/9af2da7daf8712097093f906c75755a42ba04473))
- Serve the emulated Chromium page a file index and a viewer channel ([a74110bd](https://github.com/extension-js/extension.js/commit/a74110bd179fe8aec22078bf19442aa9987282d5))
- Accept chromium-emulator as a browser name behind an env flag ([d11850bd](https://github.com/extension-js/extension.js/commit/d11850bd81862cdd0d0670761f8d9c677c21025f))
</details>

## 4.1.25 (September 18, 2026)

- **A content script edit runs once.** In `extension dev` on Chrome and Edge, saving a content script now reaches the open tabs and every new page with exactly one copy running, where the previous copy used to keep running beside it. An html page edit refreshes the page alone instead of re-injecting the content script.

## 4.1.24 (September 18, 2026)

- **Pages load clean again.** A fresh install of 4.1.18 to 4.1.23 could pull a newer rspack than the one tested here, and every page with a linked stylesheet threw on load. The bundler is now pinned, with a real build spec guarding the shape.
- **`extension create --template transformers-js`** scaffolds the side panel reshaped after Hugging Face's own browser extension sample: type in the box and the classification prints as JSON, with page text, selection and model settings on top, for Chrome, Edge and Firefox from one manifest.

<details>
<summary>Other changes (1)</summary>

- Warn on a missing tabs permission only for gated tab fields (#604) ([0f76a134](https://github.com/extension-js/extension.js/commit/0f76a13440efe4dd5cad8fdb95f7a551cdba4fad))
</details>

## 4.1.23 (September 18, 2026)

<details>
<summary>Other changes (2)</summary>

- Build svelte with one copy, the compiler when the project is older ([878c62d5](https://github.com/extension-js/extension.js/commit/878c62d5abe37b61e2174f8be6be00c1c447cb08))
- Frame a create failure once and name a mismatched CLI ([361231ec](https://github.com/extension-js/extension.js/commit/361231ec6e39d8a244bab5d68025733e411bc9fc))
</details>

## 4.1.22 (September 17, 2026)

<details>
<summary>Other changes (5)</summary>

- Turn developer mode on in the Chromium dev profile ([4e476fd9](https://github.com/extension-js/extension.js/commit/4e476fd9da91d5a7f07dc751986ec553ffcbf80a))
- Publish the live Firefox pid and end it with the session (#595) ([afa58aef](https://github.com/extension-js/extension.js/commit/afa58aef8831bff47cfa33b145bcef531a782df1))
- Print a self-framed build warning once, without the generic hint (#593) ([6e9c33ef](https://github.com/extension-js/extension.js/commit/6e9c33efe23b5e03d0a7d128300b264da41b2ab4))
- Shorten the paths in the legacy public folder warning (#594) ([3ac0d290](https://github.com/extension-js/extension.js/commit/3ac0d2901c7e11056391e608a6629e3c9de31be1))
- Keep the Safety Check panel off the dev browser's extensions page (#592) ([2b87f773](https://github.com/extension-js/extension.js/commit/2b87f773754f2ad33418889d93c0272f27ed57d8))
</details>

## 4.1.21 (September 17, 2026)

- **Bun as a runtime**, `bunx --bun extension@latest dev` runs the CLI on Bun 1.2 or newer, judged on Bun's own version. Older Bun gets one clear line and the Node.js path. [Docs](https://extension.js.org/docs/languages-and-frameworks/bun)
- **Runtime loaded modules know their own URL**, a file reached through `chrome.runtime.getURL`, `importScripts` or a root-absolute `<script src>` now reads its own emitted path from `import.meta.url`, so wasm, model and worker glue that resolves siblings from it finds them. [Docs](https://extension.js.org/docs/features/environment-variables#import-meta-url)
- **No more manifests without a manifest_version**, since 4.1.19 `chrome:` and `edge:` apply to one browser each, so a manifest that scoped every `manifest_version` to a vendor could build for another target with none. That build is now refused with the fix named. Use a plain `manifest_version` or `chromium:manifest_version` for the whole family. [Docs](https://extension.js.org/docs/features/browser-specific-fields)

### Features

- Add the runtime category to the public perfBudgets type (#582) ([891d101e](https://github.com/extension-js/extension.js/commit/891d101edc05b911e68cb6efc3020a487c37b3e5))

<details>
<summary>Other changes (20)</summary>

- Escape the emit path literal in the import.meta.url define (#587) ([d0148b4c](https://github.com/extension-js/extension.js/commit/d0148b4c60c574a6b4f5b6fc0564b1fe49debd01))
- Skip the Safari converter on the first resync after a full package (#586) ([83d805a6](https://github.com/extension-js/extension.js/commit/83d805a6685c9513d37e4c5881013d1e289f24be))
- Keep the MAIN world inlined stylesheet when the polyfill is on (#585) ([1c4804b8](https://github.com/extension-js/extension.js/commit/1c4804b8512e8c337c99d4117dea50a618f1834b))
- Say what extension open did instead of printing its result object (#581) ([569e2ef1](https://github.com/extension-js/extension.js/commit/569e2ef17afc62c72e49236b28224edafb428fbe))
- Color the logs level token by severity (#580) ([f5565f55](https://github.com/extension-js/extension.js/commit/f5565f5586495b5226241c11fd391af4e184f959))
- Color the doctor check glyphs by state (#579) ([4daf8330](https://github.com/extension-js/extension.js/commit/4daf8330264cbb2a905b4eb9174152cf3cf5c065))
- Reduce the derived Safari bundle id note to one line at completion (#578) ([96870773](https://github.com/extension-js/extension.js/commit/968707731d9c6dffeb9673e2907db28e8a51e62d))
- Print the remote project download as one glyph line with a URL row (#577) ([5787c463](https://github.com/extension-js/extension.js/commit/5787c4631d40dc80cfd97cc841ee8c7bdae22bee))
- Write ready.json stamps atomically and run smokes on the built CLI (#569) ([829c01a9](https://github.com/extension-js/extension.js/commit/829c01a9c057464f26dd1a2df066d418da513266))
- Sharpen the worker, Safari and reconnect warnings and note Solid (#567) ([b18323df](https://github.com/extension-js/extension.js/commit/b18323df1f3d37ed6f849f179e1ec4a645000cab))
- Emit the dev reload background as scripts on Safari builds (#566) ([2871bc2f](https://github.com/extension-js/extension.js/commit/2871bc2fc1965debdea566244afea68c2ed9a5d9))
- Keep unused CSS module classes through minification (#565) ([95e19c45](https://github.com/extension-js/extension.js/commit/95e19c4580e7077862e1dbac5985c7aaabfcd89c))
- Detect a pnpm workspace member from a zero indent packages list (#561) ([387d6ed6](https://github.com/extension-js/extension.js/commit/387d6ed68430381a2ef0d2724b55148a6dc89768))
- Keep waiting when the ready contract is read mid-write (#558) ([313c6f9e](https://github.com/extension-js/extension.js/commit/313c6f9e5756d8b796cd62dc1d06987f0ba439e8))
- Say when an AMO warning comes from a bundled dependency (#555) ([15b92774](https://github.com/extension-js/extension.js/commit/15b9277487cc3663c56b1588ed7ed280c2e37724))
- Warn about a missing permission only when it reaches the output (#552) ([f809fff7](https://github.com/extension-js/extension.js/commit/f809fff70484fd835bd64a9463022ff597694435))
- Ship one solid-js runtime and stop listing Solid as supported (#550) ([73829f5e](https://github.com/extension-js/extension.js/commit/73829f5ef2188eaf04f8e7ca7f652535f04c69f3))
- Warn when a content script starts a worker from an extension URL (#551) ([d8b4526d](https://github.com/extension-js/extension.js/commit/d8b4526da9a1fcf6a9c339e0a7f683407f0779ad))
- Match dev web_accessible_resources to what the build emits (#547) ([27ff715c](https://github.com/extension-js/extension.js/commit/27ff715c7b411f2d148d967f75e19fc7103a545e))
- Say native file events are the default watch mode, not polling (#546) ([54ba9d5d](https://github.com/extension-js/extension.js/commit/54ba9d5d954794f1fdf9ad28d9188bf21d292cd2))
</details>

## 4.1.20 (September 16, 2026)

- **Deno**, `deno run -A npm:extension@latest` runs the CLI on Deno 2.5 and newer, with build and dev both covered by CI. See the [Deno guide](https://extension.js.org/docs/languages-and-frameworks/deno).

### Fixes

- Stop prescribing the Safari unsigned extensions toggle ([c3371d98](https://github.com/extension-js/extension.js/commit/c3371d984f2e33325b0561deb1bbd801325abec4))

<details>
<summary>Other changes (5)</summary>

- Drop the store key from production Edge builds and say why (#538) ([f870be58](https://github.com/extension-js/extension.js/commit/f870be580a7a156d424c5fefd7c96127c2c7ffcb))
- Report the real mode when a build finishes (#539) ([df109884](https://github.com/extension-js/extension.js/commit/df1098846b54ecec0491f90c7dbfae64cce5a9d3))
- Say which Safari converter warnings are keys we keep on purpose (#535) ([7599a78a](https://github.com/extension-js/extension.js/commit/7599a78ab88f6915e8f326d5c1e92861996c0bef))
- Warn when a Safari build calls a member Safari lacks (#534) ([e2f50cb6](https://github.com/extension-js/extension.js/commit/e2f50cb691826d7460af7910396b677c72d1b1ad))
- Make Safari sessions work end to end and fix two session defects (#533) ([508e2b89](https://github.com/extension-js/extension.js/commit/508e2b892de618832dee5879e44e6f7a3cd94a5b))
</details>

## 4.1.19 (September 15, 2026)

### Features

- Bundle the Vue runtime build and drop the rspack global shim (#524) ([2289e502](https://github.com/extension-js/extension.js/commit/2289e50249b7cc9fda49629263b249b33bcf6b2a))

### Fixes

- Harden browser installs, template URLs and the control socket (#528) ([b981dd0b](https://github.com/extension-js/extension.js/commit/b981dd0ba953538c28c3668e676d6693cf9abc71))

<details>
<summary>Other changes (5)</summary>

- Keep build paths out of import.meta.url in production bundles (#529) ([6a03e852](https://github.com/extension-js/extension.js/commit/6a03e8522dead341f522ece8d09afe9dd628f14b))
- Ship the chrome, node and polyfill types with extension (#527) ([d4e96a1d](https://github.com/extension-js/extension.js/commit/d4e96a1d158e7cbf91835a2c82ff4627b05abc4e))
- Make chrome: and edge: manifest prefixes vendor exact (#526) ([9dd8dbb1](https://github.com/extension-js/extension.js/commit/9dd8dbb1fe7f357827615cc1cd774ad2e407d206))
- Clear the companion AMO warnings in Firefox builds (#523) ([78e2c756](https://github.com/extension-js/extension.js/commit/78e2c756bd4b18bd2969e6a81724d1641d24d4a4))
- Build the resolved manifest with own properties so a __proto__ key survives ([5ebf2301](https://github.com/extension-js/extension.js/commit/5ebf230163759058fd20dae80162db06d7ec7a37))
</details>

## 4.1.18 (September 14, 2026)

<details>
<summary>Other changes (14)</summary>

- Spawn package managers through cross-spawn instead of a Windows shell ([fa4c7620](https://github.com/extension-js/extension.js/commit/fa4c762045bc36673aeab0dfd7d6129c6520f472))
- Credit a compiled sibling before warning that a root script is missing ([ec830321](https://github.com/extension-js/extension.js/commit/ec830321043c1eaff5fa9936ce39d9ebad0d2c82))
- Warn when a Firefox build bundles sidePanel or an MV2 chrome.action call ([06d02b7f](https://github.com/extension-js/extension.js/commit/06d02b7f6e6e32429181a63e1c14ba701b7f3657))
- Compile root-absolute script refs through the tracer's child compilation ([24e73eaf](https://github.com/extension-js/extension.js/commit/24e73eaf64bb8db0b1d50a0aff75e58e4513bfe1))
- Repin the template catalog so the scaffold builds clean for Firefox ([b9fef3de](https://github.com/extension-js/extension.js/commit/b9fef3dee148facef2fd313e53b03ed7779cc51b))
- Emit the MV2 content_security_policy as a string on Firefox builds ([b1cea36c](https://github.com/extension-js/extension.js/commit/b1cea36ccd308045c2f016968540029d109b56ff))
- Repin the template catalog so scaffolds carry ids and sized icons ([93b01937](https://github.com/extension-js/extension.js/commit/93b01937295cc5729350f47324c1c2f4e5e6b8cc))
- Compile the files the tracer copies instead of shipping raw source ([8bcb88a2](https://github.com/extension-js/extension.js/commit/8bcb88a2cc67bb9c1e419fbd30c6bcd820a3f1e0))
- Import content script chunks via chrome.runtime.getURL for AMO ([4bb32d3f](https://github.com/extension-js/extension.js/commit/4bb32d3ff8d677ddf684eea0eaeaed2afd54f785))
- Fold host permissions into permissions for a Firefox MV2 build ([ffe2b207](https://github.com/extension-js/extension.js/commit/ffe2b207bf4e5b1265cbddf0f8eac63447124b2c))
- Install a pnpm workspace member from its workspace root ([4dc269e7](https://github.com/extension-js/extension.js/commit/4dc269e72c48fefde44aecd03ef9a6139469376d))
- Keep go-git-it quiet and drop the fake PATH row when dev takes a URL ([04111b49](https://github.com/extension-js/extension.js/commit/04111b49ac225d8f05fc10e11dee170b010ed648))
- Warn with addons-linter findings after a production Firefox build ([eae231e8](https://github.com/extension-js/extension.js/commit/eae231e812247b31b2994f6a46f873f51d2c399d))
- Pin the managed Firefox install to the stable channel ([a0d066e0](https://github.com/extension-js/extension.js/commit/a0d066e0d117187361fdf6e5ef5562b43e77fb22))
</details>

## 4.1.17 (September 12, 2026)

### Fixes

- Stop the reload runtime from messaging the companion extension ([798c30b2](https://github.com/extension-js/extension.js/commit/798c30b24e93a23288cc0919d3c8d87c2b897514))
- Patch the emitted page from its current asset so env templating survives ([330815d5](https://github.com/extension-js/extension.js/commit/330815d5d11b31677199d9d2e5dd71ca04641d0c))
- Resolve prefixed keys in the script steps, drop the HMR loader re-read ([16f767e4](https://github.com/extension-js/extension.js/commit/16f767e46102ea6df74ec7165255392fe68ba279))
- Resolve prefixed keys in the wrapper loader and theme icon reader ([67e24db3](https://github.com/extension-js/extension.js/commit/67e24db334ddbb51a6a8b098b0005ec31f8110a5))
- Stop treating an MV2 background page as a runnable script entry ([f6236e13](https://github.com/extension-js/extension.js/commit/f6236e13467732d69aa08bacba750149f99a7eff))
- Resolve browser-prefixed manifest keys in every consumer ([8c28dc84](https://github.com/extension-js/extension.js/commit/8c28dc84af595ef364b061b14994efe6c089f65d))

<details>
<summary>Other changes (26)</summary>

- Trim the companion to its welcome page, blank new tab and first-run tabs ([ac80bbde](https://github.com/extension-js/extension.js/commit/ac80bbded7857d0394658195f5e5caa11f78dad2))
- Let Tailwind scan the logger panel so the devtools UI is styled ([1edcd0f8](https://github.com/extension-js/extension.js/commit/1edcd0f8fda7d7b5bab7dd30b2ea4b11104872ef))
- Label a missing page by its resolved key, reword the script split note ([420f82a9](https://github.com/extension-js/extension.js/commit/420f82a9dce7bc9311f29ab192bdc8602b42ffb7))
- Scan .mts and .cts sources and dedupe MAIN world host patterns in dev ([16e9428c](https://github.com/extension-js/extension.js/commit/16e9428c51ee4e06676099b993d58bbb165b8be6))
- Inject the replay shim into a background scripts bundle too ([2aafdcaf](https://github.com/extension-js/extension.js/commit/2aafdcafa468857c4b719e1ba123bf83f735cf72))
- List the page-context chunks of injected scripts as web accessible ([af752a63](https://github.com/extension-js/extension.js/commit/af752a634982dcc505767d35d22c179e5de8dda1))
- Refuse the Bun runtime whatever Node version it emulates ([2357d561](https://github.com/extension-js/extension.js/commit/2357d5610af892b5162c63723c83908d244df569))
- Stage a per-session companion copy so --no-open opens no tab anywhere ([3541f73f](https://github.com/extension-js/extension.js/commit/3541f73f33a79575e16e79f4d884107f92f2914f))
- Align the no-open help and the no-browser refusal across commands ([9c7dafed](https://github.com/extension-js/extension.js/commit/9c7dafed212c841ec0c34fdad6098e62e5227f1f))
- Spawn package managers through a shell on Windows in every runner ([0be8d80d](https://github.com/extension-js/extension.js/commit/0be8d80d2bcdbf09fb4f66e96ea59e436193c0e6))
- Take the lexer's module verdict so export {} keeps its HMR guard ([b929f5df](https://github.com/extension-js/extension.js/commit/b929f5df3863039de7dc24d531156314603e0a49))
- Say when an undeclared host or tabs use really breaks the packaged build ([dabd9ed5](https://github.com/extension-js/extension.js/commit/dabd9ed5ab3859b04d1e69534ea3dd5b0963c2c3))
- Close only the session's own welcome page under --no-open, Edge too ([083e5bc2](https://github.com/extension-js/extension.js/commit/083e5bc26b45be8678d7ff5256662e1265794ecf))
- Build the options page from options_ui before the legacy key ([91d6cfea](https://github.com/extension-js/extension.js/commit/91d6cfeac6499177e58f39de741f19328540a179))
- Classify a user script as a script so its modules stay in its file ([8d189586](https://github.com/extension-js/extension.js/commit/8d18958636f94a429f6d287299846bea6aa7ebe0))
- Let excludeBrowserFlags cancel the tooling flags too ([45fabae5](https://github.com/extension-js/extension.js/commit/45fabae53f85de2abf00293187a1641744eea534))
- Keep a page under a user folder named hot from losing its chunk ([3a80ba40](https://github.com/extension-js/extension.js/commit/3a80ba400437b67c3c20d8f3ae4a74079d4c1f78))
- Print the pinned Firefox dry-run plan without probing the binary ([f54f24ac](https://github.com/extension-js/extension.js/commit/f54f24ac3a9613736fb8267508534fb42348fa2b))
- Close the tabs the session opens for itself when --no-open is set ([c91f5185](https://github.com/extension-js/extension.js/commit/c91f51851842d5aea484ff781af21c8f77c526be))
- Keep hot update chunks out of the scripts a page loads ([4b48efd6](https://github.com/extension-js/extension.js/commit/4b48efd67cbad3d655278971be7aa53c6b0f2a3a))
- Raise the rspack floor to the version rslib 1.0 needs ([b5ffce65](https://github.com/extension-js/extension.js/commit/b5ffce65cb9c89316182d1e47144aa09a17814ee))
- Take the dependabot majors and patch the js-yaml advisory ([fd611f56](https://github.com/extension-js/extension.js/commit/fd611f56ff6e6619b01260d764b645035809c844))
- Open no tab at all when --no-open is set, on every browser ([001e82f3](https://github.com/extension-js/extension.js/commit/001e82f31a9bf104bab6e7c1f45902e5821e8475))
- Warn when dev grants a host the manifest never declared ([ffa242b5](https://github.com/extension-js/extension.js/commit/ffa242b59dcb205cbca649e5980bcac02547ee82))
- Refuse --no-browser with --wait instead of waiting for nothing ([8fd44788](https://github.com/extension-js/extension.js/commit/8fd4478843a7cc659170120c88b9977d393563ae))
- Explain the Bun runtime refusal instead of blaming installed Node ([66c91352](https://github.com/extension-js/extension.js/commit/66c9135246e6cbc07a0ba87246725de67c8870c4))
</details>

## 4.1.16 (September 9, 2026)

<details>
<summary>Other changes (4)</summary>

- Repin the template catalog so scaffolds carry the chrome types ([bcd57dda](https://github.com/extension-js/extension.js/commit/bcd57ddad875400debfaa4a11f5604ce099221a1))
- Warn on every permission the dev manifest injects, including tabs ([372c2d8c](https://github.com/extension-js/extension.js/commit/372c2d8c49e79ec6f1d17bd41307c7e6f276b505))
- Tell --no-open and --no-browser apart and accept both everywhere ([54668bb4](https://github.com/extension-js/extension.js/commit/54668bb432a2eb3bf88e05d7fb2b19336968e690))
- Report watch sessions and flush telemetry on every exit path ([ac033528](https://github.com/extension-js/extension.js/commit/ac033528477aff0a9130ea63addc968012b9b3c2))
</details>

## 4.1.15 (September 9, 2026)

<details>
<summary>Other changes (6)</summary>

- Report a failure code and the install offer outcome in telemetry ([d554d3ae](https://github.com/extension-js/extension.js/commit/d554d3ae7653332bbe854f3a7afc2e84d45722b0))
- Offer the managed browser download on a first run in a terminal ([c1935881](https://github.com/extension-js/extension.js/commit/c193588119693f277b654b5c35d972812e2ed8fa))
- Share page code through sibling chunks the emitted HTML loads ([6a4683a9](https://github.com/extension-js/extension.js/commit/6a4683a9ab08f34adc2919ae3095cac32128c0a3))
- Warn when a user cache group splits an entry into several files ([c10fecf8](https://github.com/extension-js/extension.js/commit/c10fecf8c9e0c8036eeb2336e6edaf6142e5f8cf))
- Warn when a runtime injection literal names a compiled source ([f9f518b7](https://github.com/extension-js/extension.js/commit/f9f518b747f7a4999a7e53d2dd7d5198f5067254))
- Keep a page stylesheet's public-owned root url() at the extension root ([a5527f49](https://github.com/extension-js/extension.js/commit/a5527f493fb6300a7d2011af429a45b94f7b4a3c))
</details>

## 4.1.14 (September 6, 2026)

### Fixes

- Stop the config lookup walking a remote URL before the clone ([0a5af645](https://github.com/extension-js/extension.js/commit/0a5af6452acd040cadb6a91ba01e406e08ffc4f4))

<details>
<summary>Other changes (3)</summary>

- Accept the dot segment Windows prefixes to a URL-shaped path ([4d773329](https://github.com/extension-js/extension.js/commit/4d7733297ccb3a680795c38bf3e9a06f15ba20bb))
- Recognize a URL-shaped path with backslashes in the walk-up guards ([30674e68](https://github.com/extension-js/extension.js/commit/30674e68ad95745de153b90721636023cfdc52e3))
- Alias the Preact JSX runtimes before the package directory ([e6b6368b](https://github.com/extension-js/extension.js/commit/e6b6368baeb23b18b799cb15af28d60f6ebcae25))
</details>

## 4.1.13 (September 5, 2026)

### Fixes

- Resolve manifest JSON resources from a public folder beside the manifest ([927dab32](https://github.com/extension-js/extension.js/commit/927dab327f3148686aac1ebe66ed86787c06bdb8))
- Resolve a re-pointed output folder the way the bundler does ([3e8be134](https://github.com/extension-js/extension.js/commit/3e8be13441d3aa1f6488b0a1682d27c40d2c2ee3))
- Resolve a session path the way dev anchors it in every reader command ([06792717](https://github.com/extension-js/extension.js/commit/0679271726e62d8d216d6f6e0147578874a6c7ea))

<details>
<summary>Other changes (53)</summary>

- Match emitted asset names with forward slashes in the WAR scan ([a31ce4cf](https://github.com/extension-js/extension.js/commit/a31ce4cfdddd812ae78d43abe83e36ffb00736fd))
- Print public folder placement notes with forward slashes ([219bccf9](https://github.com/extension-js/extension.js/commit/219bccf93fd75e9981a5cdcc6bf25fa602e205da))
- Canonicalize the CSS issuer path before naming its url() targets ([71a5fc7b](https://github.com/extension-js/extension.js/commit/71a5fc7bb96062976fee851244143ecff15c3d78))
- Ask a package manager for its version through a shell on Windows ([0eacf535](https://github.com/extension-js/extension.js/commit/0eacf5355edebff5f8382958268d9e43b6113034))
- Rewrite CSS module urls for content scripts and match sheets through symlinks ([f507a0e2](https://github.com/extension-js/extension.js/commit/f507a0e2363df6e87e5f4f34bc388ad465a2eb67))
- Name the copied public file when a plain JSON ref lives under public ([def4c462](https://github.com/extension-js/extension.js/commit/def4c4621df93b6fdec37b8b18982db4311b1abd))
- Point a content script stylesheet's url() targets at the extension ([f10167b6](https://github.com/extension-js/extension.js/commit/f10167b676f95bac8868095489e20b1de600b947))
- End a logs follow when the session it follows is gone ([a1d7f340](https://github.com/extension-js/extension.js/commit/a1d7f340bb77718b62ecf0ead763113c98a55d9a))
- Reload the extension when a file under the public folder changes in dev ([8e077f1a](https://github.com/extension-js/extension.js/commit/8e077f1ab0652580a146ae3acd9f28aa75410d06))
- Publish the asset module declares from a script file so they apply ([42d680ed](https://github.com/extension-js/extension.js/commit/42d680ed8402a91308181593986f24df21affd04))
- List the chunks a content script imports on demand in the production WAR ([6cad13a3](https://github.com/extension-js/extension.js/commit/6cad13a3b0d64e9ffaedf54dc36372bdde298ff2))
- Name a page's static assets by their path so two pages never collide ([a4d785f1](https://github.com/extension-js/extension.js/commit/a4d785f1fddbc247299bd35c8bf4b936a951a41b))
- Keep theme images and theme icons apart when they share a basename ([fbd7aa22](https://github.com/extension-js/extension.js/commit/fbd7aa22c34821cabb3d92ea701c25b4c1b5ee3f))
- Keep one action surface on a chromium MV2 manifest and say which ([7655781d](https://github.com/extension-js/extension.js/commit/7655781d039eac8a7b0580efd3e30c6089e971a5))
- Treat storage/managed_schema as critical JSON under either spelling ([dfb2d4e1](https://github.com/extension-js/extension.js/commit/dfb2d4e19b8a533b90f60363ccc63d8794e87ce1))
- Refuse a gesture-gated open surface up front and name a 4003 cause ([27b0e821](https://github.com/extension-js/extension.js/commit/27b0e821ae67927e3d1ee4f575a65cd3a3bf3d58))
- Replay programmatic script injections after a scripts folder edit ([d25b1304](https://github.com/extension-js/extension.js/commit/d25b13045fcf0fe0d60caaf149379a2ee0dc236a))
- Emit the asset and stylesheet module declares into extension-env.d.ts ([c3903dca](https://github.com/extension-js/extension.js/commit/c3903dca5f29edd26cfd6d902b9f0ab1269f2c24))
- Key dev instrumentation on the dev session, not the bundler mode ([fee89d50](https://github.com/extension-js/extension.js/commit/fee89d507a3323c09680d482a066ad90e66cb0ba))
- Keep a stylesheet the parser rejects on the same rules in production ([766f470e](https://github.com/extension-js/extension.js/commit/766f470e21641175368e5ae445dfcc1bfceb09f8))
- Warn when a PostCSS config exists but cannot be loaded ([bb701603](https://github.com/extension-js/extension.js/commit/bb7016033f88e73c22932de415321f3448807839))
- Say what the optional-deps resolver swallowed under verbose ([fd57b74c](https://github.com/extension-js/extension.js/commit/fd57b74cd97d64c0ec049f852bf19305b5ee7985))
- Emit dev source maps that point at the author's source lines ([97b2ae11](https://github.com/extension-js/extension.js/commit/97b2ae1116128b18829210135cf3354273a9d2bb))
- Honor an ISO --since in logs and name a missing locale file ([91109275](https://github.com/extension-js/extension.js/commit/911092756d46a80f21408d7d9cc1187e5d327eaf))
- Give a scaffold one package manager from declaration to install ([79a52519](https://github.com/extension-js/extension.js/commit/79a5251931775ed34a436e11db3b9a5556792826))
- Read a __MSG_ reference the same way in the build and the launch check ([c61c941f](https://github.com/extension-js/extension.js/commit/c61c941f2c54ff0e01325cc88268820fa8af4db5))
- Send only an advertised starter name in create telemetry ([a94aa4f6](https://github.com/extension-js/extension.js/commit/a94aa4f6ae021d1cb9ae480a9a4f86f34f76d773))
- Default create to typescript with a bundled offline fallback ([68c46df8](https://github.com/extension-js/extension.js/commit/68c46df8488c091fc3376ede00cd8db673c5096c))
- Scaffold into an existing repository without taking it over ([6c39b166](https://github.com/extension-js/extension.js/commit/6c39b166ee9c05725e413101bc6bd6381e624bf6))
- Keep the author's security contract in a dev build and name what changes ([69e6c115](https://github.com/extension-js/extension.js/commit/69e6c115d6b78744649886fa2560c5651f2f7a66))
- Finish SWC setup before a one-shot development build starts ([3ff3811a](https://github.com/extension-js/extension.js/commit/3ff3811a43615da1f2d3cc98127bea35b3a4179d))
- Let a page accept its own hot update and clear the root it mounts on ([3bebdaf6](https://github.com/extension-js/extension.js/commit/3bebdaf622c527aeb6751f8eaa2a76762d7dc0a4))
- Honor the per-command browser in extension.config on every command ([e8714437](https://github.com/extension-js/extension.js/commit/e871443776896669e5bc6f505eabb86db05289ed))
- Describe the folder preview loaded in its run record ([31c10389](https://github.com/extension-js/extension.js/commit/31c10389d3880a4bd74e74110a22a32d2c0644fd))
- Tell a companion entry that is not a store link or a folder apart ([76c515af](https://github.com/extension-js/extension.js/commit/76c515af99c7e1f06e629925ad5343dff4b7ee4a))
- Load a browser-named companion folder only for that browser ([73d6e5cb](https://github.com/extension-js/extension.js/commit/73d6e5cb3477cc6a58ec12e244605ddfe466a605))
- Layer env files at config time and keep shell values on top ([ef8ee0b7](https://github.com/extension-js/extension.js/commit/ef8ee0b78235f81ef59d5a0b495c865383e9f1d6))
- Let a browser config section outrank a top-level default ([dd27e8f2](https://github.com/extension-js/extension.js/commit/dd27e8f2ceea02e4e2fbb1e1c2916750e6c5d369))
- Keep a page's base href for its links and its files for the build ([e7e1d626](https://github.com/extension-js/extension.js/commit/e7e1d626a30f930cd2534b3513791ece3744292b))
- Compile JSX pages for the framework a project installs ([c5f676c5](https://github.com/extension-js/extension.js/commit/c5f676c56ae40ac6b10e071e657e0ae9f1a7b970))
- Derive swc targets from the floor of the browser being built ([caffcfe3](https://github.com/extension-js/extension.js/commit/caffcfe39368811c59d3cf325a146fb28e51d3da))
- Ship the page_action popup as its own page beside the toolbar popup ([3d2a0d4f](https://github.com/extension-js/extension.js/commit/3d2a0d4f87a2646043286625c59414c7834f0c3d))
- Emit the Firefox theme stylesheet and settings files the manifest names ([32021db8](https://github.com/extension-js/extension.js/commit/32021db83d7f342d1db135eaa7391e36be7635e9))
- Give icons that leave the extension root a slot of their own in the output ([4c44cb9b](https://github.com/extension-js/extension.js/commit/4c44cb9b59d33cb80466137be2b873471e495266))
- Point every manifest resource at an emitted path and watch broken files ([9523c605](https://github.com/extension-js/extension.js/commit/9523c605d57fb52581b90b07e280709058703ab1))
- Ship a public folder beside the manifest and name the folder in use ([58690155](https://github.com/extension-js/extension.js/commit/586901554f5e0893a17c8c1798fe401458a0265b))
- Make every promised CLI flag behave on the commands that list it ([fcf6d784](https://github.com/extension-js/extension.js/commit/fcf6d784b9a534c8808e4fa3c47da5cc63ab59bb))
- Find extension.config beside the manifest when the package root has none ([e5793672](https://github.com/extension-js/extension.js/commit/e579367267478c92298586676e516af00a4f8cf0))
- Show the new-tab override page on Firefox launches via the manager add-on ([128bd891](https://github.com/extension-js/extension.js/commit/128bd8917a74b710b1ca7aeb9bd0b65269cb83fb))
- Print the real launch plan on --dry-run for chromium and firefox ([91a26a33](https://github.com/extension-js/extension.js/commit/91a26a331667518431ac7ffa53108a73a0dbb761))
- Restart the dev session when a manifest entrypoint is added mid-watch ([943b6061](https://github.com/extension-js/extension.js/commit/943b606120b6750e79cf359889d860b2669975ba))
- Survive stray RDP frames and fail Firefox requests fast on a dead socket ([bb0628d8](https://github.com/extension-js/extension.js/commit/bb0628d8ff6dcfa0769d47dfc209f8b1003c3735))
- Reload an extension page when its own HTML changes under HMR ([b709d874](https://github.com/extension-js/extension.js/commit/b709d874a494e87298f7991c27329da8deb7b3e3))
</details>

## 4.1.12 (September 4, 2026)

- No user-facing changes.

## 4.1.11 (August 31, 2026)

### Fixes

- Resolve a renamed template's alias in every consumer, not just the fetch ([33ffe509](https://github.com/extension-js/extension.js/commit/33ffe5090027b17fa3cda443f38e6c5958ce97f9))

<details>
<summary>Other changes (5)</summary>

- Take the manifest-fields release resolving prefixed keys by precedence ([3147a5c8](https://github.com/extension-js/extension.js/commit/3147a5c8cb15be1385453f986f05077f079322bd))
- Keep a getURL-bound dynamic import native in every binding shape ([7892f7ff](https://github.com/extension-js/extension.js/commit/7892f7ffbafbe994bfd4ebd6395a9fac36e93ba0))
- Emit public-hosted JSON manifest resources at their manifest paths ([3f5b2d74](https://github.com/extension-js/extension.js/commit/3f5b2d7434163b0d46eca538a7f6ef2e83d221fd))
- Rewrite a page reference into the attribute it came from ([107c1abe](https://github.com/extension-js/extension.js/commit/107c1abe801ed40dcc7b01417717145af29ce4cf))
- Hold a failed compile's changed files until a build consumes them ([9c49713f](https://github.com/extension-js/extension.js/commit/9c49713fc084c8e53bb32da2b6e6efe2d3cb5401))
</details>

## 4.1.10 (August 29, 2026)

### Features

- Enable HMR on extension HTML pages and scrub stale hot=false guards ([7e42d087](https://github.com/extension-js/extension.js/commit/7e42d0878f471117096802bae6acc86da163b949))

### Fixes

- Resolve the background worker entry against entries that exist ([d0d718b7](https://github.com/extension-js/extension.js/commit/d0d718b764b062ab527e06a67c4aa020737d6708))

<details>
<summary>Other changes (4)</summary>

- Honor extension.config.js commands.dev.browser when no flag is given ([c04cdf77](https://github.com/extension-js/extension.js/commit/c04cdf77c0fc8b67c84eef09a8971e28cf6e0753))
- Reopen the panel from the badge and add a settings gear button ([16b58d89](https://github.com/extension-js/extension.js/commit/16b58d894b950c8c09b5c16b4268614f01ea6f56))
- Route the overlay badge to an options page with an on-off toggle ([04d4acb2](https://github.com/extension-js/extension.js/commit/04d4acb284abf9be6a175f801bd70c0417b437c6))
- Probe only emitted stylesheets from the content script wrapper ([75618013](https://github.com/extension-js/extension.js/commit/75618013b9e7bb14f779d08457abad665c17b201))
</details>

## 4.1.9 (August 28, 2026)

<details>
<summary>Other changes (1)</summary>

- Group the devtools templates under a DevTools panel heading ([0a162f8f](https://github.com/extension-js/extension.js/commit/0a162f8f61766bb66c0943748a46467f80e4a73a))
</details>

## 4.1.8 (August 27, 2026)

<details>
<summary>Other changes (1)</summary>

- Take the manifest-fields release that keeps nested scripts paths apart ([8dad4c92](https://github.com/extension-js/extension.js/commit/8dad4c926fd44203a79c31a177a429628805d201))
</details>

## 4.1.7 (August 27, 2026)

<details>
<summary>Other changes (1)</summary>

- Load content-script chunks the isolated world can reach in builds ([cfe6d25d](https://github.com/extension-js/extension.js/commit/cfe6d25d1b4287f07bffa0127bbf9b7402b50343))
</details>

## 4.1.6 (August 27, 2026)

<details>
<summary>Other changes (10)</summary>

- Give the overlay launcher a concentric squircle badge ([a62eba19](https://github.com/extension-js/extension.js/commit/a62eba196d9780e8aadd774324aad4079c7900df))
- Always render the devtools overlay, dropping its env gate ([d115b6cf](https://github.com/extension-js/extension.js/commit/d115b6cff0f0146f513a03666c936bcdd95f5cec))
- Print stylesheet paths as web paths, not with the host separator ([3c0013dc](https://github.com/extension-js/extension.js/commit/3c0013dcfebeeaba644c0976b12884f0c118a404))
- Find the tsconfig we scaffolded in a project with no package.json ([be20fd0a](https://github.com/extension-js/extension.js/commit/be20fd0a7d5ac8449921e13cd68620fb5fe54780))
- Parse-check every emitted script, and name a cross-file redeclaration ([f14d992f](https://github.com/extension-js/extension.js/commit/f14d992f5d7518ab6a9d6a63eb7c94ddbb537d9b))
- Reference-check url() in content-script stylesheets too ([e6b4e150](https://github.com/extension-js/extension.js/commit/e6b4e150fb512442067c7fba1b165bec2555fc7a))
- Skip the gitignore append when git already ignores the path ([4fbbff7d](https://github.com/extension-js/extension.js/commit/4fbbff7dd9a2152ef130e7f202c9888900c11009))
- Keep compiled scripts/ entries referenced by their emitted .js path ([549d8433](https://github.com/extension-js/extension.js/commit/549d8433da1ae7e29a758fe777eae4363873b6d3))
- Drop the confirm setup dialog and the icon dock from the welcome page ([06c5240e](https://github.com/extension-js/extension.js/commit/06c5240ea81d98ff1a62acf89b7810375eb413ca))
- Say what opens a gesture-gated surface, and stop misblaming a flag ([c9d9e3e7](https://github.com/extension-js/extension.js/commit/c9d9e3e7dadc6ce2776bc9c5ba69d9a379ee60cb))
</details>

## 4.1.5 (August 22, 2026)

<details>
<summary>Other changes (2)</summary>

- Keep the alias listing out of the CLI startup path ([c52d51fb](https://github.com/extension-js/extension.js/commit/c52d51fb03e5787fc03c0cdf13178d494684e1c8))
- Rename new templates to newtab and alias the old names ([f68749a2](https://github.com/extension-js/extension.js/commit/f68749a2100749cc48e84d1abdd0f1f2bae4b109))
</details>

## 4.1.4 (August 22, 2026)

<details>
<summary>Other changes (1)</summary>

- Honor the documented output contracts for dev, env files, and format ([0007bdb5](https://github.com/extension-js/extension.js/commit/0007bdb55667a7bb505c7499d7cd88620526cb1f))
</details>

## 4.1.3 (August 21, 2026)

- No user-facing changes.

## 4.1.2 (August 21, 2026)

<details>
<summary>Other changes (3)</summary>

- Scope launch facts to the run that produced them ([fdb838ba](https://github.com/extension-js/extension.js/commit/fdb838ba30de35ef170907d5d83272c3fa6a4b37))
- Sign Safari builds with --development-team and adapt the hints ([4d037894](https://github.com/extension-js/extension.js/commit/4d03789464b9f39bc22e28365bf28542e64c446f))
- Publish the Safari browser pid and keep binary facts on recompile ([e4e0bc83](https://github.com/extension-js/extension.js/commit/e4e0bc8305e06a1af4eb9ebabe4756df23c36902))
</details>

## 4.1.1 (August 20, 2026)

<details>
<summary>Other changes (3)</summary>

- Name the browser binary and how it was chosen in doctor output ([23c615df](https://github.com/extension-js/extension.js/commit/23c615df3304f0fb81779f858f3c4c969228ea0c))
- Drop binary provenance from the card and record it in ready.json ([09066b51](https://github.com/extension-js/extension.js/commit/09066b512dce331d3a4a9382174dc2dee259de26))
- Show the binary row only for a pinned browser path ([3a3f275d](https://github.com/extension-js/extension.js/commit/3a3f275d2eb1349b6b5f8c01f80fb495d94b8465))
</details>

## 4.1.0 (August 20, 2026)

<details>
<summary>Other changes (1)</summary>

- Cap the CLI card at three rows and print the name uncolored ([d3c63c30](https://github.com/extension-js/extension.js/commit/d3c63c30ca1151651c1e92d8818c13d33373f0f8))
</details>

## 4.0.35 (August 19, 2026)

<details>
<summary>Other changes (7)</summary>

- Escape all regex metacharacters when matching a getURL identifier ([24448fc7](https://github.com/extension-js/extension.js/commit/24448fc77af9d9fe44ab176172f2bfd8c30dde85))
- Print the late @import warning path with forward slashes on Windows ([3c14912b](https://github.com/extension-js/extension.js/commit/3c14912b99362a5dc970a385799d443f7e0c6edc))
- Keep import() native when its URL variable is bound from runtime.getURL ([d41480bd](https://github.com/extension-js/extension.js/commit/d41480bd997c3ffdedfc09213dcb9851164de00f))
- Skip a late CSS @import with a warning instead of failing the build ([d0415141](https://github.com/extension-js/extension.js/commit/d0415141a9ee2a88f0d1eb1dd6e3145c4c26c860))
- Say when preview falls back to the source manifest directory ([6506e945](https://github.com/extension-js/extension.js/commit/6506e945f0cd8538dbffe33395db8561fb28531c))
- Drop the yarn --cwd flag Berry rejects from optional dep installs ([a626b6da](https://github.com/extension-js/extension.js/commit/a626b6da156aa60abf9436e1e5ac105a09058681))
- Let user static-asset rules win per extension, add the fonts threshold ([3de49452](https://github.com/extension-js/extension.js/commit/3de4945262eeaa5f5741f08f767a7b296ac77bb3))
</details>

## 4.0.34 (August 18, 2026)

<details>
<summary>Other changes (2)</summary>

- Copy page-referenced libs through even when content scripts declare them ([f057d6ba](https://github.com/extension-js/extension.js/commit/f057d6ba897f2b6b3e7d89ccd6e1e127158e640e))
- Give MV3 background.scripts the worker chunk loader on chromium ([5a3be923](https://github.com/extension-js/extension.js/commit/5a3be923508183561b931887c08386fc023eec16))
</details>

## 4.0.33 (August 17, 2026)

<details>
<summary>Other changes (18)</summary>

- Consolidate all zip create and extract paths on fflate ([afc178ad](https://github.com/extension-js/extension.js/commit/afc178ad122c0d3dddbd0f7f2a757b595c089875))
- Bump extension-from-store to 0.2.5, drops vulnerable extract-zip ([0d0b3258](https://github.com/extension-js/extension.js/commit/0d0b32588b202230d2a90c0d9dc36f877ae490e6))
- Merge the browser config layer into build like dev already does ([34502d10](https://github.com/extension-js/extension.js/commit/34502d1042593f8966ae739e950cd2742a8a8cf4))
- Scan browser subfolders for any companion extensions dir ([83a186d6](https://github.com/extension-js/extension.js/commit/83a186d6a244143549b151e73fe73c84c3f7b7f6))
- Match the macOS Edge app-bundle binary name in the deep scan ([e4cca5d7](https://github.com/extension-js/extension.js/commit/e4cca5d7b9ce70eb4950a97bc181b0dd1982a229))
- Unify excludeBrowserFlags semantics and cover the user flag layer ([aecf5554](https://github.com/extension-js/extension.js/commit/aecf55548c8a7554f60d9b9a47f8686ac3c49ef7))
- Match swc rule paths through symlinked roots, realpath both forms ([5ddba9df](https://github.com/extension-js/extension.js/commit/5ddba9df43bd8ab79d81a8c0be1fad4e4a37b9c8))
- Anchor the tsconfig scaffold at the package root and widen detection ([5ed9be17](https://github.com/extension-js/extension.js/commit/5ed9be17386a0218c97176e1270f1234520c6b30))
- Ship HTML pages referenced via chrome.devtools.panels.create ([3704476b](https://github.com/extension-js/extension.js/commit/3704476bbac2fe1a860dc008d260fab3552b79de))
- Scaffold the default tsconfig for TS sources instead of refusing ([184de197](https://github.com/extension-js/extension.js/commit/184de197a0a308515fc8d209ea9bdeea55ed1251))
- Collapse casing-mismatch refusals to one line, stack in author mode ([14e99c18](https://github.com/extension-js/extension.js/commit/14e99c18fa1ea5c927682382fc65d817d3894134))
- Refuse public/manifest.json alone, without the copy conflict noise ([d8129549](https://github.com/extension-js/extension.js/commit/d8129549243d01eb9f7ac5438c013d133ee1e74a))
- Order managed browser builds numerically so reinstalls win ([aa24c81c](https://github.com/extension-js/extension.js/commit/aa24c81c3c461be99232f9f17d470f322a9e6992))
- Honor --chromium-binary on every chromium target with honest identity ([87080e30](https://github.com/extension-js/extension.js/commit/87080e30a6370c1b4d2061ab482ed90f7a37683e))
- Preserve the start run receipt across build and preview phases ([e6f3311f](https://github.com/extension-js/extension.js/commit/e6f3311f33d4e2bf3bdf36cfe88addf1994ab586))
- Make content-script runtime assets reach web_accessible_resources ([f430230e](https://github.com/extension-js/extension.js/commit/f430230e9bd8f76a41bf911fb704fd927cd7413d))
- Unify the install vendor taxonomy across CLI and installer ([96a7ff8d](https://github.com/extension-js/extension.js/commit/96a7ff8d01d70ffafd3bb5a310c918f5074f7a64))
- Merge deno.jsonc per key and restore install recovery for deno-primary ([5487bd32](https://github.com/extension-js/extension.js/commit/5487bd32d4940103059d993b0e8514de8eb8ab6c))
</details>

## 4.0.32 (August 8, 2026)

### Features

- Expose forced env vars to template substitution too ([35e1cdb3](https://github.com/extension-js/extension.js/commit/35e1cdb3bb77c7d1022ceafa132e4098bb9d0ffd))
- Inspect every modified page in the watch batch with fresh bytes ([489c4898](https://github.com/extension-js/extension.js/commit/489c4898cbbbf5b298788814f575a305d5439576))

### Fixes

- Guard the DNR override against dynamic-only manifests ([79ced738](https://github.com/extension-js/extension.js/commit/79ced738a4aa90ae0ed0d862a2b303785a5203bd))

<details>
<summary>Other changes (8)</summary>

- Warn on stderr when logs --signals-only has no emitter to match ([d314572f](https://github.com/extension-js/extension.js/commit/d314572f60be78021e85c2b31137d26907180e7b))
- True up browser-family docs and pin webkit-fork behavior ([9758f9b4](https://github.com/extension-js/extension.js/commit/9758f9b45b22498002edba921583499021e8eacb))
- Skip the polyfill for the webkit family ([f411fbc2](https://github.com/extension-js/extension.js/commit/f411fbc26f497ce6f258746f50d39696d5326804))
- Adopt the safari product block for webkit-based runs ([37978ac7](https://github.com/extension-js/extension.js/commit/37978ac7bd288e9a45c034c7d697f5bcbde3e9ff))
- Print a repeated fatal-shape repair once per dev session ([1cd202b3](https://github.com/extension-js/extension.js/commit/1cd202b301e6377a465f44022aeb90c904449532))
- Warn on legacy manifest paths from the author source, per field ([f0aeb2f3](https://github.com/extension-js/extension.js/commit/f0aeb2f3633284a56371b1b1b80bd2b27984dba9))
- Give telemetry a budget that covers a cold TLS handshake ([9c2ab836](https://github.com/extension-js/extension.js/commit/9c2ab8360739d5cd71fa2b8c7469250e25bb9142))
- Derive the create template list from the corpus commit it downloads ([7776859f](https://github.com/extension-js/extension.js/commit/7776859ff4e11da8207e56f41c7635a70c1c576b))
</details>

## 4.0.30 (August 4, 2026)

<details>
<summary>Other changes (3)</summary>

- Refuse consent and identity that arrived with a git clone ([9633df96](https://github.com/extension-js/extension.js/commit/9633df964dab829180df9969b76edb88344a4687))
- Let the MAIN world resolve assets through the bridge base ([fecf687b](https://github.com/extension-js/extension.js/commit/fecf687b7b374ddf5d997b30b8da18788ee64bcc))
- Follow the examples rename to sidebar-monorepo-turborepo in the catalog ([ccaef7ad](https://github.com/extension-js/extension.js/commit/ccaef7ad12ea789167f480b924811340ca1a0ca9))
</details>

## 4.0.29 (August 4, 2026)

- No user-facing changes.

## 4.0.28 (August 3, 2026)

### Fixes

- Guard load-checked HTML entry points in the persist gate ([583ccf43](https://github.com/extension-js/extension.js/commit/583ccf43e384059705892c3e872b6222161ba7e9))
- Harden the built-in theme contrast and per-engine key parity ([111c2a7e](https://github.com/extension-js/extension.js/commit/111c2a7e94228bc5dbaffa6c7f02b27d5257ca7e))

<details>
<summary>Other changes (11)</summary>

- Redirect guarded manifest writes to the platform null device ([f10b44d9](https://github.com/extension-js/extension.js/commit/f10b44d9688efaf94097e74cd3ce231f86f85880))
- Pin the default template corpus to a commit instead of tracking main ([3d831ae6](https://github.com/extension-js/extension.js/commit/3d831ae6ba15f05afc68dbc65988a8a5d93ab4ba))
- Convert hex theme colors for chromium builds instead of refusing ([3424bd2e](https://github.com/extension-js/extension.js/commit/3424bd2e527722e32daa316e4069766f31fa69b5))
- Keep the catalog screenshot out of every scaffold and its store zip ([ee2e9f9b](https://github.com/extension-js/extension.js/commit/ee2e9f9bc101a668b2d70a7d7a8e7008738ae228))
- Make --allow-eval self-sufficient and name it in eval refusals ([490285af](https://github.com/extension-js/extension.js/commit/490285af2a1489a5b29d8942825e9d9580a49d86))
- Refuse a publish that would share a project you are not in ([5b7a971a](https://github.com/extension-js/extension.js/commit/5b7a971a2d0c10c06304761151d832dacfa0e467))
- Drop the template author from scaffolds instead of inheriting it ([d79a49d9](https://github.com/extension-js/extension.js/commit/d79a49d91ecbe171c1e633aaaedf8a3616a836ab))
- Scope the manifest write guard per server and spare read opens ([de3db36b](https://github.com/extension-js/extension.js/commit/de3db36bcb1ed2dd09f87b20f59e9e40d926808b))
- Compare theme_icons by value so identical manifests never diff ([12244e85](https://github.com/extension-js/extension.js/commit/12244e85dfcd24485e6daccd8e961042426ee4bb))
- Declare gecko data_collection_permissions in the built-in extensions ([52497d46](https://github.com/extension-js/extension.js/commit/52497d46b5d20806a934ef6cb7b7125b8b618f75))
- Print the build receipt against the merged output.path ([d0e3c9b6](https://github.com/extension-js/extension.js/commit/d0e3c9b62e7c162c325217679d2b28101fd6cefc))
</details>

## 4.0.27 (August 2, 2026)

### Fixes

- Fix boring line dist classification, name fallback and warn arming ([1805ba79](https://github.com/extension-js/extension.js/commit/1805ba79a14eff10d85d4214a20a26ed35483901))

<details>
<summary>Other changes (34)</summary>

- Let a stale producer re-resolve the live control port from disk ([da701002](https://github.com/extension-js/extension.js/commit/da701002b2698a6bc210f4e351b202d155010a9b))
- Capture listener events on both the chrome and browser namespaces ([2a9809db](https://github.com/extension-js/extension.js/commit/2a9809db5e80dc16e5e180a7eed2d599c6cd90eb))
- Derive uninstall --all paths from installTargets instead of a literal ([54440409](https://github.com/extension-js/extension.js/commit/54440409c81e4acfbe371f963bcc20375086f6db))
- Keep the user extension last when a companion names the same path ([3fac8983](https://github.com/extension-js/extension.js/commit/3fac89830022b72a24ee0c7495b83040c6facefe))
- Type the perfBudgets config read and add it to the public config ([d0ff4a10](https://github.com/extension-js/extension.js/commit/d0ff4a107f47bc6412f761b8132db51f703e01e2))
- Let unset CLI flags fall through to extension.config.js commands ([ef9070e9](https://github.com/extension-js/extension.js/commit/ef9070e91cba630e9bdfcb9e3cf254ebb7a06d61))
- Treat a profile of false or the string false as the system profile ([97d7a123](https://github.com/extension-js/extension.js/commit/97d7a123ed21b5eab33ff4d377a6feca436e55d9))
- Validate DNR rules per rule and fail builds with index and reason ([6f0c5991](https://github.com/extension-js/extension.js/commit/6f0c599155b3429736c11bac390c5f62334c2d9c))
- Capture nested assets paths in the web resources fallback scans ([45e6dc23](https://github.com/extension-js/extension.js/commit/45e6dc2316e0ccb73aa4de673db0c7178edae956))
- Trim the HTML asset cache key, add eviction, throw on deleted HTML ([1ffb7250](https://github.com/extension-js/extension.js/commit/1ffb725002e67efe8675abb22b4fd39fd90a07c0))
- Emit the ?url rule after typed asset rules and fix custom rule checks ([e8973b0f](https://github.com/extension-js/extension.js/commit/e8973b0f60de95fde85462b4f3baf297f2dc5d9a))
- Accept safari identity options in commands.dev and commands.build ([6b781112](https://github.com/extension-js/extension.js/commit/6b781112839070dc763e0caca06e461fc70bcacb))
- Map safari to its own devtools engine and wire the safari binary ([0238a77c](https://github.com/extension-js/extension.js/commit/0238a77c0c5782f8da9907bc0e4c29a919bdf4c4))
- Exempt webkit targets from the chrome WAR match-pattern contract ([8e8d48e4](https://github.com/extension-js/extension.js/commit/8e8d48e432d4af8de0a9d25131f8a0d7fa1aa510))
- Warn when a themed manifest targets safari instead of skipping silently ([38b535b4](https://github.com/extension-js/extension.js/commit/38b535b4a8c665f274ed8fb186434606fa0ff580))
- Give safari ready.json the appex id instead of a chromium hash ([7d3048fe](https://github.com/extension-js/extension.js/commit/7d3048fe815cb6cf43bac29bcc43003fc7ada971))
- Run pnpm optional-dep installs silent to match project installs ([b95f86b1](https://github.com/extension-js/extension.js/commit/b95f86b17b3a28dfa8ef17560d768538cba3c12b))
- Warn when a malformed package.json blanks integration detection ([c37f22d5](https://github.com/extension-js/extension.js/commit/c37f22d5e2267fc9a06dea693fbf33b2158d4463))
- Align Deno scaffolds: deno.lock strip, primary merge, deno.json wins ([27a7fc0f](https://github.com/extension-js/extension.js/commit/27a7fc0f090d6dd33a8da82acb5adfbd41afea94))
- Rewrite store metadata names in one pass so extending names never double ([f51ce9bd](https://github.com/extension-js/extension.js/commit/f51ce9bd3d0d87c77aa627058bcc4b0ccb68a389))
- Keep create failure cleanup away from pre-existing user content ([1b4be860](https://github.com/extension-js/extension.js/commit/1b4be8604932687cd694ffbe2757dad49c0b125f))
- Clean the compiler output path instead of the context dist folder ([b43268af](https://github.com/extension-js/extension.js/commit/b43268afd0ceda66f376d13a0258a2393c52749e))
- Detect the system Edge binary when the lookup exits zero ([8195243a](https://github.com/extension-js/extension.js/commit/8195243aa09f404e6af081e880c2c48c9f87c386))
- Emit one-shot builds into a staging dir and rename into dist on success ([3bde9337](https://github.com/extension-js/extension.js/commit/3bde933746ead9b0fb6d4675516a722a76fd7e84))
- Merge the .extension-js ignore line into adopted project gitignores ([0af35866](https://github.com/extension-js/extension.js/commit/0af35866538cd017ca3adaa4589c5a7688344c4e))
- Gitignore the env files the framework loads in new scaffolds ([cc75991a](https://github.com/extension-js/extension.js/commit/cc75991a2d474cf52314565550489863ff2b9043))
- Deny secrets in the source zip independent of any gitignore ([58b02eb4](https://github.com/extension-js/extension.js/commit/58b02eb4cb73742ab05ea5dca911f327df502237))
- Read the stored device login as the publish token fallback ([ac3f31e1](https://github.com/extension-js/extension.js/commit/ac3f31e1d6d46eb217e2e98d8cdf891f5cc60d2d))
- Bump nine location package pins to the which 6 releases ([5b833eb7](https://github.com/extension-js/extension.js/commit/5b833eb7c5da0f2f3bd138ff3315f9cda2f37466))
- Name the requested template truthfully in the create banner and help ([11f4d779](https://github.com/extension-js/extension.js/commit/11f4d779b42e9e9794dfdc8f4e5f847f152ddd1e))
- Drop copied template lockfiles so npm ci works in a fresh scaffold ([dfe56de1](https://github.com/extension-js/extension.js/commit/dfe56de1a731e8bdd201e6b6caac615923af7a1f))
- Name the browser doctor ran on and keep screenshots out of the zip ([eb766996](https://github.com/extension-js/extension.js/commit/eb7669964cc26a900e1e368300345f05a9afa9c1))
- Report a failed create to telemetry before the process exits ([a941ea6c](https://github.com/extension-js/extension.js/commit/a941ea6c64aa92262414a088accf2b9760c8119e))
- Flush telemetry before exiting so a failure is actually reported ([558c12b4](https://github.com/extension-js/extension.js/commit/558c12b4f82b643ec24beb0e0347826bb6f4bd8d))
</details>

## 4.0.26 (July 31, 2026)

<details>
<summary>Other changes (1)</summary>

- Make init scaffold the init template instead of a different one ([e6768252](https://github.com/extension-js/extension.js/commit/e67682526cd5a1ddcdac2dd300dee4f3cf1f9856))
</details>

## 4.0.25 (July 30, 2026)

### Fixes

- Stop a stored consent from speaking for a pipeline that inherited it ([0efa105c](https://github.com/extension-js/extension.js/commit/0efa105c6a3ecce1ebe090833f97f02f924be2c4))

<details>
<summary>Other changes (3)</summary>

- Show every template name in create help instead of only to agents ([92dfb62b](https://github.com/extension-js/extension.js/commit/92dfb62b1ef2259ac35544784ad6d1e62dc77f27))
- Give the default scaffold its own name, identity, and first commit ([f6adc197](https://github.com/extension-js/extension.js/commit/f6adc197e307437515ccad4933d2b4438cbf94be))
- Tell the reader where to get a token when publish has none ([e79862f3](https://github.com/extension-js/extension.js/commit/e79862f3c974abc100fef3e8be6b918fbafb91df))
</details>

## 4.0.24 (July 30, 2026)

### Fixes

- Stop reporting telemetry from CI, where nobody can consent ([75704161](https://github.com/extension-js/extension.js/commit/75704161ef1a2d6c10367288a59507e084afcc98))

<details>
<summary>Other changes (1)</summary>

- Keep reporting when CI is set but a person has a terminal ([1ebc1356](https://github.com/extension-js/extension.js/commit/1ebc1356183464dfd415083ac7341d1a97dd5b76))
</details>

## 4.0.23 (July 30, 2026)

### Features

- Surface legacy manifest path warnings at scan time, not stats time ([19b0bfd9](https://github.com/extension-js/extension.js/commit/19b0bfd913a096e2714b137befa73d0955956cc2))
- Surface fatal manifest repairs at patch time with one visible line ([b71e2192](https://github.com/extension-js/extension.js/commit/b71e21921bd4979413b212f4dc8130f4ad1159da))

### Fixes

- Stop warning about a port conflict when port 0 asked for any port ([eb2af2bc](https://github.com/extension-js/extension.js/commit/eb2af2bc2f2f25ea28fcd1cfb7ef3258151abf9d))

<details>
<summary>Other changes (8)</summary>

- Print where to share a build and name the sponsor in the README ([ca4d66a8](https://github.com/extension-js/extension.js/commit/ca4d66a8c24829f99bd5cfcad36ee6423d1cfc10))
- Name the sponsor in the README every scaffold keeps ([06831937](https://github.com/extension-js/extension.js/commit/068319371df7333ae1ccc851c4c3fe4039917221))
- Honor commands noBrowser from the file config, flag still wins ([98d1ef47](https://github.com/extension-js/extension.js/commit/98d1ef477569f8880a7bd411b525fd78fdcd0e85))
- Stamp the user extension id on the ready contract for both families ([29b3f035](https://github.com/extension-js/extension.js/commit/29b3f035e86ff3ae0efc0c503b61644459ff504a))
- Warn early that a derived Safari bundle id is shared, drop Apple claim ([1afeb57b](https://github.com/extension-js/extension.js/commit/1afeb57b6532642c0b60ea2e460ffd18e5e9d916))
- Warn when a second dev session targets the same browser dist ([2b49905f](https://github.com/extension-js/extension.js/commit/2b49905f747040f8da590b64bea8ffbeb0db2297))
- Trim snapshot and fallback notices to cause and remedy warn lines ([3b202466](https://github.com/extension-js/extension.js/commit/3b202466c80d78086911152d880bf780f028b94a))
- Route browsers-bundle console output through the human sinks ([70ebd131](https://github.com/extension-js/extension.js/commit/70ebd131aff1875c425d514b2ba89333476e4840))
</details>

## 4.0.22 (July 29, 2026)

### Fixes

- Sweep install messages and move the unpack receipt to success ([9a2681da](https://github.com/extension-js/extension.js/commit/9a2681dabfbca91609a8d23ed2f4febbf0e475d0))
- Sweep CLI helper messages and help headings to the style spec ([6da91b48](https://github.com/extension-js/extension.js/commit/6da91b48866b00ea7f7e035c1228df3aae3256eb))
- Sweep the browsers-lib catalog to the terminal style spec ([310961ca](https://github.com/extension-js/extension.js/commit/310961caa010577af386480c341556638fb367a4))
- Sweep the create catalog to error anatomy and progress voice ([c8222c87](https://github.com/extension-js/extension.js/commit/c8222c8772ed54605f4ad1486fa951b70b8f2026))

<details>
<summary>Other changes (13)</summary>

- Wrap bundler stats blocks in the standard error anatomy ([7604c9f6](https://github.com/extension-js/extension.js/commit/7604c9f60f8b8f2e7de91a4505305a7bae51ede5))
- Render commander parse failures through the error anatomy ([ea9cbdd6](https://github.com/extension-js/extension.js/commit/ea9cbdd65c6d7b9309736c9600c596adfdf47434))
- Reword develop lib messages to spec anatomy and drop dead twins ([501901ac](https://github.com/extension-js/extension.js/commit/501901ac63d448fdc538c205873dd9fe96e68e14))
- Glyph dev-server flow lines and sweep plugin catalog copy ([2ee60594](https://github.com/extension-js/extension.js/commit/2ee6059429d05d459025d9fcfdce416a9da394b6))
- Align web-extension feature catalogs with the error anatomy ([f6bc3918](https://github.com/extension-js/extension.js/commit/f6bc39184b135beb7e3de5c5d5d83352582a7f4d))
- Collapse the build summary into card, asset tree, and one closer ([39f23ebd](https://github.com/extension-js/extension.js/commit/39f23ebd967e7456e301eb87e4a03eaf11b82442))
- Record zip artifacts on the compilation instead of printing early ([e4ab9d25](https://github.com/extension-js/extension.js/commit/e4ab9d254cec3e3806074c15860c3450a3011247))
- Render build errors once by skipping the raw renderer under build ([455319ad](https://github.com/extension-js/extension.js/commit/455319ad2aaf889e5aa178d8e41020e59252b3e3))
- Collapse the home dir in the fallback card Output row ([feaf44ed](https://github.com/extension-js/extension.js/commit/feaf44edd003a8df29086022eb53496bdda7df34))
- Give the no-browser card an Output row, one mode marker, update hint ([899c3c3f](https://github.com/extension-js/extension.js/commit/899c3c3f1d3cbe7d8b5b8aec89ff5bc965574ef4))
- Move the resolved binary onto the card with provenance rows ([6341dc66](https://github.com/extension-js/extension.js/commit/6341dc66e03e682f518210112111c467ad819625))
- Unify the ready line wording and move it to the success channel ([c8267a1b](https://github.com/extension-js/extension.js/commit/c8267a1b9cd737f71864c8edb9db89c3c3ef2bd4))
- Print the compile line immediately and drop successfully from it ([67f16a80](https://github.com/extension-js/extension.js/commit/67f16a80289a1d7ac355f04e1bcbc80448c4e208))
</details>

## 4.0.21 (July 29, 2026)

<details>
<summary>Other changes (3)</summary>

- Report a chromium session that cannot confirm the extension loaded ([3cfbc95e](https://github.com/extension-js/extension.js/commit/3cfbc95eaaf84d4f82740aaeb0a9d06f7ba720a1))
- Print one browser row spelling across dev start preview build ([fda13f98](https://github.com/extension-js/extension.js/commit/fda13f98e47b3672f6386e983a5255c850d4cecd))
- Honor explicit zip filenames and name written zips on stdout ([91f7ee36](https://github.com/extension-js/extension.js/commit/91f7ee362d585173d24198ddb2741909838c6b47))
</details>

## 4.0.20 (July 28, 2026)

### Features

- Add a capabilities command answering versions and json-capable commands ([3d2eff57](https://github.com/extension-js/extension.js/commit/3d2eff57d61755a546c7648b6809b23ccc6b5a1f))

<details>
<summary>Other changes (16)</summary>

- Report inspect refused targets as TargetNotFound like eval ([e6eb2b5b](https://github.com/extension-js/extension.js/commit/e6eb2b5b03cc8e4336be4c729f098cfe8854b45c))
- Frame every CLI exit path as one stdout envelope with structured refs ([5979f60b](https://github.com/extension-js/extension.js/commit/5979f60b8d2f6ff35b8362a116f903f2f5c9b248))
- Stamp profile path and browser pid, publish profile and dist helpers ([5b980075](https://github.com/extension-js/extension.js/commit/5b98007579a96817cc81b701b0cdd2cfaddfcd6d))
- Publish the whole ready contract and its type from the bridge entry ([08b1d1ed](https://github.com/extension-js/extension.js/commit/08b1d1ed209ab0a8e4f9cd82c98c247621781f00))
- Mint the documented eval hint on guest-throw failures ([6e68f67c](https://github.com/extension-js/extension.js/commit/6e68f67cd41ac5f0be68033897b65bbbf4720be6))
- Report the resolved build mode in the JSON envelope ([5fdc2a3f](https://github.com/extension-js/extension.js/commit/5fdc2a3f20b71a511b8e33d8e744023221723334))
- Name eval refusals on the wire and map unreachable targets ([6ccb3822](https://github.com/extension-js/extension.js/commit/6ccb382205bb594bbfec344943bc0042aaafeab6))
- Hand the WebSocket close code and reason to BridgeConsumer callers ([0f2b2d1b](https://github.com/extension-js/extension.js/commit/0f2b2d1b43c038cf86337805a9c43c9d8b9e16d1))
- Name open refusals on the wire so consumers stop matching prose ([c0b632b7](https://github.com/extension-js/extension.js/commit/c0b632b7f22ca07036bae121fabc273848b78410))
- Record engine-loaded companion extension ids in ready.json ([2f02e176](https://github.com/extension-js/extension.js/commit/2f02e1761e35ce26f27f119a0b184fb2e64c3f22))
- Reach the shipped dist contract through a package exports entry ([e841b404](https://github.com/extension-js/extension.js/commit/e841b40409a8a2a7005c7f99e4d78efcf2f1a309))
- Publish a browser-safe contracts entry with zero-import wire constants ([cbeaa8a9](https://github.com/extension-js/extension.js/commit/cbeaa8a9645ce706a35f2fa957acf65d976ba8cc))
- Name the theme image in the missing theme-image build error ([9b46f386](https://github.com/extension-js/extension.js/commit/9b46f386603af470f1fac088f83506ebc64a9584))
- Scope the MV2 install warning to manifests Chrome actually refuses ([8325a2bf](https://github.com/extension-js/extension.js/commit/8325a2bfe00df33158f6b3e45fe30e8e7c2df99e))
- Fail chromium builds over theme color values Chrome refuses at load ([bbe2548d](https://github.com/extension-js/extension.js/commit/bbe2548d8ad81473327e4794e7af3d8a286b4cde))
- Match Chrome's message-name charset in the manifest placeholder scan ([014bdb5f](https://github.com/extension-js/extension.js/commit/014bdb5f9ac42eb34ee75c8900474a9bd88e1270))
</details>

## 4.0.19 (July 28, 2026)

<details>
<summary>Other changes (5)</summary>

- Publish the log ranking and the control close codes ([f5ee7e9c](https://github.com/extension-js/extension.js/commit/f5ee7e9ccff87d7a35fdc84417aeb4d80a9a3b5c))
- Rename treeWithDistFilesBrowser to repair the missing separator ([1e1cdb07](https://github.com/extension-js/extension.js/commit/1e1cdb0712d80ab525527496740a8ce3d462fa69))
- Move the chromium profile path from the debug stream to the card ([a7984212](https://github.com/extension-js/extension.js/commit/a7984212fc8122b7634a7d7cc04cca7964183c14))
- Let a library caller package Safari and read what the build made ([e624505a](https://github.com/extension-js/extension.js/commit/e624505a3b479acd98c290adab8f55eceda968a8))
- Keep companion extensions out of the source zip ([1b6b90bd](https://github.com/extension-js/extension.js/commit/1b6b90bd1fc14c4e83a8c007f444462c24646726))
</details>

## 4.0.18 (July 27, 2026)

<details>
<summary>Other changes (1)</summary>

- Bump postcss to 8.5.18 for the source-map path traversal fix ([1b7b2a8c](https://github.com/extension-js/extension.js/commit/1b7b2a8c9c07b7219307fd20df101e9f7e5eb690))
</details>

## 4.0.17 (July 27, 2026)

### Features

- Add the schema-1 result envelope and its contract spec ([877a56ba](https://github.com/extension-js/extension.js/commit/877a56ba1b3c0c2035d0c75796808836e68b81d8))
- Add --debug and hide the author-mode alias behind it ([4ec7558a](https://github.com/extension-js/extension.js/commit/4ec7558a20eb7e689d6750662f8a6439e0e8ff89))

### Fixes

- Resolve the artifact noun through one rule for every browser ([7da4f6de](https://github.com/extension-js/extension.js/commit/7da4f6de1478c6136d0279aa9d6cad8836254d7e))

<details>
<summary>Other changes (25)</summary>

- Describe --silent truthfully and drop preview's unwired host flags ([5cd4d123](https://github.com/extension-js/extension.js/commit/5cd4d1237cf2da9e272e583e85cb9195fc6496ca))
- Complete the error code table and ship its golden envelopes ([782a2cdc](https://github.com/extension-js/extension.js/commit/782a2cdc0391c656e354534f60cdb6fc6041db14))
- Rewrite browser runner messages to the imperative standard ([0ca79c34](https://github.com/extension-js/extension.js/commit/0ca79c34106fb210a27f5c37db3df54950ab2b92))
- Rewrite develop core messages to the imperative standard ([37c16254](https://github.com/extension-js/extension.js/commit/37c162547e7be5d9e540c99e5365281f20bb4829))
- Rewrite CLI helper messages to the imperative standard ([092691e1](https://github.com/extension-js/extension.js/commit/092691e14a23239c62097ecf6f84d86b7d9cd296))
- Rewrite web-extension feature messages to the imperative standard ([81924644](https://github.com/extension-js/extension.js/commit/819246441cad777b5632bc09da5b8d88b999f3fd))
- Rewrite develop leaf-plugin messages to the imperative standard ([f81b968e](https://github.com/extension-js/extension.js/commit/f81b968ebb2eb50b8b86279c91e4f8bf66291855))
- Print the card first on every path and retire the banner event ([01d7ee81](https://github.com/extension-js/extension.js/commit/01d7ee8150fc4c85a80a66f1672bd18ce60e33c5))
- Map the legacy format flags onto --output and free the dev failure frame ([dd6bf6e7](https://github.com/extension-js/extension.js/commit/dd6bf6e706293a6bd7229cbba3eb6bed4b0e7e23))
- Ship the envelope contract inside the extension-develop package ([a0dbb1af](https://github.com/extension-js/extension.js/commit/a0dbb1afe1f9399414f1d9ede4ed8ff91b631dad))
- Advertise schema-1 support in the ready contract ([cea4f029](https://github.com/extension-js/extension.js/commit/cea4f029af6d26e95c4af4cb65e86cf33882b323))
- Generate the help center from the command table ([99a88ff2](https://github.com/extension-js/extension.js/commit/99a88ff2418f05b3b36539f97f6597e3b7c08108))
- Move internal steps to the debug channel across develop ([67caa0db](https://github.com/extension-js/extension.js/commit/67caa0dbfdccf16de324c63c8ab2dd504befabd6))
- Print the card before launch work and stamp profile locks ([d026f017](https://github.com/extension-js/extension.js/commit/d026f017f6ad43f8d49ad88e7a8ea4c3a7b08700))
- Emit the result envelope from every terminating command ([8917a32d](https://github.com/extension-js/extension.js/commit/8917a32d28cd1fd97e8324869d6d65375ca1f742))
- Stream the dev session lifecycle as schema-1 NDJSON frames ([d28aa615](https://github.com/extension-js/extension.js/commit/d28aa615ca264009e985e29b7dd32171d438fb11))
- Seed the error code table for the remaining commands ([e91221f9](https://github.com/extension-js/extension.js/commit/e91221f9a31a436155c726dc550dc598a68c0069))
- Emit the result envelope from build under --output json ([7c3f20e9](https://github.com/extension-js/extension.js/commit/7c3f20e9b4298fc6d941761debb3bcc9609293f6))
- Describe every command once, in the imperative mood ([0615bf25](https://github.com/extension-js/extension.js/commit/0615bf25ff0c7c23beb8987c05f3a1a73b5eff4a))
- Print the card before the ready line in no-browser mode ([6ea73aa9](https://github.com/extension-js/extension.js/commit/6ea73aa907003e32328e1289c6e86358e8b70e96))
- Render every Extension.js card through one renderer ([c63ec7b3](https://github.com/extension-js/extension.js/commit/c63ec7b317d2108e8da7dc54b8ca31f918dddab6))
- Point the debug docs at the flag that actually works ([20ab2c36](https://github.com/extension-js/extension.js/commit/20ab2c363a9844639a19ef9ffb66cca1e6b1cccc))
- Drop the Author says prefix and move errors onto the glyph ([c44c9eae](https://github.com/extension-js/extension.js/commit/c44c9eaeff5b08b76a762f1460cd3dee9f9a1f81))
- Let commands report vendor and wait failures themselves ([4a26aff0](https://github.com/extension-js/extension.js/commit/4a26aff0162aba1f849ee5863d86cc03bc909691))
- Send first-run and update notices to stderr ([7742e4cf](https://github.com/extension-js/extension.js/commit/7742e4cf9a647256a9d9a101161ca9b020c14708))
</details>

## 4.0.16 (July 24, 2026)

<details>
<summary>Other changes (10)</summary>

- Stamp template provenance into scaffolds and CreateResult ([7333b399](https://github.com/extension-js/extension.js/commit/7333b399edbfee71b17eb2cfd2d9de3bf0bf6a2f))
- Accept a commit SHA or tag for the template corpus ref ([1dffd4cd](https://github.com/extension-js/extension.js/commit/1dffd4cdc622b7e2c3f2a735e5ac98331e6d078d))
- Fall back to the framework logo when a welcome icon fails to load ([0ef0592c](https://github.com/extension-js/extension.js/commit/0ef0592c296b80e69738bc8a3b16f41305a5b24e))
- Recover a refused dev session once the browser accepts the extension ([4d568d71](https://github.com/extension-js/extension.js/commit/4d568d71879d6b372bb3a73338b1e843de096e5f))
- Report a Firefox add-on refusal and let the engine re-offer the dist ([d69cc932](https://github.com/extension-js/extension.js/commit/d69cc93225779eb1cb4386d91e658ec22c7c02fa))
- Report Chrome refusing to load the extension instead of ready ([c2ed1ee5](https://github.com/extension-js/extension.js/commit/c2ed1ee5f9ecad39666d0a825e0c8455ea3e1f36))
- Match the missing-JSON message to whether the build actually fails ([001ae301](https://github.com/extension-js/extension.js/commit/001ae301c7afb7cf3711c21bf12a8bf86a8b3084))
- Leave static themes uninstrumented in dev on Firefox too ([4bde2c4f](https://github.com/extension-js/extension.js/commit/4bde2c4f5180cbfef24f9b46cfd116df5201f46a))
- Honor EXTENSION_HEADLESS so automated runs never steal focus ([8ce8be25](https://github.com/extension-js/extension.js/commit/8ce8be25d781728c77eabb74480879d67b081b9d))
- Fail the build on missing theme images, warn on 0-byte ones ([fe08a437](https://github.com/extension-js/extension.js/commit/fe08a437d8a9de6f62b4eb983ef3e20db6d084dc))
</details>

## 4.0.15 (July 23, 2026)

<details>
<summary>Other changes (2)</summary>

- Drain stdout before exit so piped --output json frames arrive intact ([3e78dada](https://github.com/extension-js/extension.js/commit/3e78dadab810ef9bf8fd70b9a50cff3bca3180f1))
- Align log/event runId with ready.json and publish Firefox rdpPort ([f6a639fd](https://github.com/extension-js/extension.js/commit/f6a639fd842e217e7c3b96b31970009cbc9e393e))
</details>

## 4.0.14 (July 21, 2026)

### Fixes

- Guard the CLI on Node < 22.12 with a clear version error ([06930647](https://github.com/extension-js/extension.js/commit/069306474494cb5db291d4208a04ada52567c1a5))
- Fix eval executor: surface contexts, CSP honesty, Gecko callback APIs ([2c386c58](https://github.com/extension-js/extension.js/commit/2c386c584968156c34c275ef11a5b6b0f6a1ad80))
- Fix Firefox storage bridge and surface uncaught dev-log errors ([b9381fb6](https://github.com/extension-js/extension.js/commit/b9381fb63a48be0ca9a843f51da0356c0eb71ca0))

<details>
<summary>Other changes (19)</summary>

- Scaffold the AMO data-collection key; warn on key-less Firefox builds ([c3edd7cb](https://github.com/extension-js/extension.js/commit/c3edd7cb3c106c82d3a1936487ff5d7cbc95f02a))
- Keep the watcher alive when a mid-save manifest is invalid JSON ([0a7e4de5](https://github.com/extension-js/extension.js/commit/0a7e4de5fab4eb90481fb9c8b8739b9944d3b6a6))
- Self-ignore dist/extension-js so session state never gets committed ([485e8aae](https://github.com/extension-js/extension.js/commit/485e8aae5deedfe09e54bcbade866e61a8b84fc0))
- Persist the build summary contract for hosts that shell out to build ([998ba33f](https://github.com/extension-js/extension.js/commit/998ba33f6582a067522fc59a16a0012add5b25e1))
- Route browser-generated CDP Log warnings into the bridge log pipeline ([f28cae7a](https://github.com/extension-js/extension.js/commit/f28cae7ae81330b16f16e1b83ddc3df28ed04a73))
- Honesty cluster: doctor unknown verdict, stub warning text, zip locale ([e82edf95](https://github.com/extension-js/extension.js/commit/e82edf95eaabff233d2cedaff1e098b6e531d32a))
- Reach url-override extension pages via the surface relay ([a593d3e1](https://github.com/extension-js/extension.js/commit/a593d3e1b009e41293dd6b65cd0e2d108a9dc6b1))
- Keep MV2 dev background persistent and drop stale Firefox startupCache ([2c973280](https://github.com/extension-js/extension.js/commit/2c9732803a8d8f29b332bd8fca689322f5bb15d7))
- Warn when user code relies on dev-injected permissions, align MV2 set ([db244e82](https://github.com/extension-js/extension.js/commit/db244e8298fffafea6017fdbecf77811835b8ca0))
- Never rewrite a live dev session contract from build/preview/start ([1b787ac4](https://github.com/extension-js/extension.js/commit/1b787ac4a27b85c64c0aeec755dc0edac2fbafae))
- Stamp unexpected browser exits for Firefox and preview, flip run-only ([68eb64e4](https://github.com/extension-js/extension.js/commit/68eb64e47fca8ff9124b8342ab05b28d2b28b01f))
- Stamp ready.json stopped at watch close and keep errored manifests watched ([9dc071b5](https://github.com/extension-js/extension.js/commit/9dc071b518451ca7ac1c08dfc377e6bd03081af4))
- Trace offscreen.createDocument urls so offscreen documents ship in dist ([3b121530](https://github.com/extension-js/extension.js/commit/3b12153033cabafa40f5c28adfa59cad65441229))
- Give the browser connection errors a cause and a next step ([da7b91a4](https://github.com/extension-js/extension.js/commit/da7b91a4a5097a640605183825e625f9ca8d7839))
- Replace the 23.6MB typescript dependency with rspack's swc and acorn ([694b1970](https://github.com/extension-js/extension.js/commit/694b1970fad4838215e794c32dbe37b6f6c19659))
- Scaffold moduleResolution bundler; node is gone in TypeScript 7 ([fe126c7e](https://github.com/extension-js/extension.js/commit/fe126c7e0a8f48d1f0f9bd3a81a0af2a48b07998))
- Split typescript: runtime stays on 6.x, tooling moves to 7.0.2 ([f0fa2169](https://github.com/extension-js/extension.js/commit/f0fa216997d38fe6712d9ab2303d59c28d2af812))
- Fetch create templates via codeload tarball, not a full git clone ([2fc5bd58](https://github.com/extension-js/extension.js/commit/2fc5bd58a1cc2abd3b46172e4c1a255bf5524159))
- Pin a resolved engine version in scaffolds instead of floating latest ([283b4ab9](https://github.com/extension-js/extension.js/commit/283b4ab959f3a23940550fd72ca146afcd150cb3))
</details>

## 4.0.13 (July 19, 2026)

### Features

- Add --no-polyfill, emit extension-develop dts, fix stale --source help ([176dcbc6](https://github.com/extension-js/extension.js/commit/176dcbc6d119e5e5d73b122bef0caa3dc1fca2a1))
- Add --parent-pid watchdog so leaked dev servers die with their owner ([d621db4c](https://github.com/extension-js/extension.js/commit/d621db4ce573afeb72c0cc7c3a6b9f3dbaf93753))

### Fixes

- Resolve HMR runtime from @rspack/core so Yarn PnP resolves it (#486) ([c8921028](https://github.com/extension-js/extension.js/commit/c89210285ef3d248979125ae2c49c91c1414fdbf))
- Resolve browser-prefixed world keys before MAIN-world bridge compilation ([6a28451e](https://github.com/extension-js/extension.js/commit/6a28451e610d8dc7096e951137f0ff1fe17a1ec6))

<details>
<summary>Other changes (3)</summary>

- Prune superseded hot-update generations from the loadable dev dist ([c4c9712f](https://github.com/extension-js/extension.js/commit/c4c9712fd3a9b9a2fdd197f4dd70145a8bc35e71))
- Stamp real command + versions in ready.json; per-run events.ndjson ([14a148a3](https://github.com/extension-js/extension.js/commit/14a148a367edc62e0756bf65a9fb49aa606569a4))
- Slim feature-scripts: drop dead shims, unify compilation issue reporting ([9753ac78](https://github.com/extension-js/extension.js/commit/9753ac78d2db28979c06a2a9d2cfed2a8b2fef14))
</details>

## 4.0.12 (July 17, 2026)

- **`extension doctor`**, one command that walks a dev session's control-channel legs (ready contract, server process, ports, token, executor, browser) and names the first failing one with a fix. Agents get `--output json`.
- **Fork-browser fixes**, waterfox/librewolf now get Firefox-shaped `web_accessible_resources`, and brave/opera/vivaldi/yandex now get the MV2-deprecation warning Chromium targets already had.
- **Clearer control-channel errors**, "no executor connected" and eval "Forbidden" now say *why* (stale service worker mid-resync, browser still launching, missing/mismatched eval token) instead of a catch-all.

### Fixes

- Stop claiming Preact HMR in author-mode summary and dev help ([c541e389](https://github.com/extension-js/extension.js/commit/c541e3899f09b08c46e6ead6f88d91f396f3bc4d))
- Repair named commands missing descriptions Chrome refuses to load ([f3f7ef04](https://github.com/extension-js/extension.js/commit/f3f7ef0497fdbede4d1101317761974597760a28))

<details>
<summary>Other changes (8)</summary>

- Trace webpack numeric chunks + runtime-set HTML surfaces into dist ([af7d01dc](https://github.com/extension-js/extension.js/commit/af7d01dc825b40127cc2a9dbda326866b8f943dc))
- Log Firefox RDP connect retries and name the port on give-up ([6df40b3c](https://github.com/extension-js/extension.js/commit/6df40b3c0dd8ed7247f2c1cb9f474035c07462e7))
- Bridge classic page-script globals to window for inline consumers ([03ab02f0](https://github.com/extension-js/extension.js/commit/03ab02f0e9410a35b64a328457ebf56e92b2be31))
- Root-absolute refs: ship JS import closure, fix manifest page targets ([93b91eb9](https://github.com/extension-js/extension.js/commit/93b91eb94c1593b78d1a4c5abbd6dfa640cc6bde))
- Resync bundled javascript template: top-level setPanelBehavior fix ([16244387](https://github.com/extension-js/extension.js/commit/16244387be8a0db88c705e86d3ef5f1d90a97883))
- Reject failed builds as promises; process.exit(1) only via CLI opt-in ([28444e30](https://github.com/extension-js/extension.js/commit/28444e30c36251488daa653410322202f6f30e60))
- Leave unresolvable bare require() verbatim instead of failing the build ([0e350461](https://github.com/extension-js/extension.js/commit/0e350461eb5c4fdaf43afb899d100aa7f409ee31))
- Canonicalize supported-surface lists; promote deno to full peer ([b92e379f](https://github.com/extension-js/extension.js/commit/b92e379f60f913352c9668953f87291b40c2f0d1))
</details>

## 4.0.11 (July 17, 2026)

### Features

- Surface Safari xcrun/xcodebuild output; build skips packaging off-macOS ([d85bda2d](https://github.com/extension-js/extension.js/commit/d85bda2d241f8d22db865186f12f6908ee2b5949))

### Fixes

- Resolve safari:/webkit: manifest prefixes; warn before project regen ([627a47ed](https://github.com/extension-js/extension.js/commit/627a47ed57028d20ce24c8632613d0243125e992))
- Repair missing version and CSP unsafe-inline; diagnose unsupported MV ([752d7b41](https://github.com/extension-js/extension.js/commit/752d7b419c1779bd7b04671165c9f62e2529cdad))

<details>
<summary>Other changes (5)</summary>

- Align Safari app/appex bundle ids to --bundle-id after conversion ([92f52393](https://github.com/extension-js/extension.js/commit/92f52393a1e91b9f8ad1b84e26ff94758ae1b2ab))
- Safari status to Alpha; install explains Xcode instead of a binary ([f0e1476f](https://github.com/extension-js/extension.js/commit/f0e1476fd24df5a158442a828268e88a118eebe4))
- Wire Safari identity options: --bundle-id/--app-name + config support ([e807425e](https://github.com/extension-js/extension.js/commit/e807425e3fb9690468d0e424129473bf51c0ffbd))
- Record Safari converter as a non-surface for manifest refusals ([61ea1b2d](https://github.com/extension-js/extension.js/commit/61ea1b2da510c7b787fac6969dfd5bc208bd2500))
- Diagnose live-verified Chrome manifest refusals; repair bad names ([f847bf04](https://github.com/extension-js/extension.js/commit/f847bf04c847ce7a43ba5bf4224f58218694edbf))
</details>

## 4.0.10 (July 15, 2026)

### Fixes

- Stop emitting assets on errored compiles so dist keeps last-good ([c892604b](https://github.com/extension-js/extension.js/commit/c892604b8ff07da2e4dd24a54c95a1da74447128))

<details>
<summary>Other changes (4)</summary>

- Ship real compile-error text in ready.json and events.ndjson ([c240e957](https://github.com/extension-js/extension.js/commit/c240e957c1aee0b45c287de6f5db370460027c8a))
- Print dev command failures cleanly without a stack trace ([43da7705](https://github.com/extension-js/extension.js/commit/43da7705964f95375e1ec80b10782d48f050838a))
- Latch content-script reloads until the SW acks, replay on hello ([3ba10bef](https://github.com/extension-js/extension.js/commit/3ba10befcd8e219a383bf027282651b01633958d))
- Warn per file when scss/less ship uncompiled without their compiler ([2b13c69e](https://github.com/extension-js/extension.js/commit/2b13c69e1966bb01d6ce5abcdbff53443be8b8d0))
</details>

## 4.0.9 (July 13, 2026)

### Fixes

- Stop killing the dev browser on CDP stalls; surface its death ([6efb433b](https://github.com/extension-js/extension.js/commit/6efb433b1558d3f7d32c101161068bb618c90ff2))
- Stop flagging wildcard ports in match patterns as launch refusals ([45919bda](https://github.com/extension-js/extension.js/commit/45919bdafda1d87495d87e382d00c6b8a845dcd6))
- Resolve root-absolute CSS url() from the extension root ([0528f719](https://github.com/extension-js/extension.js/commit/0528f719b9f69d74a1de4b877f0117e168052a26))
- Resolve root-absolute refs and TS NodeNext .js import specifiers ([0489ee2f](https://github.com/extension-js/extension.js/commit/0489ee2fa6488d618d7b8ac4e5206a8e9055e772))
- Stop flagging query strings and fragments as launch refusals ([867e9cfa](https://github.com/extension-js/extension.js/commit/867e9cfa5756abeecc918dd7560b042fc654b982))

<details>
<summary>Other changes (8)</summary>

- Loosen dev connect-src for the resolved connectable host ([17387584](https://github.com/extension-js/extension.js/commit/17387584314d8b50aca67088a56f68e7b16cd89c))
- Tolerate dead CSS url() refs; type-strip TS in classic-concat ([3f897b86](https://github.com/extension-js/extension.js/commit/3f897b86cb64bbb8bd0997849a937c86825673c8))
- Ship console-relay logs over a named Port to kill message loops ([25b8fc3d](https://github.com/extension-js/extension.js/commit/25b8fc3d06ff7e26faa4a063e690bd47243fe78c))
- Auto-install with --ignore-scripts; warn on dead HTML refs ([f814c5a6](https://github.com/extension-js/extension.js/commit/f814c5a6f9cdacfab5bc30c37975dcce57628663))
- Isolate devtools overlay shadow host from page styles ([9c820490](https://github.com/extension-js/extension.js/commit/9c82049023662c91bc3b5e1cbc8b258d6bcabc37))
- Raise RUST_MIN_STACK to 256MB so deep ASTs do not SIGILL rspack ([6bb690d7](https://github.com/extension-js/extension.js/commit/6bb690d7cc64ba35f8bab4a62fa1973eea1e6ff3))
- Dedupe files listed twice in one content_scripts js array ([a92ea492](https://github.com/extension-js/extension.js/commit/a92ea4926be5eb7a2fd736c31cf2601834159741))
- Content-hash dev asset names to stop same-basename collisions ([448908d4](https://github.com/extension-js/extension.js/commit/448908d49dbc1fc3acd25012f631dd6375237b4f))
</details>

## 4.0.8 (July 12, 2026)

### Features

- Add EXTENSION_BROWSER_FLAGS env pass-through for launch flags ([9caff479](https://github.com/extension-js/extension.js/commit/9caff479e4a916a261be5d219ab0cbd635a7f060))

### Fixes

- Stop flagging explicit ports in match patterns as launch refusals ([4173b78b](https://github.com/extension-js/extension.js/commit/4173b78beab1b57b58daf7583c4c515569bce8d2))
- Repair 0-byte manifest icons and diagnose unloadable icons at launch ([7f8b05c3](https://github.com/extension-js/extension.js/commit/7f8b05c36e9cefcbb27c4fb83614c3547834d052))
- Repair non-numeric manifest version strings at emission ([6317ef87](https://github.com/extension-js/extension.js/commit/6317ef8728a0e0a826994b2a2a667a32cba72dc1))
- Resolve root-URL HTML refs against the manifest root, not dist ([dc74367c](https://github.com/extension-js/extension.js/commit/dc74367c3c7f79f3f1b55161fcc49090f3664e77))
- Repair manifest shapes Chrome refuses and diagnose MV2 on Chromium ([7e31834c](https://github.com/extension-js/extension.js/commit/7e31834cb6f39a3062f722ce150693e4cb72887f))
- Harden dev reload delivery: empty background, CSP origins, load errors ([c6ef6b09](https://github.com/extension-js/extension.js/commit/c6ef6b09a16dca8fd1e9a4e07ff2bfb6100c736c))

<details>
<summary>Other changes (26)</summary>

- Fan shared SW+content module edits to both reload paths and heal tabs ([2d28ad77](https://github.com/extension-js/extension.js/commit/2d28ad77674c3864057decdbc93bc1646176ba2e))
- Pick the HTML HMR API by the source's own module syntax ([9ac1c807](https://github.com/extension-js/extension.js/commit/9ac1c8076ab092c94c2c68a4d78f11dd700d4b87))
- Name the manifest shapes Chrome silently refuses at launch ([e94bd3ac](https://github.com/extension-js/extension.js/commit/e94bd3ac652553d42637dad555c7e5c1cc9b4c8f))
- Strip the UTF-8 BOM before the manifest read in emit-html-file ([87ddc2f5](https://github.com/extension-js/extension.js/commit/87ddc2f5855f7ea1cda76fa46e840c3d81f91fe1))
- Ignore watch paths by segment instead of substring ([be8d67f2](https://github.com/extension-js/extension.js/commit/be8d67f214a0c6ed1d2aa12dce25e2a04702aacb))
- Warn at launch on match patterns with query, fragment, or port ([ea841d70](https://github.com/extension-js/extension.js/commit/ea841d70220de570086e7e4ef171771fee6db10f))
- Diagnose Firefox-style MV3 background.scripts at Chromium launch ([782df586](https://github.com/extension-js/extension.js/commit/782df586bde16e68a5ec9fbb890cdb55a47466c7))
- Inject module.hot into script-parsed page scripts, not import.meta ([8cb2cd80](https://github.com/extension-js/extension.js/commit/8cb2cd80eb829cb677de8ff2bf6efec35acb3079))
- Keep import(chrome.runtime.getURL(...)) native in emitted bundles ([ed6e55e0](https://github.com/extension-js/extension.js/commit/ed6e55e03bb70ff269677bf557153e4e04a604d9))
- Ship the static import closure of runtime-traced modules ([8c470d5b](https://github.com/extension-js/extension.js/commit/8c470d5b144f9ae72cc6a53e7b4d8f1b9a75471a))
- Fail the build when an emitted content script does not parse ([b362b4da](https://github.com/extension-js/extension.js/commit/b362b4da027f3b0c5fb3fba11b051a58b1ce85cc))
- Honor exclude_matches in dev reinjection and re-registration ([43c1085f](https://github.com/extension-js/extension.js/commit/43c1085f0fa47ece8e59a3f9b7ad1f36ce2ead30))
- Keep dev reloads deliverable to idle MV3 service workers ([8ebf6137](https://github.com/extension-js/extension.js/commit/8ebf6137aaea6e62d582a98d1b48a09ac44bbcd0))
- Point css-only content_scripts groups at the emitted entry chunk ([f91fea21](https://github.com/extension-js/extension.js/commit/f91fea2192d7c820d9813fd2ad499ddea3ab7b37))
- Compare requested vs resolved dev-server ports numerically ([7415a637](https://github.com/extension-js/extension.js/commit/7415a637e01ccd6e402ee7832b09e9690e4449b6))
- Name the resolved browser binary and stop stale snapshot outranking ([e969338b](https://github.com/extension-js/extension.js/commit/e969338bc4773f1a8b75782406aa8c7ada4e4292))
- Survive Chromium 152 dev reloads and merge repeated feature switches ([6bd5f132](https://github.com/extension-js/extension.js/commit/6bd5f132108eef5a38a8824e99c77830dff4bf4d))
- Bound the telemetry audit log with a size-cap rotation ([74fbd2f3](https://github.com/extension-js/extension.js/commit/74fbd2f30580275ada2f8632f3ae66ab79970cef))
- Scaffold deno.jsonc and make the toolchain manifest-agnostic (#482) ([380df447](https://github.com/extension-js/extension.js/commit/380df447decbad018e41fe2005adaeb506cfb6dd))
- Persist the dev control port outside dist for SW resync (#484) ([1e244dba](https://github.com/extension-js/extension.js/commit/1e244dba32763f3302754c9e0cd4837608b6deaa))
- Classify dev reloads by chunk graph and clamp asset names to output dir ([602665e4](https://github.com/extension-js/extension.js/commit/602665e4158e9df8300c6df9f910733a2dfef6ad))
- Identify dev-server runtime modules by content, not require position ([52030431](https://github.com/extension-js/extension.js/commit/52030431f21141a0f4740a93900e76a85ec66876))
- Fall back to manifest directory when a project has no package.json ([7ce9fe4d](https://github.com/extension-js/extension.js/commit/7ce9fe4dcce0820e14d863b539a703d74967af99))
- Always rebuild bundled companion extensions; fix CDP port from --port 0 ([1c2c3819](https://github.com/extension-js/extension.js/commit/1c2c38197b7a6318cc3774552af725458480d3eb))
- Qualify content-script wrapper ownership by extension id ([2719d532](https://github.com/extension-js/extension.js/commit/2719d5327f652569a04f24d4748dfbcdfe6d1451))
- Trace chrome.runtime.getURL literal targets into dist ([f4dc68f6](https://github.com/extension-js/extension.js/commit/f4dc68f66d03ed28b30be5795984ec3c90d1266b))
</details>

## 4.0.7 (July 11, 2026)

### Fixes

- Resolve PostCSS config string plugins project-first so CLI installs outside the project can load them ([bcde64e5](https://github.com/extension-js/extension.js/commit/bcde64e566dd6a20068329be917de77021ca6ad4))
- Resolve .env files family-wide and make undefined env vars safe ([f6751f35](https://github.com/extension-js/extension.js/commit/f6751f3533b917b20a36ffdc80046a1e26c407cf))

<details>
<summary>Other changes (8)</summary>

- Fail the build when manifest page surfaces (popup, options, overrides, devtools) point at missing files ([0dc7c5e0](https://github.com/extension-js/extension.js/commit/0dc7c5e0db0e18d526b53768d842494cbb5d43ad))
- Trace runtime-fetched package files into dist and keep executeScript tracing alive past multi-KB template literals ([4b231953](https://github.com/extension-js/extension.js/commit/4b2319534afffc5b1c8a8f69b0c108d3e4bd0a54))
- Confine project auto-install to the project dir and fall back to npm when the resolved package manager fails ([171f39e6](https://github.com/extension-js/extension.js/commit/171f39e6ac55186a6080dfd33302cb8f06223a80))
- Type ?inline stylesheet imports as asset/source so Vue custom-element styles resolve to CSS strings ([91300e97](https://github.com/extension-js/extension.js/commit/91300e976245feda60a223c18ac7fc364453ab48))
- Match link rel as a token list so shortcut icon assets stay static instead of becoming phantom stylesheet modules ([e417019c](https://github.com/extension-js/extension.js/commit/e417019cbd682955c6c3320990b0a800ff758ac3))
- Update all *-location dependencies ([ea5e976b](https://github.com/extension-js/extension.js/commit/ea5e976b419a2381f42703a6364da75b3ab82b5d))
- Concatenate classic multi-script HTML pages into one shared scope ([6e48adf3](https://github.com/extension-js/extension.js/commit/6e48adf3d428af4cea1f4edbf5ef80eb52efc902))
- Trace importScripts deps and executeScript file payloads into dist ([0af83fef](https://github.com/extension-js/extension.js/commit/0af83fefabaa8bf6342e43186c58e95bf0e0d68d))
</details>

## 4.0.6 (July 7, 2026)

<details>
<summary>Other changes (2)</summary>

- Fall back to any managed chromium-family binary when the requested chrome/chromium is missing ([986cea80](https://github.com/extension-js/extension.js/commit/986cea809e8c5d6c47075b026eda8f9e43f8d055))
- Cover chromium in install all and fall back to managed chromium-family binaries when dev's default chromium is missing ([23dae519](https://github.com/extension-js/extension.js/commit/23dae5196fcdf66a28ea0876843e8e182eb62e20))
</details>

## 4.0.5 (July 5, 2026)

### Fixes

- Fix Safari extension-URL scheme in CSS url() and import.meta minification in vendored ESM chunks ([64f9582d](https://github.com/extension-js/extension.js/commit/64f9582d4f974633a126332120c39605cd06473e))
- Fix classic-concat content-script CSS/MV2 background emission and vendored UMD require build break ([1eea2546](https://github.com/extension-js/extension.js/commit/1eea2546732690ffddd881f63c85df6dec5ba79f))

<details>
<summary>Other changes (15)</summary>

- Compare path sets against rspack resources through one resolved toResourceKey ([2a561f3e](https://github.com/extension-js/extension.js/commit/2a561f3e17fa3177e9945738a39fe6098c1d7ea6))
- Pin swc rules to explicit javascript/auto so the project package.json type field cannot override browser-parity script-vs-module detection ([e6049ea6](https://github.com/extension-js/extension.js/commit/e6049ea614b9bb696b4c2d11550fa3ec0d6cb723))
- Tolerate UTF-8 BOM in all extension JSON parses and route preprocessor stylesheets as plain CSS when the preprocessor is not installed, matching Chrome loading ([dc523349](https://github.com/extension-js/extension.js/commit/dc523349d41727752ac8c9f5fc2150de224b1331))
- Announce dev reloads with one server-built context label across CLI stdout, the page devtools console, and the devtools pill, and self-heal stale cached service workers via a persisted control port and broker resync ([263ae3f3](https://github.com/extension-js/extension.js/commit/263ae3f376b76c3cf46da2ceb56e8f012cf3e49a))
- Emit HTML static assets at their source paths so runtime references resolve like Chrome serves them ([0ff3dd65](https://github.com/extension-js/extension.js/commit/0ff3dd659d8989c49bc9d4e49d4a79e007b29d5b))
- Accept web_accessible_resources match patterns with ports and port wildcards that Chrome loads instead of failing the build ([da435151](https://github.com/extension-js/extension.js/commit/da435151408b43eb75053a86ecf60b155a1f7605))
- Parse page scripts as javascript/auto and force ESM only where the platform declares it (script type=module, module service workers) ([a52e2351](https://github.com/extension-js/extension.js/commit/a52e23510c83ab81bfa88229369c7e4b342488f9))
- Auto-detect script vs module in swc-loader so classic sloppy-mode content scripts build like Chrome loads them ([b58be88f](https://github.com/extension-js/extension.js/commit/b58be88f027a89e1974bb7da20867adbda625fe8))
- Skip PWA web-app manifests when resolving manifest.json and re-resolve to the real extension manifest instead of crashing on PWA-shaped fields ([f4f9392a](https://github.com/extension-js/extension.js/commit/f4f9392ab303f805235fe9a4e3811b5e380bf506))
- Warn and ship invalid CSS verbatim instead of failing the build, matching browser error recovery ([e941802e](https://github.com/extension-js/extension.js/commit/e941802e9f2892efa161b39b26767d55c9a23aef))
- Preserve in-project icon paths in the output instead of flattening to icons/<basename> so same-name icons stop colliding ([13459897](https://github.com/extension-js/extension.js/commit/134598979cba474266d7d22e51c5093d76a1f4aa))
- Emit a directory web_accessible_resources entry as its files plus a glob instead of crashing on EISDIR ([71f2f1e2](https://github.com/extension-js/extension.js/commit/71f2f1e2238384f2233540cebc9490439bc0987a))
- Drop scripts/ files the extension never references so data and generator helpers stop breaking builds ([ba2e8b81](https://github.com/extension-js/extension.js/commit/ba2e8b819eb9d2694b7155390e5bff7cb2f72e98))
- Emit both background keys when a manifest declares service_worker and scripts together instead of clobbering one to its raw path ([1a5dc025](https://github.com/extension-js/extension.js/commit/1a5dc025039c191b824aafda797131251f1360c6))
- Exclude Node build/dev tooling from the scripts/ special folder so it stops breaking builds ([e340a069](https://github.com/extension-js/extension.js/commit/e340a069c5d811518c28f31781aba6d531b9b03a))
</details>

## 4.0.4 (July 4, 2026)

### Fixes

- Resolve bundled sass-loader and less-loader hoisted beside extension-develop so npx and exec builds find them ([59b8ba2e](https://github.com/extension-js/extension.js/commit/59b8ba2efb9d4736ba2513af2d300ab474d81bf5))

<details>
<summary>Other changes (1)</summary>

- Disable Preact fast-refresh so the rspack 2.x prefresh runtime stops crashing dev with module is not defined ([f6ded956](https://github.com/extension-js/extension.js/commit/f6ded9562f5cec21b254ee2dba2d9cc3561704d7))
</details>

## 4.0.3 (July 1, 2026)

### Features

- Support named browser forks via engine-family manifest keys and build/launch path ([4238b13e](https://github.com/extension-js/extension.js/commit/4238b13ee9febce3bc06c24e6894a1c311c3d813))

### Fixes

- Harden Firefox banner add-on id fallback to refuse ambiguous guesses ([7bec7177](https://github.com/extension-js/extension.js/commit/7bec7177b75debe30f7a2b0d0f15b452a0d56226))
- Resolve bundled CSS preprocessor loaders via rspack resolveLoader.modules instead of manual path resolution ([de2d360d](https://github.com/extension-js/extension.js/commit/de2d360d425bc1db3e01bf4d90c7ddb8e6322381))

<details>
<summary>Other changes (4)</summary>

- Make the not-emitted manifest guard version-aware instead of blaming incremental builds ([b3d77160](https://github.com/extension-js/extension.js/commit/b3d771601c360285e9eb914c2b3ed08adc55b67f))
- Bump bundled less to 4.6.7 to drop the errant 4.5.1 postinstall that trips build-script warnings ([c7e1c316](https://github.com/extension-js/extension.js/commit/c7e1c316dc916b68a459d3c1812b80b33339cb75))
- Detect the Deno runtime so scaffolds suggest deno install and deno task commands ([3eebf348](https://github.com/extension-js/extension.js/commit/3eebf3487bd00fa5e0882c64de1103402c6d97e1))
- Pre-approve dependency build scripts in scaffolds so install-once just works ([b0002f46](https://github.com/extension-js/extension.js/commit/b0002f464c4d4f0d2f5937f390753c7302dc64cd))
</details>

## 4.0.2 (July 1, 2026)

### Fixes

- Resolve chromium manifest keys for Safari and unify the browser-key resolver ([f84e9e26](https://github.com/extension-js/extension.js/commit/f84e9e2662dae9c984e1f57273b1e7b1e48448c1))

<details>
<summary>Other changes (2)</summary>

- Register a default background entry for Safari and version-less manifests ([49c1c4a3](https://github.com/extension-js/extension.js/commit/49c1c4a3b0b94c9d474a1d588ca5ca429c3cfded))
- Strip examples-repo scaffolding files from scaffolded projects ([bb37f9fe](https://github.com/extension-js/extension.js/commit/bb37f9fe6843c551476525321fbc9cf983cf4c13))
</details>

## 4.0.1 (June 30, 2026)

- **Extension.js v4, now on Node.js 22+.** Node 20 is no longer supported. There are no API changes: upgrade Node and your project keeps working.
- **Multi-file content scripts just work in dev.** Split a content script across plain files (a base class in one, the rest in another), saves now hot-reload without a restart, and a thrown error traces back to your real file and line instead of an inlined blob.
- **Snappier Safari dev.** `extension dev --browser=safari` resyncs in the background instead of blocking on a full Xcode build every save, and a burst of saves collapses into a single rebuild.
- **No leaked browsers.** A dev session that exits on its own now reliably shuts the browser down, no more Chrome or Firefox processes lingering after you're finished.

### Features

- Expose FileConfig type at package level for extension.config.js (#468) ([001eba19](https://github.com/extension-js/extension.js/commit/001eba19a7afa167c4975f01f28a0317e44c4c55))
- Support @rspack/plugin-react-refresh v2 export shape and align the contract to 2.0.2 ([bad1016a](https://github.com/extension-js/extension.js/commit/bad1016a3185800ae67d3d07dea97a8328618c5d))
- Surface swallowed Chromium source-inspection failures through author-mode diagnostics ([94666631](https://github.com/extension-js/extension.js/commit/94666631fcbc716785a8c4487ff326ce69129a80))
- Surface swallowed locale-validation failures through author-mode diagnostics ([32aa3fce](https://github.com/extension-js/extension.js/commit/32aa3fce55fbc256fa8256ebbaa05f295345fd9b))
- add Brave, Opera, Vivaldi, Yandex, Waterfox and LibreWolf as browser targets ([857fe598](https://github.com/extension-js/extension.js/commit/857fe5983159e1a915694301b12249599d306ef6))
- Forward profile keep/copy options through the firefox launch request ([ec540bdd](https://github.com/extension-js/extension.js/commit/ec540bdd7a421113f8ed694e4ad32675197cec13))
- Forward copyFromProfile/keepProfileChanges from config through to the chromium and firefox launchers ([d38c7935](https://github.com/extension-js/extension.js/commit/d38c793562909f34d930a435fd2dcba298eea36a))

### Fixes

- Resolve CDP/RDP port per browser instance so a second instance cannot capture the first's port ([b004148b](https://github.com/extension-js/extension.js/commit/b004148b96ce94dbf6767f219731d1a4da6923f7))
- Fix theme additional_backgrounds array crash and chrome-extension:// CSS URLs ([74a94818](https://github.com/extension-js/extension.js/commit/74a948185648a8a3b91397911b94eb338c5bbaa0))
- Fix page-script top-level await and stop wrapping vendored *.min.js ([1ee3b09e](https://github.com/extension-js/extension.js/commit/1ee3b09e8d135f566baf59139d279f3df794c6ed))
- Fix WAR parity gaps w/ extension compiler ([5f9b9c6e](https://github.com/extension-js/extension.js/commit/5f9b9c6e96649d035ef96f50953cdd014d59df6a))

<details>
<summary>Other changes (26)</summary>

- Match content-script loader include via canonicalized resource path for Windows ([8e12cc84](https://github.com/extension-js/extension.js/commit/8e12cc8486b460aaadc63391691f06378775b438))
- Canonicalize content-script resourcePath so wrapping works on Windows ([80905d61](https://github.com/extension-js/extension.js/commit/80905d61569e836225ccc14ea2439aac321458e5))
- Emit prefixed manifest entries for engine-family browser targets ([f55d9db8](https://github.com/extension-js/extension.js/commit/f55d9db88d9c375e3591481c130045047949ab95))
- Drop the duplicated command name from CLI usage strings ([86f9445e](https://github.com/extension-js/extension.js/commit/86f9445e63fb00ac258dabca9ae993715a88eb53))
- Use the launched Firefox RDP port verbatim instead of re-deriving it ([e7838e4b](https://github.com/extension-js/extension.js/commit/e7838e4b04d4d482f7aabf50248424a9b9423a8e))
- Run launched Firefox headless when MOZ_HEADLESS is set ([3a1a6cd3](https://github.com/extension-js/extension.js/commit/3a1a6cd32c4604885982f0e9ab68507bb447f2cc))
- Unify reload through the extension service worker for launched and `--no-browser` browsers ([1fe053c6](https://github.com/extension-js/extension.js/commit/1fe053c63780c69d0daf42b9308548e2bdcf149a))
- Reload content scripts under `extension dev --no-browser` and add a connectable host ([40488ad4](https://github.com/extension-js/extension.js/commit/40488ad4afb238421c41e1297906d7317555418b))
- Probe the dev server port on the configured host ([270d0d39](https://github.com/extension-js/extension.js/commit/270d0d39c14bd7b6e8b8c97b6fbbb76b7d26bb9d))
- Inherit chrome:/firefox: manifest keys for browser forks ([5192fbf3](https://github.com/extension-js/extension.js/commit/5192fbf3d65c9252e1195e0d82f9ba36ea2b3e53))
- Parse optional-boolean CLI flags so --flag false disables them ([65ca8cc1](https://github.com/extension-js/extension.js/commit/65ca8cc19f466038cb0075dfe73f0ed169b05b16))
- Update dependencies for Node 22 ([276d21f8](https://github.com/extension-js/extension.js/commit/276d21f82f5e85087c0033040632aa016188ca51))
- Route Firefox runtime-reinjection failures through the messages convention with author-mode diagnostics ([44e60524](https://github.com/extension-js/extension.js/commit/44e60524a1959bb31b34333b8df4450cb31fc5c5))
- Exclude TypeScript declaration files from script entries ([60721065](https://github.com/extension-js/extension.js/commit/60721065392f0a2cd8680d97573cf05b96171908))
- Warn when building a Manifest V2 extension for a Chromium target ([dc6607f9](https://github.com/extension-js/extension.js/commit/dc6607f9e59949b8b57d1d998c920d204a9511a8))
- Concatenate and dedupe MV2 background.scripts output ([bc8eed3f](https://github.com/extension-js/extension.js/commit/bc8eed3f38b3f3b6917ad1f99d145c27a2b379d2))
- Warn (don't fail) on missing CSS url() assets and pass the url through ([90d63e94](https://github.com/extension-js/extension.js/commit/90d63e942b9e7b9d20e9535f89b8f849f8bd2e0f))
- Relocate leading-slash icon paths to icons/ so the manifest matches the emitted files ([a96a67ed](https://github.com/extension-js/extension.js/commit/a96a67edfb4467ba7417bc952f1f05a82f5cf187))
- Seed copyFromProfile once so kept profiles are not clobbered on later runs ([b9feb056](https://github.com/extension-js/extension.js/commit/b9feb0561899e9afcbe83e37a124b6bf8b4f44c6))
- Throw a readable PM-aware install hint for missing optional deps instead of a raw JSON blob ([68844f65](https://github.com/extension-js/extension.js/commit/68844f65f0ef80f17d88bb137b792ced3b673ddd))
- Honor profile:false, copyFromProfile and keepProfileChanges via shared resolve-profile ([7425b241](https://github.com/extension-js/extension.js/commit/7425b241b8f9fc3024c966860bf598b2f671f29d))
- Treat unknown chromium extension ownership as not-owned to avoid adopting foreign extensions ([af23a72e](https://github.com/extension-js/extension.js/commit/af23a72e66662655e9894059df1d75475d97f56f))
- Re-run Safari converter on manifest changes and preserve Xcode user settings on --force ([32534950](https://github.com/extension-js/extension.js/commit/32534950211ac97562b66f4fa7730477c79a3da9))
- Bump browser-extension-manifest-fields to ^2.2.5 ([a44d6563](https://github.com/extension-js/extension.js/commit/a44d6563231fb739a078f5b637e196972ca4f2b6))
- Emit theme image files (theme/images/<basename>) ([39898138](https://github.com/extension-js/extension.js/commit/39898138c4eb0921f59397f4d1ff12da6556dd7d))
- Exit non-zero when compilation errors prevent output ([e6f02acb](https://github.com/extension-js/extension.js/commit/e6f02acbf482df260390be30a66ca3e8d6580cda))
</details>

## 4.0.0 (June 30, 2026)

### Features

- Add open action/command bridge triggers and fix Firefox extension loading (RDP addons actor cache, background producer injection, service_worker→scripts) ([52b1f837](https://github.com/extension-js/extension.js/commit/52b1f8376bd5aa2c64f863ebc3d97deb637c840a))

<details>
<summary>Other changes (3)</summary>

- Delete dormant feature-resolve and drop @swc/core and magic-string ([289e3813](https://github.com/extension-js/extension.js/commit/289e3813aa91a5ace06d9f821244b9e1e8c169a5))
- Use es-module-lexer instead of @swc/core for content-script default-export detection ([fd24539b](https://github.com/extension-js/extension.js/commit/fd24539b2061b75c875d59de68462d8de41fab4b))
- Remove dead dependencies from extension-develop (cross-spawn, unique-names-generator, loader-utils, @swc/helpers) ([319d75fb](https://github.com/extension-js/extension.js/commit/319d75fb9626dac1560acde8681f71ba269ccd7f))
</details>

## 3.18.0 (May 28, 2026)

### Features

- Surface real CDP port into ready.json for out-of-process source inspect ([4e330926](https://github.com/extension-js/extension.js/commit/4e330926e67fe4e48cd64ee7fd3f957bb55e6ee5))
- Add the extension publish command for a shareable url ([e9d05b23](https://github.com/extension-js/extension.js/commit/e9d05b232fcbffccadda09126dc6c50bc19b62ce))
- Inspect extension surface dom through the in bundle relay ([71ee1337](https://github.com/extension-js/extension.js/commit/71ee1337234727660475115028a83d7014b329cf))
- Add the agent bridge act and inspect slices with multi context logs ([2260504d](https://github.com/extension-js/extension.js/commit/2260504d15b803a33409fe1dfa0139dd6ce4e6b7))
- Add the extension logs command to read and stream the bridge ([aed9c018](https://github.com/extension-js/extension.js/commit/aed9c018ccabb54ec5976e888e89bb3ac3d3dedc))
- Add the agent bridge consumer client and ready contract reader ([aaaf0fdb](https://github.com/extension-js/extension.js/commit/aaaf0fdb1ec113678231b65aa646fac952ded259))
- Forward background console output over the control websocket ([2961f7d9](https://github.com/extension-js/extension.js/commit/2961f7d9c8fd5c2b1dd978f7fff61aed61ab52c4))
- Add the agent bridge slice 1 control websocket broker and log file ([6735edcb](https://github.com/extension-js/extension.js/commit/6735edcb5a58b7f3a89b13acad176235b6eadea2))
- Enhance zip download mechanism ([11ebfa83](https://github.com/extension-js/extension.js/commit/11ebfa8334a4569fd1e3855b0d6433d77d7f4fdf))
- Bundle default `create` template, fix package-manager detection and network timeouts ([aafc2ac3](https://github.com/extension-js/extension.js/commit/aafc2ac3b01d7c49ea1fad14a71ce349d793730f))
- Add (alpha) Safari target support and Chromium/Firefox runner hardening ([9e522d03](https://github.com/extension-js/extension.js/commit/9e522d0353a826c13bd736ffa027bfe43fe99865))

### Fixes

- Bump ws to ^8.20.1 to patch GHSA-58qx-3vcg-4xpx ([23a19ca7](https://github.com/extension-js/extension.js/commit/23a19ca7727faebbd281685f9f6915d01f6ed212))
- Ensure `build` also produces the extension.d.ts file ([1b7632de](https://github.com/extension-js/extension.js/commit/1b7632decca77bfbd07c82d57b0b9d5e6f670667))

<details>
<summary>Other changes (6)</summary>

- Raise perf-budget defaults to 512/512/1024 KiB ([a4ff2fc6](https://github.com/extension-js/extension.js/commit/a4ff2fc6b50bffd418d7b1b4899c73b23417c78b))
- Pierce closed shadow roots in dev source deep dom ([c0d6c1fd](https://github.com/extension-js/extension.js/commit/c0d6c1fd8b19ba7b36a714122a8d4cc3561b7f9b))
- Declare the ws dependency for the control bridge ([39479255](https://github.com/extension-js/extension.js/commit/39479255ae8b8c889f2e5a51c2d088f77c05281f))
- Unify package-manager detection across yarn and bun ([bbc52839](https://github.com/extension-js/extension.js/commit/bbc52839f5b1824ecaac9996ea34f88f9241d7f9))
- Review cleanup of extension package ([0b5fbe2d](https://github.com/extension-js/extension.js/commit/0b5fbe2d5e0824227ea8bd603b7137c1d284af47))
- Develop plugin review cleanup, hardening, and browser process shim ([48fb056a](https://github.com/extension-js/extension.js/commit/48fb056a51126b6b7c2482035cf706d421441e8d))
</details>

## 3.17.0 (May 21, 2026)

### Fixes

- Bump svelte to 5.55.9 to clear Dependabot XSS advisories ([348df897](https://github.com/extension-js/extension.js/commit/348df897cbf07a60567f5a91fb99e99d8706d63e))

<details>
<summary>Other changes (1)</summary>

- Write dev manifest.json in afterEmit and switch content-script hashing to contenthash ([eec11486](https://github.com/extension-js/extension.js/commit/eec1148685e0177832f1cbb3401058368a149488))
</details>

## 3.16.1 (May 14, 2026)

### Fixes

- Sweep orphan content-script roots and ignore current-build roots in cleanupKnownRoots ([a3d58a3e](https://github.com/extension-js/extension.js/commit/a3d58a3eb8755667e46210243be7cef2c9949796))
- Gate devtools overlay at content-script entry and harden launcher UX ([fc785bb3](https://github.com/extension-js/extension.js/commit/fc785bb3487d018bed25671d46e3abea824d2a8e))

<details>
<summary>Other changes (5)</summary>

- Replay programmatic chrome.scripting.executeScript calls on /scripts/* edits ([e97f8fb3](https://github.com/extension-js/extension.js/commit/e97f8fb3f82fc1956fa428194fe9712445a5f189))
- Only warn for genuinely new files in pages/ and scripts/, not modifications ([223b0f78](https://github.com/extension-js/extension.js/commit/223b0f786410503c6ec77e6bc536fc9943da4be3))
- Auto-resolve workspace subpackage when extension dev is given the monorepo root ([e7995aa4](https://github.com/extension-js/extension.js/commit/e7995aa414f1327c33d0129321231d8352f3b024))
- Honor namespaced manifest_version in SetupBackgroundEntry default background entry ([119a68ae](https://github.com/extension-js/extension.js/commit/119a68aea2a8ea3162ac46df6106710578ff3565))
- Derive Chromium extension ID from load path when no manifest key + no runtime target ([7d26b942](https://github.com/extension-js/extension.js/commit/7d26b942a52e4711dd69936f628ebe85291c2ceb))
</details>

## 3.16.0 (May 7, 2026)

<details>
<summary>Other changes (3)</summary>

- Ignore benign socket teardown errors in browser process handlers (Templates Nightly Edge ECONNRESET) ([e98f46db](https://github.com/extension-js/extension.js/commit/e98f46db9d66006d3f6889bd767886fdb9605740))
- Scope ESM banner to Node-side bundles and add regression gates ([a455f615](https://github.com/extension-js/extension.js/commit/a455f615d575a09f5406e408d0666c43651aed16))
- Flip extension-develop to ESM output for @rspack/core@2 compatibility ([fb0cd269](https://github.com/extension-js/extension.js/commit/fb0cd269c6f62db2a1e8c27d7b9e24e91e10e357))
</details>

## 3.15.1 (May 5, 2026)

### Fixes

- Stop firing chrome.runtime.reload for page-only edits in non-content-script extensions ([8316ee9a](https://github.com/extension-js/extension.js/commit/8316ee9a26f41dc5136860113c3d554f660acdeb))

<details>
<summary>Other changes (7)</summary>

- Pass project preact path to PreactRefreshPlugin for pnpm strict layouts ([ed63656c](https://github.com/extension-js/extension.js/commit/ed63656c2810152bb314659f0da801b7762e3015))
- Raise content-script perf budget to 256 KiB for framework templates ([0870bd01](https://github.com/extension-js/extension.js/commit/0870bd01bf12fb6f060bfeb7eb5e8c623512f55c))
- Apply project-package fallback to module-context-resolve rules ([e114e58e](https://github.com/extension-js/extension.js/commit/e114e58ef2ded1cd2e5788de916e979d12a802f6))
- Trust project package.json when pnpm symlinks hide the contract dep ([8b6aeeea](https://github.com/extension-js/extension.js/commit/8b6aeeeabb2efac4f333fa956ffa18a86020c8b1))
- Suppress executionContextCreated burst on watched-session attach ([b72a86ef](https://github.com/extension-js/extension.js/commit/b72a86efe05479a62b5274eaa66d4e1cbcdc1b70))
- Preserve sibling content_scripts entries during dev reinject ([ae68669b](https://github.com/extension-js/extension.js/commit/ae68669b3622f6b4343e5856caabbef1ae0ce787))
- Inline content-script CSS as data URLs to close the WAR gap on rspack 2.x ([1d622e69](https://github.com/extension-js/extension.js/commit/1d622e69d835b6a77a15f5cc45000dbde6eadb90))
</details>

## 3.15.0 (May 4, 2026)

### Features

- Add per-category perf budgets tuned for browser-extension workloads ([bcbb134c](https://github.com/extension-js/extension.js/commit/bcbb134c49d6dcc7f56f840ed2e0d86a076431a0))

### Fixes

- Prevent companion extension duplication ([33779d42](https://github.com/extension-js/extension.js/commit/33779d424a4c6dfd7805beb7e4573ab356d6573e))
- Stop devtools companion from toggling user extension via chrome.management ([fc9c9f8d](https://github.com/extension-js/extension.js/commit/fc9c9f8d9546f9f382fde7851a4a5092ade8b896))
- Resolve _locales at the project root and reject manifest-dir layout ([17d18461](https://github.com/extension-js/extension.js/commit/17d1846152c24f6b69bbb09b09bab429edf341df))
- Fix manifest/SW/locale reload classifier and lock companion-targeting in tests ([ce32aa19](https://github.com/extension-js/extension.js/commit/ce32aa199e83fbfbb48e050ac529987f7179ba1a))
- Stop passing chromium-only flags to Firefox launch ([4756dc6b](https://github.com/extension-js/extension.js/commit/4756dc6b9c62d017636c6c578a15be56592ccfdc))
- Gate chromium-only background listeners in extension-js-devtools ([e1672a0c](https://github.com/extension-js/extension.js/commit/e1672a0cd4595c64a33028b0a011e0c578af182b))
- Stop manifest icons diff from firing spuriously on every rebuild ([bf43019d](https://github.com/extension-js/extension.js/commit/bf43019d22778843566e070ca43ba4b79ed41575))
- Fix bad output of the (re)compilation banner ([9059c8c1](https://github.com/extension-js/extension.js/commit/9059c8c167c6a64dbe37d7e5abd4e8ba4b5cf9de))
- Stop extension-develop resolver from escaping node_modules into outer monorepo ([c514d2db](https://github.com/extension-js/extension.js/commit/c514d2db2fef2d4649a955705b4730340bd6dfe5))
- Fix HTML live-reload regression on rspack 2.x and lock the contract in tests ([bc0a741f](https://github.com/extension-js/extension.js/commit/bc0a741fa19025f3ecffee42a555ff26df6fe74f))
- Restore content-script wrapper in production to keep mount call alive ([ce552c5e](https://github.com/extension-js/extension.js/commit/ce552c5eb9ac163edba521483d04be343902727f))

<details>
<summary>Other changes (10)</summary>

- Fire chrome.runtime.reload() once per save instead of N times racing on the eval response ([cdc6504c](https://github.com/extension-js/extension.js/commit/cdc6504c9222f13167b027a31c1965b00f56260d))
- Anchor relative profile paths to the rspack context so sequential examples do not share one profile ([950c7e60](https://github.com/extension-js/extension.js/commit/950c7e6057f6d8c6f262ca1520bb06823862ce31))
- Bump browser-extension-manifest-fields ([9fbaeb31](https://github.com/extension-js/extension.js/commit/9fbaeb31361c2b13a11b016fa3884b07e5273452))
- Pick user extension over companion when version + manifest_version tie ([617e532e](https://github.com/extension-js/extension.js/commit/617e532e22e2b6a8dc0cd1446adc39963335fe78))
- Dedupe extension load list and ignore companion shadows of built-in packages ([a1c7f786](https://github.com/extension-js/extension.js/commit/a1c7f786b201887be114eb25721f9977398bc184))
- Skip dependency install in web-only mode to fix extension dev crash on Chrome samples ([98bf0d71](https://github.com/extension-js/extension.js/commit/98bf0d71617ef127e4f0611bde2bf152340d49c3))
- Soften strict _locales layout policy from build error to warning ([121b6526](https://github.com/extension-js/extension.js/commit/121b65268a9b67a9a6e748b7efa42f77330bc263))
- Discriminate page vs content errors in devtools dialog by script origin ([706b48b7](https://github.com/extension-js/extension.js/commit/706b48b7c9c71960b086c8e16eb1184824b8145d))
- Pick newest content-script bundle by mtime so reload reflects latest rebuild ([bed5de5f](https://github.com/extension-js/extension.js/commit/bed5de5faa8bd7190af307735a9ee2e2ae034750))
- Make Firefox welcome tab open reliably on first run ([06618883](https://github.com/extension-js/extension.js/commit/066188832b4429d27b2eafc422c7359de9c81829))
</details>

## 3.14.5 (April 25, 2026)

### Fixes

- Resolve CJS requires via the `require` exports condition (#445) ([4e91fddf](https://github.com/extension-js/extension.js/commit/4e91fddf8f24a83b22c8c35e3713983e9b596e5d))

## 3.14.3 (April 24, 2026)

### Fixes

- Restore the per-rebuild "compiled successfully" stdout line in browser-launch mode ([497c870c](https://github.com/extension-js/extension.js/commit/497c870cb520e67e11f7838a0d1839cdbb8a8c57))
- Fix content-script hot reload ([b1a14a3d](https://github.com/extension-js/extension.js/commit/b1a14a3df25cc6dc29adf294754efd3921d5dcd1))

<details>
<summary>Other changes (2)</summary>

- Cover fresh tabs and page reloads for content-script edits ([b22c93c0](https://github.com/extension-js/extension.js/commit/b22c93c0786b513ff1d12d87645dd6a6e412c044))
- Scope browser-root auto-attach to extension targets, silence debugger infobar ([469deaae](https://github.com/extension-js/extension.js/commit/469deaae1bb94b734193a72d41dc56b2546c452c))
</details>

## 3.14.2 (April 22, 2026)

### Features

- Forward extension.config.js browser/command fields to the browser launcher ([24ed2da6](https://github.com/extension-js/extension.js/commit/24ed2da6bfafa882c492a76c58c40efbea54805b))

## 3.14.1 (April 22, 2026)

### Features

- Surface reserved-folder diagnostic for Node.js scripts dropped into scripts/ ([e114f6d6](https://github.com/extension-js/extension.js/commit/e114f6d6aff69b91ae291d5fe37545717a7f8855))

<details>
<summary>Other changes (1)</summary>

- Disable module concatenation in dev to fix react-refresh __webpack_module__ clash ([0e02429d](https://github.com/extension-js/extension.js/commit/0e02429d1722f91a1883ee16ff507f3164c6b83d))
</details>

## 3.14.0 (April 21, 2026)

<details>
<summary>Other changes (4)</summary>

- Drop ?url query bypass in CSS loaders, add end-to-end regression spec ([38553e95](https://github.com/extension-js/extension.js/commit/38553e956f9e4f670e18404bcf920b4923a10243))
- Pin @rspack/dev-server to ^1.2.1 until @rspack/core 2.x ships stable ([4b206af6](https://github.com/extension-js/extension.js/commit/4b206af676c39f5a8ee1b2e85f60538871327530))
- Default --install to off on extension create ([c8459498](https://github.com/extension-js/extension.js/commit/c8459498a5729459d60f5335ea7e1986e0410b73))
- Collapse CLI telemetry to 2 events with sampling, cap, and dedup ([fe9bbf9c](https://github.com/extension-js/extension.js/commit/fe9bbf9c45adc35eeba5b6ea15abd0e05352cf07))
</details>

## 3.13.5 (April 11, 2026)

### Fixes

- Fix --port 0 (OS-assigned port) crashing the dev server ([2043b377](https://github.com/extension-js/extension.js/commit/2043b377f8427d7b31884ebfccb77594b43fcd23))

## 3.13.4 (April 11, 2026)

### Fixes

- Fix user project dependency resolution for pnpm dlx and npx builds ([328ee7e8](https://github.com/extension-js/extension.js/commit/328ee7e8df9cfdef0796a949af699185fb8ebe27))

<details>
<summary>Other changes (1)</summary>

- Respect --install flag to skip dependency install in build/dev commands ([16b1436e](https://github.com/extension-js/extension.js/commit/16b1436e4c7e499b919ba465596523f0f10b7f57))
</details>

## 3.13.3 (April 11, 2026)

### Fixes

- Harden browser CDP/RDP reliability and observability ([27de553e](https://github.com/extension-js/extension.js/commit/27de553ef34dcd1890434e52985e59ab222ced2e))

<details>
<summary>Other changes (2)</summary>

- Remove dead code, extract shared utilities, fix signal race, simplify core plugins ([a4eac350](https://github.com/extension-js/extension.js/commit/a4eac350f410cecfc362932860fb63588c275461))
- Make extensionCreate API/AI-friendly with injectable logger and structured result ([d570a5c7](https://github.com/extension-js/extension.js/commit/d570a5c794dbe8364dd0f49e011464bd1b9ca424))
</details>

## 3.13.0 (April 9, 2026)

### Features

- Add Linux CI Chromium sandbox flags for CDP dev tooling ([b70058d7](https://github.com/extension-js/extension.js/commit/b70058d77c411d2d5462322c5dcc214f8c7224c6))
- Add BuildEmitter event API to extension-develop ([cc8e1536](https://github.com/extension-js/extension.js/commit/cc8e15368f5ae959376cedc702123769a1f851c3))
- Add lightweight preview entry to develop for fast extension preview ([36c9690c](https://github.com/extension-js/extension.js/commit/36c9690cceab43da83931a6186244cf53861c3c5))

<details>
<summary>Other changes (2)</summary>

- Remove extensionStart from develop. CLI now orchestrates build + preview ([49ecba42](https://github.com/extension-js/extension.js/commit/49ecba4265c1e4f0fbe5a6d010f940673db9c323))
- Orchestrate start command with separate build + preview calls ([ef18e190](https://github.com/extension-js/extension.js/commit/ef18e19033b2e9e38e3451ba406dc794f64cea05))
</details>

## 3.12.1 (April 9, 2026)

### Fixes

- Fix CDP race condition, log leak, globalThis state, and MAIN world manifest persistence ([5ab401b0](https://github.com/extension-js/extension.js/commit/5ab401b0a6d663ca5f6c551b03e52cb2112856a2))

## 3.12.0 (April 9, 2026)

### Fixes

- Fix CVE-2026-22028 preact VNode injection and CodeQL code sanitization alert ([9bdddd59](https://github.com/extension-js/extension.js/commit/9bdddd5901c91f67c6ed7b4577140f837f0fd793))
- Fix CodeQL Firefox inspection and harden dev-server client resolution ([7e53197e](https://github.com/extension-js/extension.js/commit/7e53197e9f1783b5a96baf1148d1c76739cd0e81))
- Resolve HMR client paths from extension-develop at injection time ([86afa678](https://github.com/extension-js/extension.js/commit/86afa678d70e821386110dae0b2268fdc63269cb))

<details>
<summary>Other changes (5)</summary>

- Default create template to javascript and make template option optional ([faa7e4fe](https://github.com/extension-js/extension.js/commit/faa7e4fef0615c443215516903d5ec8526718f73))
- Remove isolated-deps and bundle extension-develop toolchain ([8ec8bba3](https://github.com/extension-js/extension.js/commit/8ec8bba373bb57bf2ff4bdb218a88dd8b69062be))
- Use geometric triangle prefix for signature log lines across CLI and webpack ([8ae1b405](https://github.com/extension-js/extension.js/commit/8ae1b405e2688319c86f78e0952a03c324bd4dc0))
- Bump go-git-it to 5.1.5 ([f57d3758](https://github.com/extension-js/extension.js/commit/f57d37588a57113c86a5f770255280898a4ad4f5))
- Show Firefox add-on ready line in dev and align ready copy ([680d5feb](https://github.com/extension-js/extension.js/commit/680d5feb4763147054cb21b2b80161a385e6be99))
</details>

## 3.11.1 (April 8, 2026)

### Features

- Add strip and remove dev server runtime from content script bundles ([0b6f801c](https://github.com/extension-js/extension.js/commit/0b6f801c6f988f1b8e537f846a8f8265929cdb72))
- Add canonical content script naming contracts and entry helpers ([d190c9a8](https://github.com/extension-js/extension.js/commit/d190c9a8b05d7cfe1db4387970c33f794a6806db))

### Fixes

- Fix CI workflow script name and Windows path double-slash normalization ([39a8f771](https://github.com/extension-js/extension.js/commit/39a8f771eb76c7e5f6312551c6393d28cea5b494))
- Fix Firefox content reload parity with Chromium ([38283c85](https://github.com/extension-js/extension.js/commit/38283c8579e63dfd7e1c10166003446f04a4c298))
- Fix Chromium content reload: suppress manifest reason, reload extension after reinject, await controller ([015d8910](https://github.com/extension-js/extension.js/commit/015d8910fcbfcf77b068f9abf8c9c1baec5ecc89))
- Resolve hashed content script filenames in CDP controller for reinject ([7cc29886](https://github.com/extension-js/extension.js/commit/7cc29886e34da12659458af8aa4d730f4c48df17))

<details>
<summary>Other changes (6)</summary>

- Normalize Windows drive slashes after backslash replace ([5c8c09fd](https://github.com/extension-js/extension.js/commit/5c8c09fd2a7d904298b6c9579ee17aa8143bbac0))
- Replace in-tree optional-deps installer with isolated-deps package ([d2c48e01](https://github.com/extension-js/extension.js/commit/d2c48e01a561cf581574a57d9c3481650cefcf2b))
- Update changelog and companion extension adjustments ([887d4d3a](https://github.com/extension-js/extension.js/commit/887d4d3ac26f5fbdcede6e42f5e02ac2ea8254a1))
- Wrap extension messaging sendMessage in try-catch in chunk loader ([af7a0fb3](https://github.com/extension-js/extension.js/commit/af7a0fb38144e18358aed0ca4411b14bbded712f))
- Hash content script filenames in dev mode to bust browser cache on hard reload ([2ecaa3a1](https://github.com/extension-js/extension.js/commit/2ecaa3a17eccdf47298db4656192fcf53d8a9a4a))
- Rewrite content script wrapper with reinject lifecycle and cleanup registry ([d816450c](https://github.com/extension-js/extension.js/commit/d816450c286c8caf3968ae301e193bdd3a8288a6))
</details>

## 3.10.3 (April 8, 2026)

### Fixes

- Fix Windows optional dependency installs and smoke coverage ([2138e1f6](https://github.com/extension-js/extension.js/commit/2138e1f6ef0f296ca7b8a2c27752256c7eed13ef))
- Fix content script CSS fallback restoration ([4d6b35d6](https://github.com/extension-js/extension.js/commit/4d6b35d666d1a282d3b79f89ed2e39f4aeb1e916))

<details>
<summary>Other changes (1)</summary>

- Offload browser discovery to location libs ([61092854](https://github.com/extension-js/extension.js/commit/61092854f3178c40e518f954549a24bfc392b3f7))
</details>

## 3.10.2 (April 8, 2026)

### Fixes

- Fix content script manifest CSS restoration ([4b4f8125](https://github.com/extension-js/extension.js/commit/4b4f81259674365c9412904ca52806d0bbb54394))

<details>
<summary>Other changes (1)</summary>

- Bump dependency bundle and clear audit alerts ([39cb57fc](https://github.com/extension-js/extension.js/commit/39cb57fc981d0b668b112464e2a9a8a787afbe09))
</details>

## 3.10.1 (April 8, 2026)

<details>
<summary>Other changes (5)</summary>

- Added -b shortcut to browser option (#430) ([850e95cb](https://github.com/extension-js/extension.js/commit/850e95cb949bfb12bf02a5b27105a22f630eb7ba))
- Stabilize Windows npm optional dependency preflight ([179a5469](https://github.com/extension-js/extension.js/commit/179a5469c17250f6b8abc278ccc4cb4aa3585f00))
- Generalize optional dependency contracts across webpack tooling ([6f1cad9e](https://github.com/extension-js/extension.js/commit/6f1cad9e944b699dc1fcccdbead02b620d8cc1fe))
- Enforce transactional optional dependency installs ([74f48a1c](https://github.com/extension-js/extension.js/commit/74f48a1c7797de36ade3cd6076d64e19665d8ad4))
- Setup internal standalone library for installing and resolving on-demand tooling ([4452bc40](https://github.com/extension-js/extension.js/commit/4452bc40eda54f0eee27b67c52d5ee8b6a72eda3))
</details>

## 3.10.0 (April 8, 2026)

### Fixes

- Fix excludeBrowserFlags forwarding in dev config ([da3794cf](https://github.com/extension-js/extension.js/commit/da3794cfc3999698cac0e0083287db3eb6bed584))
- Fix optional dependency installs across framework tooling ([e425095a](https://github.com/extension-js/extension.js/commit/e425095a0b805cfbddab1cec6ff36763b2c1bd02))

## 3.9.5 (April 8, 2026)

<details>
<summary>Other changes (1)</summary>

- Preserve Rspack branding in optimization warnings ([07f4363b](https://github.com/extension-js/extension.js/commit/07f4363bdd643d5fe32c3d7c9db1ca8ca35d5be3))
</details>

## 3.9.4 (April 8, 2026)

<details>
<summary>Other changes (2)</summary>

- Improve managed browser install guidance. ([ce1e0a8b](https://github.com/extension-js/extension.js/commit/ce1e0a8b1c052e4c686bb2278200bb346a48f7d5))
- Prefer the project-local develop runtime during create ([438438e1](https://github.com/extension-js/extension.js/commit/438438e14ded95d764803f4bb9f202eee0d6c302))
</details>

## 3.9.3 (April 8, 2026)

### Fixes

- Fix React optional dependency installs for content dev ([6919af7f](https://github.com/extension-js/extension.js/commit/6919af7f0b2b1be1ef605c68abf6d7cfa3210735))
- Harden managed browser profile reuse ([e8794223](https://github.com/extension-js/extension.js/commit/e87942230e0665baedb23dc32f87fbc2619d2637))

## 3.9.1 (April 8, 2026)

### Fixes

- Fix Vue optional dependency installs for consumer builds ([a060dfdb](https://github.com/extension-js/extension.js/commit/a060dfdbdde90e5bfdedbb027e33934ed5d20a8d))

## 3.9.0 (April 8, 2026)

### Features

- Enhance output data view for performance hints ([5b348ea3](https://github.com/extension-js/extension.js/commit/5b348ea330bc1b03806106cade554b6314410f82))

<details>
<summary>Other changes (1)</summary>

- Richer build output ([8c096506](https://github.com/extension-js/extension.js/commit/8c09650654694f0905ef94814bcb697e5d810854))
</details>

## 3.8.16 (April 8, 2026)

### Fixes

- Fix extension.config root resolution with src manifests ([a33dbeb0](https://github.com/extension-js/extension.js/commit/a33dbeb01dc13ef81600268e41046fc6304f6d47))

<details>
<summary>Other changes (2)</summary>

- Preserve webpackIgnore comments in production builds ([3e558993](https://github.com/extension-js/extension.js/commit/3e55899332e439d1c61fa1f0d6dc0a8d7a4ebfc6))
- Preserve CLI spacer lines in Turbo-prefixed output ([9b1f215d](https://github.com/extension-js/extension.js/commit/9b1f215dbacaeff1c25cbc7538a497c4ee7a4456))
</details>

## 3.8.14 (April 8, 2026)

### Fixes

- Fix regression on optional deps install on Windows ([48edb8e6](https://github.com/extension-js/extension.js/commit/48edb8e64962968260af72a384e8e58f03373dc0))

## 3.8.13 (April 8, 2026)

<details>
<summary>Other changes (1)</summary>

- Improve build warning summaries and remove contradictory success output ([717f1233](https://github.com/extension-js/extension.js/commit/717f123371e74905e0ab518ebdbb555bc853460b))
</details>

## 3.8.12 (April 8, 2026)

### Features

- Add banner to --wait output ([30cc9d97](https://github.com/extension-js/extension.js/commit/30cc9d97980edbb5cb84307dbab4f8bbf8ad1506))
- Add --wait support for superior Playwright DX/AX ([bebe8d4d](https://github.com/extension-js/extension.js/commit/bebe8d4d67077acd08926dad99524768129b7c37))

<details>
<summary>Other changes (1)</summary>

- Improve --wait for `start` command ([f944db6a](https://github.com/extension-js/extension.js/commit/f944db6aaab500912814b1b50dbe8b9bb231c8b9))
</details>

## 3.8.11 (April 8, 2026)

<details>
<summary>Other changes (2)</summary>

- Rename no-runner behavior to no-browser ([5ffadec8](https://github.com/extension-js/extension.js/commit/5ffadec815b6c6b87ddf381da66bfe7f7004aa6c))
- Invalidate optional-deps preflight cache when lockfiles change ([333d4658](https://github.com/extension-js/extension.js/commit/333d4658474774fcd3291239baf080f5634ba589))
</details>

## 3.8.10 (April 8, 2026)

### Features

- Support monorepo root env fallback for extension config loading ([98b111cf](https://github.com/extension-js/extension.js/commit/98b111cff613f78e7a3a0d5c466149f9a58f335a))

<details>
<summary>Other changes (1)</summary>

- No loading for first-time optional deps install ([f584334d](https://github.com/extension-js/extension.js/commit/f584334d17715f33924c973c1a5a0b07bd66b58b))
</details>

## 3.8.9 (April 8, 2026)

<details>
<summary>Other changes (3)</summary>

- Scope optional peer runtime checks to Vue ([3f417a8a](https://github.com/extension-js/extension.js/commit/3f417a8a21100bfcbff6d7eede64ecb91c69c1fd))
- Hotfix for Vue examples not working ([d99a6d22](https://github.com/extension-js/extension.js/commit/d99a6d22978da7a279ba9dde605f000a0a51a733))
- Setup experimental error overlay ([1b186e58](https://github.com/extension-js/extension.js/commit/1b186e589794f70969c10556d0942493602aaa9f))
</details>

## 3.8.8 (April 8, 2026)

### Features

- Add more scripts to default creation projects ([8ec8f556](https://github.com/extension-js/extension.js/commit/8ec8f55653cd33d903f8bac38559b5d922b45d0a))

### Fixes

- Gate first-run canary reload regression ([375f3d5d](https://github.com/extension-js/extension.js/commit/375f3d5d35c434001d7c0a60061acaa0c179c836))
- Harden Chromium CDP startup against short-circuit failures ([918821ec](https://github.com/extension-js/extension.js/commit/918821ecbaf866385ede9944d09d683f3e092783))
- Harden CDP extension ownership during first-run startup ([1bd406ab](https://github.com/extension-js/extension.js/commit/1bd406abf81fa7951019626c77460938895bd3a0))
- Fix first-run Chromium extension disable regressions ([d905cb8b](https://github.com/extension-js/extension.js/commit/d905cb8b84bf035be38d891667a8461183cf77e9))
- Fix hard-reload running on first runs and breaking UX ([72fa3913](https://github.com/extension-js/extension.js/commit/72fa3913d39045a0b995e70446afe0ed7dce432f))
- Avoid Chromium extension hard reload on initial dev build ([8fba26b1](https://github.com/extension-js/extension.js/commit/8fba26b151cedc68af00bb79d5499cca578d99d0))

<details>
<summary>Other changes (4)</summary>

- Improve version resolution during create step ([1b028f5a](https://github.com/extension-js/extension.js/commit/1b028f5a5a7ada166ecc711a6608fc18e2d12c3a))
- Ignore dist output changes in hard reload watch detection ([64deed50](https://github.com/extension-js/extension.js/commit/64deed505f4d36df0d04f6c62da7fa405492f9c2))
- Experimental error overlay ([3be490b5](https://github.com/extension-js/extension.js/commit/3be490b53ff84534b02ffe28f6571f80333514b5))
- Auto-scan top-level ./extensions ([6d6a169e](https://github.com/extension-js/extension.js/commit/6d6a169e5fe3c7bf11e725ecf40e16f4e10fa432))
</details>

## 3.8.7 (April 8, 2026)

### Fixes

- Fix .gitignore writing to avoid GC-closed file handles ([214664e1](https://github.com/extension-js/extension.js/commit/214664e1c002ee9d5a94bd1e3b550c2975b19299))

## 3.8.6 (April 8, 2026)

### Fixes

- Fix extension-create not running through Node.js interface ([95f8986d](https://github.com/extension-js/extension.js/commit/95f8986d6945961dfc8effbc4693019f4f583c1e))

## 3.8.5 (April 8, 2026)

### Fixes

- Fix bundled extensions regression ([7eae3a2b](https://github.com/extension-js/extension.js/commit/7eae3a2b34dfe0e892152cd1da63dac698b3af0e))
- Resolve sass-loader in pnpm dlx one-run builds ([255f13d0](https://github.com/extension-js/extension.js/commit/255f13d03328785fd9b08b5117ad00ca0a42f203))

## 3.8.3 (April 8, 2026)

### Fixes

- Fix optional module loading fallback in pnpm CI layouts ([c747d6f2](https://github.com/extension-js/extension.js/commit/c747d6f2ed9855fb2fed85d609062e360584e8fc))
- Fix optional dependency resolution in pnpm canary CI ([28ed2ec3](https://github.com/extension-js/extension.js/commit/28ed2ec362af2ce1f1107f2d89cddf7179358269))
- Harden optional dependency runtime resolution deterministically ([659d3410](https://github.com/extension-js/extension.js/commit/659d3410c19972e09e24d2e3d7f1c59e3bbb721a))

## 3.8.2

- Harden optional dependency runtime resolution to reduce first-run failures.

## 3.8.1

- No user-facing changes.

## 3.8.0

- Add support for canary releases.
- Add an experimental `install` command.
- Improve Windows test and runtime reliability across Chromium, Edge, and Firefox flows.
- Improve path handling and source output behavior for more consistent CLI runtime output.
- Stabilize remote zip/template handling and companion loading defaults.
- Improve extension developer feedback by making Extension ID output more reliable and less noisy.
