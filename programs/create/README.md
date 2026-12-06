[npm-version-image]: https://img.shields.io/npm/v/extension-create.svg?color=0065e6
[npm-version-url]: https://www.npmjs.com/package/extension-create
[npm-downloads-image]: https://img.shields.io/npm/dm/extension-create.svg?color=0065e6
[npm-downloads-url]: https://www.npmjs.com/package/extension-create
[action-image]: https://github.com/extension-js/extension.js/actions/workflows/ci.yml/badge.svg?branch=main
[action-url]: https://github.com/extension-js/extension.js/actions/workflows/ci.yml

[![Version][npm-version-image]][npm-version-url] [![Downloads][npm-downloads-image]][npm-downloads-url] [![CI][action-image]][action-url]

# extension-create

The standalone extension creation engine for Extension.js.
Use it to scaffold a new extension project from a template.

## Install

```bash
npm install extension-create
```

## Usage

Create a new extension with a single function call:

```javascript
import {extensionCreate} from 'extension-create'

// Create a basic extension (default template: javascript)
await extensionCreate('my-extension', {})

// Create a React extension and install its dependencies
// (dependency install is opt-in, since users normally run their own
// `npm install` so output is what they expect)
await extensionCreate('my-react-extension', {
  template: 'react',
  install: true
})

// On a server that creates the project for someone else, leave the server's
// own package manager out of package.json
await extensionCreate('/srv/projects/my-extension', {
  declarePackageManager: false
})
```

## API reference

### `extensionCreate(projectName, options)`

Creates a new extension project with the specified configuration.

#### Parameters

- `projectName` (string, required) - The name of your extension project
- `options` (object) - Configuration options
  - `template` (string, optional) - Template name, URL or the path of a template directory on this machine (written as a path, such as `./my-template`). Defaults to `'typescript'`. A URL must use `https://`. A plain `http://` URL, and an `http://` value in `EXTENSION_CREATE_TEMPLATE_URL`, fails unless `EXTENSION_ALLOW_HTTP_TEMPLATE=true` is set. A default that cannot be downloaded falls back to the bundled `javascript` template, unless `EXTENSION_CREATE_TEMPLATE_URL` is set: a failed override is reported with its cause and never replaced
  - `install` (boolean, optional) - Whether to install dependencies after scaffolding. Defaults to `false` so project creation is fast and users see the familiar `npm install` output on their own.
  - `declarePackageManager` (boolean, optional) - Whether `package.json` gets a `packageManager` field naming the package manager of the machine that runs the create. Defaults to `true`. Set it to `false` when a server creates the project for someone else, since pnpm and Yarn refuse to install a project whose field names another manager. A `packageManager` the template ships is kept either way
  - `cliVersion` (string, optional) - CLI version for package.json

## The AGENTS.md file

Every new project gets a short `AGENTS.md` that tells a coding agent how to run, check and build the extension. One that the template ships or that is already in the folder is kept as it is.

## Templates

Templates are sourced from the public templates repository. Browse the catalog on the [Extension.js templates page](https://extension.js.org/templates) and reference templates by name (for example, `content`, `content-react`, `content-vue`).

## License

MIT (c) Cezar Augusto.
