// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

export const DEV_ENGINE_STORE_GLOBAL = '__extjsDevEngineStore'
export const DEV_ENGINE_STORE_DATABASE = '__extjs-dev'

// The keys the dev runtime used to keep in the extension's storage.local.
// A kept profile may still hold them, so the store removes them once it opens.
export const DEV_ENGINE_STORE_KEYS = [
  '__extjsPendingErrors',
  '__extjsDevPendingReinject',
  '__extjsDevPageTabs',
  '__extjsDevOverrideTabs',
  '__extjsDevRegisteredReload',
  '__extjsDevStaticReload',
  '__extjsDevStaticBundles'
] as const

// Where the dev runtime keeps its own records between two generations of the
// background. The extension's storage areas would fire its onChanged
// listeners and show these keys in a whole-area read, so the records live in
// an IndexedDB database of their own. It answers through callbacks with the
// shape of a storage area. Outside an extension origin, or where IndexedDB
// does not open, it uses storage.local as before.
export const DEV_ENGINE_STORE_SOURCE = `;(function () {
  try {
    var g = (typeof globalThis === "object" && globalThis) ? globalThis : this;
    if (!g || g.${DEV_ENGINE_STORE_GLOBAL}) return;

    var DB_NAME = ${JSON.stringify(DEV_ENGINE_STORE_DATABASE)};
    var STORE = "records";
    var MOVED_KEYS = ${JSON.stringify(DEV_ENGINE_STORE_KEYS)};
    var OPEN_TIMEOUT = 1500;
    // 0 not asked, 1 opening, 2 open, 3 not available in this context.
    var state = 0;
    var db = null;
    var waiters = [];

    function noopLastError() {
      try { void g.chrome.runtime.lastError; } catch (e) {
        // Reading lastError only marks it seen so the browser logs nothing
      }
    }
    function storageArea() {
      try {
        var ns = (g.chrome && g.chrome.storage) || (g.browser && g.browser.storage);
        var area = ns && ns.local;
        return area && typeof area === "object" ? area : null;
      } catch (e) { return null; }
    }
    // A content script's IndexedDB belongs to the page it runs in.
    function ownOrigin() {
      try {
        var protocol = g.location && g.location.protocol;
        return /^(?:chrome|moz|safari-web)-extension:$/.test(String(protocol || ""));
      } catch (e) { return false; }
    }
    function databases() {
      try {
        var idb = g.indexedDB;
        return ownOrigin() && idb && typeof idb.open === "function" ? idb : null;
      } catch (e) { return null; }
    }
    function dropMovedKeys() {
      var area = storageArea();
      if (!area || typeof area.remove !== "function") return;
      try { area.remove(MOVED_KEYS.slice(), noopLastError); } catch (e) {
        // A leftover key is hidden from the storage verbs and read by nobody
      }
    }
    function settle(opened) {
      if (state !== 1) return;
      db = opened;
      state = opened ? 2 : 3;
      if (opened) dropMovedKeys();
      var list = waiters;
      waiters = [];
      for (var i = 0; i < list.length; i++) {
        try { list[i](opened); } catch (e) {
          // A throw in one waiter must not strand the others
        }
      }
    }
    function withDatabase(cb) {
      if (state === 2) return cb(db);
      if (state === 3) return cb(null);
      waiters.push(cb);
      if (state === 1) return;
      state = 1;
      var idb = databases();
      if (!idb) return settle(null);
      try {
        var req = idb.open(DB_NAME, 1);
        req.onupgradeneeded = function () {
          try { req.result.createObjectStore(STORE); } catch (e) {
            // A store that already exists is the one to use
          }
        };
        req.onsuccess = function () {
          var opened = req.result;
          if (state !== 1) {
            try { opened.close(); } catch (e) {
              // A handle that opened after the wait is not kept
            }
            return;
          }
          settle(opened);
        };
        req.onerror = function (ev) {
          try { if (ev && ev.preventDefault) ev.preventDefault(); } catch (e) {
            // The failed open is handled here
          }
          settle(null);
        };
        req.onblocked = function () { settle(null); };
        setTimeout(function () { settle(null); }, OPEN_TIMEOUT);
      } catch (e) { settle(null); }
    }
    function listOf(keys) {
      return typeof keys === "string" ? [keys] : (Array.isArray(keys) ? keys.slice() : []);
    }
    function once(cb) {
      var called = false;
      return function (value) {
        if (called) return;
        called = true;
        if (typeof cb !== "function") return;
        try { cb(value); } catch (e) {
          // A throw in the caller's callback is the caller's to see
        }
      };
    }
    // A promise-only storage area never calls the callback it is handed.
    function settled(ret, done) {
      if (ret && typeof ret.then === "function") ret.then(function () { done(); }, function () { done(); });
    }
    // Runs one transaction, or hands the call to storage.local when there is
    // no database to run it on.
    function run(mode, work, fallback, done) {
      withDatabase(function (opened) {
        if (!opened) return fallback();
        try {
          var tx = opened.transaction(STORE, mode);
          var result = work(tx.objectStore(STORE));
          tx.oncomplete = function () { done(result); };
          tx.onabort = tx.onerror = function () { done(result); };
          // A restart follows some writes within milliseconds, so the commit
          // is asked for now and not left to the next turn of this context.
          if (mode === "readwrite" && typeof tx.commit === "function") tx.commit();
        } catch (e) { fallback(); }
      });
    }

    g.${DEV_ENGINE_STORE_GLOBAL} = {
      usable: function () { return !!(databases() || storageArea()); },
      // Whether a record written here can be read back by a later context.
      readsBack: function () {
        if (databases()) return true;
        var area = storageArea();
        return !!area && typeof area.get === "function" && typeof area.set === "function";
      },
      get: function (keys, cb) {
        var names = listOf(keys);
        var done = once(cb);
        run("readonly", function (store) {
          var found = {};
          for (var i = 0; i < names.length; i++) {
            (function (name) {
              var req = store.get(name);
              req.onsuccess = function () { if (req.result !== undefined) found[name] = req.result; };
            })(names[i]);
          }
          return found;
        }, function () {
          var area = storageArea();
          if (!area || typeof area.get !== "function") return done({});
          try {
            var ret = area.get(keys, function (res) { noopLastError(); done(res || {}); });
            if (ret && typeof ret.then === "function") ret.then(function (res) { done(res || {}); }, function () { done({}); });
          } catch (e) { done({}); }
        }, done);
      },
      set: function (items, cb) {
        var done = once(cb);
        run("readwrite", function (store) {
          for (var key in items) {
            if (Object.prototype.hasOwnProperty.call(items, key)) store.put(items[key], key);
          }
        }, function () {
          var area = storageArea();
          if (!area || typeof area.set !== "function") return done();
          try { settled(area.set(items, function () { noopLastError(); done(); }), done); } catch (e) { done(); }
        }, function () { done(); });
      },
      remove: function (keys, cb) {
        var names = listOf(keys);
        var done = once(cb);
        run("readwrite", function (store) {
          for (var i = 0; i < names.length; i++) store.delete(names[i]);
        }, function () {
          var area = storageArea();
          if (!area || typeof area.remove !== "function") return done();
          try { settled(area.remove(keys, function () { noopLastError(); done(); }), done); } catch (e) { done(); }
        }, function () { done(); });
      }
    };
  } catch (e) {
    // Without the store each caller keeps what it has in memory
  }
})();
`
