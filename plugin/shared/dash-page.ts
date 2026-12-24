// A dashboard with a layout of its own (design/unified-artifacts.md, "Dashboard"): a page in HTML, whose scripts draw
// named datasets. It's kept as an app is, as files, one of which (dashboard.json) says where its numbers come from and
// its filters, so its versions, its source and its download are an app's. The other kind, a grid of panels, is
// dashboards.ts's.
//
//   { "params": { "env": "prod" },
//     "datasets": { "signups": { "title": "Signups by day", "source": { "kind": "query", "source": "datadog", "lang": "metrics",
//       "text": "sum:signups{env:$env}", "rules": { "env": { "enum": ["prod", "staging"] } } } } } }
//
// A dataset's source is one of:
// - query: what a panel asks (dashboards.ts), in its source's language, asked through the dashboard's owner's connectors
//   for whoever's looking. Its $names are the dashboard's params, each with a rule (filter-rules.ts).
// - widget: the saved data of one widget on another dashboard, subject to that dashboard's permissions on each read.
// - file: one of the dashboard's files (a CSV, JSON or text).
// - store: rows kept on the dashboard (app-rows.ts), a collection or one row.
// - call: a claude.ai connector's call, as a dashboard brought from there has it. agentbook can't make it, so it shows
//   the answer saved when it was brought in (`saved`), with that date, until someone gives it a query.
//
// Plain values, no Node here: agentbook-cli, the server and the frame read it alike.

import { DEFAULT_RANGE, panelQueryFrom, relative, varsIn } from "./dashboards.ts";
import type { Frame } from "./dashboards.ts";
import { paramFrom, pins, ruleAllows, ruleProblem } from "./filter-rules.ts";
import type { Params, ParamValue, Rule } from "./filter-rules.ts";
import type { PanelQuery, TableCell } from "./types.ts";

export const DASH_JSON = "dashboard.json";
export const DATASETS_MAX = 60;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

export type Rules = Record<string, Rule>;
export type DatasetSource =
  | ({ kind: "query"; rules?: Rules } & PanelQuery)
  | { kind: "widget"; page: string; widget: string }
  | { kind: "file"; path: string; name?: string; format: "csv" | "tsv" | "json" | "text" }
  | { kind: "store"; path: string }
  | { kind: "call"; connector: string; tool: string; args: Record<string, unknown>; rules?: Rules };
export interface Dataset {
  title: string;
  description?: string;
  link?: string;
  source: DatasetSource;
  // The answer a call gave when it was brought here: a file of the dashboard's, and when. `as` "rows" when it's rows
  // already ({ rows, columns?, meta? }) rather than the tool's answer, which the page's loader reads.
  saved?: { path: string; at?: string; as?: "answer" | "rows" };
  // When a file was last written, and whether it's meant to stay as it is.
  updated?: { at?: string; by?: string };
  fixed?: boolean;
  langs?: Record<string, string>;
}
export interface DashSays {
  title?: string;
  lang?: string;
  // Each filter's value to begin with. One called `range` ("7d", or two dates: "2026-01-01/2026-02-01") is the time its
  // queries ask for.
  params: Params;
  datasets: Record<string, Dataset>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

// Whether a `range` is one: "7d", or two dates with a / between.
export const rangeParam = (v: unknown): { range?: string; from?: string; to?: string } | null => {
  if (relative(v)) return { range: v };
  const m = typeof v === "string" ? v.match(/^([\dTZ:.+-]+)\/([\dTZ:.+-]+)$/) : null;
  return m && Number.isFinite(Date.parse(m[1])) && Number.isFinite(Date.parse(m[2])) ? { from: m[1], to: m[2] } : null;
};

/* ---------- what dashboard.json says ---------- */

function datasetFrom(id: string, v: unknown, params: Params): Dataset | string {
  if (!ID.test(id)) return `"${id}" can't be a dataset's name: letters, digits, _ and -`;
  if (!isObj(v) || !isObj(v.source)) return `datasets.${id} is { title, source }`;
  const s = v.source;
  const at = `datasets.${id}`;
  const out: Dataset = { title: text(v.title, 120) || id, source: null as unknown as DatasetSource };
  if (v.description) out.description = text(v.description, 600);
  if (typeof v.link === "string" && /^https:\/\//.test(v.link)) out.link = v.link.slice(0, 2000);
  if (v.fixed === true) out.fixed = true;
  if (isObj(v.langs)) out.langs = Object.fromEntries(Object.entries(v.langs).map(([k, x]) => [k, text(x, 30)]));
  if (isObj(v.updated)) out.updated = { at: text(v.updated.at, 40), by: text(v.updated.by, 80) };
  let rules: Rules | undefined;
  if (s.rules !== undefined) {
    if (!isObj(s.rules)) return `${at}.source.rules is an object: { <filter>: <rule> }`;
    for (const [k, r] of Object.entries(s.rules)) {
      const wrong = NAME.test(k) ? ruleProblem(r) : "that can't be a filter's name";
      if (wrong) return `${at}.source.rules.${k}: ${wrong}`;
    }
    rules = s.rules as Rules;
  }
  if (s.kind === "query") {
    const errors: string[] = [];
    const q = panelQueryFrom(s, `${at}.source`, errors);
    if (!q) return errors[0] || `${at}.source needs its source and text`;
    const used = [...new Set([...varsIn(q.text), ...Object.values(q.queries || {}).flatMap(varsIn), ...varsIn(q.formula)])].filter((n) => !["from", "to", "interval"].includes(n));
    for (const n of used) {
      const r = rules?.[n];
      if (!r || !pins(r)) return `${at}: its query uses $${n}, so source.rules.${n} says what it may be: { enum: [...] }, { pattern }, or { type: "number", minimum, maximum }`;
      if (!(n in params)) return `${at}: its query uses $${n}, so params.${n} gives the value it begins with`;
      if (!ruleAllows(r, params[n])) return `params.${n} begins as ${JSON.stringify(params[n])}, which ${at}'s rule for it doesn't allow`;
    }
    out.source = { kind: "query", ...q, ...(rules ? { rules } : {}) };
  } else if (s.kind === "widget") {
    if (typeof s.page !== "string" || !ID.test(s.page) || typeof s.widget !== "string" || !s.widget.trim() || s.widget.length > 60) return `${at}.source needs a page id and a widget id`;
    out.source = { kind: "widget", page: s.page, widget: s.widget.trim() };
  } else if (s.kind === "file") {
    const path = text(s.path, 400);
    if (!path) return `${at}.source.path names one of the dashboard's files`;
    const ext = path.split(".").pop()!.toLowerCase();
    const format = text(s.format, 10) || (["csv", "tsv", "json"].includes(ext) ? ext : "text");
    if (!["csv", "tsv", "json", "text"].includes(format)) return `${at}.source.format is csv, tsv, json or text`;
    out.source = { kind: "file", path, format: format as "csv", ...(s.name ? { name: text(s.name, 200) } : {}) };
  } else if (s.kind === "store") {
    const path = text(s.path, 1000);
    if (!/^[\w.~:@+-]+(\/[\w.~:@+-]+)*$/.test(path)) return `${at}.source.path is a collection's path, like notes, or a row's`;
    out.source = { kind: "store", path };
  } else if (s.kind === "call") {
    if (!s.connector || !s.tool) return `${at}.source is a claude.ai call: { kind: "call", connector, tool, args }`;
    out.source = { kind: "call", connector: text(s.connector, 120), tool: text(s.tool, 200), args: isObj(s.args) ? s.args : {}, ...(rules ? { rules } : {}) };
    if (isObj(v.saved) && v.saved.path) out.saved = { path: text(v.saved.path, 400), ...(v.saved.at ? { at: text(v.saved.at, 40) } : {}), ...(v.saved.as === "rows" ? { as: "rows" as const } : {}) };
  } else return `${at}.source.kind is query, widget, file, store or call`;
  return out;
}

// What a dashboard.json says, or what's wrong with it.
export function dashSays(json: string): DashSays | { error: string } {
  const no = (why: string) => ({ error: `${DASH_JSON}: ${why}.` });
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch (e) {
    return no(`it isn't JSON (${(e as Error).message})`);
  }
  if (!isObj(v) || !isObj(v.datasets)) return no('it says { "datasets": { "<name>": { "title", "source" } }, "params": { … } }');
  const params: Params = {};
  if (v.params !== undefined && !isObj(v.params)) return no("params is an object: each filter's value to begin with");
  for (const [k, x] of Object.entries(isObj(v.params) ? v.params : {})) {
    const p = paramFrom(x);
    if (!NAME.test(k) || p === undefined) return no(`params.${k} is a line of text, a number, true or false, null, or a list of those`);
    params[k] = p;
  }
  const given = Object.entries(v.datasets);
  // Queries are asked for it; a page without any may have a filter of that name for something else.
  if (params.range != null && !rangeParam(params.range) && given.some(([, d]) => isObj(d) && isObj(d.source) && d.source.kind === "query")) return no('params.range is a time range: "7d", or two dates with a / between');
  if (given.length > DATASETS_MAX) return no(`at most ${DATASETS_MAX} datasets`);
  const datasets: Record<string, Dataset> = {};
  for (const [id, d] of given) {
    const got = datasetFrom(id, d, params);
    if (typeof got === "string") return no(got);
    datasets[id] = got;
  }
  return { ...(v.title ? { title: text(v.title, 120) } : {}), ...(v.lang ? { lang: text(v.lang, 20) } : {}), params, datasets };
}
// What's wrong with a dashboard's files as a write has them, or null: its dashboard.json, its page, and the files its
// datasets name.
export function dashPageProblem(json: string, paths: string[]): string | null {
  const s = dashSays(json);
  if ("error" in s) return s.error;
  if (!paths.includes("index.html")) return `A dashboard has an index.html, its page, beside its ${DASH_JSON}.`;
  for (const [id, d] of Object.entries(s.datasets)) {
    const path = d.source.kind === "file" ? d.source.path : d.saved?.path;
    if (path && !paths.includes(path)) return `${DASH_JSON}: datasets.${id} names ${path}, which isn't in its files.`;
  }
  return null;
}

/* ---------- asking one ---------- */

// The filters a dataset's query uses, as its page asks with them: it's asked again when one of them changes.
export const filtersOf = (d: Dataset, params: Params): Params =>
  d.source.kind !== "query" ? {} : Object.fromEntries([...Object.keys(d.source.rules || {}), "range"].map((n) => [n, params[n] ?? null]));

// What a query dataset is asked for a page's filters: its variables' values as a connector takes them ("*" for a filter
// that's empty), and its range. Throws with what's wrong: a filter its rule doesn't allow.
export function datasetAsk(says: DashSays, id: string, given: Record<string, unknown> = {}): { query: PanelQuery; vars: Record<string, string | string[]>; view: { range?: string; from?: string; to?: string } } {
  const d = Object.hasOwn(says.datasets, id) ? says.datasets[id] : null;
  if (d?.source.kind !== "query") throw new Error(`It has no query called "${id}".`);
  const { kind: _, rules = {}, ...query } = d.source;
  const value = (n: string): ParamValue => {
    const v = Object.hasOwn(given, n) ? paramFrom(given[n]) : undefined;
    return v === undefined ? (says.params[n] ?? null) : v;
  };
  const vars: Record<string, string | string[]> = {};
  for (const [n, rule] of Object.entries(rules)) {
    const v = value(n);
    if (!ruleAllows(rule, v)) throw new Error(`"${Array.isArray(v) ? v.join(", ") : (v ?? "")}" isn't allowed for ${n}${rule.description ? ` (${rule.description})` : ""}.`);
    vars[n] = v === null || v === "" || (Array.isArray(v) && !v.length) ? "*" : Array.isArray(v) ? v.map(String) : String(v);
  }
  return { query, vars, view: rangeParam(value("range")) || { range: DEFAULT_RANGE } };
}

export { rowsFrom } from "./dashboards.ts";
export type { Row } from "./dashboards.ts";
