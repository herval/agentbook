// A live block: a small page that draws itself and can be used (a chart, a calculator, a map), in a frame of its own. It's
// a page's html widget, a dashboard's html panel and a doc's figure (files/<name>.html): one document, one look and one
// set of calls for all three, and for what claude.ai and ChatGPT make of the kind (design/artifact-primitives.md).
//
// It's served sandboxed (WIDGET_CSP): its scripts run, but in a frame that belongs to no site, so it has no cookies and
// nothing of agentbook's. It has no network either: no fetch, no pictures or scripts from elsewhere, no forms, no
// popups, and what a CSP doesn't cover is closed beside it (./frame-out.ts: wholly in Chrome, in part in Safari and
// Firefox). The one exception is agentbook's own fonts, from this server (ui/fonts), as the page has them.
//
// What a reader sets in it (which plan is picked, where a slider is) is its state: one JSON value, up to 16 KB, kept on
// the page or the doc it's in (server/api/live-state.ts), so it's there the next time, for everyone who sees it, on each
// of your agentbooks, and for agents. People who only see it move it for themselves.

import { NO_RTC_JS, ONLY_HERE } from "./frame-out.ts";
import { STORE_JS } from "./frame-store.ts";

export const WIDGET_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src data: blob:",
  "media-src data: blob:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

export const WIDGET_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": WIDGET_CSP,
  ...ONLY_HERE,
};

// The page's fonts, from this server (ui/fonts/fonts.css says the same): inline, since the frame loads no stylesheet.
const FONT_CSS = `@font-face { font-family: "Geist"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("/fonts/Geist-Variable.woff2") format("woff2"); }
@font-face { font-family: "Geist Mono"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("/fonts/GeistMono-Variable.woff2") format("woff2"); }`;

/* ---------- its look ---------- */

// agentbook's colours, light and dark, under agentbook's names.
const LIGHT = "color-scheme: light; --card: #ffffff; --well: #f3f4f6; --well-2: #e8eaee; --ink: #121821; --ink-2: #4a5462; --ink-3: #8a93a0; --line: #e5e8ec; --line-2: #d3d8de; --on-ink: #ffffff; --sun: #ffd23f; --sun-card: #fff6d6; --red: #c8402c; --green: #23845a; --c1: #2a78d6; --c2: #eb6834; --c3: #1baf7a; --c4: #eda100; --c5: #e87ba4; --c6: #008300; --c7: #4a3aa7; --c8: #e34948;";
const DARK = "color-scheme: dark; --card: #1a212b; --well: #232c37; --well-2: #2c3541; --ink: #e7ecf3; --ink-2: #b4bfcd; --ink-3: #8d99a8; --line: #2b3441; --line-2: #3d4959; --on-ink: #10151c; --sun: #ffd23f; --sun-card: #3a2f13; --red: #ff8170; --green: #61d3a0; --c1: #5b9ef0; --c2: #f58a5d; --c3: #3fca98; --c4: #f0b53a; --c5: #f29bbb; --c6: #54b854; --c7: #9d90ee; --c8: #f27877;";
// The same under the names claude.ai's figures (--cds-…) and ChatGPT's (the rest) ask for, so one made there has the
// page's colours here. --muted is ChatGPT's: a quiet background.
const NAMES = `
:root { --font: "Geist", ui-sans-serif, system-ui, sans-serif; --mono: "Geist Mono", ui-monospace, "SF Mono", Menlo, monospace;
  --cds-text-primary: var(--ink); --cds-text-secondary: var(--ink-2); --cds-text-tertiary: var(--ink-3); --cds-text-muted: var(--ink-3); --cds-background-primary: var(--card); --cds-background-secondary: var(--well); --cds-surface-primary: var(--card); --cds-surface-secondary: var(--well); --cds-border-primary: var(--line-2); --cds-border-secondary: var(--line);
  --cds-chart-muted: var(--line-2); --cds-chart-grid: var(--line); --cds-chart-axis: var(--ink-3); --cds-chart-reference: var(--ink-2); --cds-chart-status-good: var(--green); --cds-chart-status-warning: var(--c4); --cds-chart-status-serious: var(--c2); --cds-chart-status-critical: var(--red);
  --cds-chart-categorical-1: var(--c1); --cds-chart-categorical-2: var(--c2); --cds-chart-categorical-3: var(--c3); --cds-chart-categorical-4: var(--c4); --cds-chart-categorical-5: var(--c5); --cds-chart-categorical-6: var(--c6); --cds-chart-categorical-7: var(--c7); --cds-chart-categorical-8: var(--c8);
  --background: var(--card); --foreground: var(--ink); --card-foreground: var(--ink); --popover: var(--card); --popover-foreground: var(--ink); --primary: var(--ink); --primary-foreground: var(--on-ink); --secondary: var(--well); --secondary-foreground: var(--ink); --muted: var(--well); --muted-foreground: var(--ink-3); --accent: var(--well); --accent-foreground: var(--ink); --destructive: var(--red); --border: var(--line); --input: var(--line-2); --ring: var(--ink);
  --blue: var(--c1); --orange: var(--c2); --purple: var(--c7); --yellow: var(--c4); --color-background-primary: var(--card); --color-text-primary: var(--ink); --color-border-secondary: var(--line);
  --viz-series-1: var(--c1); --viz-series-2: var(--c2); --viz-series-3: var(--c3); --viz-series-4: var(--c4); --viz-series-5: var(--c5); --viz-series-6: var(--c7); --viz-bg: var(--card); --viz-panel: var(--well); --viz-border: var(--line); --viz-text: var(--ink); --viz-muted: var(--ink-3); --viz-accent: var(--c1); --viz-accent-text: var(--c1); --viz-accent-bg: var(--well); --viz-warning: var(--c4);
  --font-sans: var(--font); --font-mono: var(--mono); --font-size-base: 0.875rem; --font-size-normal: 0.875rem; --font-size-small: 0.75rem; --font-size-h1: 1.25rem; --font-size-h2: 1.0625rem; --font-size-h3: 0.9375rem; --font-weight-normal: 400; --font-weight-medium: 550; --line-height-normal: 1.45; --line-height-small: 1.35; --radius: 10px; --radius-sm: 6px; --radius-md: 8px; --radius-lg: 10px; --radius-2xl: 16px; --radius-full: 999px; --shadow-sm: 0 1px 2px rgb(0 0 0 / 0.08); }
`;
export const THEME_CSS = `:root { ${LIGHT} }\n@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK} } }\n:root[data-theme="dark"] { ${DARK} }${NAMES}`;

// Type, buttons, fields and tables, so a block fits the page without trying. Its frame is as tall as it is, so it has no
// scrollbar down its side, which would narrow it. `own`: what's styled with no class of its
// own. In a page's widget everything is, whatever its class (the widgets agents wrote count on it); in a doc's figure,
// only what has no class, as one brought from elsewhere styles its own.
const look = (own: string) => `
*, *::before, *::after { box-sizing: border-box; }
html { overflow-y: hidden; background: transparent; }
body { display: flow-root; margin: 0; color: var(--ink); font: 400 0.9375rem/1.45 var(--font); -webkit-font-smoothing: antialiased; font-feature-settings: "tnum" 1; overflow-wrap: anywhere; }
h1, h2, h3, h4 { margin: 0 0 8px; font-weight: 650; line-height: 1.25; }
h1 { font-size: 1.25rem; } h2 { font-size: 1.0625rem; } h3 { font-size: 0.9375rem; } h4 { font-size: 0.875rem; }
p { margin: 0 0 10px; }
small, .muted, .text-muted { color: var(--ink-3); }
a { color: inherit; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line-2); }
code { font-family: var(--mono); font-size: 0.88em; }
:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; border-radius: 6px; }
button${own}, .btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 7px 13px; border: 0; border-radius: 10px; background: var(--well); color: var(--ink); font: 550 0.875rem var(--font); cursor: pointer; }
button${own}:hover, .btn:hover { background: var(--well-2); }
button.primary, .btn-primary { background: var(--ink); color: var(--on-ink); }
button.primary:hover, .btn-primary:hover { background: var(--ink-2); }
button:disabled { opacity: 0.5; cursor: default; }
.btn-ghost { background: none; } .btn-sm { padding: 4px 9px; font-size: 0.8125rem; } .btn-block { display: flex; width: 100%; }
.btn[aria-pressed="true"], .btn.active, .btn.is-selected, .nav-link.active, .nav-link[aria-selected="true"] { background: var(--ink); color: var(--on-ink); }
input${own}, select${own}, textarea${own}, .form-control, .form-select { min-width: 0; padding: 7px 10px; border: 0; border-radius: 9px; background: var(--well); color: var(--ink); font: 400 0.875rem var(--font); outline: none; }
input${own}:focus, select${own}:focus, textarea${own}:focus, .form-control:focus, .form-select:focus { background: var(--card); box-shadow: inset 0 0 0 1.5px var(--ink); }
input[type="range"], .form-range { width: auto; padding: 0; background: none; accent-color: var(--ink); } .form-range { width: 100%; }
input[type="checkbox"], input[type="radio"] { accent-color: var(--ink); }
label { color: var(--ink-2); font-size: 0.8125rem; font-weight: 550; }
table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
th { color: var(--ink-3); font-size: 0.78125rem; font-weight: 550; text-align: left; }
th, td { padding: 7px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
svg { max-width: 100%; }
.card { padding: 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); }
.nav { display: flex; flex-wrap: wrap; gap: 4px; margin: 0; padding: 0; list-style: none; } .nav-link { padding: 5px 11px; border: 0; border-radius: 9px; background: none; color: var(--ink-2); font: 550 0.8125rem var(--font); cursor: pointer; }
.form-label { display: block; margin-bottom: 4px; } .form-check { display: flex; align-items: center; gap: 7px; }
.progress { height: 8px; overflow: hidden; border-radius: 99px; background: var(--well); } .progress-bar { height: 100%; border-radius: 99px; background: var(--c1); }
.table-responsive { overflow-x: auto; } .tabular-nums { font-variant-numeric: tabular-nums; } .text-small { font-size: 0.75rem; } .text-center { text-align: center; } .text-end { text-align: right; } .text-nowrap { white-space: nowrap; } .text-destructive { color: var(--red); } .text-warning { color: var(--c4); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.viz-controls, .viz-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; } .viz-controls { margin-bottom: 12px; } .viz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; }
.viz-tile { padding: 10px 12px; border-radius: 10px; background: var(--well); } .viz-stat { display: grid; gap: 2px; } .viz-stat-value { font-size: 1.375rem; font-weight: 650; line-height: 1.2; } .viz-badge { display: inline-flex; padding: 2px 8px; border-radius: 99px; background: var(--well); font-size: 0.75rem; font-weight: 550; } .viz-readout { color: var(--ink-2); font-size: 0.875rem; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; } }
`;
const WIDGET_LOOK = look("");
const FIGURE_LOOK = look(":not([class])");

/* ---------- what it may ask ---------- */

// agentbook's part, before the block's own:
// - `agentbook.data`: its own data.
// - `agentbook.state`, `agentbook.setState(value)` and `agentbook.onState(fn)`: what readers set in it, kept (null till
//   something is). `fn` hears it when someone else changes it.
// - `agentbook.filters` and `agentbook.widgets`: the page's filters as you've picked them ({ service: "erp-sync" }) and
//   its other widgets (their data, not their code), and `agentbook.on(fn)`, called with both once they're known
//   and whenever they change. In a doc there are none.
// - `agentbook.ranges`: a time filter's period as dates ({ when: { from, to } }).
// - `agentbook.filter(id, value)`: narrow the page (null shows all again).
// - `await agentbook.query(params)`: ask the live routine that keeps this widget, with params (and the page's
//   filters); the answer is this widget's data as it returned it. A live routine also refreshes `agentbook.data`
//   while the page is open, and `agentbook.on(fn)` is called then too.
// - `agentbook.ask(text)`: fill the page's "Ask for a change" box, or a doc's comment, for you to send.
// - `agentbook.open(url)`: a web page, in a new tab. A link clicked in it opens the same way.
// - Its theme: data-theme="light" or "dark" on its <html>, as agentbook's is (?theme=, then a message as it changes).
// And what a block made elsewhere calls: ChatGPT's `window.openai` (widgetState and setWidgetState are the state, with its
// openai:set_globals event; sendFollowUpMessage is ask), and claude.ai's `claude.use`, which has nothing for a block: null.
//
// The page takes a filter, a question or a link only right after a click. It's told how tall the block is whenever that
// changes, and when its document is going away (its code opening something else in its place).
//
// It's collapsed to one line as it's put in a document, so no line has a comment and each statement ends itself.
const LIVE_JS = `(() => {
  const top = parent;
  const send = top.postMessage.bind(top);
  const post = (m) => send({ relic: 1, agentbook: 1, ...m }, "*");
  const root = document.documentElement;
  const theme = (t) => { if (t === "light" || t === "dark") root.dataset.theme = t; };
  try { theme(new URLSearchParams(location.search).get("theme")); } catch {}
  const given = (id) => { const el = document.getElementById(id); try { return JSON.parse(el ? el.textContent : "null"); } catch { return null; } };
  let data = given("agentbook-data");
  let state = given("agentbook-state");
  let page = null;
  const fns = [];
  const stateFns = [];
  const asked = new Map();
  let q = 0;
  const call = (type, m) => new Promise((resolve, reject) => { const id = ++q; asked.set(id, { resolve, reject }); post({ type, id, ...m }); });
  const tell = (fn, v) => { try { fn(v); } catch (err) { console.error(err); } };
  const changed = () => { dispatchEvent(new CustomEvent("openai:set_globals", { detail: { globals: { widgetState: state } } })); };
  const setState = (v) => {
    let text;
    try { text = JSON.stringify(v === undefined ? null : v); } catch (e) { return Promise.reject(e); }
    if (text === undefined) return Promise.reject(new TypeError("Its state is plain JSON."));
    if (new Blob([text]).size > 16384) return Promise.reject(new RangeError("Its state may be up to 16 KB."));
    state = JSON.parse(text);
    return call("state", { state });
  };
  const ask = (text) => post({ type: "ask", text: String(text ?? "").slice(0, 4000) });
  const open = (url) => post({ type: "open", url: String(url ?? "") });
  window.agentbook = Object.freeze({
    get data() { return data; },
    get state() { return state; },
    setState,
    onState(fn) { if (typeof fn === "function") stateFns.push(fn); },
    query: (params) => call("query", { params: params && typeof params === "object" ? params : {} }),
    get filters() { return page ? page.filters : {}; },
    get widgets() { return page ? page.widgets : []; },
    get ranges() { return page ? page.ranges : {}; },
    on(fn) { if (typeof fn !== "function") return; fns.push(fn); if (page) fn(page); },
    filter: (id, value) => post({ type: "filter", id: String(id ?? ""), value: value == null || value === "" ? null : String(value) }),
    ask,
    open,
  });
  window.relic = Object.freeze(Object.defineProperties({ use: async () => null }, Object.getOwnPropertyDescriptors(window.agentbook)));
  if (!window.openai) window.openai = Object.freeze({
    get widgetState() { return state; },
    setWidgetState: setState,
    get theme() { return root.dataset.theme === "dark" ? "dark" : "light"; },
    displayMode: "inline",
    toolInput: {},
    toolOutput: null,
    locale: navigator.language,
    sendFollowUpMessage: async (m) => ask(m && m.prompt),
    openExternal: (m) => open(m && m.href),
    requestDisplayMode: async () => ({ mode: "inline" }),
    notifyIntrinsicHeight: () => {},
  });
  if (!window.claude) window.claude = Object.freeze({ use: async () => null });
  addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== top || !m || (m.relic !== 1 && m.agentbook !== 1)) return;
    if (m.type === "answer") {
      const a = asked.get(m.id);
      asked.delete(m.id);
      if (a) m.error ? a.reject(new Error(m.error)) : a.resolve(m.data);
      return;
    }
    if (m.type === "theme") { theme(m.theme); return; }
    if (m.type === "state") {
      if (JSON.stringify(m.state) === JSON.stringify(state)) return;
      state = m.state;
      for (const fn of stateFns) tell(fn, state);
      changed();
      return;
    }
    if (m.type !== "page") return;
    if (m.self != null) data = m.self;
    page = Object.freeze({ filters: Object.freeze({ ...(m.filters || {}) }), ranges: Object.freeze({ ...(m.ranges || {}) }), widgets: Object.freeze(m.widgets || []) });
    for (const fn of fns) tell(fn, page);
  });
  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element && e.target.closest("a[href]");
    if (!a || e.defaultPrevented || a.getAttribute("href").startsWith("#")) return;
    e.preventDefault();
    open(a.href);
  });
  let last = 0;
  const size = () => {
    const h = Math.ceil(document.body ? document.body.getBoundingClientRect().height : 0);
    if (h && h !== last) post({ type: "size", height: (last = h) });
  };
  addEventListener("DOMContentLoaded", () => new ResizeObserver(size).observe(document.body));
  addEventListener("load", size);
  addEventListener("pagehide", () => post({ type: "leaving" }));
  post({ type: "ready" });
})();`;
const LIVE_LINE = `${NO_RTC_JS} ${STORE_JS} ${LIVE_JS}`.replace(/\n\s*/g, " ");

/* ---------- its document ---------- */

// Data goes in a script tag as JSON, which "</script>" and "<!--" inside it can't break out of.
const jsonIn = (v: unknown): string => JSON.stringify(v ?? null).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const says = (data: unknown, state: unknown) => `<script type="application/json" id="agentbook-data">${jsonIn(data)}</script><script type="application/json" id="agentbook-state">${jsonIn(state)}</script><script>${LIVE_LINE}</script>`;
const escaped = (s: string) => s.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"));
const framed = (title: string, css: string, head: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="text-scale" content="scale">
<title>${escaped(title)}</title>
<style>${FONT_CSS}${THEME_CSS}${css}</style>
${head}
</head><body>
${body}
</body></html>`;

// An html widget's code (its html, css and js) as one JSON document, the way it travels to a contact's agentbook
// (design/artifacts.md, "Other agentbooks"): by its sha256, fetched apart from the page's record, so code that didn't
// change isn't sent twice. Its data goes in the record.
export function widgetCode(w: { data?: { html?: unknown; css?: unknown; js?: unknown } | null }): Buffer {
  const d = w.data || {};
  return Buffer.from(JSON.stringify({ html: String(d.html || ""), css: String(d.css || ""), js: String(d.js || "") }), "utf8");
}
// That document, as it came: its html, css and js, or null when it isn't one.
export function codeFrom(buf: Buffer): { html: string; css: string; js: string } | null {
  try {
    const c = JSON.parse(buf.toString("utf8"));
    return c && typeof c.html === "string" && typeof c.css === "string" && typeof c.js === "string" ? { html: c.html, css: c.css, js: c.js } : null;
  } catch {
    return null;
  }
}

// A page's html widget, as its frame shows it: what an agent wrote, with its data and what readers set in it.
export function widgetDocument(w: { title?: string | null; data?: { html?: unknown; css?: unknown; js?: unknown; data?: unknown } | null }, state: unknown = null): string {
  const d = w.data || {};
  const html = String(d.html || "") || '<p class="muted">Nothing in it yet.</p>';
  return framed(String(w.title || "Widget"), WIDGET_LOOK, `${says(d.data, state)}\n${d.css ? `<style>${d.css}</style>` : ""}`, `${html}\n${d.js ? `<script>${d.js}</script>` : ""}`);
}

// A doc's figure (files/<name>.html of a doc: one that draws a Claude Doc's chart, plugin/shared/doc-figure.ts; one an
// agent wrote; one ChatGPT made). A whole document stays as it is, with agentbook's part first; a fragment, the inside
// of a page, is put in a document with the look above.
export const isFragment = (html: string): boolean => !/<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i.test(html);
export function figureDocument(html: string, { title = "Figure", state = null }: { title?: string; state?: unknown } = {}): string {
  if (isFragment(html)) return framed(title, FIGURE_LOOK, says(null, state), html);
  const tag = `<style>${FONT_CSS}</style>${says(null, state)}`;
  const at = html.match(/<head(\s[^>]*)?>/i) || html.match(/<html(\s[^>]*)?>/i) || html.match(/<!doctype[^>]*>/i);
  return at ? `${html.slice(0, at.index! + at[0].length)}${tag}${html.slice(at.index! + at[0].length)}` : `${tag}${html}`;
}
