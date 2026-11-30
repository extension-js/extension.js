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

## Also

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

## Upgrade notes
