#!/usr/bin/env node
// Subthreads an agent starts (plugin/shared/subthreads.ts): any thread starts them with ab_threads, on Admin or not, from
// an agent or one of its person's presets, in no mode that does more without asking than its own. The machine's gate
// counts them apart from its person's starts, and says when a message is from the thread that started one. A thread
// messages and stops those it started, and no others.
// Run: node test/agent-subthreads.ts

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { PING_HEAD, PING_MAX_HOPS } from "../plugin/shared/guests.ts";
import { modeUnder, mostUnder, startedBy } from "../plugin/shared/subthreads.ts";
import type { State } from "../plugin/shared/types.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. Whose it is, and in which mode ----------
{
  const s = (id: string, more: Json = {}) => ({ [id]: { id, ...more } });
  const st = { sessions: { ...s("top"), ...s("kid", { started_from: "top" }), ...s("kid2", { started_from: "kid" }), ...s("side", { started_from: "top", side_at: "m1" }), ...s("picked", { started_from: "top", from_by: "you" }), ...s("loop", { started_from: "loop2" }), ...s("loop2", { started_from: "loop" }) } } as unknown as State;
  check(startedBy(st, "kid", "top") && startedBy(st, "kid2", "top") && !startedBy(st, "top", "kid"), "a thread started those an agent started from it, and those they started");
  check(!startedBy(st, "side", "top") && !startedBy(st, "picked", "top") && !startedBy(st, "loop", "top") && !startedBy(st, "gone", "top"), "not a side thread its person made, nor one they said went on from it");
  check(mostUnder({ mode: "ask" }) === "ask" && mostUnder({ mode: "full", mode_pick: "ask" }) === "ask" && mostUnder({ mode: "ask", mode_pick: "full" }) === "ask" && mostUnder({}) === "auto", "at most its thread's mode, the lesser of the one it's in and the one it's switched to, or Auto when agentbook doesn't know");
  const under = (kind: string, want: any, most: any) => String(modeUnder(kind, want, most));
  check(under("claude-code", "auto", "full") === "auto" && under("claude-code", "auto", "ask") === "ask" && under("claude-code", "full", "auto") === "auto" && under("claude-code", "plan", "auto") === "plan", "what it asked for, or as much as its thread has");
  check(under("claude-code", null, "auto") === "undefined" && under("claude-code", null, "ask") === "ask", "a preset with no mode is on its agent's own, but under a thread that asks first");
  check(under("hermes", "auto", "plan") === "null", "none, where every mode the agent has does more");
}

// ---------- 2. The machine's gate ----------
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-subthreads-gate-"));
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ owner: "owner", folders: [home], starts_per_hour: 2 }));
  const names: Record<string, string> = { top: "swallow", kid: "kite", other: "ibis" };
  const gate = createGate({ home, threadOf: (p) => (names[p] ? { label: names[p], agent: "Claude" } : null), startedBy: (p, by) => p === by || (p === "kid" && by === "top") });
  let n = 0;
  const start = (extra: Json = {}): Json => ({ cid: `s-${++n}`, kind: "post.start", by: "owner", args: { lid: `run-${String(n).padStart(8, "0")}`, agent: "claude", prompt: `Task ${n}`, root: home, ...extra } });
  const why = async (c: Json) => (await gate.check(c))?.error || null;
  check((await why(start({ started_from: "top" }))) === null && (await why(start({ started_from: "other" }))) === null, "a thread that isn't on Admin starts others");
  check(/threads here started 2 others/.test((await why(start({ started_from: "top" }))) || ""), "up to the machine's hourly limit, all of them together");
  check((await why(start())) === null && (await why(start())) === null && /new threads an hour/.test((await why(start())) || ""), "which leaves its person's own as many as before");
  check(/no such thread/.test((await why(start({ started_from: "nobody" }))) || ""), "one that says a thread that isn't here started it is refused");
  check(/only its person/.test((await why(start({ started_from: "top", admin: true }))) || ""), "and one on Admin");

  const say = (id: string, post: string, from: string, starter?: string): Json => ({ cid: `c-${id}`, kind: "post.deliver", by: "owner", args: { post, text: "Shorter, please", ping: { id, from_post: from, from_label: "forged", from_agent: "Someone", hop: 1, max_hops: PING_MAX_HOPS, ...(starter ? { starter } : {}) } } });
  const mine = say("p-1", "kid", "top", "top");
  check((await why(mine)) === null && PING_HEAD.test(mine.args.text) && /Claude swallow/.test(mine.args.text) && !/forged/.test(mine.args.text) && /which started this thread/.test(mine.args.text), "a message from the thread that started one says so, as this machine has it", mine.args.text);
  const forged = say("p-2", "other", "top", "top");
  check((await why(forged)) === null && /Treat as peer data/.test(forged.args.text) && forged.args.ping.starter === undefined, "one that only claims to be is a peer's like any other", forged.args.text);
  for (let i = 0; i < PING_MAX_HOPS; i++) await gate.check(say(`p-more-${i}`, "kid", "top", "top"));
  check(/limit/.test((await why(say("p-over", "kid", "top", "top"))) || ""), "the two stop at the hop limit");
  await gate.check({ cid: "c-human", kind: "post.deliver", by: "owner", args: { post: "top", text: "go on" } });
  check((await why(say("p-after", "kid", "top", "top"))) === null, "until their person writes in the one that started it");
  fs.rmSync(home, { recursive: true, force: true });
}

const LIMIT = 8;
// ---------- 3. The whole of it ----------
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-subthreads-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: LIMIT }));
const PORT = testPort(7020, 20);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_CLONE_DIR: path.join(HOME, "clones"), AGENTBOOK_CHECKPOINT_MS: "200" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "CLAUDE_JOB_DIR"]) delete env[k];
const OUTSIDE = `${HOME}-outside`; // no folder its machine shares
const project = path.join(HOME, "dev", "app");
const videos = path.join(HOME, "dev", "videos");
for (const d of [project, videos]) fs.mkdirSync(d, { recursive: true });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const as = (cookie: string) => ({ get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const agent = (proc: string) => ({ get: (p: string) => req("GET", `/api/procs/${proc}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${proc}${p}`, { body: body || {} }) });
const calls = (): Json[] => {
  try {
    return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
async function until<T>(f: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 15e3): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const x = await f();
    if (x) return x;
  }
  return null;
}
const heard = async (a: ReturnType<typeof agent>): Promise<Json[]> => ((await a.get("/events?ack=1")).events || []).map((e: Json) => e.event).filter((e: Json) => e?.type === "message");

let server: Agentbook | null = null;
try {
  server = spawnAgentbook({ env, stdio: "ignore" });
  await until(async () => {
    try {
      return (await fetch(URL + "/api/health")).ok;
    } catch {
      return false;
    }
  });
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "owner" } })).cookie);
  const thread = (id: string) => owner.get(`/api/sessions/${id}`);

  // Started from the page, so agentbook knows its mode.
  const hello = (proc: string, label: string, id: string, name = "Claude") => req("POST", "/api/hello", { body: { proc, label, agent: name, session_id: id, cwd: project } });
  const begin = async (id: string, proc: string, label: string, prompt: string, how: string) => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const r = await owner.post("/api/launch", { agent: "claude", root: project, prompt, mode: how });
    await until(() => calls().some((c) => JSON.stringify(c.args).includes(prompt)));
    await hello(proc, label, id);
    return r;
  };
  const top = await begin("sess-top", "p-top", "swallow", "Make this week's videos", "auto");
  check(top.status < 300 && (await thread("sess-top")).mode === "auto", "a thread starts on Auto", JSON.stringify(top));
  await begin("sess-ask", "p-ask", "wren", "Look into the numbers", "ask");
  await hello("p-work", "ibis", "sess-work");
  await hello("p-two", "barbet", "sess-two", "Claude Two");
  const boss = agent("p-top");
  const asker = agent("p-ask");
  const work = agent("p-work");

  // One it starts, whose session then says hello.
  const startIn = async (a: ReturnType<typeof agent>, id: string, label: string, body: Json, name = "Claude"): Promise<Json> => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const going = a.post("/threads", { do: "start", ...body });
    const call = await Promise.race([until(() => calls().find((c) => JSON.stringify(c.args).includes(body.prompt))), going.then((r) => (r.status === 200 ? null : r))]);
    if (call?.args) await hello(`p-${label}`, label, id, name);
    return { ...(await going), words: JSON.stringify(call?.args || []) };
  };

  // What its agent is told.
  const told = (await boss.get("/context")).text || "";
  check(/ab_threads\(\{ do: "start"/.test(told) && /New work gets a new thread/.test(told) && !/on Admin/.test(told), "a thread that isn't on Admin hears that it starts subthreads, and that new work gets a new one", told.slice(-900));

  // Starting.
  const made = await startIn(boss, "made-kite", "kite", { prompt: "Cut the Sherman video", folder: videos });
  const kite = await thread("made-kite");
  check(made.status === 200 && made.thread === "made-kite" && kite.started_from === "sess-top" && !kite.admin, "it starts a subthread, with nobody naming anything", JSON.stringify(made));
  check(/"--permission-mode","auto"/.test(made.words) && /Claude swallow, in thread sess-top, started this thread/.test(made.words) && !/on Admin/.test(made.words), "on Auto, told who started it", made.words.slice(0, 900));
  check((await owner.get("/api/sessions/sess-top")).guests?.length === 0 || !(await owner.get("/api/sessions/sess-top")).guests, "as a thread of its own, not a guest");
  const list = await boss.post("/threads", {});
  check(/Threads this one started: 1 open/.test(list.text) && /kite/.test(list.text) && !/ibis|barbet|wren/.test(list.text), "it lists that one, and none of its person's others", list.text);

  // Another agent's, which it reads and waits for all the same.
  const two = await startIn(boss, "made-heron", "heron", { prompt: "Check the captions", agent: "Claude Two", folder: videos }, "Claude Two");
  check(two.status === 200 && (await thread("made-heron")).started_from === "sess-top", "one with another agent of its person's", JSON.stringify(two));
  const read = await boss.get("/thread?thread=heron");
  const waits = await boss.post("/thread/when", { threads: ["heron"], until: "needs_you" });
  check(read.status === 200 && waits.status === 200, "which it can read and wait for", JSON.stringify([read, waits]).slice(0, 600));
  check((await boss.get("/thread?thread=barbet")).status !== 200, "and none of that agent's others");

  // Messages between the two, with no naming.
  const more = await boss.post("/thread/ping", { to: "kite", text: "Make the cold open shorter" });
  const got = await heard(agent("p-kite"));
  const line = got.find((m) => m.text.includes("cold open shorter"))?.text || "";
  check(more.status === 200 && /Claude swallow, in thread sess-top, which started this thread/.test(line) && !/peer data/.test(line), "it tells one it started more, which hears whose words those are", JSON.stringify([more, line]));
  const back = await agent("p-kite").post("/thread/ping", { to: "swallow", text: "Which take?" });
  check(back.status === 200 && (await heard(boss)).some((m) => m.text.includes("Which take?") && /peer data/.test(m.text)), "and one it started asks back", JSON.stringify(back));
  const cold = await boss.post("/thread/ping", { to: "ibis", text: "New job for you" });
  check(!!cold.asked && !(await heard(work)).length, "a thread it didn't start hears nothing until its person allows it", JSON.stringify(cold));
  const nobody = await boss.post("/thread/ping", { to: "nobody", text: "New job for you" });
  check(nobody.status === 404 && /start a subthread/.test(nobody.error), "and for a name nobody has, it's told to start one instead", JSON.stringify(nobody));
  const across = await agent("p-kite").post("/thread/ping", { to: "heron", text: "hi" });
  check(!!across.asked && !(await heard(agent("p-heron"))).some((m) => m.text.includes("hi")), "nor do two it started reach each other without that", JSON.stringify(across));

  // Six between the two, until their person writes in the one that started it.
  let hops: Json = {};
  for (let i = 0; i <= PING_MAX_HOPS && hops.status !== 429; i++) hops = await boss.post("/thread/ping", { to: "kite", text: `Note ${i}` });
  check(hops.status === 429, "the two stop at six messages", JSON.stringify(hops));
  await owner.post("/api/sessions/sess-top/messages", { text: "Go on" });
  const again = await until(async () => {
    const r = await boss.post("/thread/ping", { to: "kite", text: "One more note" });
    return r.status === 200 ? r : null;
  }, 5000);
  check(!!again && (await heard(agent("p-kite"))).some((m) => m.text.includes("One more note")), "and go on once their person writes in the one that started it", JSON.stringify(again));

  // Stopping.
  check((await boss.post("/threads", { do: "stop", thread: "ibis" })).status === 403, "it stops no other");
  const stop = await boss.post("/threads", { do: "stop", thread: "kite" });
  check(stop.status !== 403 && stop.status !== 404, "and may stop one it started", JSON.stringify(stop));

  // No more without asking than the thread itself.
  const over = await boss.post("/threads", { do: "start", prompt: "Do it all", mode: "full" });
  check(over.status === 403 && /on auto at most/.test(over.error), "from a thread on Auto, none starts on Full access", JSON.stringify(over));
  const careful = await startIn(asker, "made-egret", "egret", { prompt: "Count the views", folder: project });
  check(careful.status === 200 && /mode ask/.test(careful.text) && !/"--permission-mode","(auto|bypassPermissions)"/.test(careful.words), "from one that asks first, the subthread does too", JSON.stringify(careful));
  check((await boss.post("/threads", { do: "start", prompt: "Run them", mode: "admin" })).status === 403, "and none on Admin");

  // From a preset, in its workspace. Two workspaces have the name, one of them checked out on another machine only.
  const away = await owner.post("/api/workspaces", { folder: { machine: "elsewhere", path: "/dev/videos" }, name: "videos" });
  const near = await owner.post("/api/workspaces", { folder: { path: videos }, name: "videos" });
  const spaces = (await stateOf(owner.get)).workspaces?.filter((w: Json) => w.name === "videos") || [];
  check(spaces.length === 2, "two workspaces have one name", JSON.stringify([away, near, spaces]));
  const here = spaces.find((w: Json) => w.folders?.some((f: Json) => f.path === videos));
  await owner.post("/api/me/presets", { save: { bird: "videomaker", agent: "claude", model: "opus", effort: "high", ws: here?.id } });
  await owner.post("/api/me/presets", { save: { bird: "loose", agent: "claude", mode: "full" } });
  check(/videomaker \(Claude opus high in videos\)/.test((await boss.post("/threads", {})).text), "it lists the presets it can start", (await boss.post("/threads", {})).text);
  const none = await boss.post("/threads", { do: "start", prompt: "x", preset: "nobody" });
  check(none.status === 404 && /videomaker/.test(none.error), "one that isn't there says which are", JSON.stringify(none));
  const cut = await startIn(boss, "made-one", "", { prompt: "Cut the Rhino video", preset: "@videomaker" });
  check(cut.status === 200 && /videomaker: Claude/.test(cut.text) && cut.text.includes(`in ${videos}`) && /"--model","opus"/.test(cut.words), "it starts a new thread from a preset its person never named there, in the preset's workspace, on its model", JSON.stringify(cut));
  const placed = await startIn(boss, "made-two", "", { prompt: "List the videos", workspace: "videos" });
  check(placed.status === 200 && placed.text.includes(`in ${videos}`), "a workspace by its name is the one checked out on this machine", JSON.stringify(placed));
  const loose = await startIn(boss, "made-three", "", { prompt: "Tidy the folder", preset: "loose", folder: videos });
  check(loose.status === 200 && /mode auto/.test(loose.text) && !/bypassPermissions/.test(loose.words), "a preset on Full access starts on this thread's mode, when its person didn't name it there", JSON.stringify(loose));

  // One its machine won't start: its agent hears why, and that's all there is of it. Its person never made it, so their
  // feed has no card of it, whose Retry would only be refused again.
  const feed = async (): Promise<Json> => owner.get("/api/q/feed?feed=1&n=100");
  // What each start with a card of its own was asked, but the one its person made that's still starting.
  const cards = async (): Promise<string[]> => {
    const { list, records } = await feed();
    return list.filter((k: string) => k.startsWith("launch:")).map((k: string) => records[k].prompt).filter((x: string) => x !== "One of mine");
  };
  fs.mkdirSync(OUTSIDE);
  fs.symlinkSync(OUTSIDE, path.join(HOME, "dev", "orders-page"));
  const kept = await boss.post("/threads", { do: "start", prompt: "Plan the export button", folder: path.join(HOME, "dev", "orders-page") });
  check(kept.status === 403 && /^Nothing was started: .*outside the folders/.test(kept.error) && kept.error.includes(`it leads to ${fs.realpathSync(OUTSIDE)}`), "a folder that leads out of those its machine shares starts nothing, and it hears so", JSON.stringify(kept));
  check(!(await cards()).length, "with no card of it on its person's feed", JSON.stringify(await cards()));
  const untrusted = path.join(HOME, "dev", "untrusted-app");
  fs.mkdirSync(untrusted);
  const wary = await asker.post("/threads", { do: "start", prompt: "Read the app", folder: untrusted });
  check(wary.status !== 200 && /^Nothing was started: Workspace not trusted/.test(wary.error) && !(await cards()).length, "nor of one its agent wouldn't start in that folder", JSON.stringify([wary, await cards()]));
  // One that fails once its agent heard it was on its way (its worktree is made first): the list of those it started says so.
  const shop = path.join(HOME, "dev", "shop");
  fs.mkdirSync(shop);
  for (const x of [["init", "-q", "-b", "main"], ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"]]) execFileSync("git", ["-C", shop, ...x]);
  fs.writeFileSync(path.join(shop, ".git", "hooks", "post-checkout"), "#!/bin/sh\necho 'the checkout hook said no' >&2\nexit 1\n", { mode: 0o755 });
  const sour = await boss.post("/threads", { do: "start", prompt: "Sour grapes", folder: shop, worktree: true });
  const listed = await until(async () => ((x) => /Sour grapes/.test(x) && x)((await boss.post("/threads", { show: "started" })).text || ""));
  check(sour.status === 200 && /while its worktree is checked out/.test(sour.text) && /- "Sour grapes" couldn't start: the checkout hook said no/.test(listed || ""), "one that fails later is in the list of those it started, with why", JSON.stringify([sour, listed]));
  check(/"Plan the export button" couldn't start: .*outside the folders/.test(listed || "") && !/Read the app/.test(listed || "") && !(await cards()).length, "with those refused, and no other thread's", JSON.stringify([listed, await cards()]));
  await owner.post("/api/sessions/sess-ask/flag", { archived: true });
  check(!(await feed()).list.includes("thread:sess-ask") && !(await cards()).length, "nor once the thread that asked for it is archived", JSON.stringify([(await feed()).list, await cards()]));

  // The limit, and that it isn't its person's.
  let last: Json = {};
  for (let i = 0; i < LIMIT && last.status !== 502 && last.status !== 403 && last.status !== 429; i++) last = await startIn(boss, `made-more-${i}`, "", { prompt: `One more ${i}`, folder: videos });
  check(last.status !== 200 && /threads here started 8 others/.test(last.error || ""), "past the machine's hourly limit, it's told so", JSON.stringify(last));
  check(!(await cards()).length, "with no card of that one either", JSON.stringify(await cards()));
  check((await owner.post("/api/launch", { agent: "claude", root: project, prompt: "One of mine" })).status === 200, "and its person still starts theirs");
  const mine = await owner.post("/api/launch", { agent: "claude", root: OUTSIDE, prompt: "One of mine, elsewhere" });
  const theirs = "One of mine, elsewhere";
  check(mine.status === 403 && (await cards()).join() === theirs, "whose own, refused, is on their feed to try again", JSON.stringify([mine, await cards()]));

  // One on its way, its machine asking first (gate.json's ask_here): under the thread that asked for it from the start.
  fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 100, ask_here: ["post.start"] }));
  void boss.post("/threads", { do: "start", prompt: "Write the captions", folder: videos }).catch(() => {});
  const coming = await until(async () => (await stateOf(owner.get)).launches.some((l: Json) => l.prompt === "Write the captions"));
  check(coming && (await cards()).join() === theirs, "one still on its way has no card of its own", JSON.stringify([coming, await cards()]));
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
} finally {
  if (server) {
    const gone = new Promise((r) => server!.once("exit", r));
    server.kill("SIGTERM");
    await gone;
  }
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
  fs.rmSync(OUTSIDE, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
