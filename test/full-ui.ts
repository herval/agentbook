#!/usr/bin/env node
// Full screen (web/lib/full.ts): an app, a dashboard of its own layout, a page of widgets and a doc with nothing around
// them but a small head. An app goes on as it was, going in and out; it's in the address; it stays on from one artifact to
// another and ends at anything else; and what needs the things beside it (a comment, a question for its agents) leaves it.
// Run: node test/full-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("full-ui", 5340, 10);
const { req, cookie } = t;
type Tab = Awaited<ReturnType<typeof t.openTab>>;
const b64 = (s: string) => Buffer.from(s).toString("base64");
const APP = `<!doctype html><title>Counter</title><style>html,body{height:100%;margin:0;background:#123;color:#fff;font:20px sans-serif}</style><button id="b">0</button><button id="ask">Ask</button><script>
const b = document.getElementById("b"); b.onclick = () => (b.textContent = +b.textContent + 1);
document.getElementById("ask").onclick = () => agentbook.ask("Make it blue");
</script>`;
// What's on the screen: the frame's place, the head's height, and whether anything of agentbook's is over or beside it.
const seen = (tab: Tab) =>
  tab.js(`(() => { const on = (s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length); const f = document.querySelector(".art-frame")?.getBoundingClientRect(); const h = document.querySelector(".full-head")?.getBoundingClientRect();
    return { frame: f && [f.x, f.y, f.width, f.height].map(Math.round).join(), head: h ? Math.round(h.height) : 0, says: document.querySelector(".full-t")?.innerText.trim(), chrome: [".top", ".profile-top", ".pg-bar", ".bar-dock", ".compose", ".install-banner", ".col-side", ".note-rail", ".crumbs", ".nh-tools"].filter(on).join(" "), full: /[?&]full=1/.test(location.hash), win: [innerWidth, innerHeight].join(), wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, tall: document.documentElement.scrollHeight - innerHeight } })()`);
const full = (tab: Tab) => until(async () => ((s) => (s.head ? s : null))(await seen(tab)), 6000);
const out = async (tab: Tab) => {
  const state = await until(async () => ((s) => (!s.head && !s.full ? s : null))(await seen(tab)), 6000);
  // setFull restores the reading position on the next frame. Measure the next click after that scroll.
  if (state) await tab.js("new Promise((done) => requestAnimationFrame(done))");
  return state;
};
try {
  const app = (await req("POST", "/api/pages/artifact", { cookie, body: { title: "Counter", files: { "index.html": b64(APP) } } })).id as string;
  const dash = (await req("POST", "/api/pages/artifact", { cookie, body: { title: "Signups", files: { "index.html": b64('<p data-draw="n" data-source="s" data-field="day">—</p><script>dash.draw("n", (el) => { const d = dash.data("s"); if (d.status === "ok") el.textContent = d.data.length + " days"; });</script>'), "s.csv": b64("day,n\n1,2\n2,3\n"), "dashboard.json": b64(JSON.stringify({ datasets: { s: { title: "Signups", source: { kind: "file", path: "s.csv" } } } })) } } })) as { id: string; error?: string };
  const page = (await req("POST", "/api/procs/box-1/pages", { body: { title: "Launch", widgets: Array.from({ length: 8 }, (_, i) => ({ id: `w${i}`, type: "note", title: `Part ${i}`, data: { text: "Words. ".repeat(160) } })) } })) as { id: string; error?: string };
  const a = await t.openTab();

  /* ---------- an app ---------- */

  await a.go(`#/pages/${app}`);
  const f = await t.frame(/index\.html|\/a\//i);
  await until(async () => (await f?.js("!!document.getElementById('b')")) as boolean);
  await f!.js("document.getElementById('b').click(); document.getElementById('b').click()");
  check(/pg-bar|compose/.test((await seen(a)).chrome), "an app's page has its head, its tabs and its threads around it", JSON.stringify(await seen(a)));
  await a.shot("before");
  await a.click("[data-full]");
  let s = await full(a);
  check(s?.frame === `0,40,1280,860` && s.head === 40 && !s.chrome && s.says === "Counter" && s.wide <= 0 && s.tall <= 0, "Full screen: the app fills the window under a small head with its name", JSON.stringify(s));
  check((await f!.js("document.getElementById('b').textContent")) === "2", "and it goes on as it was, not started again", String(await f!.js("document.getElementById('b')?.textContent")));
  check(s?.full, "it's in the address");
  await sleep(300);
  await a.shot("app");
  await f!.js("document.getElementById('b').click()");
  await a.key("Escape");
  s = await out(a);
  check(s && /profile-top/.test(s.chrome) && (await f!.js("document.getElementById('b').textContent")) === "3", "Escape brings everything back, and the app is still as it was", JSON.stringify(await seen(a)));

  await a.go(`#/pages/${app}?full=1`);
  // The header can render before the app frame mounts on a fresh load.
  check(await until(async () => {
    const view = await seen(a);
    return view.full && view.head === 40 && view.frame === "0,40,1280,860";
  }, 6000), "a link opens the app in full screen", JSON.stringify(await seen(a)));
  await a.click(".full-x");
  check(await out(a), "and its button leaves it");

  await a.click("[data-full]");
  await full(a);
  const g = await t.frame(/index\.html|\/a\//i, [f!.id]);
  const at = (await g!.js("(() => { const r = document.getElementById('ask').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()")) as number[];
  await g!.click(at[0], at[1]);
  check((await out(a)) && (await until(() => a.js(`[...document.querySelectorAll("[data-draft]")].some((e) => /Make it blue/.test(e.innerText || e.value || ""))`))), "a question the app puts to its agents leaves it, to the box that has it");

  /* ---------- from one to another, and away ---------- */

  // askPage scrolls the draft into view. Wait for the scroll to settle before measuring the button for a real click.
  let previousY: number | undefined;
  await until(async () => {
    const y = await a.js("scrollY");
    const settled = y === previousY;
    previousY = y;
    return settled;
  }, 6000);
  await a.click(".tabs [data-full]");
  check((await full(a))?.full, "full screen reopens after the question", JSON.stringify(await seen(a)));
  await a.js(`location.hash = "#/pages/${page.id}"`);
  s = await until(async () => ((x) => (x.says === "Launch" && x.full ? x : null))(await seen(a)), 6000);
  check(s && !s.chrome && s.head === 40, "it stays on from one artifact to another, and the address says so", JSON.stringify(await seen(a)));
  await until(() => a.js("document.documentElement.scrollHeight > innerHeight + 500"));
  await a.js("scrollTo(0, 500)");
  await sleep(200);
  check(await a.js(`document.querySelector(".full-head").getBoundingClientRect().top === 0 && scrollY > 200`), "a page of widgets scrolls under the head", JSON.stringify(await a.js("[scrollY, document.documentElement.scrollHeight, document.querySelector('.full-head').getBoundingClientRect().top]")));
  await a.shot("page");
  const mid = `(() => { const e = document.elementFromPoint(innerWidth / 2, innerHeight * 0.3)?.closest("[data-wid]"); return e && [e.dataset.wid, Math.round(e.getBoundingClientRect().top)].join() })()`;
  const was = String(await a.js(mid)).split(",");
  await a.key("Escape");
  await out(a);
  await sleep(200);
  const top = await a.js(`Math.round(document.querySelector('[data-wid="${was[0]}"]').getBoundingClientRect().top)`);
  check(Math.abs(Number(top) - Number(was[1])) <= 2, "leaving it, what you were reading is where it was", JSON.stringify([was, top]));
  await a.js("scrollTo(0, 0)");
  await a.click(".tabs [data-full]");
  await full(a);
  await a.js(`document.querySelector('[data-wid="w0"] .wg-talk').click()`);
  check((await out(a)) && (await until(() => a.js(`/Comments/.test(document.querySelector(".pg-bar")?.innerText) && !!document.querySelector(".pg-bar [data-nbox]")`))), "a comment on a widget leaves it, to the comments beside the page");
  await a.click(".tabs [data-full]");
  await full(a);
  await a.js(`location.hash = "#/pages/${page.id}/threads/sess-a"`);
  check(await out(a), "so does one of its threads, opened from it");
  await a.click(".tabs [data-full]");
  check((await full(a))?.full, "and with a thread open beside it, it can be gone into");
  await a.js(`location.hash = "#/"`);
  check(await until(async () => ((x) => !x.head && !x.full && /top/.test(x.chrome))(await seen(a)), 6000), "anything that isn't an artifact ends it");

  /* ---------- a dashboard with a layout of its own ---------- */

  check(!dash.error && !page.error, "made", JSON.stringify([dash.error, page.error]));
  await a.go(`#/pages/${dash.id}`);
  await until(() => a.js(`!!document.querySelector(".ds .ds-strip")`));
  const d = await t.frame(/index\.html|\/a\//i, [f!.id, g!.id]);
  await a.click("[data-full]");
  s = await full(a);
  check(s?.frame === "0,40,1280,860" && (await until(() => a.js(`!!document.querySelector(".full-head .ds-strip .ds-open") && !document.querySelector(".ds .ds-strip")`))), "a dashboard's Sources is in the small head, not a row of its own", JSON.stringify(s));
  check((await until(async () => ((await d?.js("document.querySelector('[data-draw]')?.textContent")) === "2 days" ? "2 days" : null), 8000)) === "2 days", "and it's drawn");
  await a.click(".full-head .ds-open");
  check(await until(() => a.js(`(() => { const p = document.querySelector(".ds-panel")?.getBoundingClientRect(); return p && p.right === innerWidth && p.top === 40 })()`)), "Sources opens beside it");
  await a.shot("dashboard");
  await a.click(".full-head .ds-open");
  await a.key("Escape");
  check((await out(a)) && (await a.js(`!!document.querySelector(".ds .ds-strip")`)), "and is over the dashboard again, out of full screen");

  /* ---------- a doc ---------- */

  const note = (await req("POST", "/api/notes", { cookie, body: { title: "Plan", text: "We open on Tuesday.\n\n- One\n- Two\n" } })).id as string;
  const second = (await req("POST", "/api/notes", { cookie, body: { title: "Costs", text: "Ten.\n", parent: note, tab: true } })).id as string;
  await a.go(`#/notes/${note}`);
  await until(() => a.js(`document.querySelectorAll("[data-note-doc] .blk").length === 3`));
  await a.click(".nh-tools [data-full]");
  s = await full(a);
  check(s && !s.chrome && s.says === "Plan" && s.full, "a doc is its words and its name, and nothing beside them", JSON.stringify(s));
  await a.js(`(() => { const el = document.querySelector("[data-note-doc] .bt"); el.focus(); const n = el.firstChild; getSelection().collapse(n, n.length); })()`);
  await a.type(" Or not.");
  await a.key("Escape");
  check((await until(async () => /Tuesday\. Or not\./.test((await req("GET", `/api/notes/${note}`, { cookie })).text))) && (await seen(a)).full, "it's written in as ever, and Escape while typing isn't for full screen");
  await sleep(300);
  await a.shot("doc");
  if (await a.js(`!!document.querySelector('.nt-tab[href*="${second}"]')`)) {
    await a.click(`.nt-tab[href*="${second}"]`);
    check(await until(async () => ((x) => x.says === "Costs" && x.full)(await seen(a)), 6000), "a tab of it opens in full screen too", JSON.stringify(await seen(a)));
  }
  await a.go(`#/notes/${note}?full=1`);
  await until(() => a.js(`document.querySelectorAll("[data-note-doc] .blk").length === 3`));
  await a.js(`(() => { const n = document.querySelector("[data-note-doc] .bt").firstChild; getSelection().setBaseAndExtent(n, 3, n, 7); document.dispatchEvent(new Event("selectionchange")); document.querySelector("[data-note-doc] .bt").dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); })()`);
  const bar = await until(() => a.js(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.getClientRects().length && /^Comment$/.test((x.innerText || x.title || x.getAttribute("aria-label") || "").trim())); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`), 5000);
  if (bar) await a.clickAt(bar.x, bar.y);
  check(!!bar && (await out(a)) && (await a.js(`!!document.querySelector(".note-rail")?.getClientRects().length`)), "a comment leaves it, as it's written beside its words", JSON.stringify([bar, await seen(a)]));

  /* ---------- a phone ---------- */

  const p = await t.openTab(cookie, 390, 800);
  await p.go(`#/pages/${app}`);
  await until(() => p.js(`!!document.querySelector(".art-frame") && !!document.querySelector("[data-full]")`));
  const btn = await p.js(`(() => { const r = document.querySelector("[data-full]").getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth })()`);
  await p.click("[data-full]");
  s = await full(p);
  check(btn && s?.frame === "0,40,390,760" && !s.chrome && s.wide <= 0, "on a phone, its button is in reach and the app fills the screen", JSON.stringify([btn, s]));
  await p.shot("phone");
  await p.go(`#/notes/${note}?full=1`);
  s = await full(p);
  check(s && !s.chrome && s.wide <= 0, "a doc too", JSON.stringify(s));
  await p.shot("phone-doc");
  check(!t.errors.length, "no error on the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
