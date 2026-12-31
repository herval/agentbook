#!/usr/bin/env node
// Goals whose rounds agentbook runs itself (plugin/cli/runtimes/kit/goal.ts), with Antigravity, Grok and OpenClaw against
// their stand-ins (fake-agy.ts, fake-grok.ts, fake-openclaw-turns.ts): each round asks whether the goal is met, met counts
// only in one that asked, and in between the thread is in one long turn. Asleep while a thread it started works, woken with
// what that one says, paused, stopped, stuck, picked up after a restart. The rules, and Claude Code: test/goals.ts; Codex
// and Hermes: test/goal-agents.ts.
// Run: node test/goal-rounds.ts [antigravity|grok|openclaw] (all three at once without one, each on an agentbook of its own)

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askMet, goalLoop, openGoal, ownWords, wordIn } from "../plugin/cli/runtimes/kit/goal.ts";
import type { GoalRound as Round } from "../plugin/cli/runtimes/kit/goal.ts";
import { goalHeader } from "../plugin/shared/goals.ts";
import { type Gateway, startGateway } from "./fake-openclaw-gateway.ts";
import type { GoalRound } from "./fake-step.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${String(extra).slice(0, 1200)}]` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until<T>(f: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 12e3): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) {
    const x = await f();
    if (x) return x;
  }
  return null;
}

const ONE = process.argv[2];
if (!ONE) {

/* ---------- what a reply says of the goal ---------- */

const says = (text: string): string => ((w) => (w ? `${w.is}|${w.why}` : "nothing"))(wordIn(text));
check(says("Fixed it.\n\nGoal met: npm test printed 12 passed") === "met|npm test printed 12 passed", "the last line says it's met, and with what");
check(says("Goal not met: 2 of 12 fail.\n\nFixed those.\n\nGoal met: 12 pass") === "met|12 pass", "of two, the last counts");
check(says("**Goal not met:** the docs are missing") === "not met|the docs are missing" && says("**Goal met: `npm test` printed `12 passed`**") === "met|`npm test` printed `12 passed`" && says("- _Goal blocked_: no key") === "blocked|no key" && says("`Goal met: all of it`") === "met|all of it", "in bold, italics, code or a list too", [says("**Goal not met:** the docs are missing"), says("**Goal met: `npm test` printed `12 passed`**"), says("- _Goal blocked_: no key"), says("`Goal met: all of it`")].join(" / "));
check(says("Goal: not yet met — two left") === "not met|two left" && says("The goal is met.") === "nothing" && says("Goal is met.") === "met|null", "and in words a little off", [says("Goal: not yet met — two left"), says("Goal is met.")].join(" / "));
check(says("Goal met:\nnpm test printed\n12 passed\n\nAnything else?") === "met|npm test printed 12 passed", "with the proof on the lines under it");
check(says("I'll say Goal met: once it's true.") === "nothing" && says("Goal met the deadline, but not the budget.") === "nothing" && says("") === "nothing", "but not in the middle of a line, or in a sentence of another kind");

/* ---------- the loop, by itself ---------- */

{
  const goal: Json = { text: "All of it", state: "on", by: "you", at: "2026-01-01T00:00:00.000Z", since: "2026-01-01T00:00:00.000Z", rounds: 0, tokens: 100 };
  let now: Json | null = { ...goal };
  let held: string | null = null;
  let waits = false;
  let busy = false;
  let left = false;
  const told: Json[] = [];
  const ran: Round[] = [];
  const loop = goalLoop({ goal: () => now as never, busy: () => busy, waits: () => waits, left: () => (left ? [{ id: "b" }] : []), run: (_id, r) => void ran.push(r), over: async (_id, seen) => (told.push(seen), held) });
  const since = new Date().toISOString();
  const over = (said: string, more: Json = {}) => loop.over("t", { said, did: "ran", since, ...more } as never);
  const asks = { goal: "All of it", asks: true };

  loop.began("t", { goal: "All of it" });
  let next = await over("Did it.\n\nGoal met: all of it");
  check(next?.text === askMet("All of it") && next.turn.asks && told.at(-1)?.checks.length === 0, "met in a turn that wasn't asked is no check: the next round asks", JSON.stringify([next, told]));
  loop.began("t", next!.turn);
  next = await over("Goal met: **12** of `npm test` pass, as [the log](file:///tmp/log.txt) says", { tokens: 50 });
  check(told.at(-1)?.checks[0].met && told.at(-1)?.checks[0].why === "12 of npm test pass, as the log says" && told.at(-1)?.tokens === 150, "met in one that was asked is, in plain words, with what the turn used on top", JSON.stringify(told.at(-1)));
  loop.began("t", asks);
  next = await over("Two of the tests still fail.\n\nI'll fix those next.");
  check(!!next && told.at(-1)?.checks[0].met === false && told.at(-1)?.checks[0].why === "Two of the tests still fail.", "a reply without the line is not met, for what it says first", JSON.stringify(told.at(-1)));
  loop.began("t");
  next = await over("Goal met: yes");
  check(!!next && !told.at(-1)?.checks.length, "and what its person wrote can't end it either");

  const n = told.length;
  loop.began("t", asks);
  check((await over("Goal met: yes", { cut: true })) === null && told.length === n, "a turn that was stopped is no round");
  loop.began("t", { goal: "Half of it", asks: true });
  check((await over("Goal met: half")) === null && told.length === n, "nor is one toward other words");
  check((await over("Goal met: yes")) === null && told.length === n, "nor one that never began");
  held = "a thread it started is at work";
  loop.began("t", asks);
  check((await over("Goal not met: waiting")) === null && told.length === n + 1, "held, none follows, and the check counts");
  held = null;
  waits = true;
  loop.began("t", asks);
  check((await over("Goal not met: more")) === null && told.length === n + 2, "nor with something waiting to go in");
  waits = false;

  loop.began("t", asks);
  check((await over("", { error: "Upstream unavailable" })) === null && told.length === n + 2, "one that fails is left for the nudge");
  loop.began("t", asks);
  await over("Goal not met: more");
  loop.began("t", asks);
  await over("", { error: "Upstream unavailable" });
  check(told.at(-1)?.state === "on", "and one that goes well in between starts the count again");
  loop.began("t", asks);
  await over("", { error: "Quota reached" });
  check(told.at(-1)?.state === "blocked" && told.at(-1)?.why === "Quota reached" && !told.at(-1)?.checks, "two in a row, and that's what it's stuck on", JSON.stringify(told.at(-1)));
  loop.began("t", asks);
  await over("Goal blocked: no key");
  check(told.at(-1)?.state === "blocked" && told.at(-1)?.checks[0].why === "no key", "as is what its agent says blocks it");

  now = { ...goal, state: "paused" };
  const m = told.length;
  loop.began("t", asks);
  check((await over("Goal not met: more")) === null && told.length === m, "on hold, a turn that ends is no round");
  loop.began("t", asks);
  await over("Goal met: all of it");
  check(told.length === m + 1 && told.at(-1)?.checks[0].met, "but for the one that got it met");
  check(/on hold/.test(loop.beside("t") || "") && loop.beside("t") === undefined, "its agent is told once that it's on hold");
  now = { ...goal };
  check(loop.beside("t") === undefined && !!loop.message("t", `Hello\n${goalHeader(goal as never)}\n- news`)?.asks && !loop.message("t", "Hello"), "and nothing while it's on, when news for it asks as a round does");
  loop.began("t", asks);
  now = null;
  check(/taken off/.test(loop.beside("t") || "") && loop.beside("t") === undefined, "or that it's off it");
  now = { ...goal };
  busy = true;
  check(loop.driver.go!({ id: "t", goal: now } as never) === true && ran.length === 0, "told to go on in the middle of a turn, it asks as that ends");
  busy = false;
  loop.driver.go!({ id: "t", goal: now } as never);
  check(ran.length === 1 && ran[0].text === askMet("All of it"), "and at once when it's idle");
  left = true;
  check(loop.driver.go!({ id: "t", goal: now } as never) === false && ran.length === 1, "but not while a command it left running does");

  // What an agent's history has as its person's, where that's all there is to go by.
  loop.began("t", asks);
  now = { ...goal, state: "done" };
  const own = [`Thanks!\n\n${loop.beside("t")}`, "[agentbook: is a nice name]", openGoal("All of it"), `${openGoal("All of it")}\n\nYou lead.`, askMet("All of it"), `${goalHeader(goal as never)}\n- news`, "Your goal: be nice"].map(ownWords);
  check(JSON.stringify(own) === JSON.stringify(["Thanks!", "[agentbook: is a nice name]", null, null, null, null, "Your goal: be nice"]), "a message's own words are told from what agentbook put beside them, and from its rounds", JSON.stringify(own));
}

}

/* ---------- with each agent ---------- */

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `agentbook-goal-rounds-${ONE || "all"}-`)));
const PORT = testPort(7340);
const URL = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "shop");
const FAKE = path.join(HOME, "fake");
const ROUNDS = path.join(HOME, "goal.json");

// What agentbook said to a thread's agent, a prompt each: its first part, and what went beside that.
interface Prompt {
  text: string;
  beside: string;
  pid?: number;
}
interface Kit {
  // The agent, as a launch and as ab_threads names it.
  agent: string;
  name: string;
  env: NodeJS.ProcessEnv;
  // Once agentbook runs, the first time.
  ready?: () => Promise<unknown>;
  prompts: (id: string) => Prompt[];
  // What agentbook's tools answered it.
  called: () => string;
  // Its slash commands, and one that it runs itself.
  commands: string;
  typed: [string, string];
  // Whether what its person writes meanwhile goes into the round it's on.
  steers?: boolean;
  // Whether a turn of its goes on while agentbook is away.
  apart?: boolean;
  // What it does by itself as a command it left ends.
  wakes: RegExp | null;
  // The next round is on its way for a while, till `go` (what's sent then goes nowhere), once `on` says so.
  slowly: (id: string) => Promise<{ on: () => boolean; go: () => void }>;
  only?: () => Promise<void>;
}
const calls = (): Json[] => {
  const file = path.join(FAKE, "calls.jsonl");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : [];
};
// Antigravity and Grok, over ACP: another model picked is set before the next round's prompt goes.
const acp = {
  prompts: (id: string): Prompt[] => calls().filter((c) => c.method === "session/prompt" && c.params.sessionId === id).map((c) => ({ text: c.params.prompt[0].text, beside: c.params.prompt.slice(1).map((x: Json) => x.text).join("\n"), pid: c.pid })),
  called: () => calls().filter((c) => c.cmd === "called").map((c) => JSON.stringify(c.result)).join("\n"),
  slowly: (model: string) => async (id: string) => {
    fs.writeFileSync(path.join(FAKE, "slow-model"), "");
    const asked = () => calls().filter((c) => c.method === "session/set_config_option" && c.params.value === model).length;
    const n = asked();
    await post(`/api/sessions/${id}/model`, { model });
    return { on: () => asked() > n, go: () => fs.rmSync(path.join(FAKE, "slow-model")) };
  },
};
let gw: Gateway;
// All of OpenClaw's message is one text.
const parted = (text: string): Prompt => {
  const [first, ...rest] = text.split(/(?<=^Your goal: [^]*when there's news\.)\n\n|\n\n(?=\[agentbook: )/);
  return { text: first, beside: rest.join("\n\n") };
};
const TOKEN = "the-gateway-token-1234";
const KITS: Record<string, Kit> = {
  antigravity: {
    ...acp, agent: "antigravity", name: "Antigravity", commands: "goal,plan", typed: ["/plan the guides", "plan"], wakes: /The build finished/, slowly: acp.slowly("gemini-4-neon-high"),
    env: { AGENTBOOK_AGY: "1", AGENTBOOK_AGY_BIN: path.join(TEST, "fake-agy.ts"), AGENTBOOK_AGY_DATA: path.join(HOME, "agy-data"), AGENTBOOK_AGY_MCP_CONFIG: path.join(HOME, "agy-mcp.json"), AGENTBOOK_AGY_MCP: path.join(HOME, "agy-mcp"), FAKE_AGY_DIR: FAKE },
  },
  grok: {
    ...acp, agent: "grok", name: "Grok", commands: "goal,compact,deep-research,review", typed: ["/deep-research the guides", "deep-research"], wakes: /The build finished/, slowly: acp.slowly("grok-4.7-build-fast"), only: denied,
    env: { AGENTBOOK_GROK: "1", AGENTBOOK_GROK_BIN: path.join(TEST, "fake-grok.ts"), GROK_HOME: path.join(HOME, "grok"), FAKE_GROK_DIR: FAKE },
  },
  openclaw: {
    agent: "openclaw-main", name: "Biscuit", commands: "goal,compact", typed: ["/compact", "compact"], steers: true, apart: true, wakes: null,
    env: { AGENTBOOK_OPENCLAW: undefined, AGENTBOOK_OPENCLAW_BIN: path.join(HOME, "no-openclaw-here"), AGENTBOOK_OPENCLAW_SYNC_MS: "1000" },
    prompts: (id) => gw.sends.filter((s) => (s.method === "chat.send" ? s.params.sessionKey : `agent:${s.params.agentId}:${s.params.key}`) === id).map((s) => parted(s.params.message || "")),
    called: () => gw.called().map((c) => JSON.stringify(c.result)).join("\n"),
    ready: async () => {
      await post("/api/openclaw", { url: gw.url, token: TOKEN });
      gw.approve((await until(() => gw.requests()[0]))!);
      await until(async () => ((o) => o.state === "connected" && o.tools)(await get("/api/openclaw")), 20e3);
    },
    slowly: async () => {
      gw.hold("chat.send", true);
      return { on: () => gw.holding("chat.send") > 0, go: () => gw.hold("chat.send", false) };
    },
  },
};
const kit = KITS[ONE || "antigravity"];
const { prompts } = kit;

for (const d of [project, FAKE, path.join(HOME, "cli"), path.join(HOME, "agy-mcp"), path.join(HOME, "grok"), path.join(HOME, "workspace")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(project, "README.md"), "before\n");
fs.writeFileSync(path.join(HOME, "agy-mcp.json"), "{}");
fs.writeFileSync(path.join(HOME, "grok", "auth.json"), "{}");
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const env: NodeJS.ProcessEnv = {
  ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_CODEX: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_DSH: "0", AGENTBOOK_GROK: "0", AGENTBOOK_AGY: "0",
  FAKE_GOAL: ROUNDS, AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_SETTLE_MS: "2000", AGENTBOOK_GOAL_LOOK_MS: "500", ...kit.env,
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "AGENTBOOK_OPENCLAW_URL", "AGENTBOOK_OPENCLAW_TOKEN", "XAI_API_KEY", "CLAUDE_JOB_DIR"]) delete env[k];
// (The gateway's agents are played here.)
process.env.FAKE_GOAL = ROUNDS;

let COOKIE = "";
async function req(method: string, p: string, body?: unknown): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), cookie: COOKIE }, body: body ? JSON.stringify(body) : undefined });
  if (!COOKIE) COOKIE = (r.headers.get("set-cookie") || "").split(";")[0];
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
}
const get = (p: string) => req("GET", p);
const post = (p: string, body?: unknown) => req("POST", p, body || {});
const heard = (id: string): string[] => prompts(id).map((p) => p.text);
const rounds = (r: GoalRound): void => {
  fs.writeFileSync(`${ROUNDS}.t`, JSON.stringify(r));
  fs.renameSync(`${ROUNDS}.t`, ROUNDS);
};
const release = (name: string): void => fs.writeFileSync(path.join(FAKE, name), "");
const threads = async (): Promise<Json[]> => (await stateOf(get)).sessions || [];

let server: Agentbook;
async function begins(): Promise<void> {
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(() => fetch(`${URL}/api/health`).then((r) => r.ok, () => false), 30e3);
}
async function restart(): Promise<void> {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
  await begins();
}
// A thread that starts as a goal, and what's asked of it.
async function start(goal: string, mode = "admin") {
  const made = await post("/api/launch", { agent: kit.agent, root: project, prompt: goal, goal: true, mode });
  const id = (await until(async () => (await threads()).find((s) => s.goal?.text === goal)))?.id as string;
  if (!id) throw new Error(`"${goal}" didn't start: ${JSON.stringify(made)}`);
  return of(id);
}
function of(id: string) {
  const thread = () => get(`/api/sessions/${encodeURIComponent(id)}`);
  const goal = async (): Promise<Json> => (await thread()).goal || {};
  const act = (what: Json) => post(`/api/sessions/${encodeURIComponent(id)}/goal`, what);
  const say = (text: string, more: Json = {}) => post(`/api/sessions/${encodeURIComponent(id)}/messages`, { text, ...more });
  // Asked again and again, it's at work all along.
  const more = async (n: number) => {
    const from = (await goal()).rounds || 0;
    return until(async () => ((await goal()).rounds || 0) >= from + n);
  };
  const rests = (ms?: number) => until(async () => !(await thread()).busy, ms);
  const how = async () => {
    const { checks, ...g } = await goal();
    return JSON.stringify([(await thread()).busy, g, (checks || []).slice(-5).map((c: Json) => [c.at.slice(17), c.did, c.met, c.why]), heard(id).slice(-4).map((x) => x.slice(0, 160))]);
  };
  const commands = async (): Promise<string> => ((await get(`/api/sessions/${encodeURIComponent(id)}/commands`)).list || []).map((c: Json) => c.name).join();
  // Once its agent has said that.
  const said = (re: RegExp) => until(async () => (await thread()).messages.some((m: Json) => m.from === "agent" && re.test(m.text || "")));
  return { id, thread, goal, act, say, said, more, rests, how, commands, stop: () => post(`/api/sessions/${encodeURIComponent(id)}/stop`) };
}
// No round for a while.
async function still(t: ReturnType<typeof of>, ms = 1500): Promise<boolean> {
  const [n, m] = [(await t.goal()).rounds, prompts(t.id).length];
  await sleep(ms);
  return (await t.goal()).rounds === n && prompts(t.id).length === m && !(await t.thread()).busy;
}

async function goes(): Promise<void> {
  const GOAL = "Every check passes";
  rounds({ say: "Ran the tests: 2 of 12 fail.", why: "2 of 12 checks fail", ms: 300 });
  const t = await start(GOAL);
  const agents = (await stateOf(get)).agents;
  check(agents.find((a: Json) => a.id === kit.agent)?.goals === true, "it takes goals, as its agent says");
  const first = await until(() => prompts(t.id)[0]);
  check(first?.text === openGoal(GOAL) && !/^\//.test(first.text) && /so you lead/.test(first.beside), "a thread starts as a goal: in agentbook's words, never its own /goal, and told that it leads", JSON.stringify(first));
  let rested = false;
  await until(async () => {
    const s = await t.thread();
    if (!s.busy) rested = true;
    return (s.goal?.rounds || 0) >= 3;
  });
  check((await t.goal()).rounds >= 3 && !rested && heard(t.id).slice(1).every((x) => x === askMet(GOAL)), "round after round, each asks whether it's met, in one long turn", await t.how());
  const g = await t.goal();
  check(g.state === "on" && g.checks.at(-1).why === "2 of 12 checks fail" && !g.checks.at(-1).met && g.checks.every((c: Json) => c.did === "changed") && (kit.apart ? !g.tokens : g.tokens >= 3300 && g.tokens % 1100 === 0), `with what's left, what the round did${kit.apart ? "" : " and the tokens it all took"}`, JSON.stringify(g));
  const words = (await t.thread()).messages;
  check(words.filter((m: Json) => m.from === "human").map((m: Json) => m.text).join() === GOAL && words.some((m: Json) => m.from === "agent" && /2 of 12 fail/.test(m.text)), "its thread shows the goal and the replies, not what it's asked", JSON.stringify(words.map((m: Json) => [m.from, m.text])));

  // ---------- asleep while a thread it started works, woken with what that says ----------
  rounds({ say: "Started one on the cart.", why: "2 of 12 checks fail", call: ["ab_threads", { do: "start", agent: kit.name, prompt: "linger on the cart tests until cart-done" }] });
  const child = await until(async () => (await threads()).find((s) => s.started_from === t.id));
  const asleep = await until(async () => ((s) => s.goal?.waits?.threads === 1 && !s.busy)(await t.thread()));
  check(!!child && asleep && (await still(t)), "it starts a thread, and sleeps while that one works", await t.how());
  rounds({ say: "All 12 pass.", why: "npm test printed 12 passed", end: "done", ms: 300 });
  release("cart-done");
  const news = await until(() => heard(t.id).find((x) => /^\[News for your goal/.test(x)));
  check(/finished its turn: "Done: linger on the cart tests/.test(news || "") && /Goal met: <the proof/.test(news || ""), "that one ends its turn, and it's woken with what it said, and how to say it's met", news);
  check(!!(await until(async () => (await t.goal()).state === "done")) && (await t.goal()).checks.at(-1).why === "npm test printed 12 passed" && (await t.rests()), "which it says, and it's done", await t.how());
  check(await still(t, 1000), "with no round after that");

  // ---------- after it ----------
  rounds({ say: "One warning left.", why: "1 warning left", ms: 300 });
  await t.say("Thanks, that's all for now.");
  await t.said(/^Done: Thanks/);
  await t.say("And good night.");
  await t.said(/^Done: And good night/);
  const [a, b] = prompts(t.id).slice(-2);
  check(/Your goal is met/.test(a.beside) && !b.beside && (await t.goal()).state === "done" && (await still(t, 700)), "what's written after that is no round of it, and its agent is told once that it's over", JSON.stringify([a, b]));

  // ---------- another, typed ----------
  const listed = await get(`/api/sessions/${encodeURIComponent(t.id)}/commands`);
  check((await t.commands()) === kit.commands && /until the goal is met/.test(listed.list[0].description), "its commands are its own, with agentbook's /goal for its own", JSON.stringify(listed));
  await t.say(kit.typed[0], { command: kit.typed[1] });
  check(await until(() => heard(t.id).at(-1) === kit.typed[0]), "and those go to it as typed", await t.how());
  await t.rests();
  await t.say("/goal The docs build clean", { command: "goal" });
  check(!!(await until(async () => (await t.goal()).rounds >= 1)) && (await t.goal()).text === "The docs build clean", "another is typed as /goal", await t.how());
  const typed = prompts(t.id).find((p) => p.text === openGoal("The docs build clean"));
  check(!!typed && /so you lead/.test(typed.beside), "and goes to it as the first did, with what it's told as one that leads", JSON.stringify(typed));

  // ---------- its person's words, between two rounds ----------
  rounds({ say: "One warning left.", why: "1 warning left", ms: 1200 });
  await t.more(1);
  await t.say("Leave the changelog alone.");
  await sleep(300);
  const early = heard(t.id).includes("Leave the changelog alone.");
  check(!!(await until(() => heard(t.id).includes("Leave the changelog alone."))) && early === !!kit.steers && !!(await until(() => heard(t.id).at(-1) === askMet("The docs build clean"))) && !calls().some((c) => c.cmd === "busy"), `what its person writes goes ${kit.steers ? "into the round it's on" : "in once the round it's on is over"}, and the rounds go on after that`, await t.how());

  // ---------- paused, gone on with ----------
  rounds({ say: "One warning left.", why: "1 warning left", ms: 600 });
  await t.act({ do: "pause" });
  check((await t.rests()) && (await t.goal()).state === "paused" && (await still(t)), "Pause has the round it's on be the last", await t.how());
  await t.say("What's left?");
  await t.said(/^Done: What's left/);
  check(/on hold/.test(prompts(t.id).at(-1)!.beside) && (await t.goal()).state === "paused" && (await still(t, 700)), "what's written meanwhile is answered, by one told that the goal is on hold", JSON.stringify(prompts(t.id).at(-1)));
  await t.act({ do: "resume" });
  check(!!(await t.more(2)) && (await t.goal()).state === "on", "Resume has it go on", await t.how());

  // ---------- other words ----------
  await t.act({ do: "words", text: "The docs and guides build clean" });
  check(!!(await until(() => heard(t.id).at(-1) === askMet("The docs and guides build clean"))) && heard(t.id).includes(openGoal("The docs and guides build clean")) && (await t.goal()).text === "The docs and guides build clean", "other words reach it, and its rounds ask about those", await t.how());

  // ---------- moved out of Full access, where a thread on Admin is, between two rounds ----------
  if (ONE === "antigravity") {
  const pid = prompts(t.id).at(-1)!.pid;
  const full = (x: number) => calls().some((c) => c.cmd === "started" && c.pid === x && c.args.includes("--dangerously-skip-permissions"));
  await post(`/api/sessions/${t.id}/mode`, { mode: "auto" });
  const moved = await until(() => prompts(t.id).at(-1)!.pid !== pid);
  check(full(pid) && moved && !full(prompts(t.id).at(-1)!.pid) && (await t.more(1)) && (await t.thread()).mode === "auto", "another mode picked meanwhile is the one its next round is in", await t.how());
  }
  if (ONE === "grok") {
    const n = calls().length;
    await post(`/api/sessions/${t.id}/mode`, { mode: "auto" });
    const moved = await until(() => calls().slice(n).find((c) => c.params?._meta?.autoMode === true && c.params._meta.yoloMode === false));
    check(!!moved && (await t.more(2)) && (await t.thread()).mode === "auto", "another mode picked meanwhile is the one its rounds go on in", await t.how());
  }

  // ---------- a command it left running ----------
  rounds({ say: "Waiting for the build.", why: "the build still runs", leaves: "built", talks: true });
  check((await t.rests()) && (await still(t)) && (await t.goal()).state === "on", "with nothing to do but wait for a command it left running, it sleeps", await t.how());
  rounds({ say: "One warning left.", why: "1 warning left", ms: 300 });
  const at = prompts(t.id).length;
  release("built");
  check(!!(await until(() => prompts(t.id).length > at + 1, 15e3)) && (kit.wakes ? await t.said(kit.wakes) : /Nothing you waited for is still going/.test(heard(t.id)[at])) && heard(t.id).slice(kit.wakes ? at : at + 1).every((x) => x === askMet("The docs and guides build clean")), kit.wakes ? "as that ends, it wakes by itself, and the rounds go on after that turn" : "as that ends, its agent is woken to say nothing, which is no round, and agentbook has the rounds go on", await t.how());

  // ---------- an answer ----------
  const asks = (title: string) => until(async () => (await stateOf(get)).questions?.find((q: Json) => q.post === t.id && q.title === title));
  rounds({ say: "Which docs host?", why: "no docs host is picked", end: "blocked", ms: 300, call: ["ab_ask", { question: "Which docs host?", options: ["Ours", "Theirs"] }] });
  const quick = await asks("Which docs host?");
  rounds({ say: "One warning left.", why: "1 warning left", ms: 300 });
  await post(`/api/questions/${quick?.id}/answer`, { value: "Ours" });
  check(!!quick && !!(await t.more(3)) && (await t.goal()).state === "on" && /Ours/.test(kit.called()), "it asks something, and the answer goes to the round that waits for it, which goes on though that round ends saying it can't", await t.how());
  rounds({ say: "Which theme?", why: "no theme is picked", end: "blocked", ms: 300, call: ["ab_ask", { question: "Which theme?", options: ["Light", "Dark"], wait_seconds: 0 }] });
  const slow = await asks("Which theme?");
  check(!!slow && (await t.rests()) && (await t.goal()).state === "on" && (await still(t)), "with no answer by the end of its round, it sleeps, and isn't stuck", await t.how());
  rounds({ say: "One warning left.", why: "1 warning left", ms: 300 });
  await post(`/api/questions/${slow?.id}/answer`, { value: "Dark" });
  check(!!(await t.more(2)) && heard(t.id).some((x) => /Dark/.test(x)) && (await t.goal()).state === "on", "and the answer has it go on", await t.how());

  // ---------- stuck ----------
  rounds({ say: "The key for the docs host is gone.", why: "there's no key for the docs host", end: "blocked" });
  check(!!(await until(async () => (await t.goal()).state === "stuck")) && (await t.rests()) && (await t.goal()).checks.at(-1).why === "there's no key for the docs host" && !!(await until(async () => (await threads()).find((s) => s.id === t.id)?.effective === "needs")), "blocked is Stuck, with why, and on Needs you", await t.how());
  rounds({ say: "One warning left.", why: "1 warning left", ms: 300 });
  await t.say("It's in the Vault now, as DOCS_KEY.");
  check(!!(await t.more(2)) && (await t.goal()).state === "on", "and what its person writes sets it going again", await t.how());

  // ---------- errors ----------
  const upTo = (await t.goal()).rounds;
  rounds({ end: "usage", why: "Individual quota reached. Resets in 2h." });
  check(!!(await until(async () => (await t.goal()).state === "stuck", 20e3)) && /quota reached/.test((await t.goal()).note || ""), "one that fails is tried once more, and then it's stuck on that", await t.how());
  check((await t.goal()).rounds <= upTo + 1 && (await still(t)), "with no round after round of failing", await t.how());

  // Antigravity says that its plan is used up as a reply, and ends the turn as any other.
  const used = (await t.goal()).rounds;
  rounds({ say: "\u26a0 Individual quota reached. Resets in 2h23m20s.", talks: true });
  await t.act({ do: "resume" });
  check(!!(await until(async () => (await t.goal()).state === "stuck")) && /quota reached/.test((await t.goal()).checks.at(-1).why) && (await t.goal()).rounds - used <= 4 && (await still(t)), "a reply that only says the plan is used up, again and again, has it stuck on that", await t.how());

  // ---------- with only booked work left, and at a limit ----------
  rounds({ say: "Booked the rest.", why: "1 warning left", ms: 300, call: ["ab_tasks", { book: [{ text: "Check the docs again", on: "tomorrow" }] }] });
  await t.act({ do: "resume" });
  const task = await until(async () => (await stateOf(get)).tasks?.find((x: Json) => x.text === "Check the docs again"));
  rounds({ say: "That one isn't due yet.", why: "1 warning left", talks: true, ms: 200 });
  const rests = await until(async () => ((await t.goal()).waits?.day && !(await t.thread()).busy ? t.goal() : null));
  check(!!task?.day && rests?.waits?.day === task.day && (await still(t)), "what's left is booked: it sleeps until that day", await t.how());
  rounds({ say: "One warning left.", why: "1 warning left", ms: 200 });
  await t.act({ do: "limit", limit: { rounds: 3 } });
  await t.say("Fix that last warning now, please.");
  const spent = await until(async () => ((await t.goal()).state === "over" ? t.goal() : null));
  check(!!spent && (await t.rests()) && (await still(t)), "at its limit, the round it's on is the last", await t.how());

  // ---------- stopped ----------
  rounds({ say: "One warning left.", why: "1 warning left", ms: 15e3 });
  await t.act({ do: "resume", limit: null });
  await until(async () => (await t.thread()).busy);
  await sleep(500);
  const cut = await t.stop();
  check(cut.status === 200 && !!(await until(async () => (await t.goal()).state === "paused" && !(await t.thread()).busy, 4000)) && (await still(t)), "Stop cuts the round it's on, and holds the goal until its person says", await t.how());

  if (ONE === "openclaw") {
    rounds({ say: "One warning left.", why: "1 warning left", ms: 2500 });
    await t.act({ do: "resume" });
    await until(async () => (await t.thread()).busy);
    await sleep(500);
    const at = (await t.goal()).rounds;
    gw.refuse("sessions.abort", "unauthorized");
    const no = await t.stop();
    gw.refuse("sessions.abort", null);
    check(no.status >= 400 && !!(await until(async () => (await t.goal()).rounds > at, 5000)) && (await t.goal()).state === "on", "a Stop its gateway refuses stops nothing: the round counts, and the goal goes on", JSON.stringify([no, at, await t.how()]));
    await t.stop();
    await t.rests();
  }

  // Between two of them: the next is on its way, or waits for the model picked meanwhile.
  rounds({ say: "One warning left.", why: "1 warning left", ms: 1500 });
  const said = heard(t.id).length;
  await t.act({ do: "resume" });
  await until(() => heard(t.id).length > said);
  const slow2 = await kit.slowly(t.id);
  const between = !!(await until(slow2.on));
  await sleep(300);
  const [n, done] = [(await t.goal()).rounds, (await t.thread()).messages.length];
  const stops = await t.stop();
  if (kit.apart) slow2.go();
  check(between && stops.status === 200 && !!(await until(async () => (await t.goal()).state === "paused" && !(await t.thread()).busy, 5000)) && (await sleep(2500), (await t.goal()).rounds === n && (await t.thread()).messages.length === done && !(await t.thread()).busy), "and between two of them, the next comes to nothing", JSON.stringify([between, stops, n, done, await t.how()]));
  if (!kit.apart) slow2.go();

  // ---------- taken off ----------
  rounds({ say: "One warning left.", why: "1 warning left", ms: 700 });
  await t.act({ do: "resume" });
  await t.more(1);
  await t.act({ do: "clear" });
  check((await t.rests()) && !(await t.thread()).goal && (await sleep(1000), !(await t.thread()).busy && !(await t.thread()).goal), "taken off, the round it's on is the last", await t.how());
  await t.say("Anything else?");
  await t.said(/^Done: Anything else/);
  check(/taken off/.test(prompts(t.id).at(-1)!.beside), "and its agent is told so with the next message", JSON.stringify(prompts(t.id).at(-1)));
  await t.say("/goal", { command: "goal" });
  check(!!(await t.said(/^No goal set/)), "/goal alone says that there's none");

  // Its thread has what its person wrote, once, and nothing of agentbook's own.
  const wrote = (await t.thread()).messages.filter((m: Json) => m.from === "human" && !/^\[News for your goal/.test(m.text)).map((m: Json) => m.text);
  check(wrote.length === new Set(wrote).size && !wrote.some((x: string) => /Goal check|agentbook asks|\[agentbook/.test(x)), "after all that, its thread shows what its person wrote once each, and none of what agentbook asked", JSON.stringify(wrote));
}

// Met in its first turn, which wasn't asked: one more round, and that's it.
async function atOnce(): Promise<void> {
  rounds({ say: "Done.", why: "the page has a title", end: "done" });
  const t = await start("The page has a title");
  await until(async () => (await t.goal()).state === "done");
  check((await t.goal()).checks?.length === 1 && (await t.goal()).rounds === 1 && heard(t.id).join("|") === [openGoal("The page has a title"), askMet("The page has a title")].join("|") && (await t.rests()), "met in its first turn, it's asked once, and done", await t.how());
}

// Blocked in its first turn: that's what it's stuck on, with no other round.
async function stuckAtOnce(): Promise<void> {
  rounds({ say: "There's no key for the shop.", why: "no key for the shop", end: "blocked" });
  const t = await start("The shop takes cards");
  check(!!(await until(async () => (await t.goal()).state === "stuck")) && (await t.goal()).rounds === 1 && heard(t.id).length === 1 && (await still(t)), "blocked in its first turn, it's stuck, and not asked again", await t.how());
}

// agentbook starts again, as it does with each update.
async function startsAgain(): Promise<void> {
  rounds({ say: "Started one on the old links.", why: "9 links left", call: ["ab_threads", { do: "start", agent: kit.name, prompt: "linger on the old links until links-done" }] });
  const t = await start("The links all work");
  await until(async () => ((s) => s.goal?.waits?.threads === 1 && !s.busy)(await t.thread()));
  const child = await until(async () => (await threads()).find((s) => s.started_from === t.id));
  const [n, at] = [(await t.goal()).rounds, prompts(t.id).length];
  rounds({ say: "3 links left.", why: "3 links left", ms: 400 });
  await restart();
  await sleep(3500);
  check(kit.commands.startsWith(`${(await t.commands()) || "none"}`), "its commands are there after a restart, before it's heard from", await t.commands());
  check((await t.goal()).state === "on" && (await t.goal()).rounds === n && prompts(t.id).length === at && !(await t.thread()).busy, "asleep as agentbook starts again, it sleeps on", await t.how());
  release("links-done");
  check(!!child && !!(await t.more(2)), "and what it waited for wakes it", await t.how());
  rounds({ say: "2 links left.", why: "2 links left", ms: 6000 });
  await t.more(1);
  await sleep(500);
  const was = (await t.goal()).rounds;
  rounds({ say: "1 link left.", why: "1 link left", ms: 400 });
  await restart();
  check(!!(await until(async () => (await t.goal()).rounds >= was + 2, 20e3)) && heard(t.id).some((x) => /restarted and cut your last turn off/.test(x)) === !kit.apart && (await t.goal()).state === "on", kit.apart ? "in the middle of a round as agentbook starts again, that round goes on, and the next follows" : "in the middle of a round as agentbook starts again, it carries on, and the rounds with it", await t.how());
  await t.act({ do: "pause" });
}

// Asked first, and turned down: that's for its person to get past.
async function denied(): Promise<void> {
  rounds({ say: "Edited it.", why: "1 warning left", ms: 200 });
  const t = await start("The readme says after", "ask");
  const ask = () => until(async () => (await stateOf(get)).questions?.find((q: Json) => q.post === t.id && !q.answered));
  const q = await ask();
  await post(`/api/questions/${q?.id}/answer`, { value: "deny" });
  check(!!q && !!(await until(async () => (await t.goal()).state === "stuck")) && /denied/.test((await t.goal()).note || (await t.goal()).checks?.at(-1)?.why || "") && (await still(t)), "what a round asks to do is denied, and the goal is stuck on that, rather than asked for again", await t.how());
  await t.say("Go ahead, edit it.");
  for (let i = 0; i < 2; i++) await post(`/api/questions/${(await ask())?.id}/answer`, { value: "allow" });
  check(!!(await until(async () => (await t.goal()).rounds >= 1)) && (await t.goal()).state === "on", "and what its person says sets it going again", await t.how());
  await t.act({ do: "pause" });
}

if (!ONE)
  await Promise.all(
    Object.keys(KITS).map(async (one) => {
      const p = spawn(process.execPath, [fileURLToPath(import.meta.url), one], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (out += d));
      const code = await new Promise((r) => p.once("close", r));
      console.log(`\n---------- ${one} ----------\n${out.trim()}`);
      if (code) failures++;
    }),
  );
else
  try {
    if (ONE === "openclaw") {
      fs.writeFileSync(path.join(FAKE, "state.json"), JSON.stringify({ agents: [{ id: "main", identity: { name: "Biscuit" }, workspace: path.join(HOME, "workspace") }], sessions: [], commands: [{ name: "goal", description: "Set the session's goal" }, { name: "compact", description: "Compact the session" }] }));
      gw = await startGateway({ dir: FAKE, token: TOKEN, tickMs: 500, plays: true });
      await gw.install(path.resolve(TEST, "..", "plugin", "openclaw"));
    }
    await begins();
    await req("POST", "/api/auth/test-person", { username: "owner" });
    await kit.ready?.();
    if (!(await until(async () => ((await stateOf(get)).agents || []).some((a: Json) => a.id === kit.agent), 20e3))) throw new Error(`no ${kit.agent}`);
    await goes();
    await atOnce();
    await stuckAtOnce();
    await kit.only?.();
    await startsAgain();
  } catch (e) {
    failures++;
    console.error("FAIL  crashed:", e);
  } finally {
    server!?.kill("SIGTERM");
    gw!?.close();
    await sleep(300);
  }
if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed (kept: ${HOME})` : "\nAll passed");
process.exit(failures ? 1 : 0);
