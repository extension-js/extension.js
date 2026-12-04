# Messaging

Every line Extension.js prints follows one grammar, and every machine result uses one envelope.
Humans read the pretty output, agents read the JSON, and neither has to guess.

If you are writing or reviewing a message, this page is the whole rulebook. `pnpm check:messaging`
enforces the parts a script can check, and the CLI test suite enforces the rest.

## Line grammar

Every user-facing line is a prefix followed by one sentence, one concern per line.

| Channel | Prefix | Color | Use |
| --- | --- | --- | --- |
| info | `⏵⏵⏵` | gray | progress and state |
| success | `⏵⏵⏵` | green | a thing finished |
| warn | `⏵⏵⏵` | bright yellow | proceeding, but you should know |
| error | `⏵⏵⏵` | red | stopped, or a result is wrong |
| debug | `···` | dim gray | maintainer internals, `--debug` only |

All five channels occupy the same three columns, so output stays aligned no matter what
happened. The color carries the severity.

`ERROR`, `✖✖✖`, and a bare `⚠` are not prefixes. The rule is positional: a retired glyph is
only a violation at the head of a rendered line, so bundler output quoted inside a
compilation error body can never trip it.

## Voice

Every line is one of two classes, and the class decides the mood.

**Status lines** state what happens or happened. Present or past tense, never imperative:
"Recompiling due to file changes…", "Extension ready for development." A status line written
as a command reads like an order to the user, which is the defect class this split retired.

**Instruction lines** are imperative remedies: "Install Chrome, or choose another browser
with `--browser edge`." They appear in error and warning remedies, in help text, and in
command descriptions. One action per sentence.

The rest of the voice rules:

- Second person, active voice. The subject is the thing that acts: "The dev server listens
  on port 3001", not "Port 3001 will be used".
- Say the result, not the mechanism. "Chrome could not load the extension", not "CDP attach
  failed on target". Internals go to debug.
- Sentence case everywhere. Proper nouns only (Chrome, Extension.js, Manifest V3).
  Exceptions: card labels ("Extension ID") and uppercase evidence labels ("PATH", "REASON").
- Tense by channel: progress is present tense with a single trailing `…` allowed. Success is
  stative, marked by the green glyph, with no celebration words. Failure is a plain statement
  followed by an imperative remedy.
- Contractions preferred: "can't" over "cannot".
- Prefer "choose" over "pick" or "select".
- Sentences stay under 25 words, one instruction per sentence.

## Copy rules

1. One sentence per line, ending with a period, on every human channel. Debug key=value
   lines never end with a period. Card rows and evidence rows are data, no periods.
2. No em dashes, no semicolons, no exclamation marks in message prose.
3. Forbidden words: "successfully" (the channel already signals success), "please", "oops"
   and "sorry", and "Invalid" as a sentence opener. Say what would be valid, or open with
   "Can't …" and put the offending value in an evidence row.
4. Emoji are banned everywhere except the identity card's 🧩 head.
5. Every value carries its noun: "port 8080", "Chrome 138.0.7204.49", "512 ms", "PID 41250".
6. Never name an internal step the user did not ask for. Writing a lockfile or scanning a
   folder is debug, not info.
7. The brand is `Extension.js` in prose, always. The lowercase forms are for identifiers
   only: cache directories, config paths, bundler tap names, resource queries.
8. The artifact is an `Extension` on Chromium and Safari, an `Add-on` on Gecko. Edge ships
   extensions through a store called Add-ons, but the artifact is still an Extension.
9. The ellipsis is `…` (U+2026), never three periods.

## One fact once

Every fact has exactly one home per tier:

| Fact class | Home |
| --- | --- |
| Session identity (versions, browser, extension, ID, profile, binary, run) | the card, only |
| Events (compiled, recompiling, exited, port fallback) | flow lines |
| Diagnostics | debug channel, key=value |

Consequences:

- Flow lines never restate a fact the card already shows. How the binary was chosen lives on
  the card's Browser row, never in a pre-card flow line.
- The ready line names no browser. The card's Browser row already did.
- Paths appear in card rows and error evidence only. Card rows collapse the home directory
  to `~` for scanability. Evidence and debug rows never collapse, because they must paste
  back into a shell unchanged.
- Versions appear in the card only, unless the version is the error cause.
- Ports appear only when deviating from the default or when the user must connect.
  Otherwise they are debug.

## Tier ladder

New messages declare their tier before their copy is written.

- Tier 1, default: the card, one compile line per build, the ready line, warnings, and
  errors. Nothing else.
- Tier 2, debug (`--debug` or `EXTENSION_DEBUG=1`): `··· <area> key=value` lines in a
  frozen grep-able format. Debug adds lines, it never rewrites tier 1.
- Tier 3, machine: the JSON envelope, `ready.json`, and `events.ndjson`.

## The boot sequence

The contract for `extension dev` with the default managed browser:

```
⏵⏵⏵ [12:01:33] My Extension compiled in 512 ms.

 🧩 Extension.js 4.0.20
    Browser        Chrome for Testing 138.0.7204.49
    Extension      My Extension 1.0.0
    Profile        ~/my-extension/dist/extension-js/profiles/chrome-profile/calm-teal-otter

⏵⏵⏵ Extension ready for development. Watching for file changes.
```

A pinned binary or a system install is named on the Browser row, as `(pinned with
--chromium-binary)` or `(system install)`. A pin names what set it: the flag, the variable, or the
config key as `(pinned with browser.chrome.chromiumBinary in extension.config.js)`. The card gains no row and no flow line is added:

```
 🧩 Extension.js 4.0.20
    Browser        Chromium 139.0.7259.2 (system install)
    ...
```

The encoded rules:

- The order is compiled, then card, then ready, in both launch modes.
- The compile line keeps its timestamp and never says "successfully". The marked variants
  count what they mark: "compiled with 2 warnings in N ms.", "failed to compile with 1 error
  in N ms." A failed compile never says "compiled".
- In `dev` and `preview` the line follows the diagnostics it counts. In `build` and `start`
  it comes first, so a warning line ends ", listed below."
- Exactly one blank line above and below the card. The card prints once per
  (browser, dist) pair.
- The ready line is green, uses `artifactNoun()`, names no browser, and states the watch
  state.
- The provenance parenthetical on the Browser row appears only for a pinned binary or a
  system install.
- Rebuilds reprint only the compile line.
- `build` swaps the Profile row for an Output row and closes with
  "Extension built for production in dist/chrome." A failed build closes with
  "Build failed with N errors."
- Timestamps appear only on recurring lines, which is the compile family.

## Color and glyph

One meaning per color, and meaning never lives only in color (`NO_COLOR` safe, pintor
implements the full NO_COLOR, FORCE_COLOR, and TTY matrix).

| Color | Meaning |
| --- | --- |
| red | failure |
| yellow | warning |
| green | success and ready |
| gray | de-emphasis: timestamps, card values, evidence labels |
| blue | typeable input: commands, flags, env vars |
| underline | a location: path or URL |
| dim | the debug channel |

Ports and durations are values, not input, so they are never blue. One glyph `⏵⏵⏵` on
human channels, `···` dimmed for debug.

## Error anatomy

A failure has a fixed three-part shape:

```
⏵⏵⏵ Can't find the Chrome binary.
NOT FOUND /Users/dev/.chromium/chrome
Install Chrome, or choose another browser with --browser edge.
```

1. The label line: red glyph, one sentence, what did not happen. Never "Error:", never
   `E_` codes (those live in the envelope).
2. Evidence rows: uppercase gray label, underlined value, one fact per row. The approved
   evidence labels are `PATH`, `REASON`, `NOT FOUND`, `USING`, `CACHED`, `EXPECTED`, `GOT`.
3. The remedy, last: imperative, one action per sentence, typeable text in blue, at most
   three alternatives as `- ` bullets. If the remedy is unknown, say what to report. Never
   pad.

Info lines that carry data reuse the same row grammar with the data-line label set: `URL`,
`GOT`, `SOURCE`, `FLAGS`, `CONFIG`. A new label in either set gets added to this page on
purpose, not invented inline.

Warnings use the same shape in yellow, and a warning prints before the action it concerns.
A warning with no evidence and no remedy is probably an info or debug line.

## Command descriptions

A command description is one imperative sentence, and it lives in exactly one place: the
command table in `programs/extension/helpers/messages.ts`. Both the `--help` screen and
commander read from it, so the two can never disagree.

The voice rule is a curated list of verbs, not a spelling heuristic. A description has to start
with a verb that is already on the list, and adding a command means adding its verb on purpose.
A suffix rule would be the wrong gate in both directions: `Process`, `Address`, and `Express`
are imperative and end in `-s`, while a noun phrase like "Configuration of the dev server" ends
in neither `-s` nor `-ing` and is still wrong. The suffix heuristic runs against the verb list
itself instead, so it can never block legitimate copy. It exists to stop one specific move:
widening the list with `Creates` to make a failing description pass.

Commander's own parse failures render through the error anatomy too, with suggestions as the
remedy. The raw `error: unknown option` form never reaches the user.

## Debug output

Debug is enabled by `--debug` on any command, or by `EXTENSION_DEBUG=1`.

Debug **adds** lines. It never rewrites a line you would have seen anyway, and it never changes
a prefix. Anything printed without `--debug` is printed identically with it.

Debug lines are greppable, not prose:

```
··· locales  include manifest=true root=false default_locale=none
··· json     deps=0 features=2 critical=1
··· manifest overrides keys=12 devCssStubs=0
```

The older `--author`, `--author-mode`, and `EXTENSION_AUTHOR_MODE` names still work as hidden
aliases and accept any truthy value. They are deprecated, use `--debug` instead.

## The identity card

A top-level command prints one card, in the boot order above:

```
 🧩 Extension.js 4.0.16
    Browser        Chromium 141
    Extension      out-probe 1.0.0
    Profile        ~/out-probe/dist/extension-js/profiles/chromium-profile/calm-teal-otter
```

Rows are omitted when the value is unknown. There is no `n/a`. The card holds at most three
rows, and a launch offers them in priority order: Browser, Extension, Profile, Run ID,
Extension ID. The head carries no color. Row presence follows fact availability, not call
site: `build` shows an Output row, a launch shows Profile, and the Extension ID takes the
third row when a run has no profile to report. Run ID appears only when a caller asks for
it, as the `--no-browser` card does in place of Output. There is no Binary row. A launch that
cannot show the card, such as the deduped preview leg of `start`, keeps the standalone debug
profile line instead.

**The extension ID and the run ID are never abbreviated.** People paste the extension ID
straight into `chrome://extensions`, and a truncated value sends them hunting for the rest.
Machine consumers never read this line: session state lives in `ready.json` and
`events.ndjson` under `dist/extension-js/<browser>/`, and those are the interfaces to parse.

Fallback paths render the same card with fewer rows, never a different layout.

## Machine output

`--output json` prints exactly one JSON document on stdout:

```jsonc
{
  "schema": 1,
  "ok": false,
  "command": "dev",
  "status": "compile-failed",
  "value": null,
  "error": {"code": "E_FIRST_COMPILE", "message": "…"},
  "hint": "…",
  "warnings": []
}
```

What is stable and what is not:

- `schema` is the version of this envelope. It only changes when a field changes meaning.
- `ok` and `status` are the contract. Branch on these.
- `error.code` is stable and greppable. It matches `E_[A-Z0-9_]+`. A code that starts with
  `W_` is a warning the run carried on past, and it appears only in `warnings` and on an
  `error.details` entry whose `severity` is `warning`.
- `error.message` and `hint` are free copy. They can change in any release. **Do not parse
  them, and do not match on the pretty output either.** If you need a signal that is not in
  `ok`, `status`, or `error.code`, open an issue and it will be added to the envelope.
- `value` carries the payload on success. On a failure it is `null`, except on a session frame
  of `dev`, where it still describes the session, and on a `build` of several browsers that
  stopped partway: there `value.browsers` lists the browsers already built and the frame's
  `browser` names the one that failed.
- `warnings` lists each coded warning the run carried on past, as `CODE: text`, once each. A
  `build` frame carries it on success and on failure alike, and it is `[]` when there is none.
- `error.details` is present when a compile failed and lists each diagnostic behind it, errors
  first, as `{code?, message, file?, line?, column?, severity, name?}`. `code` is the table
  code the diagnostic resolves to and is absent when none does, `severity` is `error` or
  `warning`, and `file` is relative to the project root. The list is capped at twenty entries
  and the frame sets `truncated: true` when it was cut.
- `restart-failed` is a `dev` status that does not end the stream: the session tried to rebuild
  itself after a change that needs a new compiler (a manifest entry, an env file, a public
  folder) and could not. `ok` is `false`, `value.serving` is `true`, and
  the previous build keeps serving.
- A `dev` restart that succeeds writes `ready` again once the new server's first compile is
  green, the moment `ready.json` goes from `starting` back to `ready`. That frame's `value`
  carries `restarted: true`. Until then the stream writes the compile frames as usual.
- A `dev` stream ends with exactly one terminal frame, and nothing is written after it. A
  terminal frame means the process is ending. The terminal statuses are `failed`, `usage` and
  `stopped`. Stop reading at the first one. Every other `ok: false` frame leaves the session
  running and the stream open, so do not start the command again on one of them: the session
  is still alive and a second one is refused with `E_SESSION_EXISTS`.
- A session that ends on its own with nothing wrong, such as one with an auto-exit deadline,
  writes a `stopped` frame with `ok: true`. Its `value` describes the session and carries
  `exitCode: 0`. A session stopped by a signal writes `stopped` with `ok: false` and the code
  `E_INTERRUPTED`.
- A stop that does not finish within its 10 second shutdown bound ends the process with exit
  code 1. When nothing wrote a terminal frame before that stop (an auto-exit deadline, for
  example), the last frame is `failed` with the code `E_SHUTDOWN_TIMEOUT`, and its `value`
  carries `exitCode` and `shutdownTimeoutMs`. A signal keeps its `stopped` frame.
- `browser-exited` does not end a `dev` stream: the dev server outlives its browser and goes on
  compiling. It is written once per exit, by whichever of the ready report and the exit watcher
  reads the exit first, with `error.code` `E_BROWSER_LAUNCH` (or `E_PROFILE_LOCKED`) and
  `value.readyCode`. Stop the session before running `dev` again.
- On `browser-exited` and `ready-failed`, when the CLI knows the way out of the code (for
  `E_PROFILE_LOCKED`: close the browser that holds the profile, or pass `--profile`), the hint
  starts with that remedy and then says the session keeps running.
- `load-refused` does not end a `dev` stream: the session keeps running and offers the
  extension again on the next compile. `error.code` is `E_EXTENSION_LOAD_REFUSED` and
  `value.readyCode` is `extension_load_refused`. A compile the browser takes writes `ready`,
  and a refusal after that is written again.
- `ready-failed` is a `dev` status that does not end the stream. It is written in two cases:
  - a compile finished and the ready contract still reports an error that carries no browser
    verdict of its own. `error.code` is the code `codes.json` maps the contract's id to, the
    one `--wait` reports for the same contract (`E_PROFILE_LOCKED` for `profile_locked`), or
    `E_READY_ERROR_STATUS` for an id the table does not list. A later compile that clears the
    error writes `ready`.
  - the browser launch failed. `error.code` is the code the launcher stamped, or
    `E_BROWSER_LAUNCH` when it stamped none, and the hint says the next compile tries the
    launch again. Each launch that fails again writes one more `ready-failed` frame. A launch
    refused over a value you set is not this case: a binary pin that is missing or not
    executable, a Chromium-based or Gecko-based run with no binary, or system profile mode on a
    Gecko browser writes one `usage` frame and ends the session with exit code 1, since no
    compile changes the value.

  In both, `ok` is `false`, `value` describes the session and carries `readyCode`, the
  contract's own id, and the session keeps running.
- A process that exits with an error on the contract writes one terminal frame that carries the
  contract's code and `value.readyCode`, a browser exit or a refused load included. A launch
  that failed is `failed` there, or `usage` when the launcher refused a value the user set.
- A host that starts `dev` from the library gets a rejected promise when the dev server cannot
  start. The error carries `session`, the same description a frame's `value` holds, and
  `framed`. `framed` is `true` when the stream already carries its terminal frame, the one this
  failure wrote or an earlier one, so a host that prints frames writes its own only when
  `framed` is not `true`. A second start of a project and browser that a session of the same
  host still runs is refused with `E_SESSION_EXISTS` and `framed: false`, and the engine writes
  no frame for it, because the stream belongs to the running session. The host reports it.
- A library host can pass `hintFor(code)` with the dev options. The engine calls it for a
  terminal `failed` or `usage` frame that carries no `hint` and adds the string it returns.
  A frame with a hint of its own keeps it, and a resolver that throws or returns nothing leaves
  the frame as it was.
- A host that learns a session cannot go on calls `endSessionAsFailed(code, message,
  instanceId?)`, exported by the engine. It ends the session that `instanceId` names, the one
  in `value.instanceId`, or the newest live session when none is named. That session writes
  one `failed` frame with the code and message, on its own stream only. With `exitOnError`
  (what the CLI passes) the process then shuts down and exits 1. Without it the session lets
  go of its server, port and listeners and the host and its other sessions keep running. It
  returns `false` when no such session is live or the session is already stopping, and the
  host then reports the failure itself.
- `browser` is optional and names the session a frame is about, so a reader of `doctor`
  knows which browser the result describes. Commands with no session leave it absent.

`--output` is the one name for this flag. `--format` and `--wait-format` are deprecated aliases
of it.

`logs` is the one exception, and `capabilities` names it as such. It streams a record per event
rather than terminating with one envelope, so its `--output json` governs record encoding: on a
successful run stdout carries one JSON object per record and nothing wraps them. Read it line by
line, not with a single `JSON.parse`. Only its refusals (no session, a bad flag) emit the
envelope above. `capabilities` lists it under `recordStreamCommands`, and every name under
`outputJsonCommands` does terminate with exactly one envelope.

The schema, golden envelopes, and the full error-code table (`codes.json`, with the mapping
from the legacy `ready.json` codes, bridge error names, and doctor check ids) live under
`programs/extension/__spec__/contract/`. Copy them if you are building a tool on top of the
CLI. They are also what the CLI's own tests validate against, so they cannot go stale. Codes
may be added over time, and an existing code is never renamed within a schema, with one
exception: the release that introduced the `W_` prefix moved thirty warnings from an `E_` name
to the `W_` name with the same stem. Five of them are CDP faults a session carries on past, so
the `cdpFaultCode` value in `ready.json` was renamed with them. A code retired after it shipped keeps a row under `folded`
that names the code the same path reports now. That row is a record for a reader of the table.
Nothing at run time reads it and no alias exists, so a consumer that matches a folded name has
to switch to the code the row names.

A row marked `reserved` in `codes.json` is a code the table declares and the CLI does not emit
today, so no envelope carries it yet, and its `reason` says what keeps it off the wire. The
contract spec fails when a code is neither emitted by the source nor marked, when a marked code
gains an emit site, and when a reserved row has no reason, so the marker cannot go stale.

`--output json` is arriving command by command. The envelope shape above is the target for all
of them, and new code follows it.

Human lines route through the sinks in `messaging.ts`: `humanLine()`, `humanWarn()`, and
`humanError()`. When `EXTENSION_OUTPUT` is `json` or `ndjson`, `humanLine()` and `humanWarn()`
go quiet so frames own the stream, while `humanError()` still writes to stderr, because a
launch failure must never disappear just because a machine is listening. Never print a human
line with a raw `console` call.

## Verbosity

`--verbosity <silent|error|warn|info|debug>` sets how much a command prints. Every command
that prints takes it: `build`, `dev`, `start`, `preview`, `create`, `install`, `uninstall`,
`logs`, the `act` commands, `doctor`, `telemetry`, `publish`, `safari` and `capabilities`. The
default is `info`. A `verbosity` key under `commands.dev`,
`commands.start`, `commands.preview` or `commands.build` in `extension.config.js` sets it for
that command, and the flag wins over the key.

| Level | Prints |
| --- | --- |
| `silent` | Only the message of a failure that ends the run. The exit code is unchanged |
| `error` | Errors |
| `warn` | Errors and warnings |
| `info` | Everything a run printed before the setting existed |
| `debug` | The `info` lines plus the debug lines below |

`--silent` is `--verbosity silent` and `--debug` is `--verbosity debug`. Two flags that name
different levels fail with `E_INVALID_OPTION`. Machine output is never filtered: the
`--output json` frames, `ready.json` and `events.ndjson` are complete at every level.

What a command was asked for is its answer, not chatter, and prints at every level: the records
of `logs`, the value of an `act` command, the `doctor` report, the `telemetry` status, the share
link of `publish` and the `capabilities` report. A compile error that a `dev` session survives
is an error, not a failure that ends the run, so it shows from `error` up and not at `silent`.

A question a person must answer is not chatter either. The text it rests on leaves through
`promptLine` and prints at every level where the question is asked. A `silent` run asks nothing:
the first-run browser download takes the path of a session nobody can answer. A refusal of a
bad `--verbosity` value is one frame under `--output json` and `--output ndjson`.

The level lives in one place, `verbosity()` in `messaging.ts`, which every program's copy
reads from the environment (`EXTENSION_VERBOSITY`), so the CLI, the engine and a child process
agree. A line states its severity by the sink it uses:

| Sink | Level | Stream |
| --- | --- | --- |
| `humanLine()`, `infoLine()` | `info` | stdout |
| `humanWarn()`, `warnLine()` | `warn` | stderr |
| `humanError()`, `errorLine()` | `error` | stderr |
| `humanLineAt('warn' or 'error', ...)` | the level given | stdout |
| `errorLineAt('warn' or 'info', ...)` | the level given | stderr |
| `fatalLine()` | every level | stderr |

A build called with `silent: true` holds its stdout lines through
`holdHumanLines()` and keeps its warnings and errors on stderr, as it did before the setting.

Use `fatalLine()` only for the message of the failure the command exits on. Code that runs
inside the user's extension (content scripts, the service worker, the DevTools companion) is
not CLI output and keeps its own `console` calls.

## Frozen contracts

These shapes are parsed by tools and tests. Copy inside them may change, the shapes may not.

- The schema-1 envelope and its `CODES`. Copy inside `error.message` may change.
- The `ready.json` and `events.ndjson` provenance fields.
- The debug grep format: `···` glyph, 8-character area, key=value pairs.
- Card parse stability: the `🧩 Extension.js` head, the 15-character label column, the
  4-space row indent, empty rows omitted. Adding a row is shape-compatible. The column
  width and the head must not move.
- The four `messaging.ts` copies stay byte-identical (see below).
- `pnpm check:prose` applies to all message strings.
- The current channel-to-stream mapping (see deferred deviations).

## Deferred deviations

Known departures from the target, accepted on purpose. Do not fix them piecemeal.

- Human output does not yet split across stdout and stderr by channel. The harnesses were
  recently migrated onto the current mapping, so re-splitting is churn without payoff for
  now. The mapping itself is frozen above.
- The `logs` command's record printers keep their raw `console.log` calls on purpose: the
  records are the command's payload, chosen by `--log-format`, not human chrome, so the
  machine-mode suppression in the sinks must not apply to them.

## Where the copy lives

Message strings live in a `messages.ts` beside the code that prints them. The shared primitives
(`prefix()`, `fmt`, `card()`, `artifactNoun()`, the human sinks, the envelope, and the
error-code table) live in a `messaging.ts`.

That file is duplicated, on purpose, into each program that needs it:

```
programs/develop/lib/messaging.ts       (canonical)
programs/extension/helpers/messaging.ts
programs/create/lib/messaging.ts
programs/install/lib/messaging.ts
```

There is no shared package. `create` and `install` are small enough that depending on the
develop engine for one messaging module would drag the entire bundler graph behind it, and the
browser runner is deliberately extractable as a standalone bundle. A test asserts the four
copies are byte-identical and points at the canonical when they are not. Edit the canonical,
then copy it over the others.

## What the checker reads

`pnpm check:messaging` reads one derived surface, so a new print site is covered the day
it lands without anyone editing a list:

- every `programs/**/messages.ts` catalog, for every copy rule;
- every `programs/**/messaging.ts` copy, which is where the identity card head prints;
- every `programs/**/*.ts` file that imports a `messages` or `messaging` module, since a
  file that imports `prefix()` or `humanLine()` prints, for the retired-prefix and brand
  rules;
- one browser-side runtime that cannot import the Node helpers and is listed by hand:
  `programs/develop/dev-server/control-bridge/producer-runtime.ts`.

Specs, `dist/` and `node_modules/` are never read. Print `pnpm check:messaging --list` to see
the surface as the checker resolves it today. The rest of `programs/**/*.ts` spells the brand
lowercase as an identifier on purpose, for cache directories (`extension-js`), XDG directories,
webpack tap names and resource queries, and stays outside the brand rule. The lines printed by
`rslib.config.ts` are build tooling, not CLI output, and stay outside the standard.

## Checking your work

```sh
pnpm check:messaging   # prefixes, brand, ellipsis, voice, forbidden words,
                       # emoji, semicolons, glued periods
pnpm check:messaging --list   # the derived surface it reads
pnpm check:prose       # no em dashes anywhere
pnpm test:cli          # the command table, the help screen, and the JSON contract
pnpm test:dev          # the boot transcripts, byte for byte
```

`pnpm check:messaging` prints the offending `file:line`, the enclosing function, the rule it
broke, and the fix. It reads string literals rather than raw file text, so a spread, a regex,
or an identifier can never trip a copy rule. What a script cannot judge stays review
discipline: the status against instruction voice split, one-fact-once, tier placement, and
noun-with-value.
