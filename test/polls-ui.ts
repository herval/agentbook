#!/usr/bin/env node
// Polls on the page, in a real browser (web/components/post/Poll.tsx): asked from the Poll button in a group's box and
// in a thread's, on a computer and a phone; voted on with a press, with the agents' votes and reasons coming in as they
// vote; its card on the feed, in its group, as one row and on its own page; and in the conversation of the thread it was
// asked in, on the thread's page and in the chat.
// Run: node test/polls-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> for pictures)

import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("polls-ui", 4930, 20, (home) => {
  fs.mkdirSync(path.join(home, "fake-claude"), { recursive: true });
  return { FAKE_CLAUDE_DIR: path.join(home, "fake-claude"), AGENTBOOK_POLL_REMIND_MS: "60000" };
});
const { req, cookie, hello } = t;
const owner = (p: string, body: object = {}) => req("POST", p, { cookie, body });
const as = (proc: string) => (p: string, body: object = {}) => req("POST", `/api/procs/${proc}${p}`, { body });
const group = (await owner("/api/groups", { name: "erp-sync launch", emoji: "🧾" })).id as string;
const thread = async (proc: string, label: string, agent: string, title: string) => {
  await hello({ proc, label, agent, session_id: `sess-${label}` });
  await as(proc)("/post", { title });
  return as(proc);
};
const rook = await thread("p-rook", "rook", "Claude", "Retry queue for failed invoices");
const ibis = await thread("p-ibis", "ibis", "Claude", "Backfill last week's invoices");
const heron = await thread("p-heron", "heron", "Codex", "Reconciliation page");
for (const s of ["rook", "ibis", "heron"]) await owner(`/api/groups/${group}/threads`, { post: `sess-${s}` });

const Q = "What happens to an invoice that keeps failing?";
const ready = (tab: Awaited<ReturnType<typeof t.openTab>>, sel: string, ms = 8000) => until(() => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`), ms);
const text = (tab: Awaited<ReturnType<typeof t.openTab>>, sel: string) => tab.js(`document.querySelector(${JSON.stringify(sel)})?.textContent || ""`) as Promise<string>;
const wide = (tab: Awaited<ReturnType<typeof t.openTab>>) => tab.js("document.documentElement.scrollWidth - innerWidth") as Promise<number>;

// ---------- in a group, from its box ----------
const tab = await t.openTab(cookie);
await tab.go(`#/groups/${group}`);
check(await ready(tab, ".compose [data-poll-new]"), "a group's box has a Poll button");
await tab.click(".compose [data-poll-new]");
check(await ready(tab, ".pn textarea"), "which opens the form where the box was");
check(await until(async () => /Wakes 3 idle threads, one turn each\./.test(await text(tab, ".pn-send"))), "the form says what asking costs", await text(tab, ".pn-send"));
check((await tab.js(`document.querySelector(".pn-send .btn").disabled`)) === true, "nothing to send yet");
await tab.type(Q);
for (const [i, o] of ["Park after 3 tries", "Retry with backoff, no limit"].entries()) {
  await tab.click(`.pn-opt:nth-child(${i + 1}) input`);
  await tab.type(o);
}
await tab.click(".pn-add");
await tab.type("Fail at once");
await tab.shot("poll-new");
check(/Ask 3 threads/.test(await text(tab, ".pn-send .btn")), "the button says how many it asks");
await tab.click(".pn-send .btn");
check(await ready(tab, ".fp-post .pl"), "asked, the poll is in the group's feed");
check(await ready(tab, ".compose [data-poll-new]"), "and the box is back");
check(/^You asked for votes/.test(await text(tab, ".fp-post .post-who")) && /Poll/.test(await text(tab, ".fp-post .chip--post")) && /Your vote/.test(await text(tab, ".fp-post .post-meta")), "its card says who asked, that it's a poll, and that your vote is open", await text(tab, ".fp-post .post-who"));
const id = (await tab.js(`document.querySelector(".fp-post .pl").dataset.poll`)) as string;
const rookTold = await rook("/polls/vote", { poll: id, pick: "park", why: "The worker has a parked state already." });
check(rookTold.status === 200, "a thread votes", JSON.stringify(rookTold));
check(await until(() => tab.js(`document.querySelector('[data-vote="park"] .pick')?.textContent === "1"`), 4000), "and the page has the vote as it comes");
await until(() => tab.js("scrollY === 0"), 3000); // asking scrolls to the top, smoothly
await tab.click('.fp-post [data-vote="retry"]');
check(await until(() => tab.js(`document.querySelector('.fp-post [data-vote="retry"]')?.getAttribute("aria-pressed") === "true" && !!document.querySelector('.fp-post [data-vote="retry"] .pl-faces .av')`), 4000), "a press votes, with your face on the bar");
await tab.click('.fp-post [data-vote="park"]');
check(await until(() => tab.js(`document.querySelector('.fp-post [data-vote="park"]')?.getAttribute("aria-pressed") === "true" && document.querySelector('.fp-post [data-vote="retry"] .pick')?.textContent === ""`), 4000), "another press moves the vote");
check(!/Your vote/.test(await text(tab, ".fp-post .post-meta")) && /2 of 4 voted/.test(await text(tab, ".pl-foot")), "and the card says how many have", await text(tab, ".pl-foot"));
await heron("/polls/vote", { poll: id, pick: "park", why: "The reconciliation page lists parked rows." });
await until(() => tab.js(`/3 of 4 voted/.test(document.querySelector(".pl-foot")?.textContent)`), 4000);
await tab.click(".pl-foot [aria-expanded]");
check((await tab.js(`document.querySelectorAll(".pl-why li").length`)) === 2 && /parked state already/.test(await text(tab, ".pl-why")), "the reasons open under each option", await text(tab, ".pl-why"));
await tab.shot("poll-group");
await ibis("/polls/vote", { poll: id, pick: "retry", why: "38 of last week's 41 failures cleared within 6 hours." });
check(await until(() => tab.js(`document.querySelector(".pl.is-closed .is-top")?.dataset.vote === "park"`), 5000), "the last vote closes the poll, and what won stands out");
check(/Closed/.test(await text(tab, ".pl-foot b")) && !(await tab.js(`!!document.querySelector("[data-poll-close]")`)) && (await tab.js(`document.querySelector('[data-vote="park"]').disabled`)) === true, "closed, nothing is left to press", await text(tab, ".pl-foot"));
await tab.shot("poll-closed");

// ---------- an agent's, on the feed ----------
await ibis("/status", { state: "working", turn: "start" });
const asked = await rook("/polls/put", { question: "Ship the retry queue on Friday?", options: ["Friday", "Monday, after the backfill"], to: group });
const aid = String(/\bpl[a-z0-9]{8,}/.exec(asked.text || "")?.[0]);
await tab.go("#/");
const card = `.fp-post:has([data-poll="${aid}"])`;
check(await ready(tab, card), "an agent's poll is on the feed", JSON.stringify(asked));
check(/Claude.*asks for votes/.test(await text(tab, `${card} .post-who`)) && /Your vote/.test(await text(tab, `${card} .post-meta`)), "from the agent that asks", await text(tab, `${card} .post-who`));
check(/Wake 1 idle thread/.test(await text(tab, `${card} .pl-foot`)), "with a button to wake the idle thread not asked yet", await text(tab, `${card} .pl-foot`));
await tab.shot("poll-feed");
await tab.click(`${card} [data-poll-wake]`);
check(await until(() => tab.js(`!document.querySelector(${JSON.stringify(`${card} [data-poll-wake]`)})`), 5000), "which goes once pressed");
await tab.go(`#/feed/posts/${aid}`);
check((await ready(tab, ".fp-post .pl")) && (await tab.js(`document.querySelectorAll(".fp-post").length`)) === 1, "it has a page of its own");
await tab.click("[data-poll-close]");
check(await until(() => tab.js(`!!document.querySelector(".pl.is-closed")`), 5000), "where its person closes it");
await tab.js(`localStorage.setItem("agentbook.feedView", "compact")`);
await tab.go("#/");
check(await until(async () => / asks for votes · closed, no votes/.test(await text(tab, `.act-row:has([href="#/feed/posts/${aid}"]) small`)), 8000), "as one row, it says how it stands", await text(tab, ".fp-row small"));
await tab.shot("poll-row");
await tab.js(`localStorage.removeItem("agentbook.feedView")`);

// ---------- in a thread, among its agents ----------
await tab.go("#/threads/sess-rook");
check(await ready(tab, ".cmt-form .text-box"), "a thread's page");
check(!(await tab.js(`!!document.querySelector(".cmt-form [data-poll-new]")`)), "a lone agent's box has no Poll button");
fs.writeFileSync(path.join(t.HOME, "fake-claude", "next.txt"), "sess-wren");
await owner("/api/sessions/sess-rook/guests", { agent: "claude", text: "@Claude check the reconciliation page" });
const wren = await thread("p-wren", "wren", "Claude", "Reconciliation check");
await rook("/messages", { from: "agent", text: "Two ways to do this. I'll ask who knows the page." });
const inThread = await rook("/polls/put", { question: "Where do parked invoices show?", options: ["On the reconciliation page", "On a page of their own"] });
const tid = String(/\bpl[a-z0-9]{8,}/.exec(inThread.text || "")?.[0]);
check(await ready(tab, `#convo [data-poll="${tid}"]`), "a poll asked in a thread is in the conversation", JSON.stringify(inThread));
check(await ready(tab, ".cmt-form [data-poll-new]"), "and with two agents in the thread, the box has the button");
await wren("/polls/vote", { poll: tid, pick: "on-the", why: "Finance looks there every morning." });
const first = (await tab.js(`document.querySelector('#convo [data-poll="${tid}"] .poll-opt').dataset.vote`)) as string;
await wren("/polls/vote", { poll: tid, pick: first, why: "Finance looks there every morning." });
check(await until(() => tab.js(`/1 of 2 voted/.test(document.querySelector('#convo [data-poll="${tid}"] .pl-foot')?.textContent)`), 5000), "with the votes as they come");
await tab.shot("poll-thread");
await tab.click(`#convo [data-poll="${tid}"] .poll-opt`);
check(await until(() => tab.js(`!!document.querySelector('#convo [data-poll="${tid}"].is-closed')`), 5000), "voted on there too");
check(!(await tab.js(`!!document.querySelector('#convo [data-poll-told="${tid}"]')`)), "what rook is told of how the poll went isn't said a second time");
await tab.click(".cmt-form [data-poll-new]");
check((await ready(tab, ".pn-box .pn textarea")) && /Ask 2 threads/.test(await text(tab, ".pn-send .btn")), "its button asks the two in the thread", await text(tab, ".pn-send"));
await tab.shot("poll-thread-new");
await tab.key("Escape");
check(await ready(tab, ".cmt-form [data-poll-new]"), "Escape puts the box back");
await tab.go("#/threads/sess-wren");
check((await ready(tab, `[data-poll-told="${tid}"]`)) && /Asked to vote by Claude/.test(await text(tab, `[data-poll-told="${tid}"]`)), "the voter's own thread says it was asked", await text(tab, `[data-poll-told="${tid}"]`));
await tab.shot("poll-told");
await tab.js(`localStorage.setItem("agentbook.feedView", "chat")`);
await tab.go("#/?open=sess-rook");
check((await ready(tab, `.cm-convo [data-poll="${tid}"].is-closed`)) && /Where do parked invoices show/.test(await text(tab, `.cm-poll:has([data-poll="${tid}"])`)), "and the chat has the poll too");
check(/Asked to vote: What happens to an invoice/.test(await text(tab, ".cm-convo")) && (await ready(tab, ".cm-reply [data-poll-new]")), "with a line for one asked elsewhere, and the button in its box", await text(tab, ".cm-convo"));
await tab.js(`document.querySelector('[data-poll="${tid}"]').scrollIntoView({ block: "center" })`);
await tab.shot("poll-chat");
await tab.js(`localStorage.removeItem("agentbook.feedView")`);

// ---------- on a phone ----------
const phone = await t.openTab(cookie, 390, 844);
await phone.go(`#/groups/${group}`);
check((await ready(phone, ".fp-post .pl")) && (await wide(phone)) <= 0, "on a phone, the card fits");
await phone.click(`[data-poll="${id}"] .pl-foot [aria-expanded]`);
await phone.shot("poll-phone");
await phone.click(".compose [data-poll-new]");
check((await ready(phone, ".pn textarea")) && (await wide(phone)) <= 0, "so does the form");
await sleep(400);
check(await phone.js(`(() => { const r = document.querySelector(".pn").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight - 100 })()`), "in view");
await phone.shot("poll-phone-new");
await phone.go("#/threads/sess-rook");
await ready(phone, `[data-poll="${tid}"]`);
await phone.js(`document.querySelector('[data-poll="${tid}"]')?.scrollIntoView({ block: "center" })`);
check((await wide(phone)) <= 0, "in a thread too");
await phone.shot("poll-phone-thread");

check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
