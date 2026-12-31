// A dashboard as the file its editor changes (@open-relics/react's, DashEdit.tsx), and what was changed in there, as a
// write of the page takes it (/api/pages/:id/write). Nothing of React or the browser in here (test/dash-files.ts).
//
// What a panel asks (its query, its dataset, its markers) is in the file so that its editor can say it, and never comes
// back from there: a panel keeps its own, and one that was copied has those of the one it's like (`copy`).
import { SHAPES } from "../../../plugin/shared/dashboards.ts";
import { MERMAID_MAX, mermaidOf } from "../../../plugin/shared/mermaid.ts";
import type { DashQuery, PageDash, PanelQuery, Widget, WidgetData } from "../../../plugin/shared/types.ts";
import { chartSeriesMax, WIDGET_MAX, WIDGETS } from "../../../plugin/shared/widgets.ts";
import type { Field } from "../../../plugin/shared/widgets.ts";

export const DASH_FILE = "dashboard.json";
// A widget while its page is edited. `copy`: it's new, and asks what the panel of that id does.
export type EditWidget = Widget & { copy?: string };
// A write of the page, as far as its widgets go.
export interface WidgetChanges {
  widgets: Record<string, unknown>[];
  remove: string[];
  order?: string[];
}
// What can't be changed here, or not to that: its message says so to whoever tried.
export class NotByHand extends Error {}

type Obj = Record<string, unknown>;
interface Panel {
  id: string;
  type: Widget["type"];
  title?: string;
  width?: string;
  stack?: string;
  data?: WidgetData;
  shape?: Widget["shape"];
  thresholds?: Widget["thresholds"];
  dataset?: string;
  query?: unknown;
  markers?: unknown;
}
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
// The same JSON, whatever the order of its fields. One that's undefined isn't there.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
}

// A query's words: of several that a formula puts together, each by its name.
export const queryText = (q: PanelQuery | undefined): string => (q?.queries ? `${Object.entries(q.queries).map(([k, t]) => `${k} = ${t}`).join("\n")}${q.formula ? `\n${q.formula}` : ""}` : q?.text || "");
const said = ({ dataset: _, ...q }: PanelQuery) => ({ ...q, text: queryText(q) });

function panelOf(w: Widget, datasets: Record<string, DashQuery> = {}): Panel {
  const at = { id: w.id, type: w.type, title: w.title || undefined, width: w.width || "half", stack: w.stack || undefined };
  if (!w.query) return { ...at, data: w.data || {} };
  const named = w.query.dataset && Object.hasOwn(datasets, w.query.dataset) ? w.query.dataset : undefined;
  return { ...at, ...(named ? { dataset: named } : { query: said(w.query) }), ...(w.markers ? { markers: said(w.markers) } : {}), shape: w.shape || {}, thresholds: w.thresholds };
}
// The widgets as a dashboard's file. The page's title, icon and description have fields of their own.
export function filesOf(widgets: readonly Widget[], dash?: PageDash | null): Record<string, string> {
  const datasets = Object.fromEntries(Object.entries(dash?.datasets || {}).map(([id, d]) => [id, { title: d.title, ...(d.description ? { description: d.description } : {}), source: { kind: "query", ...said(d.query) } }]));
  return { [DASH_FILE]: JSON.stringify({ datasets, panels: widgets.map((w) => panelOf(w, dash?.datasets)) }) };
}

// The server cuts off what's longer than it keeps, and leaves out what it doesn't know (plugin/shared/widgets.ts). In here
// that isn't taken in the first place, so nothing that somebody typed is gone once it's saved.
type Fields = { t: "obj"; fields: Record<string, Field>; more?: boolean };
const TEXTS: Record<string, string> = { x: "A label", label: "A label", name: "A name", title: "A title", text: "A line", columns: "A column's name", values: "A choice", all: "A choice", x_unit: "A unit" };
const LISTS: Record<string, string> = { series: "series", x: "labels", values: "values", points: "points", markers: "markers", rows: "rows", items: "lines", nodes: "boxes", edges: "arrows", boxes: "boxes", parts: "parts", flows: "flows", spans: "rows" };
function fits(f: Field | Fields, v: unknown, name: string, type: string): void {
  if ("max" in f && f.max && typeof v === "string" && v.length > f.max) throw new NotByHand(`${TEXTS[name] || "This text"} can have ${f.max} characters at most.`);
  if (f.t === "list" && Array.isArray(v)) {
    if (f.max && v.length > f.max) throw new NotByHand(`A panel can have ${f.max} ${name === "items" && type === "options" ? type : LISTS[name] || "of them"} at most.`);
    for (const x of v) fits(f.of, x, name, type);
  }
  if (f.t !== "obj" || !isObj(v)) return;
  for (const [key, x] of Object.entries(v)) {
    if (Object.hasOwn(f.fields, key)) fits(f.fields[key], x, key, type);
    else if (!f.more) throw new NotByHand(`“${key}” can't be kept: this kind of panel has no such field.`);
  }
}
function allFits(p: Panel): void {
  const { match: _, per, ...data } = (p.data || {}) as Obj;
  const kind = WIDGETS[p.type];
  if (!kind || p.type === "tasks") return;
  if (p.type === "chart" && Array.isArray(data.series) && data.series.length > chartSeriesMax(data.kind)) throw new NotByHand(`A panel can have ${chartSeriesMax(data.kind)} series at most.`);
  // The page is narrowed by one value of a filter, picked from a row (WFilter in widgets.tsx).
  if (p.type === "filter" && data.multiple) throw new NotByHand("A filter here takes one value at a time.");
  if (p.type === "filter" && data.kind === "search") throw new NotByHand("A filter here has choices. Words can't be typed in one.");
  const all: Fields = { t: "obj", fields: kind.fields };
  fits(all, data, "", p.type);
  for (const vals of Object.values(isObj(per) ? per : {})) for (const one of Object.values(isObj(vals) ? vals : {})) fits(all, one, "", p.type);
  if (typeof data.mermaid === "string" && data.mermaid.trim().length > MERMAID_MAX) throw new NotByHand(`A diagram can have ${MERMAID_MAX} characters at most.`);
  if (JSON.stringify(p.data).length > WIDGET_MAX) throw new NotByHand(`A panel can have ${WIDGET_MAX / 1024} KB at most.`);
}

// How a panel that asks for its numbers shows them (plugin/shared/dashboards.ts): not in every way that others can.
function shapeFits({ type, shape }: Panel): void {
  const takes = SHAPES[type] || {};
  for (const [key, v] of Object.entries(shape || {})) {
    if (type === "chart" && ((key === "kind" && !takes.kind.of?.includes(v as string)) || !takes[key])) throw new NotByHand("A chart that asks for its numbers can be lines, an area, bars or stacked bars.");
    if (!takes[key]) throw new NotByHand(`“${key}” can't be kept: this kind of panel has no such field.`);
  }
}

const asks = (p: Panel) => [p.dataset, p.query, p.markers];
// The widgets that a file says, each with what the file doesn't have from the one it was (`was`: the page's as Edit
// opened them). It throws for one that would ask something else than it did.
export function widgetsOf(files: Record<string, string>, was: readonly Widget[], dash?: PageDash | null): EditWidget[] {
  const { panels } = JSON.parse(files[DASH_FILE]) as { panels: Panel[] };
  return panels.map((p): EditWidget => {
    const own = was.find((w) => w.id === p.id);
    const at = { id: p.id, type: p.type, title: p.title || "", width: (p.width || (p.type === "metric" ? "quarter" : "half")) as Widget["width"], stack: p.stack || null };
    const now = { v: 0, at: "", by: {} as Widget["by"] };
    if (!own?.query && asks(p).every((x) => x === undefined)) {
      if (own?.type !== p.type || !same(own.data, p.data)) allFits(p);
      return { ...(own || now), ...at, data: p.data || {} };
    }
    const like = own || was.find((w) => w.query && w.type === p.type && same(asks(panelOf(w, dash?.datasets)), asks(p)));
    if (!like?.query || like.type !== p.type || !same(asks(panelOf(like, dash?.datasets)), asks(p))) throw new NotByHand(`Ask an agent to change what ${p.title ? `“${p.title}”` : "a panel"} asks.`);
    if (!same(like.shape || {}, p.shape || {})) shapeFits(p);
    const { thresholds: _, ...rest } = like;
    return { ...(own ? rest : { ...rest, ...now, copy: like.id }), ...at, data: {}, shape: p.shape || {}, ...(p.thresholds ? { thresholds: p.thresholds } : {}) };
  });
}

// What a widget needs and hasn't got is empty for now, which null says to the server (plugin/shared/widgets.ts), at any
// depth: a list's line without words, a link without an address.
function filled(f: Field | { t: "obj"; fields: Record<string, Field> }, v: unknown): unknown {
  if (f.t === "list") return Array.isArray(v) ? v.map((x) => filled(f.of, x)) : v;
  if (f.t === "url") return typeof v === "string" && ["https://", "http://"].some((begins) => begins.startsWith(v.trim().toLowerCase())) ? null : v;
  if (f.t !== "obj" || !isObj(v)) return v;
  const out: Obj = { ...v };
  for (const [name, sub] of Object.entries(f.fields)) {
    if (out[name] !== undefined) out[name] = filled(sub, out[name]);
    else if (typeof sub.need === "function" ? sub.need(v) : sub.need) out[name] = null;
  }
  return out;
}
function written(w: EditWidget, was: Widget | undefined): Obj {
  const at = { id: w.id, type: w.type, title: w.title, width: w.width, stack: w.stack || null };
  if (w.query) return { ...at, ...(w.copy ? { copy: w.copy } : {}), shape: w.shape || {}, thresholds: w.thresholds && Object.keys(w.thresholds).length ? w.thresholds : null };
  // The server puts what it's given over what's there, field by field: null is one that was taken out.
  const gone = was?.type === w.type ? Object.keys(was.data || {}).filter((k) => (w.data as Obj)[k] === undefined) : [];
  // One that's to be written in Mermaid, with nothing written yet, is a diagram without boxes so far.
  const has = typeof w.data.mermaid === "string" && !w.data.mermaid.trim() ? { ...w.data, mermaid: null, nodes: null } : w.data;
  const data = { ...(filled({ t: "obj", fields: WIDGETS[w.type]?.fields || {} }, has) as Obj), ...Object.fromEntries(gone.map((k) => [k, null])) };
  return { ...at, data: w.type === "tasks" ? {} : data };
}
// What isn't finished in what was changed, as the person is told when they save. "" for nothing.
export function unfinished({ widgets }: WidgetChanges): string {
  for (const { title, data } of widgets as { title?: string; data?: WidgetData }[]) if (data?.mermaid && mermaidOf(data.mermaid).error) return `${title ? `“${title}”` : "A diagram"} has to start with the kind of diagram, such as flowchart LR.`;
  return "";
}
// What was changed since Edit: the widgets that are others or new, whole; those taken out; and their order, when that's
// another. Null for nothing.
export function changesOf(widgets: readonly EditWidget[], was: readonly Widget[]): WidgetChanges | null {
  const now = new Set(widgets.map((w) => w.id));
  const before = new Map(was.map((w) => [w.id, w]));
  const changed = widgets.filter((w) => !before.has(w.id) || !same(panelOf(w), panelOf(before.get(w.id)!)));
  const remove = was.filter((w) => !now.has(w.id)).map((w) => w.id);
  const order = widgets.map((w) => w.id);
  const moved = order.join("\n") !== was.filter((w) => now.has(w.id)).map((w) => w.id).join("\n");
  if (!changed.length && !remove.length && !moved) return null;
  return { widgets: changed.map((w) => written(w, before.get(w.id))), remove, ...(moved ? { order } : {}) };
}
