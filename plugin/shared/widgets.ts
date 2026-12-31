// Widgets: one definition of each kind a page has (and a thread's attachments, which are a few of them): the
// fields of its data, what each is for, and how much of it is kept. The tool descriptions agents read are made
// from it (widgetDocs), and what they write is checked and trimmed by it (cleanData), so a field the page draws
// (app.js, w*()) is one they hear of, and a write that gets one wrong is told what, instead of drawing oddly.
//
// A kind: { name, width (its default), fields, about (what the description says after its fields), pre and post
// (what it does to its data before it's checked, and after), follows: false (it can't follow a filter) }.
// A field: { t, need?, of?, fields?, more?, short?, max?, shape?, say?, hide? }
// - t: "text" (a string, or a number kept as one), "num" (a number, or a string of one; null too where `null`),
//   "bool", "url" (a web address), "one" (one of `of`), "list" (of `of`), "obj" (of `fields`; any others are
//   left out, unless `more`; a text alone stands for its `short` field), "status", "cell", "any".
// - need: a widget of this kind has it (null says it's empty for now), or a function of the object it's in that says
//   whether it does (a chart's x, unless it's a scatter). max: how long a text or a list can be; past it, the rest
//   is cut.
// - shape and say: what the description shows after the field's name, and in brackets after that.
// - hide: kept, but not in the description: what the page itself sets, like a list item's `ok`.

import { BODY_MAX } from "./text.ts";
import { mermaidOf } from "./mermaid.ts";
import type { ChartSeries, DiagramData, NodeState, Status, WidgetData, WidgetType, WidgetWidth } from "./types.ts";

// A field (above), by its kind (`t`): what's common to all of them, then each kind's own.
interface FieldBase {
  need?: boolean | ((d: Data) => boolean);
  max?: number;
  shape?: string;
  say?: string;
  hide?: boolean;
}
export type Field =
  | (FieldBase & { t: "text" | "bool" | "url" | "status" | "cell" | "any" })
  | (FieldBase & { t: "num"; null?: boolean })
  | (FieldBase & { t: "one"; of: readonly string[] })
  | (FieldBase & { t: "list"; of: Field })
  | ObjField;
type ObjField = FieldBase & { t: "obj"; fields: Record<string, Field>; more?: boolean; short?: string };
// A widget's data as it's written, before it's checked: any fields.
export type Data = { [field: string]: unknown };
// What cleanData says of what it checked: what's wrong, and what was cut or left out (sentences).
export interface CleanOut {
  errors: string[];
  notes: string[];
}
export interface WidgetKind {
  name: string;
  width: WidgetWidth;
  fields: Record<string, Field>;
  about?: string;
  pre?: (d: Data) => Data;
  post?: (d: WidgetData, out: CleanOut, at: string) => WidgetData;
  follows?: false;
}

export const STATUS: Status[] = ["ok", "warn", "bad", "idle"];
export const isStatus = (v: unknown): v is Status => (STATUS as unknown[]).includes(v);
export const WIDTHS: Record<WidgetWidth, number> = { quarter: 3, third: 4, half: 6, "two-thirds": 8, full: 12 };
export const ATTACHABLE: WidgetType[] = ["table", "metric", "note", "link", "chart", "diagram"]; // what ab_attach puts on a thread
// A diagram's box: lit (on), ticked (done), red (failed) or grey (off).
export const NODE_STATES: NodeState[] = ["on", "done", "failed", "off"];
export const WIDGET_MAX = 200 * 1024; // a widget's data, as JSON
// What a chart can be (@open-relics/react draws them all): with values for each x label, with points, or with a list of its own.
// Agents read what each takes in ab_artifact_guide's topic charts.
export const CHART_ROWS: Record<string, string> = { box: "boxes", treemap: "parts", sunburst: "parts", sankey: "flows", gantt: "spans", states: "spans" };
export const CHART_KINDS: string[] = ["line", "area", "bar", "stacked", "combo", "scatter", "bubble", "pie", "donut", "funnel", "waterfall", "histogram", "heatmap", "calendar", "radar", "multiples", ...Object.keys(CHART_ROWS)];
// Those that draw one series.
const CHART_ONE = new Set<unknown>(["pie", "donut", "funnel", "waterfall", "calendar"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
export const chartIsDots = (kind: unknown): boolean => kind === "scatter" || kind === "bubble";
export const chartRows = (kind: unknown): string | undefined => (typeof kind === "string" && Object.hasOwn(CHART_ROWS, kind) ? CHART_ROWS[kind] : undefined);
// The most series a kind draws: small ones are many.
export const chartSeriesMax = (kind: unknown): number => (kind === "heatmap" || kind === "multiples" ? 60 : 8);
// A time filter's values: periods that count back from when you look, "24h", "7d", "30d", "2w".
export const PERIOD = /^[1-9]\d{0,3}[hdw]$/;

const quoted = (vals: readonly string[]): string => vals.map((v) => `'${v}'`).join("|");
const statusShape = `{ status: ${quoted(STATUS)}, text }`;

export const WIDGETS: Record<string, WidgetKind> = {
  metric: {
    name: "A number",
    width: "quarter",
    fields: {
      value: { t: "text", need: true },
      unit: { t: "text" },
      change: { t: "text", say: "'+8%'" },
      good: { t: "one", of: ["up", "down"], say: "which way is good" },
      vs: { t: "text", say: "'since yesterday'" },
      status: { t: "status", say: `a badge under it: ${quoted(STATUS)}, or { status, text }` },
      series: { t: "list", of: { t: "num", null: true }, max: 400, shape: "[numbers]", say: "a sparkline" },
    },
  },
  chart: {
    name: "A chart",
    width: "two-thirds",
    fields: {
      kind: { t: "one", of: CHART_KINDS, say: "line by default; stacked: bars stacked, each series a part of its x's total; combo: bars, and lines for series with line: true; scatter: a dot for each of its series' points, numbers on both axes, with no x; pie, donut, funnel, waterfall and calendar draw one series. bubble, histogram, and the last six, which have a list of their own (boxes, parts, flows, spans) in place of series: ab_artifact_guide, topic charts" },
      x: { t: "list", of: { t: "text", max: 40 }, max: 400, need: (d) => !chartIsDots(d.kind) && d.kind !== "histogram" && !chartRows(d.kind), shape: "[labels]" },
      series: {
        t: "list",
        max: 60, // 8 of most kinds (post)
        need: (d) => !chartRows(d.kind),
        of: {
          t: "obj",
          fields: {
            name: { t: "text", max: 60, need: true },
            line: { t: "bool", hide: true }, // among bars: drawn as a line, and by the scale at the right
            right: { t: "bool", hide: true },
            before: { t: "bool", hide: true }, // the period before, dashed (a query's Compare says it too)
            values: { t: "list", of: { t: "num", null: true }, max: 400, need: (s) => s.points === undefined, shape: "[numbers]", say: "one for each x" },
            points: { t: "list", max: 400, of: { t: "obj", fields: { x: { t: "num", need: true }, y: { t: "num", need: true }, size: { t: "num", hide: true }, label: { t: "text", max: 60 } } }, shape: "[[x, y], ..] or [{ x, y, label? }, ..]", say: "a scatter's, instead of values" },
          },
        },
      },
      unit: { t: "text" },
      x_unit: { t: "text", max: 20, say: "a scatter's x: 'lines'" },
      target: { t: "obj", short: "value", fields: { value: { t: "num", need: true }, label: { t: "text" } } },
      markers: { t: "list", max: 6, of: { t: "obj", short: "x", fields: { x: { t: "text", max: 40, need: true }, label: { t: "text", max: 60 } } }, say: "the moments that matter: a line at that x label (a scatter's, at that number), with what happened ('a41c9e deployed')" },
      // What some kinds have (the guide's topic charts).
      horizontal: { t: "bool", hide: true },
      stacked: { t: "bool", hide: true },
      right_unit: { t: "text", hide: true },
      size_unit: { t: "text", hide: true },
      center: { t: "obj", hide: true, fields: { value: { t: "text" }, label: { t: "text" } } },
      total: { t: "text", max: 60, hide: true },
      good: { t: "one", of: ["up", "down"], hide: true },
      bins: { t: "num", hide: true },
      edges: { t: "list", max: 401, hide: true, of: { t: "num" } },
      max: { t: "num", hide: true },
      boxes: {
        t: "list",
        need: (d) => chartRows(d.kind) === "boxes",
        max: 60,
        hide: true,
        of: { t: "obj", fields: { name: { t: "text", max: 120, need: true }, min: { t: "num" }, q1: { t: "num" }, median: { t: "num" }, q3: { t: "num" }, max: { t: "num" }, far: { t: "list", max: 100, of: { t: "num" } } } },
      },
      parts: { t: "list", need: (d) => chartRows(d.kind) === "parts", max: 400, hide: true, of: { t: "obj", fields: { name: { t: "text", max: 120, need: true }, value: { t: "num" }, in: { t: "text", max: 130 }, id: { t: "text", max: 130 } } } },
      flows: { t: "list", need: (d) => chartRows(d.kind) === "flows", max: 200, hide: true, of: { t: "obj", fields: { from: { t: "text", max: 120, need: true }, to: { t: "text", max: 120, need: true }, value: { t: "num" } } } },
      spans: {
        t: "list",
        need: (d) => chartRows(d.kind) === "spans",
        max: 400,
        hide: true,
        of: {
          t: "obj",
          fields: { name: { t: "text", max: 120, need: true }, start: { t: "text", max: 40, need: true }, end: { t: "text", max: 40 }, text: { t: "text", max: 120 }, status: { t: "one", of: STATUS }, done: { t: "num" }, after: { t: "list", max: 20, of: { t: "text", max: 120 } } },
        },
      },
    },
    about: "Up to 4 series read well.",
    // A series with no name is the next number's; a point given as [x, y] or [x, y, label] is { x, y, label }.
    pre: (d) => (Array.isArray(d.series) ? { ...d, series: d.series.map((s, i) => (isObj(s) ? { ...s, ...(s.name == null ? { name: `Series ${i + 1}` } : {}), ...(Array.isArray(s.points) ? { points: s.points.map(pointOf) } : {}) } : s)) } : d),
    // A scatter's series are its points; the others', values for each x.
    post: (d, out, at) => {
      const kind = d.kind || "line";
      const most = chartSeriesMax(kind);
      if (d.series && d.series.length > most) {
        out.notes.push(`kept the first ${most} of the ${d.series.length} in ${at}.series.`);
        d = { ...d, series: (d.series as ChartSeries[]).slice(0, most) };
      }
      // A chart's series are each a line's (a metric's is its sparkline's numbers).
      ((d.series || []) as ChartSeries[]).forEach((s, i) => {
        if (chartIsDots(kind) && !s.points) out.errors.push(`${at}.series[${i}].points is missing: a ${kind}'s series are points, [[x, y], ..].`);
        if (!chartIsDots(kind) && !chartRows(kind) && !s.values) out.errors.push(`${at}.series[${i}].values is missing: one for each x (points are a scatter's).`);
      });
      // What's kept and doesn't show, or not as meant. A row a person has half filled in the editor is kept without its numbers.
      for (const [rows, needs] of [["boxes", ["min", "q1", "median", "q3", "max"]], ["flows", ["value"]]] as [string, string[]][])
        if (chartRows(kind) === rows)
          ((d[rows] || []) as Record<string, unknown>[]).forEach((row, i) => {
            const gone = needs.filter((k) => row[k] == null);
            if (gone.length) out.notes.push(`${at}.${rows}[${i}] has no ${gone.join(", ")}, so it doesn't show.`);
          });
      if (CHART_ONE.has(kind) && (d.series?.length || 0) > 1) out.notes.push(`${at}: a ${kind} draws one series, so only the first shows.`);
      const odd = kind === "calendar" ? (d.x || []).find((x) => !DAY.test(String(x))) : undefined;
      if (odd !== undefined) out.notes.push(`${at}.x: a calendar's labels are days, like 2026-10-03, so ${shown(odd)} doesn't show.`);
      for (const s of chartRows(kind) === "spans" ? d.spans || [] : [])
        for (const v of [s.start, s.end]) if (v != null && !MOMENT.test(String(v))) out.notes.push(`${at}.spans: ${shown(v)} is no day or time, like 2026-10-03 or 2026-10-03T14:00, so "${s.name}" doesn't show.`);
      return { ...d, kind };
    },
  },
  table: {
    name: "A table",
    width: "half",
    fields: {
      columns: { t: "list", of: { t: "text", max: 80 }, need: true, shape: "[..]" },
      rows: { t: "list", of: { t: "list", of: { t: "cell" } }, max: 500, need: true, shape: "[[..], ..] or [{col: val}, ..]" },
      sort: { t: "text", max: 81, say: "the column it shows sorted by, as its name: 'Cost' smallest first, '-Cost' largest first. Rows can then come in any order; the person re-sorts by any header" },
      formats: { t: "any", hide: true }, // how a column shows its numbers and dates, by its name: set by hand
    },
    about: `A cell can be ${statusShape} or { meter: 0-100 }.`,
    // The column it's sorted by is one of its columns.
    post: (d, out, at) => {
      if (d.sort != null && d.sort !== "" && !(d.columns || []).includes(String(d.sort).replace(/^-/, ""))) out.errors.push(`${at}.sort: no column "${String(d.sort).replace(/^-/, "")}" (${(d.columns || []).join(", ")}). '-' before the name sorts largest first.`);
      return d;
    },
    // Rows as arrays, in the order of its columns: rows given as objects are read by column name, and without
    // columns, the first such row's names are its columns.
    pre: (d) => {
      if (!Array.isArray(d.rows)) return d;
      const cols = Array.isArray(d.columns) && d.columns.length ? d.columns : Object.keys(d.rows.find(isObj) || {});
      return { ...d, columns: d.columns ?? cols, rows: d.rows.map((r) => (Array.isArray(r) ? (cols.length ? r.slice(0, cols.length) : r) : isObj(r) ? cols.map((c) => r[c] ?? "") : [r])) };
    },
  },
  list: {
    name: "A list",
    width: "third",
    fields: {
      items: {
        t: "list",
        max: 300,
        need: true,
        of: {
          t: "obj",
          short: "text",
          more: true, // a filter can match on any field of an item (a date, a service)
          fields: {
            text: { t: "text", max: 500, need: true },
            sub: { t: "text", say: "a line under it" },
            status: { t: "one", of: STATUS },
            label: { t: "text", say: "beside its status" },
            link: { t: "url" },
            ask: { t: "one", of: ["ok"] },
            ok: { t: "bool", hide: true },
            ok_by: { t: "text", hide: true },
            ok_at: { t: "text", hide: true },
            done: { t: "bool", hide: true },
          },
        },
      },
      check: { t: "bool", hide: true }, // a checklist, which is the person's tasks (pages.ts)
    },
    about: `: things to read, not to do. ask: 'ok' on an item asks the person's OK for it ("Add IndexNow"): they answer OK or Not now on the dashboard (ok: true or false), and the answer comes to this thread as their message.`,
  },
  tasks: {
    name: "Tasks",
    width: "half",
    follows: false,
    fields: {
      items: {
        t: "list",
        max: 100,
        of: {
          t: "obj",
          short: "text",
          // sub (a checklist item's line under it) and body are its note too (pages.ts taskItems).
          fields: { text: { t: "text", need: true }, note: { t: "text", max: BODY_MAX }, for: { t: "text" }, done: { t: "bool" }, id: { t: "text" }, sub: { t: "text", hide: true }, body: { t: "text", hide: true } },
        },
      },
    },
    about: `: what needs doing, each a title (text, under 80 characters; a longer one is cut and the rest goes on top of its note) and a body (note). Never a checklist of your own: each item is one of the person's tasks, on their Tasks list and on this dashboard, ticked there or here alike. for: "me" when you'll do it, else it's theirs. Writing it again updates the task with that id, or one on the dashboard that looks the same, instead of adding another; done: true ticks it. ab_page_read lists them with their ids, and ab_tasks ticks them too.`,
  },
  note: {
    name: "A note",
    width: "third",
    fields: { text: { t: "text" } },
    about: ": short markdown: headings, **bold**, lists, [links](https://..), ![images](https://.. or a local image path, uploaded for you).",
  },
  doc: {
    name: "Text",
    width: "two-thirds",
    fields: { text: { t: "text" } },
    about: ": long markdown (a draft, a spec), with images as in a note.",
  },
  link: {
    name: "A link",
    width: "third",
    fields: { url: { t: "url", need: true }, title: { t: "text" }, text: { t: "text" } },
  },
  options: {
    name: "Options",
    width: "full",
    fields: {
      items: {
        t: "list",
        max: 12,
        need: true,
        of: {
          t: "obj",
          short: "name",
          fields: {
            name: { t: "text", max: 120, need: true },
            text: { t: "text" },
            pros: { t: "list", of: { t: "text" } },
            cons: { t: "list", of: { t: "text" } },
            image: { t: "url", say: "a picture of it" },
            pick: { t: "bool" },
            chosen: { t: "bool", hide: true },
          },
        },
      },
    },
    about: ": choices side by side; pick is your recommendation. The person picks one on the dashboard (chosen), and their pick comes to this thread as their message.",
  },
  diagram: {
    name: "A diagram",
    width: "full",
    follows: false,
    fields: {
      nodes: { t: "list", max: 30, need: (d) => d.mermaid == null, of: { t: "obj", short: "title", fields: { id: { t: "text", max: 40 }, title: { t: "text", max: 60, need: true }, text: { t: "text", max: 120, say: "a line under it" }, state: { t: "one", of: NODE_STATES } } } },
      edges: { t: "list", max: 60, of: { t: "obj", fields: { from: { t: "text", need: true }, to: { t: "text", need: true }, label: { t: "text", max: 40 } } } },
      mermaid: { t: "text", say: "a Mermaid diagram's source, instead of nodes and edges" },
    },
    about: ": boxes and arrows, which agentbook lays out in columns, left to right along the arrows: how something works, a cause chain, a pipeline. Edges name nodes by id (a node without one goes by its title). state: 'on' lights a box (where it broke, what matters), 'done' ticks it, 'failed' marks it red, 'off' greys it. Or any other diagram as mermaid, its Mermaid source (a sequence, a state machine, a timeline, a gantt, an ER or class diagram, a mindmap), instead of nodes and edges.",
    post: diagramPost,
  },
  html: {
    name: "A widget of its own",
    width: "half",
    follows: false,
    fields: {
      html: { t: "text", max: WIDGET_MAX, need: true },
      css: { t: "text", max: WIDGET_MAX },
      js: { t: "text", max: WIDGET_MAX },
      data: { t: "any" },
      height: { t: "num" },
    },
    about: `: a widget of your own, for what the others can't show (a calculator, a what-if, a diagram, a mockup). It runs sandboxed with no network: no fetch, no outside scripts, pictures or links that load; draw with HTML, SVG or canvas. It has no forms: a form's submit never fires, so act on a button's click. agentbook's colors (--ink, --ink-2, --ink-3, --line, --well, --card, --on-ink, --c1..--c8), font, buttons, fields and tables are already styled, light and dark: use those, never a color of your own for words or grounds. Your js reads agentbook.data (a routine can refresh data alone). What a reader sets in it (a plan picked, a slider) is agentbook.state, any JSON up to 16 KB, null at first: draw from it as you start, agentbook.setState(value) on each change, and agentbook.onState(fn) hears someone else's; it stays with the dashboard for everyone, and ab_page_read shows it to you; agentbook.ask(text) fills the dashboard's "Ask for a change" box for the person to send, agentbook.open(url) opens a web page, both only from a click. Label sample numbers, check inputs, put strings in with textContent. Its js also gets agentbook.filters and agentbook.widgets (the dashboard's others, their data), agentbook.on(fn) when they change, and agentbook.filter(id, value) to narrow the dashboard from a click. Prefer the built-in widgets when they fit.`,
    // Its code, empty if it has none, and how tall it starts, before it says how tall it is.
    post: (d) => {
      const { height, ...rest } = d;
      for (const k of ["html", "css", "js"]) rest[k] ??= "";
      const h = Math.round(height);
      return h > 0 ? { ...rest, height: Math.min(Math.max(h, 40), 1600) } : rest;
    },
  },
  filter: {
    name: "A filter",
    width: "full",
    follows: false,
    fields: {
      values: { t: "list", of: { t: "text", max: 80 }, max: 60, shape: "[..]" },
      all: { t: "text", max: 60, say: "'All services'" },
      kind: { t: "one", of: ["time"], say: "for a time filter, below" },
    },
    about: `: a row of choices that narrows the dashboard for whoever's looking (in their address, not a version). Its id is the filter's. Other widgets follow it with data.match { <filter id>: where the value is: a table's column, "series" for a chart's lines, a list item's field } or data.per { <filter id>: { <value>: data shown for it } } (a number for one service). One that follows neither says it shows all; keep per up to date when you refresh the number. A time filter: data { kind: 'time', values?: ['24h', '7d', '30d', '90d'] }, periods back from when you look; widgets follow it with match on their dates (a chart's "x", a table's date column, a list item's date field), given as 2026-10-03 or 2026-10-03T14:00, and per for numbers (uptime per period).`,
    // Its values once each. A time filter's are periods, and without any, the last 24 hours, 7, 30 and 90 days.
    post: (d, out, at) => {
      const values = [...new Set((d.values || []).map((v) => String(v).trim()).filter(Boolean))];
      if (d.kind !== "time") return { ...d, values };
      const periods = values.filter((v) => PERIOD.test(v));
      const not = values.filter((v) => !PERIOD.test(v));
      if (not.length) out.notes.push(`left out ${not.map(shown).join(", ")} from ${at}.values: a time filter's values are periods, like 24h, 7d or 2w.`);
      return { ...d, values: periods.length ? periods.slice(0, 8) : ["24h", "7d", "30d", "90d"] };
    },
  },
};
export const TYPES = Object.keys(WIDGETS);

// A diagram's nodes each with an id (its title, when it has none; made unique), and only the edges between two of
// them, once each.
function diagramPost(d: WidgetData, out: CleanOut, at: string): DiagramData {
  if (d.mermaid != null) {
    const m = mermaidOf(d.mermaid);
    if (m.error) out.errors.push(m.error.replace(/^mermaid/, `${at}.mermaid`));
    if (d.nodes || d.edges) out.notes.push(`left out ${at}.nodes and edges: a diagram is drawn from its mermaid, or from them, not both.`);
    return { mermaid: m.src || "" };
  }
  const ids = new Set<string>();
  const nodes = (d.nodes || []).map((n) => {
    let id = String(n.id ?? n.title).trim().slice(0, 40) || "node";
    for (let k = 2; ids.has(id); k++) id = `${String(n.id ?? n.title).trim().slice(0, 36)} ${k}`;
    ids.add(id);
    return { ...n, id };
  });
  const byTitle = new Map(nodes.map((n) => [String(n.title), n.id]));
  const idOf = (v: unknown): string | null => (ids.has(String(v)) ? String(v) : byTitle.get(String(v)) ?? null);
  const seen = new Set<string>();
  const edges: DiagramData["edges"] = [];
  const lost: string[] = [];
  for (const e of d.edges || []) {
    const from = idOf(e.from);
    const to = idOf(e.to);
    if (!from || !to || from === to) {
      lost.push(`${shown(e.from)} → ${shown(e.to)}`);
      continue;
    }
    if (seen.has(`${from}\n${to}`)) continue;
    seen.add(`${from}\n${to}`);
    edges.push({ from, to, ...(e.label != null && String(e.label).trim() ? { label: String(e.label).trim() } : {}) });
  }
  if (lost.length) out.notes.push(`left out ${at}.edges ${lost.slice(0, 4).join(", ")}${lost.length > 4 ? "…" : ""}: each edge goes from one node to another, by id or title.`);
  return { nodes, edges };
}

/* ---------- what agents read ---------- */

function fieldDoc(name: string, f: Field): string {
  const shape = f.shape ?? (f.t === "list" && f.of?.t === "obj" ? `[${objDoc(f.of.fields)}]` : f.t === "list" ? "[..]" : f.t === "obj" ? objDoc(f.fields) : "");
  const say = f.t === "one" ? [quoted(f.of), f.say].filter(Boolean).join(", ") : f.say;
  return `${name}${f.need ? "" : "?"}${shape ? `: ${shape}` : ""}${say ? ` (${say})` : ""}`;
}
const objDoc = (fields: Record<string, Field>): string => `{ ${Object.entries(fields).filter(([, f]) => !f.hide).map(([n, f]) => fieldDoc(n, f)).join(", ")} }`;

// The description's line for each kind: "- metric: data { value, unit?, … }." and what else to know of it.
export function widgetDocs(types: string[] = TYPES): string {
  return types
    .map((t) => {
      const about = WIDGETS[t].about || "";
      return `- ${t}: data ${objDoc(WIDGETS[t].fields)}${about.startsWith(":") ? about : `.${about ? ` ${about}` : ""}`}`;
    })
    .join("\n");
}

/* ---------- what they write ---------- */

const shown = (v: unknown): string => {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 40 ? `${s.slice(0, 39)}…` : s;
};
const either = (vals: readonly string[]): string => (vals.length < 2 ? `'${vals[0]}'` : `${vals.slice(0, -1).map((v) => `'${v}'`).join(", ")} or '${vals.at(-1)}'`);
const isObj = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);
// A scatter's point, as [x, y] or [x, y, label] too.
const pointOf = (p: unknown) => (Array.isArray(p) ? { x: p[0], y: p[1], ...(p[2] != null ? { label: p[2] } : {}) } : p);
const NUM = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);

// A value checked against its field, and what's kept of it (undefined: nothing). What's wrong goes in out.errors
// and what was cut or left out in out.notes, each saying where it is ("data.series[2].values").
function clean(f: Field, v: unknown, at: string, out: CleanOut): unknown {
  if (v == null) return f.t === "cell" || (f.t === "num" && f.null) ? null : undefined;
  const wrong = (want: string): undefined => void out.errors.push(`${at} should be ${want}, not ${shown(v)}.`);
  switch (f.t) {
    case "any":
      return v;
    case "text":
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v !== "string") return wrong("text");
      if (!f.max || v.length <= f.max) return v;
      out.notes.push(`cut ${at} to ${f.max} characters.`);
      return v.slice(0, f.max);
    case "num": {
      const n = NUM(v);
      return Number.isFinite(n) ? n : v === "" ? clean(f, null, at, out) : wrong("a number");
    }
    case "bool":
      return typeof v === "boolean" ? v : wrong("true or false");
    case "url":
      return typeof v === "string" && /^https?:\/\/\S/i.test(v.trim()) ? v.trim() : wrong("a web address (https://…)");
    case "one":
      return (f.of as readonly unknown[]).includes(v) ? v : wrong(either(f.of));
    case "status":
      if (isStatus(v)) return v;
      if (isObj(v) && isStatus(v.status)) return { status: v.status, ...(v.text != null ? { text: String(v.text) } : {}) };
      return wrong(`${either(STATUS)}, or ${statusShape}`);
    case "cell":
      if (typeof v !== "object") return typeof v === "boolean" ? String(v) : v;
      if (isObj(v) && "meter" in v && Number.isFinite(NUM(v.meter))) return { meter: Math.max(0, Math.min(100, NUM(v.meter))) };
      if (isObj(v) && (v.status == null || isStatus(v.status)) && (v.status != null || v.text != null)) return { ...(v.status ? { status: v.status } : {}), ...(v.text != null ? { text: typeof v.text === "number" ? v.text : String(v.text) } : {}) };
      return wrong(`text, a number, ${statusShape} or { meter: 0-100 }`);
    case "list": {
      if (!Array.isArray(v)) return wrong("a list");
      let list = v;
      if (f.max && list.length > f.max) {
        out.notes.push(`kept the first ${f.max} of the ${list.length} in ${at}.`);
        list = list.slice(0, f.max);
      }
      return list.map((x, i) => clean(f.of, x, `${at}[${i}]`, out)).filter((x) => x !== undefined);
    }
    case "obj":
      if (f.short && (typeof v === "string" || typeof v === "number")) return fields(f, { [f.short]: v }, at, out);
      return isObj(v) ? fields(f, v, at, out) : wrong(objDoc(f.fields));
  }
  return v;
}
// An object's fields, in the order given (so a write that changes nothing stays the same), checked.
// `f`: an object's field, or a kind of widget.
function fields(f: { fields: Record<string, Field>; more?: boolean }, v: Data, at: string, out: CleanOut): Data {
  const kept: Data = {};
  const other: string[] = [];
  for (const [name, x] of Object.entries(v)) {
    if (!Object.hasOwn(f.fields, name)) {
      if (f.more) kept[name] = x;
      else other.push(name);
      continue;
    }
    const c = clean(f.fields[name], x, `${at}.${name}`, out);
    if (c !== undefined) kept[name] = c;
  }
  for (const [name, sub] of Object.entries(f.fields)) if ((typeof sub.need === "function" ? sub.need(v) : sub.need) && v[name] === undefined) out.errors.push(`${at}.${name} is missing.`);
  if (other.length) out.notes.push(`left out ${other.map((k) => `${at}.${k}`).join(", ")}: ${other.length === 1 ? "there's no such field" : "there are no such fields"}.`);
  return kept;
}

// A widget's data, checked against its kind: what's kept of it, with out.errors and out.notes (lists of
// sentences) filled in as clean() does. at: where it is, for them ("data", or a filter value's "data.per.service.api").
export function cleanData(type: string, data: unknown, out: CleanOut, { at = "data" }: { at?: string } = {}): WidgetData {
  const k = WIDGETS[type];
  const d = isObj(data) ? data : {};
  // Checked field by field against its kind's: its kind's data.
  const kept = fields(k, k.pre ? k.pre(d) : d, at, out) as WidgetData;
  return k.post ? k.post(kept, out, at) : kept;
}
// Notes as they're told: the same note about each item of a list, once.
export const noteLines = (notes: string[]): string[] => [...new Set(notes.map((n) => n.replace(/\[\d+\]/g, "[…]")))];
