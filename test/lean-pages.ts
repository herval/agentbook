#!/usr/bin/env node
// Pages as the page's chrome sends them (server/side.ts's leanPage): their widgets without what they show, which a
// page's own screen asks for with the page, but for what its thumbnail draws (plugin/shared/thumbs.ts), a filter's
// values, and how many of its list's items wait for an OK. The thumbnail draws the same from it as from the page.
// Run: node test/lean-pages.ts

import { leanPage } from "../server/side.ts";
import { miniChartOf, miniTableBars, thumbWidgets } from "../web/lib/visual.ts";
import type { PageRow } from "../plugin/shared/api.ts";
import type { Widget, WidgetData } from "../plugin/shared/types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const at = "2026-12-13T10:00:00Z";
const by = { agent: "claude" };
const W = (id: string, type: Widget["type"], data: WidgetData, width: Widget["width"] = "quarter"): Widget => ({ id, type, title: id, width, stack: null, data, v: 1, at, by });
const rows = (n: number) => Array.from({ length: n }, (_, i) => [`svc-${i}`, (i * 37) % 101, `${i % 7} ms`]);
const long = `## What changed\n\n${"The p95 went **up** after the deploy, then back. ".repeat(80)}`;
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `Item ${i}`, note: "x".repeat(200), ...(i % 3 === 0 ? { ask: "ok" as const } : {}), ...(i % 6 === 0 ? { ok: true } : {}) }));
const page: PageRow = {
  id: "launch",
  title: "Launch",
  emoji: "🚀",
  color: null,
  about: "",
  visibility: "private",
  by,
  contributors: [],
  version: 7,
  created: at,
  updated: at,
  archived: null,
  widgets: [
    W("region", "filter", { values: ["us", "eu"], all: "Everywhere" }),
    W("p95", "metric", { value: 338, unit: "ms", series: [400, 380, 338] }),
    W("errors", "table", { columns: ["svc", "errors", "latency"], rows: rows(60), sort: "-errors" }, "half"),
    W("calls", "table", { columns: ["svc", "calls", "latency"], rows: rows(40) }),
    W("todo", "list", { items: items(30) }),
    W("frame", "html", { html: "<b>hi</b>".repeat(500) }),
    W("why", "doc", { text: long }, "half"),
    W("flow", "diagram", { nodes: Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, title: `Step ${i}` })), edges: [] }),
    W("trend", "chart", { kind: "line", x: ["a", "b", "c"], series: [{ name: "p95", values: [1, 3, 2] }] }),
    W("more", "list", { items: items(12) }, "full"),
    W("later", "note", { text: long }),
  ],
};
const lean = leanPage(page);
const ws = (p: PageRow) => Object.fromEntries(p.widgets.map((w) => [w.id, w]));
const [full, thin] = [ws(page), ws(lean)];

check(lean.lean === true && lean.widgets.map((w) => w.id).join() === page.widgets.map((w) => w.id).join(), "a page goes lean, every widget there, in its order");
check(lean.widgets.every((w) => w.title === full[w.id].title && w.type === full[w.id].type && w.width === full[w.id].width && w.v === full[w.id].v && w.at === full[w.id].at), "each with its title, type, width and version, which mentions, menus and the page's changes read");
const small = JSON.stringify(lean).length;
check(small < JSON.stringify(page).length / 3, `and it's a fraction of the page (${small} of ${JSON.stringify(page).length} characters)`);

// What the thumbnail draws (web/components/visual/PageThumb.tsx's MiniWidget), from the page and from what's sent.
const drawn = (w: Widget) => {
  const d = w.data || {};
  if (w.type === "metric") return [d.value, d.unit, d.series];
  if (w.type === "chart") return miniChartOf(d);
  if (w.type === "table") return miniTableBars(d);
  if (w.type === "list" || w.type === "tasks" || w.type === "options") return (d.items || []).slice(0, 3).map((it) => it.text || it.name || "");
  if (w.type === "doc" || w.type === "note") return String(d.text || "").replace(/[#*_`>[\]()!-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 121);
  if (w.type === "diagram") return (d.nodes || []).slice(0, 4).length;
  return null;
};
const thumbs = thumbWidgets(page);
check(thumbWidgets(lean).map((w) => w.id).join() === thumbs.map((w) => w.id).join() && thumbs.length >= 5, "its thumbnail picks the same widgets");
for (const w of thumbs) check(JSON.stringify(drawn(thin[w.id])) === JSON.stringify(drawn(w)), `and draws the ${w.type} "${w.id}" the same`);
check(thin.calls.data.rows.length === 4 && thin.errors.data.rows.length === 60, "a table sends its first four rows, all of them when it's sorted (its thumbnail draws the first four in that order)");
check(thin.todo.data.items.length === 3 && (thin.why.data.text as string).length < 700, "a list its first three items, a doc its first words");
check(JSON.stringify(thin.region) === JSON.stringify(full.region), "a filter goes whole: the page's bar offers its values");
check(JSON.stringify(thin.frame.data) === "{}" && JSON.stringify(thin.later.data) === "{}" && JSON.stringify(thin.more.data) === "{}", "what its thumbnail doesn't draw goes without what it shows");
const waiting = [...items(30), ...items(12)].filter((it) => it.ask === "ok" && !("ok" in it)).length;
check(lean.oks === waiting && waiting > 0, `its list's items waiting for an OK are counted (${waiting}), which the sidebar shows`);

const dash = { ...page, id: "dash", kind: "dashboard" as const };
const query = { ...W("latency", "metric", {}), query: { source: "datadog", lang: "metrics", text: "p95:latency{*}" } };
const queries = { ...dash, widgets: [query] };
check(leanPage(queries) === queries, "a query-only dashboard holds no saved answers to trim");
const mixed = leanPage({ ...dash, widgets: [query, ...dash.widgets] });
check(mixed.lean && mixed.oks === waiting && mixed.widgets[0].query === query.query && JSON.stringify(mixed.widgets.find((w) => w.id === "frame").data) === "{}", "a mixed dashboard keeps queries and counts approvals while trimming saved data");
const empty = { ...page, id: "empty", widgets: [] };
check(leanPage(empty) === empty, "and so does a page with nothing on it yet");
const odd = { ...page, id: "odd", widgets: [W("t", "table", { rows: "oops" as never }), W("l", "list", { items: { a: 1 } as never })] };
check(leanPage(odd).lean === true, "a page kept before widgets were checked doesn't stop the chrome");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
