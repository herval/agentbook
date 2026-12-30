#!/usr/bin/env node
// A goal whose thread another agent takes over (plugin/cli/goals.ts with fallbacks.ts): it goes with the thread, as old as
// it was and whoever set it, and what becomes of it there the thread's own bar shows. Switched back, its own agent has it
// as it stands by then, and whoever stood in goes on with it no more. Codex and Hermes for Claude Code, and Claude Code for
// Codex, as stand-ins. Goals without that: test/goals.ts, and fallbacks without a goal: test/fallbacks.ts.
// Run: node test/goal-fallbacks.ts

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Goal } from "../plugin/shared/goals.ts";
import { startClaudeApi } from "./fake-claude-api.ts";
import type { GoalRound } from "./fake-step.ts";
import { type Agentbook, spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { type ClaudeGoal, claudeGoals, until } from "./harness-goals.ts";
import { hermesHome } from "./harness-hermes.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${typeof extra === "string" ? extra : JSON.stringify(extra)}]` : ""}`);
  if (!cond) failures++;
};

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(TEST, "..", "plugin");
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-goal-fbk-")));
const PORT = testPort(7550);
const URL = `http://127.0.0.1:${PORT}`;
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const FAKE = path.join(HOME, "fake-claude");
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(FAKE);
fs.mkdirSync(path.join(HOME, "claude"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
const hermes = hermesHome(HOME, project);
// What Codex's and Hermes's rounds do (fake-step.ts).
const ROUNDS = { codex: path.join(HOME, "codex-goal.json"), hermes: path.join(HOME, "hermes-goal.json") };
const rounds = (r: GoalRound, whose: keyof typeof ROUNDS = "codex") => {
  fs.writeFileSync(`${ROUNDS[whose]}.t`, JSON.stringify(r));
  fs.renameSync(`${ROUNDS[whose]}.t`, ROUNDS[whose]);
};
const soon = new Date(Date.now() + 2 * 3600e3).toISOString();
const usage = (utilization: number) => ({ five_hour: { utilization, resets_at: soon }, seven_day: { utilization: 60, resets_at: soon }, extra_usage: { is_enabled: false } });
const claudeApi = await startClaudeApi({ token: "test-token", usage: usage(100) });
const api = http.createServer((_q, res) => res.writeHead(404).end());
await new Promise<void>((r) => api.listen(PORT + 100, "127.0.0.1", r));
const env: NodeJS.ProcessEnv = {
  ...process.env, ...hermes.env,
  AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_TERMINAL: "0", AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT + 100}`,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_CLAUDE_TOKEN: "test-token", AGENTBOOK_CLAUDE_API: claudeApi.url, AGENTBOOK_LIMITS_MS: "200",
  AGENTBOOK_CODEX_SOCK: SOCK, AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl"), AGENTBOOK_CODEX_BETWEEN_MS: "1000",
  FAKE_GOAL: ROUNDS.hermes, AGENTBOOK_HERMES_JUDGE_MS: "2500",
  AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0", AGENTBOOK_PICKUP_SEC: "0",
  AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_SETTLE_MS: "2000", AGENTBOOK_GOAL_LOOK_MS: "500", AGENTBOOK_GOAL_PASSES_MS: "500",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_CODEX", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete env[k];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let COOKIE = "";
async function req(method: string, p: string, body?: unknown): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), cookie: COOKIE }, body: body ? JSON.stringify(body) : undefined });
  if (!COOKIE) COOKIE = (r.headers.get("set-cookie") || "").split(";")[0];
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
}
const get = (p: string) => req("GET", p);
const post = (p: string, body?: unknown) => req("POST", p, body || {});
const lines = (file: string): Json[] => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
// What each was told of its goal, in turn.
const codex = (id: string): string[] =>
  lines(LOG).filter((e) => e.params?.threadId === id).flatMap((e) => (e.method === "thread/goal/set" ? [`${e.params.status}${e.params.objective ? `: ${e.params.objective}` : ""}`] : e.method === "thread/goal/clear" ? ["clear"] : []));
const hermesGoals = (id: string): string[] => hermes.lines("calls.jsonl").filter((e) => e.cmd === "goal" && e.sessionId === id).map((e) => e.args);

const { launch, calls, resumes } = claudeGoals({ env, home: HOME, fake: FAKE, project, root: ROOT });
const thread = (id: string) => get(`/api/sessions/${id}`);
const goalOf = async (id: string): Promise<Goal | null> => (await thread(id)).goal || null;
const becomes = (id: string, f: (g: Goal) => unknown, ms?: number) => until(async () => { const g = await goalOf(id); return g && f(g) ? g : null; }, ms);
const tell = (id: string, what: Json) => post(`/api/sessions/${id}/goal`, what);
const set = (list: Json[], { auto = true, agent = "claude" } = {}) => post(`/api/agents/${agent}/fallbacks`, { list, auto });
const back = (id: string) => post(`/api/sessions/${id}/fallback`, { do: "back" });
// Once another agent has a thread: that one's thread.
const taken = async (id: string, by = "codex"): Promise<string> => (await until(async () => { const f = (await thread(id)).fallback; return f?.agent === by && f.post; }, 45e3)) || "";
const goal = (id: string, words: string) => launch(id, () => post("/api/launch", { agent: "claude", root: project, prompt: words, goal: true, mode: "admin" }), words).then((x) => x.s);
// Its plan is out of usage.
const out = (s: ClaudeGoal) => s.fails("rate_limit", "You've hit your 5-hour limit · resets 3pm");
// What woke a thread's own Claude Code session, one after the other; and up it is with that.
const had = new Map<string, number>();
async function wakes(s: ClaudeGoal, ms = 20e3): Promise<string> {
  const n = had.get(s.id) || 0;
  const c = await until(() => resumes(s.id)[n], ms);
  if (c) had.set(s.id, n + 1);
  s.again();
  if (c) s.prompt(c.args[0]);
  return c?.args[0] || "";
}
const how = async (...ids: string[]): Promise<Json[]> => Promise.all(ids.map(async (id) => { const t = await thread(id); return { id, busy: t.busy, state: t.state, failed: t.failed, fallback: t.fallback, goal: t.goal && { ...t.goal, checks: t.goal.checks?.length } }; }));

let server: Agentbook | null = null;
const daemon = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore", env: { ...process.env, FAKE_GOAL: ROUNDS.codex } });
try {
  await until(() => fs.existsSync(SOCK));
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 30e3);
  await post("/api/auth/test-person", { username: "owner" });
  await until(async () => ((await stateOf(get)).agents || []).length >= 2, 15e3);

  // ---------- Codex goes on with Claude Code's ----------
  rounds({ say: "5 of 12 fail.", ms: 400 });
  const a = await goal("page-0001", "Every page passes");
  a.runs("npm test");
  a.round("Fixed 2.", "7 of 12 fail");
  const g1 = await becomes(a.id, (g) => g.rounds === 1);
  check((await set([{ agent: "codex" }])).status === 200, "Codex is Claude's fallback");
  out(a);
  const its = await taken(a.id);
  check(codex(its)[0] === "active: Every page passes", "out of usage, Codex takes the thread over with the goal as its own /goal", [codex(its), await how(a.id)]);
  const g2 = await becomes(a.id, (g) => g.rounds! >= 3);
  check(g2?.state === "on" && g2.at === g1?.at && g2.by === "you" && g2.checks?.at(-1)?.why === "5 of 12 fail.", "its rounds count on the thread's own bar, for the goal as old as it was", [g1, g2]);
  const copy = await goalOf(its);
  check(copy?.at === g1?.at && copy?.by === "you" && copy.state === "on", "and on the thread Codex has, it's that same goal, its person's", copy);
  const at = codex(its).length;
  await tell(a.id, { do: "pause" });
  check(await until(async () => codex(its).slice(at).includes("paused") && (await goalOf(a.id))?.state === "paused" && (await goalOf(its))?.state === "paused"), "Pause on the thread's bar pauses Codex", [codex(its), await how(a.id, its)]);
  await tell(a.id, { do: "resume" });
  check(await until(async () => codex(its).at(-1) === "active" && (await goalOf(a.id))?.state === "on"), "and Resume has it go on", [codex(its), await how(a.id, its)]);
  await tell(a.id, { do: "words", text: "Every page passes in Firefox" });
  check(await until(async () => codex(its).at(-1) === "active: Every page passes in Firefox" && (await goalOf(its))?.text === "Every page passes in Firefox"), "other words for it go to Codex", [codex(its), await how(a.id, its)]);
  const worded = await goalOf(a.id);
  check(worded?.text === "Every page passes in Firefox" && worded.at === g1?.at && worded.state === "on", "and are the thread's", worded);

  // ---------- switched back in the middle of a round ----------
  rounds({ say: "4 of 12 fail.", ms: 20e3 });
  await sleep(1000);
  await until(async () => (await thread(its)).busy);
  const said = codex(its).length;
  const r = await back(a.id);
  check(r.status === 200 && !(await thread(a.id)).fallback && (await goalOf(a.id))?.state === "on", "Switch back in the middle of a round leaves the goal on", [r, await how(a.id, its)]);
  check(await until(async () => (await goalOf(its))?.state === "paused" && codex(its).slice(said).includes("paused")), "and Codex goes on with it no more", [codex(its), await how(its)]);
  const words = await wakes(a);
  check(words === "/goal Every page passes in Firefox", "Claude has it in the words it has by now", words);
  a.runs("npm test");
  a.round("All 12 pass.", "12 of 12 pass in Firefox", { met: true });
  const met = await becomes(a.id, (g) => g.state === "done");
  check(met && met.at === g1?.at && (await goalOf(its))?.state !== "on" && !(await thread(its)).busy, "and gets it done", [met, await how(its)]);

  // ---------- taken off meanwhile ----------
  rounds({ say: "One footer left.", ms: 400 });
  const b = await goal("foot-0001", "The footer is gone");
  b.runs("npm test");
  b.round("Took off 2.", "2 are left");
  out(b);
  const its2 = await taken(b.id);
  await becomes(b.id, (g) => g.rounds! >= 2);
  await tell(b.id, { do: "clear" });
  check(await until(async () => codex(its2).at(-1) === "clear" && !(await goalOf(b.id)) && !(await goalOf(its2))), "a goal taken off while Codex has the thread is off both", [codex(its2), await how(b.id, its2)]);
  await until(async () => !(await thread(its2)).busy);
  await back(b.id);
  const off = await wakes(b);
  check(off === "/goal clear" && !(await goalOf(b.id)), "and Claude, which still had it, is told so on Switch back", [off, await goalOf(b.id)]);

  // ---------- met meanwhile ----------
  rounds({ say: "Two are blurry.", ms: 400 });
  const c = await goal("icon-0001", "The icons are sharp");
  c.runs("npm test");
  c.round("Drew 4.", "8 are blurry");
  out(c);
  const its3 = await taken(c.id);
  rounds({ say: "All 12 are sharp.", end: "done", ms: 300 });
  const sharp = await becomes(c.id, (g) => g.state === "done");
  check(sharp?.checks?.at(-1)?.met && sharp.checks.at(-1)?.why === "All 12 are sharp.", "what Codex got done is Done on the thread", [sharp, await how(its3)]);
  await until(async () => !(await thread(its3)).busy);
  await back(c.id);
  await post(`/api/sessions/${c.id}/messages`, { text: "What did you change?" });
  check(/What did you change/.test(await wakes(c)), "switched back, Claude answers what its person writes");
  check(/the goal is done/.test(c.round("The 8 that were blurry.", "Nothing shows they're sharp") || ""), "and doesn't set out for that goal again", c.stop);

  // ---------- stuck, and Continue ----------
  await set([{ agent: "codex" }], { auto: false });
  rounds({ say: "3 links are dead.", ms: 400 });
  const d = await goal("link-0001", "Every link works");
  d.runs("npm test");
  d.round("Fixed 2.", "5 are dead");
  out(d);
  const stuck = await becomes(d.id, (g) => g.state === "stuck");
  check(/5-hour limit/.test(stuck?.note || ""), "with no fallback that switches by itself, the goal is stuck, with why", stuck || (await how(d.id)));
  await post(`/api/sessions/${d.id}/fallback`, { do: "go" });
  const its4 = await taken(d.id);
  const on = await becomes(d.id, (g) => g.state === "on" && g.rounds! >= 2);
  check(on && codex(its4)[0] === "active: Every link works", "Continue has Codex go on with it", [on, codex(its4), await how(d.id, its4)]);
  await tell(d.id, { do: "clear" });

  // ---------- out of usage as well ----------
  await set([{ agent: "codex" }, { agent: "hermes" }]);
  rounds({ say: "6 are slow.", ms: 400 });
  rounds({ say: "4 are slow.", why: "4 are slow", ms: 400 }, "hermes");
  const e = await goal("quer-0001", "Every query is fast");
  e.runs("npm test");
  e.round("Sped up 1.", "7 are slow");
  const g5 = await becomes(e.id, (g) => g.rounds === 1);
  out(e);
  const first = await taken(e.id);
  await becomes(e.id, (g) => g.rounds! >= 2);
  const was = codex(first).length;
  rounds({ end: "usage" });
  const second = await taken(e.id, "hermes");
  check(/Every query is fast/.test(hermesGoals(second)[0] || ""), "Codex out of usage too, Hermes has the thread, and the goal", [hermesGoals(second), await how(e.id)]);
  const slow = await becomes(e.id, (g) => g.state === "on" && g.checks?.at(-1)?.why === "4 are slow");
  check(slow && slow.at === g5?.at && slow.by === "you", "which goes on there as the one it was, and not stuck", [slow, await how(e.id, second)]);
  check(await until(async () => (await goalOf(first))?.state === "paused" && codex(first).slice(was).includes("paused")), "while Codex, once it can, won't go on with it", [codex(first), await how(first)]);
  rounds({ say: "All fast.", why: "all 8 take under a second", end: "done", ms: 300 }, "hermes");
  check(await becomes(e.id, (g) => g.state === "done"), "until Hermes gets it done", await how(e.id, second));
  await until(async () => !(await thread(second)).busy);

  // ---------- one set in its own app ----------
  await set([{ agent: "codex" }]);
  rounds({ say: "One left.", ms: 400 });
  const f = (await launch("form-0001", () => post("/api/launch", { agent: "claude", root: project, prompt: "Look at the forms", mode: "auto" }), "Look at the forms")).s;
  f.ends("Looked at the forms.");
  f.prompt("/goal Every form saves");
  f.runs("npm test");
  f.round("Fixed one.", "2 don't save");
  await becomes(f.id, (g) => g.rounds === 1);
  out(f);
  const its6 = await taken(f.id);
  const app = await becomes(f.id, (g) => g.rounds! >= 2);
  check(app?.by === "app" && (await goalOf(its6))?.by === "app", "one typed in Claude Code itself is still that with Codex: no lead for being handed on", [app, await goalOf(its6)]);
  await tell(f.id, { do: "clear" });

  // ---------- a lead whose thread another agent takes over ----------
  const lead = await goal("lead-0001", "The shop loads fast");
  const kid = (await launch("kids-0001", () => req("POST", `/api/procs/${lead.proc()}/threads`, { do: "start", prompt: "linger on the pictures" }), "linger on the pictures")).s;
  await until(async () => (await thread(kid.id)).busy);
  out(kid);
  const its7 = await taken(kid.id);
  check(/1 thread it started is at work/.test(lead.round("Started one on the pictures.", "It loads in 4 seconds") || ""), "a lead waits for one of its threads that Codex took over", [lead.stop, await how(kid.id, its7)]);
  const heard = await wakes(lead);
  check(/\(thread kids-0001\), which Codex [^,]+ took over, finished its turn: "Done: linger on the pictures/.test(heard), "and hears of its end, as that thread's", heard || (await how(lead.id, kid.id, its7)));
  check((await thread(lead.id)).doing === "Reading news for the goal", "which is what it says it does then", (await thread(lead.id)).doing);
  // News that waits for its turn to end goes along when that turn is its last, still as news.
  const two = (await launch("nave-0001", () => req("POST", `/api/procs/${lead.proc()}/threads`, { do: "start", prompt: "Fix the menu" }), "Fix the menu")).s;
  await until(async () => (await thread(two.id)).busy);
  two.ends("The menu is fixed.");
  const newsOn = async (id: string): Promise<Json[]> => ((await thread(id)).messages || []).filter((m: Json) => /The menu is fixed/.test(m.text));
  const waits = await until(async () => (await newsOn(lead.id)).find((m) => m.queued));
  rounds({ say: "It loads in 3 seconds.", ms: 400 });
  out(lead);
  const its9 = await taken(lead.id);
  const moved = await until(async () => (await newsOn(its9)).find((m) => !m.queued));
  const shows = await newsOn(lead.id);
  check(waits?.goal && moved?.goal && shows.length === 1 && shows[0].goal && !shows[0].queued, "its own news goes with it to Codex, as news and not as its person's words", [waits, moved, shows, await how(lead.id, its9)]);
  await tell(lead.id, { do: "clear" });

  // ---------- Claude Code goes on with Codex's ----------
  claudeApi.usage = usage(20);
  await set([{ agent: "claude" }], { agent: "codex" });
  const standsIn = async (id: string, words: string): Promise<{ host: string; s: ClaudeGoal }> => {
    rounds({ say: "3 left.", ms: 400 });
    await post("/api/launch", { agent: "codex", root: project, prompt: words, goal: true, mode: "admin" });
    const host = (await until(async () => (await stateOf(get)).sessions?.find((x: Json) => x.goal?.text === words)))?.id;
    await becomes(host, (g) => g.rounds! >= 1);
    const { s } = await launch(id, async () => (rounds({ end: "usage" }), {}), words);
    await taken(host, "claude");
    return { host, s };
  };
  const x = await standsIn("menu-0001", "The menu opens");
  check(calls().some((q) => q.args.includes("--bg") && q.args[0] === "/goal The menu opens"), "Codex out of usage, Claude Code has its goal, with its own /goal", await how(x.host));
  const n = (await goalOf(x.host))?.rounds || 0;
  x.s.runs("npm test");
  check(x.s.round("One left.", "1 left") === null && (await becomes(x.host, (g) => g.state === "on" && g.rounds! > n && g.checks?.at(-1)?.why === "1 left")), "and its rounds count there", await how(x.host, x.s.id));
  x.s.runs("npm test");
  x.s.round("It opens.", "npm test printed 3 passed", { met: true });
  await becomes(x.host, (g) => g.state === "done");
  const told = codex(x.host).length;
  await back(x.host);
  check(await until(() => codex(x.host).slice(told).includes("paused")), "switched back once it's done, Codex is held rather than go on for it", [codex(x.host), await how(x.host)]);
  check((await goalOf(x.host))?.state === "done", "and it stays done", await goalOf(x.host));
  const y = await standsIn("find-0001", "The search finds things");
  await tell(y.host, { do: "clear" });
  check(await until(async () => !(await goalOf(y.host)) && !(await goalOf(y.s.id))), "taken off while Claude has it, it's off both", await how(y.host, y.s.id));
  y.s.runs("npm test");
  check(/taken off/.test(y.s.round("Two left.", "2 left") || ""), "Claude's round is its last", y.s.stop);
  await until(async () => !(await thread(y.s.id)).busy);
  await back(y.host);
  check(await until(() => codex(y.host).at(-1) === "clear"), "and Codex has none either once it's back", [codex(y.host), await how(y.host)]);
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
} finally {
  if (server) {
    const gone = new Promise((r) => server!.once("exit", r));
    server.kill("SIGTERM");
    await gone;
  }
  daemon.kill();
  api.close();
  claudeApi.close?.();
  hermes.db.close();
  if (!process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
  else console.log(HOME);
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
