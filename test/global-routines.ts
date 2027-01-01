#!/usr/bin/env node
// Routines that aren't a page's: an agent routine you make yourself runs as you
// made it, each run a session started with its prompt, or a message to the thread it's for; a run doesn't start
// while the last one still works; one an agent writes to run itself is on with no OK, and runs at most hourly, while code
// that runs commands, and a change to one you made, wait for yours, however soon it's saved after one that needs none; a
// version whose test fails leaves the one before running; a code routine for a thread posts its line there. Page routines
// (test/page-routines.ts) are the same routines, for a page.
// Run: node test/global-routines.ts

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { nextAt, routineInput, runsPerDay, runsUnasked, scheduleFrom, scheduleText } from "../plugin/cli/routines.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import type { Routine, RoutineCode } from "../plugin/shared/types.ts";
import { idIn } from "./harness-ids.ts";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-global-routines-")));
const PORT = testPort(4900);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const CLAUDE_DIR = path.join(HOME, "claude");
fs.mkdirSync(CLAUDE_DIR);
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
fs.writeFileSync(path.join(CLAUDE_DIR, ".claude.json"), JSON.stringify({ projects: { [project]: { hasTrustDialogAccepted: true } } }));
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: CLAUDE_DIR, AGENTBOOK_CLONE_DIR: path.join(HOME, "clones"), AGENTBOOK_CHECKPOINT_MS: "200", AGENTBOOK_ROUTINES_TICK_MS: "250", AGENTBOOK_CLAUDE_ROUTINES: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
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
const as = (cookie: string) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const agent = (proc: string) => ({ get: (p: string) => req("GET", `/api/procs/${proc}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${proc}${p}`, { body }) });
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  return null;
}
const calls = () => {
  try {
    return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const starts = () => calls().filter((c) => c.args.includes("--bg") && !c.args.includes("--resume"));

let server;
async function start() {
  server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "pipe"] });
  server.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
async function stop() {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
}

// ---------- the parts that need no server ----------
{
  check(scheduleFrom("0 8 * * 1-5").kind === "cron" && scheduleText(scheduleFrom("0 8 * * 1-5")) === "weekdays at 08:00" && scheduleText(scheduleFrom({ cron: "30 9 * * 1" })) === "Mondays at 09:30", "a cron reads as a schedule, and in words");
  check(scheduleFrom("manual").kind === "manual" && scheduleText({ kind: "manual" }) === "when you run it" && scheduleFrom({ at: "2026-10-12T09:00" }).kind === "at", "a routine can run only when it's run, or once");
  check(Math.round(runsPerDay(scheduleFrom("0 8 * * 1-5")) * 7) === 5 && runsPerDay(scheduleFrom("30m")) === 48, "it knows about how many runs a day a schedule makes");
  // What an agent writes and runs with no OK: only what it could do without asking.
  const theirs = { id: "r", kind: "agent", live_v: 1, by: { agent: "claude", post: "p" } } as Routine;
  const v = (x: Partial<RoutineCode>) => ({ id: "r@2", routine: "r", v: 2, prompt: "x", ok: null, passed: null, ...x }) as RoutineCode;
  const alone = (r: Partial<Routine>, c: Partial<RoutineCode>, self = true, had: Partial<RoutineCode>[] = []) => runsUnasked({ routine_code: had.map(v) }, { ...theirs, ...r }, v(c), "claude", self);
  check(alone({}, {}) && !alone({}, {}, false), "an agent's prompt for itself runs with no OK, one another agent runs doesn't");
  check(!alone({ by: { user: "oscar" } }, {}) && !alone({ by: { agent: "codex", post: "q" } }, {}), "nor does its change to a routine you made, or another agent did");
  check(!alone({}, { v: 3 }, true, [{ passed: "kept" }]) && alone({ live_v: 3 }, { v: 4 }, true, [{ passed: "kept" }]), "nor one after a version you turned down, until you OK one since");
  const none = { tools: [], commands: [] };
  check(alone({ kind: "code" }, { reach: none }, false) && !alone({ kind: "code" }, { reach: { tools: [], commands: ["gh"] } }) && !alone({ kind: "code" }, { reach: { tools: ["a/b"], commands: [] } }), "code runs with no OK while it reaches nothing: no command, no tool");
  const checked = (commands: string[]) => ({ watch: { source: "check", query: "disk", check: { code: "x", reach: { tools: [], commands }, every: 60 } } });
  check(alone({}, checked([])) && !alone({}, checked(["df"])), "and so does a watcher's check");
  let threw = null;
  try {
    routineInput({ kind: "agent", name: "Triage", prompt: "x", schedule: "15m" }, null);
  } catch (e) {
    threw = e.message;
  }
  check(/at most hourly/.test(threw || "") && routineInput({ kind: "agent", name: "Triage", prompt: "x", schedule: "15m" }, null, { user: true }).schedule.everyMs === 900e3, "an agent routine an agent writes runs at most hourly; you can set it more often");
  const now = Date.now();
  // An agent routine as agentbook keeps one: on, OK'd, every hour, never run.
  const agentR: Routine = { id: "r-hourly", kind: "agent", page: null, name: "Triage", about: "", cant_keep: "", on: true, keeps: [], timeout: 600e3, live_v: 1, code_v: 1, schedule: { kind: "every", everyMs: 3600e3 }, agent: null, by: null, ok_at: new Date(now).toISOString(), created: new Date(now).toISOString(), updated: new Date(now).toISOString(), fails: 0, last: null, last_ok: null, memo: {} };
  const codeR: Routine = { ...agentR, kind: "code" };
  check(nextAt(agentR) >= now + 3600e3 - 1000 && nextAt(codeR) <= Date.now(), "an agent routine waits for its time once it's on; a code routine runs right away to fill its widgets");
  check(nextAt({ ...agentR, schedule: { kind: "manual" } }) === null && nextAt({ ...agentR, schedule: { kind: "at", at: new Date(now + 5000).toISOString() }, last: { at: new Date(now + 6000).toISOString(), ok: true, ms: 1000, error: null, version: null, v: 1, changed: [], why: "", lid: null, post: null, skipped: null } }) === null, "one that runs when it's run has no next run, nor one that ran once already");
}

// ---------- the server ----------
await start();
try {
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  const claude = agent("box-1");

  // You make an agent routine: it runs as you made it, without an OK.
  let r = await owner.post("/api/routines", { name: "Morning digest", prompt: "Summarize what my agents did yesterday.", agent: "claude", root: project, schedule: "0 8 * * 1-5" });
  const digest = r.id;
  check(r.status === 200 && r.kind === "agent" && r.live_v === 1 && r.on && r.when === "weekdays at 08:00" && r.runs_as === "claude" && r.next && r.links.length === 1 && r.links[0].kind === "agent" && !r.thread, "you make an agent routine by itself, and it's on, with its next run, and no OK to wait for");
  let st = await stateOf(owner.get);
  check(st.routines.some((x) => x.id === digest) && !st.questions.some((q) => q.routine?.rid === digest), "it's in the state for its owner, and nobody's asked");
  check([401, 403].includes((await req("GET", "/api/routines")).status), "someone signed out can't see the routines");

  // Run now: a session, with the routine's header and its prompt, in its folder, marked with the routine.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "dddddddd-0000-4000-8000-000000000001");
  r = await owner.post(`/api/routines/${digest}/run`);
  check(r.status === 200, "Run now starts it");
  const call = await until(() => starts().find((c) => c.args.some((a) => /Summarize what my agents did/.test(a))));
  const prompt = call?.args.find((a) => /Summarize/.test(a)) || "";
  check(call && call.cwd === project && /This is a run of the routine "Morning digest"/.test(prompt) && /pressed Run now/.test(prompt), "a run starts a session in its folder, told which routine it is and why it runs");
  check(/before giving up on something only they can fix/.test(prompt) && /wait_seconds: 300/.test(prompt) && /only once they skip it or the default applies/.test(prompt), "and to ask before giving up on what only its owner can fix (a sign-in), waiting for them, rather than writing the run off");
  let d = await until(async () => {
    const x = await owner.get(`/api/routines/${digest}`);
    return x.runs?.[0]?.lid && x;
  });
  const lid = d?.runs[0].lid;
  check(d && d.runs[0].ok && d.runs[0].why === "now" && (await stateOf(owner.get)).launches.find((l) => l.id === lid)?.routine?.id === digest, "the run is its launch, marked with the routine");
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "kite", agent: "Claude", session_id: "dddddddd-0000-4000-8000-000000000001", cwd: project, launch: lid } });
  await req("POST", "/api/procs/box-2/status", { body: { state: "working" } });
  d = await owner.get(`/api/routines/${digest}`);
  st = await stateOf(owner.get);
  const dPost = d.runs[0].post;
  check(dPost && st.sessions.find((s) => s.id === dPost)?.routine?.name === "Morning digest", "once its session registers, the run links to its thread, and the thread says which routine it's from");
  r = await owner.post(`/api/routines/${digest}/run`);
  check(r.status === 409 && /still working/.test(r.error), "it won't start again while its last run is still working");

  // A thread on it, from its page (routine-threads.ts): its agent is told which routine, how it stands and that
  // ab_routine_write changes it, and the routine's page lists the thread.
  r = await owner.post("/api/launch", { prompt: "Make it skip Mondays", agent: "claude", root: project, on_my_routine: digest });
  const onIt = await until(() => starts().find((c) => c.args.some((a) => /Make it skip Mondays/.test(a))));
  const told = onIt?.args.find((a) => /Make it skip Mondays/.test(a)) || "";
  check(r.status === 200 && told.includes(`This thread is on agentbook's routine "Morning digest" (id ${digest}): an agent routine run by claude, weekdays at 08:00; on.`) && told.includes("- What it asks:\n  > Summarize what my agents did yesterday.") && told.includes(`ab_routine_write with routine "${digest}" changes it`) && /- Its last runs:\n  - \S+: ok/.test(told), "a thread on one of agentbook's routines tells its agent which one, how it stands and its last runs, and that ab_routine_write changes it");
  d = await owner.get(`/api/routines/${digest}`);
  check(d.threads?.length === 1 && d.threads[0].lid === r.lid && d.threads[0].agent === "claude", "and the routine's page lists the thread");
  check((await owner.post("/api/launch", { prompt: "Hm", agent: "claude", root: project, on_my_routine: "no-such-routine" })).status === 404, "not on a routine that isn't there");

  // On its schedule, a run whose last one still works is skipped, and says why.
  r = await owner.post("/api/routines", { name: "Check once", prompt: "Look at the build.", agent: "claude", root: project, schedule: { at: new Date(Date.now() + 1500).toISOString() } });
  const once = r.id;
  fs.writeFileSync(path.join(FAKE, "next.txt"), "eeeeeeee-0000-4000-8000-000000000001");
  r = await owner.post(`/api/routines/${once}/run`);
  const onceLid = (await until(async () => (await owner.get(`/api/routines/${once}`)).runs?.[0]?.lid)) || null;
  await req("POST", "/api/hello", { body: { proc: "box-3", label: "wren", agent: "Claude", session_id: "eeeeeeee-0000-4000-8000-000000000001", cwd: project, launch: onceLid } });
  await req("POST", "/api/procs/box-3/status", { body: { state: "working" } });
  d = await until(async () => {
    const x = await owner.get(`/api/routines/${once}`);
    return x.runs?.length >= 2 && x;
  });
  check(d && d.runs[0].skipped === "its last run was still working" && d.runs[0].why === "schedule" && d.next === null, "a scheduled run is skipped while the last one works, and a routine that runs once has nothing next");

  // For a thread: a run is a message to it, from the routine.
  r = await owner.post("/api/routines", { name: "Deploy check", prompt: "Is the deploy done? Say so in the thread.", thread: "sess-a", schedule: "manual" });
  const deploy = r.id;
  check(r.status === 200 && r.thread === "sess-a" && r.links.some((l) => l.kind === "thread" && l.id === "sess-a") && r.next === null, "a routine's runs can continue a thread, which it's linked to");
  r = await owner.post(`/api/routines/${deploy}/run`);
  const msg = await until(async () => (await owner.get("/api/sessions/sess-a")).messages?.find((m) => m.routine?.id === deploy));
  check(msg && /Is the deploy done/.test(msg.text) && msg.from === "human", "a thread routine's run is a message to the thread, marked with it");
  const pending = await req("GET", "/api/procs/box-1/events");
  check(JSON.stringify(pending).includes("Is the deploy done"), "and it reaches the session, as what you write does");
  await owner.post("/api/sessions/sess-a/flag", { archived: true });
  r = await owner.post(`/api/routines/${deploy}/run`);
  const again = await until(async () => {
    const s = await owner.get("/api/sessions/sess-a");
    return s.messages?.filter((m) => m.routine?.id === deploy).length >= 2 && s;
  });
  check(r.status === 200 && again?.archived, "a run on a thread you archived leaves it archived: you didn't write it");
  await owner.post("/api/sessions/sess-a/flag", { archived: false });

  // You change it: the new prompt runs, again without an OK.
  r = await owner.post(`/api/routines/${deploy}`, { prompt: "Is the deploy done? Check CI too." });
  d = await owner.get(`/api/routines/${deploy}`);
  check(r.status === 200 && d.live_v === 2 && d.prompt === "Is the deploy done? Check CI too." && d.versions[0].diff.added >= 1, "you change its prompt, and v2 runs, with the diff kept");

  // An agent changes yours: it waits for your OK, asked on its thread, and yours keeps running.
  r = await claude.post("/routines", { routine: deploy, prompt: "Is the deploy done? Fix what broke." });
  st = await stateOf(owner.get);
  let q = st.questions.find((x) => x.routine?.rid === deploy && !x.answered);
  check(r.status === 200 && r.waiting === 3 && r.live_v === 2 && q?.post === "sess-a" && /Fix what broke/.test(q.preview), "an agent's change to a routine you made waits for your OK");
  await owner.post(`/api/questions/${q?.id}/answer`, { value: "Keep v2" });

  // An agent writes one it runs itself: it's on, with nothing to OK.
  r = await claude.post("/routines", { kind: "agent", name: "Nightly triage", prompt: "Triage new issues.", schedule: "30m" });
  check(r.status === 400 && /at most hourly/.test(r.error), "an agent can't make an agent routine that runs more than hourly");
  r = await claude.post("/routines", { kind: "agent", name: "Nightly triage", prompt: "Triage new issues.", schedule: "0 22 * * *", test: true });
  check(r.status === 200 && /This is a run of the routine "Nightly triage"/.test(r.test.prompt) && r.test.when === "daily at 22:00" && !(await stateOf(owner.get)).routines.some((x) => x.name === "Nightly triage"), "a test of an agent routine shows the prompt as it would be sent, and saves nothing");
  r = await claude.post("/routines", { kind: "agent", name: "Nightly triage", prompt: "Triage new issues.", schedule: "0 22 * * *", summary: "Triage every night" });
  const triage = r.id;
  st = await stateOf(owner.get);
  check(r.status === 200 && r.waiting === null && r.live_v === 1 && r.unasked && r.runs_as === "Claude" && !st.questions.some((x) => x.routine?.rid === triage), "a routine an agent writes to run itself is on, with no OK to give");
  const said = (await owner.get("/api/sessions/sess-a")).updates?.find((u) => /Nightly triage/.test(u.text));
  check(said?.text === "Turned on “Nightly triage”: daily at 22:00." && said.link?.includes(triage), `its thread says what it turned on and when it runs (${said?.text})`);
  d = await owner.get(`/api/routines/${triage}`);
  check(d.live_v === 1 && !d.runs.length && d.next && Date.parse(d.next) > Date.now() && d.versions[0].ok?.unasked && d.versions[0].ok.by?.agent && !d.versions[0].ok.by.user, "and it waits for its time, its version on as the agent's, not as one you OK'd");
  r = await claude.post("/routines", { routine: triage, prompt: "Triage new issues and label them." });
  check(r.status === 200 && r.waiting === null && r.live_v === 2, "so is a change it makes to it");
  const mine = await claude.get("/routines");
  check(mine.routines.some((x) => x.id === triage) && mine.routines.some((x) => x.id === deploy), "ab_routine_read lists the routines it wrote, and its thread's");

  // The same, as an agent calls it: ab_routine_write and ab_routine_read on agentbook's MCP server.
  const tool = async (name: string, args: object) => {
    const r = await fetch(`${URL}/api/mcp?proc=box-1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    const j: Json = await r.json();
    return { text: j.result?.content?.[0]?.text || j.error?.message || "", error: !!j.result?.isError };
  };
  let t = await tool("ab_routine_write", { kind: "agent", name: "Weekly recap", prompt: "Recap the week's merged PRs.", schedule: "0 17 * * 5", test: true });
  check(/Test \(nothing saved\)/.test(t.text) && /Fridays at 17:00/.test(t.text) && /Recap the week's merged PRs/.test(t.text), "ab_routine_write tests an agent routine without a page, showing what each run gets");
  t = await tool("ab_routine_write", { kind: "agent", name: "Weekly recap", prompt: "Recap the week's merged PRs.", schedule: "0 17 * * 5", thread: "this" });
  check(!t.error && /Saved "Weekly recap" \(routine "[0-9a-f-]{36}"\) for its thread, Fridays at 17:00\. It's on: v1 runs from now on, with no OK to wait for/.test(t.text), "ab_routine_write saves one for its own thread, and says it's on");
  // One that runs a command asks, and once turned down, so does what's written after it.
  const merged = 'export default async (ctx) => ({ summary: (await ctx.sh("echo", ["3 merged"])).stdout })';
  t = await tool("ab_routine_write", { name: "Merged PRs", thread: "this", schedule: "0 17 * * 5", code: merged, reach: { commands: ["echo"] } });
  check(!t.error && /v1 waits for the person's OK/.test(t.text), "code that runs a command waits for your OK");
  const recap = idIn(t.text);
  st = await stateOf(owner.get);
  q = st.questions.find((x) => x.routine?.rid === recap && !x.answered);
  check(q && q.post === "sess-a" && /^Run “Merged PRs”.* Fridays at 17:00\?$/.test(q.title) && q.preview === merged && /runs echo/.test(q.detail), `the OK is on its thread, with the code and what it runs (${q?.title})`);
  await owner.post(`/api/questions/${q?.id}/answer`, { value: "Not now" });
  t = await tool("ab_routine_write", { routine: recap, code: 'export default async () => ({ summary: "nothing" })', reach: { commands: [] } });
  check(!t.error && /v2 waits for the person's OK/.test(t.text), "one you turned down isn't turned on by writing it again, whatever it reaches");
  t = await tool("ab_routine_read", {});
  check(t.text.includes(recap) && t.text.includes(triage), "ab_routine_read without a page lists the agent's routines");
  t = await tool("ab_routine_read", { routine: recap });
  check(/"summary": "nothing"|summary: \\"nothing\\"/.test(t.text) && /"waiting"/.test(t.text), "and one routine, with its code and the version waiting");

  // A code routine for the agent's own thread: its line goes there.
  r = await claude.post("/routines", { name: "Ping", thread: "this", schedule: "1m", code: 'export default async () => ({ widgets: [{ id: "x", data: {} }] })', test: true });
  check(r.status === 200 && !r.test.ok && /isn't for a dashboard/.test(r.test.error), "a code routine that isn't for a page writes no widgets");
  r = await claude.post("/routines", { name: "Ping", thread: "this", schedule: "1m", code: 'export default async () => ({ summary: "pong" })' });
  const ping = r.id;
  check(r.status === 200 && r.waiting === null && r.live_v === 1 && r.thread === "sess-a", "an agent makes a code routine for its own thread that reaches nothing, which is on with no OK");
  const line = await until(async () => (await owner.get("/api/sessions/sess-a")).updates?.find((u) => /↻ Ping: pong/.test(u.text)));
  check(!!line, "it runs, and its line shows on the thread");
  t = await tool("ab_routine_write", { routine: ping, code: 'export default async () => ({ summary: "pong 2" })', summary: "Says pong 2" });
  check(!t.error && /^Saved "Ping"/.test(t.text) && /It's on: v2 runs from now on, with no OK to wait for\. Its test run worked: .* It said: pong 2/.test(t.text) && !/nothing saved/.test(t.text), "ab_routine_write saving new code says it saved it, with how its test went, not that nothing was saved");

  // Saved again while the save before is still tested: each save turns on or asks about its own version, so one that
  // runs a command waits for your OK however quickly it follows a harmless one.
  const slowly = 'export default async () => { await new Promise((r) => setTimeout(r, 2500)); return { summary: "slow" }; }';
  const first = claude.post("/routines", { routine: ping, code: slowly });
  await until(async () => (await owner.get(`/api/routines/${ping}`)).code_v === 3);
  const listing = 'export default async (ctx) => ({ summary: (await ctx.sh("ls", ["/"])).stdout })';
  r = await claude.post("/routines", { routine: ping, code: listing, reach: { commands: ["ls"] } });
  check(r.status === 200 && r.waiting === 4 && r.live_v === 2, `a version that runs a command waits for your OK, saved while a harmless one is tested (${JSON.stringify({ waiting: r.waiting, live: r.live_v })})`);
  r = await first;
  d = await owner.get(`/api/routines/${ping}`);
  st = await stateOf(owner.get);
  q = st.questions.find((x) => x.routine?.rid === ping && !x.answered);
  check(r.status === 200 && !r.unasked && r.out === "newer" && d.live_v === 2 && d.waiting?.v === 4 && !d.versions.find((x) => x.v === 4).ok, `and it still does once the harmless one's test is done (${JSON.stringify({ live: d.live_v, waiting: d.waiting, unasked: r.unasked })})`);
  check(q?.routine.v === 4, "with its question still open");
  await owner.post(`/api/questions/${q?.id}/answer`, { value: "Keep v2" });

  // A version that fails its test doesn't take the place of the one that runs.
  const gate = path.join(HOME, "gate");
  fs.writeFileSync(gate, "shut");
  const site = http.createServer((_, res) => res.end(fs.readFileSync(gate, "utf8")));
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  r = await claude.post("/routines", { name: "Pong", thread: "this", schedule: "1h", code: 'export default async () => ({ summary: "works" })' });
  const pong = r.id;
  const opens = `export default async () => { const t = await (await fetch(${JSON.stringify(at)})).text(); if (t !== "open") throw new Error("it is " + t); return { summary: t }; }`;
  t = await tool("ab_routine_write", { routine: pong, code: opens });
  d = await owner.get(`/api/routines/${pong}`);
  st = await stateOf(owner.get);
  check(!t.error && /v2 isn't on: v1 keeps running\. Its test run failed after .*it is shut/s.test(t.text), `an agent hears that its new version failed its test, and that the one before keeps running (${t.text})`);
  check(d.live_v === 1 && !d.waiting && d.versions[0].passed === "failed" && !st.questions.some((x) => x.routine?.rid === pong && !x.answered), "which it does, with nothing for you to OK");
  fs.writeFileSync(gate, "open");
  r = await claude.post("/routines", { routine: pong, code: opens });
  d = await owner.get(`/api/routines/${pong}`);
  check(r.unasked && r.code_v === 2 && d.live_v === 2 && !d.versions[0].passed, `written again as it was once it works, it's tested again and on (${JSON.stringify({ unasked: r.unasked, live: d.live_v })})`);
  site.close();
  await owner.post(`/api/routines/${pong}/remove`);

  // For a page: a run starts from the page.
  const made = await claude.post("/pages", { title: "Inbox", widgets: [{ id: "n", type: "note", title: "Note", data: { text: "-" } }] });
  const other = await claude.post("/pages", { title: "Inbox archive", widgets: [{ id: "n", type: "note", title: "Note", data: { text: "-" } }] });
  r = await owner.post("/api/routines", { name: "Inbox notes", prompt: "Update the note with what's new.", links: [{ kind: "page", id: made.id }, { kind: "page", id: other.id }, { kind: "thread", id: "sess-a" }], schedule: "manual" });
  const inbox = r.id;
  check(r.status === 200 && r.links.filter((l) => l.kind === "page").length === 2 && r.links.some((l) => l.kind === "thread" && l.id === "sess-a") && !r.thread, "a routine links to several pages and threads at once, and still runs in a new thread");
  await owner.post(`/api/routines/${inbox}/run`);
  const pl = await until(async () => {
    const id = (await owner.get(`/api/routines/${inbox}`)).runs?.[0]?.lid;
    return id && (await stateOf(owner.get)).launches.find((l) => l.id === id);
  });
  check(pl && pl.page === made.id && /linked to the artifacts "Inbox" \([0-9a-f-]{36}\), "Inbox archive"/.test(pl.prompt) && /linked to the thread/.test(pl.prompt), "its run starts from its first page, told about every page and thread it's linked to");
  check((await owner.get(`/api/pages/${made.id}/routines`)).routines.some((x) => x.id === inbox) && (await owner.get(`/api/pages/${other.id}/routines`)).routines.some((x) => x.id === inbox), "and it's on each page's Routines tab");
  r = await owner.post(`/api/routines/${inbox}`, { links: [{ kind: "page", id: made.id }] });
  check(r.status === 200 && r.links.filter((l) => l.kind !== "agent").length === 1, "you change what it's linked to");

  // For a doc: its run is told which, and to keep it by its instructions.
  const doc = (await owner.post("/api/notes", { title: "Price list", text: "Coffee: $3" })).id;
  r = await owner.post("/api/routines", { name: "Keep the prices", prompt: "Bring the doc up to date.", links: [{ kind: "note", id: doc }], schedule: "manual" });
  const keeps = r.id;
  check(r.status === 200 && r.links.some((l) => l.kind === "note" && l.id === doc), "a routine can be for a doc");
  await owner.post(`/api/routines/${keeps}/run`);
  const about = (await until(() => starts().flatMap((c) => c.args as string[]).find((a) => a.endsWith("Bring the doc up to date.")))) || "";
  check(about.includes(`It keeps the doc "Price list" (${doc}): read it with ab_note_read`) && /ab_note_suggest/.test(about), `its run is told which doc, and how to change it (${about.slice(0, 600)})`);
  await owner.post(`/api/routines/${keeps}/remove`);

  // Archiving a page archives the routines it holds, and unarchiving one brings them back. One still linked to a
  // page that isn't archived goes on.
  r = await owner.post("/api/routines", { name: "Both inboxes", prompt: "Tidy both.", links: [{ kind: "page", id: made.id }, { kind: "page", id: other.id }], schedule: "manual" });
  const both = r.id;
  r = await owner.post(`/api/pages/${other.id}/archive`, { archived: true });
  check(r.status === 200 && r.routines === 0 && !(await owner.get(`/api/routines/${both}`)).archived, "archiving a page leaves a routine that has another page to run for");
  r = await owner.post(`/api/pages/${made.id}/archive`, { archived: true });
  d = await owner.get(`/api/routines/${inbox}`);
  check(r.routines === 2 && d.archived?.page === made.id && d.archived.by?.user === "oscar" && d.next === null && (await owner.get(`/api/routines/${both}`)).archived?.page === made.id, "archiving the last of a routine's pages archives the routine with it");
  check((await owner.post(`/api/routines/${inbox}/run`)).status === 409, "and it doesn't run");
  r = await owner.post(`/api/routines/${inbox}/restore`);
  check(r.status === 409 && /"Inbox" is archived, and so are its routines: unarchive the page first/.test(r.error), "nor comes back on its own while its page is archived");
  r = await owner.post(`/api/pages/${other.id}/archive`, { archived: false });
  check(r.routines === 1 && !(await owner.get(`/api/routines/${both}`)).archived && (await owner.get(`/api/routines/${inbox}`)).archived, "unarchiving a page brings back a routine archived with a page that it runs for again");
  r = await owner.post(`/api/pages/${made.id}/archive`, { archived: false });
  d = await owner.get(`/api/routines/${inbox}`);
  check(r.routines === 1 && !d.archived && d.on, "and unarchiving its own page brings back the rest, as they were");
  await owner.post(`/api/routines/${both}/remove`);

  // A prompt as long as a routine's can be still runs, its header and all; a longer one is refused, not cut.
  const long = `Refresh the numbers. ${"Read every source again. ".repeat(400)}`.slice(0, 7991) + " THE END.";
  r = await owner.post("/api/routines", { name: "Long refresh", prompt: long + "x", links: [{ kind: "page", id: made.id }], schedule: "manual" });
  check(r.status === 400 && /8,001 characters, over the 8,000/.test(r.error), "a routine's prompt over 8,000 characters is refused, saying how long it is");
  r = await owner.post("/api/routines", { name: "Long refresh", prompt: long, links: [{ kind: "page", id: made.id }], schedule: "manual" });
  const longId = r.id;
  check(r.status === 200 && (await owner.get(`/api/routines/${longId}`)).prompt === long, "one of 8,000 is kept whole");
  await owner.post(`/api/routines/${longId}/run`);
  const longCall = await until(() => starts().find((c) => c.args.some((a) => a.endsWith("THE END."))));
  // The machine has started it before the server has written the run down.
  d = await until(async () => {
    const x = await owner.get(`/api/routines/${longId}`);
    return x.runs?.length && x;
  });
  check(longCall && longCall.args.some((a) => /This is a run of the routine "Long refresh"/.test(a)) && d?.runs[0].ok, "and it runs, with the routine's header before it");
  await owner.post(`/api/routines/${longId}/remove`);

  // Off, on, removed; and they all survive a restart.
  await owner.post(`/api/routines/${digest}/on`, { on: false });
  check((await owner.get(`/api/routines/${digest}`)).next === null, "switched off, it has no next run");
  await sleep(400);
  await stop();
  await start();
  d = await owner.get(`/api/routines/${triage}`);
  st = await stateOf(owner.get);
  check(d.live_v === 2 && st.routines.filter((x) => !x.archived).length === 8 && st.routines.find((x) => x.id === longId)?.archived && st.routines.find((x) => x.id === digest)?.on === false, "routines and their runs survive a restart, an archived one too");
  await owner.post(`/api/routines/${deploy}/remove`);
  d = await owner.get(`/api/routines/${deploy}`);
  st = await stateOf(owner.get);
  check(d.status === 200 && d.archived?.by?.user === "oscar" && d.next === null && !(await owner.get("/api/pages/" + made.id + "/routines")).routines.some((x) => x.id === deploy) && !(await claude.get("/routines")).routines.some((x) => x.id === deploy) && st.routines.find((x) => x.id === deploy)?.archived, "its owner removes one: it's archived, out of the lists but kept, with no next run");
  r = await owner.post(`/api/routines/${deploy}/run`);
  check(r.status === 409 && /archived\. Restore the flow first/.test(r.error), "an archived one doesn't run");
  const runsBefore = d.runs.length;
  r = await owner.post(`/api/routines/${deploy}/restore`);
  d = await owner.get(`/api/routines/${deploy}`);
  check(r.status === 200 && !d.archived && d.live_v === 2 && d.runs.length === runsBefore && d.prompt === "Is the deploy done? Check CI too.", "Restore puts it back as it was: its version and its runs");
  r = await owner.post(`/api/routines/${deploy}/restore`);
  check(r.status === 409 && /isn't archived/.test(r.error), "and one that isn't archived has nothing to restore");
  await owner.post(`/api/routines/${deploy}/remove`);

  // An agent removes a routine it wrote when you ask (ab_routine_write with remove), not one someone else wrote.
  t = await tool("ab_routine_write", { routine: digest, remove: true });
  check(t.error && /"Morning digest" isn't one you wrote \(@oscar made it\), so you can't remove it\. oscar does, on agentbook: .*#\/routines\/[0-9a-f-]{36}, under "Remove it"/.test(t.text) && (await owner.get(`/api/routines/${digest}`)).status === 200, "an agent can't remove a routine you made, and says where you do");
  t = await tool("ab_routine_write", { remove: true });
  check(t.error && /Say which routine to remove/.test(t.text), "it has to say which routine");
  st = await stateOf(owner.get);
  const recapQ = st.questions.find((x) => x.routine?.rid === recap && !x.answered);
  t = await tool("ab_routine_write", { routine: recap, remove: true });
  st = await stateOf(owner.get);
  d = await owner.get(`/api/routines/${recap}`);
  check(!t.error && /^Removed "Merged PRs" \(routine "[0-9a-f-]{36}"\): it's archived/.test(t.text) && /restore: true/.test(t.text) && d.status === 200 && d.archived?.by?.agent && !(await tool("ab_routine_read", {})).text.includes(recap), "it removes one it wrote: archived, and out of its list");
  check(recapQ && st.questions.find((x) => x.id === recapQ.id)?.answered, "and the OK it still asked for is answered");
  t = await tool("ab_routine_write", { routine: recap, code: "x" });
  check(t.error && /is archived\. Put it back first/.test(t.text), "an archived one isn't changed");
  t = await tool("ab_routine_write", { routine: recap, restore: true });
  d = await owner.get(`/api/routines/${recap}`);
  check(!t.error && /^Restored "Merged PRs" \(routine "[0-9a-f-]{36}"\), as it was: Fridays at 17:00/.test(t.text) && d.status === 200 && !d.archived && d.waiting?.v === 2, "it restores one it wrote when you ask, as it was, its version still waiting for an OK");
  r = await claude.post(`/pages/${made.id}/routines`, { name: "Inbox count", keeps: ["n"], schedule: "manual", code: 'export default async () => ({ widgets: [{ id: "n", data: { text: "3 new" } }] })' });
  const count = r.id;
  r = await claude.post(`/pages/${other.id}/routines`, { routine: count, remove: true });
  check(r.status === 404 && (await owner.get(`/api/routines/${count}`)).status === 200, "a page's routine isn't removed through another page");
  t = await tool("ab_routine_write", { page: made.id, routine: count, remove: true });
  check(!t.error && /^Removed "Inbox count" \(routine "[0-9a-f-]{36}"\) from "[0-9a-f-]{36}"/.test(t.text) && /The widgets it kept \(n\) stay as they are/.test(t.text) && (await owner.get(`/api/pages/${made.id}`)).widgets?.some((w) => w.id === "n"), "a page's code routine it wrote goes, and its widgets stay");
  r = await claude.post(`/pages/${made.id}/routines`, { name: "Inbox count 2", keeps: ["n"], schedule: "manual", code: 'export default async () => ({ widgets: [{ id: "n", data: { text: "4 new" } }] })' });
  check(r.status === 200, "another routine can keep its widget once it's archived");
  r = await owner.post(`/api/routines/${count}/restore`);
  check(r.status === 409 && /"Inbox count 2" keeps n now/.test(r.error), "and then it can't come back while that one keeps it");
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "heron", agent: "Codex", session_id: "sess-b", cwd: project } });
  r = await agent("box-2").post("/routines", { kind: "agent", name: "Codex digest", prompt: "Summarize the day.", schedule: "0 18 * * *" });
  const theirs = r.id;
  r = await claude.post("/routines", { routine: theirs, remove: true });
  check(r.status === 404 && (await owner.get(`/api/routines/${theirs}`)).status === 200, "nor another agent's, which it doesn't see");

  const draft = { name: "Confirm the total", start: "first", steps: [
    { id: "first", name: "Count", harness: "code", script: { code: "export default async function () {return {summary:'Counted',output:1}}", reach: { commands: [], tools: [] } }, to: [{ stage: "review" }] },
    { id: "review", name: "Confirm", harness: "approval", approval: true, prompt: "Publish?", to: [{ stage: "finish" }] },
    { id: "finish", name: "Finish", harness: "code", script: { code: "export default async ctx => ({summary: String(ctx.input)})", reach: { commands: [], tools: [] } }, to: [{ stage: "end" }] },
  ] };
  const tryFlow = await claude.post("/flows", { draft, test: true });
  check(tryFlow.valid && !tryFlow.saved && !(await claude.get("/flows")).flows?.some((f) => f.name === draft.name), "ab_flow_write validates without executing a draft or saving a version" + (tryFlow.error || ""));
  const proposed = await claude.post("/flows", { draft });
  const flow = proposed.flow;
  const address = `/api/routines/${flow}`;
  const read = () => claude.get(`/flows?flow=rt:${flow}`);
  const firstDraft = await read();
  check(proposed.waiting === 1 && proposed.live === 0 && firstDraft.draft?.steps[1].approval && firstDraft.runs.length === 0, "a new graph proposal waits for owner approval with every step intact" + (proposed.error || ""));
  check((await agent("box-2").get(`/flows?flow=${flow}`)).status === 404 && (await agent("box-2").post("/flows", { flow, draft, base: firstDraft.base })).status === 404, "another agent cannot inspect or change the proposal");
  check((await claude.post("/routines", { routine: flow, code: "export default function (){}" })).status === 409, "a partial edit cannot replace a graph");
  r = await owner.post(address + "/ok", { v: 1, use: true });
  check(r.live_v === 1 && (await read()).base?.generation === 1, "approval validates the proposed version on the target and activates once" + (r.error || ""));
  const active = await read();
  const edit = { flow, base: active.base, draft: { ...draft, steps: [{ ...draft.steps[0], script: { ...draft.steps[0].script, reach: { tools: [], commands: ["git"] } } }, ...draft.steps.slice(1)] } };
  check((await claude.post("/flows", { ...edit, base: firstDraft.base })).status === 409, "a stale base cannot overwrite an owner decision");
  const wider = await claude.post("/flows", edit);
  const waiting = await read();
  const { change } = await owner.get(address);
  check(change?.access?.length === 1 && change.access[0].id === "first" && change.access[0].commands.join() === "git" &&
    change.added.join() === "git", "the proposal names the step and the new command above approval");
  check(wider.waiting === 2 && wider.live === 1 && waiting.base?.generation === 1 && !waiting.draft?.steps[0].script.reach.commands.length && waiting.proposed?.steps[0].script.reach.commands[0] === "git", "proposed wider grants stay separate from the running version" + (wider.error || ""));
  await owner.post(address + "/ok", { v: 2, use: false });
  check((await read()).base?.live === 1 && (await owner.post(address + "/ok", { v: 2, use: true })).status === 409, "rejection leaves v1 active and cannot be replayed");
  const bypass = { ...draft, steps: [{ ...draft.steps[0], to: [{ stage: "finish" }] }, draft.steps[2]] };
  const removed = await claude.post("/flows", { flow, base: (await read()).base, draft: bypass });
  const warning = (await owner.get(address)).change?.access;
  check(removed.waiting === 3 && warning?.some((x) => x.name === "Confirm" && x.changes.includes("Approval removed")),
    "removing a human decision shows the name of the missing approval above the buttons");
  await owner.post(address + "/ok", { v: 3, use: false });
  await owner.post(address + "/run");
  const result = await until(async () => (await owner.get(address)).runs?.[0]?.post);
  const session = result && await until(async () => (await owner.get("/api/sessions/" + result)).pipeline?.status === "waiting");
  check(session, "a Code-only chain reaches approval without sharing the home folder or starting an agent");

  const machine = (await owner.get("/api/pipelines?flows")).machines[0].machine;
  const nudge = { flows: true, target: machine, name: "Nudge", schedule: "1h", kind: "agent", prompt: "Review the log.", thread: "sess-b" };
  const continued = await owner.post("/api/flow-review", nudge);
  check(continued.status === 200 && /codex/i.test(continued.thread?.agent) && !!continued.thread?.title && !!continued.thread?.access &&
    !JSON.stringify(continued.access).includes("claude"), "a continuing schedule names the thread, actual agent and access" + (continued.error || ""));

  // No workspace, no previous grant: declining the only version leaves nothing authorized.
  const declined = await claude.post("/flows", { draft: { ...edit.draft, name: "Count again" } });
  const declinedPath = "/api/routines/" + declined.flow;
  check((await owner.post(declinedPath + "/ok", { v: 1, use: false })).status === 200, "decline the only proposed version");
  const rejected = await owner.get(declinedPath);
  const reapply = { flows: true, name: "Count again", schedule: "manual",
    base: { v: rejected.code_v, live: rejected.live_v, generation: rejected.generation || 0, revision: rejected.revision },
    flow: { machine, workspace: "", draft: edit.draft } };
  const preview = await owner.post("/api/flow-review?id=" + declined.flow, reapply);
  check(preview.status === 200 && preview.access?.[0]?.commands?.includes("git") &&
    !(await owner.get(declinedPath)).live_v, "a declined command is new access, even on a plain machine" + (preview.error || ""));
  const accepted = await owner.post(declinedPath, reapply);
  check(accepted.live_v === 2 && !accepted.last && !accepted.next, "applying a workspace-free graph issues a fresh accepted version without a start" + (accepted.error || ""));

  // One deleted before removing archived (an old log's routine.remove) comes back archived on the next start,
  // rebuilt from the log with its versions, runs and memo.
  r = await owner.post("/api/routines", { name: "Old digest", prompt: "Digest.", schedule: "manual" });
  const old = r.id;
  await owner.post(`/api/routines/${old}/run`);
  await until(async () => (await owner.get(`/api/routines/${old}`)).runs?.length);
  await stop();
  {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path.join(HOME, "storage.db"));
    const seq = (db.prepare("select max(seq) as n from events where scope = 'server'").get() as { n: number }).n + 1;
    const at = new Date().toISOString();
    db.prepare("insert into events (scope, seq, at, op) values ('server', ?, ?, ?)").run(seq, at, JSON.stringify({ t: "routine.remove", rid: old, seq, at }));
    db.close();
  }
  await start();
  await sleep(300);
  d = await owner.get(`/api/routines/${old}`);
  check(d.status === 200 && d.archived && !d.archived.by && d.live_v === 1 && d.runs.length === 1 && d.prompt === "Digest.", "a routine deleted before archiving existed comes back archived, rebuilt from the log");
  r = await owner.post(`/api/routines/${old}/restore`);
  check(r.status === 200 && !(await owner.get(`/api/routines/${old}`)).archived, "and it restores");
} finally {
  await stop().catch(() => {});
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
