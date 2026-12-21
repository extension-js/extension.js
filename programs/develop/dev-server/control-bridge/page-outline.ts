// ██████╗ ███████╗██╗   ██╗      ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗
// ██╔══██╗██╔════╝██║   ██║      ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝╚════╝╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗
// ██████╔╝███████╗ ╚████╔╝       ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║
// ╚═════╝ ╚══════╝  ╚═══╝        ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

export const OUTLINE_DEFAULT_MAX_CHARS = 20000
export const OUTLINE_MOST_MAX_CHARS = 100000

export interface OutlineFieldInfo {
  type: string
  autocomplete: string
  labels: string[]
  masked: boolean
  maxLength: number
  toggles: string[]
}

export interface OutlineLine {
  text: string
  prio: number
  area: number
  interactive?: boolean
  reading?: boolean
  heading?: boolean
  important?: boolean
  areaRoot?: boolean
}

export interface OutlineArea {
  ref: string
  role: string
  line?: number
  parent?: number
}

export interface OutlineFit {
  text: string
  truncated: boolean
  omitted: number
  omittedInteractive: number
}

// Whether an outline may print a field's value. A field it cannot describe
// reads as secret, so a failed probe hides the value.
export const OUTLINE_READABLE_FIELD_FUNCTION = String.raw`function (f, name) {
  if (!f || f.masked !== false) return false;
  var type = String(f.type || "").toLowerCase();
  if (type === "password" || type === "file") return false;
  if (f.maxLength === 1 && (type === "" || type === "text" || type === "tel" || type === "number")) return false;
  var tokens = String(f.autocomplete || "").toLowerCase().split(/\s+/);
  for (var i = 0; i < tokens.length; i++) {
    if (/^(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year)$/.test(tokens[i])) return false;
  }
  var SECRET = /pass(word|code|phrase|wd)?(?![a-z])|secret|token|credential|api[\s_-]?key|private[\s_-]?key|(^|[^a-z])(otp|pin|cvv|cvc|ssn|2fa|mfa)(?![a-z])|pin[\s_-]?code|card[\s_-]?number|security[\s_-]?(code|answer)|verification[\s_-]?code/i;
  var labels = (f.labels || []).concat([name]);
  for (var j = 0; j < labels.length; j++) {
    if (SECRET.test(String(labels[j] == null ? "" : labels[j]))) return false;
  }
  var toggles = f.toggles || [];
  for (var k = 0; k < toggles.length; k++) {
    if (SECRET.test(String(toggles[k] == null ? "" : toggles[k]))) return false;
  }
  return true;
}`

// Chooses the lines an outline keeps under its cap. A quarter goes to
// headings and text first, then dialogs, main, forms, landmarks and the rest.
export const OUTLINE_FIT_FUNCTION = String.raw`function (lines, areas, maxChars, notice, rootRef) {
  var placed = [], order = [], size = 0, i, p, k;
  function rank(l) { return l.important ? 0 : (l.interactive || l.heading) ? 1 : l.areaRoot ? 2 : 3; }
  function containers(i) {
    var out = [], a = lines[i].area;
    for (var hops = 0; hops < 64 && a >= 0 && areas[a]; hops++) {
      var at = areas[a].line;
      if (at !== undefined && at !== i && lines[at] && !placed[at]) out.unshift(at);
      a = areas[a].parent === undefined ? -1 : areas[a].parent;
    }
    return out;
  }
  function place(i, budget) {
    var need = containers(i), add = 0, n;
    need.push(i);
    for (n = 0; n < need.length; n++) add += lines[need[n]].text.length + 1;
    if (!order.length) add -= 1;
    if (size + add > budget) return false;
    for (n = 0; n < need.length; n++) { placed[need[n]] = true; order.push(need[n]); }
    size += add;
    return true;
  }
  var quarter = Math.floor(maxChars / 4);
  for (i = 0; i < lines.length; i++) {
    if (lines[i].reading && !place(i, quarter)) break;
  }
  var full = false;
  for (p = 1; p <= 5 && !full; p++) {
    for (k = 0; k < 4 && !full; k++) {
      for (i = 0; i < lines.length; i++) {
        if (placed[i] || rank(lines[i]) !== k) continue;
        if (Math.min(5, Math.max(1, lines[i].prio || 5)) !== p) continue;
        if (!place(i, maxChars)) { full = true; break; }
      }
    }
  }
  function footer() {
    var omitted = 0, interactive = 0, by = {}, keys = [];
    for (var i = 0; i < lines.length; i++) {
      if (placed[i]) continue;
      omitted++;
      if (lines[i].interactive) interactive++;
      var a = lines[i].area >= 0 && areas[lines[i].area] ? lines[i].area : -1;
      if (by[a] === undefined) { by[a] = 0; keys.push(a); }
      by[a]++;
    }
    if (!omitted && !notice) return null;
    keys.sort(function (x, y) { return by[y] - by[x] || x - y; });
    var parts = [], first = "";
    for (var n = 0; n < keys.length && n < 5; n++) {
      var key = keys[n];
      if (key === -1) { parts.push("document " + by[key]); continue; }
      if (!first && "@" + areas[key].ref !== rootRef) first = areas[key].ref;
      parts.push("@" + areas[key].ref + " [" + areas[key].role + "] " + by[key]);
    }
    if (keys.length > 5) parts.push((keys.length - 5) + " more containers");
    var text = omitted
      ? "… " + omitted + " lines omitted (" + interactive + " interactive): " + parts.join(", ") + "."
      : "…";
    if (notice) text += " " + notice;
    text += first
      ? " Read one container with --root @" + first + ", or raise --max-chars."
      : omitted ? " Raise --max-chars to read them." : "";
    return {text: text, omitted: omitted, interactive: interactive};
  }
  var foot = footer();
  while (foot && order.length && size + 1 + foot.text.length > maxChars) {
    var last = order.pop();
    placed[last] = false;
    size -= lines[last].text.length + (order.length ? 1 : 0);
    foot = footer();
  }
  var out = [];
  for (i = 0; i < lines.length; i++) if (placed[i]) out.push(lines[i].text);
  if (foot) out.push(foot.text);
  return {
    text: out.join("\n"),
    truncated: !!foot,
    omitted: foot ? foot.omitted : 0,
    omittedInteractive: foot ? foot.interactive : 0
  };
}`

// The page outline: one line per control, landmark, heading and text block,
// built in the document. A control and a container carry a reference (@e7)
// that keeps its number while its element lives, so --root can read one part.
export const PAGE_OUTLINE_FUNCTION = String.raw`function (opts) {
  opts = opts || {};
  var doc = document;
  var maxChars = opts.maxChars > 0 ? Math.floor(opts.maxChars) : ${OUTLINE_DEFAULT_MAX_CHARS};
  var NODE_LIMIT = 20000;
  var readableField = ${OUTLINE_READABLE_FIELD_FUNCTION};
  var fit = ${OUTLINE_FIT_FUNCTION};

  var KEY = "__extjsOutlineRefs";
  var reg = globalThis[KEY];
  if (!reg) {
    reg = {next: 1, ids: new WeakMap(), els: {}};
    try { Object.defineProperty(globalThis, KEY, {value: reg, enumerable: false, configurable: true}); } catch (e) { /* refs last one call */ }
  }
  for (var stale in reg.els) { if (!reg.els[stale].deref()) delete reg.els[stale]; }
  function refOf(el) {
    var n = reg.ids.get(el);
    if (!n) {
      n = reg.next++;
      reg.ids.set(el, n);
      reg.els[n] = typeof WeakRef === "function" ? new WeakRef(el) : {deref: function () { return el; }};
    }
    return "e" + n;
  }
  function elOf(ref) {
    var m = /^@?e(\d+)$/.exec(String(ref).trim());
    var held = m && reg.els[m[1]];
    var el = held && held.deref();
    return el && el.isConnected ? el : null;
  }

  var LANDMARK = {alert: 1, alertdialog: 1, dialog: 1, main: 2, form: 3, search: 3, region: 4, navigation: 4, contentinfo: 4, banner: 4, complementary: 4};
  var COLLECTION = {table: 1, grid: 1, treegrid: 1, list: 1, listbox: 1, menu: 1, menubar: 1, tree: 1, tablist: 1, radiogroup: 1, toolbar: 1};
  var CONTROL = {button: 1, link: 1, textbox: 1, searchbox: 1, combobox: 1, checkbox: 1, radio: 1, "switch": 1, slider: 1, spinbutton: 1, option: 1, menuitem: 1, menuitemcheckbox: 1, menuitemradio: 1, tab: 1, treeitem: 1};
  var SKIP = {script: 1, style: 1, template: 1, noscript: 1, head: 1, meta: 1, link: 1, title: 1, base: 1};
  var INLINE = {p: 1, span: 1, label: 1, td: 1, th: 1, dt: 1, dd: 1, blockquote: 1, pre: 1, figcaption: 1, caption: 1, legend: 1, small: 1, strong: 1, em: 1, b: 1, i: 1, u: 1, s: 1, code: 1, kbd: 1, samp: 1, time: 1, abbr: 1, cite: 1, q: 1, mark: 1, sub: 1, sup: 1, a: 1, font: 1, address: 1, output: 1, br: 1, wbr: 1};
  var STRUCTURE = 'a[href],button,input,select,textarea,summary,h1,h2,h3,h4,h5,h6,nav,main,aside,header,footer,form,search,dialog,section,ul,ol,menu,li,table,tr,img[alt],iframe,svg[role],[role],[tabindex],[contenteditable]';

  function clip(s, max) {
    s = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  }
  function attr(el, name) { return el.getAttribute(name) || ""; }
  function quote(s) { return JSON.stringify(s); }
  function hasWord(s) { return /[^\s\u00a0·•|,.;:()\[\]{}<>\/\\-]/.test(s); }

  function hiddenEl(el) {
    if (el.hidden === true || el.getAttribute("aria-hidden") === "true") return true;
    try {
      var cs = getComputedStyle(el);
      return !!cs && (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse");
    } catch (e) { return false; }
  }

  function inSection(el) {
    for (var p = el.parentElement; p; p = p.parentElement) {
      var t = p.localName;
      if (t === "article" || t === "aside" || t === "main" || t === "nav" || t === "section") return true;
    }
    return false;
  }

  function roleOf(el) {
    var explicit = attr(el, "role").trim().split(/\s+/)[0].toLowerCase();
    if (explicit) return explicit === "presentation" || explicit === "none" ? "" : explicit;
    var t = el.localName;
    if (t === "a" || t === "area") return el.hasAttribute("href") ? "link" : "";
    if (t === "button" || t === "summary") return "button";
    if (t === "input") {
      var type = (attr(el, "type") || "text").toLowerCase();
      if (type === "hidden") return "";
      if (type === "checkbox" || type === "radio") return type;
      if (type === "range") return "slider";
      if (type === "number") return "spinbutton";
      if (type === "search") return "searchbox";
      if (type === "button" || type === "submit" || type === "reset" || type === "image" || type === "file") return "button";
      return el.hasAttribute("list") ? "combobox" : "textbox";
    }
    if (t === "select") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (t === "textarea") return "textbox";
    if (/^h[1-6]$/.test(t)) return "heading";
    if (t === "nav") return "navigation";
    if (t === "main" || t === "form" || t === "search" || t === "dialog" || t === "table" || t === "iframe") return t;
    if (t === "aside") return "complementary";
    if (t === "header") return inSection(el) ? "" : "banner";
    if (t === "footer") return inSection(el) ? "" : "contentinfo";
    if (t === "section") return attr(el, "aria-label") || attr(el, "aria-labelledby") ? "region" : "";
    if (t === "ul" || t === "ol" || t === "menu") return "list";
    if (t === "li") return "listitem";
    if (t === "tr") return "row";
    if (t === "option") return "option";
    if (t === "progress") return "progressbar";
    if (t === "img") return attr(el, "alt") ? "img" : "";
    if (el.isContentEditable === true && !(el.parentElement && el.parentElement.isContentEditable === true)) return "textbox";
    return "";
  }

  function nameOf(el, role, control) {
    var label = attr(el, "aria-label");
    if (label.trim()) return label;
    var ids = attr(el, "aria-labelledby").trim();
    if (ids) {
      var scope = el.getRootNode && el.getRootNode();
      var found = [], list = ids.split(/\s+/);
      for (var i = 0; i < list.length; i++) {
        var named = scope && scope.getElementById ? scope.getElementById(list[i]) : doc.getElementById(list[i]);
        if (named) found.push(named.textContent || "");
      }
      if (found.join("").trim()) return found.join(" ");
    }
    if (el.labels && el.labels.length) return el.labels[0].textContent || "";
    var t = el.localName;
    if (t === "img" || t === "area") return attr(el, "alt");
    if (t === "input") {
      var type = (attr(el, "type") || "text").toLowerCase();
      if (type === "image") return attr(el, "alt") || attr(el, "title");
      if (type === "button" || type === "submit" || type === "reset") return el.value || type;
      return attr(el, "placeholder") || attr(el, "title") || attr(el, "name");
    }
    if (t === "select" || t === "textarea") return attr(el, "placeholder") || attr(el, "title") || attr(el, "name");
    if (t === "iframe") return attr(el, "title") || attr(el, "src");
    if (t === "table" && el.caption) return el.caption.textContent || "";
    if (role === "heading" || (control && el.isContentEditable !== true)) return el.textContent || attr(el, "title");
    return attr(el, "title");
  }

  function describeField(el) {
    var parent = el.parentElement;
    var own = !!parent && parent.querySelectorAll("input, textarea, [contenteditable]").length === 1;
    var labels = [el.id, attr(el, "name"), attr(el, "placeholder"), attr(el, "aria-label")];
    var bound = el.labels || [];
    for (var i = 0; i < bound.length; i++) labels.push(bound[i].textContent);
    var toggles = [];
    if (own) {
      var buttons = parent.querySelectorAll('button, [role="button"]');
      for (var b = 0; b < buttons.length; b++) toggles.push(attr(buttons[b], "aria-label") || buttons[b].textContent);
    }
    var security = getComputedStyle(el).webkitTextSecurity;
    return {
      type: el.localName === "input" ? String(el.type || "") : "",
      autocomplete: attr(el, "autocomplete"),
      labels: labels,
      masked: !(security === undefined || security === "" || security === "none"),
      maxLength: el.localName === "input" ? el.maxLength : -1,
      toggles: toggles
    };
  }

  function valueOf(el, role, name) {
    var t = el.localName, raw = "";
    if (t === "select") {
      var picked = el.selectedOptions && el.selectedOptions[0];
      raw = picked ? picked.textContent || "" : "";
    } else if (t === "input" || t === "textarea") {
      if (role === "checkbox" || role === "radio" || role === "button") return "";
      raw = typeof el.value === "string" ? el.value : "";
    } else if (el.isContentEditable === true) {
      raw = el.textContent || "";
    } else if (role === "slider" || role === "spinbutton") {
      raw = attr(el, "aria-valuetext") || attr(el, "aria-valuenow");
    }
    raw = clip(raw, 160);
    if (!raw) return "";
    var readable = false;
    try { readable = readableField(describeField(el), name) === true; } catch (e) { readable = false; }
    return readable ? quote(raw) : "<hidden>";
  }

  var active = doc.activeElement;
  while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
  if (active === doc.body || active === doc.documentElement) active = null;

  var lines = [], areas = [], visited = 0, stopped = false;

  function collapses(el) {
    if (el.shadowRoot) return false;
    if (el.children.length && el.querySelector(STRUCTURE)) return false;
    if (INLINE[el.localName]) return true;
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) { if (!INLINE[c.localName]) return false; }
    return true;
  }

  function push(line) {
    var pad = "";
    for (var d = Math.min(line.depth, 12); d > 0; d--) pad += "  ";
    line.text = pad + (line.ref ? "@" + line.ref + " " : "") + "[" + line.role + "]" + (line.name ? " " + quote(line.name) : "") + (line.flags || "") + (line.value ? " value=" + line.value : "");
    lines.push(line);
  }

  function prose(raw, depth, prio, area) {
    var s = clip(raw, 160);
    if (hasWord(s)) push({depth: depth, role: "text", name: s, prio: prio, area: area, reading: true});
  }

  function walk(node, depth, prio, area) {
    for (var child = node.firstChild; child && !stopped; child = child.nextSibling) {
      if (child.nodeType === 1) element(child, depth, prio, area);
      else if (child.nodeType === 3 && node.localName !== "label") prose(child.nodeValue, depth, prio, area);
    }
  }

  function descend(el, depth, prio, area) {
    if (depth > 200) return;
    if (el.shadowRoot) walk(el.shadowRoot, depth, prio, area);
    walk(el, depth, prio, area);
  }

  function element(el, depth, prio, area) {
    if (++visited > NODE_LIMIT) { stopped = true; return; }
    var t = el.localName;
    if (SKIP[t] || hiddenEl(el)) return;
    var role = roleOf(el);
    var native = t === "input" || t === "select" || t === "textarea";
    var editable = el.isContentEditable === true;
    var control = (native && role !== "") || !!CONTROL[role] || (editable && role === "textbox");
    var interactive = control || (el.hasAttribute("tabindex") && el.tabIndex >= 0);
    if (!role && interactive) role = "generic";
    if (!role) {
      if (t === "svg") return;
      if (collapses(el)) { if (!el.closest || !el.closest("label")) prose(el.textContent, depth, prio, area); return; }
      descend(el, depth, prio, area);
      return;
    }

    var isArea = !!(LANDMARK[role] || COLLECTION[role]) && !control;
    var own = Math.min(prio, LANDMARK[role] || 5);
    var inside = area;
    var ref = interactive || isArea ? refOf(el) : "";
    if (isArea) { areas.push({ref: ref, role: role, parent: area}); inside = areas.length - 1; }

    var leaf = control || role === "heading" || role === "img" || role === "iframe" || role === "progressbar" || t === "svg";
    var name = clip(nameOf(el, role, control), interactive ? 300 : 160);
    if (!leaf && !isArea && collapses(el)) {
      leaf = true;
      if (!name) name = clip(el.textContent, 160);
    }

    var flags = "", important = false;
    if (role === "heading") flags += " level=" + (attr(el, "aria-level") || (/^h[1-6]$/.test(t) ? t.charAt(1) : "2"));
    var checked = attr(el, "aria-checked");
    if ((native && el.checked === true) || checked === "true") { flags += " checked"; important = true; }
    else if (checked === "mixed") flags += " mixed";
    if (attr(el, "aria-selected") === "true" || (t === "option" && el.selected === true)) { flags += " selected"; important = true; }
    var expanded = attr(el, "aria-expanded");
    if (expanded === "true") flags += " expanded"; else if (expanded === "false") flags += " collapsed";
    if (attr(el, "aria-pressed") === "true") flags += " pressed";
    if (el.disabled === true || attr(el, "aria-disabled") === "true") flags += " disabled";
    if (el.readOnly === true || attr(el, "aria-readonly") === "true") flags += " readonly";
    if (el.required === true || attr(el, "aria-required") === "true") flags += " required";
    var invalid = attr(el, "aria-invalid");
    if (invalid && invalid !== "false") { flags += " invalid"; important = true; }
    if (el === active) { flags += " focused"; important = true; }

    if (isArea) areas[inside].line = lines.length;
    push({
      depth: depth,
      role: role,
      name: name,
      ref: ref,
      flags: flags,
      value: interactive ? valueOf(el, role, name) : "",
      prio: own,
      area: inside,
      interactive: interactive,
      heading: role === "heading",
      reading: !interactive && !isArea && name !== "",
      important: important,
      areaRoot: isArea
    });

    if (leaf) return;
    if (collapses(el)) prose(el.textContent, depth + 1, own, inside);
    else descend(el, depth + 1, own, inside);
  }

  var start = doc.body || doc.documentElement;
  if (opts.root) {
    start = elOf(opts.root);
    if (!start) return {error: "no element holds the reference " + String(opts.root) + " in this document. Take the outline again without --root to get current references."};
    element(start, 0, 5, -1);
  } else if (start) {
    descend(start, 0, 5, -1);
  }

  var notice = stopped ? "The walk stopped at " + NODE_LIMIT + " elements." : "";
  var rootRef = opts.root ? "@" + String(opts.root).trim().replace(/^@/, "") : "";
  var fitted = fit(lines, areas, maxChars, notice, rootRef);
  return {
    outline: fitted.text,
    outlineLines: lines.length,
    outlineTruncated: fitted.truncated,
    outlineOmitted: fitted.omitted
  };
}`

export interface PageOutlineOptions {
  maxChars?: number
  root?: string
}

// The outline as an expression a debugger evaluates in the document. A
// reference the document does not hold throws, so the caller gets an error.
export function pageOutlineExpression(opts: PageOutlineOptions = {}): string {
  return `(function () {
  var made = (${PAGE_OUTLINE_FUNCTION})(${JSON.stringify(outlineOptions(opts))});
  if (made.error) throw new Error(made.error);
  return made;
})()`
}

export function outlineOptions(opts: PageOutlineOptions): {
  maxChars: number
  root?: string
} {
  const asked = Number(opts.maxChars)
  const maxChars =
    Number.isFinite(asked) && asked > 0
      ? Math.min(Math.floor(asked), OUTLINE_MOST_MAX_CHARS)
      : OUTLINE_DEFAULT_MAX_CHARS

  return {maxChars, ...(opts.root ? {root: String(opts.root)} : {})}
}
