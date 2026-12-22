// A dashboard drawn as a grid of widgets, as an Open Relics package (relic.ts), read and written: dashboard.json with
// "layout": "grid", its filters' first values (`params`), its `datasets` and its `panels`. A dashboard here (pages.ts,
// dashboards.ts) says the same in other words:
//
// - A filter a query asks by ($service) is a variable (dash.vars), with its values or its rule. In a package it's a
//   param, the rule in each dataset whose query names it, and a filter panel, which is what sets it. A variable has one
//   rule: where two datasets' differ, it's what both let. A query that names a filter no rule limits is refused.
// - A query a panel asks by itself, and that names a filter, goes out as a dataset marked `inline`, since only a dataset
//   says what its filters may be. It comes back as the panel's own.
// - A dataset that's a query is one here. One that's a file, or an answer saved with the package, is drawn as it's
//   brought in: its panels keep the numbers as their own data.
// - What nobody changed since it was brought in goes out in the package's own words.
//
// Plain values and text, no Node here.

import { isObj } from "./app-rows.ts";
import { cellsIn, separatorOf } from "./csv.ts";
import { ALL, BUILT_IN, DEFAULT_RANGE, QUERY_FIELDS, isPanelType, rangeLabel, relative, shapeAnswer, varsIn } from "./dashboards.ts";
import type { Frame, Thresholds } from "./dashboards.ts";
import { isNumber, pins, ruleAllows, ruleAllowsText, ruleProblem } from "./filter-rules.ts";
import type { Rule } from "./filter-rules.ts";
import { widgetFrom } from "./pages.ts";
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

/* ---------- its filters ---------- */

// The filters a query names.
const asksBy = (q: Obj): string[] => [...textsOf(q).matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]).filter((n) => !BUILT_IN.includes(n));
// The values a rule lists; null when one is typed.
const listed = (r: Rule) => r.enum || (r.type === "boolean" ? [true, false] : null);
const LIMITS: (keyof Rule)[] = ["type", "enum", "pattern", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength"];
const limits = (r: Rule): string => JSON.stringify(LIMITS.map((k) => r[k] ?? null));
// What two datasets' rules for one filter both let, or null when no one rule says that.
function bothLet(a: Rule, b: Rule): Rule | null {
  if (a.items && b.items) {
    const items = bothLet(a.items, b.items);
    return items && { ...a, items, ...(a.minItems || b.minItems ? { minItems: Math.max(a.minItems || 0, b.minItems || 0) } : {}) };
  }
  if (a.items || b.items) return null;
  if (limits(a) === limits(b)) return a;
  const [one, other] = listed(a) ? [a, b] : [b, a];
  const both = listed(one)?.filter((v) => ruleAllows(other, v));
  return both?.length ? { ...one, enum: both } : null;
}
// A variable's value, which is text here, as its rule has it: a number, or yes or no.
function typed(r: Rule | null | undefined, v: string): string | number | boolean {
  const one = r?.items || r;
  if (!one) return v;
  return listed(one)?.find((x) => x !== null && String(x) === v) ?? (isNumber(one) && v !== "" && Number.isFinite(Number(v)) ? Number(v) : v);
}
const labelOf = (name: string): string => name[0].toUpperCase() + name.slice(1);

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
  for (const [at, d] of Object.entries(given)) {
    for (const [name, rule] of Object.entries(isObj(d) && isObj(d.source) && d.source.kind === "query" && isObj(d.source.rules) ? d.source.rules : {})) {
      if (!isObj(rule)) continue;
      const one = rules.has(name) ? bothLet(rules.get(name)!, rule as Rule) : (rule as Rule);
      if (!one) return { error: `${GRID_JSON}: datasets.${at} limits $${name} in another way than the dataset before. A filter has one limit in agentbook.` };
      rules.set(name, one);
    }
  }
  const setBy = (name: string) => panels.find((w) => w.type === "filter" && w.id === name);
  const vars: DashVar[] = [];
  const called = new Map<string, string>();
  for (const [name, rule] of rules) {
    if (name === "range") continue;
    const id = varName(name);
    const one = rule.items || rule;
    const wrong = ruleProblem(rule) || (pins(rule) ? null : "it limits nothing: give an enum, a pattern, or type number or boolean");
    if (wrong) return { error: `${GRID_JSON}: the rule of $${name}: ${wrong}.` };
    const w = setBy(name);
    const shown = isObj(w?.data) ? w.data : {};
    // A rule a value can be typed by; a list of values is the values. A filter panel offers no value its rule doesn't let.
    const byHand = listed(one) ? null : one;
    const values = byHand ? (Array.isArray(shown.values) ? shown.values : []).map(String).filter((x) => ruleAllowsText(one, x)) : listed(one)!.filter((x) => x !== null && x !== "" && ruleAllows(one, x)).map(String);
    if (!values.length && !byHand) return { error: `${GRID_JSON}: the rule of $${name} lets no value.` };
    // All of them, only where the package says so: a list that may be empty, null among the values, or, for one that's
    // typed, its panel's word for all.
    const all = rule.items ? !(Number(rule.minItems) >= 1) : byHand ? !!shown.all : one.enum?.includes(null) === true;
    const first = params[name] ?? null;
    const none = first === null || first === "" || (Array.isArray(first) && !first.length);
    if (none && !all && !values.length) return { error: `${GRID_JSON}: params.${name} gives no value to begin with, and the rule of $${name} needs one.` };
    const begins = none ? (all ? ALL : values[0]) : Array.isArray(first) ? first.map(String) : String(first);
    vars.push({ id, label: str(w?.title, 40) || labelOf(name), values, ...(byHand ? { rule: byHand } : {}), default: rule.items && !Array.isArray(begins) && begins !== ALL ? [begins] : begins, ...(rule.items ? { multi: true } : {}), ...(all ? {} : { all: false as const }) });
    called.set(name, id);
  }
  const asked: [string, unknown][] = [
    ...Object.entries(given).map(([id, d]): [string, unknown] => [`datasets.${id}`, isObj(d) && isObj(d.source) && d.source.kind === "query" ? d.source : null]),
    ...panels.flatMap((w): [string, unknown][] => [[`panels.${w.id}`, w.query], [`panels.${w.id}.markers`, w.markers]]),
  ];
  for (const [at, q] of asked) {
    const free = isObj(q) ? asksBy(q).find((name) => !called.has(name)) : null;
    if (free) return { error: `${GRID_JSON}: ${at} asks by $${free}, which no rule limits. Say what $${free} may be in source.rules of a dataset.` };
  }
  const renamed = (s: string) => s.replace(/\$(\{?)([A-Za-z_][A-Za-z0-9_]*)(\}?)/g, (was, a, name, b) => (called.has(name) && called.get(name) !== name ? `$${a}${called.get(name)}${b}` : was));
  const queryIn = (q: Obj): PanelQuery => {
    const out: Obj = {};
    for (const k of Object.keys(QUERY_FIELDS)) if (q[k] != null) out[k] = typeof q[k] === "string" && ["text", "formula", "compute"].includes(k) ? renamed(q[k] as string) : q[k];
    if (isObj(q.queries)) out.queries = Object.fromEntries(Object.entries(q.queries).map(([k, x]) => [k, typeof x === "string" ? renamed(x) : x]));
    return out as unknown as PanelQuery;
  };

  const datasets: Record<string, DashQuery> = {};
  // The ones that are a panel's own query, by name.
  const own = new Map<string, PanelQuery>();
  const answers = new Map<string, Frame[]>();
  for (const [name, d] of Object.entries(given)) {
    if (!isObj(d) || !isObj(d.source)) return { error: `${GRID_JSON}: datasets.${name} has no source.` };
    if (d.source.kind === "query") {
      const { kind: _, rules: __, ...q } = d.source;
      if (d.inline === true) own.set(name, queryIn(q));
      else datasets[dataName(name)] = { title: str(d.title, 120) || name, ...(d.description ? { description: str(d.description, 400) } : {}), query: queryIn(q) };
      continue;
    }
    const saved = isObj(d.saved) ? d.saved : null;
    const path = d.source.kind === "file" ? String(d.source.path || "") : saved ? String(saved.path || "") : "";
    const file = path ? read(path) : null;
    const frame = file == null ? null : frameIn(file, path, str(d.source.format, 10));
    if (frame) answers.set(name, [frame]);
  }

  // A dataset's query, where a panel asks one.
  const setOf = (name: unknown): PanelQuery | null => (typeof name !== "string" ? null : own.get(name) || (Object.hasOwn(datasets, dataName(name)) ? ({ dataset: dataName(name) } as PanelQuery) : null));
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
    if (type === "filter" && (called.has(id) || (id === "range" && Object.keys(datasets).length + own.size)) && !wanted.has(id)) continue;
    const { dataset, query, markers, ...rest } = w;
    const base = { ...rest, id };
    const marked = isObj(markers) ? { markers: setOf(markers.dataset) || queryIn(markers) } : {};
    if (isObj(query)) out.push({ ...without(base, ["data"]), query: setOf(query.dataset) || queryIn(query), ...marked });
    else if (typeof dataset !== "string") out.push(without(base, ["shape", "thresholds"]));
    else if (setOf(dataset) && isPanelType(type)) out.push({ ...without(base, ["data"]), query: setOf(dataset), ...marked });
    else {
      const frames = answers.get(dataset);
      const drawn = frames && isPanelType(type) ? dataOf(type, w, frames) : isObj(w.data) && Object.keys(w.data).length ? w.data : null;
      if (!drawn) notes.push(`"${name}" is empty: agentbook can't ask ${dataset}.`);
      out.push({ ...without(base, ["shape", "thresholds"]), data: drawn || (type === "html" ? { html: String((w.shape as Obj)?.html || "<p>No data.</p>") } : {}) });
    }
  }
  const range = relative(params.range) ? params.range : DEFAULT_RANGE;
  if (params.range != null && range !== params.range) notes.push(`Opens on ${rangeLabel(range).toLowerCase()}, not ${str(params.range, 60)}: agentbook has no fixed dates for a dashboard to open on.`);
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
// What a filter may be, as a package says it. `was`: its rule there before, whose values may be numbers.
function ruleOf(v: DashVar, was?: Rule): Rule {
  const all = v.all !== false;
  const one: Rule = v.rule && v.values.every((x) => ruleAllowsText(v.rule!, x)) ? v.rule : { enum: [...v.values.map((x) => typed(was, x)), ...(all && !v.multi ? [null] : [])], description: `one of ${v.values.join(", ")}`.slice(0, 200) };
  return v.multi ? { items: one, ...(all ? {} : { minItems: 1 }) } : one;
}
// A widget's data as it's kept, from what a package's panel said of it.
function dataAs(panel: Obj): unknown {
  try {
    return widgetFrom(panel as Parameters<typeof widgetFrom>[0]).data;
  } catch {
    return undefined;
  }
}
// A variable as its filter panel shows it: its values (60 at most: its rule has them all), and a word for all of them
// where the rule has no way to say so.
const shownAs = (v: DashVar): Obj => ({ ...(v.values.length ? { values: v.values.slice(0, 60) } : {}), ...(v.rule && !v.multi && v.all !== false ? { all: "All" } : {}) });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
// `was`: the dashboard.json it came with, for what's still as it was, and what it says that isn't known here: its other
// fields, and the panels and datasets there's no drawing here. `read`: a text file it came with.
export function gridOut(p: { title: string; dash?: PageDash | null; widgets: WidgetOut[] }, was: string | null = null, read: (path: string) => string | null = () => null): string {
  const old = parsed(was) || {};
  const oldPanels = (Array.isArray(old.panels) ? old.panels : []).filter(isObj);
  const oldData = isObj(old.datasets) ? old.datasets : {};
  const oldParams = isObj(old.params) ? old.params : {};
  const got = was ? gridFrom(was, read) : null;
  const came = got && !("error" in got) ? got : null;
  const vars = p.dash?.vars || [];
  const cameVar = (id: string) => came?.dash.vars.find((x) => x.id === id);
  const may = (v: DashVar) => [v.values, v.rule || null, !!v.multi, v.all !== false];
  const still = (v: DashVar): boolean => ((x) => !!x && same(may(x), may(v)))(cameVar(v.id));

  const datasets: Obj = {};
  // The rules of a query's filters: a dataset's own where nobody changed what the filter may be.
  const oldRule = (rules: unknown, id: string) => (isObj(rules) ? (Object.entries(rules).find(([k, r]) => varName(k) === id && isObj(r))?.[1] as Rule | undefined) : undefined);
  const before = (id: string) => Object.values(oldData).map((d) => oldRule(isObj(d) && isObj(d.source) ? d.source.rules : null, id)).find(Boolean);
  const ruled = (q: Obj, from: Obj): Obj => {
    const rules = Object.fromEntries(vars.filter((v) => varsIn(textsOf(q)).includes(v.id)).map((v) => [v.id, (still(v) && oldRule(from.rules, v.id)) || ruleOf(v, before(v.id))]));
    return { ...without(from, SOURCE_FIELDS), kind: "query", ...without(q, ["dataset"]), ...(Object.keys(rules).length ? { rules } : {}) };
  };
  const wasSet = (name: string): { had: Obj; from: Obj } => {
    const had = isObj(oldData[name]) ? (oldData[name] as Obj) : {};
    return { had: without(had, ["title", "description", "source", "inline"]), from: isObj(had.source) ? had.source : {} };
  };
  for (const [name, d] of Object.entries(p.dash?.datasets || {})) {
    const { had, from } = wasSet(name);
    datasets[name] = { ...had, title: d.title, ...(d.description ? { description: d.description } : {}), source: ruled(d.query as unknown as Obj, from) };
  }
  for (const [name, d] of Object.entries(oldData)) if (isObj(d) && isObj(d.source) && d.source.kind !== "query") datasets[name] = d;
  // A panel's own query as a dataset, when it names a filter: its name, or null.
  const ownSet = (query: PanelQuery | null | undefined, id: string, title: string): string | null => {
    const q = query as unknown as Obj | null;
    if (!q || q.dataset || !varsIn(textsOf(q)).some((n) => vars.some((v) => v.id === n))) return null;
    const base = dataName(id.replace(/[^A-Za-z0-9_-]/g, "_")).slice(0, 36);
    let name = base;
    for (let n = 2; Object.hasOwn(datasets, name); n++) name = `${base}_${n}`;
    const { had, from } = wasSet(name);
    datasets[name] = { ...had, title: title.slice(0, 120), inline: true, source: ruled(q, from) };
    return name;
  };

  const ids = new Set(p.widgets.map((w) => w.id));
  // The filter panels that became variables as it was brought in.
  const taken = oldPanels.filter((x) => came && x.type === "filter" && !ids.has(String(x.id)) && !came.panels.some((w) => w.id === x.id));
  const panels: Obj[] = vars
    .filter((v) => !ids.has(v.id) && !taken.some((x) => varName(String(x.id)) === v.id))
    .map((v) => ({ id: v.id, type: "filter", title: v.label, width: "full", data: shownAs(v) }));
  for (const w of p.widgets) {
    const had = oldPanels.find((x) => x.id === w.id && x.type === w.type) || {};
    const own = { ...without(had, PANEL_FIELDS), id: w.id, type: w.type, ...(w.title ? { title: w.title } : {}), ...(w.width ? { width: w.width } : {}), ...(w.stack ? { stack: w.stack } : {}) };
    if (!w.query) {
      // Drawn from a file or a saved answer, and as it was then: it's still that dataset's.
      const drawn = typeof had.dataset === "string" ? came?.panels.find((x) => x.id === w.id) : null;
      panels.push({ ...own, ...(drawn && same(dataAs(drawn), w.data) ? Object.fromEntries(Object.entries(had).filter(([k]) => ["data", "dataset", "shape", "thresholds", "markers"].includes(k))) : { data: w.data || {} }) });
      continue;
    }
    const title = w.title || w.id;
    const set = w.query.dataset || ownSet(w.query, w.id, title);
    const marks = w.markers ? ownSet(w.markers, `${w.id}_markers`, `${title}: markers`) : null;
    panels.push({ ...own, ...(set ? { dataset: set } : { query: w.query }), ...(w.shape && Object.keys(w.shape).length ? { shape: w.shape } : {}), ...(w.thresholds ? { thresholds: w.thresholds } : {}), ...(w.markers ? { markers: { ...w.markers, ...(marks ? { dataset: marks } : {}) } } : {}) });
  }
  // One agentbook has no widget for, or has as a variable, goes back after the one it was after.
  for (const [i, x] of oldPanels.entries()) {
    let back: Obj | null = Object.hasOwn(WIDGETS, String(x.type)) ? null : x;
    if (taken.includes(x)) {
      const v = vars.find((y) => y.id === varName(String(x.id)));
      if (v) back = { ...x, id: v.id, ...(v.label === (str(x.title, 40) || labelOf(String(x.id))) ? {} : { title: v.label }), ...(still(v) ? {} : { data: { ...without(isObj(x.data) ? x.data : {}, ["values", "all"]), ...shownAs(v) } }) };
      else if (x.id === "range") back = x;
    }
    if (!back) continue;
    const after = oldPanels.slice(0, i).reverse().find((y) => panels.some((w) => w.id === y.id));
    panels.splice(after ? panels.findIndex((w) => w.id === after.id) + 1 : 0, 0, back);
  }

  const oldParam = (id: string) => Object.keys(oldParams).find((k) => k !== "range" && varName(k) === id);
  const first = (v: DashVar): unknown => {
    const key = oldParam(v.id);
    if (key && still(v) && same(cameVar(v.id)!.default, v.default)) return oldParams[key];
    if (v.default === ALL || (Array.isArray(v.default) && v.default.includes(ALL))) return v.multi ? [] : null;
    const r = v.values.length ? before(v.id) : v.rule;
    return Array.isArray(v.default) ? v.default.map((x) => typed(r, x)) : typed(r, v.default);
  };
  const params = {
    ...(p.dash ? { range: came && oldParams.range != null && came.dash.range === p.dash.range ? oldParams.range : p.dash.range } : {}),
    ...Object.fromEntries(vars.map((v) => [v.id, first(v)])),
    // The ones no query asks by.
    ...Object.fromEntries(Object.entries(oldParams).filter(([k]) => k !== "range" && !cameVar(varName(k)) && !vars.some((v) => v.id === varName(k)))),
  };
  return `${JSON.stringify({ ...without(old, ["title", "layout", "params", "datasets", "panels"]), title: p.title, layout: "grid", params, datasets, panels }, null, 2)}\n`;
}
