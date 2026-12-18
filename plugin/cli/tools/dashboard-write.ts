import { tool, text, notesText } from "./tool.ts";
import { pageTaskLines, widgetStates, withWidgetImages } from "../widget-write.ts";
import { TYPES, WIDTHS } from "../../shared/widgets.ts";
import { RANGES, SHAPES } from "../../shared/dashboards.ts";
import { PAGE_WIDGETS } from "../../shared/pages.ts";

export default tool({
  name: "ab_dashboard_write",
  description: `Make or change a dashboard. Mix saved data and connector queries on one grid of up to ${PAGE_WIDGETS} widgets. New dashboards start private. Each change creates a restorable version.
- To create, give title and panels. To edit, give dashboard (the id from ab_page_list, including existing pages) and just the changes. Read first with ab_page_read. Keep stable ids. Omitted panels stay. Use remove: [ids] and order: [ids].
- Each panel is { id, type, title, width?, stack?, data OR query }. Widths: ${Object.keys(WIDTHS).join(", ")}. Partial edits keep the source. To replace a query with saved data send query: null and data explicitly.
- Saved widgets use the same data fields as ab_page_write (${TYPES.join(", ")}). Data merges by key. Examples: metric data { value: 52, series: [47, 50, 52] } draws a sparkline, note data { text: "Weekly summary" } takes Markdown, tasks data { items: [{ text: "Review" }] } creates real Tasks. Use a filter with data.match or data.per for local choices. Agents and routines can update saved widgets by id.
- Connector panels (metric, chart, table, list, html) use query: { source, lang, text, ... }, shape?, thresholds?, markers?. Agentbook fetches answers for the selected range and variables. Only saved widgets can be kept by a routine.
- query.source is a connector's id and lang one of its languages, from ab_source list, which says what each language takes besides text (Datadog's metrics take queries and a formula; spans, compute, by and limit). Try a query with ab_source query first.
- A query's variables: $from, $to and $interval (filled for the range shown), and each of vars: [{ id, label, values: [..], default, multi? }], which the person picks from at the top ("*" is all of them). One with too many values to list has a rule for what's typed instead: rule: { pattern: '[a-z-]{2,40}' } (the whole value) or { type: 'number', minimum, maximum }, with values as suggestions if you like. Whoever sees the dashboard can ask for anything the rule lets. Write them where the language takes a value: {env:$env, service:$service}.
- datasets: { <name>: { title, query } } names a query that several panels draw: their query is { dataset: '<name>' }, the source is asked once, and changing it there changes each of them. null takes one off.
- shape, by type: ${Object.entries(SHAPES).map(([t, f]) => `${t}: { ${Object.entries(f).map(([k, d]) => `${k}${d.of ? ` (${d.of.join("|")})` : ""}${d.say ? `: ${d.say}` : ""}`).join("; ")} }`).join(". ")}.
- type html is for a drawing the others can't make (a map, a funnel, a calendar of days): shape.html, css and js are an html widget's, run in a frame with no network, with agentbook's colors (--ink, --ink-2, --line, --well, --c1..--c8, light and dark) and everything an html widget has. Draw from agentbook.data in agentbook.on(fn), which runs with each answer; agentbook.data is null until the first.
- thresholds: { warn, bad }: a number goes amber then red past them (below them when bad is below warn), a chart draws the line, a table's last number column colours its cells. markers: a chart's events, as a query ({ source, lang: "events", text }).
- range: the one it opens on (${RANGES.join(", ")}; 24h by default).
- A custom layout can read maintained widgets directly. See ab_artifact_guide, topic dashboard.
Each new or changed query runs once, for the range it opens on and the variables' defaults, and the answer says what each drew. A write whose panels fail isn't saved: fix the query, or keep_failing: true saves it anyway (a source that's down). test: true runs them without saving anything.`,
  inputSchema: {
    type: "object",
    properties: {
      dashboard: { type: "string", description: "The dashboard's id, to change one. Leave it out with a title to make one." },
      title: { type: "string", description: "Its title, like 'Checkout health'. Required to make one." },
      emoji: { type: "string", description: "One emoji for it." },
      about: { type: "string", description: "A sentence on what it shows." },
      vars: { type: "array", items: { type: "object" }, description: "Its variables, all of them: [{ id: 'env', label: 'Env', values: ['prod', 'staging'], default: 'prod' }]." },
      datasets: { type: "object", description: "Queries several panels draw, by name: { slow: { title: 'Response time', query: { source, lang, text } } }. Added to the ones it has; null takes one off." },
      range: { type: "string", description: "The range it opens on: '24h' by default." },
      states: widgetStates,
      panels: { type: "array", items: { type: "object" }, description: "Widgets by id. Give data for a saved widget or query for a connector panel." },
      remove: { type: "array", items: { type: "string" }, description: "Ids of panels to take off." },
      order: { type: "array", items: { type: "string" }, description: "Panel ids in the order they should be." },
      summary: { type: "string", description: "What this version changed, past tense: 'Added errors by service'." },
      test: { type: "boolean", description: "Run its new and changed panels and say what each drew, saving nothing." },
      keep_failing: { type: "boolean", description: "Save it even if a panel fails its test run." },
    },
  },
  brief: "ab_dashboard_write: one dashboard with saved widgets (agent updates, routines, notes, Tasks, approvals, filters) and live connector queries (ab_source). Use data or query per panel. Read with ab_page_read first.",
  async run(args, ctx) {
    const { widgets: panels, unseen } = args.test ? { widgets: args.panels, unseen: "" } : await withWidgetImages(args.panels, ctx);
    const r = await ctx.call("POST", "/dashboards", { dashboard: args.dashboard, title: args.title, emoji: args.emoji, about: args.about, vars: args.vars, datasets: args.datasets, range: args.range, panels, states: args.states, remove: args.remove, order: args.order, summary: args.summary, test: args.test, keep_failing: args.keep_failing }, { timeout: 90000 });
    const ran = r.tests?.lines?.length ? `\n${r.test ? "Tested queries" : "New and changed queries ran"} for ${r.tests.view?.range || "its range"}${Object.keys(r.tests.view?.vars || {}).length ? ` with ${JSON.stringify(r.tests.view.vars)}` : ""}:\n${r.tests.lines.map((l) => `- ${l}`).join("\n")}` : "";
    const trimmed = pageTaskLines(r) + notesText(r.notes) + unseen;
    if (r.test) return text(`Nothing saved (a test).${ran}${trimmed}`);
    if (r.created) return text(`Made the dashboard "${r.id}" (v1): ${r.url}\nIt's private until the person shares it. Change it with dashboard: "${r.id}".${ran}${trimmed}`);
    return text(`${r.changed ? `Saved v${r.version} of "${r.id}"` : `No new version of "${r.id}" (v${r.version})`}: ${r.url}${ran}${trimmed}`);
  },
});
