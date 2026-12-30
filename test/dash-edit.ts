#!/usr/bin/env node
// A dashboard edited by hand, in a real browser (web/components/pages/DashEdit.tsx over @open-relics/react's editor):
// typed in where it is, undone, moved, a query's panel shown another way with its real numbers, a live block shown as
// it's written, and one version for all of it when it's saved, with what an agent wrote meanwhile still there. And who
// may do what, asked of the server without a browser.
// Run: node test/dash-edit.ts   (needs Chrome: CHROME=<path>)

import { startDatadog } from "./fake-datadog.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

type Json = Record<string, any>;
const dd = await startDatadog();
process.env.AGENTBOOK_DATADOG_URL = dd.url;
process.env.AGENTBOOK_CONNECTOR_TICK_MS = "60000";
const t = await start("dash-edit", 7300, 30);
const { req, cookie } = t;
const get = (id: string, as = cookie) => req("GET", `/api/pages/${id}`, { cookie: as });
const write = (id: string, body: object, as = cookie) => req("POST", `/api/pages/${id}/write`, { cookie: as, body });
const panel = (p: Json, id: string): Json | undefined => p.widgets.find((w: Json) => w.id === id);

try {
  await req("POST", "/api/connectors", { cookie, body: { kind: "datadog", api_key: dd.apiKey, app_key: dd.appKey, settings: { site: "us5.datadoghq.com" } } });
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice" } })).cookie as string;
  await req("POST", "/api/people/oscar/contact", { cookie: alice, body: { act: "ask" } });
  await req("POST", "/api/people/alice/contact", { cookie, body: { act: "yes" } });
  const grid = await req("POST", "/api/procs/box-1/dashboards", { body: { title: "Checkout", datasets: { slow: { title: "Response times", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request.duration{*} by {service}" } } }, panels: [
    { id: "summary", type: "note", title: "Summary", data: { text: "Today's highlights" } },
    { id: "by", type: "chart", title: "By service", query: { dataset: "slow" } },
    { id: "avg", type: "metric", title: "Average", query: { dataset: "slow" }, thresholds: { warn: 100, bad: 800 } },
    { id: "own", type: "table", title: "Services", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request.duration{*} by {service}" } },
  ] } });
  check(grid.status === 200, "an agent makes a dashboard that asks Datadog", grid.text);

  /* ---------- who may, and what never comes from a browser ---------- */

  await req("POST", `/api/pages/${grid.id}/contributors`, { cookie, body: { user: "alice", role: "view" } });
  const look = { look: { id: "avg", shape: { unit: "ms" }, thresholds: null } };
  const refused = [await write(grid.id, { title: "Mine" }, alice), await req("POST", `/api/pages/${grid.id}/frame`, { cookie: alice, body: { data: { html: "x" } } }), await req("POST", `/api/pages/${grid.id}/panels`, { cookie: alice, body: look })].map((r) => r.status);
  check(refused.join() === "403,403,403", "a viewer changes nothing, and tries nothing out", refused.join());
  await req("POST", `/api/pages/${grid.id}/contributors`, { cookie, body: { user: "alice", role: "edit" } });
  const query = panel(await get(grid.id), "avg")!.query;
  for (const [what, w] of Object.entries({ query: { id: "avg", query: { ...query, text: "avg:secret{*}" } }, markers: { id: "by", markers: query }, "a new query": { id: "new", type: "metric", query } })) {
    const r = await write(grid.id, { widgets: [w] }, alice);
    check(r.status === 400 && /uses a query/.test(r.error), `${what} from a browser is refused`, r.text);
  }
  const gone = await req("POST", `/api/pages/${grid.id}/panels`, { cookie: alice, body: { look: { id: "nope" } } });
  check(gone.status === 404 && gone.error === "The panel isn't on the dashboard any more.", "a panel that has gone is said to be", gone.text);
  const tried = await req("POST", `/api/pages/${grid.id}/panels`, { cookie: alice, body: { look: { id: "avg", shape: { unit: "s", reduce: "max" }, thresholds: { bad: 1 } } } });
  check(tried.panels?.[0]?.data?.unit === "s" && (await get(grid.id)).version === grid.version && !panel(await get(grid.id), "avg")!.shape?.unit, "an editor sees another look with the real numbers, and nothing of it is kept", tried.text.slice(0, 300));
  const copied = await write(grid.id, { widgets: [{ id: "avg-2", type: "metric", copy: "avg", title: "Average, again", shape: { unit: "ms" }, thresholds: null }, { id: "by", title: "Services over time", width: "full", shape: { kind: "bar" } }], remove: ["own"] }, alice);
  const then = await get(grid.id);
  check(copied.status === 200 && panel(then, "avg-2")?.query.text === query.text && !panel(then, "avg-2")?.thresholds && panel(then, "by")?.title === "Services over time" && panel(then, "by")?.query.dataset === "slow" && !panel(then, "own"), "an editor copies a query's panel, titles and widens one, and takes one off: what they ask stays", copied.text);
  const lost = await write(grid.id, { widgets: [{ id: "x", type: "metric", copy: "own", title: "Late" }] }, alice);
  check(lost.status === 400 && /"Late" is a copy of a panel that has been removed/.test(lost.error), "a copy of one that has gone says so", lost.error);
  const draft = await req("POST", `/api/pages/${grid.id}/frame`, { cookie: alice, body: { title: "Block", data: { html: "<b id=now>as typed</b>", js: "1" } } });
  const shown = await req("GET", `/api/pages/${grid.id}/frame/any?draft=${draft.draft}`, { cookie });
  check(shown.status === 200 && /<b id=now>as typed<\/b>/.test(shown.text) && /sandbox/.test(shown.headers.get("content-security-policy") || "") === /sandbox/.test((await req("GET", `/api/pages/${grid.id}/frame/any?draft=${draft.draft}`, { cookie: alice })).headers.get("content-security-policy") || ""), "a live block that's being written has a document of its own, with the same rules as a saved one");
  const other = await req("POST", "/api/procs/box-1/pages", { body: { title: "Other", widgets: [] } });
  check((await req("GET", `/api/pages/${other.id}/frame/any?draft=${draft.draft}`, { cookie })).status === 404, "…which no other page has");

  /* ---------- in the browser ---------- */

  const made = await req("POST", "/api/procs/box-1/pages", { body: { title: "Service health", widgets: [
    { id: "requests", type: "metric", title: "Requests", width: "third", data: { value: 5120, unit: "ms", change: "+8%", vs: "vs yesterday" } },
    { id: "chart", type: "chart", title: "Response time", width: "two-thirds", data: { kind: "line", x: ["Mon", "Tue", "Wed"], series: [{ name: "Search", values: [188, 207, 168] }] } },
    { id: "note", type: "note", title: "Highlights", width: "half", data: { text: "Search crossed 250 ms on Friday." } },
    { id: "path", type: "diagram", title: "Path", width: "half", data: { mermaid: "flowchart LR\n  A --> B" } },
    { id: "block", type: "html", title: "Budget", width: "half", data: { html: "<b id=now>82%</b>", height: 120 } },
  ] } });
  const tab = await t.openTab(cookie, 1280, 1300);
  const card = (id: string) => `.or-dash .or-card[data-p="${id}"]`;
  // The field of an open panel that's called so, by its label or its name.
  const FIND = `window.fieldOf = (id, label) => { const all = [...document.querySelectorAll('.or-dash .or-card[data-p="' + id + '"] :is(input, textarea, select, [contenteditable=true])')]; return all.find((e) => (e.getAttribute("aria-label") || e.closest("label")?.querySelector("span")?.textContent || "") === label); };`;
  const edit = async (id: string) => {
    await tab.go(`#/pages/${id}`);
    await until(() => tab.js(`!!document.querySelector(".pg-edit:not(:disabled)")`));
    await tab.js(FIND);
    return tab.click(".pg-edit").then(() => until(() => tab.js(`!!document.querySelector(".or-dash .or-card")`), 10000));
  };
  const open = async (id: string) => {
    await tab.click(`${card(id)} > .or-tools > button`);
    return until(() => tab.js(`!!document.querySelector('${card(id)}[data-open]')`), 3000);
  };
  const into = async (id: string, label: string, text: string) => {
    const at = await tab.js(`(() => { const e = fieldOf(${JSON.stringify(id)}, ${JSON.stringify(label)}); if (!e) return false; e.focus(); e.isContentEditable ? getSelection().selectAllChildren(e) : e.select(); return true; })()`);
    if (!at) throw new Error(`no field “${label}” in ${id}: ${await tab.js(`document.querySelector('${card(id)}')?.innerHTML.slice(0, 900)`)}`);
    if (text) await tab.type(text);
    else await tab.key("Backspace");
    await sleep(60);
  };
  const value = (id: string, label: string) => tab.js(`fieldOf(${JSON.stringify(id)}, ${JSON.stringify(label)})?.value`);
  const menu = async (id: string, item: string) => {
    await tab.click(`${card(id)} > .or-tools > .or-grip`);
    await until(() => tab.js(`!!document.querySelector(".or-ui-pop")`), 3000);
    await tab.js(`[...document.querySelectorAll(".or-ui-pop button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(item)}))?.click()`);
    await sleep(100);
  };
  // Save, and what's said then, once that's what's expected.
  const toast = () => tab.js(`document.querySelector(".toast")?.textContent || ""`);
  const save = async (says: RegExp) => {
    await tab.click(".pg-acts .btn--dark, .pg-head .btn--dark");
    return (await until(async () => says.test(String(await toast())), 5000)) ? "" : `said: ${await toast()}`;
  };
  const editing = () => tab.js(`!!document.querySelector(".or-dash")`);
  const order = () => tab.js(`[...document.querySelectorAll(".or-dash .or-card")].map((c) => c.dataset.p).join()`);

  await tab.go(`#/pages/${made.id}`);
  await until(() => tab.js(`document.querySelectorAll(".wg-grid .wg[data-wid]").length === 5`));
  const loaded = `performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname).filter((p) => p.startsWith("/edit/"))`;
  check((await tab.js(loaded))?.length === 0, "reading a dashboard loads nothing of the editor");
  const text = () => tab.js(`[...document.querySelectorAll(".wg-grid .wg")].map((w) => w.innerText).join("\\n--\\n")`);
  const before = await text();
  await tab.js(FIND);
  await tab.click(".pg-edit");
  check(await until(() => tab.js(`document.querySelectorAll(".or-dash .or-card").length === 5`), 10000), "Edit opens the editor in the page's place", String(await tab.js("document.body.innerText")).slice(0, 300));
  check(((await tab.js(loaded))?.length ?? 0) > 1, "…which is loaded then");
  await tab.shot("dash-edit");

  // Typed in where it is, undone and done again.
  await open("requests");
  check((await value("requests", "The number")) === "5120" && (await value("requests", "Change")) === "+8%", "a number's panel has its fields where they show");
  await into("requests", "The number", "6400");
  await into("requests", "Unit", "req");
  await tab.key("z", 4);
  check((await value("requests", "Unit")) === "ms" && (await value("requests", "The number")) === "6400", "⌘Z takes back the last field alone", `${await value("requests", "Unit")} ${await value("requests", "The number")}`);
  await tab.key("z", 12);
  check((await value("requests", "Unit")) === "req", "⇧⌘Z puts that back");
  await into("requests", "Change", "");
  await tab.key("Escape");
  check((await editing()) && !(await tab.js(`!!document.querySelector(".or-card[data-open]")`)), "Escape closes the panel, and the page is still being edited");
  check(/6400|6,400/.test(await tab.js(`document.querySelector('${card("requests")}').innerText`)) && /req/.test(await tab.js(`document.querySelector('${card("requests")}').innerText`)), "a closed panel shows what was typed, as agentbook draws it");

  // Moved by its menu, and by its grip.
  await menu("note", "Move earlier");
  check((await order()) === "requests,note,chart,path,block", "a panel moves earlier by its menu", await order());
  await tab.js(`document.querySelector('${card("block")}').scrollIntoView({ block: "center" })`);
  const from = (await tab.js(`(() => { const b = document.querySelector('${card("block")} > .or-tools > .or-grip').getBoundingClientRect(); const r = document.querySelector('${card("path")}').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, r.x + 12, r.y + r.height / 2]; })()`)) as number[];
  const mouse = (type: string, x: number, y: number, buttons: number) => tab.cdp("Input.dispatchMouseEvent", { type, x, y, button: buttons || type === "mouseReleased" ? "left" : "none", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
  await mouse("mouseMoved", from[0], from[1], 0);
  await mouse("mousePressed", from[0], from[1], 1);
  for (let i = 1; i <= 8; i++) await mouse("mouseMoved", from[0] + ((from[2] - from[0]) * i) / 8, from[1] + ((from[3] - from[1]) * i) / 8, 1);
  await sleep(60);
  await mouse("mouseReleased", from[2], from[3], 0);
  await sleep(120);
  check((await order()) === "requests,note,chart,block,path", "a panel is dragged by its grip to before another", await order());

  // An agent writes meanwhile: on a panel that's changed here, and on one that isn't.
  await req("POST", "/api/procs/box-1/pages", { body: { page: made.id, widgets: [{ id: "chart", data: { series: [{ name: "Search", values: [1, 2, 3] }] } }, { id: "late", type: "note", title: "From an agent", data: { text: "New today." } }] } });
  await sleep(300);
  check(await editing(), "an agent's version meanwhile doesn't take the page away from who's editing");
  // Saved right after the last letter.
  await open("note");
  await tab.js(`(() => { const e = document.querySelector('${card("note")} .or-form [contenteditable=true]'); e.focus(); getSelection().selectAllChildren(e); getSelection().collapseToEnd(); })()`);
  await tab.type(" Fixed on Monday.");
  const first = await save(/^Saved as v3\.$/);
  const one = await get(made.id);
  check(!first && !(await editing()), "Save makes one version of all of it", first);
  check(JSON.stringify(panel(one, "requests")!.data) === JSON.stringify({ value: 6400, unit: "req", vs: "vs yesterday" }), "what was typed is saved, and the field that was emptied is gone", JSON.stringify(panel(one, "requests")!.data));
  check(panel(one, "note")!.data.text === "Search crossed 250 ms on Friday. Fixed on Monday.", "with the last letters typed before Save", panel(one, "note")!.data.text);
  check(panel(one, "chart")!.data.series[0].values.join() === "1,2,3" && !!panel(one, "late"), "what the agent wrote meanwhile stays", JSON.stringify(panel(one, "chart")!.data));
  check(one.widgets.filter((w: Json) => w.id !== "late").map((w: Json) => w.id).join() === "requests,note,chart,block,path", "in the order they were put in", one.widgets.map((w: Json) => w.id).join());

  // Nothing changed, and nothing left of the editor.
  await edit(made.id);
  await tab.js(`document.querySelector(".or-bar [aria-label='Add a panel']").click()`);
  await until(() => tab.js(`!!document.querySelector(".or-ui-pop")`), 3000);
  await tab.js(`[...document.querySelectorAll(".or-ui-pop button")].find((b) => /^Note/.test(b.textContent.trim()))?.click()`);
  check(await until(() => tab.js(`document.querySelectorAll(".or-dash .or-card").length === 7`), 3000), "Add puts a new note in");
  await tab.click(".pg-acts .btn--dark, .pg-head .btn--dark");
  await until(async () => !(await editing()), 3000);
  check((await get(made.id)).version === 3 && !(await editing()), "a new panel that nobody wrote in isn't saved", String(await toast()));
  await edit(made.id);
  await open("requests");
  await into("requests", "The number", "1");
  await tab.js(`[...document.querySelectorAll(".pg-head button, .pg-acts button")].find((b) => b.textContent.trim() === "Cancel")?.click()`);
  await sleep(200);
  check((await get(made.id)).version === 3 && !(await editing()) && /6,?400/.test(String(await text())) && String(await text()).split("\n--\n").length === 6 && String(before).split("\n--\n").length === 5, "Cancel leaves the page as it was", String(await text()).slice(0, 200));

  // What agentbook wouldn't keep isn't taken, and says so.
  await edit(made.id);
  await open("chart");
  await tab.js(`(() => { const e = document.querySelector('${card("chart")} [name="name-1"]'); e.focus(); e.select(); })()`);
  await tab.type("x".repeat(70));
  const says = await until(() => tab.js(`document.querySelector(".or-ui-said")?.textContent || ""`), 3000);
  check(/A name can have 60 characters at most\./.test(String(says)), "a series' name that's too long isn't taken, and says why", String(says));
  await tab.key("Escape");
  // A diagram that isn't finished stays open to be finished.
  await open("path");
  await tab.js(`(() => { const e = document.querySelector('${card("path")} .or-form textarea'); e.focus(); e.select(); })()`);
  await tab.type("A --> B");
  await sleep(700);
  const unfinished = await save(/^“Path” has to start with the kind of diagram, such as flowchart LR\.$/);
  check(!unfinished && (await editing()) && (await get(made.id)).version === 3, "a diagram that can't be drawn is named, and the page stays open", unfinished);
  await tab.js(`(() => { const e = document.querySelector('${card("path")} .or-form textarea') ; if (e) { e.focus(); e.select(); } })()`);
  if (!(await tab.js(`!!document.querySelector('${card("path")}[data-open]')`))) await open("path"), await tab.js(`(() => { const e = document.querySelector('${card("path")} .or-form textarea'); e.focus(); e.select(); })()`);
  await tab.type("sequenceDiagram\n  A->>B: Hi");
  await sleep(700);

  // A live block shows what's being typed, before any of it is saved.
  await open("block");
  const code = `${card("block")} .or-form textarea`;
  await tab.js(`(() => { const e = document.querySelector('${code}'); e.focus(); e.select(); })()`);
  await tab.type("<i id=now>91%</i>");
  const live = await until(async () => {
    const src = await tab.js(`document.querySelector('${card("block")} iframe')?.getAttribute("src") || ""`);
    const id = /[?&]draft=([\w-]+)/.exec(String(src))?.[1];
    return id && /<i id=now>91%<\/i>/.test((await req("GET", String(src), { cookie })).text) ? id : null;
  }, 6000);
  check(!!live && (await get(made.id)).version === 3, "a live block shows what's typed in its code, and nothing is saved yet");
  await tab.shot("dash-edit-block");
  const both = await save(/^Saved as v4\.$/);
  check(!both, "both are saved together", both);
  const two = await get(made.id);
  check(panel(two, "path")!.data.mermaid.startsWith("sequenceDiagram") && panel(two, "block")!.data.html === "<i id=now>91%</i>" && panel(two, "chart")!.data.series[0].name === "Search", "with what was typed last, and the name that was too long as it was", JSON.stringify([panel(two, "path")!.data, panel(two, "block")!.data]));

  /* ---------- a panel that asks ---------- */

  await edit(grid.id);
  const figure = () => tab.js(`document.querySelector('${card("avg")} .or-figure')?.innerText.replace(/\\s+/g, " ") || ""`);
  const said = await until(figure, 6000);
  check(!!said, "a query's panel shows its numbers while the page is edited", String(said));
  await open("avg");
  check(await tab.js(`!document.querySelector('${card("avg")}').innerText.includes("avg:trace") || !document.querySelector('${card("avg")} :is(input, textarea)[value*="avg:trace"]')`), "what it asks isn't a field");
  await into("avg", "Unit", "sec");
  check(await until(async () => /sec/.test(String(await figure())), 5000), "another unit shows with the real number", String(await figure()));
  check((await get(grid.id)).version === then.version, "…before any of it is saved");
  await menu("avg-2", "Delete");
  await menu("by", "Duplicate");
  const asked = await save(new RegExp(`^Saved as v${then.version + 1}\\.$`));
  check(!asked, "it's saved", asked);
  const three = await get(grid.id);
  const twin = three.widgets.find((w: Json) => w.type === "chart" && w.id !== "by");
  check(panel(three, "avg")!.shape.unit === "sec" && panel(three, "avg")!.query.text === query.text && panel(three, "avg")!.thresholds.warn === 100, "its unit is another, and what it asks and its limits are as they were", JSON.stringify(panel(three, "avg")));
  check(!panel(three, "avg-2") && twin?.query.dataset === "slow" && twin.title === "Services over time", "one is off the page, and a copy asks what its first one does", JSON.stringify(twin));

  // As many as a page has.
  const full = await req("POST", "/api/procs/box-1/pages", { body: { title: "Full", widgets: Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, type: "note", width: "quarter", data: { text: `Note ${i}` } })) } });
  await edit(full.id);
  await menu("n0", "Duplicate");
  const most = await until(() => tab.js(`document.querySelector(".or-ui-said")?.textContent || ""`), 3000);
  check(/60/.test(String(most)) && (await tab.js(`document.querySelectorAll(".or-dash .or-card").length`)) === 60, "a dashboard with 60 panels takes no more, and says so", String(most));

  /* ---------- on a phone ---------- */

  const phone = await t.openTab(cookie, 390, 844);
  await phone.go(`#/pages/${made.id}`);
  await until(() => phone.js(`!!document.querySelector(".pg-edit:not(:disabled)")`));
  await phone.click(".pg-edit");
  await until(() => phone.js(`!!document.querySelector(".or-dash .or-card")`), 10000);
  check(await phone.js(`document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll(".or-dash .or-card")].every((w) => w.getBoundingClientRect().right <= innerWidth)`), "the editor fits a phone");
  await phone.shot("dash-edit-phone");
  check(!t.errors.length, "no browser errors", t.errors.join("\n"));
} catch (error) {
  check(false, "completed browser checks", String((error as Error)?.stack || error));
} finally {
  await dd.close();
  await t.end();
}
