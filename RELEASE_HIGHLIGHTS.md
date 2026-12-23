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

- **An SVG becomes a React component** with `import Icon from './icon.svg?react'`, and a plain import of the same file still gives its address.
- **A Svelte project's `svelte.config.js` preprocessors are read**, so the build runs the preprocessors the project already configures.
- **`extension preview <url>` fetches an archive again when its content changed**, and reuses the downloaded copy only when it is up to date.
- **More of what a page or a script names by a path now ships**: the pages a page links to, the files its own styles name, the pages a script opens with a computed query, and the files a piece of markup in a script names.
- **Build warnings name the source file and say what to do**, with new warnings for a public page that loads a file the build does not ship, a Firefox `executeScript` call with the `function` key, and `content_security_policy` keys no browser reads.

## Also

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

## Upgrade notes

- A font a stylesheet or a script names is always written as a file. A font under 2 KB used to be inlined as a `data:` address, which the default policy of an extension page refuses, so the built CSS and the list of files differ.
- The warning for a stylesheet that does not parse ends its `PATH` line with the line and column, as in `PATH content/styles.css:2:8`. A script that reads that line as a bare path must drop the suffix.
- A project with a `.gitignore` and no `extension-env.d.ts` gets that file name added to the `.gitignore` on its first build.
- `extension preview <url>` asks the server whether a downloaded archive changed, and sends a `t` token from the address as an `Authorization` header on that request.
- Several warnings and errors have new wording. No code was renamed or removed, so a script that matches on the code reads them as before.
