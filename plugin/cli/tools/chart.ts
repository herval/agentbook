import { shape } from "./shaped.ts";
import { CHART_KINDS } from "../../shared/widgets.ts";

export default shape({
  name: "ab_chart",
  description: "A chart on the reply that ends your turn, for when the answer is a shape (where it jumped, which is biggest, what goes with what, how far off the target), instead of a table of numbers. Pick the kind by the question. Over time: line (the default) or area. Which is biggest: bar (side by side; horizontal: true for long names) or stacked (each series a part of its x's total). Two scales: combo (bars and lines). What goes with what: scatter (a dot per point, numbers on both axes) or bubble (with a size). Parts of a whole: pie or donut, treemap or sunburst for parts in parts. What's left at each step: funnel. What made it go up or down: waterfall. How values spread: histogram or box. Stronger and weaker, in a grid: heatmap, or calendar for days. A profile: radar. The same line for many: multiples. How much goes where: sankey. What's planned when: gantt. Which state, and for how long: states. line, bar, stacked and scatter are all here; before the first of any other, read ab_artifact_guide, topic charts, which says what each takes, with an example. A dashed target line and markers at the moments that matter (\"a41c9e deployed\") go on those with an x and a y. Dates as x labels (2026-10-03, or 2026-10-03T14:00) show as \"Oct 3\". Up to 8 series, 4 read well; up to 400 points each. Calling it again replaces it. To keep one in view on your thread and update it, ab_attach it; on a dashboard, it's the chart widget.",
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", description: "What it shows: \"p95 latency, last 14 days\"." },
      kind: { type: "string", enum: CHART_KINDS, description: "line by default." },
      x: { type: "array", maxItems: 400, items: { type: "string" }, description: "The labels along the bottom, one for each value: dates, versions, names. Not for points, nor for the kinds with a list of their own." },
      series: {
        type: "array",
        maxItems: 60,
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            values: { type: "array", maxItems: 400, items: { type: "number" }, description: "One for each x label." },
            points: { type: "array", maxItems: 400, items: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, size: { type: "number", description: "A bubble's." }, label: { type: "string", description: "What it is: \"erp-sync\". A few labels show beside their dots." } }, required: ["x", "y"] }, description: "A scatter's or a bubble's, instead of values." },
            line: { type: "boolean", description: "In a combo: a line, over the others' bars." },
            right: { type: "boolean", description: "In a combo: by a scale of its own, at the right." },
          },
        },
        description: "What most kinds draw.",
      },
      unit: { type: "string", description: "The values' (a scatter's y): \"ms\", \"%\", \"€\"." },
      x_unit: { type: "string", description: "A scatter's x: \"lines\"." },
      target: { type: "object", properties: { value: { type: "number" }, label: { type: "string", description: "\"SLO 300 ms\"." } }, required: ["value"] },
      markers: { type: "array", maxItems: 6, items: { type: "object", properties: { x: { type: "string", description: "One of the x labels (a scatter's: a number; a gantt's: a day)." }, label: { type: "string", description: "What happened then: \"a41c9e deployed\"." } }, required: ["x"] } },
      boxes: { type: "array", maxItems: 60, items: { type: "object" }, description: "A box plot's." },
      parts: { type: "array", maxItems: 400, items: { type: "object" }, description: "A treemap's or a sunburst's." },
      flows: { type: "array", maxItems: 200, items: { type: "object" }, description: "A sankey's." },
      spans: { type: "array", maxItems: 400, items: { type: "object" }, description: "A gantt's or a states chart's." },
      more: { type: "object", description: "What else the kind takes, by topic charts: horizontal, stacked, right_unit, size_unit, center, total, good, bins, edges, max." },
    },
  },
  part: ({ more, ...args }) => ({ chart: { ...(more as object | undefined), ...args } }),
  said: "They show on the reply that ends your turn.",
});
