# `feature-scripts`

`feature-scripts` is the scripts pipeline for `plugin-web-extension`.

It is responsible for:

- turning manifest script declarations into Rspack entries
- wrapping content scripts so they can mount into isolated roots
- keeping content-script runtime behavior separate from page/script entries
- enforcing the canonical content-script contract the rest of the pipeline reads (see below)

The dev reload and HMR strategy lives in `programs/develop/plugin-reload`, which
registers after this plugin and decorates the entries created here. The reinject
runtime a dev session adds to each content script lives there too, and reaches the
wrapper through its extension points (see below). When a MAIN world registration
changes, `warn-main-world-registration-changed` hands each build's set to
`trackMainWorldSet` in `lib/session-restart-signal.ts`, which the dev server answers
from `dev-server/main-world-restart.ts`, and warns only when
no session can restart. The dev server settles, asks for the restart and marks the
builds it replaces in `dev-server/session-restart-holds.ts`, where `plugin-browsers`
and the dev server read it through `isAwaitingMainWorldRestart`.

## Entry point

`index.ts` applies nothing when the manifest path is not a file. Otherwise it
applies these steps in this order. A step with no note runs in every mode and
for every browser. `__spec__/scripts-plugin-steps.spec.ts` pins which steps a
real compiler takes per mode and browser.

1. `AddScripts`: script entries from the manifest and `scripts/`
2. `CompileMainWorldScripts`: in development, MAIN world files compile apart
   from the HMR runtime. In production, a MAIN world copy gets its own layer
3. `KeepCompletionValue`: a `scripts/` file ends on its own value
4. `PlaceRuntimeScriptSheets`: a `scripts/` file carries the sheet of its CSS
   modules. Development also prunes stale sheets after each build
5. `RootInjectedSheetUrls`: injected sheets name their `url()` targets from the
   extension (not on WebKit). A target that climbs out of the extension root
   stays as written, and the build warns once that the file isn't in the output
6. `TakeExtensionBase`: defines the base attribute and scheme everywhere, and
   on Gecko opens each MAIN world file on the read of the base
7. `PairRuntimeMainWorldBridges`: pairs runtime MAIN world registrations with a
   bridge (Gecko only)
8. `RouteMainWorldCopies`: routes MAIN world calls to the copy build (only when
   a file runs in the MAIN world at runtime)
9. `TraceRuntimeLoadedFiles`
10. `AddContentScriptWrapper`
11. `KeepGetURLImportsNative`
12. `AddBaseUriRuntimeModule`
13. `PruneMainWorldBridges` (production only)
14. `ValidateEmittedScriptSyntax`
15. `StampWebkitUtf8Bom` (WebKit only)
16. `WarnSplitInitialChunks`
17. `WarnPageContextWorker`
18. `WarnPageRelativeScriptPath` (Gecko only)
19. `WarnMovedPageRelativeUrls`
20. `WarnUnknownRegistrationWorld`
21. `WarnMainWorldRegistrationChanged` (development only)
22. `WarnMissingBuildConstants` (production, and a development build with no
    dev session)
23. `WarnUnshippedRuntimeAssets`

## Important files

- `contracts.ts`
  Defines the canonical content-script entry and asset names like `content_scripts/content-0.js`, and `isDevContentScriptStandInAsset`, which knows the files a dev session ships beside them (`dev-stub-N.js`, `dev-css-N.js`, `dev-sheet-N.css`, named in `plugin-reload`), so a feature here can skip them without importing `plugin-reload`.

- `steps/add-scripts.ts`
  Reads manifest script fields, validates paths, creates Rspack entries, and synthesizes a sequential data-url entry when a single content-script group declares multiple files.

- `steps/add-content-script-wrapper/*`
  Adds the loader/wrapper layer for content scripts and emits MAIN-world bridge scripts when needed. The wrapper is load-bearing in every mode: it converts `export default fn` into the `__EXTENSIONJS_mount(...)` call that invokes the user's default export, without it, production tree-shakes the entire content-script body.

  The wrapper rules sit at the front of `module.rules`, ahead of every rule `extension.config.js` added, and loaders run from the last rule to the first. A loader of the project with no `enforce`, or with `enforce: 'pre'`, is handed the file as written, and the wrapper reads what it returns before the transpiler does. A loader with `enforce: 'post'` is handed the wrapped and transpiled text. A plugin of the project applies after this one, so a rule it puts in front of the list as it applies would run after the wrapper: `scripts-lib/front-rules.ts` takes the front again once every plugin has applied, and that rule is handed the file as written too. When a loader returns text with no default export for a file that has one as written, the build stops and names the file and the loader. The wrapper applies in production too, with no option to turn it off.

  The wrapper prints nothing and has no reload branch. A dev session and a shipped bundle differ only where the shipped one shows the page less: a shipped MAIN world bundle sets no cleanup global on the page's window, and a declared MAIN world bundle clears the bridge base it takes on every engine when shipped, on Chromium alone in a dev session. Another plugin adds its own text at named points of the emitted script through `plugin-web-extension/shared/content-script-wrapper-extensions.ts`: `extendContentScriptWrapper(compiler, extension)` adds to a list the loader options carry by reference, and the loader asks each extension for its text at every point. `plugin-reload` adds the reinject runtime this way in a dev session. A build with no extension emits the wrapper alone. The owner key the wrapper writes (`__EXTENSIONJS_REINJECT_KEY` and `data-extjs-reinject-key`) keeps its spelling, so shipped bundles stay byte for byte what they were.

  A content script with an `import` or an `export` may await at the top level, and its default export mounts only once that `await` ends, so a `run_at: document_start` script that awaits mounts later than `document_start`. In a dev session a copy that is still waiting when the next one is injected is cleaned up and never mounts.

- `steps/trace-runtime-loaded-files.ts`
  Copies through runtime-loaded files the module graph cannot see (classic worker `importScripts(...)`, `executeScript`/`insertCSS` `files` payloads, `{file}` entries of `contentScripts.register` and `userScripts.register`). A data or media file that a script names as a plain string inside a folder also ships, at the path the page or worker asks for, and a copied stylesheet brings its `url()` targets. Three more shapes ship a file no call names, each at the address the browser asks for:

  - A page spelled as a path with a folder in it, as a whole string or as the run of a template a query follows (`'api-panel/api-panel.html'`, `` `${origin}/api-panel/api-panel.html?id=${id}` ``). The page ships at that path from the root, and beside a page whose script names it, with every file it loads. A bare name such as `'privacy.html'` is not read, and a page the manifest or the `pages/` folder compiles is never copied as written.
  - A `src`, `href` or `poster` inside markup a string holds (`'<img src="../../assets/sun.svg">'`). The path is resolved the way the browser does it from each page that runs the script, so one that climbs above the root is clamped to the root, and a file kept beside a page the build moved ships under the folder the page moved to. Only a file a page reads as it is counts (pages, sheets, images, fonts, media, JSON, WebAssembly), never a script, `manifest.json`, `package.json` or a config file, nor anything under `node_modules`, `dist`, `public` or a dot folder. Markup in a content script is left alone, since a web page resolves it against the site.
  - A link from a compiled page to a local page (`<a href>`, `<area href>`, `<form action>`). The linked page ships beside the compiled page, which may sit in another folder than the source (`popup/about.html` ships as `action/about.html`), with what it loads and the pages it links to, up to eight links deep and once each. A link to a page the manifest ships opens the compiled page. A compiled page that also ships at the path its author wrote, because a script holds that path, has its linked pages shipped beside that path too. The markup of the compiled page is not changed. A page with a `<base>` element is not read.

  Two more rules hold for every scan. A path left in a comment names nothing: a script is read without its JavaScript comments, and page markup without its HTML comments, in the trace and in `warn-unshipped-runtime-assets` alike. A folder or file name may hold a space, written as it is or as `%20`, and such a path ships at the same places a path without one does. A name that starts or ends on a space is prose, and a string ships a file only when it resolves to one the project holds.

  An injection call a script of a compiled page makes is read twice. Chromium reads its path from the root of the extension, so the file ships there. Firefox reads it against the page, which the build moved (`popup.html` becomes `action/index.html`), so the Firefox output also carries the file at the path the moved page asks for (`action/content.js`), copied or compiled the way the root copy is, and `warn-page-relative-script-path` stays quiet. The string the author wrote is not changed. A file kept beside the page source, with none at the root, ships at that path alone. A page with a `<base>` element, and a `scripts/` entry the main build compiles, are left to the warning.

  A call may take its files from a value, such as `files: [file]` inside a helper. When a source file holds a `scripting.executeScript`, `scripting.insertCSS`, `scripting.registerContentScripts`, `tabs.executeScript` or `tabs.insertCSS` call whose `files`, `file`, `js` or `css` is not a list of strings and constants, every string of that same file that names an existing `.js`, `.mjs` or `.css` file of the project ships the way a literal entry does. An import specifier is not read, and nothing ships from `node_modules`, `dist`, `public`, a dot folder, or over a file the build already emits at that path. A string in another module than the call is not read.

  A file that ships says nothing. `CodeNamedFileNotShipped` names a file the build may not copy, and `MarkupStringFileAddressGuessed` says the build shipped a file at the root because no page runs the script that holds the markup, such as a service worker that sends markup to a page. Both name `public/` as the way to ship a file as it is. A path a script finishes at runtime, as `'img/notif_' + kind + '.png'`, ships every asset file of that folder whose name starts that way, at the root and beside a page or worker the build moved. A prefix only handed to `getURL` ships at the root alone. A prefix that takes in more than 1000 files ships nothing and keeps the `RuntimeAssetFolderNotShipped` warning.

- `steps/keep-geturl-imports-native.ts`
  Keeps `import(chrome.runtime.getURL(...))` a native `import()` in the emitted bundle.

- `steps/validate-emitted-script-syntax.ts`
  Fails loudly on syntax errors swc tolerates but browsers silently refuse to inject.

- `steps/compile-main-world-scripts.ts`
  Compiles MAIN world groups in child compilations during development, so the HMR runtime never lands on the page.

- `steps/warn-*.ts`
  Build warnings for mistakes the build would otherwise pass in silence. Each file names the case it warns about.

- `scripts-lib/*`
  Shared helpers: script entry paths (`utils.ts`), MAIN world discovery from source (`runtime-main-world-scripts.ts`, `registration-worlds.ts`), the bridge pairing and copy routing wrappers, injected sheet URLs, build constants, the taken extension base and completion values.

## Canonical contract

The rest of the dev pipeline does not infer content entries from user folder names. It relies on the canonical contract exported by `contracts.ts`.

- Entry names: `content_scripts/content-${index}`
- JS assets: `content_scripts/content-${index}.js` (a dev session adds a hash segment before `.js`)
- CSS assets: `content_scripts/content-${index}.css` (same hash rule)
- Layer: `extensionjs-content-script`

That contract is consumed by:

- `feature-manifest` (manifest overrides, dev content script paths, dev injected hosts)
- `feature-web-resources` (web accessible resources)
- `plugin-reload` (classifier, dev content script registry, reload strategy, and keeping the page HMR loader off content entries)
- `plugin-css` and `plugin-js-frameworks` (the content script layer)

If this contract changes, update those consumers together.

## Multiple content files

When a single manifest content-script group declares multiple files, `AddScripts` emits a sequential data-url module that imports all resolved JS and CSS inputs in order.

That keeps the user-facing manifest contract intact while giving the bundler and reload layer one canonical content entry to track.

When every file of a group, or every script of a page, is a classic script, `classic-concat-loader` joins them into one module, the way the browser runs them in one scope. A file of that list deleted during a session is left out of the joined module. The step that owns the reference reports it: `feature-html` for a page script (a warning, an error under `EXTENSION_STRICT_REFS=true`), `AddScripts` for a manifest field (an error). The module is named for the first file of the list. When that one is deleted, `ResolveClassicConcat` (`shared/classic-concat.ts`) names the module for the first file left, and for the loader itself when none is left, so the session keeps building and picks the files up again when they return.

A `scripts/` file is built on its own, so the files of one `executeScript` or `registerContentScripts` call cannot be joined. The wrapper shares their names in place of that: a file with no `import`, no `export` and no `require()` call ends by defining each top-level `function`, `var`, `let`, `const` and `class` name on the global of its world (`scripts-lib/classic-shared-names.ts`), read and written in place, so the next file injected finds them the way it does in a browser. A guarded export such as `if (typeof module === "object") module.exports = Lib` keeps the file a classic one. A name is defined and never assigned, so `name` or `location` runs no setter of the page. A file that asks `typeof module`, `typeof exports` or `typeof define`, as a UMD header does, is answered the way a browser answers: `AddScripts` marks its entry request with a query, and the wrapper runs the marked module with none of the three defined and `this` set to the global, so the header takes the branch that sets a global. The same file imported by another module is a module of its own, unmarked, and still exports. A MAIN world file and a content script the manifest declares keep their names to themselves.

A file that is the whole of an entry (one content script, a stylesheet of a group, a service worker, one background script) and is deleted during a session gets the same `AddScripts` error, and only that one: the bundler's own report for the entry request is dropped. The bundler builds the entry again when the file is back on disk. A MAIN world group behaves the same: `CompileMainWorldScripts` skips its child compilation while a file of the group is missing and watches that file, and it watches what the child could not resolve, so a deleted import of a MAIN world script builds again when it returns, still as a MAIN world bundle.

## MAIN world support

MAIN-world content scripts get wrapper-side bridge script generation in `add-content-script-wrapper`. Where each bridge sits is one rule, `mainWorldBridgeIndexes` in `contracts.ts`: after every declared group, in the order of the MAIN world groups this browser loads, so a group left with no file for the browser gets no bridge. The build here reads it, and so does `buildContentScriptsMeta` in `feature-chunk-loading`, which tells the chunk loader each bundle's world in every build. `__spec__/bridge-index-rule.spec.ts` checks that both agree with the emitted manifest.

The main bundle and bridge bundle are both registered under canonical content asset names so browser-side reinjection and source tracking stay deterministic.

A `scripts/` file the background or an extension page (options, popup) puts into the MAIN world at runtime, with `scripting.registerContentScripts` or `executeScript({files, world: 'MAIN'})`, has no manifest group to pair a bridge with. On Gecko targets `pair-runtime-main-world-bridges` emits the bridge as `scripts/extjs-main-world-bridge.js` and prepends a wrapper to the background bundle, and to the bundle of each page that registers or injects, that registers it beside each `world: 'MAIN'` registration, under the id `extjs-main-world-bridge:<id>`. The wrapper follows updates and unregistrations and hides the pairs from `getRegisteredContentScripts`. Chromium targets and projects with no such registration are left alone.

Each pair is registered right before its own file and at that file's `runAt`. A production bundle takes the base at boot and clears the attribute in a microtask, so every file of one registration reads it first, and a later `import()` uses the base taken at boot. A development bundle keeps the attribute, as a declared group does. A production file that resolves nothing against the base is left unpaired, and a build where no file does ships neither the wrapper nor the bridge. A callback passed to a wrapped method is answered from the browser's own callback, so `runtime.lastError` names a failure there.

The build finds these calls by reading source (`scripts-lib/runtime-main-world-scripts.ts`). It reads the background, the scripts of every extension page, and the local modules they import, up to eight imports deep, resolved through the build's own resolve block, so aliases, tsconfig paths and linked workspace packages are followed. The path may be a literal in the call, a `const` of the same file, or an exported `const` one import away.

It does not see a call inside an installed package under `node_modules`, a link that leads out of the workspace, a `let`, a name declared twice, a constant behind a second hop, or a path built at runtime. Such a file gets neither the MAIN world treatment nor the pair. A declared `content_scripts` group stays with the manifest lane.

### One file in both worlds

Chromium injects one file path once per frame, so a file registered in both worlds under one path runs in the isolated world alone. The two worlds also need two builds: the isolated one carries the extension APIs and the reload hooks, the MAIN one runs on the page itself. When the source names a `scripts/` file in the MAIN world and in the isolated world, the build keeps `scripts/<name>.js` as the isolated build and emits a second one, `scripts/<name>.extjs-main-world.js` (`mainWorldCopyEntryName` in `contracts.ts`). An author's own file of that name wins, and no copy is made.

A file a `registerContentScripts` or `updateContentScripts` call puts in the MAIN world alone gets the copy too, next to `scripts/<name>.js`, and both are MAIN world builds. The browser keeps the path a file was registered under, across sessions and updates, so a MAIN registration is always sent to the copy: that path stays a MAIN world build when the isolated world starts or stops running the file. A file the MAIN world runs by `executeScript` alone leaves no path behind and ships once.

`route-main-world-copies` prepends a wrapper to the background bundle, and to the bundle of each page that registers or injects. It sends a `world: 'MAIN'` use of the file through `registerContentScripts`, `updateContentScripts` and `executeScript` to the copy, and `getRegisteredContentScripts` answers with the name the author wrote. An update that names the files or the world alone waits on a read of the registry, so the wrapper first makes the same call with an id the browser refuses: a malformed argument throws where the author made the call, and nothing changes. On Gecko it sits inside the bridge pairing, so the pair is made for the copy.

The world is read by `scripts-lib/registration-worlds.ts`. It reads a literal, a `const`, a choice between the two literals, a spread over a literal or constant object, and a `.map(...)` over a literal or constant list where the element is the world or the file. A call with no `world` is an isolated one.

A world the reading cannot settle (a parameter, a function call, a spread of an unknown value) is unknown, and never the MAIN world alone. An unknown world keeps the isolated build under the author's path, and `warn-unknown-registration-world` names the call site once.

The steps take this list once, as the compiler is made. When a later edit changes it, `warn-main-world-registration-changed` restarts the dev session, and warns instead where no session can restart.

## Unicode noncharacters

Chrome refuses a content script or its sheet that holds a raw Unicode noncharacter (U+FDD0 to U+FDEF, or the last two code points of a plane), and the extension with it. `steps/escape-noncharacters.ts` writes each one as its escape in every emitted `.js` and `.css` file. It runs twice: once ahead of the source maps, and once after the last step that can add or rewrite a file.

Two limits are known and accepted:

- The second pass changes a file after its source map is written. When it finds a noncharacter a late step added, the columns after it on that line are off by the length of the escape in the map. The first pass covers everything the project and its dependencies wrote, so this touches only text a late step brings in.
- An escape names the same character in a string, a regular expression and a template, but not in a raw template. `` String.raw`…` `` holding a raw noncharacter reads the six characters of the escape afterwards. Write the character there as `${'\uFDD0'}`, which survives the escape with its value.

## Testing

Focused unit coverage for this feature lives in `__spec__/`.

High-signal specs include:

- `scripts-plugin-steps.spec.ts` (which steps a real compiler takes per mode and browser)
- `add-scripts.spec.ts`
- `content-script-wrapper.spec.ts`
- `plugin-boundary.spec.ts` (this folder imports nothing from `plugin-reload` or `plugin-browsers`, carries no reinject runtime, hint or file names of a dev session, keeps no restart state and reaches the dev server only through its restart API, and no part of `plugin-web-extension` reads whether a build is a reload session)
- `contracts.spec.ts`
- `get-bridge-scripts.spec.ts`

`production-page-exposure.spec.ts`, `production-bundle-payload.spec.ts` and `user-loader-order.spec.ts` (what a loader of the project is handed, and that the wrapper reads what it returns) run real builds and resolve the loaders from `programs/develop/dist`, so they need `pnpm compile` in `programs/develop` first.

Reload-strategy specs live in `plugin-reload/__spec__/`. Behavioral reload verification is covered by the scripts templates in the public [extension-js/templates](https://github.com/extension-js/templates) repo.

## Maintenance notes

- Keep path-sensitive helpers inside `steps/` or `scripts-lib/` so imports remain local and easy to refactor.
- Prefer documenting canonical entry behavior in `contracts.ts` and this README instead of scattering assumptions across comments.
- If files move again, update this README alongside import paths so the folder remains self-describing.
