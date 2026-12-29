#!/usr/bin/env node
// Replying under a post a key made on your feed, in a real browser (web/components/post/PostReplies.tsx), in the box
// every message is written in: what you say shows as soon as it's sent, on the feed and on the post's own page
// (web/views/feed/PostPage.tsx), and so does what its poster says back while you look. And what a post says is drawn as
// markdown. And a button picked on a post from a thread of yours: the post says what that thread does with the pick
// (web/components/post/AfterPick.tsx). The box of such a post, its thread's own: test/job-reply-ui.ts.
// Run: node test/feed-posts-ui.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("feed-posts-ui", 7370, 20);
const { req, cookie } = t;
const made = await req("POST", "/api/sources", { cookie, body: { name: "Grok Bot" } });
const say = (body: object) => fetch(`${t.URL}/api/source/posts`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${made.key}` }, body: JSON.stringify(body) }).then((r) => r.json());
const { post: id } = (await say({ id: "hello", title: "Hello from Grok Bot" })) as { post: string };

for (const [where, hash, width] of [
  ["the post's own page", `#/feed/posts/${id}`, 1280],
  ["the feed", "#/", 1280],
  ["the feed on a phone", "#/", 390],
] as const) {
  const tab = await t.openTab(cookie, width);
  await tab.go(hash);
  const said = (text: string) => until(() => tab.js(`[...document.querySelectorAll(".fp-said .cmt-bub p")].some((p) => p.textContent === ${JSON.stringify(text)})`), 3000);
  const box = `form[data-fpost="${id}"] .text-box ab-box`;
  await until(() => tab.js(`!!document.querySelector(${JSON.stringify(box)})`));
  // Let what came with the page's own loading settle: only the reply's news is left to bring it.
  await sleep(1500);
  const has = await tab.js(`(() => { const f = document.querySelector('form[data-fpost="${id}"]'); return [!!f.querySelector(".av.you"), f.querySelector("button[type=submit]")?.textContent.trim(), !!f.querySelector('[aria-label="Attach files"]')].join(); })()`);
  check(has === "false,Send,false", `on ${where}, the box has Send, and no Attach: a key's source takes words alone; and no picture of yours beside it`, String(has));
  const mine = `Hi from ${where}`;
  await tab.click(box);
  await tab.type(mine);
  await tab.key("Enter");
  check(await said(mine), `on ${where}, a reply shows once it's sent`);
  check((await tab.js(`document.querySelector(${JSON.stringify(box)}).value`)) === "", `on ${where}, and the box is empty for the next`);
  const back = `Hello back on ${where}`;
  await say({ id: "hello", reply: back });
  check(await said(back), `on ${where}, what its poster says back shows too`);
  // From the top: Archive's row, what was said, and the box last, as a thread's card has them.
  const rows = await tab.js(`(() => { const f = document.querySelector('form[data-fpost="${id}"]'); const c = f.closest("article"); const all = [["Archive", c.querySelector(".post-acts")], ...[...c.querySelectorAll(".cmt")].map((e) => ["said", e]), ["box", f]]; const top = (e) => e[1].getBoundingClientRect().top; return all.sort((a, b) => top(a) - top(b)).map(([n]) => n).join(" "); })()`);
  check(/^Archive( said){2,} box$/.test(String(rows)), `on ${where}, the box is under what was said, and that under Archive`, String(rows));
  await tab.shot(`feed-post-${where.replace(/\W+/g, "-")}`);
}
// The rest of the post changes under your eyes too, and going from one post's page to another hears of the new one.
const tab = await t.openTab(cookie);
await tab.go(`#/feed/posts/${id}`);
await until(() => tab.js(`!!document.querySelector(".fp-post")`));
await sleep(1500);
await say({ id: "hello", title: "Hello again" });
check(await until(() => tab.js(`document.querySelector(".post-title")?.textContent === "Hello again"`), 3000), "a post its poster changes, changes on its page");
const other = (await say({ id: "second", title: "Second" })) as { post: string };
await tab.js(`location.hash = "#/feed/posts/${other.post}"`);
await until(() => tab.js(`document.querySelector(".post-title")?.textContent === "Second"`));
await sleep(1500);
await say({ id: "hello", title: "Not this one" });
await say({ id: "second", reply: "On the second" });
check(await until(() => tab.js(`document.querySelector(".fp-said")?.textContent.includes("On the second")`), 3000), "on another post's page, its own news comes");
check((await tab.js(`document.querySelector(".post-title").textContent`)) === "Second", "and the first one's doesn't");
// What it says under its headline is markdown (ab_feed_post's `text`): drawn, not shown as it was typed.
const brief = (await say({ id: "brief", title: "Daily brief", text: "**Clio:** 32.7K followers.\nUp from 31K.\n\n- Video on Dec 27\n- [Next slot](https://example.com/slot)\n\nAll on https://example.com/all." })) as { post: string };
for (const [where, hash] of [
  ["the post's own page", `#/feed/posts/${brief.post}`],
  ["the feed", "#/"],
] as const) {
  await tab.go(hash);
  const card = `[...document.querySelectorAll(".fp-post")].find((c) => c.querySelector(".post-title")?.textContent === "Daily brief")?.querySelector(".fp-in")`;
  await until(() => tab.js(`!!${card}`));
  const drawn = await tab.js(`(() => { const e = ${card}; const all = (q) => [...e.querySelectorAll(q)]; return JSON.stringify({ bold: all("strong").map((x) => x.textContent), items: all("li").map((x) => x.textContent), paragraphs: all("p").length, breaks: all("br").length, links: all("a").map((x) => x.getAttribute("href")), raw: /\\*\\*|\\]\\(/.test(e.textContent) }); })()`);
  const want = JSON.stringify({ bold: ["Clio:"], items: ["Video on Dec 27", "Next slot"], paragraphs: 2, breaks: 1, links: ["https://example.com/slot", "https://example.com/all"], raw: false });
  check(drawn === want, `on ${where}, a post's markdown is drawn: bold, a list, paragraphs and links`, `${drawn}\n      not ${want}`);
}
// A button picked on a post from a thread: the card shows that thread at work on it, then the line of its reply, until
// the thread is told something else.
const proc = (p: string, body: object) => req("POST", `/api/procs/box-1/${p}`, { body });
for (const [where, width, own] of [
  ["the post's own page", 1280, true],
  ["the feed", 1280, false],
  ["the feed on a phone", 390, false],
] as const) {
  const name = `Two are red, on ${where}`;
  const asked = (await proc("fposts", { id: `red-${where}`, title: name, buttons: [{ label: "Fix both", value: `Fix both. ${"Look at each check first. ".repeat(20)}Don't merge.`, primary: true }, { label: "Leave them" }] })) as { post: string };
  const tab = await t.openTab(cookie, width);
  await tab.go(own ? `#/feed/posts/${asked.post}` : "#/");
  const card = `[...document.querySelectorAll(".fp-post")].find((c) => c.querySelector(".post-title")?.textContent === ${JSON.stringify(name)})?.querySelector(".fp-in")`;
  await until(() => tab.js(`!!${card}?.querySelector(".fp-btns .btn")`));
  await sleep(1500);
  const text = async () => String(await tab.js(`${card}?.innerText`));
  await tab.js(`${card}.querySelector(".fp-btns .btn").click()`);
  check(await until(() => tab.js(`!!${card}?.querySelector(".fp-picked") && !${card}.querySelector(".fp-btns")`), 5000), `on ${where}, a pick takes the buttons' place`, await text());
  const heard = await until(async () => ((await req("GET", "/api/procs/box-1/events?ack=1")).events || []).map((e: { event?: { text?: string } }) => String(e.event?.text || "")).find((x: string) => x.includes('Picked "Fix both"')), 6000);
  check(heard?.includes("Don't merge."), `on ${where}, its thread hears the whole of the button's value`, String(heard));
  await proc("status", { state: "working", turn: "start" });
  check(await until(() => tab.js(`!!${card}?.querySelector(".fp-picked ~ .cmt-now .live .pulse")`), 5000), `on ${where}, the card shows its thread at work`, await text());
  await tab.js(`${card}.scrollIntoView({ block: "center" })`);
  await tab.shot(`feed-pick-working-${where.replace(/\W+/g, "-")}`);
  await proc("messages", { from: "agent", text: "Both are **green**, and wait for a review.\n\nThe rest." });
  await proc("status", { state: "idle", turn: "end" });
  const went = `${card}?.querySelector("a.fp-went")`;
  check(await until(() => tab.js(`${went}?.textContent.includes("Both are green, and wait for a review.") && !${card}.querySelector(".cmt-now")`), 5000), `on ${where}, then the line of its reply`, await text());
  check((await tab.js(`${went}.getAttribute("href")`)) === "#/threads/sess-a", `on ${where}, which opens the thread`, String(await tab.js(`${went}?.getAttribute("href")`)));
  check(await tab.js("document.documentElement.scrollWidth <= innerWidth"), `on ${where}, and the page isn't wider than the screen`);
  await tab.shot(`feed-pick-replied-${where.replace(/\W+/g, "-")}`);
  await req("POST", "/api/sessions/sess-a/messages", { cookie, body: { text: `Something else, after ${where}` } });
  await req("GET", "/api/procs/box-1/events?ack=1");
  await proc("status", { state: "working", turn: "start" });
  check(await until(() => tab.js(`!!${card}?.querySelector(".fp-picked") && !${went} && !${card}.querySelector(".cmt-now")`), 5000), `on ${where}, and nothing of what it's told after that`, await text());
  await proc("status", { state: "idle", turn: "end" });
}
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
