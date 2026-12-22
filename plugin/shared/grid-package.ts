// A dashboard drawn as a grid of widgets, as an Open Relics package (relic.ts), read and written: dashboard.json with
// "layout": "grid", its filters' first values (`params`), its `datasets` and its `panels`. A dashboard here (pages.ts,
// dashboards.ts) says the same in other words:
//
// - A filter a query asks by ($service) is a variable (dash.vars), with its values or its rule. In a package it's a
//   param, the rule in each dataset whose query names it, and a filter panel, which is what sets it.
// - A dataset that's a query is one here. One that's a file, or an answer saved with the package, is drawn as it's
//   brought in: its panels keep the numbers as their own data.
//
// Plain values and text, no Node here.

import { isObj } from "./app-rows.ts";
import { cellsIn, separatorOf } from "./csv.ts";
import { ALL, BUILT_IN, DEFAULT_RANGE, QUERY_FIELDS, isPanelType, relative, shapeAnswer, varsIn } from "./dashboards.ts";
import type { Frame, Thresholds } from "./dashboards.ts";
import type { Rule } from "./filter-rules.ts";
import type { DashQuery, DashVar, PageDash, PanelQuery, PanelShape } from "./types.ts";
import { WIDGETS } from "./widgets.ts";

type Obj = Record<string, unknown>;
export const GRID_JSON = "dashboard.json";

const parsed = (text: string | null | undefined): Obj | null => {
  try {
    const v = JSON.parse(text || "");
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
};
// Whether a dashboard.json is a grid's: it says so, or it has panels.
export function isGrid(text: string | null | undefined): boolean {
  const v = parsed(text);
  return !!v && (v.layout === "grid" || (v.layout !== "html" && Array.isArray(v.panels)));
}
const str = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
// The texts of a query that may name a filter.
const textsOf = (q: Obj): string => [q.text, q.formula, q.compute, ...Object.values(isObj(q.queries) ? q.queries : {})].filter((x) => typeof x === "string").join("\n");

/* ---------- read ---------- */

export interface GridIn {
  title: string;
  dash: { vars: DashVar[]; range: string; datasets: Record<string, DashQuery> };
  panels: Obj[];
  // What a person hears of it: panels that can't be drawn here.
  notes: string[];
}
// A name as agentbook has one: a variable's, or a dataset's.
const varName = (s: string) => (/^[a-z][a-z0-9_]{0,29}$/.test(s) && !BUILT_IN.includes(s) ? s : `v_${s.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`.slice(0, 30));
const dataName = (s: string) => (/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(s) ? s : `d_${s}`.slice(0, 40));

// `read`: a text file of the package's.
export function gridFrom(text: string, read: (path: string) => string | null): GridIn | { error: string } {
  const v = parsed(text);
  if (!v) return { error: `${GRID_JSON} isn't a JSON object.` };
  if (!Array.isArray(v.panels)) return { error: `${GRID_JSON}: a grid has panels, a list of widgets.` };
  const params = isObj(v.params) ? v.params : {};
  const given = isObj(v.datasets) ? v.datasets : {};
  const panels = v.panels.filter(isObj);
  const notes: string[] = [];

  // Its filters, from the rules of the queries that ask by them.
  const rules = new Map<string, Rule>();
  for (const d of Object.values(given)) for (const [name, rule] of Object.entries(isObj(d) && isObj(d.source) && isObj(d.source.rules) ? d.source.rules : {})) if (isObj(rule) && !rules.has(name)) rules.set(name, rule as Rule);
  const setBy = (name: string) => panels.find((w) => w.type === "filter" && w.id === name);
  const vars: DashVar[] = [];
  const called = new Map<string, string>();
  for (const [name, rule] of rules) {
    if (name === "range") continue;
    const id = varName(name);
    const one = rule.items || rule;
    const listed = (one.enum || []).filter((x) => x !== null).map(String);
    const w = setBy(name);
    const first = params[name] ?? null;
    const all = !!rule.items || first === null || !!one.enum?.includes(null);
    const values = listed.length ? listed : (Array.isArray((w?.data as Obj)?.values) ? ((w!.data as Obj).values as unknown[]) : []).map(String);
    // A rule a value can be typed by; a list of values is the values.
    const typed = one.enum ? null : one;
    if (!values.length && !typed) continue;
    const begins = Array.isArray(first) ? (first.length ? first.map(String) : ALL) : first === null || first === "" ? ALL : String(first);
    vars.push({ id, label: str(w?.title, 40) || name[0].toUpperCase() + name.slice(1), values, ...(typed ? { rule: typed } : {}), default: rule.items && !Array.isArray(begins) && begins !== ALL ? [begins] : begins, ...(rule.items ? { multi: true } : {}), ...(all ? {} : { all: false as const }) });
    called.set(name, id);
  }
  const renamed = (s: string) => s.replace(/\$(\{?)([A-Za-z_][A-Za-z0-9_]*)(\}?)/g, (was, a, name, b) => (called.has(name) && called.get(name) !== name ? `$${a}${called.get(name)}${b}` : was));
  const queryIn = (q: Obj): PanelQuery => {
    const out: Obj = {};
    for (const k of Object.keys(QUERY_FIELDS)) if (q[k] != null) out[k] = typeof q[k] === "string" && ["text", "formula", "compute"].includes(k) ? renamed(q[k] as string) : q[k];
    if (isObj(q.queries)) out.queries = Object.fromEntries(Object.entries(q.queries).map(([k, x]) => [k, typeof x === "string" ? renamed(x) : x]));
    return out as unknown as PanelQuery;
  };

  const datasets: Record<string, DashQuery> = {};
  const answers = new Map<string, Frame[]>();
  for (const [name, d] of Object.entries(given)) {
    if (!isObj(d) || !isObj(d.source)) return { error: `${GRID_JSON}: datasets.${name} has no source.` };
    if (d.source.kind === "query") {
      const { kind: _, rules: __, ...q } = d.source;
      datasets[dataName(name)] = { title: str(d.title, 120) || name, ...(d.description ? { description: str(d.description, 400) } : {}), query: queryIn(q) };
      continue;
    }
    const saved = isObj(d.saved) ? d.saved : null;
    const path = d.source.kind === "file" ? String(d.source.path || "") : saved ? String(saved.path || "") : "";
    const file = path ? read(path) : null;
    const frame = file == null ? null : frameIn(file, path, str(d.source.format, 10));
    if (frame) answers.set(name, [frame]);
  }

  const wanted = new Set(panels.flatMap((w) => Object.keys(isObj(w.data) && isObj(w.data.match) ? w.data.match : isObj(w.data) && isObj(w.data.per) ? w.data.per : {})));
  const out: Obj[] = [];
  for (const [i, w] of panels.entries()) {
    const id = str(w.id, 60) || `w${i + 1}`;
    const type = String(w.type || "");
    const name = str(w.title, 60) || id;
    if (!Object.hasOwn(WIDGETS, type)) {
      notes.push(`Left out "${name}": agentbook has no ${type || "such"} widget.`);
      continue;
    }
    // A variable's own control sets it, unless saved numbers follow it too.
    if (type === "filter" && (called.has(id) || (id === "range" && Object.keys(datasets).length)) && !wanted.has(id)) continue;
    const { dataset, query, markers, ...rest } = w;
    const base = { ...rest, id };
    const marked = isObj(markers) ? { markers: queryIn(markers) } : {};
    if (isObj(query)) out.push({ ...without(base, ["data"]), query: queryIn(query), ...marked });
    else if (typeof dataset !== "string") out.push(without(base, ["shape", "thresholds"]));
    else if (Object.hasOwn(datasets, dataName(dataset)) && isPanelType(type)) out.push({ ...without(base, ["data"]), query: { dataset: dataName(dataset) }, ...marked });
    else {
      const frames = answers.get(dataset);
      const drawn = frames && isPanelType(type) ? dataOf(type, w, frames) : isObj(w.data) && Object.keys(w.data).length ? w.data : null;
      if (!drawn) notes.push(`"${name}" is empty: agentbook can't ask ${dataset}.`);
      out.push({ ...without(base, ["shape", "thresholds"]), data: drawn || (type === "html" ? { html: String((w.shape as Obj)?.html || "<p>No data.</p>") } : {}) });
    }
  }
  const range = relative(params.range) ? params.range : DEFAULT_RANGE;
  return { title: str(v.title, 120).trim(), dash: { vars, range, datasets }, panels: out, notes };
}
const without = (o: Obj, keys: string[]): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
// A panel's answer that came with the package, as the widget's own data.
function dataOf(type: string, w: Obj, frames: Frame[]): Obj {
  const shape = (isObj(w.shape) ? w.shape : {}) as PanelShape & Obj;
  if (type === "chart") return chartOf(shape, frames[0]);
  const got = shapeAnswer({ type, shape, thresholds: (isObj(w.thresholds) ? w.thresholds : null) as Thresholds | null }, frames) as unknown as Obj;
  if (type === "html") return { html: shape.html || "", ...(shape.css ? { css: shape.css } : {}), ...(shape.js ? { js: shape.js } : {}), ...(shape.height ? { height: shape.height } : {}), data: got };
  return Object.fromEntries(Object.entries(got).filter(([k, x]) => x != null && !["times", "raw"].includes(k)));
}
// Rows as a chart: its first column that isn't all numbers along the bottom (the first, when they all are), and a line or
// a bar for each other one that's numbers.
function chartOf(shape: PanelShape & Obj, f: Frame): Obj {
  const names = (f.columns || []).map(String);
  const rows = (f.rows || []).map((r) => (Array.isArray(r) ? r : names.map((n) => r[n])));
  const number = (i: number) => rows.some((r) => typeof r[i] === "number") && rows.every((r) => r[i] == null || r[i] === "" || typeof r[i] === "number");
  const x = Math.max(0, names.findIndex((_, i) => !number(i)));
  const series = names.flatMap((name, i) => (i !== x && number(i) ? [{ name, values: rows.map((r) => (typeof r[i] === "number" ? r[i] : null)) }] : []));
  return { kind: shape.kind || "line", x: rows.map((r) => String(r[x] ?? "")), series: series.slice(0, 8), ...(shape.unit ? { unit: shape.unit } : {}) };
}
// A file of rows, as an answer: a CSV or TSV with its columns' names first, or JSON, a list of rows or { rows, columns }.
function frameIn(text: string, path: string, format: string): Frame | null {
  const kind = format || (/\.(csv|tsv|json)$/i.exec(path)?.[1] || "").toLowerCase();
  if (kind === "csv" || kind === "tsv") {
    const [head, ...lines] = cellsIn(text.replace(/^\uFEFF/, ""), kind === "tsv" ? "\t" : separatorOf(text)).filter((r) => r.some((c) => c !== ""));
    const value = (c: string) => (c !== "" && Number.isFinite(Number(c)) && !/^0\d/.test(c) ? Number(c) : c);
    return head ? { columns: head, rows: lines.map((r) => head.map((_, i) => value(r[i] ?? ""))) } : null;
  }
  if (kind !== "json") return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const rows = Array.isArray(v) ? v : isObj(v) && Array.isArray(v.rows) ? v.rows : null;
  if (!rows) return null;
  const columns = isObj(v) && Array.isArray(v.columns) ? v.columns.map((c) => (isObj(c) ? String(c.name ?? "") : String(c))) : [...new Set(rows.flatMap((r) => (isObj(r) ? Object.keys(r) : [])))];
  return { columns, rows } as Frame;
}

/* ---------- written ---------- */

interface WidgetOut {
  id: string;
  type: string;
  title?: string | null;
  width?: string | null;
  stack?: string | null;
  data?: unknown;
  query?: PanelQuery | null;
  shape?: PanelShape | null;
  thresholds?: Thresholds | null;
  markers?: PanelQuery | null;
}
const PANEL_FIELDS = ["id", "type", "title", "width", "stack", "data", "dataset", "query", "shape", "thresholds", "markers"];
const SOURCE_FIELDS = ["kind", "rules", "queries", ...Object.keys(QUERY_FIELDS)];
// What a filter may be, as a package says it.
function ruleOf(v: DashVar): Rule {
  const all = v.all !== false;
  const one: Rule = v.rule && !v.values.length ? v.rule : { enum: [...v.values, ...(all && !v.multi ? [null] : [])], description: `one of ${v.values.join(", ")}`.slice(0, 200) };
  return v.multi ? { items: one } : one;
}
// `was`: the dashboard.json it came with, for what it says that isn't known here: its other fields, and the panels and
// datasets there's no drawing here.
export function gridOut(p: { title: string; dash?: PageDash | null; widgets: WidgetOut[] }, was: string | null = null): string {
  const old = parsed(was) || {};
  const oldPanels = (Array.isArray(old.panels) ? old.panels : []).filter(isObj);
  const oldData = isObj(old.datasets) ? old.datasets : {};
  const vars = p.dash?.vars || [];
  const datasets: Obj = {};
  for (const [name, d] of Object.entries(p.dash?.datasets || {})) {
    const q = d.query as unknown as Obj;
    const rules = Object.fromEntries(varsIn(textsOf(q)).flatMap((n) => ((v) => (v ? [[n, ruleOf(v)]] : []))(vars.find((x) => x.id === n))));
    const had = isObj(oldData[name]) ? (oldData[name] as Obj) : {};
    const from = isObj(had.source) ? had.source : {};
    datasets[name] = { ...without(had, ["title", "description", "source"]), title: d.title, ...(d.description ? { description: d.description } : {}), source: { ...without(from, SOURCE_FIELDS), kind: "query", ...without(q, ["dataset"]), ...(Object.keys(rules).length ? { rules } : {}) } };
  }
  for (const [name, d] of Object.entries(oldData)) if (isObj(d) && isObj(d.source) && d.source.kind !== "query") datasets[name] = d;
  const ids = new Set(p.widgets.map((w) => w.id));
  const panels: Obj[] = vars.filter((v) => !ids.has(v.id) && v.values.length).map((v) => ({ id: v.id, type: "filter", title: v.label, width: "full", data: { values: v.values } }));
  for (const w of p.widgets) {
    const had = oldPanels.find((x) => x.id === w.id && x.type === w.type) || {};
    const own = { ...without(had, PANEL_FIELDS), id: w.id, type: w.type, ...(w.title ? { title: w.title } : {}), ...(w.width ? { width: w.width } : {}), ...(w.stack ? { stack: w.stack } : {}) };
    const asked = w.query ? { ...(w.query.dataset ? { dataset: w.query.dataset } : { query: w.query }), ...(w.shape && Object.keys(w.shape).length ? { shape: w.shape } : {}), ...(w.thresholds ? { thresholds: w.thresholds } : {}), ...(w.markers ? { markers: w.markers } : {}) } : { data: w.data || {} };
    panels.push({ ...own, ...asked });
  }
  // One agentbook has no widget for goes back after the one it was after.
  for (const [i, x] of oldPanels.entries()) {
    if (Object.hasOwn(WIDGETS, String(x.type))) continue;
    const after = oldPanels.slice(0, i).reverse().find((y) => panels.some((w) => w.id === y.id));
    panels.splice(after ? panels.findIndex((w) => w.id === after.id) + 1 : 0, 0, x);
  }
  const params = { ...(p.dash ? { range: p.dash.range } : {}), ...Object.fromEntries(vars.map((v) => [v.id, v.default === ALL || (Array.isArray(v.default) && v.default.includes(ALL)) ? null : v.default])) };
  return `${JSON.stringify({ ...without(old, ["title", "layout", "params", "datasets", "panels"]), title: p.title, layout: "grid", params, datasets, panels }, null, 2)}\n`;
}
