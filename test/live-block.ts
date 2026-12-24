#!/usr/bin/env node
// A live block (server/live-block.ts) in a real browser, where each may be: a page's html widget, a doc's figure and a
// dashboard's html panel. What readers set in it is kept, told to whoever else has it open and to agents, and moved for
// themselves alone by those who only see it; it follows agentbook's theme; and one written the way ChatGPT writes them
// (window.openai, its class and colour names) works as it is.
// Run: node test/live-block.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { stateProblem, statesOf, withState } from "../plugin/shared/live-state.ts";
import { figureDocument, isFragment } from "../server/live-block.ts";
import { panelFrom, shapeAnswer } from "../plugin/shared/dashboards.ts";
import noteRead from "../plugin/cli/tools/note-read.ts";
import noteWrite from "../plugin/cli/tools/note-write.ts";
import { startDatadog } from "./fake-datadog.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

/* ---------- on its own ---------- */

check(!stateProblem({ seats: 3 }, "a", {}) && /16 KB/.test(stateProblem("x".repeat(17000), "a", {}) || "") && /256 KB/.test(stateProblem("x".repeat(16000), "new", Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`b${i}`, { v: "x".repeat(16300), at: "" }]))) || ""), "a block's state is up to 16 KB, and a page's together 256");
const two = withState(withState({}, "a", 1, "t1", "oscar"), "b", { x: 1 }, "t2");
check(JSON.stringify(two) === '{"a":{"v":1,"at":"t1","by":"oscar"},"b":{"v":{"x":1},"at":"t2"}}' && JSON.stringify(withState(two, "a", null, "t3")) === '{"b":{"v":{"x":1},"at":"t2"}}' && JSON.stringify(statesOf(two, ["a"])) === '{"a":{"v":1,"at":"t1","by":"oscar"}}', "it's set, cleared with null, and goes with its block");
check(isFragment('<div id="x">Hi</div><script>1</script>') && !isFragment("<!doctype html><p>Hi") && !isFragment("<html><body>") && isFragment("<header>a</header>"), "the inside of a page is told from a whole one");
const whole = figureDocument('<!doctype html><html><head><title>Mine</title></head><body></body></html>', { state: { a: "</script>" } });
check(whole.indexOf("agentbook-state") < whole.indexOf("<title>Mine") && !whole.includes('"</script>"') && !/--cds-text-primary/.test(whole), "a whole page keeps its own look, with agentbook's part first in its head");
{
  const errs = (input: object) => {
    try {
      panelFrom(input as never);
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const query = { source: "datadog", lang: "metrics", text: "x{*}" };
  const p = panelFrom({ id: "m", type: "html", query, shape: { html: "<p></p>", js: "x".repeat(5000), height: 200 } } as never);
  const a = shapeAnswer(p as never, [{ name: "a", unit: "ms", time: [0, 60000], values: [1, null], labels: { service: "s" } }]) as unknown as { columns: string[]; rows: object[] };
  check(/shape\.html is missing/.test(errs({ id: "m", type: "html", query })) && p.shape?.js?.length === 5000 && a.columns.join() === "time,name,service,value" && a.rows.length === 2, "an html panel has its code in its shape, whole, and is given its answer as rows", JSON.stringify(a));
}

/* ---------- in a browser ---------- */

const dd = await startDatadog();
process.env.AGENTBOOK_DATADOG_URL = dd.url;
process.env.AGENTBOOK_CONNECTOR_TICK_MS = "60000";
const t = await start("live-block", 7630, 25);
const { req, cookie } = t;
const b64 = (s: string) => Buffer.from(s).toString("base64");
// A slider whose number is its state: it draws from what's kept, says each change, and hears someone else's.
const SLIDER = {
  html: '<div class="card" id="box"><label for="n">Seats</label><input type="range" id="n" min="1" max="50"><output id="out"></output><button id="ask">Ask</button></div>',
  js: `const n = document.getElementById("n"), out = document.getElementById("out");
const draw = () => { const s = agentbook.state || { seats: 5 }; n.value = s.seats; out.textContent = s.seats + " seats"; };
n.addEventListener("input", () => { agentbook.setState({ seats: +n.value }).then((r) => (window.last = r), (e) => (window.last = e.message)); draw(); });
document.getElementById("ask").onclick = () => agentbook.ask("What if it were 40?");
agentbook.onState(draw); draw(); window.ready = true;`,
};
const slide = (n: number) => `(() => { const e = document.getElementById("n"); e.value = ${n}; e.dispatchEvent(new Event("input")); })()`;
const reads = `document.getElementById("out")?.textContent`;
// ChatGPT's: a fragment, with its own runtime's names.
const THEIRS = `<style>#plan-root .pick { color: var(--viz-series-1); background: var(--muted); } .key { background: tomato; }</style>
<div id="plan-root"><h3>Plan</h3><div class="viz-controls"><button class="btn" data-plan="team" aria-pressed="false">Team</button><button class="btn" data-plan="pro" aria-pressed="false">Pro</button></div><p class="pick" id="now"></p><p class="text-muted">Per month</p><button class="key">C</button></div>
<script>
const root = document.getElementById("plan-root");
const draw = () => { const plan = window.openai.widgetState?.modelContent?.plan || "none"; document.getElementById("now").textContent = plan; for (const b of root.querySelectorAll("[data-plan]")) b.setAttribute("aria-pressed", String(b.dataset.plan === plan)); };
root.addEventListener("click", (e) => { const plan = e.target.dataset.plan; if (plan) { window.openai.setWidgetState({ modelContent: { plan }, privateContent: null }).catch(() => {}); draw(); } });
window.addEventListener("openai:set_globals", (e) => { window.heard = e.detail.globals.widgetState; draw(); });
draw();
</script>`;
try {
  const person = async (username: string) => (await req("POST", "/api/auth/test-person", { body: { username, display_name: username[0].toUpperCase() + username.slice(1) } })).cookie as string;
  const befriend = async (as: string, name: string) => {
    await req("POST", "/api/people/oscar/contact", { cookie: as, body: { act: "ask" } });
    await req("POST", `/api/people/${name}/contact`, { cookie, body: { act: "yes" } });
  };
  const alice = await person("alice");
  const bob = await person("bob");
  for (const [c, n] of [[alice, "alice"], [bob, "bob"]]) await befriend(c, n);

  // ---------- a page's widget ----------
  const page = (await req("POST", "/api/procs/box-1/pages", { body: { title: "Pricing", widgets: [{ id: "seats", type: "html", title: "What it costs", data: SLIDER }, { id: "words", type: "note", data: { text: "Hi" } }], states: { seats: { seats: 8 } } } })) as { id: string; status: number; error?: string };
  check(page.status === 200, "an agent makes a page with a live widget, set to begin with", page.error);
  const bad = (await req("POST", "/api/procs/box-1/pages", { body: { page: page.id, states: { words: 1 } } })) as { error?: string };
  check(/no html widget "words"/.test(bad.error || ""), "only an html widget keeps anything", bad.error);
  await req("POST", `/api/pages/${page.id}/contributors`, { cookie, body: { user: "alice" } });
  await req("POST", `/api/pages/${page.id}/contributors`, { cookie, body: { user: "bob", role: "view" } });
  const tab = await t.openTab();
  await tab.go(`#/pages/${page.id}`);
  const f = (await t.frame(/\/frame\/seats/))!;
  check((await until(async () => (await f.js("window.ready")) && f.js(reads))) === "8 seats", "it draws from what was set", await f.js(reads));
  const before = (await req("GET", `/api/pages/${page.id}`, { cookie })) as { version: number; updated: string };
  await f.js(slide(12));
  await f.js(slide(20));
  await f.js(slide(21));
  const kept = async (c = cookie) => ((await req("GET", `/api/pages/${page.id}`, { cookie: c })) as { states?: Record<string, { v: { seats: number }; by?: string }> }).states?.seats;
  check(!!(await until(async () => (await kept())?.v.seats === 21, 5000)) && (await kept())?.by === "oscar", "what a reader sets is kept, the latest of several, with who set it", JSON.stringify(await kept()));
  const after = (await req("GET", `/api/pages/${page.id}`, { cookie })) as { version: number; updated: string };
  check(after.version === before.version && after.updated === before.updated, "and it isn't a version, nor news");
  const agent = (await req("GET", `/api/procs/box-1/pages/${page.id}`)) as { widgets?: { id: string; state?: unknown }[] };
  check(JSON.stringify(agent.widgets?.find((w) => w.id === "seats")?.state) === '{"seats":21}', "an agent reads it with the page", JSON.stringify(agent.widgets));

  const atab = await t.openTab(alice);
  await atab.go(`#/pages/${page.id}`);
  const fa = (await t.frame(/\/frame\/seats/, [f.id]))!;
  check((await until(() => fa.js(reads))) === "21 seats", "someone who keeps the page with you opens it as it is", await fa.js(reads));
  await fa.js(slide(30));
  check((await until(async () => (await f.js(reads)) === "30 seats", 6000)) && (await kept())?.by === "alice", "what they set shows in yours at once", await f.js(reads));
  const btab = await t.openTab(bob);
  await btab.go(`#/pages/${page.id}`);
  const fb = (await t.frame(/\/frame\/seats/, [f.id, fa.id]))!;
  await until(() => fb.js(reads));
  await fb.js(slide(2));
  await until(() => fb.js("window.last"));
  check((await fb.js(reads)) === "2 seats" && JSON.stringify(await fb.js("window.last")) === '{"kept":false}' && (await kept())?.v.seats === 30 && !("by" in ((await kept(bob)) || {})), "someone who only sees it moves it for themselves, and isn't told who set it", JSON.stringify([await fb.js(reads), await fb.js("window.last")]));
  check(/up to 16 KB/.test(String(await f.js(`agentbook.setState("x".repeat(20000)).catch((e) => e.message)`))), "one too big says so");
  check((await f.js(`(async () => [await claude.use("db"), localStorage.length])()`).then((x: unknown) => JSON.stringify(x))) === "[null,0]", "claude.use has nothing for a block, and says null; localStorage works");

  for (const x of [atab, btab]) await x.go("#/");
  // Its code rewritten: what's set stays. The widget gone: it goes with it.
  await req("POST", "/api/procs/box-1/pages", { body: { page: page.id, widgets: [{ id: "seats", type: "html", data: { html: SLIDER.html.replace("Seats", "People") } }] } });
  const f2 = (await t.frame(/\/frame\/seats/, [f.id, fa.id, fb.id])) || f;
  check(!!(await until(async () => (await f2.js(`document.querySelector("label")?.textContent`)) === "People" && (await f2.js(reads)) === "30 seats", 8000)), "an agent rewriting it keeps what's set", String(await f2.js(reads)));
  await tab.cdp("Page.bringToFront");
  await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  const dark = await until(() => f2.js(`(() => { const s = getComputedStyle(document.body); return document.documentElement.dataset.theme === "dark" && s.color === "rgb(231, 236, 243)" ? s.color : null; })()`), 4000);
  check(!!dark, "it goes dark with agentbook, its words light", await f2.js("getComputedStyle(document.body).color"));
  await sleep(300);
  await tab.shot("live-widget-dark");
  await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await req("POST", "/api/procs/box-1/pages", { body: { page: page.id, remove: ["seats"] } });
  check((await kept()) === undefined, "a widget taken off takes what was set in it");

  // ---------- a doc's figures ----------
  fs.writeFileSync(path.join(t.project, "slider.html"), `${SLIDER.html}<script>${SLIDER.js}</script>`);
  fs.writeFileSync(path.join(t.project, "plan.html"), THEIRS);
  const disk = { read: async (p: string) => fs.readFileSync(p), stat: async (p: string) => (fs.existsSync(p) ? { size: fs.statSync(p).size } : null) };
  const ctx = { call: async (m: string, p: string, body: object) => {
    const r = await req(m, `/api/procs/box-1${p}`, { body });
    if (r.status >= 400) throw new Error(r.error);
    return r;
  }, disk, where: t.project } as never;
  const wrote = ((await noteWrite.run({ title: "Plans", text: "# Plans\n\nHow many people?\n\n![Seats](slider.html)\n\n![Plan](plan.html)\n\nThe end.", states: { "slider.html": { seats: 9 } } }, ctx)) as { content: { text: string }[] }).content[0].text;
  const id = /doc "([\w-]+)"/.exec(wrote)![1];
  await tab.go(`#/notes/${id}`);
  const g = (await t.frame(/files\/slider\.html/))!;
  const h = (await t.frame(/files\/plan\.html/))!;
  check((await until(async () => (await g.js("window.ready")) && g.js(reads))) === "9 seats", "a doc's figure is the same block, set as its agent left it", await g?.js(reads));
  await g.js(slide(17));
  const states = async () => ((await req("GET", `/api/notes/${id}`, { cookie })) as { states?: Record<string, { v: unknown }> }).states;
  check(!!(await until(async () => JSON.stringify((await states())?.["slider.html"]?.v) === '{"seats":17}', 5000)), "what's set in it stays with the doc", JSON.stringify(await states()));
  check((await h.js(`JSON.stringify([getComputedStyle(document.getElementById("now")).color, getComputedStyle(document.querySelector(".text-muted")).color, getComputedStyle(document.querySelector(".key")).padding, getComputedStyle(document.querySelector(".btn")).borderRadius])`)) === JSON.stringify(["rgb(42, 120, 214)", "rgb(138, 147, 160)", "1px 6px", "10px"]), "one ChatGPT made has the page's colours under its own names, and its own buttons stay its own", await h.js(`JSON.stringify([getComputedStyle(document.getElementById("now")).color, getComputedStyle(document.querySelector(".text-muted")).color, getComputedStyle(document.querySelector(".key")).padding, getComputedStyle(document.querySelector(".btn")).borderRadius])`));
  await h.js(`document.querySelector('[data-plan="pro"]').click()`);
  check(!!(await until(async () => JSON.stringify((await states())?.["plan.html"]?.v) === '{"modelContent":{"plan":"pro"},"privateContent":null}', 5000)) && (await h.js(`document.getElementById("now").textContent`)) === "pro", "its setWidgetState is kept as ours is");
  const read = ((await noteRead.run({ note: id }, ctx)) as { content: { text: string }[] }).content[0].text;
  check(/files\/slider\.html: \{"seats":17\}/.test(read) && /"plan":"pro"/.test(read), "an agent reads both with the doc", read);
  await noteWrite.run({ note: id, states: { "plan.html": { modelContent: { plan: "team" } } } }, ctx);
  check(!!(await until(async () => (await h.js(`document.getElementById("now").textContent`)) === "team" && (await h.js("JSON.stringify(window.heard)")) === '{"modelContent":{"plan":"team"}}', 6000)), "and setting one shows in the open doc, by ChatGPT's own event", await h.js(`document.getElementById("now").textContent`));
  await sleep(300);
  await tab.shot("live-doc");
  // A question from a figure, for an agent.
  const at = JSON.parse(await g.js(`(() => { const r = document.getElementById("ask").getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`));
  await g.click(at[0], at[1]);
  const asked = await until(() => tab.js(`(() => { const b = document.querySelector("[data-nbox]"); return b && /What if it were 40/.test(b.textContent) ? b.innerHTML : null; })()`), 4000);
  check(/data-ref="agent:/.test(String(asked)), "a question it asks is a comment beside it, an agent named, for you to send", String(asked));
  await tab.go(`#/notes/${id}`);
  const g2 = (await t.frame(/files\/slider\.html/, [g.id]))!;
  check((await until(() => g2.js(reads))) === "17 seats", "and the doc opened again has it as it was left", await g2.js(reads));
  const phone = await t.openTab(undefined, 390, 800);
  await phone.go(`#/notes/${id}`);
  await until(() => phone.js(`document.querySelectorAll("iframe.nb-fig").length === 2`));
  await sleep(700);
  check((await phone.js("document.documentElement.scrollWidth")) <= 390, "on a phone, the doc is no wider than it");
  await phone.shot("live-doc-phone");

  // ---------- a dashboard's panel ----------
  const on = await req("POST", "/api/connectors", { cookie, body: { kind: "datadog", api_key: dd.apiKey, app_key: dd.appKey, settings: { site: "us5.datadoghq.com" } } });
  check(on.status === 200, "a source to ask");
  const dash = (await req("POST", "/api/procs/box-1/dashboards", {
    body: {
      title: "Days",
      datasets: { slow: { title: "Response time", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request.duration{*} by {service}" } } },
      panels: [
        { id: "dots", type: "html", title: "Each reading", query: { dataset: "slow" }, shape: { html: '<svg id="s" viewBox="0 0 400 120" width="100%"></svg><p id="n"></p>', js: `agentbook.on(() => { const d = agentbook.data; if (!d) return; const v = d.rows.filter((r) => r.value != null); const top = Math.max(...v.map((r) => r.value)); document.getElementById("s").innerHTML = v.map((r, i) => '<circle r="2.5" fill="var(--c1)" cx="' + (4 + (i / v.length) * 392) + '" cy="' + (116 - (r.value / top) * 108) + '"/>').join(""); document.getElementById("n").textContent = v.length + " readings, in " + d.units.value; window.times = (window.times || 0) + 1; });` } },
        { id: "avg", type: "metric", title: "Average", query: { dataset: "slow" } },
      ],
    },
  })) as { id: string; created?: boolean; error?: string; tests?: { lines?: string[] } };
  check(dash.created === true && !!dash.tests?.lines?.some((l) => /^dots: \d+ rows, the first/.test(l)), "a dashboard takes a panel with code of its own, and says what it was given", dash.error || JSON.stringify(dash.tests));
  // In front of the phone's tab: Chrome draws nothing in one that's hidden, so its frames never say how tall they are.
  await tab.cdp("Page.bringToFront");
  await tab.go(`#/pages/${dash.id}`);
  const d = (await t.frame(/\/frame\/dots/))!;
  check(/^\d+ readings, in/.test(String(await until(() => d.js(`document.getElementById("n")?.textContent || null`), 8000))), "it draws its query's answer", await d?.js("document.body.innerText"));
  const had = await d.js("window.times");
  const fits = () => d.js("innerHeight > 0 && innerWidth === document.documentElement.clientWidth && document.documentElement.scrollHeight === innerHeight");
  check(await until(fits, 5000), "its frame is as tall as it is, with no scrollbar", await d.js("[innerWidth, document.documentElement.clientWidth, innerHeight, document.documentElement.scrollHeight].join()"));
  await tab.shot("live-panel");
  check(had >= 1, "as each comes", String(had));
  const seen = (await req("GET", `/api/pages/${dash.id}`, { cookie })) as { widgets: { id: string; data?: object; shape?: { html?: string } }[] };
  check(JSON.stringify(seen.widgets[0].data) === "{}" && /<svg/.test(seen.widgets[0].shape?.html || ""), "and none of its numbers are saved on the page");
  check(!t.errors.length, "nothing broke on agentbook's page", t.errors.join("\n"));
} catch (e) {
  check(false, "the test ran through", (e as Error).stack);
} finally {
  await dd.close();
  await t.end();
}
