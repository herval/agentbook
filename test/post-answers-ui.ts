#!/usr/bin/env node
// Writing under a post an agent of yours put on the feed, in a real browser: what comes of it shows there as it does in
// a thread's conversation. Who's on it, by their live line; what they ask you; what stopped them, with the button that
// goes on; the agent that takes over from one that's out of usage; and what they say back, whole, under what it answers.
// A comment under a post once showed nothing after it, whatever its thread did.
// (server/api/post-answers.ts, web/components/post/PostReplies.tsx)
// Run: node test/post-answers-ui.ts

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { startClaudeApi } from "./fake-claude-api.ts";
import type { Json } from "./harness-types.ts";

const claudeApi = await startClaudeApi({ token: "test-token", usage: { five_hour: { utilization: 4, resets_at: new Date(Date.now() + 3600e3).toISOString() } } });
let FAKE = "";
const t = await start("post-answers-ui", 5500, 20, (home) => {
  FAKE = path.join(home, "fake-claude");
  for (const dir of [FAKE, path.join(home, "claude")]) fs.mkdirSync(dir, { recursive: true });
  return { FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLAUDE_TOKEN: "test-token", AGENTBOOK_CLAUDE_API: claudeApi.url, AGENTBOOK_LIMITS_MS: "200", AGENTBOOK_RUNTIME_MS: "300" };
});
const as = { cookie: t.cookie };
const get = (p: string): Promise<Json> => t.req("GET", p, as);
const post = (p: string, body: object = {}): Promise<Json> => t.req("POST", p, { ...as, body });
const enc = encodeURIComponent;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CABzGMSjNgCRYAt8pjnQuW9k0AAAAASUVORK5CYII=";
try {
  const proc = (name: string, what: string, body: object) => t.req("POST", `/api/procs/p-${name}/${what}`, { body });
  const detail = (id: string) => get(`/api/sessions/${enc(id)}`);
  const seen = async (id: string): Promise<Json> => (await get(`/api/posts/${id}`)).post;
  // A thread of Claude's in a terminal, and a post it makes.
  const thread = async (name: string, title: string, cwd = t.project) => {
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd } });
    await proc(name, "post", { title: `${title}, the thread` });
    await proc(name, "status", { state: "idle", turn: "end" });
    return `${name}-0001`;
  };
  const makes = async (name: string, title: string, more: object = {}) => String((await proc(name, "fposts", { id: title.toLowerCase().replace(/\W+/g, "-"), title, text: "Tuesday at 10:00.", ...more })).post);
  const works = (name: string) => proc(name, "status", { state: "working", turn: "start" });
  const says = (name: string, text: string) => proc(name, "messages", { from: "agent", text });
  const rests = (name: string, more: object = {}) => proc(name, "status", { state: "idle", turn: "end", ...more });
  // What waits for a session, taken as its hooks take it.
  const hears = (name: string, text: string) => until(async () => ((await t.req("GET", `/api/procs/p-${name}/events?ack=1`)).events || []).map((e: Json) => String(e.event?.text || "")).find((x: string) => x.includes(text)));

  // The same for a session Claude Code runs in the background, which agentbook wakes with it.
  const gets = (id: string, text: string) => until(async () => (await detail(id)).messages?.some((m: Json) => m.from === "human" && m.text === text && !m.queued && !m.failed));

  const wide = await t.openTab(t.cookie, 1280, 950);
  const phone = await t.openTab(t.cookie, 390, 844);
  type Tab = typeof wide;
  const form = (id: string) => `form[data-fpost="${id}"]`;
  // What's under a post from the top, a line each: who says it and what, and the box last.
  const under = async (tab: Tab, id: string): Promise<string[]> =>
    (await tab.js(`(() => {
      const f = document.querySelector(${JSON.stringify(form(id))});
      const box = f?.closest(".fp-said");
      if (!box) return [];
      const words = (e) => e.innerText.replace(/\\s+/g, " ").trim();
      return [...box.querySelectorAll(".cmt, .fbk-line, .fp-went"), f].filter((e) => !e.parentElement.closest(".cmt")).map((e) => (e === f ? "box" : e.matches(".cmt-now") ? "live: " + words(e) : e.matches(".fbk-line") ? "over: " + words(e) : e.matches(".fp-went") ? "stands: " + words(e) : e.querySelector(".cmt-bub") ? words(e.querySelector(".cmt-bub")) : "ask: " + words(e)));
    })()`)) || [];
  // One of theirs: the thread's name, with its machine, then the words.
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const from = (who: string, text: string) => new RegExp(`^${esc(who)} @ \\S+ ${esc(text)}$`);
  const shows = async (tab: Tab, id: string, want: (string | RegExp)[]) => {
    const fits = (got: string[]) => got.length === want.length && got.every((x, i) => (typeof want[i] === "string" ? x === want[i] : (want[i] as RegExp).test(x)));
    const ok = await until(async () => fits(await under(tab, id)));
    return ok ? "" : JSON.stringify(await under(tab, id));
  };
  // The tab in front: Chrome takes seconds over each click and key in one behind it.
  const at = async (tab: Tab, id: string, own: boolean) => {
    await tab.cdp("Page.bringToFront");
    await tab.go(own ? `#/feed/posts/${id}` : "#/");
    await until(() => tab.js(`!!document.querySelector(${JSON.stringify(`${form(id)} ab-box`)})`));
  };
  const write = async (tab: Tab, id: string, text: string) => {
    await tab.cdp("Page.bringToFront");
    await tab.js(`document.querySelector(${JSON.stringify(form(id))}).scrollIntoView({ block: "center" })`);
    await tab.click(`${form(id)} ab-box`);
    await tab.type(text);
    await tab.key("Enter");
  };
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth");
  const shot = async (tab: Tab, id: string, name: string) => {
    await tab.js(`document.querySelector(${JSON.stringify(form(id))}).closest("article").scrollIntoView({ block: "end" })`);
    await tab.shot(name);
  };

  // ---------- a comment, who's on it, and the answer ----------
  for (const [where, tab, own] of [
    ["the feed", wide, false],
    ["the post's own page", wide, true],
    ["the feed on a phone", phone, false],
  ] as const) {
    const name = where.replace(/\W+/g, "-");
    const bird = own ? "plover" : tab === phone ? "curlew" : "wigeon";
    const id = await thread(bird, `Release day, ${where}`);
    const p = await makes(bird, `Release moved, ${where}`);
    await at(tab, p, own);
    await write(tab, p, "Why Tuesday?");
    let off = await shows(tab, p, ["You Why Tuesday?", `stands: Idle Claude ${bird}`, "box"]);
    check(!off, `on ${where}, a comment shows who has it before they start`, off);
    await shot(tab, p, `answer-idle-${name}`);
    check(await hears(bird, "Why Tuesday?"), `on ${where}, its thread gets the comment`);
    await works(bird);
    off = await shows(tab, p, ["You Why Tuesday?", /^live: Working/, "box"]);
    check(!off, `on ${where}, then its thread at work on it`, off);
    await shot(tab, p, `answer-working-${name}`);
    await says(bird, "Monday is a **holiday** in Brazil.\n\nTwo of three reviewers are out.");
    await rests(bird);
    off = await shows(tab, p, ["You Why Tuesday?", from(`Claude ${bird}`, "Monday is a holiday in Brazil. Two of three reviewers are out."), "box"]);
    check(!off, `on ${where}, and the whole of what it says back`, off);
    check((await tab.js(`document.querySelector(${JSON.stringify(form(p))}).closest(".fp-said").querySelector(".cmt-agent .cmt-bub b a").getAttribute("href")`)) === `#/threads/${id}`, `on ${where}, whose name opens the thread`);
    // Another, and what's said in the thread itself, which isn't the post's.
    await write(tab, p, "Then make it Wednesday");
    await hears(bird, "Then make it Wednesday");
    await works(bird);
    await says(bird, "Moved to Wednesday.");
    await rests(bird);
    const all = ["You Why Tuesday?", /^Claude .* Monday is a holiday/, "You Then make it Wednesday", from(`Claude ${bird}`, "Moved to Wednesday."), "box"];
    off = await shows(tab, p, all);
    check(!off, `on ${where}, the next answer goes under the next comment, and the first stays`, off);
    await shot(tab, p, `answer-two-${name}`);
    await post(`/api/sessions/${id}/messages`, { text: "Unrelated: tidy the changelog" });
    await hears(bird, "tidy the changelog");
    await works(bird);
    await says(bird, "Tidied.");
    await rests(bird);
    await until(async () => (await detail(id)).messages?.some((m: Json) => m.text === "Tidied."));
    await sleep(600);
    off = await shows(tab, p, all);
    check(!off, `on ${where}, and what's said in the thread itself isn't there`, off);
    check(await fits(tab), `on ${where}, the page isn't wider than the screen`);
  }

  // ---------- a button, then a comment ----------
  await thread("knot", "Two checks are red");
  const red = await makes("knot", "Two checks are red", { buttons: [{ label: "Fix both", primary: true }, { label: "Leave them" }] });
  await at(wide, red, false);
  await wide.js(`[...document.querySelector(${JSON.stringify(form(red))}).closest("article").querySelectorAll(".fp-btns .btn")].find((b) => b.innerText.includes("Fix both")).click()`);
  await hears("knot", 'Picked "Fix both"');
  await works("knot");
  await says("knot", "Both are green.");
  await rests("knot");
  const went = () => wide.js(`document.querySelector(${JSON.stringify(form(red))}).closest("article").querySelector(".fp-in .fp-went")?.innerText || ""`);
  check(await until(async () => /Both are green\./.test(await went())), "a pick alone has the line of what came of it by the buttons", String(await went()));
  let off = await shows(wide, red, ["box"]);
  check(!off, "and nothing under the post", off);
  await write(wide, red, "Now merge it");
  await hears("knot", "Now merge it");
  await works("knot");
  off = await shows(wide, red, [from("Claude knot", "Both are green."), "You Now merge it", /^live: Working/, "box"]);
  check(!off && !(await went()), "with a comment after it, that goes over the comment, in the conversation", `${off} ${await went()}`);
  check((await wide.js(`document.querySelector(${JSON.stringify(form(red))}).closest("article").querySelectorAll(".cmt-now").length`)) === 1, "with one live line on the card");
  await says("knot", "Merged.");
  await rests("knot");
  off = await shows(wide, red, [from("Claude knot", "Both are green."), "You Now merge it", from("Claude knot", "Merged."), "box"]);
  check(!off, "and each has its own answer", off);

  // ---------- one that waits its turn, and what they ask ----------
  await thread("ruff", "Prices");
  const prices = await makes("ruff", "New prices are up");
  await works("ruff");
  await at(phone, prices, false);
  await write(phone, prices, "Drop the free plan");
  const marks = async (tab: Tab, id: string) => String(await tab.js(`[...document.querySelector(${JSON.stringify(form(id))}).closest(".fp-said").querySelectorAll(".cmt-meta")].map((e) => e.innerText.replace(/\\s+/g, " ")).join("|")`));
  check(await until(async () => /^\d\d:\d\d Queued$/.test(await marks(phone, prices))), "one sent while the thread works says it's queued", await marks(phone, prices));
  await shot(phone, prices, "answer-queued-phone");
  await rests("ruff");
  check(await hears("ruff", "Drop the free plan"), "and goes in when the turn ends");
  check(await until(async () => /^\d\d:\d\d$/.test(await marks(phone, prices))), "queued no more", await marks(phone, prices));
  await works("ruff");
  await proc("ruff", "questions", { title: "Drop it for people already on it too?", kind: "choice", options: ["Yes", "No"] });
  await rests("ruff");
  off = await shows(phone, prices, ["You Drop the free plan", /^ask: .*Drop it for people already on it too\?.*Yes.*No/, "box"]);
  check(!off && (await fits(phone)), "what they ask about it is under the post, to answer there", off);
  await shot(phone, prices, "answer-asks-phone");
  await phone.js(`[...document.querySelector(${JSON.stringify(form(prices))}).closest(".fp-said").querySelectorAll(".cmt button")].find((b) => b.innerText.trim() === "No").click()`);
  check(await until(async () => (await detail("ruff-0001")).questions?.some((q: Json) => q.answered && q.value === "No")), "and the answer gets there");

  // ---------- which of what a thread says is the answer ----------
  const brant = await thread("brant", "The queue");
  const queue = await makes("brant", "The queue is empty");
  const tells = (text: string) => post(`/api/sessions/${brant}/messages`, { text, fpost: queue, rid: crypto.randomUUID() });
  const answers = async () => ((await seen(queue)).answers || []).map((m: Json) => m.text).join("|");
  for (const last of ["Yes.", "Still yes."]) {
    await tells("Sure?");
    await hears("brant", "Sure?");
    await works("brant");
    await says("brant", "Counting the jobs again.");
    await says("brant", last);
    await rests("brant");
  }
  check(await until(async () => (await answers()) === "Yes.|Still yes."), "the last thing said of each turn is the answer, and the same words asked twice have one each", await answers());
  await tells("Empty the old one too");
  await hears("brant", "Empty the old one too");
  await works("brant");
  await says("brant", "I'll do that once the backup is done.");
  await rests("brant");
  check(await until(async () => (await answers()).endsWith("|I'll do that once the backup is done.")), "one that waits for something says so", await answers());
  await works("ruff");
  const wait = await proc("brant", "thread/when", { threads: ["ruff"], until: "idle" });
  await rests("ruff");
  check(!!(await hears("brant", "[Hook ")), "which wakes that thread by itself", JSON.stringify(wait));
  await works("brant");
  await says("brant", "The old queue is empty.");
  await rests("brant");
  check(await until(async () => (await answers()) === "Yes.|Still yes.|The old queue is empty."), "and what comes of that is the answer then", await answers());
  await tells("Thanks. How many were there?");
  await hears("brant", "How many were there?");
  await works("brant");
  await proc("brant", "fposts", { id: "the-queue-is-empty", reply: "412 jobs." });
  await says("brant", "412 jobs.");
  await rests("brant");
  await until(async () => (await detail(brant)).messages?.some((m: Json) => m.text === "412 jobs."));
  check((await seen(queue)).said.at(-1).text === "412 jobs." && (await answers()) === "Yes.|Still yes.|The old queue is empty.", "one that says the same under the post itself (ab_feed_post's reply) is there once", JSON.stringify([(await seen(queue)).said, await answers()]));

  // ---------- its pictures ----------
  await thread("teal", "The map");
  const map = await makes("teal", "The map is redrawn");
  await at(wide, map, true);
  await write(wide, map, "Show me");
  await hears("teal", "Show me");
  await works("teal");
  await proc("teal", "files", { name: "map.png", title: "The map", content_base64: PNG });
  await says("teal", "Here it is.");
  await rests("teal");
  check(await until(() => wide.js(`[...document.querySelectorAll(".fp-said .cmt-agent")].some((c) => c.innerText.includes("Here it is.") && [...c.querySelectorAll("img")].some((i) => i.src.includes("/api/files/") || i.src.includes("/files/")))`)), "a picture sent with the answer is in it", String(await wide.js(`document.querySelector(".fp-said")?.innerHTML.slice(0, 1500)`)));
  await shot(wide, map, "answer-picture");

  // ---------- signed out ----------
  await thread("snipe", "Numbers");
  const numbers = await makes("snipe", "Numbers for Tuesday");
  await at(phone, numbers, true);
  await write(phone, numbers, "Split them by page");
  await hears("snipe", "Split them by page");
  await works("snipe");
  await rests("snipe", { failed: "authentication_failed", text: "Login expired · Please run /login" });
  off = await shows(phone, numbers, ["You Split them by page", /^ask: .*(Sign in|sign in|signed out|expired)/i, "box"]);
  check(!off && (await fits(phone)), "a thread that's signed out says so under the comment, with what goes on from there", off);
  await shot(phone, numbers, "answer-signed-out-phone");

  // ---------- another agent takes over ----------
  fs.mkdirSync(path.join(t.HOME, "claude-work"), { recursive: true });
  const work = (await until(async () => (await post("/api/agents", { kind: "claude-code", name: "Work", config_dir: path.join(t.HOME, "claude-work") })).id as string))!;
  check((await post("/api/agents/claude/fallbacks", { list: [{ agent: work }], auto: true })).status === 200, "Claude has a fallback");
  const started = (): Json[] => (fs.existsSync(path.join(FAKE, "agents.json")) ? JSON.parse(fs.readFileSync(path.join(FAKE, "agents.json"), "utf8")) : []);
  const hello = async (lid: string, name: string, config = "claude-work") => {
    const sid = started().at(-1)?.sessionId as string;
    const calls: Json[] = fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", config_dir: path.join(t.HOME, config), session_id: sid, launch: lid, cwd: t.project } });
    await proc(name, "messages", { from: "human", via: "terminal", text: calls.findLast((c) => c.args.includes("--bg")).args[0] });
    return sid;
  };
  const dunlin = await thread("dunlin", "Visits");
  const visits = await makes("dunlin", "Visits for Tuesday");
  await at(wide, visits, false);
  await write(wide, visits, "Leave out the bots");
  await hears("dunlin", "Leave out the bots");
  await works("dunlin");
  const LIMIT = { failed: "rate_limit", text: "You've hit your weekly limit" };
  await rests("dunlin", LIMIT);
  const f = await until(async () => (await detail(dunlin)).fallback?.lid && (await detail(dunlin)).fallback);
  off = await shows(wide, visits, ["You Leave out the bots", /^over: Claude hit a usage limit\. Work took over at \d\d:\d\d\. Switch back$/, /^live: Starting/, "box"]);
  check(!!f && !off, "another agent that takes over is under the comment, with why, from its start", `${JSON.stringify(f)} ${off}`);
  await until(async () => started().length > 0);
  const stand = await hello(f!.lid, "godwit");
  await works("godwit");
  off = await shows(wide, visits, ["You Leave out the bots", /^over: /, /^live: Working .*godwit/, "box"]);
  check(!off, "then at work on it", off);
  await shot(wide, visits, "answer-over-working");
  await says("godwit", "Without bots: 31,900 visits.");
  await rests("godwit");
  off = await shows(wide, visits, ["You Leave out the bots", /^over: /, from("Work godwit", "Without bots: 31,900 visits."), "box"]);
  check(!off, "and what that one says back", off);
  await shot(wide, visits, "answer-over");
  await at(phone, visits, false);
  off = await shows(phone, visits, ["You Leave out the bots", /^over: /, from("Work godwit", "Without bots: 31,900 visits."), "box"]);
  check(!off && (await fits(phone)), "on a phone too", off);
  await shot(phone, visits, "answer-over-phone");
  // The one that took over makes a post itself, in the thread's place: a comment there goes to it.
  const own = await makes("godwit", "Visits without bots");
  await at(wide, own, false);
  await write(wide, own, "And by country?");
  check(await gets(stand, "And by country?"), "a comment under a post of its own goes to it");
  await works("godwit");
  await says("godwit", "Brazil leads.");
  await rests("godwit");
  off = await shows(wide, own, ["You And by country?", from("Work godwit", "Brazil leads."), "box"]);
  check(!off, "and it answers there", off);
  check(((await seen(own)).answers || []).every((m: Json) => !m.guest) && stand === (await seen(own)).poster.thread, "as the thread behind that post", JSON.stringify((await seen(own)).answers));

  // ---------- another agent, named there ----------
  const sora = await thread("sora", "Pages");
  const pages = await makes("sora", "Pages, by visits");
  await at(wide, pages, false);
  const before = started().length;
  await write(wide, pages, "@Work which page is first?");
  off = await shows(wide, pages, ["You @Work which page is first?", /^live: Starting Work/, "box"]);
  check(!off, "another agent named there is under the comment from its start", off);
  await until(async () => started().length > before);
  const lid = (await detail(sora)).guests[0].id;
  const named = await hello(lid, "tern");
  await works("tern");
  // There, they're the thread they are.
  off = await shows(wide, pages, ["You @Work tern which page is first?", /^live: Working .*tern/, "box"]);
  check(!off, "at work", off);
  await says("tern", "Pricing, by far.");
  await rests("tern");
  off = await shows(wide, pages, ["You @Work tern which page is first?", from("Work tern", "Pricing, by far."), "box"]);
  check(!off, "and what they say back is there", off);
  check((await wide.js(`document.querySelector(${JSON.stringify(form(pages))}).closest(".fp-said").querySelector(".cmt-agent .cmt-bub b a").getAttribute("href")`)) === `#/threads/${named}`, "their name opens their own thread");
  await shot(wide, pages, "answer-named");
  // One that's out of usage too, whose own fallback takes over: that one's answer is the comment's.
  check((await post(`/api/agents/${enc(work)}/fallbacks`, { list: [{ agent: "claude" }], auto: true })).status === 200, "Work has a fallback, Claude");
  await thread("smew", "Search");
  const search = await makes("smew", "Search, sorted");
  await at(phone, search, false);
  const soFar = started().length;
  await write(phone, search, "@Work is this the whole list?");
  await until(async () => started().length > soFar);
  const out = await hello((await detail("smew-0001")).guests[0].id, "scaup");
  await works("scaup");
  await rests("scaup", LIMIT);
  const second = await until(async () => (await detail(out)).fallback?.lid as string);
  off = await shows(phone, search, ["You @Work scaup is this the whole list?", /^live: Starting Claude/, "box"]);
  check(!!second && !off, "one named there that's out has its fallback take over", `${second} ${off}`);
  await until(async () => started().length > soFar + 1);
  await hello(second!, "garganey", "claude");
  await works("garganey");
  await says("garganey", "All but the archived ones.");
  await rests("garganey");
  off = await shows(phone, search, ["You @Work scaup is this the whole list?", from("Claude garganey", "All but the archived ones."), "box"]);
  check(!off, "whose answer is under the comment", off);
  await shot(phone, search, "answer-named-over-phone");

  // ---------- two agents in a row take the thread over ----------
  fs.mkdirSync(path.join(t.HOME, "claude-spare"), { recursive: true });
  const spare = (await until(async () => (await post("/api/agents", { kind: "claude-code", name: "Spare", config_dir: path.join(t.HOME, "claude-spare") })).id as string))!;
  await post("/api/agents/claude/fallbacks", { list: [{ agent: work }, { agent: spare }], auto: true });
  const knot = await thread("knot", "Countries");
  const countries = await makes("knot", "Visits by country");
  await at(wide, countries, false);
  const soFar2 = started().length;
  await write(wide, countries, "Only the top ten");
  await hears("knot", "Only the top ten");
  await works("knot");
  await rests("knot", LIMIT);
  await until(async () => started().length > soFar2);
  const one = (await until(async () => (await detail(knot)).fallback?.lid as string))!;
  await hello(one, "serin");
  await works("serin");
  await rests("serin", LIMIT);
  const two = await until(async () => ((x) => x && x !== one && x)((await detail(knot)).fallback?.lid as string));
  await until(async () => started().length > soFar2 + 1);
  await hello(two as string, "whinchat", "claude-spare");
  await works("whinchat");
  off = await shows(wide, countries, ["You Only the top ten", /^over: .* Spare took over at \d\d:\d\d\. Switch back$/, /^live: Working .*whinchat/, "box"]);
  check(!!two && !off, "the first out too, only the one that has the thread now is under the comment", off);
  await says("whinchat", "The top ten: Brazil to Peru.");
  await rests("whinchat");
  off = await shows(wide, countries, ["You Only the top ten", /^over: /, from("Spare whinchat", "The top ten: Brazil to Peru."), "box"]);
  check(!off, "and then what that one says back, alone", off);
  await shot(wide, countries, "answer-over-twice");

  // ---------- then nobody is left, and it goes back to its own agent ----------
  // What `go` does has another take `host` over, which is there then as `name`.
  const takes = async (host: string, name: string, config: string, go: () => unknown) => {
    const [n, was] = [started().length, (await detail(host)).fallback?.lid];
    await go();
    const next = await until(async () => ((x) => x && x !== was && x)((await detail(host)).fallback?.lid as string));
    await until(async () => started().length > n);
    return hello(next as string, name, config);
  };
  const ten = from("Spare whinchat", "The top ten: Brazil to Peru.");
  await write(wide, countries, "And the last ten?");
  check(await hears("whinchat", "And the last ten?"), "the next comment goes to the one that has the thread");
  await works("whinchat");
  await takes(knot, "redwing", "claude-work", () => rests("whinchat", LIMIT));
  await works("redwing");
  off = await shows(wide, countries, ["You Only the top ten", ten, "You And the last ten?", /^over: .* Work took over at \d\d:\d\d\. Switch back$/, /^live: Working .*redwing/, "box"]);
  check(!off, "out too, another goes on with that comment, and is under it at work", off);
  await rests("redwing", LIMIT);
  check(!!(await until(async () => (await detail(knot)).fallback?.out)), "and once that one is out as well, nobody is left", JSON.stringify((await detail(knot)).fallback));
  off = await shows(wide, countries, ["You Only the top ten", ten, "You And the last ten?", /^ask: .*usage/i, "box"]);
  check(!off, "which the comment says, with what goes on from there", off);
  await shot(wide, countries, "answer-nobody-left");
  await at(phone, countries, false);
  off = await shows(phone, countries, ["You Only the top ten", ten, "You And the last ten?", /^ask: .*usage/i, "box"]);
  check(!off && (await fits(phone)), "on a phone too", off);
  await shot(phone, countries, "answer-nobody-left-phone");
  // Continue has one try again; given back before that one says a word, it's the thread's own again.
  await takes(knot, "fieldfare", "claude-work", () => post(`/api/sessions/${knot}/fallback`, { do: "go" }));
  await works("fieldfare");
  await at(wide, countries, false);
  off = await shows(wide, countries, ["You Only the top ten", ten, "You And the last ten?", /^over: .* Work took over at \d\d:\d\d\. Switch back$/, /^live: Working .*fieldfare/, "box"]);
  check(!off, "Continue has one of them try again, and it's on the comment", off);
  check((await post(`/api/sessions/${knot}/fallback`, { do: "back" })).status === 200, "it's switched back");
  off = await shows(wide, countries, ["You Only the top ten", ten, "You And the last ten?", "stands: Idle Claude knot", "box"]);
  check(!off, "and the thread's own agent has the comment", off);
  // The ones that ran out meanwhile need nobody: their thread is another's to go on with.
  check(!((await get("/api/q/feed?feed=1&filter=needs")).list || []).includes(`thread:${knot}`), "whose card doesn't say Needs you for those that had it and ran out", JSON.stringify([(await get("/api/q/feed?feed=1&filter=needs")).list, (await detail(knot)).guests?.map((g: Json) => [g.label, g.effective])]));
  await write(wide, countries, "The last five, then");
  check(await hears("knot", "The last five, then"), "as it has the next one");
  await works("knot");
  await says("knot", "The last five: Chad to Nauru.");
  await rests("knot");
  off = await shows(wide, countries, ["You Only the top ten", ten, "You And the last ten?", "You The last five, then", from("Claude knot", "The last five: Chad to Nauru."), "box"]);
  check(!off, "with its own answer", off);
  // One that had a thread, and made a post meanwhile: once that's switched back, a comment there goes to it all the same.
  check((await post(`/api/sessions/${dunlin}/fallback`, { do: "back" })).status === 200, "another is switched back");
  await at(wide, own, false);
  await write(wide, own, "And by device?");
  check(await hears("godwit", "And by device?"), "a comment under a post of the one that had it goes to that one");
  await works("godwit");
  off = await shows(wide, own, ["You And by country?", from("Work godwit", "Brazil leads."), "You And by device?", /^live: Working/, "box"]);
  check(!off, "at work on it", off);
  await says("godwit", "Phones, two to one.");
  await rests("godwit");
  off = await shows(wide, own, ["You And by country?", from("Work godwit", "Brazil leads."), "You And by device?", from("Work godwit", "Phones, two to one."), "box"]);
  check(!off, "and it answers there", off);

  // ---------- the same words, to two threads ----------
  const gadwall = await thread("gadwall", "The newsletter");
  const before2 = started().length;
  const starting = proc("gadwall", "threads", { do: "start", prompt: "Write the intro" });
  await until(async () => started().length > before2);
  const pintail = await hello("", "pintail", "claude");
  await starting;
  await rests("pintail");
  check((await detail(pintail)).started_from === gadwall, "a thread starts a subthread", JSON.stringify((await detail(pintail)).started_from));
  const issue = await makes("gadwall", "The newsletter is laid out");
  const intro = await makes("pintail", "The intro is written");
  const answersTo = async (id: string, words: string, name: string, answer: string) => {
    await at(wide, id, false);
    await write(wide, id, words);
    await hears(name, words);
    await works(name);
    await says(name, answer);
    await rests(name);
  };
  await answersTo(intro, "Yes", "pintail", "Sent to the editor.");
  await answersTo(issue, "Yes", "gadwall", "Goes out at 9:00.");
  off = await shows(wide, issue, ["You Yes", from("Claude gadwall", "Goes out at 9:00."), "box"]);
  check(!off, "the same word under a thread's post and its subthread's: each has its own answer", off);
  off = await shows(wide, intro, ["You Yes", from("Claude pintail", "Sent to the editor."), "box"]);
  check(!off, "the subthread's too", off);
  // Under one post, to one and then to the other, which answers first.
  const both = await makes("gadwall", "Two parts are left");
  const tell = (id: string, text: string) => post(`/api/sessions/${id}/messages`, { text, fpost: both, rid: crypto.randomUUID() });
  await tell(gadwall, "Is yours done?");
  await hears("gadwall", "Is yours done?");
  await works("gadwall");
  await tell(pintail, "Is yours done?");
  await hears("pintail", "Is yours done?");
  await works("pintail");
  await says("pintail", "The intro is.");
  await rests("pintail");
  await says("gadwall", "Not the layout.");
  await rests("gadwall");
  await at(wide, both, false);
  off = await shows(wide, both, ["You Is yours done?", "You Is yours done?", from("Claude pintail", "The intro is."), from("Claude gadwall", "Not the layout."), "box"]);
  check(!off, "asked of each in turn under one post, both answers are there, as they came", off);
  // In a subthread's box, to the thread that started it.
  await answersTo(intro, "@gadwall which editor?", "gadwall", "Ana.");
  off = await shows(wide, intro, ["You Yes", from("Claude pintail", "Sent to the editor."), /^You @.*gadwall which editor\?$/, from("Claude gadwall", "Ana."), "box"]);
  check(!off, "one to the thread a subthread was started from has its answer under the subthread's post", off);
  await shot(wide, intro, "answer-parent");

  // ---------- a pick, and then another thread has the post ----------
  await thread("stilt", "The digest");
  const digest = await makes("stilt", "The digest is ready", { buttons: [{ label: "Send", value: "send" }] });
  await at(wide, digest, true);
  await wide.js(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Send").click()`);
  await hears("stilt", 'Picked "Send"');
  await works("stilt");
  const byButtons = (id = digest) => wide.js(`[...document.querySelector(${JSON.stringify(form(id))}).closest("article").querySelectorAll(".live, .fp-went")].filter((e) => !e.closest(".fp-said")).map((e) => e.innerText.replace(/\\s+/g, " ").trim()).join("|")`);
  check(!!(await until(async () => /Working/.test(String(await byButtons())))), "a pick has its thread at work under the buttons", String(await byButtons()));
  await thread("linnet", "The digest, again");
  const changed = await proc("linnet", "fposts", { id: "the-digest-is-ready", title: "The digest is ready, with Sunday" });
  off = await shows(wide, digest, [/^live: Working .*stilt/, "box"]);
  check(changed.post === digest && !off && !(await byButtons()), "once another thread changes the post, whoever heard the pick is still there, at work on it", `${JSON.stringify(changed)} ${off} ${await byButtons()}`);
  await says("stilt", "Sent to 4,100 people.");
  await rests("stilt");
  off = await shows(wide, digest, [from("Claude stilt", "Sent to 4,100 people."), "box"]);
  check(!off && !(await byButtons()), "and then what they say back", `${off} ${await byButtons()}`);
  await shot(wide, digest, "answer-picked-moved");

  // ---------- a pick, while a fallback has the thread ----------
  const siskin = await thread("siskin", "The names");
  const sorted = await makes("siskin", "The names are sorted", { buttons: [{ label: "Keep", value: "keep" }] });
  await works("siskin");
  await takes(siskin, "avocet", "claude-work", () => rests("siskin", LIMIT));
  await works("avocet");
  await rests("avocet");
  await at(wide, sorted, false);
  await wide.js(`[...document.querySelector(${JSON.stringify(form(sorted))}).closest("article").querySelectorAll("button")].find((b) => b.textContent.trim() === "Keep").click()`);
  check(await hears("avocet", 'Picked "Keep"'), "a pick goes to the one that has the thread");
  off = await shows(wide, sorted, [/^stands: .*avocet$/, "box"]);
  check(!off && !(await byButtons(sorted)), "who is on it, and not by the buttons too", `${off} ${await byButtons(sorted)}`);
  await works("avocet");
  off = await shows(wide, sorted, [/^live: Working .*avocet/, "box"]);
  check(!off, "then at work on it", off);
  await says("avocet", "Kept, all 212.");
  await rests("avocet");
  off = await shows(wide, sorted, [from("Work avocet", "Kept, all 212."), "box"]);
  check(!off && !(await byButtons(sorted)), "and then what they say back", `${off} ${await byButtons(sorted)}`);
  await shot(wide, sorted, "answer-picked-over");
  // What's said there next waits with that one, also once the thread is another's to go on with, about something else.
  await write(wide, sorted, "And the surnames?");
  check(await hears("avocet", "And the surnames?"), "so does a comment");
  check((await post(`/api/sessions/${siskin}/fallback`, { do: "back" })).status === 200, "and it's switched back");
  const kept = [from("Work avocet", "Kept, all 212."), "You And the surnames?"];
  off = await shows(wide, sorted, [...kept, "stands: Idle Claude siskin", "box"]);
  check(!off && !(await byButtons(sorted)), "which has the comment then, with the pick's answer where it was", `${off} ${await byButtons(sorted)}`);
  await post(`/api/sessions/${siskin}/messages`, { text: "Unrelated: tidy the list" });
  await hears("siskin", "tidy the list");
  await works("siskin");
  await takes(siskin, "bunting", "claude-work", () => rests("siskin", LIMIT));
  await works("bunting");
  off = await shows(wide, sorted, [...kept, "stands: Idle Work avocet", "box"]);
  check(!off, "one that takes over with something else isn't on it", off);

  // ---------- not delivered ----------
  // One Claude Code runs in the background, idle, in a folder it doesn't trust: it won't wake it there.
  const cellar = path.join(t.HOME, "dev", "untrusted-cellar");
  fs.mkdirSync(cellar, { recursive: true });
  const petrel = "petrel-0001";
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([...started(), { id: petrel, sessionId: petrel, kind: "background", state: "working", status: "idle", cwd: fs.realpathSync(cellar), pid: 5000, name: petrel }]));
  fs.mkdirSync(path.join(t.HOME, "claude", "jobs", petrel), { recursive: true });
  fs.writeFileSync(path.join(t.HOME, "claude", "jobs", petrel, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: [], sessionId: petrel, inFlight: { tasks: 0, queued: 0, kinds: [] }, fan: [] }));
  await thread("petrel", "The cellar", fs.realpathSync(cellar));
  check(await until(async () => (await detail(petrel)).rt?.kind === "background"), "a thread in the background", JSON.stringify((await detail(petrel)).rt));
  const stock = await makes("petrel", "The cellar is counted");
  await at(phone, stock, false);
  await write(phone, stock, "Count the reds again");
  const refused = `document.querySelector(${JSON.stringify(form(stock))}).closest(".fp-said").querySelector(".cmt.is-failed")`;
  check(await until(() => phone.js(`/^\\d\\d:\\d\\d Not delivered .*trust/.test(${refused}?.querySelector(".cmt-meta").innerText.replace(/\\s+/g, " ") || "")`)), "a comment that couldn't be delivered says so, and why", String(await phone.js(`document.querySelector(${JSON.stringify(form(stock))}).closest(".fp-said").innerText`)));
  check(await fits(phone), "in a phone's width");
  await shot(phone, stock, "answer-undelivered-phone");
  await phone.js(`${refused}.querySelector('[data-fix="trust"]').click()`);
  check(await gets(petrel, "Count the reds again"), "Trust and retry there sends it again");
  // Woken, it's another process, which says hello once it's up.
  await until(async () => fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter((l) => l.includes('"--resume"') && l.includes(petrel)).length === 2);
  await sleep(300);
  await t.req("POST", "/api/hello", { body: { proc: "p-petrel-2", label: "petrel", agent: "Claude", session_id: petrel, cwd: fs.realpathSync(cellar) } });
  await works("petrel-2");
  await says("petrel-2", "41 reds.");
  await rests("petrel-2");
  off = await shows(phone, stock, ["You Count the reds again", from("Claude petrel", "41 reds."), "box"]);
  check(!off && !(await phone.js(`!!${refused}`)), "and then it has its answer", off);

  // ---------- a post that another thread changes ----------
  const rota = await thread("merlin", "Monday's rota");
  const call = await makes("merlin", "Who is on call");
  await post(`/api/sessions/${rota}/messages`, { text: "Swap Ana and Ben", fpost: call, rid: crypto.randomUUID() });
  await hears("merlin", "Swap Ana and Ben");
  await works("merlin");
  await says("merlin", "Ben has Monday.");
  await rests("merlin");
  await thread("hobby", "Tuesday's rota");
  const same = await makes("hobby", "Who is on call", { text: "Tuesday at 10:00: Carla." });
  await at(wide, call, false);
  off = await shows(wide, call, ["You Swap Ana and Ben", from("Claude merlin", "Ben has Monday."), "box"]);
  check(same === call && !off, "another thread changes a post: what the first one answered is under the comment still", off || same);
  await write(wide, call, "And Thursday?");
  check(await hears("hobby", "And Thursday?"), "a comment there goes to the one that changed the post last now");
  check(!((await detail(rota)).messages || []).some((m: Json) => m.text === "And Thursday?"), "and not to the first");
  await works("hobby");
  await says("hobby", "Dora.");
  await rests("hobby");
  off = await shows(wide, call, ["You Swap Ana and Ben", from("Claude merlin", "Ben has Monday."), "You And Thursday?", from("Claude hobby", "Dora."), "box"]);
  check(!off, "with each answer under the comment it's to", off);
  await shot(wide, call, "answer-two-threads");

  // ---------- a machine that's off ----------
  // A laptop, by what it sends: one thread and its post. It isn't there to take anything.
  const asked = await t.req("POST", "/api/devices/start", { body: { name: "laptop" } });
  await post("/api/devices/approve", { code: asked.code });
  const { token } = await t.req("GET", `/api/devices/poll?poll=${enc(asked.poll)}`);
  const laptop = async (what: string, body: object): Promise<Json> => (await fetch(`${t.URL}/api/cli/${what}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  const now = new Date().toISOString();
  const sent = await laptop("ops", { ops: [
    { kind: "post.hello", seq: 1, at: now, args: { proc: "p1", agent: "claude", agent_name: "Claude", kind: "claude-code", label: "avocet", session_id: "avocet-0001" } },
    { kind: "post.post", seq: 2, at: now, args: { post: "avocet-0001", title: "On the laptop" } },
    { kind: "post.status", seq: 3, at: now, args: { post: "avocet-0001", state: "idle", turn: "end" } },
  ] });
  const away = String((await laptop("ask/fposts/put", { post: "avocet-0001", agent: "claude", write: { id: "away", title: "Written on the laptop", text: "Before it was shut." } })).post);
  await at(phone, away, false);
  check(/^fp/.test(away) && !!(await phone.js(`!!document.querySelector(${JSON.stringify(form(away))})`)), "a post from a thread on a laptop that's off", JSON.stringify([sent, away]));
  await write(phone, away, "Add last week too");
  check(await until(async () => /^\d\d:\d\d Waits for laptop$/.test(await marks(phone, away))), "a comment there says it waits for the laptop", await marks(phone, away));
  await shot(phone, away, "answer-waits-phone");

  // ---------- a compact row ----------
  await wide.cdp("Page.bringToFront");
  await wide.js(`localStorage.setItem("agentbook.feedView", "compact")`);
  await wide.go("#/");
  const row = (id: string) => wide.js(`document.querySelector('.fp-row a[href="#/feed/posts/${id}"]')?.closest(".fp-row").innerText.replace(/\\s+/g, " ") || ""`);
  check(await until(async () => /^Pages, by visits Claude posted (?!Live)/.test(String(await row(pages)))), "a compact feed has each post's row", String(await row(pages)));
  await post(`/api/sessions/${sora}/messages`, { text: "And the second?", fpost: pages, rid: crypto.randomUUID() });
  await hears("sora", "And the second?");
  await works("sora");
  check(await until(async () => /^Pages, by visits Claude posted Live /.test(String(await row(pages)))), "whose thread at work on a comment shows on it", String(await row(pages)));
  await wide.shot("answer-compact");

  // ---------- what the server says of posts nobody wrote under ----------
  const bare = await makes("dunlin", "Nothing said here");
  check(!("answers" in (await seen(bare))) && !("on" in (await seen(bare))), "a post nobody wrote under has nothing more", JSON.stringify(await seen(bare)).slice(0, 300));

  check(!t.errors.length, "nothing threw", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to its end", String((e as Error).stack || e));
}
claudeApi.close?.();
await t.end();
