#!/usr/bin/env node
// Every kind of chart an agent can make (plugin/shared/widgets.ts), on a reply (ab_chart), a thread and a dashboard: each
// is taken with what it has, drawn by @open-relics/react, and the guide's examples (ab_artifact_guide, topic charts) are
// ones that work. What's missing or won't show is said. No server and no browser.
// Run: node test/charts.ts

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Chart } from "@open-relics/react";
import guide from "../plugin/cli/tools/artifact-guide.ts";
import chartTool from "../plugin/cli/tools/chart.ts";
import { shapeOf } from "../plugin/shared/shapes.ts";
import { CHART_KINDS, cleanData, widgetDocs } from "../plugin/shared/widgets.ts";

type Json = Record<string, any>;
let failures = 0;
const check = (cond: unknown, label: string, detail: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond || !detail ? "" : `\n      ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  if (!cond) failures++;
};
// As the tool sends one, and the server takes it.
const sent = async (args: Json): Promise<Json> => {
  let body: Json = {};
  await chartTool.run(args as never, { call: async (_m: string, _p: string, b: Json) => ((body = b), {}), who: {} } as never);
  return shapeOf(JSON.parse(JSON.stringify(body)) as never) as Json;
};
const drawn = (data: Json): string => renderToStaticMarkup(createElement(Chart, { data, title: "One" } as never));
const isDrawn = (html: string): boolean => /<svg/.test(html) && (html.match(/<(path|rect|circle|line|polygon|polyline)\b/g) || []).length > 0;

const lines = { x: ["Mon", "Tue"], series: [{ name: "Search", values: [3, 5] }] };
const spans = [{ name: "Plan", start: "2026-12-01", end: "2026-12-04" }, { name: "Build", start: "2026-12-05T09:30", status: "ok", text: "Going", after: ["Plan"] }];
const KINDS: Record<string, Json> = {
  line: lines, area: { ...lines, more: { stacked: true } }, bar: { ...lines, more: { horizontal: true } }, stacked: lines, pie: lines, funnel: lines, radar: { ...lines, x: ["A", "B", "C"], series: [{ name: "Huila", values: [3, 5, 4] }], more: { max: 10 } }, multiples: lines, heatmap: lines,
  combo: { x: ["Mon", "Tue"], series: [{ name: "Sold", values: [3, 4] }, { name: "Rate", values: [20, 30], line: true, right: true }], more: { right_unit: "%" } },
  donut: { ...lines, more: { center: { value: "8", label: "in all" } } },
  waterfall: { ...lines, more: { total: "Now", good: "up" } },
  histogram: { series: [{ name: "Wait", values: [1, 2, 2, 5] }], more: { bins: 4 } },
  calendar: { x: ["2026-12-01", "2026-12-02"], series: [{ name: "Runs", values: [3, 1] }] },
  scatter: { series: [{ name: "Files", points: [[1, 2, "a.ts"], [3, 5]] }] },
  bubble: { series: [{ name: "Files", points: [{ x: 1, y: 2, size: 9 }, { x: 2, y: 3, size: 4 }] }], more: { size_unit: "KB" } },
  box: { boxes: [{ name: "API", min: 1, q1: 2, median: 3, q3: 4, max: 5, far: [9] }] },
  treemap: { parts: [{ name: "Web" }, { name: "Search", value: 3, in: "Web" }] },
  sunburst: { parts: [{ name: "Web" }, { name: "Search", value: 3, in: "Web" }] },
  sankey: { flows: [{ from: "Visits", to: "Signed up", value: 30 }] },
  gantt: { spans, markers: [{ x: "2026-12-03", label: "Keys" }] },
  states: { spans },
};
check(CHART_KINDS.length === 22 && CHART_KINDS.every((k) => KINDS[k]) && (chartTool.inputSchema as Json).properties.kind.enum === CHART_KINDS, "there are 22, and ab_chart takes them all");
for (const kind of CHART_KINDS) {
  const { more, ...args } = KINDS[kind];
  const r = await sent({ title: "One", kind, ...args, more });
  const chart = r.shape?.chart;
  check(chart?.kind === kind && !r.notes?.length && Object.keys({ ...args, ...more }).every((k) => chart[k] !== undefined) && isDrawn(drawn(chart)), `${kind}: taken whole on a reply, and drawn`, r.error || r.notes || chart);
}

const topic = String(((await guide.run({ topic: "charts" }, {} as never)) as { content: { text: string }[] }).content[0].text);
const examples = topic.split("\n").filter((l) => l.startsWith("{ \"kind\"")).map((l) => JSON.parse(l) as Json);
check(examples.length === 7 && CHART_KINDS.every((k) => new RegExp(`\\b${k}\\b`).test(topic)), "the guide's topic charts names every kind", examples.length);
for (const e of examples) {
  const out = { errors: [] as string[], notes: [] as string[] };
  const kept = cleanData("chart", e, out);
  check(!out.errors.length && !out.notes.length && JSON.stringify(kept) === JSON.stringify(e) && isDrawn(drawn(kept as Json)), `its ${e.kind} can be made as it's written, and is drawn`, [...out.errors, ...out.notes].join(" "));
}
check(CHART_KINDS.every((k) => widgetDocs(["chart"]).includes(`'${k}'`)) && /topic charts/.test(widgetDocs(["chart"])) && /topic charts/.test(chartTool.description), "ab_attach, ab_page_write and ab_chart name them, and say where to read what each takes");

/* ---------- what's wrong in one ---------- */
for (const [args, says, label] of [
  [{ kind: "gauge", ...lines }, /chart\.kind should be 'line', 'area'/, "a kind there isn't"],
  [{ kind: "gantt", ...lines }, /a gantt needs spans: .*topic charts/, "a gantt with a line's numbers"],
  [{ kind: "sankey", flows: [{ from: "A", value: 3 }] }, /chart\.flows\[0\]\.to is missing/, "a flow to nowhere"],
  [{ kind: "bubble", series: [{ name: "A", values: [1] }] }, /points is missing: a bubble's/, "a bubble with values"],
  [{ kind: "pie", series: [{ name: "A", values: [1] }] }, /chart needs x/, "a pie with no names for its parts"],
  [{}, /chart needs x/, "nothing at all"],
] as [Json, RegExp, string][]) {
  const r = await sent(args);
  check(says.test(r.error || ""), `refused, with why: ${label}`, r);
}
for (const [args, says, label] of [
  [{ kind: "pie", x: ["A"], series: [{ name: "One", values: [1] }, { name: "Two", values: [2] }] }, /a pie draws one series/, "a pie's second series"],
  [{ kind: "calendar", x: ["Mon"], series: [{ name: "Runs", values: [1] }] }, /labels are days/, "a calendar's label that's no day"],
  [{ kind: "gantt", spans: [{ name: "Plan", start: "soon" }] }, /"soon" is no day or time/, "a start that's no day"],
  [{ kind: "box", boxes: [{ name: "A", min: 1 }] }, /chart\.boxes\[.\] has no q1, median, q3, max/, "a box without its quarters"],
  [{ kind: "sankey", flows: [{ from: "A", to: "B" }] }, /chart\.flows\[.\] has no value/, "a flow without how much"],
  [{ kind: "line", x: ["Mon"], series: [{ name: "A", values: [1, 2] }] }, /only the first 1 show/, "more values than labels"],
] as [Json, RegExp, string][]) {
  const r = await sent(args);
  check(!r.error && says.test((r.notes || []).join(" ")), `taken, with what doesn't show: ${label}`, r);
}

// One half filled in a dashboard's editor is kept, and what was kept is taken again with the next change.
for (const d of [{ kind: "box", boxes: [{ name: "A", min: null }] }, { kind: "sankey", flows: [{ from: "A", to: "", value: null }] }, { kind: "treemap", parts: [{ name: "", value: null }] }, { kind: "gantt", spans: [{ name: "", start: "" }] }, { kind: "states", spans: [] }]) {
  const out = { errors: [] as string[], notes: [] as string[] };
  cleanData("chart", cleanData("chart", d, out) as Json, out);
  check(!out.errors.length, `a ${d.kind} half filled in is kept`, out.errors.join(" "));
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
