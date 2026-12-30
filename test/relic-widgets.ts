#!/usr/bin/env node
// Real saved widgets in Agent Book. The package draws the panels, the app supplies
// the current route, permissions, Markdown links, task rows and isolated frames.
import { check, start, until } from "./harness-chrome.ts";

const t = await start("relic-widgets", 7980, 15);
const { req, cookie } = t;
const table = (edge: number) => ({
  columns: ["Route", "Requests", "Health", "Cache"],
  rows: [["Catalog", 1840, { status: "ok", text: "Healthy" }, { meter: 92 }],
    ["Search", edge, { status: "warn", text: "Slow" }, { meter: 78 }],
    ["Checkout", 960, { status: "ok", text: "Healthy" }, { meter: 88 }]],
});
const widgets = [
  { id: "region", type: "filter", title: "Region", width: "full", data: { all: "All regions", values: ["East", "West"] } },
  { id: "volume", type: "metric", title: "Requests", width: "third", stack: "stats",
    data: { value: "5,120", change: "+8%", good: "up", vs: "vs yesterday", series: [28, 32, 26, 41, 28, 32, 46, 47, 52],
      per: { region: { East: { value: "3,020" }, West: { value: "2,100" } } } } },
  { id: "response", type: "chart", title: "Response time", width: "two-thirds", data: {
    kind: "line", unit: "ms", x: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    series: [{ name: "Search", values: [188, 207, 168, 217, 282, 229, 245] },
      { name: "Catalog", values: [149, 137, 165, 168, 140, 125, 146] }],
    target: { value: 250, label: "250 ms" },
  } },
  { id: "brief", type: "note", title: "Highlights", width: "third", stack: "stats",
    data: { text: "**Search** crossed 250 ms on Friday. Catalog stayed below 170 ms." } },
  { id: "routes", type: "table", title: "Traffic", width: "half", data: table(2320) },
  { id: "pipeline", type: "diagram", title: "Search path", width: "half", data: {
    nodes: [{ id: "api", title: "API", state: "done" }, { id: "index", title: "Index", state: "on" }],
    edges: [{ from: "api", to: "index", label: "read" }] } },
  { id: "strategy", type: "options", title: "Rollout", width: "half", data: { items: [
    { name: "Canary", pick: true, pros: ["Limit exposure"], cons: ["Extra step"] },
    { name: "All regions", pros: ["Faster rollout"], cons: ["Wider impact"] },
  ] } },
  { id: "release", type: "list", title: "Decisions", width: "half", data: { items: [
    { text: "Warm caches", status: "ok", label: "Ready" }, { text: "Roll out the search index", ask: "ok" },
  ] } },
  { id: "todo", type: "tasks", title: "Follow-up", width: "half", data: { items: [{ text: "Check the error budget" }] } },
  { id: "guide", type: "doc", title: "Runbook", width: "half", data: { text: "### Verification\n\nCheck **Search** and compare p95 across regions." } },
  { id: "ref", type: "link", title: "Reference", width: "half", data: { title: "Release notes", url: "https://example.org/releases" } },
  { id: "budget", type: "html", title: "Error budget", width: "half",
    data: { html: "<strong id='total'>82% remaining</strong>", height: 120 } },
];
try {
  const created = await req("POST", "/api/procs/box-1/pages", { body: { title: "Service health", widgets } });
  check(created.status === 200 && !!created.id, "one grid with all twelve panel types", created.text.slice(0, 400));
  if (!created.id) throw Error("Missing grid");
  const page = "#/pages/" + created.id + "?full=1";
  const tab = await t.openTab(cookie, 1280, 1380);
  const ready = 'document.querySelectorAll(".wg-grid .wg[data-wid]").length === 12 && !!document.querySelector(".wg .or-chart svg")';
  await tab.go(page);
  check(await until(() => tab.js(ready), 8000), "all twelve panels render", String(await tab.js("document.body.innerText")).slice(0, 490));
  const has = (selector: string) => tab.js("!!document.querySelector(" + JSON.stringify(selector) + ")");
  check(await has('.wg-col[data-span="4"] > [data-wid=volume] + [data-wid=brief] .wg-text strong'), "stack placement follows the first member, including non-adjacent members");
  check(await has('[data-wid=guide] .wg-text .doc strong'), "documents use Agent Book Markdown");
  check(await has('[data-wid=ref] .or-link-card a[href="https://example.org/releases"][rel~="noopener"]'), "link cards use safe external anchors");
  check(await has('[data-wid=pipeline] .or-diagram [data-state=on]') && await has(".or-diagram .or-edge"), "the shared diagram uses Agent Book geometry");
  check(await until(() => has('.wg--html iframe.wg-frame[sandbox="allow-scripts"]'), 4000), "HTML runs in the host's isolated frame");
  check(await until(() => has(".wg--tasks .task-list li"), 4000), "the task list shows native task rows");
  check(await has('[data-wid=routes] .or-scroll td[data-bar]') && await has('meter[value="78"]') && await has('.or-status[data-status=warn]'), "bars, meters and status labels survive the table adapter");
  const fits = 'document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll(".wg-grid .wg")].every(w => w.scrollWidth <= w.clientWidth + 1)';
  check(await tab.js(fits), "desktop panels fit");
  check(await tab.js('!performance.getEntriesByType("resource").some(e => /\\/relic\\/|\\/panels$/.test(e.name))'), "saved widgets fetch neither the whole reader nor connector results");
  check(await tab.js('document.querySelector(".or-chart-target text")?.textContent === "250 ms"'), "a target that includes a value needs only one unit");
  await tab.shot("widgets-desktop");

  const sort = "[data-wid=routes] th:nth-child(2) button";
  const first = () => tab.js('document.querySelector("[data-wid=routes] tbody tr td")?.textContent');
  await tab.click(sort);
  check(await first() === "Search" && await has('th[aria-sort="descending"]'), "numbers sort largest first");
  await req("POST", "/api/procs/box-1/pages", { body: { page: created.id, widgets: [{ id: "routes", data: table(2380) }] } });
  check(await until(() => tab.js('document.querySelector("[data-wid=routes] tbody tr")?.innerText.includes("2380")'), 6000), "an update keeps the selected order");
  await tab.click(sort);
  check(await first() === "Checkout" && await has('th[aria-sort="ascending"]'), "second click reverses the sort");
  await tab.click(sort);
  check(await first() === "Catalog" && !(await has('[data-wid=routes] th[aria-sort]')), "third click restores the supplied order");
  await tab.click(".or-filter button:nth-child(2)");
  check(await until(() => tab.js('location.hash.includes("East") && document.querySelector(".or-figure").innerText.includes("3,020")'), 4000), "selecting a region changes the route and metric");
  await tab.click(".or-filter button:first-child");
  check(await until(() => tab.js('document.querySelector(".or-figure").innerText.includes("5,120")'), 4000), "clearing the filter restores the saved value");
  await tab.click(".or-list .or-item-actions button:first-child");
  check(await until(() => tab.js('document.querySelector(".or-list .or-decision")?.innerText.includes("Approved")'), 5000), "approval round-trips through the page API");
  const pick = ".or-options-grid > div:nth-child(2) button";
  await tab.click(pick);
  check(await until(() => has(pick + ':enabled[aria-pressed="true"]'), 5000), "an option can be picked");
  await tab.shot("widgets-actions");
  await tab.click(pick);
  check(await until(() => has(pick + ':enabled[aria-pressed="false"]'), 5000), "a pick can be withdrawn");
  await tab.click(".wg--tasks .task-list button.tick-box");
  // A just-completed row remains in place until the page closes.
  check(await until(() => has('.wg--tasks .task-list button[aria-label="Not done"]'), 4500), "a task can be completed in place");
  // Full screen hides the editor. Return to the standard page with the same saved state.
  await tab.go("#/pages/" + created.id);
  check(await until(() => has(".wg--tasks .tasks-foot"), 5000), "the completed task survives reloading the grid");
  check(await until(() => has(".pg-edit"), 5000) && await tab.click(".pg-edit"), "the owner can start editing");
  check(await until(() => has(".or-dash .or-card .or-tools"), 10000) && !await has(".or-item-actions"), "editing suppresses decision controls");
  for (const width of [390, 320]) {
    const phone = await t.openTab(cookie, width, 844);
    if (width === 390) await phone.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    await phone.go(page);
    check(await until(() => phone.js(ready + " && " + fits), 6000), width + "px panels stay inside their cards", JSON.stringify(await phone.js('[...document.querySelectorAll(".wg-grid .wg")].filter(w=>w.scrollWidth>w.clientWidth+1).map(w=>w.dataset.wid)')));
    await phone.shot("widgets-" + width);
  }
  // A thread accepts six of the same widget types. Object rows cover older attachments.
  const attachments = [
    { key: "lat", type: "metric", title: "Duration", data: { value: 142, unit: "ms", series: [180, 163, 142] } },
    { key: "summary", type: "note", data: { text: "**Healthy**" } },
    { key: "source", type: "link", data: { title: "Release notes", url: "https://example.org/releases" } },
    { key: "counts", type: "table", data: { columns: ["Service", "Total"], sort: "-Total", rows: [{ Service: "Web", Total: 2 }, { Service: "API", Total: 5 }] } },
    { key: "trend", type: "chart", data: { kind: "bar", x: ["API", "Web"], series: [{ name: "Total", values: [5, 2] }] } },
    { key: "flow", type: "diagram", data: { nodes: [{ id: "web", title: "Web" }, { id: "api", title: "API" }], edges: [{ from: "web", to: "api" }] } },
  ];
  for (const body of attachments) {
    const attached = await req("POST", "/api/procs/box-1/attachments", { body });
    if (attached.status !== 200) throw Error(attached.text);
  }
  await tab.go("#/threads/sess-a");
  check(await until(() => has(".att-metric .or-figure"), 5000), "thread results include a shared metric", String(await tab.js("document.body.innerText")).slice(0, 320));
  check(await has(".att-note .att-text strong") && await has('.or-link-card a[rel~="noopener"]'), "thread notes and links use shared renderers");
  check(await has(".att-chart .or-plot-svg") && await has(".att-dia .or-diagram svg"), "thread charts and diagrams use shared renderers");
  check(await tab.js('document.querySelector(".att .or-scroll tbody td")?.textContent === "API" && !document.querySelector(".att .or-scroll th button")'), "object rows keep the attachment sort and read-only headers");
  await tab.shot("widgets-thread");
  check(!t.errors.length, "no browser errors", t.errors.join("\n"));
} catch (error) {
  check(false, "completed browser checks", String((error as Error)?.stack || error));
} finally {
  await t.end();
}
