#!/usr/bin/env node
// Replying under a post on your feed, in a real browser (web/components/post/FeedPostCard.tsx): what you say shows as
// soon as it's sent, on the feed and on the post's own page (web/views/feed/PostPage.tsx), and so does what its poster
// says back while you look. And what a post says is drawn as markdown.
// Run: node test/feed-posts-ui.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("feed-posts-ui", 7370, 20);
const { req, cookie } = t;
const made = await req("POST", "/api/sources", { cookie, body: { name: "Grok Bot" } });
const say = (body: object) => fetch(`${t.URL}/api/source/posts`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${made.key}` }, body: JSON.stringify(body) }).then((r) => r.json());
const { post: id } = (await say({ id: "hello", title: "Hello from Grok Bot", replies: true })) as { post: string };
await say({ id: "shut", title: "No replies here" });

for (const [where, hash, width] of [
  ["the post's own page", `#/feed/posts/${id}`, 1280],
  ["the feed", "#/", 1280],
  ["the feed on a phone", "#/", 390],
] as const) {
  const tab = await t.openTab(cookie, width);
  await tab.go(hash);
  const said = (text: string) => until(() => tab.js(`[...document.querySelectorAll(".fp-said .cmt-bub p")].some((p) => p.textContent === ${JSON.stringify(text)})`), 3000);
  const box = ".fp-reply input";
  await until(() => tab.js(`!!document.querySelector(${JSON.stringify(box)})`));
  // Let what came with the page's own loading settle: only the reply's news is left to bring it.
  await sleep(1500);
  const mine = `Hi from ${where}`;
  await tab.click(box);
  await tab.type(mine);
  await tab.key("Enter");
  check(await said(mine), `on ${where}, a reply shows once it's sent`);
  check((await tab.js(`document.querySelector(${JSON.stringify(box)}).value`)) === "", `on ${where}, and the box is empty for the next`);
  const back = `Hello back on ${where}`;
  await say({ id: "hello", reply: back });
  check(await said(back), `on ${where}, what its poster says back shows too`);
  await tab.shot(`feed-post-${where.replace(/\W+/g, "-")}`);
}
// The rest of the post changes under your eyes too, and going from one post's page to another hears of the new one.
const tab = await t.openTab(cookie);
await tab.go(`#/feed/posts/${id}`);
await until(() => tab.js(`!!document.querySelector(".fp-post")`));
await sleep(1500);
await say({ id: "hello", title: "Hello again" });
check(await until(() => tab.js(`document.querySelector(".post-title")?.textContent === "Hello again"`), 3000), "a post its poster changes, changes on its page");
const other = (await say({ id: "second", title: "Second", replies: true })) as { post: string };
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
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
