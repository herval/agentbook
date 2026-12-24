#!/usr/bin/env node
// What's said on a page, a dashboard, an app or a canvas (plugin/shared/comments.ts, server/api/page-comments.ts): a
// comment on a widget or a screen, replies, one that asks an agent and starts its thread, who sees them, what an agent
// reads and answers, and the side bar's Comments in a real browser (web/components/pages/comments.tsx).
// Run: node test/page-comments.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { stateOf } from "./harness-state.ts";

const FAKE = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || "/tmp"), "agentbook-pc-fake-"));
process.env.FAKE_CLAUDE_DIR = FAKE;
const t = await start("page-comments", 7330, 25);
const { req, cookie } = t;
try {
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  const made = await req("POST", "/api/procs/box-1/pages", { body: { title: "Launch", widgets: [{ id: "signups", type: "metric", title: "Sign-ups", data: { value: 41 } }, { id: "notes", type: "doc", data: { text: "Some words" } }] } });
  const pid = made.id || made.page?.id;
  check(made.status === 200 && pid, "an agent made a page", made.text?.slice(0, 300));
  const at = `/api/pages/${pid}`;
  const full = async () => await req("GET", at, { cookie });
  const row = async (as = cookie) => (await stateOf((p) => req("GET", p, { cookie: as }))).pages?.find((p: { id: string }) => p.id === pid);

  // ---------- said on a widget, or on all of it ----------
  const one = await req("POST", `${at}/comments`, { cookie, body: { text: "Is this since Monday?", place: "signups" } });
  let p = await full();
  check(one.comment && p.comments?.length === 1 && p.comments[0].place === "signups" && p.comments[0].quote === "Sign-ups" && p.comments[0].msgs[0].by.user === "oscar", "a comment on a widget says which, by its name", JSON.stringify(p.comments));
  check((await req("POST", `${at}/comments`, { cookie, body: { text: "Where?", place: "gone" } })).status === 404, "one on a widget that isn't there is refused");
  check((await req("POST", `${at}/comments`, { cookie, body: { text: "  " } })).status === 400, "and so is an empty one");
  const all = await req("POST", `${at}/comments`, { cookie, body: { text: "Looks good" } });
  check((await row())?.talk?.open === 2 && !(await row()).comments && (await full()).version === p.version, "a list says how many are open, not what they say, and a comment isn't a version", JSON.stringify(await row()));

  // ---------- an agent reads them and answers ----------
  const read = await req("GET", `/api/procs/box-1/pages/${pid}`);
  check(read.comments?.some((c: { id: string; on: string; messages: { who: string; text: string }[] }) => c.id === one.comment && c.on === "signups" && c.messages[0].who === "Oscar"), "ab_page_read lists what's said on it, and on what", read.text?.slice(0, 400));
  const said = await req("POST", `/api/procs/box-1/notes/on/${pid}/comment`, { body: { comment: one.comment, text: "Since Tuesday." } });
  p = await full();
  const c1 = p.comments.find((c: { id: string }) => c.id === one.comment);
  check(said.comment === one.comment && c1.msgs.length === 2 && c1.msgs[1].by.agent && c1.thread === "sess-a", "ab_note_comment answers in one, which then talks to its thread", said.text);
  const own = await req("POST", `/api/procs/box-1/notes/on/${pid}/comment`, { body: { place: "notes", text: "This is out of date." } });
  check(own.comment && (await full()).comments.length === 3, "and starts one of its own, on a widget", own.text);
  check((await req("POST", `/api/procs/box-1/notes/on/${pid}/comment`, { body: { place: "nowhere", text: "x" } })).status === 404, "not on one that isn't there");

  // ---------- resolved, and open again ----------
  await req("POST", `${at}/comments/${all.comment}/resolve`, { cookie, body: {} });
  check((await row())?.talk?.open === 2 && !!(await full()).comments.find((c: { id: string }) => c.id === all.comment).resolved, "Resolve closes one");
  await req("POST", `${at}/comments/${all.comment}`, { cookie, body: { text: "One more thing" } });
  check((await row())?.talk?.open === 3, "and saying something in it opens it again");

  // ---------- one that asks an agent starts its thread, on the page ----------
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-ask");
  const asked = await req("POST", `${at}/comments`, { cookie, body: { text: "@Claude add the weekly number", place: "signups", to: { agent: "claude" } } });
  check(asked.status === 200 && asked.lid, "a comment that names an agent starts a thread for it", asked.text);
  const call = await until(async () => fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).findLast((c) => c.args.some((a: string) => /weekly number/.test(a))), 8000);
  const prompt: string = call?.args.find((a: string) => /weekly number/.test(a)) || "";
  check(/in a comment on the dashboard "Launch"/.test(prompt) && prompt.includes(`comment "${asked.comment}"`) && /its widget "Sign-ups" \(signups\)/.test(prompt) && /ab_page_write/.test(prompt) && /ab_note_comment/.test(prompt), "which is told what it's on, how to change it, and how to answer", prompt.slice(0, 500));
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "kite", agent: "Claude", session_id: "sess-ask", cwd: call?.cwd || t.project } });
  check(await until(async () => (await full()).comments.find((c: { id: string }) => c.id === asked.comment)?.thread === "sess-ask", 8000), "and the comment knows its thread once it starts");
  check((await full()).threads?.some((s: { id: string; page?: string }) => s.id === "sess-ask"), "which is one of the page's threads");

  // ---------- who sees them ----------
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice" } })).cookie as string;
  for (const [as, who, act] of [[alice, "oscar", "ask"], [cookie, "alice", "yes"]]) await req("POST", `/api/people/${who}/contact`, { cookie: as, body: { act } });
  await req("POST", `${at}/contributors`, { cookie, body: { user: "alice", role: "view" } });
  const hers = await req("GET", at, { cookie: alice });
  check(hers.status === 200 && !hers.comments && !hers.talk, "someone who only looks at it doesn't see what's said on it", hers.text?.slice(0, 200));
  check((await req("POST", `${at}/comments`, { cookie: alice, body: { text: "hi" } })).status === 403, "and can't say anything on it");

  // ---------- the side bar ----------
  const tab = await t.openTab();
  await tab.go(`#/pages/${pid}`);
  await until(() => tab.js(`!!document.querySelector('[data-wid="signups"] .wg-talk.has-some')`));
  check((await tab.js(`document.querySelector('[data-wid="signups"] .wg-talk')?.textContent`)) === "2", "a widget says how many comments are open on it");
  await tab.click('[data-wid="signups"] .wg-talk');
  check(await until(() => tab.js(`document.querySelectorAll(".pg-bar .cc").length === 4`), 5000), "which opens the side bar's Comments", String(await tab.js(`document.querySelector(".pg-bar")?.innerText`)));
  await tab.shot("page-comments");
  const box = ".talk-foot ab-box";
  const empty = `(() => { const b = document.querySelector('${box}'); b.focus(); getSelection().selectAllChildren(b); document.execCommand("delete"); })()`;
  await tab.js(`document.querySelector('${box}').focus()`);
  await tab.type("@");
  await tab.type("Cla");
  const lists = await until(() => tab.js(`(() => { const l = document.querySelector(".mention-pop"); return l?.querySelector(".mp-row") ? l.innerText.replace(/\\s+/g, " ") : ""; })()`), 4000);
  check(/^\S.*?\bAgents Claude\b/.test(String(lists)), "@ in its box lists the agents to ask first", String(lists));
  await tab.key("Escape");
  check(await tab.js(`!document.querySelector(".mention-pop") && document.activeElement?.matches('${box}')`), "Esc closes the list and leaves you in the box");
  await tab.js(empty);
  await tab.type("From the bar");
  await tab.key("Enter");
  check(await until(async () => (await full()).comments.some((c: { place?: string; msgs: { text: string }[] }) => c.place === "signups" && c.msgs[0].text === "From the bar"), 6000), "Enter sends one, on the widget it was opened from", JSON.stringify((await full()).comments.map((c: { place?: string; msgs: { text: string }[] }) => [c.place, c.msgs[0].text])));
  await until(() => tab.js(`!!document.querySelector(".pg-bar .cc.is-on ab-box")`), 4000);
  await tab.js(`document.querySelector(".pg-bar .cc.is-on ab-box").focus()`);
  await tab.type("And a reply");
  await tab.key("Enter");
  check(await until(async () => (await full()).comments.some((c: { msgs: { text: string }[] }) => c.msgs[0].text === "From the bar" && c.msgs[1]?.text === "And a reply"), 6000), "and a reply goes under it");

  // One that didn't go is back in its box. One that's there, though its answer never came, isn't.
  const saidIt = async (text: string) => (await full()).comments.filter((c: { msgs: { text: string }[] }) => c.msgs.some((m) => m.text === text)).length;
  const cut = (arrives: boolean) => tab.js(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (o?.method !== "POST" || !/\\/comments/.test(String(u))) return f(u, o); window.fetch = f; if (${arrives}) await f(u, o); throw new TypeError("Failed to fetch"); }; })()`);
  const inBox = () => tab.js(`document.querySelector('${box}')?.textContent`);
  const toasts = () => tab.js(`[...document.querySelectorAll(".toast")].map((x) => x.innerText).join()`);
  await cut(false);
  await tab.js(`document.querySelector('${box}').focus()`);
  await tab.type("Lost on the way");
  await tab.key("Enter");
  check((await until(async () => /^Couldn't send the comment: agentbook didn't answer\./.test(String(await toasts())), 6000)) && (await inBox()) === "Lost on the way" && !/Lost on the way/.test(String(await tab.js(`document.querySelector(".bar-talk").innerText`))) && !(await saidIt("Lost on the way")), "one that doesn't go is back in its box, and says why", JSON.stringify([await toasts(), await inBox()]));
  await tab.js(`document.querySelector('${box}').focus()`);
  await tab.key("Enter");
  check((await until(async () => (await saidIt("Lost on the way")) === 1, 6000)) && (await inBox()) === "", "and Enter sends it again");
  await cut(true);
  await tab.type("There all along");
  await tab.key("Enter");
  check((await until(async () => (await saidIt("There all along")) === 1, 6000)) && (await until(() => tab.js(`/There all along/.test(document.querySelector(".bar-talk").innerText)`), 4000)) && (await inBox()) === "", "one that arrived stays said, though no answer came back", String(await inBox()));
  await tab.js(`[...document.querySelectorAll(".pg-bar .cc")].find((c) => /From the bar/.test(c.innerText)).click()`);
  await until(() => tab.js(`/From the bar/.test(document.querySelector(".pg-bar .cc.is-on")?.innerText || "")`), 4000);
  await tab.click('.pg-bar .cc.is-on .cc-acts button');
  check(await until(async () => !!(await full()).comments.find((c: { msgs: { text: string }[] }) => c.msgs[0].text === "From the bar").resolved, 6000), "its tick resolves it");

  // Asked by its name from the list. After the tick: the new comment's card grows and shrinks as its thread starts, which moves the ones under it.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-ask-2");
  await tab.js(`document.querySelector('${box}').focus()`);
  await tab.type("@");
  await tab.type("Cla");
  await until(() => tab.js(`/Claude/.test(document.querySelector(".mention-pop .mp-row")?.textContent || "")`), 4000);
  await tab.key("Enter");
  await tab.type("add the total");
  await tab.key("Enter");
  const toldIt = await until(async () => (await full()).comments.find((c: { msgs: { text: string }[]; launch?: string; thread?: string }) => c.msgs[0].text === "@Claude add the total" && (c.launch || c.thread)), 8000);
  check(toldIt, "an agent picked from the list is asked, and its name is what's said", JSON.stringify((await full()).comments.at(-1)));
  await tab.js(`document.querySelectorAll(".bar-two button")[0].click()`);
  check(await until(() => tab.js(`!!document.querySelector(".pg-bar .bar-row") && !document.querySelector(".pg-bar .cc")`), 4000), "Threads is a click away");

  // ---------- a canvas: on one of its screens ----------
  const screen = (w: string) => b64(`<!doctype html><title>${w}</title><h1>${w}</h1>`);
  const canvas = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Checkout", files: { "canvas.json": b64(JSON.stringify({ boards: { "cart.html": { x: 0, y: 0, w: 600, h: 400, title: "The cart" }, "pay-now.html": { x: 680, y: 0, w: 600, h: 400 } } })), "cart.html": screen("Cart"), "pay-now.html": screen("Pay") } } });
  const on = await req("POST", `/api/pages/${canvas.id}/comments`, { cookie, body: { text: "Bigger button", place: "pay-now.html" } });
  const cv = await req("GET", `/api/pages/${canvas.id}`, { cookie });
  check(on.comment && cv.comments?.[0]?.quote === "Pay now" && cv.screens?.map((s: { title: string }) => s.title).join() === "The cart,Pay now", "a comment goes on one of a canvas's screens, by its name", JSON.stringify([cv.comments, cv.screens]));
  check((await req("GET", `/api/procs/box-1/pages/${canvas.id}`)).comments?.[0]?.on === "pay-now.html", "and its agent reads which");
  await tab.go(`#/pages/${canvas.id}`);
  const shown = await until(() => t.frame(/index\.html|\/a\//), 8000);
  await until(() => tab.js(`document.querySelectorAll(".bar-two button").length === 2`));
  await tab.js(`document.querySelectorAll(".bar-two button")[1].click()`);
  await until(() => tab.js(`!!document.querySelector(".cc-on")`));
  await tab.click(".cc-on");
  check(shown && (await until(() => tab.js(`/in=pay-now/.test(location.hash)`), 6000)), "its name opens that screen in the canvas", String(await tab.js("location.hash")));
  check(await until(() => tab.js(`document.querySelector(".talk-on select")?.value === "pay-now.html"`), 4000), "and the next comment is on the screen you're at");
  await tab.shot("canvas-comments");

  // ---------- a phone ----------
  const phone = await t.openTab(cookie, 390, 800);
  await phone.go(`#/pages/${pid}`);
  await until(() => phone.js(`!!document.querySelector('[data-wid="signups"] .wg-talk')`));
  await phone.click('[data-wid="signups"] .wg-talk');
  check(await until(() => phone.js(`!!document.querySelector(".pg-bar .cc") && document.body.classList.contains("bar-sheet")`), 5000), "on a phone they're a sheet over the page");
  const wide = await phone.js("({ page: document.documentElement.scrollWidth, screen: innerWidth })");
  check(wide && wide.page <= wide.screen, "no wider than the screen", JSON.stringify(wide));
  await sleep(400);
  await phone.shot("page-comments-phone");
  check(!t.errors.length, "no error on the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
  fs.rmSync(FAKE, { recursive: true, force: true });
}
