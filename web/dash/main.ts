// A dashboard with a layout of its own, in its frame (plugin/shared/dash-page.ts says how it's kept): the `dash` its
// page's scripts draw with, and d3. The contract is claude.ai's, so a dashboard made there runs here as it is; the code
// is ours. esbuild builds this into one file (server/web-assets.ts), which the server puts first in the page as it
// serves it (server/api/artifacts.ts), with its dashboard.json in a script tag.
//
// - dash.data(id): a dataset now, { status, data, message, refreshing, truncated, meta }; reading it loads it.
// - dash.calc(id, { inputs, fn }): a value worked out from datasets. dash.loader(id, { fn }): an answer into rows.
// - dash.draw(name, fn): fills each element marked data-draw="name", and again whenever data, a filter or its width
//   changes. dash.onData(fn): the same for anything else.
// - dash.params(), setParams(), resetParams(): the filters. dash.refresh(id), dash.setLink(name), dash.colors.
//
// Where its numbers come from: a file of its own, fetched; rows kept on it (claude.use("db")); a query, which agentbook
// asks its owner's connector for (the bridge's call, server/app-bridge.ts); or the answer a claude.ai call gave when the
// dashboard was brought here. Its page's scripts run once the page is in place, each in a scope of its own.
//
// agentbook's page beside it lists the datasets (Sources): it's told of each as it changes, and asks for rows.

import "../themes/editor.ts";
import * as d3 from "d3";
import { dashSays } from "../../plugin/shared/dash-page.ts";
import type { DashSays, Dataset } from "../../plugin/shared/dash-page.ts";
import { paramFrom } from "../../plugin/shared/filter-rules.ts";
import type { Params, ParamValue } from "../../plugin/shared/filter-rules.ts";
import { csvFrom, rowsIn, tableOf } from "./rows.ts";
import type { Table } from "./rows.ts";
import { read } from "./read.ts";

interface Bridge {
  call(op: string, args: object, ms?: number): Promise<any>;
  own: string;
  look: boolean;
}
declare global {
  interface Window {
    agentbookFrame?: Bridge;
    claude?: { use(name: string): Promise<any> };
    d3: typeof d3;
    dash: object;
  }
}
const bridge = window.agentbookFrame!;
const post = (m: object) => parent.postMessage({ agentbook: 1, ...m }, "*");
const says = ((): DashSays => {
  const s = dashSays(document.getElementById("agentbook-dash")?.textContent || "{}");
  return "error" in s ? { params: {}, datasets: {} } : s;
})();

/* ---------- datasets ---------- */

type Status = "ok" | "loading" | "connect" | "declined" | "error" | "missing";
interface Meta {
  label: string;
  value: string;
  type?: string;
  lang?: string;
}
export interface Result {
  status: Status;
  data: any;
  message?: string;
  refreshing?: boolean;
  truncated?: boolean;
  meta?: Meta[];
}
interface Source {
  id: string;
  def: Dataset;
  now: Result;
  // What was asked (its filters), the ask on its way, when it was answered, and when to ask again.
  key: string | null;
  asking: number;
  at: string | null;
  next: number;
  // Asked again after it failed: what's shown is from before.
  stale: boolean;
  // Its last answer before a loader made rows of it, so one declared late reads it.
  raw?: { answer: unknown; items: unknown[]; rows?: Table };
  about: { name?: string; link?: string | null; notes?: string[] };
  stop?: () => void;
}
const sources = new Map<string, Source>(Object.entries(says.datasets).map(([id, def]) => [id, { id, def, now: { status: "loading", data: [] }, key: null, asking: 0, at: null, next: Infinity, stale: false, about: {} }]));
const loaders = new Map<string, { description?: string; fn: (x: object) => unknown }>();
// The filters it opens at: those in agentbook's address (?f=, each as sources.tsx writes it there), else its own.
const typed = (v: unknown): ParamValue | undefined => {
  let x: unknown = v;
  if (typeof v === "string")
    try {
      x = JSON.parse(v);
    } catch {}
  return paramFrom(x);
};
const at = (filters: unknown): Params => {
  const out = { ...says.params };
  for (const [k, v] of Object.entries((filters && typeof filters === "object" ? filters : {}) as object)) {
    const p = typed(v);
    if (k in out && p !== undefined) out[k] = p;
  }
  return out;
};
const given = (): Params => {
  try {
    return at(JSON.parse(new URLSearchParams(location.search).get("f") || "{}"));
  } catch {
    return { ...says.params };
  }
};
let params: Params = given();
let asks = 0;

// The filters a dataset's query uses: it's asked again when one of them changes.
const filtersOf = (d: Dataset): Params => {
  const s = d.source;
  if (s.kind !== "query") return {};
  return Object.fromEntries([...Object.keys(s.rules || {}), "range"].map((n) => [n, params[n] ?? null]));
};
class Off extends Error {
  status: Status;
  constructor(status: Status, message: string) {
    super(message);
    this.status = status;
  }
}
const fileText = async (path: string) => {
  const r = await fetch(bridge.own + path.split("/").map(encodeURIComponent).join("/"));
  if (!r.ok) throw new Error(`${path} didn't load.`);
  return r.text();
};
const parsed = (t: string): unknown => {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
};
// An answer out of a wrapper that holds only it, or the failure it reports.
function unwrapped(v: unknown): unknown {
  const x = typeof v === "string" ? parsed(v) : v;
  const o = x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
  if (o && Object.keys(o).length === 1 && "result" in o) return unwrapped(o.result);
  const e = o?.error;
  if (e) throw new Error(typeof e === "string" ? e : String((e as { message?: string }).message || "It answered with an error."));
  return x;
}
// What a dataset's source gave, as its page reads it: through its loader, else its rows, else whatever it holds.
async function shaped(s: Source): Promise<Table | { value: unknown; meta?: Meta[] }> {
  const raw = s.raw!;
  const loader = raw.rows ? null : loaders.get(s.id);
  // A saved widget keeps the same shape as ab_page_read, including table columns and series.
  if (!loader && s.def.source.kind === "widget") return { value: raw.answer };
  if (!loader) return raw.rows || rowsIn(raw.answer) || { value: raw.answer };
  const src = s.def.source;
  const call = () => Promise.reject(new Error("agentbook can't ask claude.ai's connectors: this shows what was saved when the dashboard was brought here."));
  const got = await loader.fn({ answer: raw.answer, items: raw.items, args: src.kind === "call" ? src.args : {}, call, read });
  const t = rowsIn(got);
  if (t) return t;
  const o = got as { data?: unknown; meta?: Meta[] } | null;
  return o && typeof o === "object" && "data" in o ? { value: o.data, meta: o.meta } : { value: got };
}
async function answer(s: Source): Promise<void> {
  const d = s.def.source;
  s.raw = { answer: null, items: [] };
  if (d.kind === "file") {
    const t = await fileText(d.path);
    if (d.format === "csv" || d.format === "tsv") s.raw = loaders.has(s.id) ? { answer: t, items: [t] } : { answer: t, items: [t], rows: csvFrom(t, d.format === "tsv" ? "\t" : "") };
    else s.raw = { answer: d.format === "json" ? JSON.parse(t) : t, items: [] };
    s.at = s.def.updated?.at || null;
    return;
  }
  if (d.kind === "call") {
    if (!s.def.saved) throw new Off("connect", `It asks ${d.connector} on claude.ai, which agentbook can't. Ask an agent to save its answer here, or to ask one of your connectors instead.`);
    const v = parsed(await fileText(s.def.saved.path));
    s.at = s.def.saved.at || null;
    if (s.def.saved.as === "rows") s.raw = { answer: v, items: [], rows: rowsIn(v) || undefined };
    else {
      const items = Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object" && (x as { type?: string }).type === "text") ? v.map((x) => unwrapped((x as { text: string }).text)) : [unwrapped(v)];
      s.raw = { answer: items[0], items };
    }
    return;
  }
  if (d.kind === "query" || d.kind === "widget") {
    const r = await bridge.call("dash.query", { id: s.id, params: filtersOf(s.def) }, 60000).catch((e) => {
      throw ["not_granted", "revoked"].includes(e.code) ? new Off("connect", e.message) : e;
    });
    if (r.connect) throw new Off("connect", r.error || `The owner has no ${r.connect} connector here.`);
    if (r.error) throw new Error(r.error);
    s.about = { name: r.source, link: r.link, notes: r.notes };
    s.at = r.at;
    s.next = Date.now() + Math.max(30e3, Number(r.fresh_ms) || 60e3);
    if (d.kind === "widget") {
      s.raw = { answer: r.data, items: [] };
      return;
    }
    s.raw = { answer: { columns: r.columns, rows: r.rows }, items: [], ...(loaders.has(s.id) ? {} : { rows: tableOf(r.columns, r.rows, { truncated: r.truncated }) }) };
  }
}
// Rows kept on the dashboard: read live, so a change anyone makes shows.
async function follow(s: Source, path: string): Promise<void> {
  const [db, user] = await Promise.all([window.claude!.use("db"), window.claude!.use("user")]);
  if (!db) throw new Off("connect", "The rows kept on it aren't here: it's open alone, or on another agentbook.");
  const at = path.startsWith("data/users/me") && user ? path.replace("data/users/me", `data/users/${await user.id()}`) : path;
  const one = at.split("/").length % 2 === 0;
  s.stop?.();
  const put = (docs: { id: string; exists: boolean; data(): object }[], more = false) => {
    const rows = docs.filter((x) => x.exists).map((x) => ({ id: x.id, ...x.data() }));
    s.at = new Date().toISOString();
    set(s, { status: "ok", data: withColumns(rows, tableOf(null, rows).columns), truncated: more });
  };
  const failed = (e: { message: string }) => set(s, { status: "error", data: [], message: e.message });
  s.stop = one ? db.doc(at).onSnapshot((x: never) => put([x]), failed) : db.collection(at).limit(1000).onSnapshot((x: { docs: never[]; size: number }) => put(x.docs, x.size >= 1000), failed);
}
const withColumns = (rows: object[], columns: string[]) => Object.defineProperty(rows, "columns", { value: columns, enumerable: false, configurable: true, writable: true });
function set(s: Source, r: Result) {
  s.now = r;
  changed();
}
// Ask a dataset's source, unless what's shown is already the answer for these filters (`again` asks anyway). While it's
// asked again, what it said before stays.
function load(s: Source, again = false) {
  const key = JSON.stringify(filtersOf(s.def));
  if (!again && s.key === key) return;
  const first = s.key === null;
  s.key = key;
  s.next = Infinity;
  const src = s.def.source;
  const n = (s.asking = ++asks);
  if (!first && s.now.status === "ok") set(s, { ...s.now, refreshing: true });
  else if (!first) set(s, { status: "loading", data: [] });
  const run = async () => {
    if (src.kind === "store") return follow(s, src.path);
    await answer(s);
    const t = await shaped(s);
    if (s.asking !== n) return;
    s.stale = false;
    set(s, "rows" in t ? { status: "ok", data: withColumns(t.rows, t.columns), truncated: !!t.truncated, ...(t.meta ? { meta: t.meta as Meta[] } : {}) } : { status: "ok", data: t.value, ...(t.meta ? { meta: t.meta } : {}) });
  };
  run().catch((e) => {
    if (s.asking !== n) return;
    if (src.kind === "widget") {
      // Access may have been revoked. Clear the previous answer and try again on the next refresh.
      s.raw = undefined;
      s.at = null;
      s.about = {};
      s.next = Date.now() + 60e3;
    }
    const status: Status = e instanceof Off ? e.status : "error";
    const message = String(e?.message || e);
    // What it showed stays up, dimmed, when asking again fails.
    if (status === "error" && s.now.status === "ok" && src.kind === "query") {
      s.stale = true;
      s.next = Date.now() + 60e3;
      set(s, { ...s.now, refreshing: false, message });
    } else set(s, { status, data: [], message });
    if (status === "error" && bridge.look) reportError(new Error(`The dataset "${s.id}" failed: ${message}`));
  });
}

/* ---------- values worked out from them ---------- */

interface Calc {
  id: string;
  inputs: string[];
  fn: (...x: any[]) => unknown;
  title?: string;
  description?: string;
  // What it was last worked out from, and with which filters, when it reads them.
  from?: unknown[];
  filters?: Params | null;
  now: Result;
}
const calcs = new Map<string, Calc>();
let reads: { params: boolean } | null = null;
const missing = (id: string): Result => ({ status: "missing", data: [], message: `It has no dataset "${id}".` });
function data(id: string): Result {
  const c = calcs.get(id);
  if (c) return worked(c);
  const s = sources.get(id);
  if (!s) return missing(id);
  load(s);
  return s.now;
}
function worked(c: Calc): Result {
  const ins = c.inputs.map((i) => (i === c.id ? missing(i) : data(i)));
  const at = (st: Status) => ins.find((x) => x.status === st);
  const bad = at("error") || at("missing");
  const stuck = bad || at("loading") || at("connect") || at("declined");
  if (stuck) return c.now.status === stuck.status && c.now.message === stuck.message ? c.now : (c.now = { status: bad ? "error" : stuck.status, data: null, message: stuck.message });
  const from = ins.map((x) => x.data);
  const refreshing = ins.some((x) => x.refreshing);
  const truncated = ins.some((x) => x.truncated);
  const same = c.from && c.from.every((x, i) => x === from[i]) && (!c.filters || c.filters === params);
  if (same && !!c.now.refreshing === refreshing) return c.now;
  if (same) return (c.now = { ...c.now, refreshing });
  const outer = reads;
  reads = { params: false };
  try {
    const v = c.fn(...from.map((x, i) => (typeof x === "string" && !calcs.has(c.inputs[i]) ? [] : x)));
    const rows = Array.isArray(v) && v.length > 0 && v.every((r) => r && typeof r === "object" && !Array.isArray(r));
    c.now = { status: "ok", data: rows && !(v as { columns?: unknown }).columns ? withColumns(v as object[], tableOf(null, v as never).columns) : v, refreshing, truncated };
  } catch (e) {
    c.now = { status: "error", data: null, message: (e as Error).message };
    reportError(e);
  }
  c.filters = reads.params ? params : null;
  c.from = from;
  reads = outer;
  return c.now;
}

/* ---------- drawing ---------- */

type Draw = { mount?: (el: Element) => unknown; update?: (el: Element, made: unknown) => void; unmount?: (el: Element, made: unknown) => void };
const draws = new Map<string, Draw>();
const heard: (() => void)[] = [];
const drawn = new Map<Element, { name: string; made: unknown; width: number }>();
const shown = (el: Element) => el.isConnected && !el.closest("[hidden]");
const widthOf = (el: Element) => Math.round((el as HTMLElement).offsetWidth ?? el.getBoundingClientRect().width);
const sizes = new ResizeObserver((list) => {
  for (const e of list) {
    const d = drawn.get(e.target);
    if (d && Math.abs(widthOf(e.target) - d.width) >= 1) drawOne(e.target, d.name);
  }
});
function leave(el: Element) {
  const d = drawn.get(el);
  if (!d) return;
  drawn.delete(el);
  sizes.unobserve(el);
  try {
    draws.get(d.name)?.unmount?.(el, d.made);
  } catch (e) {
    reportError(e);
  }
}
function drawOne(el: Element, name: string) {
  const how = draws.get(name);
  if (!how || !shown(el) || el.parentElement?.closest("[data-draw]")) return;
  let d = drawn.get(el);
  try {
    if (!d) {
      d = { name, made: undefined, width: 0 };
      drawn.set(el, d);
      sizes.observe(el);
      if (how.mount) {
        el.textContent = "";
        d.made = how.mount(el);
      }
    }
    d.width = widthOf(el);
    how.update?.(el, d.made);
    d.width = widthOf(el);
  } catch (e) {
    leave(el);
    reportError(e);
  }
}
const drawAll = (name?: string) => {
  for (const el of document.querySelectorAll("[data-draw]")) {
    const n = el.getAttribute("data-draw") || "";
    if (name === undefined || n === name) drawOne(el, n);
  }
};

/* ---------- each change ---------- */

let ready = false;
let due = false;
let first = true;
function changed() {
  if (due || !ready) return;
  due = true;
  setTimeout(() => {
    due = false;
    for (const el of [...drawn.keys()]) if (!el.isConnected) leave(el);
    for (const fn of heard)
      try {
        fn();
      } catch (e) {
        reportError(e);
      }
    drawAll();
    marks();
    tell();
    busy();
  }, 0);
}
// On its <html> while anything it draws is on its way: an agent's look at it waits for that (artifact-look.ts).
const busy = () => document.documentElement.toggleAttribute("data-dash-busy", [...sources.values()].some((s) => s.key !== null && (s.now.status === "loading" || !!s.now.refreshing)));
// Each marked element says how its numbers stand, for its page's CSS; what's marked loads, drawn or not.
const idsOf = (el: Element) => (el.getAttribute("data-source") || "").split(/\s+/).filter(Boolean);
function marks() {
  let loading = false;
  let failed = false;
  for (const el of document.querySelectorAll("[data-source]")) {
    if (!shown(el)) continue;
    const all = idsOf(el).map((id) => ({ r: data(id), s: sources.get(id) }));
    const st = (x: Status) => all.some(({ r }) => r.status === x);
    const state = st("error") || st("missing") || st("connect") || st("declined") ? "error" : st("loading") ? "loading" : all.some(({ r }) => r.refreshing) ? "refreshing" : all.some(({ s }) => s?.stale) ? "stale" : all.length && all.every(({ r }) => Array.isArray(r.data) && !r.data.length) ? "empty" : "";
    if (state) el.setAttribute("data-dash-source-state", state);
    else el.removeAttribute("data-dash-source-state");
    if (state === "loading") loading = true;
    if (state === "error") failed = true;
    if (!["loading", "refreshing", "error"].includes(state) && el.classList.contains("dash-skeleton") && (el.children.length || !/^\s*—?\s*$/.test(el.textContent || ""))) el.classList.remove("dash-skeleton");
  }
  if (!loading) first = false;
  const root = document.getElementById("dash-root") || document.body;
  const state = loading && first ? "loading" : failed ? "error" : "";
  if (state) root.setAttribute("data-dash-state", state);
  else root.removeAttribute("data-dash-state");
}

/* ---------- Sources, on agentbook's page beside it ---------- */

let told = "";
function tell() {
  const list = [
    ...[...sources.values()].map((s) => ({ id: s.id, title: s.def.title, description: s.def.description, link: s.def.link, source: s.def.source, saved: s.def.saved, fixed: s.def.fixed, status: s.key === null ? "idle" : s.now.status, message: s.now.message, refreshing: !!s.now.refreshing, stale: s.stale, truncated: !!s.now.truncated, meta: s.now.meta, at: s.at, rows: Array.isArray(s.now.data) ? s.now.data.length : null, about: s.about, loader: loaders.get(s.id)?.description })),
    ...[...calcs.values()].map((c) => ({ id: c.id, title: c.title || c.id, description: c.description, calc: String(c.fn), inputs: c.inputs, status: c.from ? c.now.status : "idle", message: c.now.message, rows: Array.isArray(c.now.data) ? c.now.data.length : null, value: c.now.status === "ok" && !(c.now.data && typeof c.now.data === "object") ? String(c.now.data) : undefined })),
  ];
  const text = JSON.stringify({ list, params });
  if (text === told) return;
  told = text;
  post({ type: "dash", sources: list, params, begins: says.params });
}
const picked = (id: string) => {
  for (const el of document.querySelectorAll("[data-source]")) el.classList.toggle("dash-picked", !!id && idsOf(el).includes(id));
};
addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== parent || m?.agentbook !== 1) return;
  if (m.type === "marks") {
    document.documentElement.toggleAttribute("data-dash-marks", !!m.on);
    if (!m.on) picked("");
    told = "";
    tell();
  }
  if (m.type === "mark" || m.type === "go") {
    const id = String(m.id || m.at || "");
    picked(id);
    document.querySelector(".dash-picked")?.scrollIntoView({ block: "center", behavior: "smooth" });
    // Where a comment is: lit for a moment.
    if (m.type === "go") setTimeout(() => picked(""), 2500);
  }
  if (m.type === "params") {
    const next = at(m.filters);
    if (JSON.stringify(next) !== JSON.stringify(params)) {
      params = next;
      refilter();
    }
  }
  if (m.type === "again") for (const s of sources.values()) if (s.key !== null && (s.def.source.kind === "query" || s.def.source.kind === "widget")) load(s, true);
  if (m.type === "rows") {
    const r = data(String(m.id || ""));
    const t = rowsIn(r.data) || tableOf(["value"], [{ value: typeof r.data === "object" ? JSON.stringify(r.data) : r.data }] as never);
    post({ type: "rows", id: m.id, columns: t.columns, rows: m.all ? t.rows : t.rows.slice(0, 100), total: t.rows.length, all: !!m.all });
  }
});
document.addEventListener(
  "click",
  (e) => {
    if (!document.documentElement.hasAttribute("data-dash-marks")) return;
    const el = e.target instanceof Element ? e.target.closest("[data-source]") : null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    // A cell worked out by a calc names it on its column's head.
    const cell = (e.target as Element).closest("td, th") as HTMLTableCellElement | null;
    const head = cell && el.contains(cell) ? el.querySelectorAll("thead th")[cell.cellIndex] : null;
    const ids = head?.getAttribute("data-source") ? idsOf(head) : idsOf(el);
    picked(ids[0] || "");
    post({ type: "source", ids });
  },
  true,
);

/* ---------- `dash` ---------- */

const plain = (v: unknown): ParamValue | undefined => paramFrom(v);
const dash = {
  data,
  onData(fn: () => void) {
    if (typeof fn !== "function") throw new TypeError("dash.onData takes a function.");
    heard.push(fn);
    try {
      fn();
    } catch (e) {
      reportError(e);
    }
  },
  calc(id: string, c: Omit<Calc, "id" | "now">) {
    if (typeof c?.fn !== "function") throw new TypeError("dash.calc(id, { inputs, fn }) takes a function.");
    calcs.set(String(id), { id: String(id), inputs: ([] as string[]).concat(c.inputs || []).map(String), fn: c.fn, title: c.title, description: c.description, now: { status: "loading", data: null } });
    changed();
  },
  loader(id: string, l: { description?: string; fn: (x: object) => unknown }) {
    if (typeof l?.fn !== "function") throw new TypeError("dash.loader(id, { fn }) takes a function.");
    loaders.set(String(id), l);
    const s = sources.get(String(id));
    if (s && s.key !== null) load(s, true);
  },
  draw(name: string, fn?: ((el: Element) => void) | Draw) {
    if (fn === undefined) return drawAll(String(name));
    draws.set(String(name), typeof fn === "function" ? { update: fn } : fn);
    if (ready) drawAll(String(name));
  },
  params(): Params {
    if (reads) reads.params = true;
    return { ...params };
  },
  setParams(next: Record<string, unknown>) {
    const to = { ...params };
    for (const [k, v] of Object.entries(next || {})) {
      const p = plain(v);
      if (p !== undefined) to[k] = p;
    }
    if (JSON.stringify(to) === JSON.stringify(params)) return;
    params = to;
    refilter();
  },
  resetParams() {
    params = { ...says.params };
    refilter();
  },
  refresh(id?: string) {
    for (const s of sources.values()) if ((id === undefined && s.key !== null) || s.id === id) load(s, true);
  },
  setLink: (name: string) => post({ type: "hash", hash: String(name ?? "") }),
  colors: Object.freeze([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--cds-chart-categorical-${n})`)),
};
function refilter() {
  for (const s of sources.values()) if (s.key !== null) load(s);
  changed();
}
window.d3 = d3;
window.dash = Object.freeze(dash);

/* ---------- its page ---------- */

// Its scripts (the server marked them as ours to run), in order: one of its own in a scope of its own, as claude.ai runs
// them; a library taken in from the web as the script it is, so what it names is everyone's.
async function scripts() {
  for (const old of document.querySelectorAll<HTMLScriptElement>('script[type="text/x-dash"]')) {
    const s = document.createElement("script");
    const src = old.getAttribute("src");
    if (src && /(^|\/)_web\//.test(src)) {
      s.src = src;
      await new Promise((done) => {
        s.onload = s.onerror = done;
        document.head.append(s);
      });
      continue;
    }
    const code = src ? await fileText(src.replace(/^\.?\//, "")).catch((e) => (reportError(e), "")) : old.textContent || "";
    s.textContent = `(function () {\n${code}\n}).call(window);`;
    document.head.append(s);
    s.remove();
  }
}
let width = 0;
async function start() {
  await scripts();
  ready = true;
  const root = document.getElementById("dash-root") || document.body;
  width = widthOf(root);
  new ResizeObserver(() => {
    if (Math.abs(widthOf(root) - width) < 1) return;
    width = widthOf(root);
    for (const fn of heard)
      try {
        fn();
      } catch (e) {
        reportError(e);
      }
  }).observe(root);
  // A part shown, hidden or put in later is drawn then.
  new MutationObserver((list) => {
    if (list.some((m) => (m.type === "attributes" ? (m.target as Element).querySelector?.("[data-draw], [data-source]") || (m.target as Element).matches?.("[data-draw], [data-source]") : [...m.addedNodes].some((n) => n.nodeType === 1 && ((n as Element).matches("[data-draw], [data-source]") || (n as Element).querySelector("[data-draw], [data-source]")))))) {
      drawNew();
      marks();
    }
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
  // Queries and maintained widgets refresh only while the tab is visible.
  setInterval(() => {
    if (document.visibilityState === "hidden") return;
    for (const s of sources.values()) if (s.next <= Date.now()) load(s, true);
  }, 5000);
  changed();
}
const drawNew = () => {
  for (const el of document.querySelectorAll("[data-draw]")) if (!drawn.has(el)) drawOne(el, el.getAttribute("data-draw") || "");
};
if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => void start());
else void start();
