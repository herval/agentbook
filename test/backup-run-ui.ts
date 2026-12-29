#!/usr/bin/env node
// A routine that writes into a thread, on a morning when that thread's agent can't go on, in a real browser: its two
// fallbacks are Claude Code agents of their own that don't trust the folder yet. One run once made three threads and two
// posts of that, none of which could be taken off the feed. Here, neither is a card of its own: the thread says why each
// couldn't start. Trust and retry on both starts one, in the thread, and Continue no more. And what the run posts is one
// post, whichever agent finishes it, whose newest writer hears what's picked and said there. Then a fallback deactivated
// or a thread's access changed before Retry, and the fallbacks of a stuck thread and of a guest that couldn't start.
// Run: node test/backup-run-ui.ts

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { startClaudeApi } from "./fake-claude-api.ts";
import type { Json } from "./harness-types.ts";

const claudeApi = await startClaudeApi({ token: "test-token", usage: { five_hour: { utilization: 4, resets_at: new Date(Date.now() + 3600e3).toISOString() } } });
// The folders' names say untrusted, which the stand-in for Claude Code goes by, and its settings are this test's own.
let FAKE = "";
const t = await start("backup-run-ui", 5480, 20, (home) => {
  FAKE = path.join(home, "fake-claude");
  for (const dir of [FAKE, path.join(home, "claude")]) fs.mkdirSync(dir, { recursive: true });
  return { FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLAUDE_TOKEN: "test-token", AGENTBOOK_CLAUDE_API: claudeApi.url, AGENTBOOK_LIMITS_MS: "200", AGENTBOOK_STUCK_SEC: "6" };
});
const as = { cookie: t.cookie };
const get = (p: string): Promise<Json> => t.req("GET", p, as);
const post = (p: string, body: object = {}): Promise<Json> => t.req("POST", p, { ...as, body });
const enc = encodeURIComponent;
try {
  const folder = (name: string) => {
    const dir = path.join(t.HOME, "dev", name);
    fs.mkdirSync(dir, { recursive: true });
    return fs.realpathSync(dir);
  };
  const settings = (config: string) => path.join(t.HOME, config, ".claude.json");
  const trusted = (dir: string, config: string) => {
    try {
      return JSON.parse(fs.readFileSync(settings(config), "utf8")).projects[dir]?.hasTrustDialogAccepted === true;
    } catch {
      return false;
    }
  };
  // Two more Claude Code agents, each with settings of its own, and the first agent's fallbacks.
  const agent = async (name: string, config: string) => {
    fs.mkdirSync(path.join(t.HOME, config), { recursive: true });
    return (await until(async () => {
      const r = await post("/api/agents", { kind: "claude-code", name, config_dir: path.join(t.HOME, config) });
      return r.id ? (r.id as string) : null;
    }))!;
  };
  const work = await agent("Work", "claude-work");
  const spare = await agent("Spare", "claude-spare");
  const list = await post("/api/agents/claude/fallbacks", { list: [{ agent: work }, { agent: spare }], auto: true });
  check(list.status === 200, "Claude has two fallbacks", JSON.stringify(list).slice(0, 300));

  // The sessions Claude Code started (one the folder kept from starting isn't one).
  const started = (): Json[] => (fs.existsSync(path.join(FAKE, "agents.json")) ? JSON.parse(fs.readFileSync(path.join(FAKE, "agents.json"), "utf8")) : []);
  const feed = async (q = "feed=1"): Promise<string[]> => (await get(`/api/q/feed?${q}&n=100`)).list || [];
  const detail = (id: string) => get(`/api/sessions/${enc(id)}`);
  const standIns = async (id: string): Promise<Json[]> => ((await detail(id)).guests || []).filter((g: Json) => !g.removed);
  const proc = (name: string, what: string, body: object) => t.req("POST", `/api/procs/p-${name}/${what}`, { body });
  // A thread of Claude's in a terminal, which a routine writes into.
  const thread = async (name: string, dir: string, title: string) => {
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: dir } });
    await proc(name, "post", { title });
    await proc(name, "messages", { from: "agent", text: "Posted Monday's numbers." });
    await proc(name, "status", { state: "idle", turn: "end" });
    return `${name}-0001`;
  };
  // Its access, as its terminal's transcript has it (Shift+Tab there).
  const access = async (name: string, permissionMode: string, mode: string) => {
    const record = path.join(t.HOME, `${name}.jsonl`);
    fs.appendFileSync(record, `${JSON.stringify({ type: "permission-mode", permissionMode, sessionId: `${name}-0001` })}\n`);
    await proc(name, "status", { transcript: record });
    return until(async () => (await detail(`${name}-0001`)).mode === mode);
  };
  // What Claude Code was last started with.
  // What agentbook asked of Claude Code, but for the list of its sessions, which it reads every moment.
  const calls = (): Json[] => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.args[0] !== "agents") : []);
  const last = (): string[] => calls().findLast((c) => c.args.includes("--bg"))?.args || [];
  const modeOf = (args: string[]) => args[args.indexOf("--permission-mode") + 1];
  const routine = async (name: string, id: string) => {
    const r = await post("/api/routines", { name, prompt: `Post yesterday's ${name} to my feed.`, agent: "claude", thread: id, schedule: "0 9 * * 1-5" });
    check(r.status === 200, `a routine, ${name}, writes into the thread`, JSON.stringify(r).slice(0, 300));
    return r.id as string;
  };
  // Its run at nine: the prompt reaches the thread, whose turn ends at its agent's limit, or signed out.
  const LIMIT = { failed: "rate_limit", text: "You've hit your weekly limit" };
  const EXPIRED = { failed: "authentication_failed", text: "Login expired · Please run /login" };
  const nine = async (name: string, rid: string, id: string, why = LIMIT) => {
    const r = await post(`/api/routines/${rid}/run`);
    await until(async () => ((await detail(id)).messages || []).some((m: Json) => m.routine?.id === rid));
    await proc(name, "status", { state: "working", turn: "start" });
    await proc(name, "status", { state: "idle", turn: "end", ...why });
    return r;
  };
  // The session Claude Code started for a start, as it says hello, and then the prompt it was started with, as its hooks do.
  // `config`: whose settings it has, which says which agent it is.
  const hello = async (lid: string | undefined, name: string, dir: string, config: string) => {
    const sid = started().at(-1)?.sessionId as string;
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", config_dir: path.join(t.HOME, config), session_id: sid, ...(lid ? { launch: lid } : {}), cwd: dir } });
    await proc(name, "messages", { from: "human", via: "terminal", text: last()[0] });
    return sid;
  };

  // ---------- nine o'clock: out of usage, and neither fallback trusts the folder ----------
  const bank = folder("untrusted-bank");
  const host = await thread("lovebird", bank, "Daily numbers from the clickstream");
  const rid = await routine("clickstream", host);
  const before = await feed();
  await nine("lovebird", rid, host);
  const refused = await until(async () => {
    const d = await detail(host);
    return d.fallback?.out && (await standIns(host)).length === 2 && d;
  });
  check(refused && (await standIns(host)).every((g) => g.effective === "failed" && /not trusted/.test(g.error)), "neither can start in the folder, and both stay in the thread, with why", JSON.stringify([refused?.fallback, await standIns(host)]));
  check(!(await feed()).some((k) => k.startsWith("launch:")) && (await feed()).length === before.length, "with no card of their own on the feed", JSON.stringify(await feed()));
  check(started().length === 0, "nothing started");

  const wide = await t.openTab(t.cookie, 1280, 950);
  const phone = await t.openTab(t.cookie, 390, 844);
  // The tab in front: Chrome holds back one that's behind another.
  const open = async (tab: typeof wide, hash: string) => {
    await tab.cdp("Page.bringToFront");
    await tab.go(hash);
  };
  type Tab = typeof wide;
  const BOX = '.err-box:has([data-fix="trust"])';
  const boxes = (tab: Tab): Promise<string[]> => tab.js(`[...document.querySelectorAll(${JSON.stringify(BOX)})].map((b) => b.innerText.replace(/\\s+/g, " ").trim())`);
  const two = (b: string[] | null) => !!b && b.length === 2 && /^Couldn't start Work Claude Code doesn't trust \/.*\/untrusted-bank Trust and retry Archive$/.test(b[0]) && /^Couldn't start Spare /.test(b[1]);
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth");
  for (const [tab, name] of [[wide, "wide"], [phone, "phone"]] as const) {
    await open(tab, "#/");
    const there = await until(async () => ((await boxes(tab)).length === 2 ? boxes(tab) : null));
    check(two(there) && (await fits(tab)), `${name}: the thread's card says why each couldn't start, with Trust and retry`, JSON.stringify(there));
    await tab.shot(`backup-refused-card-${name}`);
    await open(tab, `#/threads/${host}`);
    check(two(await until(async () => ((await boxes(tab)).length === 2 ? boxes(tab) : null))) && (await fits(tab)), `${name}: and so does its page`);
    await tab.shot(`backup-refused-page-${name}`);
  }

  // ---------- Trust and retry on both ----------
  const [first, second] = await standIns(host);
  const tries = calls().length;
  await post(`/api/agents/${enc(spare)}/hidden`, { hidden: true });
  const away = await post(`/api/launches/${enc(second.id)}/trust`);
  check(away.status === 409 && /^Spare is deactivated\./.test(away.error) && calls().length === tries && (await detail(host)).fallback?.out, "Trust and retry starts no agent that was deactivated since", JSON.stringify([away, (await detail(host)).fallback]));
  await post(`/api/agents/${enc(spare)}/hidden`, { hidden: false });
  const asks = await access("lovebird", "default", "ask");
  await open(wide, "#/");
  await until(async () => (await boxes(wide)).length === 2);
  const press = (name: string) => wide.js(`[...document.querySelectorAll(${JSON.stringify(BOX)})].find((b) => b.innerText.includes(${JSON.stringify(`Couldn't start ${name}`)}))?.querySelector('[data-fix="trust"]').click()`);
  await press("Spare");
  const going = await until(async () => {
    const d = await detail(host);
    return d.fallback?.lid === second.id && !d.fallback.out && d;
  });
  check(!!going && trusted(bank, "claude-spare") && !trusted(bank, "claude-work"), "Trust and retry on one trusts the folder for that agent, which has the thread now", JSON.stringify([(await detail(host)).fallback, second]));
  const again = await post(`/api/launches/${enc(first.id)}/trust`);
  check(again.status === 409 && again.error === "Spare has this thread now.", "on the other, the thread is taken, and the answer says who has it", JSON.stringify(again));
  check(trusted(bank, "claude-work"), "with the folder trusted for that one too, for the next time");
  check((await post(`/api/sessions/${host}/fallback`, { do: "go" })).status === 200, "Continue finds someone on it");
  await until(async () => started().length > 0);
  await sleep(500);
  check(started().length === 1, "so one run started, not three", String(started().length));
  check(!!asks && modeOf(last()) === "manual", "with the access the thread has by then", JSON.stringify([(await detail(host)).mode, last().slice(1)]));
  const stand = await hello(second.id, "sunbittern", bank, "claude-spare");
  const has = await until(async () => {
    const d = await detail(host);
    return d.fallback?.post === stand && d;
  });
  const now = await until(async () => ((await standIns(host)).length === 1 ? standIns(host) : null));
  check(!!has && now?.[0]?.id === stand && now[0].over === true && now[0].agent === spare, "it's a subthread of the thread it has, and the other is put away", JSON.stringify([(await detail(host)).fallback, await standIns(host)]));
  check((await detail(stand)).guest_of?.id === host, "and says so on its own page", JSON.stringify((await detail(stand)).guest_of));
  const cards = await feed();
  check(!cards.some((k) => k.startsWith("launch:") || k === `thread:${stand}`) && cards.includes(`thread:${host}`) && cards.length === before.length, "the feed has the one card it had", JSON.stringify([before, cards]));
  await proc("sunbittern", "messages", { from: "agent", text: "Posted Tuesday's numbers." });
  await proc("sunbittern", "status", { state: "idle", turn: "end" });
  check(await until(() => wide.js(`document.querySelectorAll(${JSON.stringify(BOX)}).length === 0 && document.body.innerText.includes("Posted Tuesday's numbers.")`)), "whose boxes go, with what that one says in it");
  const card = `document.querySelector('[data-thread="${host}"], article')`;
  check((await wide.js(`${card}.innerText.split("Post yesterday's clickstream to my feed.").length - 1`)) === 1, "and what the routine asked once", String(await wide.js(`${card}.innerText`)));
  check(((await detail(stand)).messages || []).filter((m: Json) => m.from === "human").length === 1, "which that one was sent once", JSON.stringify((await detail(stand)).messages));
  await wide.shot("backup-took-over");

  // ---------- what the run posts: one post, whichever agent finishes it ----------
  const put = (name: string, title: string, more: object = {}) => proc(name, "fposts", { id: "clickstream-tuesday", title, ...more });
  const posts = async () => (await feed()).filter((k) => k.startsWith("fpost:"));
  const seen = async (id: string): Promise<Json> => (await get(`/api/posts/${id}`)).post;
  const said = async (id: string): Promise<string[]> => ((await detail(id)).messages || []).filter((m: Json) => m.from === "human" && !m.guest).map((m: Json) => m.text);
  const day = await put("sunbittern", "Tuesday: 41,200 visits");
  const of = await seen(day.post);
  check(day.created && of?.routine?.id === rid && of.runs_post === true && of.poster.thread === stand, "what the one that took over posts is the routine's, to unwatch as its thread is", JSON.stringify([day, of?.routine, of?.runs_post]));
  // A comment under that post, answered; and a run after that, which the same stand-in has.
  await post(`/api/sessions/${enc(stand)}/messages`, { text: "Which page led?", fpost: day.post, rid: crypto.randomUUID() });
  await until(async () => (await said(stand)).includes("Which page led?"));
  await proc("sunbittern", "messages", { from: "agent", text: "The pricing page, with 9,100." });
  await proc("sunbittern", "fposts", { id: "clickstream-tuesday", reply: "Counted in UTC." });
  const chat = await put("sunbittern", "The pricing page, by hour", { id: "clickstream-asked" });
  check(chat.created && !(await seen(chat.post)).routine, "what that one posts for the person who wrote to it is no run's", JSON.stringify((await seen(chat.post)).routine));
  const runs = async () => ((await detail(stand)).messages || []).filter((m: Json) => m.routine?.id === rid).length;
  const ran = await runs();
  await sleep(20);
  await post(`/api/routines/${rid}/run`);
  check(!!(await until(async () => (await runs()) > ran)), "the next run goes to the one that has the thread", String(ran));
  const next = await put("sunbittern", "Wednesday: 40,900 visits", { id: "clickstream-wednesday" });
  check(next.created && (await seen(next.post)).routine?.id === rid && (await seen(next.post)).runs_post === true, "the next run's post is the routine's again, though the thread was written to before that", JSON.stringify((await seen(next.post)).routine));
  await post(`/api/routines/${rid}/feed`, { on: false });
  const kept = await feed();
  check(!kept.includes(`thread:${host}`) && !kept.includes(`fpost:${next.post}`) && kept.includes(`fpost:${day.post}`), "Unwatched, the thread and that run's post are off the feed, and the post with a comment stays", JSON.stringify(kept));
  const q = await proc("sunbittern", "questions", { title: "Post Wednesday's numbers to Slack too?", options: [{ label: "Post", value: "post" }, { label: "Don't", value: "no" }] });
  check(!!(await until(async () => (await feed()).includes(`thread:${host}`))), "a question from the one that has the thread brings the thread back", JSON.stringify([q, await feed()]));
  await post(`/api/questions/${enc((await get(`/api/sessions/${enc(host)}`)).questions?.find((x: Json) => !x.answered)?.id || "")}/answer`, { value: "no" });
  check(!!(await until(async () => !(await feed()).includes(`thread:${host}`))), "until it's answered", JSON.stringify(await feed()));
  // The run starts a subthread, which writes back: agents' words, so still a run and nothing of it on the feed.
  const kids = started().length;
  const starts = proc("sunbittern", "threads", { do: "start", prompt: "Check Wednesday's numbers." });
  await until(async () => started().length > kids);
  const kid = await hello(undefined, "siskin", bank, "claude-spare");
  check((await starts).status === 200 && (await detail(kid)).started_from === stand, "the run starts a subthread", JSON.stringify([await starts, (await detail(kid)).started_from]));
  await proc("siskin", "status", { state: "working", turn: "start" });
  const wrote = await proc("siskin", "thread/ping", { to: "sunbittern", text: "Two rows are off." });
  check(!!(await until(async () => (await said(stand)).some((x) => x.includes("Two rows are off.")))), "which writes back to it", JSON.stringify(wrote));
  const checked = await put("siskin", "Wednesday, checked", { id: "clickstream-checked" });
  const fixed = await put("sunbittern", "Wednesday: 40,700 visits", { id: "clickstream-fixed" });
  for (const x of [checked, fixed]) check((await seen(x.post)).routine?.id === rid && !(await feed()).includes(`fpost:${x.post}`), "what it posts then is the run's, off the feed", JSON.stringify((await seen(x.post)).routine));
  const subs = await feed("feed=1&subs=1");
  check(![host, kid].some((id) => subs.includes(`thread:${id}`)), "and so are the run and its subthread", JSON.stringify(subs));
  await post(`/api/sessions/${enc(kid)}/messages`, { text: "Which rows?" });
  check(!!(await until(async () => (await feed()).includes(`thread:${host}`))), "until the person writes in one of them", JSON.stringify(await feed()));
  await post(`/api/routines/${rid}/feed`, { on: true });
  await proc("sunbittern", "status", { state: "idle", turn: "end" });
  check((await post(`/api/sessions/${host}/fallback`, { do: "back" })).status === 200, "Claude has the thread back");
  const count = (await posts()).length;
  const own = await put("lovebird", "Tuesday: 41,300 visits");
  check(own.post === day.post && !own.created && (await posts()).length === count, "and changes that post, where another account's id once made a second", JSON.stringify([day, own]));
  check((await seen(day.post)).poster.thread === host, "which is that thread's from then on", JSON.stringify((await seen(day.post)).poster));
  // The same routine, moved to another agent, a thread each run; and another agent's thread, which is no run of the routine.
  const moved = await post(`/api/routines/${rid}`, { thread: null, agent: work, root: bank });
  const startedNow = started().length;
  await post(`/api/routines/${rid}/run`);
  const lid = (await until(async () => started().length > startedNow && (await get(`/api/routines/${rid}`)).runs?.[0]?.lid)) as string;
  const godwit = await hello(lid, "godwit", bank, "claude-work");
  const again2 = await put("godwit", "Tuesday: 41,300 visits, by page", { buttons: [{ label: "Post to Slack", value: "slack" }] });
  check(moved.status === 200 && (await detail(godwit)).agent === work && again2.post === day.post && (await posts()).length === count, "so does the routine's next run, on another agent", JSON.stringify([moved.error, (await detail(godwit)).agent, again2]));
  const theirs = await seen(day.post);
  const note = theirs.said.find((r: Json) => r.text === "Counted in UTC.");
  check(note?.agent === spare && note.who === "Spare", "what the one before said under the post is by that agent", JSON.stringify(note));
  check(theirs.poster.thread === godwit && theirs.answers?.some((m: Json) => m.text === "The pricing page, with 9,100." && m.guest === stand), "it's that run's post now, with what the one before answered still under the comment", JSON.stringify([theirs.poster, theirs.said, theirs.answers]));
  const picked = await post(`/api/posts/${day.post}/pick`, { value: "slack" });
  check(picked.status === 200 && !!(await until(async () => (await said(godwit)).some((x) => x.startsWith('Picked "Post to Slack"')))) && !(await said(host)).some((x) => x.startsWith("Picked")), "and hears the button picked there, which the thread before doesn't", JSON.stringify([picked, await said(godwit), await said(host)]));
  const apart = await post("/api/launch", { agent: spare, root: bank, prompt: "Count Tuesday's visits another way." });
  await until(async () => started().length > startedNow + 1);
  await hello(apart.lid, "avocet", bank, "claude-spare");
  const other1 = await put("avocet", "Tuesday, counted another way");
  check(other1.created && other1.post !== day.post && (await posts()).length === count + 1, "and a thread that's no run of the routine has a post of its own under that id", JSON.stringify([apart, other1]));
  check(!(await seen(other1.post)).routine, "with nothing to unwatch");

  // ---------- a folder the thread's own agent trusts ----------
  const vault = folder("untrusted-vault");
  fs.writeFileSync(settings("claude"), JSON.stringify({ projects: { [vault]: { hasTrustDialogAccepted: true } } }));
  const other = await thread("dunlin", vault, "Daily numbers from the vault");
  const rid2 = await routine("vault", other);
  const soFar = started().length;
  await nine("dunlin", rid2, other);
  const taken = await until(async () => {
    const d = await detail(other);
    return d.fallback?.agent === work && d;
  });
  await until(async () => started().length > soFar);
  check(!!taken && trusted(vault, "claude-work") && !trusted(vault, "claude-spare") && started().length === soFar + 1, "the first fallback takes the thread at once: the folder is trusted for that one too", JSON.stringify([(await detail(other)).fallback, started().length]));

  // ---------- one couldn't start, and the next is out too ----------
  const loft = folder("untrusted-loft");
  const theirSettings = JSON.parse(fs.readFileSync(settings("claude-spare"), "utf8"));
  fs.writeFileSync(settings("claude-spare"), JSON.stringify({ ...theirSettings, projects: { ...theirSettings.projects, [loft]: { hasTrustDialogAccepted: true } } }));
  const eighth = await thread("curlew", loft, "Daily numbers from the loft");
  const rid8 = await routine("loft", eighth);
  // Signed out, Continue hands the thread on, whether or not anything did by itself.
  await nine("curlew", rid8, eighth, EXPIRED);
  check((await post(`/api/sessions/${eighth}/fallback`, { do: "go" })).status === 200, "signed out, Continue has a fallback take the thread");
  const next8 = await until(async () => {
    const d = await detail(eighth);
    return d.fallback?.agent === spare && d.fallback.lid;
  });
  await until(async () => started().some((x) => x.cwd === loft));
  await hello(next8 as string, "turnstone", loft, "claude-spare");
  check(!!(await until(async () => (await standIns(eighth)).length === 1)), "Work can't start, so Spare has the thread", JSON.stringify([(await detail(eighth)).fallback, await standIns(eighth)]));
  await proc("turnstone", "status", { state: "idle", turn: "end", failed: "rate_limit", text: "You've hit your weekly limit" });
  check(!!(await until(async () => (await detail(eighth)).fallback?.out)), "then Spare is out", JSON.stringify((await detail(eighth)).fallback));
  await open(wide, `#/threads/${eighth}`);
  const both8 = await until(() => wide.js(`(document.body.innerText.match(/[^\\n]*Couldn't start Work\\.[^\\n]*/) || [""])[0] || null`));
  check(/Couldn't start Work\. Every other fallback is out\b/.test(String(both8)), "and the thread says which couldn't start, and that the other is out", String(both8));
  await wide.shot("backup-refused-and-out");

  // ---------- one that couldn't start for another reason ----------
  const plain = folder("ledger");
  const third = await thread("egret", plain, "Daily numbers from the ledger");
  const rid3 = await routine("ledger", third);
  const inFull = await access("egret", "bypassPermissions", "full");
  fs.writeFileSync(path.join(FAKE, "start-fails"), "No space left on device");
  await nine("egret", rid3, third);
  const full = await until(async () => {
    const g = await standIns(third);
    return (await detail(third)).fallback?.out && g.length === 2 && g;
  });
  check(!!full && full.every((g: Json) => /No space left/.test(g.error)), "a start that fails for another reason stays in the thread too", JSON.stringify(full));
  check(!!inFull && modeOf(last()) === "bypassPermissions", "each tried with the Full access the thread has", JSON.stringify([(await detail(third)).mode, last().slice(1)]));
  const still = await post(`/api/launches/${enc(full![0].id)}/retry`);
  check(still.status === 500 && /No space left/.test(still.error) && (await detail(third)).fallback?.out && (await standIns(third)).length === 2, "Retry says the same while that's so, and nobody has the thread", JSON.stringify([still, (await detail(third)).fallback]));
  fs.rmSync(path.join(FAKE, "start-fails"));
  await post(`/api/agents/${enc(work)}/hidden`, { hidden: true });
  const before3 = calls().length;
  const off = await post(`/api/launches/${enc(full![0].id)}/retry`);
  check(off.status === 409 && /^Work is deactivated\./.test(off.error) && calls().length === before3 && (await detail(third)).fallback?.out, "Retry starts no agent that was deactivated since", JSON.stringify([off, calls().slice(before3).map((c) => c.args)]));
  await post(`/api/agents/${enc(work)}/hidden`, { hidden: false });
  const inAsk = await access("egret", "default", "ask");
  const retried = await post(`/api/launches/${enc(full![0].id)}/retry`);
  check(retried.status === 200 && (await until(async () => (await detail(third)).fallback?.lid === full![0].id)), "and then has that one take it", JSON.stringify([retried, (await detail(third)).fallback]));
  check(!!inAsk && modeOf(last()) === "manual", "with the access the thread has by then, not what it had", JSON.stringify([(await detail(third)).mode, last().slice(1)]));
  await hello(full![0].id, "snipe", plain, "claude-work");
  check(!!(await until(async () => (await standIns(third)).length === 1)), "with the other put away");

  // ---------- its own agent goes on, or it's archived ----------
  const attic = folder("untrusted-attic");
  const fourth = await thread("heron", attic, "Daily numbers from the attic");
  const rid4 = await routine("attic", fourth);
  const both = () => until(async () => (await detail(fourth)).fallback?.out && (await standIns(fourth)).length === 2 && standIns(fourth));
  const launches = async () => (await feed("filter=all")).concat(await feed("filter=archived")).filter((k) => k.startsWith("launch:"));
  await nine("heron", rid4, fourth);
  const cont = (await both()) && (await post(`/api/sessions/${fourth}/fallback`, { do: "go" }));
  check(cont?.status === 409 && cont.error === "Couldn't start Work or Spare." && (await standIns(fourth)).length === 2, "Continue, with neither able to start, says so, and leaves one box each", JSON.stringify([cont, await standIns(fourth)]));
  await proc("heron", "status", { state: "working", turn: "start" });
  check(await until(async () => (await standIns(fourth)).length === 0), "its own agent back at work, both are put away", JSON.stringify(await standIns(fourth)));
  await proc("heron", "status", { state: "idle", turn: "end", ...LIMIT });
  check(await both(), "out again, both couldn't start again");
  check((await post(`/api/sessions/${fourth}/flag`, { archived: true })).status === 200, "the thread is archived");
  check(await until(async () => (await standIns(fourth)).length === 0), "archived, they go with it", JSON.stringify([await standIns(fourth), await launches()]));

  // ---------- a stuck turn, and a guest: neither's fallbacks can start ----------
  const RETRY = '.err-box:has([data-fix="retry"])';
  const retries = (tab: Tab): Promise<string[]> => tab.js(`[...document.querySelectorAll(${JSON.stringify(RETRY)})].map((b) => b.innerText.replace(/\\s+/g, " ").trim())`);
  const bring = async (path_: string, body: object, name: string) => {
    const n = started().length;
    const r = await post(path_, body);
    await until(async () => started().length > n);
    return hello(r.lid, name, plain, "claude-work");
  };
  const slow = started().length;
  const long = await post("/api/launch", { agent: "claude", root: plain, prompt: "Rebuild the ledger's history." });
  await until(async () => started().length > slow);
  const stuck = await hello(long.lid, "wren", plain, "claude");
  // Work's own fallback is Spare, which nothing lets start now.
  await post(`/api/agents/${enc(work)}/fallbacks`, { list: [{ agent: spare }], auto: true });
  const fifth = await thread("pipit", plain, "Check the ledger");
  const guest = await bring(`/api/sessions/${fifth}/guests`, { agent: work, text: "Check the totals" }, "plover");
  const talk = await post("/api/talks", { text: "Which totals are off?" });
  const second2 = await bring(`/api/talks/${talk.id}/send`, { mid: talk.mid, agent: work }, "knot");
  fs.writeFileSync(path.join(FAKE, "start-fails"), "No space left on device");
  await proc("wren", "status", { state: "working", turn: "start" });
  for (const name of ["plover", "knot"]) {
    await proc(name, "status", { state: "working", turn: "start" });
    await proc(name, "status", { state: "idle", turn: "end", failed: "rate_limit", text: "You've hit your weekly limit" });
  }
  const inTab = `[...document.querySelectorAll(".stab")].find((b) => /^Spare\\b/.test(b.innerText.trim()))`;
  for (const [id, where, name, shot] of [[guest, fifth, "a guest", "in-thread"], [second2, talk.id, "a guest in a thread of the person's own", "in-talk"]] as const) {
    check(!!(await until(async () => (await detail(id)).fallback?.out)), `${name} is out, and so is its fallback`, JSON.stringify((await detail(id)).fallback));
    await open(wide, `#/threads/${where}`);
    // In a thread of an agent's, in its tab; in one of the person's own, at the end of the conversation.
    const shown = await until(async () => {
      if (where === fifth) await wide.js(`((b) => b && b.getAttribute("aria-selected") !== "true" && b.click())(${inTab})`);
      return (await retries(wide)).find((x) => /^Couldn't start (Spare|the subthread) No space left on device Retry Archive$/.test(x));
    });
    check(!!shown, "that one is in the same thread, with why, and Retry", JSON.stringify([await retries(wide), (await wide.js("document.body.innerText")).slice(0, 1500)]));
    // (A start's id, which is no thread's.)
    const links = await wide.js(`[...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).filter((h) => /^#\\/threads\\/l[a-z0-9]+$/.test(h))`);
    check(!links.length, "and no link to a thread that isn't there", JSON.stringify(links));
    await wide.shot(`backup-guest-${shot}`);
  }
  await open(wide, `#/threads/${guest}`);
  const says = await until(() => wide.js(`(document.body.innerText.match(/[^\\n]*Couldn't start Spare\\.[^\\n]*/) || [""])[0] || null`));
  check(!!says && !(await wide.js("document.body.innerText")).includes("Every fallback is out"), "the guest's own box says which couldn't start, not that all are out", String(says));
  const quietly = await until(async () => {
    const d = await detail(stuck);
    return d.fallback?.out && d;
  }, 40e3);
  check(!!quietly && !quietly.failed && !quietly.busy && (await standIns(stuck)).length === 2, "a turn stopped for being stuck, with neither able to start, leaves no error of its own", JSON.stringify([quietly?.failed, quietly?.fallback, await standIns(stuck)]));
  for (const [tab, name] of [[wide, "wide"], [phone, "phone"]] as const) {
    await open(tab, `#/threads/${stuck}`);
    const there = await until(async () => ((await retries(tab)).length === 2 ? retries(tab) : null));
    check(!!there && /^Couldn't start Work /.test(there[0]) && /^Couldn't start Spare /.test(there[1]) && (await fits(tab)), `${name}: its page says why each couldn't start, with Retry`, JSON.stringify([await retries(tab)]));
    await tab.shot(`backup-stuck-${name}`);
  }
  // An API that's down asks nothing of the person, so the thread isn't on Needs you, and says why each couldn't all the same.
  const down = await thread("dotterel", plain, "Monthly numbers from the ledger");
  await proc("dotterel", "status", { state: "working", turn: "start" });
  await proc("dotterel", "status", { state: "idle", turn: "end", failed: "server_error", text: "API Error: 500 Internal server error" });
  const none = await post(`/api/sessions/${down}/fallback`, { do: "go" });
  check(none.status === 409 && (await detail(down)).effective === "idle" && (await standIns(down)).length === 2, "with the API down, neither can start either, and the thread doesn't need its person", JSON.stringify([none, (await detail(down)).effective]));
  for (const [tab, name] of [[wide, "wide"], [phone, "phone"]] as const) {
    await open(tab, `#/threads/${down}`);
    const there = await until(async () => ((await retries(tab)).length === 2 ? retries(tab) : null));
    const line = String(await tab.js(`document.querySelector(".live--cut")?.innerText.replace(/\\s+/g, " ")`));
    check(!!there && /^Couldn't start Work /.test(there[0]) && /500 Internal server error.*write to the thread to go on/.test(line) && !/fallback is out/.test(line) && (await fits(tab)), `${name}: its page says why each couldn't start, under the error`, JSON.stringify([await retries(tab), line]));
    await tab.shot(`backup-down-${name}`);
  }
  fs.rmSync(path.join(FAKE, "start-fails"));
  // A guest's stand-in changes the guest's posts by their ids, not those of the thread they're both in.
  const [guests1, hosts1] = [await put("plover", "Totals: checking", { id: "status" }), await put("pipit", "Ledger: open", { id: "status" })];
  const took = started().length;
  await post(`/api/launches/${enc((await detail(guest)).fallback.lid || (await standIns(fifth)).find((g) => g.effective === "failed")!.id)}/retry`);
  await until(async () => started().length > took);
  await hello((await detail(guest)).fallback?.lid, "ruff", plain, "claude-spare");
  await until(async () => (await detail(guest)).fallback?.post);
  const theirs1 = await put("ruff", "Totals: checked", { id: "status" });
  check(guests1.post !== hosts1.post && theirs1.post === guests1.post && (await seen(hosts1.post)).title === "Ledger: open", "a guest's stand-in changes that guest's post, not the one of the thread they're in", JSON.stringify([guests1, hosts1, theirs1]));
  await open(wide, `#/threads/${stuck}`);
  await until(async () => (await retries(wide)).length === 2);
  await wide.js(`document.querySelector(${JSON.stringify(`${RETRY} [data-fix="retry"]`)}).click()`);
  check(!!(await until(async () => (await detail(stuck)).fallback?.agent === work && !(await detail(stuck)).fallback.out)), "and Retry has that one take the thread", JSON.stringify([(await detail(stuck)).fallback, await wide.js(`document.querySelector(".toast")?.innerText`)]));

  check(!t.errors.length, "nothing threw", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to its end", String((e as Error).stack || e));
}
claudeApi.close?.();
await t.end();
