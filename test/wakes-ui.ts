#!/usr/bin/env node
// What reaches a thread from elsewhere, as the page draws it, in a real browser (web/components/thread/WakeCard.tsx):
// what its agent waited for (ab_when) as a card of the thread, the pull request or the task, with how that came out and
// what the agent meant to do then; and another thread's ping (ab_ping) as that agent's own message. In the
// conversation, in the queue, on a card in the feed, in the chat and in the Workbench, on a computer and a phone.
// Run: node test/wakes-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> for pictures)

import fs from "node:fs";
import path from "node:path";
import { pull } from "./fake-gh-pulls.ts";
import { startGitHub } from "./fake-github.ts";
import type { Json } from "./harness-types.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

const TOKEN = "ghu_owner_0123456789";
let ghFile = "";
const rows = (o: Json = {}) => pull({ repo: "acme/shop", number: 11, title: "Timeline: one row per clip", head: "rows", author: "maria", ...o });
const zoom = (o: Json = {}) => pull({ repo: "acme/shop", number: 9, title: "Zoom the timeline with the wheel", head: "zoom", author: "maria", ...o });
const github = (...pulls: unknown[]) => fs.writeFileSync(ghFile, JSON.stringify({ tokens: { [TOKEN]: { login: "oscar" } }, repos: { "acme/shop": { pulls } } }));
const site = await startGitHub({ ghFile: (ghFile = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "agentbook-wakes-gh-")), "gh.json")) });
github(rows(), zoom());

const t = await start("wakes-ui", 5600, 20, (home) => {
  fs.mkdirSync(path.join(home, "fake-claude"), { recursive: true });
  return { FAKE_CLAUDE_DIR: path.join(home, "fake-claude"), AGENTBOOK_GITHUB_API_URL: site.url, AGENTBOOK_PR_MS: "300", AGENTBOOK_PR_TICK_MS: "150", AGENTBOOK_HOOKS_SWEEP_MS: "300" };
});
const { req, cookie, hello } = t;
type Tab = Awaited<ReturnType<typeof t.openTab>>;
const owner = (p: string, body: object = {}) => req("POST", p, { cookie, body });
const as = (proc: string) => (p: string, body: object = {}) => req("POST", `/api/procs/${proc}${p}`, { body });
const thread = async (label: string, agent: string, title: string) => {
  await hello({ proc: `p-${label}`, label, agent, session_id: `sess-${label}` });
  const say = as(`p-${label}`);
  await say("/post", { title });
  return Object.assign(say, {
    begin: () => say("/status", { state: "working", turn: "start" }),
    end: async (text: string, line = "") => {
      if (line) await say("/shape", { verdict: "done", line, stage: "idle" });
      await say("/messages", { from: "agent", text });
      await say("/status", { state: "idle", turn: "end" });
    },
  });
};
const curlew = await thread("curlew", "Claude", "Record the promo");
const rook = await thread("rook", "Claude", "Cut the music");
const ibis = await thread("ibis", "Codex", "Record the voice");
const wren = await thread("wren", "Codex", "The sheet's row height");
const when = async (body: object) => {
  const r = await curlew("/thread/when", body);
  if (!r.hook) console.log("      (no wait made)", JSON.stringify(r).slice(0, 300));
  return r.hook as Json;
};
const messages = async (): Promise<Json[]> => (await req("GET", "/api/sessions/sess-curlew", { cookie })).messages || [];
const wakes = async (n: number) => until(async () => (await messages()).filter((m) => m.hook).length >= n, 12e3);
const js = (tab: Tab, sel: string, get: string) => tab.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? ${get} : null })()`);
const text = async (tab: Tab, sel: string) => String((await js(tab, sel, `e.innerText.replace(/\\s+/g, " ")`)) ?? "");
const ready = (tab: Tab, sel: string, ms = 8000) => until(() => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`), ms);
const wide = (tab: Tab) => tab.js("document.documentElement.scrollWidth - innerWidth") as Promise<number>;

// ---------- two threads finishing, one with something to say ----------
// (An agent waits for another agent's thread once its person names that there.)
await owner("/api/sessions/sess-curlew/messages", { text: "Put Claude rook's music and Codex ibis's voice in the cut." });
await curlew.end("The cut is timed. Two threads have the music and the voice.");
await rook.begin();
await ibis.begin();
const both = await when({ threads: ["rook", "ibis"], until: "idle", all: true, say: "Put the two in the cut, then render a draft." });
await rook.end("Cut.", "The music is cut to 41 s for #11");
await ibis.end("Recorded.");
check(await wakes(1), "two threads finishing wake a third");

const tab = await t.openTab(cookie);
await tab.go("#/threads/sess-curlew");
const card = `#convo .wake[data-hook="${both.id}"]`;
check(await ready(tab, card), "the conversation has a card of what it waited for", await text(tab, "#convo"));
const said = await text(tab, card);
check(/^Claude rook Finished The music is cut to 41 s for #11 \d\d:\d\d Codex ibis Finished Record the voice Then Put the two in the cut, then render a draft\.$/.test(said), "each thread with how it came out: what it said, or what it's for", said);
check(!/\[Hook|ab_when|You said, when you made it|Done waiting/.test(await text(tab, "#convo")), "and none of the words its agent gets with it", await text(tab, "#convo"));
check((await js(tab, card, `[...e.querySelectorAll(".wake-row .av img")].length`)) === 2 && (await js(tab, card, `[...e.querySelectorAll(".wake-row")].map((r) => r.getAttribute("href")).join()`)) === "#/threads/sess-rook,#/threads/sess-ibis", "each by its bird, and a click opens it", String(await js(tab, card, "e.outerHTML.slice(0, 900)")));
check((await js(tab, card, `e.querySelector("button.wake-then") === null`)) === true, "a note that fits has nothing to open");

// ---------- pull requests: merged, and closed instead ----------
check((await owner("/api/connectors", { kind: "github", api_key: TOKEN, states: [] })).status === 200, "the person connects GitHub");
const merge = await when({ pr: "acme/shop#11", until: "merged", say: "Record the timeline's part from main." });
const shut = await when({ pr: "acme/shop#9", until: "merged", say: "Record the zoom." });
await sleep(800);
github(rows({ state: "MERGED", closed: 5, mergedBy: "bo" }), zoom({ state: "CLOSED", closed: 5 }));
check(await wakes(3), "a merge and a close wake it");
const pr = (h: Json) => `#convo .wake[data-hook="${h.id}"]`;
await ready(tab, pr(shut));
const merged = await text(tab, pr(merge));
check(/^acme\/shop#11 Merged @bo Timeline: one row per clip \d\d:\d\d Then Record the timeline's part from main\.$/.test(merged), "a merged one: its number, that it's merged and by whom, and its title", merged);
check((await js(tab, `${pr(merge)} .wake-row`, `e.href + " " + e.target`)) === "https://github.com/acme/shop/pull/11 _blank", "it opens on GitHub");
const closed = await text(tab, pr(shut));
check(/^acme\/shop#9 Closed, not merged Zoom the timeline with the wheel \d\d:\d\d Planned Record the zoom\.$/.test(closed), "one closed instead says so, and its note is only what was planned", closed);

// ---------- a deadline ----------
await rook.begin();
const late = await when({ threads: ["rook"], until: "needs_you", by: "0.03m", say: "Pick the take yourself." });
check(await wakes(4), "its deadline passing wakes it");
await ready(tab, pr(late));
check(/^Claude rook No question by \d\d:\d\d Cut the music \d\d:\d\d Planned Pick the take yourself\.$/.test(await text(tab, pr(late))), "with what didn't happen, and by when", await text(tab, pr(late)));

// ---------- another thread's ping ----------
await owner("/api/sessions/sess-wren/messages", { text: "Tell Claude curlew the rows are taller now." });
const PING = "The rows are **28 px** high now, not 24.";
const pinged = await wren("/thread/ping", { to: "curlew", text: PING });
check(pinged.status === 200, "a thread pings it", JSON.stringify(pinged));
const ping = `#convo [data-ping="sess-wren"]`;
check(await ready(tab, ping), "the ping is in the conversation");
check((await text(tab, `${ping} .cmt-bub`)) === "Codex wren The rows are 28 px high now, not 24.", "as its sender's own message: its name, then its words", await text(tab, `${ping} .cmt-bub`));
check((await js(tab, `${ping} > .av img`, "!!e.src")) === true && (await js(tab, `${ping} .cmt-bub`, "getComputedStyle(e).backgroundColor")) !== (await js(tab, `#convo .cmt-agent:not(.cmt-ping) .cmt-bub`, "getComputedStyle(e).backgroundColor")), "with its bird and its colour");
check((await js(tab, `${ping} .cmt-bub b a`, `e.getAttribute("href")`)) === "#/threads/sess-wren", "and its name opens its thread");
await tab.js(`document.querySelector(${JSON.stringify(card)}).scrollIntoView()`);
await tab.shot("wakes-convo");

// ---------- in the queue ----------
await curlew.begin();
await curlew("/messages", { from: "agent", text: "Recording the closing line." });
const NOTE = `The other thread ended a turn. ${"Look for the sheet editor's pull request, record its part from the branch, then look at the stills. ".repeat(3)}If there's none yet, wait for the thread again.`;
const next = await when({ threads: ["rook"], until: "idle", say: NOTE });
await rook.end("Up.", "The editor is up as #12; merging needs your click");
const queued = `.q-tray .wq .wake[data-hook="${next.id}"]`;
check(await ready(tab, queued), "while it works, what woke it waits in the queue as the same card", await text(tab, ".q-tray"));
check(/^Claude rook Finished The editor is up as #12; merging needs your click \d\d:\d\d Then The other thread ended a turn\./.test(await text(tab, queued)) && !/\[Hook/.test(await text(tab, ".q-tray")), "without the words its agent gets with it", await text(tab, ".q-tray"));
check((await js(tab, ".q-tray", `!e.querySelector(".av.you") && !e.querySelector("[data-queue-edit]") && !!e.querySelector('[data-queue-op="now"].icon-btn') && !!e.querySelector('[data-queue-op="drop"]')`)) === true, "not as yours: Send now and Remove, and nothing to edit");
const height = () => js(tab, `${queued} .wake-then > span`, "Math.round(e.getBoundingClientRect().height)") as Promise<number>;
const folded = await height();
await tab.click(`${queued} button.wake-then`);
check(await until(async () => (await height()) > folded * 1.8, 3000), "a long note is two lines until it's opened", `${folded} → ${await height()}`);
await tab.shot("wakes-queue-open");
await tab.click(`${queued} button.wake-then`);
check(await until(async () => (await height()) === folded, 3000), "and again once it's shut");
// Six since its person last wrote there (the four before, the first ping, and this one): the machine takes no more.
const LAST = "No more wake-ups until you write here.";
check((await text(tab, queued)).endsWith(LAST) && !(await text(tab, "#convo")).includes(LAST), "the last wake it takes before its person writes says so, and no other", await text(tab, queued));
await owner("/api/sessions/sess-curlew/messages", { text: "Then the credits.", queue: true });
check(await until(() => tab.js(`!!document.querySelector(".q-tray .av.you") && document.querySelectorAll(".q-tray [data-queue-edit].icon-btn").length === 1`), 5000), "what its person queues is still theirs, with Edit", await text(tab, ".q-tray"));
check(await until(async () => !(await text(tab, queued)).includes(LAST), 3000), "and once they've written, that line goes", await text(tab, queued));
await wren("/thread/ping", { to: "curlew", text: "The export is **done** too." });
const waiting = `.q-tray .cmt-queued.is-theirs`;
check((await ready(tab, waiting)) && /^Codex wren The export is done too\.$/.test(await text(tab, waiting)) && (await js(tab, waiting, `!!e.querySelector(":scope > .av img") && !e.querySelector("[data-queue-edit]")`)) === true, "a ping waits there as its sender's, with nothing to edit", await text(tab, waiting));
await tab.shot("wakes-queue");
await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
await tab.shot("wakes-queue-dark");
await tab.js(`document.querySelector(${JSON.stringify(card)}).scrollIntoView()`);
await tab.shot("wakes-convo-dark");
await tab.cdp("Emulation.setEmulatedMedia", { features: [] });
await tab.js(`localStorage.setItem("agentbook.feedView", "chat")`);
await tab.go("#/?open=sess-curlew");
check((await ready(tab, `.cm-convo .wake[data-hook="${both.id}"]`)) && (await ready(tab, `.cm-trays .wake[data-hook="${next.id}"]`)), "the chat has the same cards", await text(tab, ".cm-convo"));
await tab.js(`document.querySelector('.cm-convo .wake[data-hook="${late.id}"]').scrollIntoView()`);
await tab.shot("wakes-chat");
await tab.js(`localStorage.setItem("agentbook.feedView", "workbench")`);
await tab.go("#/threads/sess-curlew");
if (await ready(tab, ".wb-chat .wake")) {
  check((await js(tab, `.wb-chat [data-ping="sess-wren"] > .av`, "e.getBoundingClientRect().width > 10")) === true, "in the Workbench, a ping keeps its sender's face");
  await tab.js(`document.querySelector('.wb-chat .wake[data-hook="${both.id}"]').scrollIntoView()`);
  await tab.shot("wakes-workbench");
} else check(false, "the Workbench has the cards", String(await tab.js("document.body.innerText.slice(0, 300)")));
await tab.js(`localStorage.removeItem("agentbook.feedView")`);
await tab.go("#/");
const onCard = `.post .q-tray .wake[data-hook="${next.id}"]`;
check((await ready(tab, onCard)) && !/Then|\[Hook/.test(await text(tab, onCard)) && /^Claude rook Finished/.test(await text(tab, onCard)), "on its card in the feed, what waits next is the card without the plan", await text(tab, onCard));
await tab.js(`document.querySelector(${JSON.stringify(onCard)})?.scrollIntoView({ block: "center" })`);
await tab.shot("wakes-feed");

// ---------- on a phone ----------
const phone = await t.openTab(cookie, 390, 844);
await phone.go("#/threads/sess-curlew");
await ready(phone, queued);
check((await wide(phone)) <= 0 && (await js(phone, queued, "e.getBoundingClientRect().right <= innerWidth")) === true, "on a phone, the cards fit", String(await wide(phone)));
await phone.js(`document.querySelector(".q-tray").scrollIntoView({ block: "end" })`);
await phone.shot("wakes-phone-queue");
await phone.js(`document.querySelector(${JSON.stringify(card)}).scrollIntoView()`);
await phone.shot("wakes-phone");

// ---------- going in ----------
await tab.go("#/threads/sess-curlew");
await ready(tab, queued);
await tab.click(`.q-tray .wq:has(.wake[data-hook="${next.id}"]) [data-queue-op="now"]`);
check(await ready(tab, `#convo .wake[data-hook="${next.id}"]`), "Send now puts it in the conversation, as the same card", await text(tab, ".q-tray"));

check(!t.errors.length, "no script errors", t.errors.join("\n"));
site.close();
fs.rmSync(path.dirname(ghFile), { recursive: true, force: true });
await t.end();
