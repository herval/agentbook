#!/usr/bin/env node
// Admin (plugin/shared/admin.ts), the last of a thread's modes: one its person puts on it runs their other threads.
// The machine's gate (who a message says it's from, once each, no hop count, its own budget of wakes, no limit on
// starts), and the whole of it: only the person turns it on or off, with Full access, and ab_threads, ab_ping,
// ab_thread_archive and ab_when from a thread on it and from one that isn't.
// Run: node test/admin.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { ADMIN_WAKES, takesAdmin, unasked } from "../plugin/shared/admin.ts";
import { PING_HEAD, PING_MAX_HOPS } from "../plugin/shared/guests.ts";
import { createStore } from "../plugin/shared/store.ts";
import type { Hook } from "../plugin/shared/types.ts";
import { makePasskey } from "./fake-passkey.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

check(unasked({ mode: "full" }) && unasked({ admin: true }) && !unasked({ mode: "auto" }) && !unasked(null), "a thread in Full access or on Admin never asks");
check(takesAdmin("claude-code") && takesAdmin("codex") && takesAdmin("hermes") && !takesAdmin("devin"), "agents with agentbook's tools on this machine can be on it, and one that runs elsewhere can't");

// ---------- 1. The machine's gate ----------
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-admin-gate-"));
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ owner: "owner", folders: [home], starts_per_hour: 1 }));
  const on = new Set(["p-chief"]);
  const gate = createGate({ home, adminOf: (p) => (on.has(p) ? { label: "swallow", agent: "Claude" } : null), hookOf: (_, id) => ({ id, on: "thread", until: "idle", subjects: [{ id: "sess-a", label: "Claude ibis" }], by: "", at: "" }) as unknown as Hook });
  const say = (id: string, ping: Json = {}, args: Json = {}): Json => ({ cid: `c-${id}`, kind: "post.deliver", by: "owner", args: { post: "p-target", text: "Rebase on main", ping: { id, from_post: "sess-chief", from_label: "forged", from_agent: "Someone", hop: 0, admin: "p-chief", ...ping }, ...args } });
  const one = say("g-1");
  check((await gate.check(one)) === null, "the gate takes a message from a thread on Admin");
  check(PING_HEAD.test(one.args.text) && /Claude swallow/.test(one.args.text) && !/forged|Someone/.test(one.args.text) && /put on Admin/.test(one.args.text) && one.args.text.endsWith("\n\nRebase on main"), "under a line of its own that says who it's from as this machine has it", one.args.text);
  check(one.args.queue === true && one.args.ping.max_hops == null, "queued for the turn's end, with no hop limit", JSON.stringify(one.args.ping));
  check(/already delivered/.test((await gate.check(say("g-1")))?.error || ""), "each goes in once");
  check(/no such thread/.test((await gate.check(say("g-2", { admin: "p-other" })))?.error || ""), "one that says it's from a thread that isn't on Admin is refused");
  check(/itself/.test((await gate.check(say("g-3", {}, { post: "p-chief" })))?.error || ""), "nor does one message itself");
  let through = 0;
  for (let i = 0; i < 30; i++) if ((await gate.check(say(`g-many-${i}`))) === null) through++;
  check(through === 30, "and as many go in as it sends", through);
  const peer = (id: string, post: string): Json => ({ cid: `c-${id}`, kind: "post.deliver", by: "owner", args: { post, text: "done", ping: { id, from_post: "sess-a", from_label: "ibis", from_agent: "Codex", hop: 1, max_hops: PING_MAX_HOPS } } });
  for (let i = 0; i < PING_MAX_HOPS; i++) await gate.check(peer(`pg-${i}`, "p-target"));
  check(!!(await gate.check(peer("pg-over", "p-target"))), "two other threads still stop at the hop limit");
  await gate.check(say("g-again"));
  check((await gate.check(peer("pg-after", "p-target"))) === null, "which a message from the one on Admin resets, as their person's does");
  let woken = 0;
  for (let i = 0; i < ADMIN_WAKES + 5; i++) if ((await gate.check(peer(`up-${i}`, "p-chief"))) === null) woken++;
  check(woken === ADMIN_WAKES, `others wake one on Admin ${ADMIN_WAKES} times a day`, woken);
  await gate.check({ cid: "c-human", kind: "post.deliver", by: "owner", args: { post: "p-chief", text: "go on" } });
  check((await gate.check(peer("up-more", "p-chief"))) === null, "until its person writes to it");

  // What it waits for with ab_when, past what wakes any other thread.
  let hooks = 0;
  for (let i = 0; i < PING_MAX_HOPS + 3; i++) if ((await gate.check({ cid: `h-${i}`, kind: "post.deliver", by: "owner", args: { post: "p-chief", text: "ibis ended its turn", hook: { id: `wh-${i}` } } })) === null) hooks++;
  check(hooks === PING_MAX_HOPS + 3, "what it waits for wakes it each time", hooks);

  const start = (n: number, extra: Json = {}): Json => ({ cid: `s-${n}`, kind: "post.start", by: "owner", args: { lid: `run-${String(n).padStart(8, "0")}`, agent: "claude", prompt: `Task ${n}`, root: home, ...extra } });
  const starts = [];
  for (let i = 1; i <= 5; i++) starts.push((await gate.check(start(i, { started_from: "p-chief" })))?.error || null);
  check(starts.every((e) => e === null), "it starts as many threads as it takes, past the machine's hourly limit", JSON.stringify(starts));
  check((await gate.check(start(6))) === null && /new threads an hour/.test((await gate.check(start(7)))?.error || ""), "which holds for every other start, and doesn't count its");
  check(/no such thread/.test((await gate.check(start(8, { started_from: "p-other" })))?.error || ""), "a start that says a thread not on Admin made it is refused");
  const made = [(await gate.check(start(9, { started_from: "p-chief", admin: true })))?.error, (await gate.check(start(10, { routine: { id: "r-1", name: "Nightly" }, admin: true })))?.error];
  check(made.every((e) => /only its person/.test(e || "")), "and one on Admin that another thread or a routine makes", JSON.stringify(made));
  fs.rmSync(home, { recursive: true, force: true });

  const signed = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-admin-signed-"));
  fs.mkdirSync(path.join(signed, "cli"), { recursive: true });
  fs.writeFileSync(path.join(signed, "cli", "gate.json"), JSON.stringify({ owner: "owner", keys: [makePasskey(-7, "hub-key").record], origin: "https://hub.example", rp_id: "hub.example" }));
  const strict = createGate({ home: signed, hosted: () => true, adminOf: () => ({ label: "swallow" }) });
  check(/passkey/.test((await strict.check(say("g-signed")))?.error || ""), "a machine that takes only signed commands takes no message from one");
  check(/passkey/.test((await strict.check({ cid: "c-mode", kind: "post.mode", by: "owner", args: { post: "p-target", mode: "admin" } }))?.error || ""), "nor being put on Admin unsigned");
  fs.rmSync(signed, { recursive: true, force: true });
}

// ---------- Saved while Admin was called Global ----------
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-admin-saved-"));
  const open = () => createStore({ file: path.join(home, "agentbook.db"), filesDir: path.join(home, "files"), legacy: false });
  const was = open();
  for (const id of ["wide", "held", "plain"]) was.ingest({ t: "session.hello", proc: `p-${id}`, agent: "claude", session_id: id, cwd: home });
  was.ingest({ t: "launch.add", lid: "l-held", agent: "claude", root: home, prompt: "Run the group" });
  Object.assign(was.state.sessions.wide, { global: true });
  for (const x of [was.state.sessions.held, was.state.launches["l-held"]]) Object.assign(x, { global: true, global_in: true });
  was.close();
  const now = open();
  const { wide, held, plain } = now.state.sessions;
  const start = now.state.launches["l-held"];
  check(wide?.admin === true && !wide.admin_in && held?.admin === true && held.admin_in === true && start?.admin === true && start.admin_in === true, "a thread saved on Global is on Admin, over the same threads", JSON.stringify([wide, held, start]).slice(0, 600));
  check(!!plain && !plain.admin && ![wide, held, plain, start].some((x) => "global" in x || "global_in" in x), "no other is, and the old name is gone");
  now.close();
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- 2. The whole of it ----------
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-admin-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1 }));
const PORT = testPort(6900);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_CLONE_DIR: path.join(HOME, "clones"), AGENTBOOK_CHECKPOINT_MS: "200" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "CLAUDE_JOB_DIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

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
  const mode = (id: string, m: string | null) => owner.post(`/api/sessions/${id}/mode`, { mode: m });
  const thread = (id: string) => owner.get(`/api/sessions/${id}`);

  // Started from the page, so agentbook switches their modes; the hourly limit is 1, so the others say hello.
  const begin = async (id: string, proc: string, label: string, prompt: string) => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const r = await owner.post("/api/launch", { agent: "claude", root: project, prompt });
    await until(() => calls().some((c) => JSON.stringify(c.args).includes(prompt)));
    await req("POST", "/api/hello", { body: { proc, label, agent: "Claude", session_id: id, cwd: project } });
    return r;
  };
  const first = await begin("sess-chief", "p-chief", "swallow", "Look after my threads");
  // agentbook sees it's in the background, so it switches its mode.
  const inBackground = await until(async () => (await thread("sess-chief")).rt?.kind === "background");
  check(first.status < 300 && inBackground, "a thread starts in the background", JSON.stringify([first, (await thread("sess-chief")).rt]));
  await req("POST", "/api/hello", { body: { proc: "p-work", label: "ibis", agent: "Claude", session_id: "sess-work", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "p-solo", label: "barbet", agent: "Codex", session_id: "sess-solo", cwd: project } });
  const chief = agent("p-chief");
  const work = agent("p-work");

  // Off: nothing reaches past the thread, and only the person can change that.
  const no = await chief.post("/threads", {});
  check(no.status === 200 && /Threads this one started: 0 open/.test(no.text) && !/ibis|barbet/.test(no.text), "a thread that isn't on Admin lists only those it started", JSON.stringify(no));
  const notMine = await chief.post("/threads", { do: "stop", thread: "ibis" });
  check(notMine.status === 403 && /Only owner turns Admin on/.test(notMine.error), "and stops no other, hearing who turns Admin on", JSON.stringify(notMine));
  check(!!(await chief.post("/thread/ping", { to: "ibis", text: "hi" })).asked, "nor messages one its person didn't name without asking them");
  check((await chief.post("/archive", { thread: "ibis" })).status !== 200 && !(await thread("sess-work")).archived, "nor archives one it didn't start");
  const stranger = as((await req("POST", "/api/auth/test-person", { body: { username: "stranger" } })).cookie);
  check((await stranger.post("/api/sessions/sess-chief/mode", { mode: "admin" })).status >= 400 && !(await thread("sess-chief")).admin, "nobody else puts it on Admin");
  check((await stranger.post("/api/launch", { agent: "claude", root: project, prompt: "Another", mode: "admin" })).status >= 400, "nor starts one on it");

  // On.
  const on = await mode("sess-chief", "admin");
  const s1 = await thread("sess-chief");
  check(on.status === 200 && s1.admin === true && (s1.mode_pick || s1.mode) === "full", "its owner puts it on Admin, with Full access", JSON.stringify({ on, admin: s1.admin, mode: s1.mode, pick: s1.mode_pick }));
  const told = await chief.get("/context");
  check(/on Admin/.test(told.text || "") && /ab_threads/.test(told.text || "") && !/steer another thread on your own/.test(told.text || ""), "its context says what it may do", (told.text || "").slice(-900));
  check(!/on Admin: you run/.test((await work.get("/context")).text || ""), "and no other thread's does");

  // ab_threads: list.
  const list = await chief.post("/threads", {});
  check(list.status === 200 && /Claude ibis/.test(list.text) && /Codex barbet/.test(list.text) && !/swallow \(/.test(list.text), "it lists its person's other threads", JSON.stringify(list));
  check(/Agents you can start here: .*Claude/.test(list.text), "and the agents it can start");
  const asked = await work.post("/questions", { title: "Which database?", kind: "choice", options: ["Postgres", "SQLite"] });
  const needs = await chief.post("/threads", { show: "needs" });
  check(/Claude ibis/.test(needs.text) && /asks "Which database\?"/.test(needs.text) && !/barbet/.test(needs.text), "those that need its person, with what they ask", JSON.stringify([asked, needs]));
  check((await chief.post("/threads", { show: "sideways" })).status === 400 && (await chief.post("/threads", { do: "explode" })).status === 400, "what it doesn't do, it says");

  // Reading any, and waiting for any.
  const read = await chief.get("/thread?thread=barbet");
  check(read.status === 200 && /barbet/.test(read.text || JSON.stringify(read)), "it reads any of them", JSON.stringify(read).slice(0, 300));
  const waits = await chief.post("/thread/when", { threads: ["barbet"], until: "needs_you" });
  check(waits.status === 200 && Object.values((await thread("sess-chief")).when || {}).length === 1, "and waits for any", JSON.stringify(waits));

  // Messages: any thread, past the hop limit, under the machine's line.
  let sent = 0;
  for (let i = 0; i < PING_MAX_HOPS + 3; i++) if ((await chief.post("/thread/ping", { to: "ibis", text: `Step ${i}` })).status === 200) sent++;
  check(sent === PING_MAX_HOPS + 3, "it messages one as often as it takes", sent);
  const got = await heard(work);
  check(got.length === sent && got.every((m) => PING_HEAD.test(m.text) && /Claude swallow/.test(m.text) && /put on Admin/.test(m.text)), "each lands under a line that says who runs it", JSON.stringify(got[0]));
  const shown = (await thread("sess-work")).messages?.filter((m: Json) => m.via === "ping") || [];
  check(shown.length === sent && shown[0]?.ping?.from_label === "swallow", "and shows on that thread as its", JSON.stringify(shown[0]));
  const back = await work.post("/thread/ping", { to: "swallow", text: "Rebased, tests pass" });
  // Idle in the background, it's resumed with that, in the mode it was switched to.
  const woke = await until(() => calls().find((c) => JSON.stringify(c.args).includes("Rebased, tests pass")));
  const now = await until(async () => ((await thread("sess-chief")).mode === "full" ? thread("sess-chief") : null));
  check(back.status === 200 && woke?.args.includes("sess-chief") && now?.admin === true, "the thread answers it with ab_ping, which wakes it, in Full access", JSON.stringify([back, woke?.args, now?.mode]));
  check((await chief.post("/thread/ping", { to: "nobody-here", text: "hi" })).status === 404, "a name nothing has is refused");

  // Starting: with no hourly limit, never on Admin.
  check((await chief.post("/threads", { do: "start", prompt: "Take over", mode: "admin" })).status === 403, "it can't start one on Admin");
  check((await chief.post("/threads", { do: "start" })).status === 400 && /There: /.test((await chief.post("/threads", { do: "start", prompt: "x", agent: "Nobody" })).error || ""), "a start with no prompt, or an agent that isn't there, says so");
  check(/at most 12000/.test((await chief.post("/threads", { do: "start", prompt: "x".repeat(12001) })).error || ""), "nor one whose prompt would be cut");
  for (const [i, name] of ["kite", "heron"].entries()) {
    const id = `made-${name}`;
    const prompt = `Fix bug ${i}`;
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const going = chief.post("/threads", { do: "start", prompt, folder: project });
    const call = await until(() => calls().find((c) => JSON.stringify(c.args).includes(prompt)));
    await req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: id, cwd: project } });
    const made = await going;
    check(made.status === 200 && made.thread === id && made.text.includes(name), `it starts thread ${i + 1}, past the machine's limit of 1 an hour`, JSON.stringify(made));
    const words = JSON.stringify(call?.args || []);
    check(/"--permission-mode","auto"/.test(words) && /Claude swallow, in thread sess-chief, started this thread/.test(words), "on Auto, told who started it", words.slice(0, 900));
    const t = await thread(id);
    check(t.started_from === "sess-chief" && !t.admin, "it's a subthread of the one that started it, and not on Admin", JSON.stringify({ from: t.started_from, admin: t.admin }));
  }
  const mine = await chief.post("/threads", { show: "started" });
  check(/kite/.test(mine.text) && /heron/.test(mine.text) && !/ibis/.test(mine.text), "it lists those it started", mine.text);
  check((await agent("p-kite").post("/thread/ping", { to: "swallow", text: "Fixed" })).status === 200 && (await heard(chief)).some((m) => m.text.includes("Fixed")), "one it started reports back with no message first");
  const kites = await agent("p-kite").post("/threads", {});
  check(/started: 0 open/.test(kites.text) && !/swallow|heron|ibis/.test(kites.text) && (await agent("p-kite").post("/threads", { do: "stop", thread: "heron" })).status === 403, "and runs none of the others itself", JSON.stringify(kites));

  // Stop and archive.
  await req("POST", "/api/procs/p-kite/prompt", { body: { prompt: "go" } });
  const stop = await chief.post("/threads", { do: "stop", thread: "kite" });
  check(stop.status === 200 || /isn't|nothing|not working|idle/i.test(stop.error || ""), "it stops a thread's turn, or hears there's none", JSON.stringify(stop));
  check((await chief.post("/threads", { do: "stop", thread: "swallow" })).status !== 200, "not its own");
  const arch = await chief.post("/archive", { thread: "ibis" });
  check(arch.status === 200 && (await thread("sess-work")).archived, "it archives a thread it didn't start", JSON.stringify(arch));
  check(/ibis/.test((await chief.post("/threads", { show: "archived" })).text), "and lists the archived ones");

  // Off again: at once.
  const off = await mode("sess-chief", "auto");
  const s2 = await thread("sess-chief");
  check(off.status === 200 && !s2.admin && (s2.mode_pick || s2.mode) !== "full", "another mode takes it off Admin", JSON.stringify({ off, admin: s2.admin, mode: s2.mode, pick: s2.mode_pick }));
  const after = await chief.post("/threads", {});
  check(/kite/.test(after.text) && !/barbet/.test(after.text) && !!(await chief.post("/thread/ping", { to: "barbet", text: "hi" })).asked, "and its reach with it, but for those it started", JSON.stringify(after));
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
} finally {
  if (server) {
    const gone = new Promise((r) => server!.once("exit", r));
    server.kill("SIGTERM");
    await gone;
  }
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
