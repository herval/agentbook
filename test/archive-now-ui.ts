#!/usr/bin/env node
// Archive on the click, in a real browser (web/lib/leaving.ts), with the page's request held where a slow server would hold
// it: the thread is off its list before the server hears, and what the server says of it meanwhile doesn't bring it back;
// refused, or with nobody answering, it's back where it was, and why is said; brought back while it's still on its way,
// it ends up back; and in the Workbench, the Chat and the Board what comes next shows at once.
// Run: node test/archive-now-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("archive-now-ui", 7792, 16);
const say = (name: string, text: string) => t.req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text } });
const NAMES: [string, string][] = [["lark", "Dinner on Friday"], ["robin", "Speed up the importer"], ["heron", "Ship the queue"], ["wren", "Tidy the README"], ["finch", "Rename the bucket"], ["kite", "Check the cart"]];
for (const [name, title] of NAMES) {
  await t.hello({ proc: `p-${name}`, label: name, session_id: `${name}-0001` });
  await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
  await say(name, `${title}: done.`);
  await t.req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end" } });
}
// kite went on from heron: its subthread.
await t.req("POST", "/api/sessions/kite-0001/from", { cookie: t.cookie, body: { from: "heron-0001" } });
const isArchived = async (name: string) => (await t.req("GET", "/api/q/feed?filter=archived&n=100", { cookie: t.cookie })).list?.includes(`thread:${name}-0001`);

const tab = await t.openTab(undefined, 1440, 900);
const seen = (expr: string, ms = 8000) => until(async () => (await tab.js(`!!(${expr})`)) || null, ms);
const says = () => tab.js(`document.querySelector(".toast")?.innerText || ""`);
// Archive's requests, held as they leave the page until the test lets each go.
const held: { id: string; url: string; body: string }[] = [];
tab.on("Fetch.requestPaused", (p: Json) => held.push({ id: p.requestId, url: p.request.url, body: p.request.postData || "" }));
await tab.cdp("Fetch.enable", { patterns: [{ urlPattern: "*/flag" }] });
const nextHeld = async () => {
  await until(async () => held.length || null, 5000);
  return held.shift()!;
};
const pass = (h: { id: string }) => tab.cdp("Fetch.continueRequest", { requestId: h.id });
// The threads a list shows, in order.
const card = (name: string) => `document.querySelector('main [data-thread="${name}-0001"]')`;
const cards = () => tab.js(`[...new Set([...document.querySelectorAll("main [data-thread]")].map((e) => e.dataset.thread.slice(0, -5)))].join()`);
// Clicked, and what's there once the page has drawn, with the request still held.
const clickThen = (sel: string, then: string) => tab.js(`new Promise((done) => { document.querySelector(${JSON.stringify(sel)}).click(); requestAnimationFrame(() => requestAnimationFrame(() => done(${then}))); })`);
const archive = (name: string) => `main [data-thread="${name}-0001"] .post-acts [data-flag="archived"]`;

/* ---------- the feed ---------- */
await tab.go("#/");
await seen(`${card("lark")} && ${card("robin")} && ${card("heron")} && ${card("wren")}`);
check(await clickThen(archive("robin"), `!${card("robin")} && !!${card("lark")}`), "a card is gone as Archive is clicked, before the server has heard");
let h = await nextHeld();
check(h?.body === '{"archived":true}' && !(await isArchived("robin")), "(its request is still on the way)", h?.body);
await say("robin", "One more thing: the index is 40 MB.");
await say("lark", "And they have a terrace.");
await seen(`/terrace/.test(${card("lark")}?.innerText)`);
check(!(await tab.js(`!!${card("robin")}`)), "what the server says of it meanwhile doesn't bring it back");
await tab.js(`location.hash = "#/tasks"`);
await seen(`!${card("lark")}`);
await tab.js(`location.hash = "#/"`);
await seen(card("lark"));
await sleep(600);
check(!(await tab.js(`!!${card("robin")}`)), "nor does the list asked for again");
await pass(h);
check(await seen(`/^Archived/.test(document.querySelector(".toast")?.innerText)`), "the server's yes says so");
await sleep(1500);
check((await isArchived("robin")) && !(await tab.js(`!!${card("robin")}`)), "and it's archived there, and stays gone");
// Brought back from somewhere else: nothing here still hides it.
await t.req("POST", "/api/sessions/robin-0001/flag", { cookie: t.cookie, body: { archived: false } });
await tab.go("#/");
check(await seen(card("robin")), "brought back elsewhere, it's on the feed");

/* ---------- it couldn't be archived ---------- */
await seen(card("wren"));
const was = await cards();
check(await clickThen(archive("wren"), `!${card("wren")}`), "a card is gone as it's clicked");
h = await nextHeld();
await tab.cdp("Fetch.fulfillRequest", { requestId: h.id, responseCode: 409, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify({ error: "brick is offline." })).toString("base64") });
check(await seen(card("wren"), 3000), "refused, it comes back");
check((await cards()) === was && /brick is offline/.test(await says()), "where it was, and why is said", `${was} -> ${await cards()} "${await says()}"`);
await clickThen(archive("wren"), "1");
h = await nextHeld();
await tab.cdp("Fetch.failRequest", { requestId: h.id, errorReason: "ConnectionRefused" });
check((await seen(card("wren"), 3000)) && /^Couldn't archive: agentbook isn't answering\./.test(await says()), "with nobody answering it comes back too", await says());
await tab.shot("refused");

/* ---------- its page, and back before it's done ---------- */
await tab.go("#/threads/finch-0001");
const flag = `main .post-acts [data-flag="archived"]`;
await seen(`document.querySelector('${flag}')`);
const label = `document.querySelector('${flag}').innerText.trim()`;
check((await clickThen(flag, label)) === "Unarchive", "on its own page the button is Unarchive at once");
h = await nextHeld();
await tab.js(`document.querySelector('${flag}').click()`);
await sleep(400);
check(!held.length, "Unarchive waits for the archive it undoes");
await pass(h);
const second = await nextHeld();
check(second?.body === '{"archived":false}', "then goes", second?.body);
await pass(second);
check((await seen(`${label} === "Archive"`)) && !(await isArchived("finch")), "and the thread ends up back");

/* ---------- a subthread goes, and comes back, with its thread ---------- */
await tab.go("#/");
await seen(card("heron"));
await clickThen(archive("heron"), "1");
h = await nextHeld();
await tab.js(`location.hash = "#/threads/kite-0001"`);
check(await seen(`/Unarchive/.test(document.querySelector('main')?.innerText)`), "its subthread is archived with it at once");
await tab.cdp("Fetch.failRequest", { requestId: h.id, errorReason: "ConnectionRefused" });
check(await seen(`/Archive/.test(document.querySelector('main')?.innerText) && !/Unarchive/.test(document.querySelector('main').innerText)`), "and back with it");

/* ---------- the Workbench, the Chat, the Board ---------- */
const pick = async (mode: string) => {
  await tab.click(".mp-now");
  await tab.click(`.mp-list [data-mode="${mode}"]`);
};
await tab.go("#/");
await pick("workbench");
await seen(`document.querySelectorAll(".wb-rail [data-wb-row]").length > 3`);
const rail: string[] = await tab.js(`[...document.querySelectorAll(".wb-rail [data-wb-row]")].map((e) => e.dataset.wbRow)`);
await tab.js(`document.querySelector('.wb-rail [data-wb-row="${rail[0]}"] button, .wb-rail button[data-wb-row="${rail[0]}"]').click()`);
await seen(`decodeURIComponent(location.hash).includes("open=${rail[0]}")`);
const next = await clickThen(`[data-wb-archive="${rail[0]}"]`, `[!document.querySelector('.wb-rail [data-wb-row="${rail[0]}"]'), decodeURIComponent(location.hash)]`);
check(next?.[0] && next[1].includes(`open=${rail[1]}`), "in the Workbench the row goes and the one below opens at once", JSON.stringify({ rail, next }));
h = await nextHeld();
await tab.cdp("Fetch.fulfillRequest", { requestId: h.id, responseCode: 409, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify({ error: "brick is offline." })).toString("base64") });
await seen(`document.querySelector('.wb-rail [data-wb-row="${rail[0]}"]')`);
const now = await tab.js(`[[...document.querySelectorAll(".wb-rail [data-wb-row]")].map((e) => e.dataset.wbRow).join(), decodeURIComponent(location.hash)]`);
check(now[0] === rail.join() && now[1].includes(`open=${rail[1]}`), "refused, the row is back where it was, and what you're reading stays open", JSON.stringify(now));
await tab.shot("workbench-back");
await pick("chat");
await tab.click('[data-chat-thread="lark-0001"]');
await seen(`document.querySelector('.cm-thread [data-chat-do="archive"]')`);
check(await clickThen('.cm-thread [data-chat-do="archive"]', `!document.querySelector('.cm-thread [data-chat-do="archive"]') && !document.querySelector('[data-chat-thread="lark-0001"]')`), "in the Chat the conversation shuts and its row goes at once");
await pass(await nextHeld());
check(await until(async () => (await isArchived("lark")) || null), "and it's archived");
await pick("board");
await seen(`document.querySelector('[data-board-lane] [aria-label="Archive Rename the bucket"]')`);
check(await clickThen('[data-board-lane] [aria-label="Archive Rename the bucket"]', `!document.querySelector('[aria-label="Archive Rename the bucket"]')`), "on the Board a card goes at once");
h = await nextHeld();
check(!(await tab.js(`!!document.querySelector(".toast-act")`)), "and the last one's Undo goes, before this one's comes");
await pass(h);
await seen(`document.querySelector(".toast-act")`);
await tab.click(".toast-act");
h = await nextHeld();
await pass(h);
check(await seen(`document.querySelector('[aria-label="Archive Rename the bucket"]')`), "and Undo brings it back", `${h?.url} ${h?.body}`);
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
