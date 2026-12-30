#!/usr/bin/env node
// Goals with Codex and with Hermes (their goal.ts): both go round after round by themselves, and agentbook holds them
// while a thread they started works, wakes them with what that one says, and has them stop and go on as their person
// asks. Against test/fake-codex.ts and test/fake-hermes.ts, whose rounds are as the real ones' were seen to be. The
// rules, and Claude Code: test/goals.ts.
// Run: node test/goal-agents.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCodexGoals } from "../plugin/cli/runtimes/codex/goal.ts";
import { connectWs } from "../plugin/cli/runtimes/kit/ws.ts";
import type { GoalRound } from "./fake-step.ts";
import { type Agentbook, spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { hermesHome } from "./harness-hermes.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-goal-agents-"));
const PORT = testPort(7300);
const URL = `http://127.0.0.1:${PORT}`;
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const project = path.join(HOME, "dev", "shop");
const hermes = hermesHome(HOME, project);
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
// What each one's rounds do (fake-step.ts).
const ROUNDS = { codex: path.join(HOME, "codex-goal.json"), hermes: path.join(HOME, "hermes-goal.json") };
const env: NodeJS.ProcessEnv = {
  ...process.env, ...hermes.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  AGENTBOOK_CODEX_SOCK: SOCK, AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl"),
  FAKE_GOAL: ROUNDS.hermes, AGENTBOOK_CODEX_BETWEEN_MS: "1000", AGENTBOOK_HERMES_JUDGE_MS: "2500",
  AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_SETTLE_MS: "2000", AGENTBOOK_GOAL_LOOK_MS: "500", AGENTBOOK_GOAL_APP_MS: "3000",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_CODEX", "CLAUDE_JOB_DIR"]) delete env[k];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until<T>(f: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 12e3): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) {
    const x = await f();
    if (x) return x;
  }
  return null;
}
let COOKIE = "";
async function req(method: string, p: string, body?: unknown): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), cookie: COOKIE }, body: body ? JSON.stringify(body) : undefined });
  if (!COOKIE) COOKIE = (r.headers.get("set-cookie") || "").split(";")[0];
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
}
const get = (p: string) => req("GET", p);
const post = (p: string, body?: unknown) => req("POST", p, body || {});
const lines = (file: string): Json[] => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);

// What agentbook said to each: its messages, and what it did with its goal, as "[goal …]".
// (A pause or a resume marked as its person's: Codex tells its agent of those, and of no other.)
const theirs = (id: string): number => lines(LOG).filter((e) => e.method === "thread/goal/set" && e.params.threadId === id && !e.params.objective && e.params.origin === "user").length;
const heard = {
  codex: (id: string): string[] =>
    lines(LOG).filter((e) => e.params?.threadId === id).flatMap((e) => {
      if (e.method === "turn/start" || e.method === "turn/steer") return [(e.params.input || []).map((i: Json) => i.text || "").join("\n")];
      if (e.method === "thread/goal/set") return [`[goal ${e.params.status}]${e.params.objective ? ` ${e.params.objective}` : ""}`];
      return e.method === "thread/goal/clear" ? ["[goal clear]"] : [];
    }),
  hermes: (id: string): string[] =>
    hermes.lines("calls.jsonl").filter((e) => e.method === "session/prompt" && e.params.sessionId === id).map((e) => {
      const text = e.params.prompt.map((c: Json) => c.text).join("\n");
      return text.replace(/^\/goal (wait|unwait|resume|clear)\b.*$/s, "[goal $1]").replace(/^\/goal -- /, "[goal active] ");
    }),
};
const ASLEEP = { codex: "[goal paused]", hermes: "[goal wait]" };
const AWAKE = { codex: "[goal active]", hermes: "[goal unwait]" };

type Name = "codex" | "hermes";
const WHO = { codex: "Codex", hermes: "Hermes" };
const checks = (name: Name) => (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${WHO[name]}: ${label}${!cond && extra ? `  [${String(extra).slice(0, 900)}]` : ""}`);
  if (!cond) failures++;
};
const roundsOf = (name: Name) => (r: GoalRound): void => {
  fs.writeFileSync(`${ROUNDS[name]}.t`, JSON.stringify(r));
  fs.renameSync(`${ROUNDS[name]}.t`, ROUNDS[name]);
};
// In the middle of a round that would go on for long, once the short one before is over.
async function inLongRound(rounds: (r: GoalRound) => void): Promise<void> {
  rounds({ say: "One left.", why: "1 left", ms: 18e3, gap: 100 });
  await sleep(3500);
}

async function goes(name: Name): Promise<void> {
  const who = WHO[name];
  const check = checks(name);
  const rounds = roundsOf(name);
  const GOAL = `${who} has every check passing`;
  rounds({ say: "Ran the tests: 2 of 12 fail.", why: "2 of 12 checks fail" });
  const made = await post("/api/launch", { agent: name, root: project, prompt: GOAL, goal: true, mode: "admin" });
  const id = (await until(async () => (await stateOf(get)).sessions?.find((s: Json) => s.goal?.text === GOAL)))?.id;
  check(made.status === 200 && !!id, "a thread starts as a goal", JSON.stringify(made));
  if (!id) return;
  const thread = () => get(`/api/sessions/${id}`);
  const goal = async (): Promise<Json> => (await thread()).goal || {};
  const act = (what: Json) => post(`/api/sessions/${id}/goal`, what);
  const has = (text: string) => heard[name](id).filter((x) => x.includes(text)).length;
  check(has(`[goal active] ${GOAL}`) === 1, "with its own /goal, and the goal alone", JSON.stringify(heard[name](id)));
  if (name === "hermes") {
    const beside = await until(() => hermes.lines("calls.jsonl").find((e) => e.cmd === "steer" && e.sessionId === id));
    check(beside?.running === true && /so you lead/.test(beside.guidance), "what it's told beside the goal steers its first round, rather than run ahead of it", JSON.stringify(beside));
  }

  // ---------- round after round ----------
  const g1 = await until(async () => ((await goal()).rounds >= 2 ? goal() : null));
  check(g1?.by === "you" && g1.state === "on" && g1.checks.at(-1).why === (name === "codex" ? "Ran the tests: 2 of 12 fail." : "2 of 12 checks fail"), "it goes on by itself, each round counted, with why it isn't there yet", JSON.stringify(g1));
  // (With longer between two rounds than either agent is asked how its threads stand.)
  rounds({ say: "Ran the tests: 2 of 12 fail.", why: "2 of 12 checks fail", ms: 150, gap: 700 });
  const seen: boolean[] = [];
  for (const end = Date.now() + 3000; Date.now() < end; await sleep(40)) seen.push((await thread()).busy);
  check(seen.length > 5 && seen.every(Boolean), "at work the whole time, not idle between two rounds", `${seen.filter((x) => !x).length} of ${seen.length} times idle`);
  const now = await thread();
  const says = (t: Json) => t.messages.filter((m: Json) => m.from === "agent");
  check(says(now).length >= now.goal.rounds && now.goal.checks.every((c: Json) => c.did === "changed"), "each round's words are on its thread, and what it did counts", JSON.stringify([says(now).length, now.goal]));
  rounds({ say: "Ran the tests: 2 of 12 fail.", why: "2 of 12 checks fail", ms: 2500 });
  const tools = async (): Promise<number> => (await get(`/api/sessions/${id}/steps`)).steps.filter((x: Json) => x.kind === "tool").length;
  check(await until(async () => (await tools()) > (await goal()).rounds, 5000), "and so are its steps, while it's under way", JSON.stringify([await tools(), (await goal()).rounds]));
  if (name === "hermes") {
    rounds({ say: "[SILENT]", why: "2 of 12 checks fail" });
    const from = (await goal()).rounds;
    await until(async () => (await goal()).rounds >= from + 3);
    check(!says(await thread()).some((m: Json) => /SILENT/.test(m.text)), "but not what it says to nobody", JSON.stringify(says(await thread()).slice(-3)));
  }
  check((await thread()).messages.filter((m: Json) => m.from === "human").length === 1, "and what starts a round isn't its person's words", JSON.stringify((await thread()).messages.map((m: Json) => [m.from, m.text?.slice(0, 80)])));

  // ---------- asleep while a thread it started works ----------
  rounds({ say: "Started one on the cart tests.", why: "2 of 12 checks fail", call: ["ab_threads", { do: "start", agent: "Codex", prompt: `linger on ${who}'s cart tests` }] });
  const child = await until(async () => (await stateOf(get)).sessions?.find((s: Json) => s.started_from === id));
  check(!!child, "a round starts a thread", JSON.stringify(name === "codex" ? lines(LOG).filter((e) => e.call) : hermes.lines("calls.jsonl").filter((e) => e.cmd === "call")));
  const asleep = await until(async () => {
    const t = await thread();
    return t.goal.waits?.threads === 1 && !t.busy ? t : null;
  }, 6000);
  check(asleep?.goal.state === "on" && has(ASLEEP[name]) === 1, "its rounds stop while that one works, and the goal says it waits for 1 thread", JSON.stringify([(await thread()).busy, await goal(), heard[name](id)]));
  const n = (await goal()).rounds;
  await sleep(700);
  check((await goal()).rounds === n, "with no round of only waiting", JSON.stringify([n, (await goal()).rounds]));

  // ---------- and woken with what it says ----------
  const news = await until(() => heard[name](id).find((x) => /News for your goal/.test(x)), 10e3);
  check(new RegExp(`finished its turn: "Done: linger on ${who}'s cart tests`).test(news || ""), "that one ends its turn, and it's woken with what it said", news);
  if (name === "codex") check(theirs(id) === 0, "and its agent isn't told that its person paused anything", String(theirs(id)));
  rounds({ say: "All 12 pass.", why: "npm test printed 12 passed", end: "done", ms: 600 });
  const done = await until(async () => ((await goal()).state === "done" ? thread() : null));
  check(!!done && done.goal.checks.at(-1).met && done.goal.rounds > n && has(AWAKE[name]) >= 1, "its rounds go on, and it's done once it says so", JSON.stringify([await goal(), heard[name](id)]));
  check(await until(async () => !(await thread()).busy), "and its turn is over");
  const met = await goal();
  await post(`/api/sessions/${id}/messages`, { text: "Thanks, that's all for now." });
  const replied = await until(async () => {
    const t = await thread();
    return !t.busy && t.messages.some((m: Json) => m.from === "agent" && /that's all for now/.test(m.text || ""));
  });
  await sleep(300);
  const kept = await goal();
  check(replied && kept.state === "done" && kept.rounds === met.rounds && kept.checks.length === met.checks.length && kept.checks.at(-1).why === met.checks.at(-1).why, "an ordinary turn after that is no round of it", JSON.stringify([replied, met, kept]));

  // ---------- another goal, paused, and gone on with ----------
  rounds({ say: "Two warnings left.", why: "2 warnings left", ms: 500 });
  check((await act({ do: "set", text: `${who}'s docs build clean` })).status === 200 && !!(await until(async () => (await goal()).rounds >= 1 && (await goal()).text === `${who}'s docs build clean`)), "it takes another goal", JSON.stringify([await goal(), heard[name](id).slice(-3)]));
  const slept = has(ASLEEP[name]);
  await act({ do: "pause" });
  check(!!(await until(async () => !(await thread()).busy && has(ASLEEP[name]) > slept)) && (await goal()).state === "paused", "Pause has the round it's on be the last", JSON.stringify([(await thread()).busy, await goal(), heard[name](id).slice(-3)]));
  const at = (await goal()).rounds;
  await sleep(700);
  check((await goal()).rounds === at, "and it stays that way");
  await act({ do: "resume" });
  check(!!(await until(async () => (await goal()).rounds > at)) && (await goal()).state === "on", "Resume has it go on", JSON.stringify([await goal(), heard[name](id).slice(-4)]));
  if (name === "codex") check(theirs(id) === 2, "and both are its person's doing, to its agent", String(theirs(id)));
  if (name === "codex") {
    // Codex lets go of a thread nobody has open, and says how its goal stood as it loads it again.
    await act({ do: "pause" });
    await until(async () => !(await thread()).busy);
    await post(`/api/sessions/${id}/messages`, { text: "unload, please" });
    await until(() => lines(LOG).some((e) => e.method === "turn/start" && e.params.threadId === id && /unload/.test(JSON.stringify(e.params.input))));
    await until(async () => !(await thread()).busy);
    await sleep(300);
    const from = (await goal()).rounds;
    await act({ do: "resume" });
    check(!!(await until(async () => (await goal()).rounds > from + 1)) && (await goal()).state === "on", "one it had let go of goes on too, and isn't paused by what it says of before", JSON.stringify([from, await goal(), heard[name](id).slice(-4)]));
  }

  // ---------- other words while it sleeps ----------
  const dozes = async (): Promise<Json | null> => {
    const t = await thread();
    return t.goal?.state === "on" && t.goal.waits?.threads === 1 && !t.busy ? t : null;
  };
  rounds({ say: "Started one on the guides.", why: "2 warnings left", call: ["ab_threads", { do: "start", agent: "Codex", prompt: `slow read of ${who}'s guides` }] });
  const reader = await until(async () => (await stateOf(get)).sessions?.find((s: Json) => s.started_from === id && s.id !== child?.id));
  await until(dozes);
  rounds({ say: "Two warnings left.", why: "2 warnings left", ms: 300 });
  const naps = has(ASLEEP[name]);
  const words = `${who}'s docs and guides build clean`;
  await act({ do: "words", text: words });
  check(!!(await until(async () => has(words) >= 1 && has(ASLEEP[name]) > naps && dozes())) && (await goal()).text === words, "other words while a thread of its works: it takes them, and sleeps again", JSON.stringify([await goal(), (await thread()).busy, heard[name](id).slice(-4)]));
  // (The page can hear a moment late that the round with those words began.)
  await sleep(800);
  await until(dozes);
  const still = (await goal()).rounds;
  await sleep(1200);
  check((await goal()).rounds === still && !(await thread()).busy, "with no round after round meanwhile", JSON.stringify([still, await goal()]));
  await post(`/api/sessions/${reader?.id}/stop`);
  check(!!(await until(async () => (await goal()).rounds > still + 1)), "and goes on once its person stops that thread", JSON.stringify([still, await goal(), heard[name](id).slice(-4)]));

  // ---------- its person answers before the round that asks is over ----------
  const cant = name === "hermes" ? "needs_user" : "blocked";
  const asked = async (title: string) => (await stateOf(get)).questions?.find((q: Json) => q.post === id && q.title === title);
  rounds({ say: "Which docs host?", why: `${who} waits for an answer`, end: cant, ms: 1200, call: ["ab_ask", { question: `${who}: which docs host?`, options: ["Ours", "Theirs"] }] });
  const quick = await until(() => asked(`${who}: which docs host?`));
  rounds({ say: "Two warnings left.", why: "2 warnings left", ms: 500 });
  await post(`/api/questions/${quick?.id}/answer`, { value: "Ours" });
  const then = await until(async () => ((await goal()).checks?.at(-1).why.includes("waits for an answer") || /docs host/.test((await goal()).checks?.at(-1).why) ? (await goal()).rounds : null));
  check(!!(await until(async () => (await goal()).rounds > (then || 0) + 1)) && (await goal()).state === "on", "an answer that comes before its round is over has it go on, though that round ends saying it can't", JSON.stringify([then, await goal(), heard[name](id).slice(-4)]));

  // ---------- and after ----------
  rounds({ say: "Which theme?", why: `${who} waits for another answer`, end: cant, ms: 300, call: ["ab_ask", { question: `${who}: which theme?`, options: ["Light", "Dark"] }] });
  const slow = await until(() => asked(`${who}: which theme?`));
  await until(async () => !(await thread()).busy);
  await sleep(500);
  check(!!slow && (await goal()).state === "on" && !(await thread()).busy, "one it has no answer to yet puts it to sleep, and it isn't stuck", JSON.stringify([await goal(), (await thread()).busy]));
  const by = (await goal()).rounds;
  rounds({ say: "Two warnings left.", why: "2 warnings left", ms: 500 });
  await post(`/api/questions/${slow?.id}/answer`, { value: "Dark" });
  check(!!(await until(async () => (await goal()).rounds > by + 1)) && (await goal()).state === "on", "and the answer has it go on", JSON.stringify([by, await goal(), heard[name](id).slice(-4)]));

  // ---------- one that can't be met ----------
  rounds({ say: "The key for the docs host is gone.", why: "there's no key for the docs host", end: "blocked", ms: 300 });
  const stuck = await until(async () => ((await goal()).state === "stuck" ? thread() : null));
  check(!!stuck && /key/.test(stuck.goal.note || stuck.goal.checks.at(-1).why), "blocked is Stuck, with why", JSON.stringify(await goal()));
  check(!!(await until(async () => (await stateOf(get)).sessions?.find((s: Json) => s.id === id)?.effective === "needs")), "and on Needs you");
  rounds({ say: "One warning left.", why: "1 warning left", ms: 400 });
  await until(async () => !(await thread()).busy);
  const was = (await goal()).rounds;
  await post(`/api/sessions/${id}/messages`, { text: "It's in the Vault now, as DOCS_KEY." });
  check(!!(await until(async () => (await goal()).state === "on" && (await goal()).rounds > was)), "its person's answer sets it going again", JSON.stringify([await goal(), heard[name](id).slice(-4)]));

  // ---------- with only booked work left ----------
  // Neither agent ends a round without a look at its files first: the third in a row is the last until that day.
  rounds({ say: "Booked the rest.", why: "1 warning left", ms: 300, call: ["ab_tasks", { book: [{ text: `Check ${who}'s docs again`, on: "tomorrow" }] }] });
  const task = await until(async () => (await stateOf(get)).tasks?.find((t: Json) => t.text === `Check ${who}'s docs again`));
  rounds({ say: "That one isn't due yet.", why: "1 warning left", looks: true, ms: 200 });
  const from = (await goal()).rounds;
  const rests = await until(async () => ((await goal()).waits?.day && !(await thread()).busy ? goal() : null), 12e3);
  check(!!task?.day && rests?.waits?.day === task.day && rests.checks.at(-1).did === "waited" && rests.rounds - from >= 2 && rests.rounds - from <= 5, "what's left is booked, and it only looks round after round: it sleeps until that day", JSON.stringify([task, from, await goal()]));
  await sleep(1000);
  check((await goal()).rounds === rests?.rounds, "with no round after that", JSON.stringify([rests?.rounds, await goal()]));
  rounds({ say: "One warning left.", why: "1 warning left", ms: 400 });
  await post(`/api/sessions/${id}/messages`, { text: "Fix that last warning now, please." });
  check(!!(await until(async () => (await goal()).rounds > (rests?.rounds || 0) + 1 && !(await goal()).waits)), "and what its person writes has it go on before then", JSON.stringify([rests?.rounds, await goal(), heard[name](id).slice(-4)]));

  // ---------- stopped, and cleared ----------
  // Two rounds from now, each as `r` says: `after` that one is over.
  const twoOn = async (r: GoalRound, after: number) => {
    rounds({ say: "One warning left.", why: "1 warning left", ...r });
    const from = (await goal()).rounds;
    await until(async () => (await goal()).rounds > from + 1);
    await sleep(after);
  };
  await inLongRound(rounds);
  const cut = await post(`/api/sessions/${id}/stop`);
  check(cut.status === 200 && !!(await until(async () => (await goal()).state === "paused" && !(await thread()).busy, 4000)), "Stop cuts the round it's on, and pauses the goal until its person says", JSON.stringify([cut, await goal(), (await thread()).busy]));
  await sleep(700);
  check(!(await thread()).busy, "and nothing starts by itself after that");
  const before = (await goal()).rounds;
  rounds({ say: "One warning left.", why: "1 warning left", ms: 400 });
  await act({ do: "resume" });
  check(!!(await until(async () => (await goal()).rounds > before + 1)) && (await goal()).state === "on", "Resume a moment after has it go on, round after round", JSON.stringify([before, await goal(), heard[name](id).slice(-4)]));
  // (Hermes counts a round once its judge is through: the next one is short, and that one's judge at it by then.)
  await twoOn({ ms: 150, gap: 900 }, name === "hermes" ? 400 : 100);
  const between = await post(`/api/sessions/${id}/stop`);
  check(between.status === 200 && !!(await until(async () => (await goal()).state === "paused" && !(await thread()).busy, 3000)), "Stop between two rounds, when there's no turn to stop, stops it too", JSON.stringify([between, await goal(), (await thread()).busy]));
  const last = (await goal()).rounds;
  await sleep(1500);
  check((await goal()).rounds === last && (await goal()).state === "paused" && !(await thread()).busy, "with none after that", JSON.stringify([last, await goal(), (await thread()).busy]));
  await act({ do: "resume" });
  await twoOn({ ms: 3000, gap: 100 }, 1000);
  await act({ do: "clear" });
  const rest = await post(`/api/sessions/${id}/stop`);
  check(rest.status === 200 && !!(await until(async () => !(await thread()).busy, 1200)), "taken off in the middle of a round, Stop ends that round too", JSON.stringify([rest, (await thread()).busy]));
  check(!!(await until(() => has("[goal clear]"))) && !(await thread()).goal, "and its agent has none either", JSON.stringify(heard[name](id).slice(-3)));
  await sleep(1500);
  check(!(await thread()).goal && !(await thread()).busy, "and what that one still said of it brings none back", JSON.stringify([await goal(), (await thread()).busy]));
}

// agentbook-cli starts again, as it does with each update, while goals are on. Codex's daemon goes on meanwhile, but has let
// go of the thread, as after the computer started again. Hermes's gateway goes on too.
async function startsAgain(names: Name[]): Promise<void> {
  const all = await Promise.all(names.map(async (name) => {
    const who = WHO[name];
    const rounds = roundsOf(name);
    const GOAL = `${who}'s links all work`;
    rounds({ say: "Started one on the old links.", why: "9 links left", call: ["ab_threads", { do: "start", agent: "Codex", prompt: `slow walk through ${who}'s old links` }] });
    await post("/api/launch", { agent: name, root: project, prompt: GOAL, goal: true, mode: "admin" });
    const id = (await until(async () => (await stateOf(get)).sessions?.find((s: Json) => s.goal?.text === GOAL)))?.id as string;
    const thread = () => get(`/api/sessions/${id}`);
    const goal = async (): Promise<Json> => (await thread()).goal || {};
    const child = await until(async () => (await stateOf(get)).sessions?.find((s: Json) => s.started_from === id));
    await until(async () => ((t: Json) => t.goal?.waits?.threads === 1 && !t.busy)(await thread()));
    if (name === "codex") {
      await post(`/api/sessions/${id}/messages`, { text: "unload, please" });
      await until(async () => (await thread()).messages.some((m: Json) => m.from === "agent" && /unload/.test(m.text || "")) && !(await thread()).busy);
    }
    rounds({ say: "3 links left.", why: "3 links left", ms: 300 });
    return { name, check: checks(name), rounds, id, thread, goal, child, at: Number((await goal()).rounds || 0) };
  }));
  await restart();
  await sleep(3500);
  await Promise.all(all.map(async ({ name, check, rounds, id, thread, goal, child, at }) => {
    const t = await thread();
    check(t.goal?.state === "on" && t.goal.waits?.threads === 1 && !t.busy && (t.goal.rounds || 0) === at, "asleep as agentbook starts again, it sleeps on", JSON.stringify([at, t.busy, t.goal, heard[name](id).slice(-4)]));
    await post(`/api/sessions/${child?.id}/stop`);
    check(!!(await until(async () => (await goal()).rounds > at + 1, 20e3)) && (await goal()).state === "on", "and what it waited for wakes it", JSON.stringify([at, await goal(), (await thread()).busy, heard[name](id).slice(-4)]));
    rounds({ say: "2 links left.", why: "2 links left", ms: 2500, gap: 100 });
    const from = (await goal()).rounds;
    await until(async () => (await goal()).rounds > from + 1);
  }));
  await sleep(700);
  const was = await Promise.all(all.map(async ({ goal }) => (await goal()).rounds as number));
  for (const { rounds } of all) rounds({ say: "1 link left.", why: "1 link left", ms: 300 });
  await restart();
  await Promise.all(all.map(async ({ name, check, id, thread, goal }, i) => {
    check(!!(await until(async () => (await goal()).rounds > was[i] + 2, 40e3)) && (await goal()).state === "on", "in the middle of a round as agentbook starts again, it goes on", JSON.stringify([was[i], await goal(), (await thread()).busy, heard[name](id).slice(-4)]));
    const cut = await post(`/api/sessions/${id}/stop`);
    check(cut.status === 200 && !!(await until(async () => (await goal()).state === "paused" && !(await thread()).busy, 4000)), "and Stop ends that round, and the goal with it", JSON.stringify([cut, await goal(), (await thread()).busy]));
    const last = (await goal()).rounds;
    await sleep(1500);
    check((await goal()).rounds === last && !(await thread()).busy, "with none after that either", JSON.stringify([last, await goal(), (await thread()).busy]));
    all[i].rounds({ say: "1 link left.", why: "1 link left", ms: 300 });
    await post(`/api/sessions/${id}/goal`, { do: "resume" });
    await until(async () => (await goal()).rounds > last);
    await inLongRound(all[i].rounds);
  }));
  // And in a long one, which its agent goes on with meanwhile.
  await restart();
  await Promise.all(all.map(async ({ check, id, thread, goal }) => {
    const on = await until(async () => (await thread()).busy, 10e3);
    const cut = await post(`/api/sessions/${id}/stop`);
    check(on && cut.status === 200 && !!(await until(async () => (await goal()).state === "paused" && !(await thread()).busy, 5000)), "started again in the middle of a long one, Stop cuts that round too", JSON.stringify([on, cut, await goal(), (await thread()).busy]));
    const last = (await goal()).rounds;
    await sleep(1500);
    check((await goal()).rounds === last && (await goal()).state === "paused" && !(await thread()).busy, "and no round follows", JSON.stringify([last, await goal(), (await thread()).busy]));
  }));
}

// What happens in Hermes itself in the middle of a round it started: the goal is taken off there, and Hermes quits, with
// nothing of its own to go on with a goal then.
async function inHermes(): Promise<void> {
  const check = checks("hermes");
  const rounds = roundsOf("hermes");
  const inRound = async (text: string): Promise<{ id: string; goal: () => Promise<Json> }> => {
    rounds({ say: "4 links left.", why: "4 links left", ms: 2500, gap: 100 });
    await post("/api/launch", { agent: "hermes", root: project, prompt: text, goal: true, mode: "admin" });
    const id = (await until(async () => (await stateOf(get)).sessions?.find((s: Json) => s.goal?.text === text)))?.id as string;
    const goal = async (): Promise<Json> => (await get(`/api/sessions/${id}`)).goal || {};
    await until(async () => (await goal()).rounds >= 1);
    await sleep(700);
    return { id, goal };
  };
  const one = await inRound("The header's links all work");
  hermes.db.prepare("UPDATE state_meta SET value = json_set(value, '$.status', 'cleared') WHERE key = ?").run(`goal:${one.id}`);
  const thread = () => get(`/api/sessions/${one.id}`);
  await until(async () => !(await thread()).goal);
  const on = (await thread()).busy;
  const cut = await post(`/api/sessions/${one.id}/stop`);
  check(on && cut.status === 200 && !!(await until(async () => !(await thread()).busy, 1200)), "its goal taken off there in the middle of a round, Stop ends that round", JSON.stringify([on, cut, (await thread()).busy]));

  const { goal } = await inRound("The footer's links all work");
  const was = (await goal()).rounds;
  process.kill(hermes.lines("calls.jsonl").filter((e) => e.method === "initialize").at(-1)!.pid, "SIGKILL");
  hermes.db.prepare("DELETE FROM session_turn_leases").run(); // (as they run out)
  rounds({ say: "3 links left.", why: "3 links left", ms: 300 });
  check(await until(async () => (await goal()).rounds > was + 2, 40e3), "gone in the middle of a round, it goes on with the goal once it's back", JSON.stringify([was, await goal()]));

  // What's written in the middle of a long round waits for that one's end, which Stop brings.
  const three = await inRound("The sidebar's links all work");
  await inLongRound(rounds);
  await restart();
  const it = () => get(`/api/sessions/${three.id}`);
  await until(async () => (await it()).busy, 10e3);
  await post(`/api/sessions/${three.id}/messages`, { text: "And the ones in the menu?" });
  const got = await until(() => hermes.lines("calls.jsonl").some((e) => e.cmd === "steer" && e.sessionId === three.id && /in the menu/.test(e.guidance)));
  await post(`/api/sessions/${three.id}/stop`);
  const answered = await until(async () => ((t: Json) => !t.busy && t.messages.some((m: Json) => m.from === "agent" && /^Done: And the ones in the menu/.test(m.text || "")))(await it()), 6000);
  check(got && answered && (await three.goal()).state === "paused", "agentbook started again in the middle of one, what's written then reaches Hermes, and is answered once Stop has cut that round", JSON.stringify([got, answered, await three.goal(), (await it()).messages.slice(-3)]));
  const bare = hermes.lines("calls.jsonl").filter((e) => e.method === "session/load" && e.params.sessionId === three.id);
  await post(`/api/sessions/${three.id}/messages`, { text: "Thanks." });
  const tooled = await until(() => hermes.lines("calls.jsonl").filter((e) => e.method === "session/load" && e.params.sessionId === three.id).slice(bare.length).some((e) => e.params.mcpServers.length));
  check(bare.at(-1)?.params.mcpServers.length === 0 && tooled, "its session opened with the tools it had, and gets agentbook's again before its next turn", JSON.stringify(bare.map((e) => e.params.mcpServers.length)));
  // An older Hermes, which nothing can join: the goal is held, and the round is the last.
  fs.writeFileSync(path.join(hermes.FAKE, "no-attach"), "");
  const four = await inRound("The search box's links all work");
  await until(async () => (await get(`/api/sessions/${four.id}`)).busy);
  const left = await post(`/api/sessions/${four.id}/stop`);
  const over = await until(async () => (await four.goal()).state === "paused" && !(await get(`/api/sessions/${four.id}`)).busy, 6000);
  const count = (await four.goal()).rounds;
  await sleep(1500);
  check(left.status === 200 && over && (await four.goal()).rounds === count && (await four.goal()).state === "paused", "a Hermes that has no way in for that ends the round by itself, and none follows", JSON.stringify([left, over, await four.goal()]));
}

// One typed in Hermes's own terminal, which was closed in the middle of a round: the goal is on in Hermes, and nothing goes
// on with it. Then it's opened there again, and closed again.
async function leftThere(): Promise<void> {
  const check = checks("hermes");
  const id = "cli_1";
  const GOAL = "The login test passes";
  const now = () => Date.now() / 1000;
  const set = now();
  const row = (rounds: number) => JSON.stringify({ goal: GOAL, status: "active", created_at: set, turns_used: rounds, max_turns: 250, last_turn_at: now(), last_verdict: "continue", last_reason: `${9 - rounds} fail` });
  const says = (role: string, content: string, kind: string | null = null) => {
    hermes.db.prepare("INSERT INTO messages (session_id, role, content, timestamp, display_kind, finish_reason) VALUES (?, ?, ?, ?, ?, ?)").run(id, role, content, now(), kind, role === "assistant" ? "stop" : null);
    hermes.db.prepare("UPDATE sessions SET last_activity_at = ? WHERE id = ?").run(now(), id);
  };
  const at = async (): Promise<Json> => {
    const { goal, busy } = await get(`/api/sessions/${id}`);
    return { state: goal?.state, by: goal?.by, rounds: goal?.rounds, busy: !!busy, listed: (await stateOf(get)).sessions?.find((s: Json) => s.id === id)?.effective };
  };
  const stands = (want: Json, ms = 8000) => until(async () => ((x: Json) => Object.keys(want).every((k) => x[k] === want[k]))(await at()), ms);
  hermes.db.prepare("INSERT INTO state_meta (key, value) VALUES (?, ?)").run(`goal:${id}`, row(2));
  const on = await stands({ state: "on", by: "app", listed: "working" });
  const held = await stands({ state: "paused", by: "app", busy: false, listed: "idle" });
  const told = heard.hermes(id).concat(hermes.lines("calls.jsonl").filter((e) => e.cmd === "chat" && e.args.includes(id)).map((e) => e.text));
  check(on && held && !told.length, "typed in its own terminal, which was closed since, a goal is on hold and its thread not at work, and Hermes isn't told", JSON.stringify([on, await at(), told]));

  says("user", `[Continuing toward your standing goal]\nGoal: ${GOAL}`, "internal_notification");
  hermes.db.prepare("INSERT INTO session_turn_leases (conversation_id, holder, expires_at) VALUES (?, 'terminal', ?)").run(id, now() + 60);
  check(await stands({ state: "on", busy: true, listed: "working" }), "and on again as it goes on there", JSON.stringify(await at()));
  says("assistant", "Fixed one more.");
  hermes.db.prepare("UPDATE state_meta SET value = ? WHERE key = ?").run(row(3), `goal:${id}`);
  hermes.db.prepare("DELETE FROM session_turn_leases WHERE conversation_id = ?").run(id);
  const again = (await stands({ rounds: 3 })) && (await stands({ state: "paused", busy: false }, 12e3));
  const resumed = await post(`/api/sessions/${id}/goal`, { do: "resume" });
  const wake = await until(() => hermes.lines("calls.jsonl").find((e) => e.cmd === "chat" && e.args.includes(id)));
  check(again && resumed.status === 200 && /owner resumed your goal\. Go on with it\./.test(wake?.text || "") && (await at()).state === "on", "Resume has it go on from here", JSON.stringify([again, resumed, wake, await at()]));
}

// One set in another app of Codex's, whose next round is long in coming: Codex isn't told it's on hold here, so it comes.
async function comesLate(): Promise<void> {
  const check = checks("codex");
  roundsOf("codex")({ say: "Two fail.", ms: 300, gap: 8000 });
  const answers = new Map<number, (r: Json) => void>();
  const app = await connectWs(SOCK, { onMessage: (text) => ((m: Json) => !m.method && answers.get(m.id)?.(m.result))(JSON.parse(text)) });
  const call = (method: string, params: Json) => new Promise<Json>((r) => (answers.set(answers.size + 1, r), app.send(JSON.stringify({ id: answers.size, method, params }))));
  await call("initialize", { clientInfo: { name: "app", version: "1" } });
  const { id } = (await call("thread/start", { cwd: project })).thread;
  await call("thread/goal/set", { threadId: id, objective: "The footer fits on a phone", status: "active", origin: "user" });
  const thread = () => get(`/api/sessions/${id}`);
  const held = await until(async () => ((t: Json) => t.goal?.state === "paused" && t.goal.by === "app" && !t.busy && t)(await thread()), 9000);
  const on = held && (await until(async () => ((t: Json) => t.goal?.state === "on" && t.goal.rounds > held.goal.rounds)(await thread()), 9000));
  const told = heard.codex(id).filter((x) => x === "[goal paused]");
  check(held && on && !told.length, "set in another app of its, a goal with nothing on for a while is on hold here alone, and on again with its next round", JSON.stringify([held?.goal, (await thread()).goal, told]));
  await call("thread/goal/clear", { threadId: id });
  app.close();
}

// Codex says how a goal stood as it loads its thread, which can be for that goal to go on: held till then, by an
// agentbook-cli that has started again since and so doesn't know.
async function loads(): Promise<void> {
  const said: Json[] = [];
  const goal = (status: string) => ({ objective: "The links all work", status, createdAt: 1, updatedAt: 1 });
  const s = { id: "t", goal: { text: "The links all work", state: "on" } };
  const goals = createCodexGoals({
    ctx: () => ({ state: { sessions: { t: s } }, emit: (e: Json) => said.push(e) }),
    call: async (_method: string, p: Json) => ({ goal: goal(p.status) }),
    follow: async () => goals.heard("t", goal("paused")),
    loaded: () => false,
  } as unknown as Parameters<typeof createCodexGoals>[0]);
  await goals.driver.go!(s as unknown as Parameters<NonNullable<typeof goals.driver.go>>[0]);
  checks("codex")(said.length === 1 && said[0].goal.state === "on", "what it says of before as it loads the thread isn't its person pausing the goal", JSON.stringify(said));
}

let server: Agentbook | null = null;
const begins = async (): Promise<void> => {
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 30e3);
};
const ends = async (): Promise<void> => {
  const gone = new Promise((r) => server!.once("exit", r));
  server!.kill("SIGTERM");
  await gone;
};
async function restart(): Promise<void> {
  await ends();
  await begins();
}
const daemon = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore", env: { ...process.env, FAKE_GOAL: ROUNDS.codex, FAKE_GOAL_START_MS: "300" } });
try {
  await until(() => fs.existsSync(SOCK));
  await begins();
  await req("POST", "/api/auth/test-person", { username: "owner" });
  await until(async () => ((await stateOf(get)).agents || []).length >= 2 || null, 15e3);
  const only = process.env.ONLY;
  const names = (["codex", "hermes"] as const).filter((x) => !only || x === only);
  if (names.includes("codex")) await loads();
  await Promise.all(names.map((x) => goes(x).catch((e) => {
    failures++;
    console.log(`FAIL  ${x} ran to its end  [${(e as Error).stack}]`);
  })));
  await startsAgain(names);
  if (names.includes("hermes")) await inHermes();
  await Promise.all([names.includes("codex") && comesLate(), names.includes("hermes") && leftThere()]);
} catch (e) {
  failures++;
  console.log(`FAIL  ran to its end  [${(e as Error).stack}]`);
} finally {
  if (server) await ends();
  daemon.kill();
  hermes.db.close();
  if (!process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
  else console.log(HOME);
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
