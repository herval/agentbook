// A dashboard as the file its editor changes, and what was changed in there as the server takes it
// (web/components/pages/dash-files.ts), with no server and no browser: what's saved is what was typed.
import assert from "node:assert/strict";
import { dashboardWidgetFrom, widgetFrom } from "../plugin/shared/pages.ts";
import type { PageDash, Widget } from "../plugin/shared/types.ts";
import { changesOf, DASH_FILE, filesOf, NotByHand, unfinished, widgetsOf } from "../web/components/pages/dash-files.ts";

let n = 0;
const ok = (cond: unknown, label: string) => {
  assert.ok(cond, label);
  console.log(`  ok ${label}`);
  n++;
};
const is = (got: unknown, want: unknown, label: string) => {
  assert.deepEqual(got, want, label);
  console.log(`  ok ${label}`);
  n++;
};

const made = (w: object): Widget => ({ ...widgetFrom(w as never), v: 3, at: "2026-12-01T10:00:00.000Z", by: { user: "ana" } }) as Widget;
const asking = (w: object): Widget => ({ ...dashboardWidgetFrom(w as never), v: 2, at: "2026-12-01T10:00:00.000Z", by: { user: "ana" } }) as Widget;
const kinds = [
  { id: "region", type: "filter", title: "Region", data: { all: "All regions", values: ["East", "West"] } },
  { id: "m", type: "metric", title: "Requests", stack: "s", data: { value: "5,120", unit: "ms", change: "+8%", good: "up", vs: "vs yesterday", status: "warn", series: [28, null, 26], per: { region: { East: { value: 3 } } } } },
  { id: "chart", type: "chart", title: "Response time", data: { kind: "line", x: ["Mon", "Tue"], series: [{ name: "Search", values: [188, null] }], target: { value: 200, label: "Goal" }, markers: [{ x: "Tue", label: "Deploy" }], match: { region: "series" } } },
  { id: "table", type: "table", title: "Traffic", data: { columns: ["Route", "Health", "Cache"], sort: "-Route", rows: [["East", { status: "ok", text: "Healthy" }, { meter: 92 }], ["West", null, 3]] } },
  { id: "list", type: "list", title: "Decisions", data: { items: [{ text: "Warm caches", sub: "By Ana", status: "ok", link: "https://example.org/c", region: "East" }, "Just words"] } },
  { id: "note", type: "note", title: "A note", data: { text: "# One\n\nTwo" } },
  { id: "link", type: "link", title: "Reference", data: { title: "Release notes", url: "https://example.org/releases" } },
  { id: "opts", type: "options", title: "Rollout", data: { items: [{ name: "Canary", pick: true, pros: ["Limit"] }, { name: "All" }] } },
  { id: "dia", type: "diagram", title: "Path", data: { nodes: [{ id: "api", title: "API" }, { id: "index", title: "Index", state: "on" }], edges: [{ from: "api", to: "index", label: "read" }] } },
  { id: "tasks", type: "tasks", title: "Follow-up", data: {} },
  { id: "html", type: "html", title: "Block", data: { html: "<b>82%</b>", js: "1", data: { a: [1] }, height: 120 } },
];
const dash: PageDash = { datasets: { slow: { title: "Slow requests", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request{*}" } } }, vars: [] } as never;
const asked = [
  asking({ id: "q", type: "metric", title: "Average", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request{*}", dataset: "slow" }, shape: { reduce: "avg", unit: "ms" }, thresholds: { warn: 100 } }),
  asking({ id: "q2", type: "chart", title: "By service", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request{*} by {service}" }, markers: { source: "datadog", lang: "events", text: "deploy" } }),
];
const was: Widget[] = [...kinds.map(made), ...asked];
type Json = Record<string, any>;
// What an editor does to the file: `f` changes its panels.
const edited = (f: (panels: Json[]) => Json[] | void, from = was) => {
  const file = JSON.parse(filesOf(from, dash)[DASH_FILE]) as { panels: Json[] };
  const panels = f(file.panels) || file.panels;
  return widgetsOf({ [DASH_FILE]: JSON.stringify({ ...file, panels }) }, from, dash);
};
const changes = (f: (panels: Json[]) => Json[] | void) => changesOf(edited(f), was);
const at = (panels: Json[], id: string) => panels.find((p) => p.id === id)!;
// As the server puts it over what's there: its widgets then, and what it cut or left out.
const saved = (f: (panels: Json[]) => Json[] | void) => {
  const notes: string[] = [];
  const change = changes(f);
  const out = Object.fromEntries((change?.widgets || []).map((w) => [w.id, (w.shape ? dashboardWidgetFrom : widgetFrom)(w as never, (was.find((x) => x.id === (w.copy || w.id)) || null) as never, notes)])) as Record<string, Json>;
  return { change, out, notes };
};
const refused = (f: (panels: Json[]) => Json[] | void): string => {
  try {
    edited(f);
  } catch (e) {
    if (e instanceof NotByHand) return e.message;
    throw e;
  }
  return "";
};

/* ---------- there and back ---------- */

is(changes(() => {}), null, "A dashboard that nobody changed has no changes, whatever its panels are");
const file = JSON.parse(filesOf(was, dash)[DASH_FILE]) as Json;
ok(at(file.panels, "q").dataset === "slow" && at(file.panels, "q2").query.text.includes("by {service}") && file.datasets.slow.source.text === "avg:trace.http.request{*}", "What a panel asks is in the file, by its dataset's name or as its own words");
ok(!JSON.stringify(file).includes('"by":{') && !("v" in at(file.panels, "m")), "Who wrote a panel, and when, isn't");

/* ---------- what's typed is what's saved ---------- */

const m = saved((p) => void Object.assign(at(p, "m").data, { value: 12, vs: undefined, status: undefined }));
is(m.change!.widgets.map((w) => w.id), ["m"], "One that was changed goes alone");
is([m.out.m.data, m.notes], [{ value: 12, unit: "ms", change: "+8%", good: "up", series: [28, null, 26], per: { region: { East: { value: 3 } } } }, []], "A field that was emptied is gone, not left as it was");
is(saved((p) => void (at(p, "m").data.per.region.East = { value: 3, good: "", unit: "" })).out.m.data.per, { region: { East: { value: 3, good: "", unit: "" } } }, "What one value of a filter has none of stays empty for that value");
is(saved((p) => void (at(p, "table").data = { columns: ["Route"], rows: [["East"], [null], [""]] })).out.table.data, { columns: ["Route"], rows: [["East"], [null], [""]] }, "A table loses the column it was sorted by, and the sort with that");
is(saved((p) => void (at(p, "chart").data = { kind: "scatter", series: [{ name: "Files", points: [] }] })).out.chart.data, { kind: "scatter", series: [{ name: "Files", points: [] }] }, "A chart becomes dots, with none yet");
// Every kind of chart that the editor makes, with what each has of its own.
const lines = { x: ["Mon", "Tue"], series: [{ name: "Search", values: [3, null] }] };
const spans = [{ name: "Index", start: "2026-12-01", end: "2026-12-04", done: 40, after: ["Plan"] }, { name: "Plan", start: "2026-11-30T09:30", status: "ok", text: "Going" }];
for (const data of [
  { kind: "line", ...lines },
  { kind: "area", ...lines, stacked: true },
  { kind: "bar", ...lines, horizontal: true },
  { kind: "stacked", ...lines },
  { kind: "combo", x: ["Mon"], series: [{ name: "Sold", values: [3] }, { name: "Rate", values: [0.2], line: true, right: true }], right_unit: "%" },
  { kind: "scatter", series: [{ name: "Files", points: [{ x: 1, y: 2 }] }] },
  { kind: "bubble", series: [{ name: "Files", points: [{ x: 1, y: 2, size: 9, label: "a.ts" }] }], size_unit: "KB" },
  { kind: "pie", ...lines },
  { kind: "donut", ...lines, center: { value: "3", label: "in all" } },
  { kind: "funnel", ...lines },
  { kind: "waterfall", ...lines, total: "Now", good: "down" },
  { kind: "histogram", series: [{ name: "Wait", values: [1, 2, 2, 5] }], bins: 4 },
  { kind: "histogram", series: [{ name: "Wait", values: [1, 2] }], edges: [0, 5, 10] },
  { kind: "box", boxes: [{ name: "API", min: 1, q1: 2, median: 3, q3: 4, max: 5, far: [9] }] },
  { kind: "heatmap", x: ["Mon"], series: Array.from({ length: 24 }, (_, i) => ({ name: `${i}:00`, values: [i] })) },
  { kind: "calendar", x: ["2026-12-01"], series: [{ name: "Runs", values: [3] }] },
  { kind: "radar", ...lines, max: 10 },
  { kind: "multiples", ...lines },
  { kind: "treemap", parts: [{ name: "Web", id: "web" }, { name: "Search", value: 3, in: "web" }] },
  { kind: "sunburst", parts: [{ name: "Web", value: 3 }] },
  { kind: "sankey", flows: [{ from: "Visits", to: "Signed up", value: 30 }] },
  { kind: "gantt", spans },
  { kind: "states", spans },
])
  is([saved((p) => void (at(p, "chart").data = { unit: "ms", ...structuredClone(data) })), refused((p) => void (at(p, "chart").data = structuredClone(data)))].map((x) => (typeof x === "string" ? x : [x.out.chart.data, x.notes])), [[{ unit: "ms", ...data }, []], ""], `A chart of the kind ${data.kind} is saved as it was made`);
is(saved((p) => void (at(p, "table").data.formats = { Route: { kind: "currency", currency: "USD" } })).out.table.data.formats, { Route: { kind: "currency", currency: "USD" } }, "A column keeps how it shows its numbers");
is(saved((p) => void (at(p, "chart").data.series[0].before = true)).out.chart.data.series, [{ name: "Search", values: [188, null], before: true }], "A line that's the period before stays marked so");
is(saved((p) => void at(p, "list").data.items.push({ sub: "No words yet" })).out.list.data.items.at(-1), { sub: "No words yet" }, "A list's line may be without words so far");
for (const url of ["https://", "http://", "https:/", "h", ""]) is(saved((p) => void (at(p, "link").data.url = url)).out.link.data, { title: "Release notes" }, `A link that says only “${url}” is one without an address`);
is(saved((p) => void (at(p, "dia").data = { mermaid: " " })).out.dia.data, { nodes: [], edges: [] }, "A diagram to be written in Mermaid, with nothing written yet, is one without boxes");
is(saved((p) => void (at(p, "tasks").title = "To do")).change!.widgets, [{ id: "tasks", type: "tasks", title: "To do", width: "half", stack: null, data: {} }], "Tasks are the person's own: only the panel's title and place go");

/* ---------- new ones, gone ones, their order ---------- */

const more = saved((p) => [{ id: "new", type: "note", title: "Later", width: "full", data: { text: "" } }, ...p.filter(({ id }) => id !== "opts" && id !== "q2")]);
is([more.change!.remove, more.change!.order!.slice(0, 3), more.change!.widgets.map((w) => w.id)], [["opts", "q2"], ["new", "region", "m"], ["new"]], "A new one goes whole, those taken out by their ids, and the order as it's now");
is(changes((p) => p.filter(({ id }) => id !== "opts"))!.order, undefined, "Taking one out alone says no order");
is(changes((p) => [p[1], p[0], ...p.slice(2)])!.widgets, [], "Moving one sends the order, and no panel");

/* ---------- a panel that asks a source ---------- */

const look = saved((p) => void Object.assign(at(p, "q"), { title: "Mean", width: "half", shape: { reduce: "max" }, thresholds: undefined }));
is([look.out.q.title, look.out.q.width, look.out.q.shape, look.out.q.thresholds, look.out.q.query, look.notes], ["Mean", "half", { reduce: "max" }, undefined, asked[0].query, []], "How its answer shows is the person's to change; what it asks stays");
ok(!JSON.stringify(look.change).includes("avg:trace"), "…and never goes from the page");
const copy = saved((p) => [...p, { ...structuredClone(at(p, "q2")), id: "q2-copy", title: "By service, again" }]);
is([copy.change!.widgets[0].copy, copy.out["q2-copy"].query, copy.out["q2-copy"].markers], ["q2", asked[1].query, asked[1].markers], "A copy of one says which, and asks the same");
for (const f of [(p: Json[]) => void (at(p, "q2").query.text = "other"), (p: Json[]) => void (at(p, "q").dataset = "fast"), (p: Json[]) => void delete at(p, "q").dataset, (p: Json[]) => void (at(p, "note").query = { source: "datadog", text: "x" })]) ok(/^Ask an agent to change what “.+” asks\.$/.test(refused(f)), `What a panel asks isn't changed by hand: ${refused(f)}`);

/* ---------- what wouldn't be kept isn't taken ---------- */

for (const [f, says] of [
  [(p) => void (at(p, "chart").data.series[0].name = "x".repeat(61)), "A name can have 60 characters at most."],
  [(p) => void (at(p, "chart").data.x[0] = "x".repeat(41)), "A label can have 40 characters at most."],
  [(p) => void (at(p, "chart").data.series = Array.from({ length: 9 }, (_, i) => ({ name: `S${i}`, values: [1] }))), "A panel can have 8 series at most."],
  [(p) => void (at(p, "chart").data = { kind: "heatmap", x: ["Mon"], series: Array.from({ length: 61 }, (_, i) => ({ name: `S${i}`, values: [1] })) }), "A panel can have 60 series at most."],
  [(p) => void (at(p, "q2").shape = { kind: "pie" }), "A chart that asks for its numbers can be lines, an area, bars or stacked bars."],
  [(p) => void (at(p, "q2").shape = { horizontal: true }), "A chart that asks for its numbers can be lines, an area, bars or stacked bars."],
  [(p) => void (at(p, "region").data.multiple = true), "A filter here takes one value at a time."],
  [(p) => void (at(p, "region").data = { kind: "search" }), "A filter here has choices. Words can't be typed in one."],
  [(p) => void (at(p, "list").data.items[0].text = "x".repeat(501)), "A line can have 500 characters at most."],
  [(p) => void (at(p, "opts").data.items = Array.from({ length: 13 }, (_, i) => ({ name: `O${i}` }))), "A panel can have 12 options at most."],
  [(p) => void (at(p, "m").data.sparkle = 1), "“sparkle” can't be kept: this kind of panel has no such field."],
  [(p) => void (at(p, "dia").data = { mermaid: "flowchart LR\n".padEnd(10002, "x") }), "A diagram can have 10000 characters at most."],
  [(p) => void (at(p, "note").data.text = "é".repeat(210 * 1024)), "A panel can have 200 KB at most."],
] as [(p: Json[]) => void, string][]) is(refused(f), says, `Not taken: ${says}`);
is(refused((p) => void (at(p, "list").data.items[0].owner = "ana")), "", "A list's line can have any field, for a filter to match");
is(unfinished(changes((p) => void (at(p, "dia").data = { mermaid: "A --> B" }))!), "“Path” has to start with the kind of diagram, such as flowchart LR.", "A Mermaid diagram that doesn't say which kind isn't saved, and its panel is named");
is(unfinished(changes((p) => void (at(p, "dia").data = { mermaid: "flowchart LR\n A --> B" }))!), "", "…and one that does is");

/* ---------- at random ---------- */

// Fields taken out, put in and changed: whatever is typed, the server has just that.
const rand = (s: number) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let x = Math.imul(s ^ (s >>> 15), 1 | s);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
const VALUES: Record<string, unknown[]> = { value: [1, "2", "", "5,120"], unit: ["ms", "", "%"], change: ["+1%", ""], good: ["up", "down"], vs: ["last week", ""], status: ["ok", "bad", { status: "warn", text: "Slow" }], series: [[], [1, null, 3], [0]] };
let tried = 0;
for (let seed = 1; seed <= 2000; seed++) {
  const r = rand(seed);
  const one = (list: unknown[]) => structuredClone(list[Math.floor(r() * list.length)]);
  let want: Json = {};
  const { out, notes } = saved((p) => {
    const d = at(p, "m").data as Json;
    for (const k of Object.keys(VALUES)) if (r() < 0.4) r() < 0.4 && k !== "value" ? delete d[k] : (d[k] = one(VALUES[k]));
    if (r() < 0.2) delete d.per;
    want = structuredClone(d);
  });
  const got = out.m?.data ?? was.find((w) => w.id === "m")!.data;
  assert.deepEqual([Object.fromEntries(Object.entries(got).sort()), notes], [Object.fromEntries(Object.entries(want).sort()), []], `seed ${seed}`);
  tried++;
}
ok(tried === 2000, "2,000 numbers changed at random are saved as they were typed");

console.log(`\nAll ${n} passed`);
