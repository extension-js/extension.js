// ██████╗ ███████╗██╗      ██████╗  █████╗ ██████╗
// ██╔══██╗██╔════╝██║     ██╔═══██╗██╔══██╗██╔══██╗
// ██████╔╝█████╗  ██║     ██║   ██║███████║██║  ██║
// ██╔══██╗██╔══╝  ██║     ██║   ██║██╔══██║██║  ██║
// ██║  ██║███████╗███████╗╚██████╔╝██║  ██║██████╔╝
// ╚═╝  ╚═╝╚══════╝╚══════╝ ╚═════╝ ╚═╝  ╚═╝╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {DEV_ENGINE_STORE_SOURCE} from '../../lib/dev-engine-store'
import {
  getCanonicalContentScriptEntryName,
  parseCanonicalContentScriptAsset
} from '../../plugin-web-extension/feature-scripts/contracts'
import type {Manifest} from '../../types'

// One set per manifest group. `isDevContentScriptStandInAsset` in the
// scripts contracts knows all three names, so a feature skips them.
export function devContentScriptStubAssetName(index: number): string {
  return `content_scripts/dev-stub-${index}.js`
}

// A CSS-only entry has no bundle to mark its world, so this script stands in
// for one: Chromium injects it beside the stylesheet and stamps the frame.
export function devContentScriptCssMarkerAssetName(index: number): string {
  return `content_scripts/dev-css-${index}.js`
}

// Chromium adds a registered sheet at document start and offers no way to ask
// whether it did. A one-rule sheet registered with the entry's own answers.
export function devContentScriptSheetProbeAssetName(index: number): string {
  return `content_scripts/dev-sheet-${index}.css`
}

// Chromium loads a static content script's bytes once, at extension load, so
// an edit can never reach a page through the manifest entry. In development
// the manifest entry becomes a stub that only signals the worker, the real
// bundles are registered at runtime from this registry, and a marker each
// bundle sets on its world lets every injection path skip a frame that
// already runs the current file.
export const DEV_CONTENT_SCRIPT_REGISTRY_ASSET =
  'content_scripts/dev-registry.json'
export const DEV_CONTENT_SCRIPT_MARKER_KEY = '__extjsDevContentScripts'
const DEV_CONTENT_SCRIPT_STUB_MESSAGE_KEY = '__extjsDevCsStub'
const DEV_CONTENT_SCRIPT_ID_PREFIX = 'extjs-dev-cs-'
export const DEV_CONTENT_SCRIPT_STATIC_RELOAD_KEY = '__extjsDevStaticReload'
export const DEV_CONTENT_SCRIPT_STATIC_BUNDLES_KEY = '__extjsDevStaticBundles'

interface DevContentScriptRegistryEntry {
  id: string
  entry: string
  matches: string[]
  excludeMatches?: string[]
  js: string[]
  css: string[]
  runAt: 'document_start' | 'document_end' | 'document_idle'
  allFrames: boolean
  world: 'ISOLATED' | 'MAIN'
  matchOriginAsFallback?: boolean
  // Globs have no dynamic-registration form, so the static stub alone decides
  // where such an entry runs and the worker injects on its signal.
  stubOnly: boolean
  // The manifest keeps this entry as emitted, so an edit reloads the extension.
  static?: true
  // Registered beside the entry's sheets: the custom property it sets on a
  // frame says the browser added those sheets there itself.
  sheetProbe?: {file: string; property: string}
}

interface DevContentScriptRegistry {
  version: 1
  entries: DevContentScriptRegistryEntry[]
}

interface DevContentScriptPlan {
  manifest: Manifest
  registry: DevContentScriptRegistry
  stubs: Record<string, string>
}

type ContentScriptEntry = Record<string, unknown>

function devContentScriptSheetProbeProperty(index: number): string {
  return `--extjs-dev-sheet-${index}`
}

// The canonical entry an emitted content script bundle belongs to, or
// undefined for anything else under content_scripts/ (stubs, css, maps).
export function contentScriptEntryForAsset(
  assetName: string
): string | undefined {
  const parsed = parseCanonicalContentScriptAsset(assetName)
  if (parsed?.extension.toLowerCase() !== 'js') return undefined

  return getCanonicalContentScriptEntryName(parsed.index)
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function runAtOf(
  value: unknown
): 'document_start' | 'document_end' | 'document_idle' {
  if (value === 'document_start' || value === 'document_end') return value

  return 'document_idle'
}

function canonicalIndexOf(entry: ContentScriptEntry): number | undefined {
  for (const file of [...stringList(entry.js), ...stringList(entry.css)]) {
    const parsed = parseCanonicalContentScriptAsset(file)
    if (parsed) return parsed.index
  }

  return undefined
}

// Rewrites a development manifest so each content_scripts entry ships a stub
// and returns the registry the worker registers from. Undefined when nothing
// applies: no entries, or none that name a compiled bundle.
export function planDevContentScripts(
  manifest: Manifest
): DevContentScriptPlan | undefined {
  if (manifest.manifest_version !== 3) return undefined

  const groups = manifest.content_scripts as ContentScriptEntry[] | undefined
  if (!Array.isArray(groups) || groups.length === 0) return undefined

  const entries: DevContentScriptRegistryEntry[] = []
  const stubs: Record<string, string> = {}
  const nextGroups = groups.map((group) => {
    const index = canonicalIndexOf(group)
    const matches = stringList(group.matches)
    const js = stringList(group.js)
    const css = stringList(group.css)

    if (index === undefined || matches.length === 0) return group
    if (js.length === 0 && css.length === 0) return group

    const entryName = getCanonicalContentScriptEntryName(index)
    const excludeMatches = stringList(group.exclude_matches)

    // A stub's injection lands after document start and misses a message the
    // page posts right then, which only a manifest entry is in time for.
    if (group.run_at === 'document_start' && group.world !== 'MAIN') {
      entries.push({
        id: `${DEV_CONTENT_SCRIPT_ID_PREFIX}${index}`,
        entry: entryName,
        matches,
        ...(excludeMatches.length > 0 ? {excludeMatches} : {}),
        js,
        css,
        runAt: 'document_start',
        allFrames: group.all_frames === true,
        world: 'ISOLATED',
        stubOnly: false,
        static: true
      })

      return group
    }

    const stubOnly =
      stringList(group.include_globs).length > 0 ||
      stringList(group.exclude_globs).length > 0
    const cssMarkerAsset =
      js.length === 0 ? devContentScriptCssMarkerAssetName(index) : undefined

    if (cssMarkerAsset) {
      stubs[cssMarkerAsset] = buildDevContentScriptMarkerPrelude(
        entryName,
        cssMarkerAsset
      )
    }

    // A globbed entry is never registered, so the browser adds no sheet.
    const sheetProbe =
      css.length > 0 && !stubOnly
        ? {
            file: devContentScriptSheetProbeAssetName(index),
            property: devContentScriptSheetProbeProperty(index)
          }
        : undefined

    if (sheetProbe) {
      stubs[sheetProbe.file] = `:root{${sheetProbe.property}:1}\n`
    }

    entries.push({
      id: `${DEV_CONTENT_SCRIPT_ID_PREFIX}${index}`,
      entry: entryName,
      matches,
      ...(excludeMatches.length > 0 ? {excludeMatches} : {}),
      js: cssMarkerAsset ? [cssMarkerAsset] : js,
      css,
      runAt: runAtOf(group.run_at),
      allFrames: group.all_frames === true,
      world: group.world === 'MAIN' ? 'MAIN' : 'ISOLATED',
      ...(group.match_origin_as_fallback === true
        ? {matchOriginAsFallback: true}
        : {}),
      stubOnly,
      ...(sheetProbe ? {sheetProbe} : {})
    })

    const stubAsset = devContentScriptStubAssetName(index)
    stubs[stubAsset] = buildDevContentScriptStubSource(entryName)

    // The stub only signals, so it runs isolated even for a MAIN world entry;
    // the registry keeps the world the real bundle runs in.
    const {css: _css, world: _world, ...rest} = group

    return {...rest, js: [stubAsset]}
  })

  if (entries.length === 0) return undefined

  return {
    manifest: {...manifest, content_scripts: nextGroups} as Manifest,
    registry: {version: 1, entries},
    stubs
  }
}

// The static entry's whole job: tell the worker this frame reached the
// entry's run_at, so it can inject the current bundle if Chromium did not.
export function buildDevContentScriptStubSource(entryName: string): string {
  return (
    ';(function(){try{var c=globalThis.chrome;' +
    'if(!c||!c.runtime||!c.runtime.sendMessage)return;' +
    `c.runtime.sendMessage({${DEV_CONTENT_SCRIPT_STUB_MESSAGE_KEY}:{entry:${JSON.stringify(entryName)}}},` +
    // The stub stays silent in the page when the extension context is gone
    'function(){try{void c.runtime.lastError}catch(e){}})}catch(e){}})();\n'
  )
}

// Prepended to every emitted content script bundle: the world it runs in
// remembers which file of which entry ran, so a second copy is never added.
export function buildDevContentScriptMarkerPrelude(
  entryName: string,
  assetName: string
): string {
  return (
    `;(function(){try{var g=globalThis,k=${JSON.stringify(DEV_CONTENT_SCRIPT_MARKER_KEY)};` +
    // A locked global only costs the marker, the page script still runs
    `(g[k]=g[k]||{})[${JSON.stringify(entryName)}]=${JSON.stringify(assetName)}}catch(e){}})();\n`
  )
}

// Worker-side runtime, prepended to the background bundle. Registers the
// registry's entries at boot, injects on a stub's signal, heals open tabs
// after a worker restart and reloads the tabs an edited entry matches. The
// bridge producer calls the two exported hooks and falls back to its own
// manifest path when this runtime is absent (Firefox, MV2, no worker).
export const DEV_CONTENT_SCRIPTS_RUNTIME_SOURCE = `${DEV_ENGINE_STORE_SOURCE};(function () {
  try {
    var g = (typeof globalThis !== "undefined" ? globalThis : self);
    if (!g || g.__extjsDevContentScriptsInstalled) return;
    var chrome = g.chrome;
    if (!chrome || !chrome.runtime || !chrome.scripting || !chrome.tabs) return;
    g.__extjsDevContentScriptsInstalled = true;

    // The dev runtime's own store. Records kept in the extension's storage
    // would fire its storage.onChanged listeners and show in its reads.
    function engineStore() {
      try {
        var store = g.__extjsDevEngineStore;
        return store && store.usable() ? store : null;
      // A background with no readable global keeps no record between restarts
      } catch (e) { return null; }
    }

    var REGISTRY = ${JSON.stringify(DEV_CONTENT_SCRIPT_REGISTRY_ASSET)};
    var MARKER = ${JSON.stringify(DEV_CONTENT_SCRIPT_MARKER_KEY)};
    var STUB = ${JSON.stringify(DEV_CONTENT_SCRIPT_STUB_MESSAGE_KEY)};
    var ID_PREFIX = ${JSON.stringify(DEV_CONTENT_SCRIPT_ID_PREFIX)};
    var STATIC_RELOAD_KEY = ${JSON.stringify(DEV_CONTENT_SCRIPT_STATIC_RELOAD_KEY)};
    var STATIC_BUNDLES_KEY = ${JSON.stringify(DEV_CONTENT_SCRIPT_STATIC_BUNDLES_KEY)};
    // The file a frame runs says nothing about which extension generation
    // injected it, so every probe also stamps the booting worker's token.
    var GENERATION_KEY = "generation";
    var GENERATION = Math.random().toString(36).slice(2) + Date.now().toString(36);
    var SHEETS_KEY = "sheets";
    // Chromium adds a registered stylesheet at document start only, so a frame
    // that committed before the registration existed runs the script without it.
    var registeredAt = {};
    var REGISTRATION_SLACK_MS = 500;
    var registry = null;
    var ready = false;
    var whenReady = [];

    // A failure with no fallback left goes to the background console.
    function say(code, text, error) {
      try { g.console.warn("Extension.js " + code + ": " + text, String(error)); } catch (e) {
        // A background without a console has nowhere else to report to
      }
    }

    function noop() { try { void chrome.runtime.lastError; } catch (e) {
      // Reading lastError only marks it checked, nothing to report
    } }
    function isString(v) { return typeof v === "string"; }
    function injectableUrl(url) { return typeof url === "string" && /^(https?|file|ftp):/i.test(url); }
    function call(fn) { if (fn) { try { fn(); } catch (e) {
      // One throwing callback must not stop the rest of the ready queue
    } } }
    function onReady(fn) { if (ready) call(fn); else whenReady.push(fn); }
    function markReady() {
      ready = true;
      var fns = whenReady;
      whenReady = [];
      for (var i = 0; i < fns.length; i++) call(fns[i]);
    }

    // The registry is read FROM DISK every time: the bundles it names are
    // content-hashed and the worker outlives many edits.
    function load(cb) {
      try {
        if (typeof g.fetch !== "function") return cb(null);
        g.fetch(chrome.runtime.getURL(REGISTRY), {cache: "no-store"})
          .then(function (r) { return r && r.ok ? r.json() : null; })
          .then(function (reg) { cb(reg && Array.isArray(reg.entries) ? reg : null); })
          .catch(function () { cb(null); });
      } catch (e) { cb(null); }
    }

    // Every field is sent: updateContentScripts keeps any key left out, so a
    // dropped exclude_matches, css file or fallback would outlive the edit.
    function sheetProbeOf(e) {
      var p = e && e.sheetProbe;
      return p && isString(p.file) && isString(p.property) ? p : null;
    }

    function registrationOf(e) {
      var css = (e.css || []).filter(isString);
      var sheetProbe = sheetProbeOf(e);
      return {
        id: e.id,
        matches: e.matches,
        excludeMatches: Array.isArray(e.excludeMatches) ? e.excludeMatches.filter(isString) : [],
        js: (e.js || []).filter(isString),
        css: sheetProbe && css.length ? [sheetProbe.file].concat(css) : css,
        runAt: e.runAt === "document_start" || e.runAt === "document_end" ? e.runAt : "document_idle",
        allFrames: !!e.allFrames,
        world: e.world === "MAIN" ? "MAIN" : "ISOLATED",
        matchOriginAsFallback: e.matchOriginAsFallback === true,
        persistAcrossSessions: false
      };
    }

    // Register what the registry names, update what is already registered,
    // drop dev registrations it no longer names. Idempotent per entry id.
    function sync(reg, done) {
      try {
        if (!chrome.scripting.registerContentScripts || !chrome.scripting.getRegisteredContentScripts) return call(done);
        var wanted = [];
        for (var i = 0; i < reg.entries.length; i++) {
          var e = reg.entries[i] || {};
          if (e.stubOnly || e.static || !isString(e.id) || !Array.isArray(e.matches) || !e.matches.length) continue;
          var r = registrationOf(e);
          if (!r.js.length && !r.css.length) continue;
          wanted.push(r);
        }
        chrome.scripting.getRegisteredContentScripts(function (existing) {
          noop();
          var have = {};
          if (existing) {
            for (var k = 0; k < existing.length; k++) {
              if (existing[k] && isString(existing[k].id)) have[existing[k].id] = true;
            }
          }
          var toRegister = [], toUpdate = [], toDrop = [], keep = {};
          for (var j = 0; j < wanted.length; j++) {
            keep[wanted[j].id] = true;
            (have[wanted[j].id] ? toUpdate : toRegister).push(wanted[j]);
          }
          for (var id in have) {
            if (id.indexOf(ID_PREFIX) === 0 && !keep[id]) toDrop.push(id);
          }
          var ops = [];
          if (toDrop.length && chrome.scripting.unregisterContentScripts) ops.push(["unregisterContentScripts", {ids: toDrop}]);
          if (toUpdate.length && chrome.scripting.updateContentScripts) ops.push(["updateContentScripts", toUpdate]);
          if (toRegister.length) ops.push(["registerContentScripts", toRegister]);
          var pending = ops.length;
          if (!pending) return call(done);
          var step = function () { pending--; if (pending <= 0) call(done); };
          var stamp = function () {
            for (var n = 0; n < toRegister.length; n++) registeredAt[toRegister[n].id] = Date.now();
          };
          for (var o = 0; o < ops.length; o++) {
            (function (op) {
              var landed = function () { noop(); if (op[0] === "registerContentScripts") stamp(); step(); };
              try { chrome.scripting[op[0]](op[1], landed); } catch (e) { step(); }
            })(ops[o]);
          }
        });
      } catch (e) { call(done); }
    }

    // Inject one entry into the frames of a tab whose world does not already
    // run the current file, or on a heal ran it for a previous extension
    // generation. Chromium's own injection sets the same marker.
    // True for a frame the browser gave no sheet, as the probe says. Without
    // one, a frame that may have committed before the registration missed it.
    function missedSheet(e, state) {
      if (state.sheetApplied === true) return false;
      if (state.sheetApplied === false) return true;
      var at = registeredAt[e.id];
      if (!at) return false;
      return !(typeof state.committedAt === "number" && state.committedAt > at + REGISTRATION_SLACK_MS);
    }

    function insertSheets(tabId, frameIds, css) {
      if (!frameIds.length || !css.length || !chrome.scripting.insertCSS) return;
      try { chrome.scripting.insertCSS({target: {tabId: tabId, frameIds: frameIds}, files: css}, noop); } catch (x) {
        // Best effort sheet top-up, the script injection still runs after it
      }
    }

    function inject(e, target, sameGeneration, done) {
      var world = e.world === "MAIN" ? "MAIN" : "ISOLATED";
      var js = (e.js || []).filter(isString), css = (e.css || []).filter(isString);
      var sheetProbe = sheetProbeOf(e);
      var probe = {target: target, world: world, injectImmediately: true,
        args: [MARKER, GENERATION_KEY, SHEETS_KEY, e.entry, js[0] || "", GENERATION, !!sameGeneration, sheetProbe ? sheetProbe.property : ""],
        func: function (key, genKey, sheetsKey, entry, file, gen, needGen, sheetProperty) {
          try {
            var g = globalThis, m = g[key] = g[key] || {}, gens = m[genKey] = m[genKey] || {};
            var sheets = m[sheetsKey] = m[sheetsKey] || {};
            var covered = m[entry] === file && (!needGen || gens[entry] === gen);
            var sheetSeen = sheets[entry] === true;
            var committedAt = null;
            try {
              var p = g.performance, nav = p.getEntriesByType("navigation")[0];
              committedAt = p.timeOrigin + (nav && nav.responseStart > 0 ? nav.responseStart : 0);
            } catch (x) {
              // No navigation timing leaves committedAt null, the slack test decides
            }
            var sheetApplied = null;
            try {
              var root = sheetProperty ? g.document.documentElement : null;
              if (root) sheetApplied = g.getComputedStyle(root).getPropertyValue(sheetProperty).trim() === "1";
            } catch (x) {
              // No root to probe leaves sheetApplied null, the timing test decides
            }
            gens[entry] = gen;
            sheets[entry] = true;
            return {covered: covered, sheetSeen: sheetSeen, committedAt: committedAt, sheetApplied: sheetApplied};
          // A probe that throws answers null, which the caller reads as no result
          } catch (x) { return null; }
        }};
      try {
        chrome.scripting.executeScript(probe, function (results) {
          noop();
          var frameIds = [], sheetOnly = [];
          if (results) {
            for (var i = 0; i < results.length; i++) {
              var r = results[i];
              if (!r) continue;
              var frameId = typeof r.frameId === "number" ? r.frameId : 0;
              var state = r.result;
              if (!state || state.covered !== true) { frameIds.push(frameId); continue; }
              if (css.length && !state.sheetSeen && missedSheet(e, state)) sheetOnly.push(frameId);
            }
          }
          insertSheets(target.tabId, sheetOnly, css);
          if (!frameIds.length) return call(done);
          var into = {tabId: target.tabId, frameIds: frameIds};
          insertSheets(target.tabId, frameIds, css);
          if (!js.length) return call(done);
          try {
            chrome.scripting.executeScript({target: into, files: js, world: world, injectImmediately: true}, function () { noop(); call(done); });
          } catch (x) { call(done); }
        });
      } catch (x) { call(done); }
    }

    // The open tabs an entry matches, exclude_matches honored, tabs still
    // loading skipped when asked: Chromium injects those itself on landing.
    function tabsFor(e, completeOnly, cb) {
      var matches = Array.isArray(e.matches) ? e.matches : [];
      if (!matches.length) return cb([]);
      var excludes = Array.isArray(e.excludeMatches) ? e.excludeMatches : [];
      var collect = function (excludedIds) {
        try {
          chrome.tabs.query({url: matches}, function (tabs) {
            noop();
            var out = [];
            for (var i = 0; tabs && i < tabs.length; i++) {
              var t = tabs[i];
              if (!t || t.id == null || !injectableUrl(t.url) || excludedIds[t.id]) continue;
              if (completeOnly && t.status === "loading") continue;
              out.push(t);
            }
            cb(out);
          });
        } catch (x) { cb([]); }
      };
      if (!excludes.length) return collect({});
      try {
        chrome.tabs.query({url: excludes}, function (tabs) {
          noop();
          var ids = {};
          for (var i = 0; tabs && i < tabs.length; i++) if (tabs[i] && tabs[i].id != null) ids[tabs[i].id] = true;
          collect(ids);
        });
      } catch (x) { collect({}); }
    }

    // One registry read and registration runs at a time, so the newest file on
    // disk is always the last one registered. Requests made meanwhile share one run.
    var syncing = false;
    var waiting = null;
    var SYNC_GUARD_MS = 5000;
    function syncLatest(force, cb) {
      if (!syncing) return runSync({force: force, fns: [cb]});
      waiting = waiting || {force: false, fns: []};
      waiting.force = waiting.force || force;
      waiting.fns.push(cb);
    }

    function runSync(batch) {
      syncing = true;
      var settled = false;
      var guard = null;
      var finish = function (reg) {
        if (settled) return;
        settled = true;
        try { clearTimeout(guard); } catch (e) {
          // A guard that cannot be cleared fires into a settled run and does nothing
        }
        for (var i = 0; i < batch.fns.length; i++) {
          (function (fn) { call(function () { fn(reg); }); })(batch.fns[i]);
        }
        syncing = false;
        var next = waiting;
        waiting = null;
        if (next) runSync(next);
      };
      // A browser call that never answers must not hold back every later edit.
      try { guard = setTimeout(function () { finish(null); }, SYNC_GUARD_MS); } catch (e) {
        // Without a timer the run still ends when the browser answers
      }
      load(function (reg) {
        if (settled) return;
        if (!reg) return finish(null);
        var same = false;
        if (!batch.force) {
          try { same = !!registry && JSON.stringify(reg) === JSON.stringify(registry); } catch (e) {
            // An unserializable registry counts as changed and gets a re-sync
          }
        }
        registry = reg;
        if (same) return finish(reg);
        sync(reg, function () { finish(reg); });
      });
    }

    // The boot read can fail or land on a registry mid-write, and the file on
    // disk can name an entry the loaded one does not. No re-sync of an unchanged file.
    function refresh(cb) {
      syncLatest(false, function () { call(cb); });
    }

    function entriesFor(name) {
      var out = [];
      if (!registry) return out;
      for (var i = 0; i < registry.entries.length; i++) {
        var e = registry.entries[i];
        if (e && !e.static && e.entry === name) out.push(e);
      }
      return out;
    }

    function onStub(msg, sender) {
      if (!msg || !isString(msg.entry) || !sender || !sender.tab || sender.tab.id == null) return;
      var tabId = sender.tab.id;
      var frameId = typeof sender.frameId === "number" ? sender.frameId : 0;
      onReady(function () {
        var serve = function () {
          var entries = entriesFor(msg.entry);
          for (var i = 0; i < entries.length; i++) inject(entries[i], {tabId: tabId, frameIds: [frameId]}, false);
        };
        if (entriesFor(msg.entry).length) return serve();
        refresh(serve);
      });
    }

    // After a worker restart the open tabs still run the previous generation,
    // and Chromium never injects into a tab that finished loading before it.
    function heal(done) {
      onReady(function () {
        if (registry) return healEntries(done);
        refresh(function () { healEntries(done); });
      });
    }

    function healEntries(done) {
      if (!registry) return call(done);
      var pending = 1;
      var step = function () { pending--; if (pending <= 0) call(done); };
      for (var i = 0; i < registry.entries.length; i++) {
        (function (e) {
          if (!e || e.stubOnly || e.static) return;
          pending++;
          tabsFor(e, true, function (tabs) {
            var left = tabs.length;
            if (!left) return step();
            for (var t = 0; t < tabs.length; t++) {
              inject(e, {tabId: tabs[t].id, allFrames: !!e.allFrames}, true, function () { if (--left === 0) step(); });
            }
          });
        })(registry.entries[i]);
      }
      step();
    }

    // Reload every tab the given entries match, each once.
    function reloadTabs(entries, done) {
      var seen = {};
      var pending = 1;
      var step = function () { pending--; if (pending <= 0) call(done); };
      for (var i = 0; i < entries.length; i++) {
        pending++;
        tabsFor(entries[i], false, function (tabs) {
          for (var t = 0; t < tabs.length; t++) {
            var id = tabs[t].id;
            if (seen[id]) continue;
            seen[id] = true;
            try { chrome.tabs.reload(id, {}, noop); } catch (x) {
              // One tab failing to reload must not skip the other matched tabs
            }
          }
          step();
        });
      }
      step();
    }

    // Only an extension reload ships a static entry's edit. The next generation
    // reloads the tabs it matches, and the producer's flag heals the rest.
    function reloadExtensionFor(entries) {
      var names = [];
      for (var i = 0; i < entries.length; i++) names.push(entries[i].entry);
      try {
        var flagStore = engineStore();
        if (flagStore) {
          var flags = {__extjsDevPendingReinject: Date.now()};
          flags[STATIC_RELOAD_KEY] = {entries: names, at: Date.now()};
          flagStore.set(flags);
        }
      } catch (e) {
        // Without the flag the next generation heals by bundle names alone
      }
      // The producer's restart also brings the url-override tabs back.
      if (typeof g.__extjsDevRestartExtension === "function") {
        try { g.__extjsDevRestartExtension(150); return; } catch (e) {
          // A failing producer restart falls through to chrome.runtime.reload
        }
      }
      setTimeout(function () { try { chrome.runtime.reload(); } catch (e) {
        // No fallback is left here, the next static edit retries the reload
        say("W_RELOAD_NOT_APPLIED", "the extension could not be reloaded for " + names.join(", ") + ", so open tabs keep the build they have. Reload it from the extensions page.", e);
      } }, 150);
    }

    function staticBundlesOf(e) {
      return (e.js || []).filter(isString).concat((e.css || []).filter(isString)).join("\\n");
    }

    // The static entries' hashed bundle names, as recorded by the previous
    // generation: a service worker reload ships a shared module's edit to a
    // static entry too, and nothing but the name says its tabs are stale.
    function healStaticEntries() {
      try {
        var store = engineStore();
        if (!store) return;
        store.get([STATIC_RELOAD_KEY, STATIC_BUNDLES_KEY], function (res) {
          var flag = res && res[STATIC_RELOAD_KEY];
          var recorded = res && res[STATIC_BUNDLES_KEY];
          if (flag) {
            try { store.remove(STATIC_RELOAD_KEY); } catch (e) {
              // A stale flag expires after 30 seconds, so a failed remove is safe
            }
          }
          var flagged = flag && typeof flag.at === "number" && Date.now() - flag.at <= 30000 && Array.isArray(flag.entries) ? flag.entries : [];
          var known = recorded && typeof recorded === "object" ? recorded : null;
          onReady(function () {
            if (!registry) return;
            var entries = [];
            var current = {};
            for (var i = 0; i < registry.entries.length; i++) {
              var e = registry.entries[i];
              if (!e || !e.static || !isString(e.entry)) continue;
              current[e.entry] = staticBundlesOf(e);
              var changed = known && isString(known[e.entry]) && known[e.entry] !== current[e.entry];
              if (changed || flagged.indexOf(e.entry) !== -1) entries.push(e);
            }
            try {
              var record = {};
              record[STATIC_BUNDLES_KEY] = current;
              store.set(record);
            } catch (e) {
              // Without the record the next boot skips the bundle name compare
            }
            if (entries.length) reloadTabs(entries);
          });
        });
      } catch (e) {
        // Without storage the static heal is skipped, registrations still run
      }
    }

    // A content script edit: re-register at the new files and reload the tabs
    // the edited entries match, or the extension when a static one is edited.
    function reload(names, done) {
      syncLatest(true, function (reg) {
        if (!reg) return done(false);
        var wanted = Array.isArray(names) && names.length ? names : null;
        var edited = [], statics = [];
        for (var i = 0; i < reg.entries.length; i++) {
          var e = reg.entries[i];
          if (!e || (wanted && wanted.indexOf(e.entry) === -1)) continue;
          (e.static ? statics : edited).push(e);
        }
        if (statics.length) {
          reloadExtensionFor(statics);
          return done(true);
        }
        markReady();
        reloadTabs(edited, function () { done(true); });
      });
    }

    try {
      chrome.runtime.onMessage.addListener(function (msg, sender) {
        if (!msg || !msg[STUB]) return;
        onStub(msg[STUB], sender);
      });
    } catch (e) {
      // Without the listener registered scripts still inject on navigation
      say("W_CONTENT_SCRIPT_NOT_INJECTED", "the background could not listen for content script stand-ins, so a page that asks for its content script gets no answer.", e);
    }

    g.__extjsDevContentScripts = {heal: heal, reload: reload, isReady: function () { return ready; }};

    syncLatest(true, markReady);
    healStaticEntries();
  } catch (e) {
    // The runtime must never break the background bundle it prefixes
  }
})();
`
