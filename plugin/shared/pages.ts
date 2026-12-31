// Pages: a page of widgets that agents (and people) keep up to date: a reliability dashboard, a product
// exploration, a blog post draft. A page lives on the machine where it was made, like a post, and is its
// owner's (the machine's). Its owner and its contributors see it, and
// only the people who keep it change it: its owner and the contributors whose role is to edit (roles.ts: the others
// comment on it, or only see it), each by hand or with any agent of theirs.
//
// Every change is a version, with who made it (an agent in one of its posts, or a person by hand), what it
// changed widget by widget, and a copy of the page as it then was. Restoring an older version saves it as a
// new one, so nothing is ever lost. A write that changes nothing makes no version.
//
// The store applies the ops (page.create, page.write, page.restore, page.visibility, page.contributor,
// page.archive) with applyPage(); routes check and shape what goes into them with the helpers here.

import { openIn, replyIn, resolveIn, startComment, threadOf } from "./comments.ts";
import type { Said, SaidNew, TalksTo } from "./comments.ts";
import { madeBy, setAgentOn } from "./agents-on.ts";
import type { AgentSet } from "./agents-on.ts";
import { roleKept, roleOf } from "./roles.ts";
import type { Role } from "./roles.ts";
import { levelOf, storedLevel } from "./visibility.ts";
import { pictureField } from "./picture-field.ts";
import { routinesOfPage } from "./routines.ts";
import { BODY_MAX, plural, titled } from "./text.ts";
import { statesOf, withState } from "./live-state.ts";
import { WIDGET_MAX, WIDGETS, WIDTHS, cleanData, noteLines } from "./widgets.ts";
import { isPanel, panelFrom, rangeLabel } from "./dashboards.ts";
import { mb } from "./artifacts.ts";
import type { ArtifactFiles, By, Iso, Launch, NoteComment, Page, PagePost, PageChange, PageRowChange, PageColor, PageContributor, PageDash, PageRows, PageSnapshot, PageVersion, PanelQuery, PublicCopy, State, Widget, WidgetData, WidgetType, WidgetWidth } from "./types.ts";

// A widget as an agent or a person gives it (JSON), before widgetFrom checks it.
export interface WidgetGiven {
  id?: unknown;
  type?: string;
  title?: unknown;
  width?: string;
  stack?: unknown;
  data?: { check?: unknown; items?: unknown; [field: string]: unknown };
  [field: string]: unknown;
}
// A widget as a write gives it to the store: checked (widgetFrom), and a panel's query with it (dashboards.ts). Its
// version, when and who are the page's to set (addVersion).
export type WidgetWritten = Omit<Widget, "v" | "at" | "by"> & Partial<Pick<Widget, "v" | "at" | "by">>;
// A page's title, icon, description, widgets and a dashboard's variables, as changesBetween compares them.
export type PageShape = Partial<Omit<PageSnapshot, "widgets">> & { widgets: WidgetWritten[] };
// A widget, or what describe() needs of one.
type WidgetLike = Pick<Widget, "type"> & Partial<Omit<WidgetWritten, "type">>;
// What a write changes (page.write), or what a write would (writeChanges).
export interface PageWrite {
  widgets?: WidgetWritten[];
  remove?: string[];
  order?: string[];
  title?: string;
  emoji?: string;
  about?: string;
  dash?: PageDash;
  // An artifact's files, all of them: the ones a write leaves out are gone.
  files?: ArtifactFiles;
  // A Sheet's rows, where a write of its files makes them others (server/api/sheets.ts), as they're kept.
  rows?: PageRows;
}
// The ops applyPage applies (above).
export type PageOp =
  | { t: "page.create"; pid: string; machine?: string | null; home?: string | null; title: string; emoji?: string; color?: PageColor | null; about?: string; visibility?: unknown; by: By; owner?: string | null; contributors?: PageContributor[]; kind?: string; dash?: PageDash; files?: ArtifactFiles; rows?: PageRows; from?: string; widgets?: WidgetWritten[]; summary?: string; hand?: boolean }
  | (PageWrite & { t: "page.write"; pid: string; by: By; summary?: string; hand?: boolean; quiet?: boolean })
  // `rows`: put back with it, as they're kept now (server/api/app-history.ts).
  | { t: "page.restore"; pid: string; v: number; by: By; rows?: PageRows }
  // An app's rows as they are now; `changed`, how many were since the last time. `files`: its files, where they say what
  // its rows do (a Sheet's sheet.json).
  | { t: "page.rows"; pid: string; rows: PageRows; changed: number; by: By; files?: ArtifactFiles }
  // What a reader set in one of its html widgets (live-state.ts), by its id; null: nothing.
  | { t: "page.state"; pid: string; wid: string; value: unknown; by?: string | null }
  | { t: "page.visibility"; pid: string; visibility?: unknown; show_work?: unknown }
  | { t: "page.color"; pid: string; color?: unknown }
  // Its picture, or none (null): its emoji again.
  | { t: "page.picture"; pid: string; picture?: unknown }
  // Its public copy (server/api/public-site.ts), or none (null).
  | { t: "page.site"; pid: string; site: PublicCopy | null }
  // A person put on it (`who.user`), or what they may do with it changed (`role`; none: as it was, and to edit for
  // someone new), or taken off; `who.agent`: an agent listed from before contributors were people, taken off.
  | { t: "page.contributor"; pid: string; who?: { agent?: string; user?: string } | null; role?: Role; remove?: boolean; by?: string | null }
  // The agents on it: put on, given another role or taken off.
  | { t: "page.agents"; pid: string; set: AgentSet[] }
  | { t: "page.archive"; pid: string; archived?: unknown }
  // What's said on it, by the people who keep it and their agents (comments.ts).
  | ({ t: "page.comment"; pid: string } & SaidNew)
  | ({ t: "page.reply"; pid: string; cid: string } & Said)
  | { t: "page.resolve"; pid: string; cid: string; resolved?: boolean; by: By }
  | ({ t: "page.thread"; pid: string; cid: string } & TalksTo)
  | { t: "page.post"; pid?: string | null; post: string; was?: string | null; by?: By | null }
  | { t: "page.told"; pid?: undefined; post: string };
export interface TaskItem {
  id: string | null;
  text: string;
  note: string;
  for: string | null;
  done: boolean | null;
}

export const COLORS: PageColor[] = ["purple", "teal", "red", "amber", "blue", "pink", "green", "gray"];
export const VERSIONS_KEPT = 300; // per page; older ones go
export const PAGE_WIDGETS = 60; // saved widgets and connector panels combined

const str = (v: unknown, max?: number): string => (v == null ? "" : String(v).slice(0, max));

/* ---------- widgets ---------- */

// A checklist on a page is the person's tasks, not a list of its own: a "tasks" widget shows the tasks on the
// page, from their Tasks list, and what an agent writes in it (`items`) becomes tasks there (server.ts). A list
// written as a checklist (`check`) is one too, and so is a tasks widget written again as a list. The widget itself
// keeps no items.
const isChecklist = (input: WidgetGiven, prev: WidgetLike | null): boolean => (input.type || prev?.type) === "list" && (prev?.type === "tasks" || !!(input.data?.check ?? (prev?.type === "list" ? prev.data?.check : false)));
export const widgetType = (input: WidgetGiven, prev: WidgetLike | null = null): string => (isChecklist(input, prev) ? "tasks" : input.type || prev?.type);
// The tasks a write puts on a page, as given in a tasks widget (or a checklist): { id?, text, note?, for?, done? }.
// `sub`, a list item's line under it, is its note. `text` is its title and `note` its body, as titled() makes them.
export function taskItems(input: WidgetGiven | null | undefined): TaskItem[] {
  const items: unknown[] = Array.isArray(input?.data?.items) ? input.data.items : [];
  return items
    .slice(0, WIDGETS.tasks.fields.items.max)
    .map((it): Record<string, unknown> => (typeof it === "string" ? { text: it } : it && typeof it === "object" ? (it as Record<string, unknown>) : {}))
    .map((it) => ({ id: it.id ? str(it.id, 100) : null, ...titled(str(it.text, BODY_MAX), str(it.note ?? it.body ?? it.sub, BODY_MAX)), for: it.for ? str(it.for, 200).trim() : null, done: typeof it.done === "boolean" ? it.done : null }))
    .filter((it) => it.text || it.id);
}

// A filter: the values you pick from to narrow the page (each service, say), and what "all of them" is called.
// What you pick is yours, in the page's address; the widgets that follow it narrow to it (see followed). A time
// filter's values are periods that count back from when you look: "24h", "7d", "30d", "2w".
// A period as dates, counting back from now: "24h" from this hour, "7d" from the start of the day six days ago.
export function periodRange(v: unknown, now = Date.now()): { from: Iso; to: Iso } | null {
  const m = String(v).match(/^(\d+)([hdw])$/);
  if (!m) return null;
  let from = now - Number(m[1]) * 3600e3;
  if (m[2] !== "h") {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (Number(m[1]) * (m[2] === "w" ? 7 : 1) - 1));
    from = d.getTime();
  }
  return { from: new Date(from).toISOString(), to: new Date(now).toISOString() };
}
// The filters picked on a page, as a live routine gets them: values, and a time filter's period as dates.
// `picked`: by filter id, the value picked (JSON).
export function filterInputs(p: Pick<Page, "widgets">, picked: unknown): { filters: Record<string, string>; ranges: Record<string, { from: Iso; to: Iso }> } {
  const filters: Record<string, string> = Object.fromEntries(Object.entries(picked && typeof picked === "object" ? picked : {}).filter((e): e is [string, string] => /^[\w-]{1,40}$/.test(e[0]) && typeof e[1] === "string" && !!e[1]).slice(0, 8).map(([k, v]) => [k, v.slice(0, 80)]));
  const ranges = Object.fromEntries(Object.entries(filters).filter(([id]) => (p.widgets || []).some((w) => w.id === id && w.type === "filter" && w.data?.kind === "time")).map(([id, v]) => [id, periodRange(v)] as const).filter(([, r]) => r));
  return { filters, ranges };
}
// How a widget follows the page's filters, by the filter's id: `match` says where in it the picked value is (a
// table's column, "series" for a chart's lines, a list item's field), and `per` what it shows for each value, over
// its data (a number for one service). Each `per` is checked like the widget's own data.
const FILTER_ID = /^[\w-]{1,40}$/;
const pairs = (o: unknown, keep = (k: string) => FILTER_ID.test(k), n = 8): [string, unknown][] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).filter(([k]) => keep(k)).slice(0, n) : []);
// `d`: the widget's data with what it was given for `match` and `per`; `norm` checks what it shows for one value.
function followed(d: Omit<WidgetData, "match" | "per"> & { match?: unknown; per?: unknown }, norm: (d: WidgetData, at: string) => WidgetData): WidgetData {
  const { match, per, ...base } = d;
  if (match == null && per == null) return base;
  const out: WidgetData = { ...base };
  const m = pairs(match).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1].trim());
  if (m.length) out.match = Object.fromEntries(m.map(([k, v]) => [k, str(v, 80)]));
  // "" is what a value has none of, where the others do: a status, say.
  const none = (o: WidgetData, k: string): boolean => (o as Record<string, unknown>)[k] === "" && k in base;
  const only = (o: WidgetData, given: WidgetData): WidgetData => Object.fromEntries(Object.keys(given).filter((k) => none(given, k) || k in o).map((k) => [k, none(given, k) ? "" : o[k]]));
  const some = (o: WidgetData): WidgetData => Object.fromEntries(Object.entries(o).filter(([k]) => !none(o, k)));
  const p = pairs(per)
    .map(([k, vals]): [string, Record<string, WidgetData>] => [k, Object.fromEntries(pairs(vals, (v) => v.length <= 80, 100).filter((e): e is [string, WidgetData] => !!e[1] && typeof e[1] === "object" && !Array.isArray(e[1])).map(([v, o]) => [v, only(norm({ ...base, ...some(o) }, `data.per.${k}.${v}`), o)]))])
    .filter(([, vals]) => Object.keys(vals).length);
  if (p.length) out.per = Object.fromEntries(p);
  return out;
}

// One widget as given (by an agent, or edited by hand), merged over the one it updates: `data` merges key by
// key, as ab_attach does, unless the type changes. Its data is checked against its kind (widgets.ts): it throws
// with all that's wrong, and adds to `notes` what was cut or left out on the way in.
// `notes`: what was cut or left out goes here.
export function widgetFrom(input: WidgetGiven, prev: WidgetWritten | null = null, notes: string[] | null = null): WidgetWritten {
  if (!input || typeof input !== "object") throw new Error("Each widget is an object: { id, type, title, data }.");
  const id = str(input.id, 60).trim();
  if (!id) throw new Error("Each widget needs an id, so a later write can update it.");
  const given = widgetType(input, prev);
  if (!WIDGETS[given]) throw new Error(`Widget "${id}": type must be one of ${Object.keys(WIDGETS).join(", ")}.`);
  const type = given as WidgetType;
  const same = prev && prev.type === type;
  // A checklist that becomes tasks keeps its place.
  const kept = same || (prev?.type === "list" && type === "tasks");
  const out = { errors: [] as string[], notes: [] as string[] };
  if (input.width != null && !WIDTHS[input.width]) out.errors.push(`width should be one of ${Object.keys(WIDTHS).join(", ")}, not ${JSON.stringify(input.width)}.`);
  const { match, per, ...given_ }: Record<string, unknown> = { ...(same ? prev.data : {}), ...(input.data && typeof input.data === "object" ? input.data : {}) };
  // A checklist's items are tasks (taskItems), which the widget doesn't keep.
  if (type === "tasks") delete given_.check;
  let data = cleanData(type, given_, out);
  if (type === "tasks") data = {};
  else if (WIDGETS[type].follows === false) {
    if (match != null || per != null) out.notes.push(`left out data.match and data.per: a ${type} widget doesn't follow filters.`);
  } else data = followed({ ...data, match, per }, (d, at) => cleanData(type, d, out, { at }));
  if (out.errors.length) throw new Error(out.errors.slice(0, 8).map((e) => `Widget "${id}": ${e}`).join("\n") + (out.errors.length > 8 ? `\n…and ${out.errors.length - 8} more like these.` : ""));
  if (notes) notes.push(...noteLines(out.notes).map((n) => `Widget "${id}": ${n}`));
  if (JSON.stringify(data).length > WIDGET_MAX) throw new Error(`Widget "${id}" is too big (over 200 KB).`);
  const width = WIDTHS[input.width] ? (input.width as WidgetWidth) : kept && prev.width ? prev.width : WIDGETS[type].width;
  const stack = input.stack === null ? null : input.stack ? str(input.stack, 40) : kept ? prev.stack || null : null;
  return { id, type, title: input.title != null ? str(input.title, 120) : prev?.title || "", width, stack, data };
}

// Partial edits inherit the source. Replacing a query requires an explicit switch
// so a refresh that sends just a value cannot silently disconnect a panel.
export function dashboardWidgetFrom(input: WidgetGiven, prev: WidgetWritten | null = null, notes: string[] = []): WidgetWritten {
  if (input?.query !== null && (input?.query !== undefined || prev?.query)) return panelFrom(input, prev, notes);
  const id = str(input?.id, 60).trim();
  if (input?.shape != null || input?.thresholds != null || input?.markers != null) throw new Error(`Panel "${id}": shape, thresholds and markers require a query.`);
  if (prev?.query && input?.data == null) throw new Error(`Panel "${id}": supply data with query: null to replace the query.`);
  return widgetFrom(input, prev, notes);
}

// What a widget is, in a few words: "A table, 5 rows". A query panel keeps no numbers: "A chart, from datadog".
export function describe(w: WidgetLike): string {
  const d = w.data || {};
  if (isPanel(w)) return `${WIDGETS[w.type]?.name || "A panel"}, from ${w.query.source}`;
  if (w.type === "table") return `A table, ${plural(d.rows?.length || 0, "row")}`;
  if (w.type === "list") return `A list, ${plural(d.items?.length || 0, "item")}`;
  if (w.type === "tasks") return "A task list";
  if (w.type === "chart") return `A ${{ bar: "bar ", stacked: "stacked bar ", scatter: "scatter " }[d.kind] || ""}chart, ${plural(d.series?.length || 0, "series", "series")}`;
  if (w.type === "doc") return `Text, ${plural(words(d.text), "word")}`;
  if (w.type === "options") return `Options, ${d.items?.length || 0}`;
  if (w.type === "filter") return `A filter, ${plural(d.values?.length || 0, "value")}`;
  return WIDGETS[w.type]?.name || "A widget";
}
const words = (t: unknown): number => (String(t || "").match(/\S+/g) || []).length;
const metricText = (d: WidgetData): string => `${d.value ?? "–"}${d.unit ? (/^[%°]/.test(String(d.unit)) ? d.unit : ` ${d.unit}`) : ""}`;
// What a widget shows, for an agent told about the page: "a table, 5 rows", "a number, 412 ms".
export const outline = (w: WidgetLike): string => (w.type === "metric" ? `a number, ${metricText(w.data || {})}` : describe(w).toLowerCase());
const PANEL_KEYS: ("query" | "shape" | "thresholds" | "markers")[] = ["query", "shape", "thresholds", "markers"];
const panelOf = (w: WidgetLike): Partial<Pick<Widget, "query" | "shape" | "thresholds" | "markers">> => Object.fromEntries(PANEL_KEYS.filter((k) => w[k] != null).map((k) => [k, w[k]]));
const looks = (w: WidgetLike): string => JSON.stringify({ type: w.type, title: w.title, width: w.width, stack: w.stack || null, data: w.data, ...panelOf(w) });

const cellWords = (c: unknown): string => {
  if (!c || typeof c !== "object") return String(c ?? "");
  const o = c as { text?: unknown; status?: unknown; meter?: unknown };
  return o.text != null ? String(o.text) : o.meter != null ? `${o.meter}%` : String(o.status ?? "");
};
const cellStatus = (c: unknown): string | undefined => (c && typeof c === "object" ? ((c as { status?: string }).status ?? undefined) : undefined);
const ROWS_KEPT = 6;
// What changed in a table's rows. Rows are found by their first cell, not their place, so a row added at the top
// is one row added, not every row below it changed; cells by their column's name, so a new column isn't every cell
// changed. A table whose first cell is a short number ("#", "A9") names its rows by their second too.
function tableChange(a: WidgetData, b: WidgetData): WidgetChange | null {
  const ar = a.rows || [];
  const br = b.rows || [];
  const ac = (a.columns || []).map(String);
  const bc = (b.columns || []).map(String);
  const keyOf = (r: unknown[]) => cellWords(r[0]);
  const named = (r: unknown[]) => str(/^[a-z]{0,2}\d{1,3}$/i.test(keyOf(r)) && r.length > 1 ? `${keyOf(r)} · ${cellWords(r[1])}` : keyOf(r), 80);
  // The n-th row with a key is the n-th row with it before.
  const before = new Map<string, number[]>();
  ar.forEach((r, i) => before.set(keyOf(r), [...(before.get(keyOf(r)) || []), i]));
  const matched = new Set<number>();
  const rows: (PageRowChange & { rank: number })[] = [];
  const cols = new Set<string>();
  let changed = 0;
  for (const r of br) {
    const i = before.get(keyOf(r))?.shift();
    if (i == null) {
      rows.push({ kind: "added", key: named(r), rank: 1 });
      continue;
    }
    matched.add(i);
    const o = ar[i];
    const moved = bc.map((c, j) => ({ c, now: r[j], was: o[ac.indexOf(c)] })).filter((x) => ac.includes(x.c) && JSON.stringify(x.now ?? null) !== JSON.stringify(x.was ?? null));
    if (!moved.length) continue;
    changed++;
    for (const x of moved) cols.add(x.c);
    const x = moved.find((m) => cellStatus(m.now) !== cellStatus(m.was)) || moved[0];
    const [was, status] = [cellStatus(x.was), cellStatus(x.now)];
    rows.push({ kind: "changed", key: named(r), col: x.c, from: str(cellWords(x.was), 80), to: str(cellWords(x.now), 80), ...(was ? { was } : {}), ...(status ? { status } : {}), rank: was !== status ? 0 : 2 });
  }
  const gone = ar.filter((_, i) => !matched.has(i));
  for (const r of gone) rows.push({ kind: "removed", key: named(r), rank: 1 });
  const added = rows.filter((r) => r.kind === "added");
  const newCols = bc.filter((c) => !ac.includes(c));
  const oldCols = ac.filter((c) => !bc.includes(c));
  if (!rows.length && !newCols.length && !oldCols.length) return null;
  const list = (names: string[]) => (names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and "));
  const one = changed === 1 ? rows.find((r) => r.kind === "changed") : null;
  const said = [
    newCols.length ? `new ${newCols.length === 1 ? "column" : "columns"} ${list(newCols)}` : "",
    oldCols.length ? `dropped ${list(oldCols)}` : "",
    one ? `${one.key}: ${one.from || "–"} → ${one.to || "–"}` : changed ? `${list([...cols])} changed in ${plural(changed, "row")}` : "",
    ...(ar.length && br.length && !matched.size
      ? [`all new rows: ${br.length}, was ${ar.length}`]
      : [added.length ? (added.length === 1 ? `added ${added[0].key}` : `${plural(added.length, "row")} added`) : "", gone.length ? (gone.length === 1 ? `removed ${named(gone[0])}` : `${plural(gone.length, "row")} removed`) : ""]),
  ].filter(Boolean);
  const text = said.join("; ");
  const kept = rows.sort((x, y) => x.rank - y.rank).slice(0, ROWS_KEPT).map(({ rank, ...r }) => r);
  return { text: text[0].toUpperCase() + text.slice(1), ...(kept.length ? { rows: kept } : {}), ...(rows.length > kept.length ? { more: rows.length - kept.length } : {}) };
}

// What changed of a widget, as a version lists it (without the widget's name).
type WidgetChange = Omit<PageChange, "w" | "kind">;
function widgetChange(o: WidgetWritten, w: WidgetWritten): WidgetChange | null {
  if (looks(o) === looks(w)) return null;
  if (o.type !== w.type) return { text: `Now ${describe(w).toLowerCase()}` };
  // A panel: its query, how it's shown, or its thresholds.
  if (isPanel(o) && !isPanel(w)) return { text: "Switched to saved data" };
  if (isPanel(w)) {
    const moved = (k: keyof WidgetWritten) => JSON.stringify(o[k] ?? null) !== JSON.stringify(w[k] ?? null);
    const said = [moved("query") ? "a new query" : "", moved("shape") ? "shown differently" : "", moved("thresholds") ? "new thresholds" : "", moved("markers") ? "new markers" : ""].filter(Boolean);
    if (said.length) return { text: said.join(", ").replace(/^./, (c) => c.toUpperCase()) };
  }
  const sameData = JSON.stringify(o.data) === JSON.stringify(w.data);
  if (sameData && o.title !== w.title) return { what: "title", from: o.title, to: w.title };
  if (sameData) return { text: o.width !== w.width ? "Resized" : "Moved" };
  const a = o.data || {};
  const b = w.data || {};
  if (w.type === "metric" && (a.value !== b.value || a.unit !== b.unit)) return { from: metricText(a), to: metricText(b) };
  if (w.type === "table") {
    const t = tableChange(a, b);
    if (t) return t;
    if (JSON.stringify(a.columns) !== JSON.stringify(b.columns)) return { text: "Columns reordered" };
    if (JSON.stringify(a.rows) !== JSON.stringify(b.rows)) return { text: "Rows reordered" };
  }
  if (w.type === "list") {
    const n = b.items?.length || 0;
    const m = a.items?.length || 0;
    const done = (d: WidgetData) => (d.items || []).filter((x) => x.done).length;
    if (n !== m) return { text: `${plural(n, "item")}, was ${m}` };
    if (done(b) !== done(a)) return { text: `${done(b)} done, was ${done(a)}` };
  }
  if (w.type === "chart") {
    const ax = a.x || [];
    const bx = b.x || [];
    if (bx.length > ax.length && ax.every((x, i) => x === bx[i])) {
      const added = bx.slice(ax.length);
      return { text: `Added ${added.slice(0, 3).join(", ")}${added.length > 3 ? ` and ${added.length - 3} more` : ""}` };
    }
    return { text: "New data" };
  }
  if (w.type === "note" || w.type === "doc") {
    const diff = words(b.text) - words(a.text);
    return { text: diff > 0 ? `+${plural(diff, "word")}` : diff < 0 ? `−${plural(-diff, "word")}` : "Rewritten" };
  }
  if (w.type === "options") {
    const picked = (b.items || []).find((x) => x.pick && !(a.items || []).find((y) => y.name === x.name)?.pick);
    if (picked) return { text: `Picked ${picked.name}` };
    if ((b.items?.length || 0) !== (a.items?.length || 0)) return { text: `${b.items?.length || 0} options, was ${a.items?.length || 0}` };
  }
  if (w.type === "link" && a.url !== b.url) return { text: "Links somewhere else" };
  if (w.type === "filter" && (a.values || []).join() !== (b.values || []).join()) return { text: `${plural(b.values?.length || 0, "value")}, was ${a.values?.length || 0}` };
  if (w.type === "html") return { text: ["html", "css", "js"].some((k) => a[k] !== b[k]) ? "Rebuilt" : JSON.stringify(a.data) !== JSON.stringify(b.data) ? "New data" : "Resized" };
  return { text: o.title !== w.title ? `Renamed, and changed` : "Changed" };
}

// What changed between two states of a page ({ title, emoji, about, widgets }), widget by widget.
export function changesBetween(before: PageShape, after: PageShape): PageChange[] {
  const out: PageChange[] = [];
  if (before.title !== after.title) out.push({ w: "Title", kind: "changed", what: "title", from: before.title, to: after.title });
  if (before.emoji !== after.emoji) out.push({ w: "Icon", kind: "changed", from: before.emoji, to: after.emoji });
  if ((before.about || "") !== (after.about || "")) out.push({ w: "Description", kind: "changed", text: after.about ? "Rewritten" : "Removed" });
  // A dashboard's variables, and the range it opens on.
  const vars = (d: PageDash | null | undefined) => JSON.stringify(d?.vars || []);
  if (vars(before.dash) !== vars(after.dash)) out.push({ w: "Variables", kind: "changed", text: (after.dash?.vars || []).length ? (after.dash.vars.map((v) => v.label).join(", ")) : "None now" });
  const named = (d: PageDash | null | undefined) => JSON.stringify(d?.datasets || {});
  if (named(before.dash) !== named(after.dash)) {
    const [a, b] = [before.dash?.datasets || {}, after.dash?.datasets || {}];
    out.push({ w: "Datasets", kind: "changed", text: [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => (b[k] || a[k]).title).join(", ") });
  }
  if (!!before.dash !== !!after.dash) out.push({ w: "Connector settings", kind: after.dash ? "added" : "removed" });
  else if (before.dash && after.dash && before.dash.range !== after.dash.range) out.push({ w: "Range", kind: "changed", from: rangeLabel(before.dash.range), to: rangeLabel(after.dash.range) });
  // An artifact's files, by their path: added, changed (other bytes) or removed.
  if (before.files || after.files) {
    const a = before.files || {};
    const b = after.files || {};
    for (const [f, x] of Object.entries(b)) {
      if (!a[f]) out.push({ w: f, file: f, kind: "added", text: mb(x.size) });
      else if (a[f].sha !== x.sha) out.push({ w: f, file: f, kind: "changed", text: a[f].size === x.size ? "Rewritten" : `${mb(x.size)}, was ${mb(a[f].size)}` });
    }
    for (const [f, x] of Object.entries(a)) if (!b[f]) out.push({ w: f, file: f, kind: "removed", text: mb(x.size) });
  }
  const old = new Map(before.widgets.map((w) => [w.id, w]));
  const now = new Map(after.widgets.map((w) => [w.id, w]));
  const name = (w: WidgetWritten, o?: WidgetWritten): string => w.title || o?.title || WIDGETS[w.type]?.name;
  for (const w of after.widgets) {
    const o = old.get(w.id);
    if (!o) {
      out.push({ id: w.id, w: name(w), kind: "added", text: describe(w) });
      continue;
    }
    const c = widgetChange(o, w);
    if (c) out.push({ id: w.id, w: c.what === "title" ? o.title || WIDGETS[w.type]?.name : name(w, o), kind: "changed", ...c });
  }
  for (const o of before.widgets) if (!now.has(o.id)) out.push({ id: o.id, w: name(o), kind: "removed", text: describe(o) });
  const kept = after.widgets.filter((w) => old.has(w.id)).map((w) => w.id).join("\n");
  const was = before.widgets.filter((w) => now.has(w.id)).map((w) => w.id).join("\n");
  if (kept !== was) out.push({ w: "Layout", kind: "changed", text: "Moved widgets around" });
  return out;
}

/* ---------- who sees and changes it ---------- */

// Whether a person (a username) is one of its contributors, whatever their role. Its owner isn't listed.
export const contributes = (p: Pick<Page, "contributors">, user: string | null | undefined): boolean => !!user && (p.contributors || []).some((c) => c.user === user);
// What one of them may do with it, or null for someone who isn't on it.
export const pageRole = (p: Pick<Page, "contributors">, user: string | null | undefined): Role | null => {
  const c = user ? (p.contributors || []).find((x) => x.user === user) : null;
  return c ? roleOf(c) : null;
};

/* ---------- applying the ops (the store calls this) ---------- */

const keep = (w: Widget): Widget => ({ id: w.id, type: w.type, title: w.title, width: w.width, stack: w.stack || null, data: w.data, ...panelOf(w), v: w.v, at: w.at, by: w.by });
const snapshot = (p: Page): PageSnapshot => ({ title: p.title, emoji: p.emoji, about: p.about, widgets: p.widgets.map(keep), ...(p.dash ? { dash: p.dash } : {}), ...(p.files ? { files: { ...p.files } } : {}), ...(p.rows ? { rows: p.rows } : {}) });

// Save the page as it is now as its next version. `changes` were worked out against how it was. A routine's
// refresh (routines.ts) is `quiet`: the page doesn't move up the feed (`moved` stays), and it doesn't count
// among the times it was updated today.
function addVersion(state: Pick<State, "page_versions">, p: Page, { at, by, summary, changes, restored = null, hand = false, quiet = false, rows = false }: { at: Iso; by: By; summary?: string; changes: PageChange[]; restored?: number | null; hand?: boolean; quiet?: boolean; rows?: boolean }): void {
  if (p.kind === "artifact" && rows) p.files_v ??= p.version || 1;
  p.version = (p.version || 0) + 1;
  if (p.kind === "artifact" && (p.files_v == null || changes.some((c) => c.file))) p.files_v = p.version;
  for (const w of p.widgets) if (!w.v || changes.some((c) => c.id === w.id && c.kind !== "removed")) Object.assign(w, { v: p.version, at, by });
  const v: PageVersion = { id: `${p.id}@${p.version}`, page: p.id, v: p.version, at, by, summary: summary || autoSummary(changes, restored), changes, restored, hand, ...(quiet ? { quiet: true as const } : {}), ...(rows ? { rows_only: true as const } : {}), snapshot: snapshot(p) };
  state.page_versions.push(v);
  if (quiet) p.moved ||= p.updated;
  else p.moved = at;
  p.updated = at;
  p.last = { v: p.version, at, by, summary: v.summary, changes, restored, hand };
  if (!quiet) p.recent = [...(p.recent || []), { v: p.version, at, by }].slice(-30);
  keepVersions(state, p.id);
}
// Only the newest versions of each page stay: its newest 300 that no routine wrote, and of each routine's, and of its
// rows', its newest 48 and the last of each day for 90 days.
export const ROUTINE_VERSIONS_KEPT = 48;
function keepVersions(state: Pick<State, "page_versions">, pid: string): void {
  const mine = state.page_versions.filter((x) => x.page === pid);
  const drop = new Set<PageVersion>();
  const theirs = mine.filter((x) => !x.by?.routine && !x.rows_only);
  for (const x of theirs.slice(0, Math.max(0, theirs.length - VERSIONS_KEPT))) drop.add(x);
  const byRoutine: Record<string, PageVersion[]> = {};
  for (const x of mine) if (x.rows_only || x.by?.routine) (byRoutine[x.rows_only ? "" : x.by.routine] ||= []).push(x);
  const since = Date.now() - 90 * 864e5;
  for (const list of Object.values(byRoutine)) {
    if (list.length <= ROUTINE_VERSIONS_KEPT) continue;
    const lastOfDay = new Map<string, PageVersion>();
    for (const x of list) lastOfDay.set(x.at.slice(0, 10), x);
    const days = new Set([...lastOfDay.values()].filter((x) => Date.parse(x.at) > since));
    for (const x of list.slice(0, list.length - ROUTINE_VERSIONS_KEPT)) if (!days.has(x)) drop.add(x);
  }
  if (drop.size) state.page_versions = state.page_versions.filter((x) => !drop.has(x));
}
function autoSummary(changes: PageChange[], restored: number | null): string {
  if (restored) return `Restored v${restored}`;
  if (!changes.length) return "No changes";
  const list = (names: string[]) => `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
  const parts = ["added", "changed", "removed"]
    .map((kind): [string, string[]] => [kind, changes.filter((c) => (c.id || c.file) && c.kind === kind).map((c) => c.w)])
    .filter(([, names]) => names.length)
    .map(([kind, names]) => `${kind} ${list(names)}`);
  if (!parts.length) return `Changed the ${changes[0].w.toLowerCase()}`;
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

// The page as a write (page.write's widgets, remove, order, title…) would leave it.
export function writtenPage(p: Page, op: PageWrite): PageShape {
  const byId = new Map(p.widgets.map((w) => [w.id, w]));
  const next: WidgetWritten[] = p.widgets.map((w) => ({ ...w }));
  const at = new Map(next.map((w, i) => [w.id, i]));
  for (const w of op.widgets || []) {
    if (at.has(w.id)) {
      // Writes have already merged the data or query. Only keep the previous version stamp.
      const { v, at: when, by } = byId.get(w.id);
      next[at.get(w.id)] = { v, at: when, by, ...w };
    } else {
      at.set(w.id, next.length);
      next.push({ ...w });
    }
  }
  const gone = new Set(op.remove || []);
  let widgets = next.filter((w) => !gone.has(w.id));
  if (Array.isArray(op.order) && op.order.length) {
    const rank = new Map(op.order.map((id, i) => [id, i]));
    widgets = widgets.map((w, i) => ({ w, i })).sort((a, b) => (rank.get(a.w.id) ?? 1e6 + a.i) - (rank.get(b.w.id) ?? 1e6 + b.i)).map((x) => x.w);
  }
  const dash = op.dash || p.dash;
  const files = op.files || p.files;
  return { title: op.title || p.title, emoji: op.emoji || p.emoji, about: op.about != null ? op.about : p.about, widgets, ...(dash ? { dash } : {}), ...(files ? { files } : {}) };
}
// What a write would change, without making it.
export const writeChanges = (p: Page, op: PageWrite): PageChange[] => changesBetween(snapshot(p), writtenPage(p, op));

// What's set in a widget goes with the widget.
function keepStates(p: Page): void {
  if (p.states) p.states = statesOf(p.states, p.widgets.map((w) => w.id));
}
export function applyPage(state: Pick<State, "pages" | "page_versions"> & Partial<Pick<State, "page_posts" | "routines">>, op: PageOp, now: Iso): void {
  const p = state.pages[op.pid];
  switch (op.t) {
    case "page.create": {
      if (p) break;
      // `owner`: the person whose page it is (who made it, or whose agent did), on a server many people use.
      // A dashboard adds variables and a range (`dash`) to a widget grid, used by connector panels. One brought in as a
      // package has a file too, what there was no place for in it (server/api/packages.ts).
      const page: Page = { id: op.pid, title: op.title, emoji: op.emoji || "📄", color: op.color || null, about: op.about || "", visibility: levelOf(op.visibility), by: op.by, owner: op.owner || null, contributors: op.contributors || [], ...madeBy(op.by?.agent, now), widgets: [], version: 0, created: now, updated: now, archived: null, ...(op.kind === "dashboard" ? { kind: "dashboard", dash: op.dash || { vars: [], range: "24h" }, ...(op.files ? { files: { ...op.files } } : {}) } : op.kind === "artifact" ? { kind: "artifact", files: { ...(op.files || {}) }, ...(op.rows ? { rows: op.rows } : {}), ...(op.from ? { from: op.from } : {}) } : {}) };
      state.pages[op.pid] = page;
      const empty = { title: page.title, emoji: page.emoji, about: page.about, widgets: [], ...(page.dash ? { dash: page.dash } : {}), ...(page.files ? { files: page.kind === "artifact" ? {} : page.files } : {}) };
      // Stamped with this version as it's saved (addVersion).
      page.widgets = (op.widgets || []).map((w) => ({ ...w }) as Widget);
      addVersion(state, page, { at: now, by: op.by, summary: op.summary || "Made the page", changes: changesBetween(empty, snapshot(page)).filter((c) => c.id || c.file), hand: !!op.hand });
      break;
    }
    case "page.write": {
      if (!p) break;
      const before = snapshot(p);
      const after = writtenPage(p, op);
      const changes = changesBetween(before, after);
      if (op.rows && op.rows.sha !== p.rows?.sha) changes.push({ w: "Rows", kind: "changed", text: plural(op.rows.n, "row") });
      if (!changes.length) break;
      Object.assign(p, { title: after.title, emoji: after.emoji, about: after.about, widgets: after.widgets as Widget[], ...(after.dash ? { kind: "dashboard", dash: after.dash } : {}), ...(after.files ? { files: after.files } : {}), ...(op.rows ? { rows: op.rows } : {}) });
      keepStates(p);
      addVersion(state, p, { at: now, by: op.by, summary: op.summary, changes, hand: !!op.hand, quiet: !!op.quiet });
      break;
    }
    case "page.restore": {
      const v = p && state.page_versions.find((x) => x.page === p.id && x.v === op.v);
      if (!v) break;
      const changes = changesBetween(snapshot(p), v.snapshot);
      if (op.rows) {
        changes.push({ w: "Rows", kind: "changed", text: plural(op.rows.n, "row") });
        p.rows = op.rows;
      }
      if (!changes.length) break;
      // A restored version can predate the first connector panel on a widget page.
      if (p.kind === "dashboard" && !v.snapshot.dash) {
        delete p.kind;
        delete p.dash;
      }
      Object.assign(p, { title: v.snapshot.title, emoji: v.snapshot.emoji, about: v.snapshot.about, widgets: v.snapshot.widgets.map((w) => ({ ...w })), ...(v.snapshot.dash ? { kind: "dashboard", dash: v.snapshot.dash } : {}), ...(v.snapshot.files ? { files: { ...v.snapshot.files } } : {}) });
      keepStates(p);
      addVersion(state, p, { at: now, by: op.by, changes, restored: op.v, hand: true });
      break;
    }
    case "page.rows": {
      if (!p) break;
      const said = op.changed ? plural(op.changed, "row") : "Rows";
      const was = snapshot(p);
      const files = op.files ? changesBetween(was, { ...was, files: op.files }) : [];
      Object.assign(p, { rows: op.rows, ...(op.files ? { files: op.files } : {}) });
      addVersion(state, p, { at: now, by: op.by, summary: `${said} changed`, changes: [{ w: "Rows", kind: "changed", text: `${said} changed, ${op.rows.n} in all` }, ...files], quiet: true, rows: true });
      break;
    }
    case "page.state": {
      if (p) p.states = withState(p.states, op.wid, op.value, now, op.by);
      break;
    }
    case "page.visibility": {
      // Who sees it, and whether the people who keep it see the work of the threads on it (`show_work`, on unless
      // its owner turned it off).
      if (p && storedLevel(op.visibility)) p.visibility = storedLevel(op.visibility);
      if (p && op.show_work !== undefined) p.show_work = !!op.show_work;
      break;
    }
    case "page.color": {
      if (p) p.color = (COLORS as unknown[]).includes(op.color) ? (op.color as PageColor) : null;
      break;
    }
    case "page.picture": {
      if (p) p.picture = pictureField(op.picture);
      break;
    }
    case "page.site": {
      if (p) p.site = op.site;
      break;
    }
    case "page.contributor": {
      // A person added or taken off; an agent listed from before, taken off. What they wrote stays in its versions.
      if (!p || !op.who) break;
      if (op.who.agent) p.contributors = p.contributors.filter((c) => (c as { agent?: string }).agent !== op.who.agent);
      else if (!op.who.user) break;
      else if (op.remove) p.contributors = p.contributors.filter((c) => c.user !== op.who.user);
      else if (!contributes(p, op.who.user)) p.contributors.push({ user: op.who.user, ...roleKept(roleOf(op)), at: now, by: op.by || null });
      else if (op.role) p.contributors = p.contributors.map((c) => (c.user === op.who.user ? { user: c.user, ...roleKept(roleOf(op)), at: c.at, by: c.by } : c));
      break;
    }
    case "page.agents":
      for (const s of p ? op.set || [] : []) setAgentOn(p, s, now);
      break;
    case "page.archive": {
      if (p) p.archived = op.archived ? now : null;
      break;
    }
    // A comment isn't a version, and doesn't move the page in a list: its page counts the open ones.
    case "page.comment":
      if (p) startComment((p.comments ||= []), op, now);
      break;
    case "page.reply":
      if (p) replyIn((p.comments ||= []), op.cid, op, now);
      break;
    case "page.resolve":
      if (p) resolveIn((p.comments ||= []), op.cid, op.resolved !== false, op.by, now);
      break;
    case "page.thread":
      if (p) threadOf((p.comments ||= []), op.cid, op);
      break;
    case "page.post": {
      // A thread its person put on a page by hand (`pid`), moved from another, or took off (`pid` null, `was` the
      // page it left): where it is from then on, ahead of the page it worked out (postPages). `told`: its agent
      // heard so, with its next message.
      state.page_posts ||= {};
      state.page_posts[op.post] = { page: op.pid || null, was: op.was || null, by: op.by || null, at: now, told: false };
      break;
    }
    case "page.told": {
      const m = state.page_posts?.[op.post];
      if (m) m.told = true;
      break;
    }
  }
}

// What a list says of a page's comments: how many are open, and a mark of them all that changes with any of it, so the
// page reads them again.
export const pageTalk = (p: Page): { open: number; mark: string } | undefined => (p.comments?.length ? { open: openIn(p.comments).length, mark: p.comments.map((c) => `${c.msgs.length}${c.resolved ? "r" : ""}${c.post || c.launch ? "t" : ""}`).join(".") } : undefined);
// A page for the feed's state: everything but its versions and its comments, which load with the page itself.
export const pageSummary = (p: Page, state: Omit<State, "launches">) => ({ ...p, comments: undefined as NoteComment[] | undefined, talk: pageTalk(p), versions: state.page_versions.reduce((n, v) => n + (v.page === p.id ? 1 : 0), 0), routines: state.routines ? routinesOfPage(state, p.id) : [] });

// A page in full: its versions (newest first, without their copies of the page), and its threads: the ones
// that changed it, and the ones started from it, which may only have asked about it.
// The launches a page counts its threads by: a store's, by id, or a list of every machine's (the server's).
export type PageLaunches = Record<string, PageLaunch> | PageLaunch[];
type PageLaunch = Pick<Launch, "page" | "post" | "agent" | "at">;

export function pageDetail(state: Omit<State, "launches"> & { launches?: PageLaunches }, id: string) {
  const p = state.pages[id];
  if (!p) return null;
  const versions = state.page_versions.filter((v) => v.page === id).reverse().map(({ snapshot: _, ...v }) => v);
  const posts: Record<string, { post: string; agent: string; versions: number; first?: number; last?: number; at: Iso }> = {};
  for (const v of versions) {
    if (!v.by?.post) continue;
    const x = (posts[v.by.post] ||= { post: v.by.post, agent: v.by.agent, versions: 0, first: v.v, last: v.v, at: v.at });
    x.versions++;
    x.first = Math.min(x.first, v.v);
  }
  for (const l of Object.values(state.launches || {})) if (l.page === id && l.post) posts[l.post] ||= { post: l.post, agent: l.agent, versions: 0, at: l.at };
  return { ...pageSummary(p, state), comments: p.comments || [], history: versions, posts: Object.values(posts) };
}

// The page each post is on, by post: the one its person put it on by hand (or none, once they took it off it);
// else the one it was started from (by any of its launches), or the one it made when it was asked for a new page;
// else the one it changed last, as the page counts it among its threads. A page that's gone isn't one.
export function postPages(state: { pages: Record<string, unknown>; page_versions: Pick<PageVersion, "page" | "v" | "by">[]; page_posts?: Record<string, Pick<PagePost, "page">>; launches?: PageLaunches }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of Object.values(state.launches || {})) {
    if (!l.page || !l.post || out[l.post]) continue;
    const id = l.page === "new" ? state.page_versions.find((v) => v.v === 1 && v.by?.post === l.post)?.page : l.page;
    if (id && state.pages[id]) out[l.post] = id;
  }
  const changed: Record<string, string> = {};
  for (const v of state.page_versions) if (v.by?.post && state.pages[v.page]) changed[v.by.post] = v.page;
  for (const [post, id] of Object.entries(changed)) out[post] ||= id;
  for (const [post, m] of Object.entries(state.page_posts || {})) {
    if (m.page && state.pages[m.page]) out[post] = m.page;
    else delete out[post];
  }
  return out;
}
// The same for one thread, for what asks of one at a time.
export function pageOfPost(state: Parameters<typeof postPages>[0], post: string): string | null {
  const put = state.page_posts?.[post];
  if (put) return put.page && state.pages[put.page] ? put.page : null;
  for (const l of Object.values(state.launches || {})) {
    if (l.post !== post || !l.page) continue;
    const id = l.page === "new" ? state.page_versions.find((v) => v.v === 1 && v.by?.post === post)?.page : l.page;
    if (id && state.pages[id]) return id;
  }
  return state.page_versions.findLast((v) => v.by?.post === post && state.pages[v.page])?.page || null;
}
