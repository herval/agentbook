#!/usr/bin/env node
// Goals (plugin/shared/goals.ts, plugin/cli/goals.ts): a thread given an end instead of a step, run by its agent's own
// /goal. The rules (what /goal … asks for, its limits, when it goes nowhere, what its bar says), and a Claude Code
// thread from its start to its goal met, with the real hooks and a transcript as Claude Code 2.1.358 writes it: its
// rounds held while a thread it started is at work, woken with what that one says, paused, resumed, over its limit,
// stuck, given other words, cleared, and typed in a terminal. Leads, and what they ask first: test/leads.ts.
// Run: node test/goals.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alike, checked, goalAfter, goalAsk, goalCommand, goalHeader, goalIn, goalNow, goalOpen, goalSpan, goalSpent, goalWhy, goalWord, goesNowhere, leadFacts, leads, limited, limitFrom, limitHit, newGoal, newsLines, reasonsBefore, sameGoal } from "../plugin/shared/goals.ts";
import type { Goal, GoalCheck } from "../plugin/shared/goals.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { type ClaudeGoal, claudeGoals, until } from "./harness-goals.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. The rules ----------
{
  const does = (t: string) => goalAsk(t)?.do;
  check(goalAsk("/goal The tests pass")?.do === "set" && (goalAsk("/goal The tests pass") as Json).text === "The tests pass", "/goal and words set one");
  check(["clear", "stop", "off", "reset", "none", "cancel", "CLEAR"].every((w) => does(`/goal ${w}`) === "clear"), "Claude Code's words that clear one do");
  check(does("/goal") === "show" && does("/goal status") === "show" && does("/goal pause") === "pause" && does("/goal resume") === "resume", "alone it asks how the goal stands, and pause and resume are themselves");
  check(does("/goals now") === undefined && does("set a /goal") === undefined && does("") === undefined, "and nothing else is one");
  check((goalAsk("/goal -- stop") as Json).text === "stop" && goalCommand("stop", { dashes: true }) === "/goal -- stop", "a goal that starts with one of those words goes after dashes");
  check(sameGoal("All  tests\npass ", "All tests pass") && !sameGoal("All tests pass", "No test fails"), "two goals are the same however they're spaced");

  const at = "2026-12-29T10:00:00.000Z";
  const on = newGoal("Every check passes", "you", at);
  const c = (why: string, did: GoalCheck["did"], i = 0): GoalCheck => ({ at: new Date(Date.parse(at) + i * 60e3).toISOString(), met: false, why, did });
  check(goalOpen(on) && leads({ goal: on }) && !leads({ goal: { ...on, by: "app" } }) && !leads({ goal: goalIn(on, "done") }), "a thread leads by an open goal its person set here, not by one set in the agent's app, nor by one that's met");
  check(goesNowhere([c("a", "talked"), c("b", "talked"), c("c", "talked")]) && !goesNowhere([c("a", "talked"), c("b", "ran"), c("c", "talked")]), "three rounds in a row that only talked go nowhere");
  const same = "The run on main still fails: two tests in cart.ts time out";
  check(goesNowhere([1, 2, 3, 4, 5].map((i) => c(same, "ran", i))) && !goesNowhere([1, 2, 3, 4].map((i) => c(same, "ran", i))), "so do five with one reason that changed nothing");
  check(!goesNowhere([1, 2, 3, 4, 5].map((i) => c(same, i === 3 ? "changed" : "ran", i))), "not when one of them changed a file");
  check(!goesNowhere([24, 21, 19, 15, 12].map((n, i) => c(`A run takes ${n} minutes, and the goal is under 10`, "ran", i))), "nor when the number in the reason moves");
  check(alike(same, "Two tests in cart.ts still time out, so the run on main fails") && !alike(same, "The importer's docs have no example yet"), "two reasons are one when most of their words are");

  const ten = limited(on, { rounds: 10 }, at);
  check(!limitHit({ ...ten, rounds: 9 }) && limitHit({ ...ten, rounds: 10 }) === "rounds", "a limit counts rounds");
  const later = limited({ ...on, rounds: 7, tokens: 5000 }, { rounds: 10, tokens: 1000 }, at);
  check(!limitHit({ ...later, rounds: 16, tokens: 5900 }) && limitHit({ ...later, rounds: 17 }) === "rounds" && limitHit({ ...later, rounds: 8, tokens: 6000 }) === "tokens", "from when it's set, not from the goal's start");
  check(limitHit(limited(on, { ms: 3600e3 }, at), Date.parse(at) + 3601e3) === "ms", "and time");
  check(limitFrom({ rounds: "40", tokens: -1, x: 3 })?.rounds === 40 && limitFrom({ rounds: 0 }) === null && limitFrom(null) === null, "a limit is whole numbers above nothing, or none");
  const met = checked(on, { at, met: true, why: "All 12 checks passed" }, { tokens: 41200 });
  check(goalAfter(met) === "done" && met.rounds === 1 && met.tokens === 41200 && goalAfter(checked(limited(on, { rounds: 1 }, at), c("no", "ran"))) === "over" && goalAfter(checked(on, c("no", "ran"))) === null, "after a check it's met, at its limit, or goes on");
  check(checked(on, c("x".repeat(900), "ran")).checks![0].why!.length === 400, "a long reason is cut");

  const bar = (g: Goal, s: Json, o: Json = {}) => goalWord(g, goalNow(g, s, o));
  check(bar(on, { busy: true }) === "Working" && bar({ ...on, waits: { threads: 3 } }, {}) === "Waiting for 3 threads" && bar({ ...on, waits: { threads: 1 } }, {}) === "Waiting for 1 thread" && bar(on, {}) === "Waiting", "its bar says Working, or what it waits for");
  check(bar({ ...on, waits: { for: "ana" } }, { waking: true }) === "Working", "and Working from when it's woken, before its turn starts");
  check(bar(on, { busy: true }, { asking: true }) === "Needs you" && bar(on, {}, { stopped: true }) === "Stuck" && bar(goalIn(on, "paused"), {}) === "Paused" && bar(goalIn(met, "done"), {}) === "Done", "or that it needs you, is stuck, paused or done");
  const said = (...whys: string[]) => ({ ...on, checks: whys.map((why, i) => ({ at: `2027-01-04T10:0${i}:00.000Z`, met: false, why })) });
  const before = (g: Goal, now: string) => reasonsBefore(g, now).map((c) => c.why).join(" / ");
  check(before(said("Two left", "One left", "One left", "Waiting"), "Waiting") === "One left / Two left" && before(said("Two left", "One left"), "Start 2 threads?") === "One left / Two left" && !before(said("Waiting", "Waiting"), "Waiting") && !before(said("", "Waiting"), "Waiting"), "unfolded, it has what its checks said earlier: the latest first, each once, and not what the bar says", before(said("Two left", "One left", "One left", "Waiting"), "Waiting"));
  check(bar(goalIn({ ...ten, rounds: 10 }, "over"), {}) === "Stopped after 10 rounds" && bar(goalIn(on, "over"), {}) === "Stopped", "and the limit that stopped it");
  check(goalWhy(on, "live") === "Every check passes" && goalWhy(checked(on, c("2 of 12 fail", "ran")), "live") === "2 of 12 fail" && goalWhy({ ...on, waits: { threads: 2 } }, "paused") === "2 threads still work.", "under that its goal, then its last check's own words");
  check(goalSpan(on, Date.parse(at) + 80 * 60e3) === "1h 20m" && goalSpan(goalIn(on, "done", new Date(Date.parse(at) + 5 * 60e3).toISOString()), Date.parse(at) + 9e9) === "5m", "how long it goes on, or went on");
  check(goalSpent({ ...on, rounds: 14, tokens: 310e3 }) === "14 rounds, 310k tokens", "and what it used", goalSpent({ ...on, rounds: 14, tokens: 310e3 }));

  const facts = leadFacts("Ana", on, { where: 'in the group "Launch"', asks: true });
  check(/Ana gave this thread a goal/.test(facts) && /do: "plan"/.test(facts) && /in the group "Launch"/.test(facts), "its agent is told it leads, where, and to have its plan OK'd first");
  check(!/do: "plan"/.test(leadFacts("Ana", on, { where: null })), "on Admin there's no plan to OK");
  const news = `${goalHeader(on, { wake: 3, max: 100 })}\n\n- Claude kite on "Fix it" (thread abc-1) finished its turn: "Fixed"`;
  check(/wake 3\/100 today/.test(news) && newsLines(news).join() === 'Claude kite on "Fix it" finished its turn: "Fixed"', "what wakes it reads as plain lines on the page", newsLines(news).join());
}

// ---------- 2. A Claude Code thread, from its start to its goal met ----------
const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-goals-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
const PORT = testPort(7100);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0",
  AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_SETTLE_MS: "1500", AGENTBOOK_GOAL_LOOK_MS: "500", AGENTBOOK_GOAL_AGAIN_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete env[k];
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
const { session, launch, calls } = claudeGoals({ env, home: HOME, fake: FAKE, project, root: ROOT });

let server: Agentbook | null = null;
try {
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 30e3);
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "owner" } })).cookie);
  const thread = (id: string) => owner.get(`/api/sessions/${id}`);
  const goalOf = async (id: string): Promise<Goal | null> => (await thread(id)).goal || null;
  const row = async (id: string): Promise<Json> => (await stateOf(owner.get)).sessions?.find((s: Json) => s.id === id) || {};
  const tell = (id: string, what: Json) => owner.post(`/api/sessions/${id}/goal`, what);
  const agent = (s: ClaudeGoal) => ({ get: (p: string) => req("GET", `/api/procs/${s.proc()}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${s.proc()}${p}`, { body: body || {} }) });

  // What woke a sleeping one: the prompt it was resumed with, once.
  let woke = 0;
  const wakeOf = async (id: string, ms = 15e3): Promise<string | null> => {
    const c = await until(() => calls().filter((x) => x.args.includes("--resume") && !x.args.includes("--fork-session") && x.args.includes(id))[woke], ms);
    if (!c) return null;
    woke++;
    return c.args[0];
  };

  // ---------- its start ----------
  const GOAL = "Every check on main passes";
  const { s: lead, call, made } = await launch("lead-0001", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: GOAL, goal: true, mode: "admin" }), GOAL);
  check(made.status === 200 && call.args[0] === `/goal ${GOAL}`, "a thread started as a goal starts with /goal and the goal alone", JSON.stringify([made, call?.args?.[0]]));
  const g0 = await until(() => goalOf(lead.id));
  check(g0?.text === GOAL && g0.by === "you" && g0.state === "on" && !g0.rounds, "and has it from its start", JSON.stringify(g0));
  check((await row(lead.id)).effective === "working", "its row says it's working");
  const context = await agent(lead).get("/context");
  check(/gave this thread a goal, so you lead/.test(context.text || ""), "its agent is told that it leads", (context.text || "").slice(0, 300));
  check((await owner.post("/api/launch", { agent: "claude", root: project, prompt: "x".repeat(4001), goal: true })).status === 400, "a goal past Claude Code's 4,000 characters is refused");

  // ---------- a round, and the next ----------
  lead.runs("npm test");
  check(lead.round("Ran the tests: 2 of 12 fail.", "2 of 12 checks fail") === null, "a round with nothing to wait for has the next one follow");
  const g1 = await until(async () => ((await goalOf(lead.id))?.rounds === 1 ? goalOf(lead.id) : null));
  check(g1?.checks?.at(-1)?.why === "2 of 12 checks fail" && g1.checks.at(-1)!.did === "ran", "its record has the check's own reason, and what the round did", JSON.stringify(g1));
  check((await thread(lead.id)).busy === true, "and the thread is still at work between two rounds");

  // ---------- held while a thread it started is at work ----------
  const starting = launch("kite-0001", () => agent(lead).post("/threads", { do: "start", prompt: "Fix the two cart tests" }), "Fix the two cart tests");
  const { s: kite, made: kited } = await starting;
  check(kited.status === 200 && /kite-0001/.test(kited.thread || ""), "it starts a thread", JSON.stringify(kited));
  await until(async () => (await thread(kite.id)).busy);
  const held = lead.round("Started one on the cart tests.", "2 of 12 checks fail");
  check(/^agentbook: 1 thread it started is at work$/.test(held || ""), "the round that ends then is the last for now: its Stop hook ends the turn", JSON.stringify([held, await thread(kite.id).then((k) => ({ busy: k.busy, state: k.state, from: k.started_from, by: k.started_by, label: k.label })), await goalOf(lead.id)]));
  const asleep = await until(async () => ((await goalOf(lead.id))?.waits?.threads === 1 && !(await thread(lead.id)).busy ? thread(lead.id) : null));
  check(asleep?.goal.rounds === 2 && asleep.goal.state === "on", "it sleeps, waiting for 1 thread", JSON.stringify(asleep?.goal));
  check((await row(lead.id)).effective === "working", "and its row still says working, not idle");
  const before = calls().length;
  await sleep(2500);
  check(calls().slice(before).every((c) => !c.args.includes("--resume")), "nothing wakes it while that one works");

  // ---------- on the side ----------
  // Claude Code copies the conversation, and the goal in it. The goal stays the thread's it was set on.
  {
    fs.writeFileSync(path.join(FAKE, "next.txt"), "side-0001");
    const sent = await owner.post(`/api/sessions/${lead.id}/messages`, { text: "Which tests did you fix?", side: true });
    const fork = (await until(() => calls().find((c) => c.args.includes("--fork-session")))) as Json;
    const side = session("side-0001", Object.fromEntries(Object.entries(fork?.env || {}).filter(([k, v]) => /^AGENTBOOK_L/.test(k) && v)));
    side.copied(GOAL);
    side.hook("SessionStart", { source: "resume" });
    side.prompt("Which tests did you fix?");
    check(sent.status === 200 && (await until(async () => (await thread(side.id)).started_from === lead.id)), "a side thread off it starts", JSON.stringify(sent));
    const aside = (await agent(side).get("/context")).text || "";
    check(/stays that thread's: don't go on with it here/.test(aside) && !/so you lead/.test(aside), "its agent is told whose goal that is, and doesn't lead", aside.slice(0, 700));
    check(new RegExp(`^agentbook: the goal is ${(await thread(lead.id)).label}'s to go on with`).test(side.round("The two cart tests.", "2 of 12 checks fail") || ""), "its turn ends with its answer, rather than go on with the goal", JSON.stringify(side.stop));
    await sleep(1500);
    const s1 = await thread(side.id);
    check(!s1.goal && !s1.busy, "and it has no goal", JSON.stringify([s1.goal, s1.busy]));
    side.prompt("And who asked for them?");
    check(/to go on with/.test(side.round("You did.", "2 of 12 checks fail") || ""), "nor after the next thing it's asked");
    check((await goalOf(lead.id))?.waits?.threads === 1, "the thread's own goal is as it was", JSON.stringify(await goalOf(lead.id)));
    side.prompt("/goal The cart tests have names that say what they check");
    side.runs("npm test cart");
    check(side.round("Renamed one.", "1 of 2 has such a name") === null, "one set there is its own");
    const own = await until(async () => ((await goalOf(side.id))?.rounds ? goalOf(side.id) : null));
    check(own?.state === "on" && /names that say/.test(own.text) && own.rounds === 1, "and goes on", JSON.stringify(own));
    side.runs("npm test cart");
    side.round("Renamed both.", "both say what they check", { met: true });
  }

  // ---------- woken with what it says ----------
  kite.runs("npm test cart");
  kite.ends("Fixed both: the clock was mocked twice.");
  const news = await wakeOf(lead.id);
  check(/^\[News for your goal/.test(news || "") && /finished its turn: "Fixed both: the clock was mocked twice\."/.test(news || ""), "the thread it started ends its turn, and it's woken with what that one says", news);
  lead.again();
  lead.prompt(news || "");
  const shown = (await thread(lead.id)).messages?.at(-1);
  check(shown?.goal || (await thread(lead.id)).messages?.some((m: Json) => m.goal && /News for your goal/.test(m.text)), "which its thread has as news, not as its person's words", JSON.stringify(shown));
  // Nor do other agents have it as those, nor find what a thread said a second time by it.
  const read = (await agent(kite).get(`/thread?thread=${lead.id}`)).text || "";
  const found = (await agent(kite).get(`/search?q=${encodeURIComponent("clock mocked twice")}`)).text || "";
  check(/The conversation/.test(read) && !/News for your goal/.test(read) && !found.includes(lead.id), "and nor to another that reads it, or searches", JSON.stringify([read, found]));

  // ---------- a wait of its own (ab_when) ----------
  // It says itself when it wants to hear of two of them: once, when both are through, and not from the goal as well.
  check(/your goal wakes you when its turn ends/.test(kited.text || "") && !/ab_when/.test(kited.text || ""), "it's told as it starts one that nothing more is needed to hear of it", kited.text);
  const two: ClaudeGoal[] = [];
  for (const [id, words] of [["heron-0001", "Fix the header test"], ["crane-0001", "Fix the footer test"]]) two.push((await launch(id, () => agent(lead).post("/threads", { do: "start", prompt: words }), words)).s);
  await until(async () => (await thread(two[0].id)).busy && (await thread(two[1].id)).busy);
  const waits = await agent(lead).post("/thread/when", { threads: two.map((s) => s.id), until: "idle", all: true });
  check(waits.status === 200 && /each of .* and .* finishes its turn/.test(waits.text || ""), "a lead may wait for its threads itself", JSON.stringify(waits));
  lead.round("Started two more.", "2 of 12 checks fail");
  await until(async () => !(await thread(lead.id)).busy);
  const asked = calls().length;
  two[0].ends("Fixed the header.");
  await sleep(3000);
  check(calls().slice(asked).every((c) => !c.args.includes("--resume")), "one of them through is no news yet, as it asked for both");
  two[1].ends("Fixed the footer.");
  const both = (await wakeOf(lead.id)) || "";
  check(/^\[Hook /.test(both) && both.split("\n").filter((l) => /^- .*finished its turn/.test(l)).length === 2, "with both through, its own wait wakes it with both", both);
  lead.again();
  lead.prompt(both);
  await sleep(2500);
  check(!(await thread(lead.id)).messages.some((m: Json) => m.goal && /header|footer/.test(m.text)), "and the goal doesn't tell it again", JSON.stringify((await thread(lead.id)).messages.filter((m: Json) => m.goal).map((m: Json) => m.text)));
  lead.runs("npm test");
  check(lead.round("Read both.", "1 of 12 checks fails") === null && lead.stop?.decision !== "block", "so its next round is only the goal's", JSON.stringify(lead.stop));

  // ---------- when it can't be woken ----------
  // Its app may be starting again, or the computer only just awake: the same news goes to it a little later.
  {
    const { s: last } = await launch("snipe-0001", () => agent(lead).post("/threads", { do: "start", prompt: "Fix the last test" }), "Fix the last test");
    await until(async () => (await thread(last.id)).busy);
    lead.round("Started one on the last.", "1 of 12 checks fails");
    await until(async () => (await goalOf(lead.id))?.waits?.threads === 1 && !(await thread(lead.id)).busy);
    const resumes = () => calls().filter((x) => x.args.includes("--resume") && x.args.includes(lead.id) && !x.args.includes("--fork-session"));
    const told = async () => ((await thread(lead.id)).messages || []).filter((m: Json) => m.goal && /Fixed the last/.test(m.text));
    const had = resumes().length;
    const off = path.join(FAKE, "start-fails");
    fs.writeFileSync(off, "Claude Code is starting again.");
    last.ends("Fixed the last one.");
    await until(async () => (await told()).some((m: Json) => m.failed));
    check((await goalOf(lead.id))?.state === "on", "a wake that doesn't get there doesn't have it stuck", JSON.stringify(await goalOf(lead.id)));
    fs.rmSync(off);
    const got = await until(async () => ((await told()).some((m: Json) => !m.failed) && resumes().length > had + 1 ? resumes().at(-1) : null));
    check(/Fixed the last one\./.test(got?.args[0] || "") && (await told()).length === 1, "the same news gets there a little later, and is on its thread once", JSON.stringify(await told()));
    lead.again();
    lead.prompt(got?.args[0] || "");
    lead.runs("npm test");
    // And when it never does, that's its person's to see, after a few tries.
    fs.writeFileSync(off, "Claude Code is starting again.");
    last.prompt("Say more");
    lead.round("Asked for more.", "1 of 12 checks fails");
    await until(async () => !(await thread(lead.id)).busy);
    last.ends("Fixed the last one, by its clock.");
    const lost = await until(async () => ((await goalOf(lead.id))?.state === "stuck" ? goalOf(lead.id) : null), 25e3);
    check(/starting again/.test(lost?.note || ""), "one that never does is stuck, with why", JSON.stringify([lost, await goalOf(lead.id)]));
    fs.rmSync(off);
    const kept = (await told()).find((m: Json) => m.failed);
    const sent = await owner.post(`/api/sessions/${lead.id}/messages/${kept?.id}/retry`);
    check(sent.status === 200 && (await until(async () => (await goalOf(lead.id))?.state === "on")), "and goes on once its person sends that again", JSON.stringify([kept, sent]));
    await until(async () => (await told()).every((m: Json) => !m.failed));
    lead.again();
    lead.prompt(resumes().at(-1)?.args[0] || "");
    woke = resumes().length;
  }

  // ---------- met ----------
  lead.runs("npm test");
  lead.round("All 12 pass on main.", "npm test printed 12 passed, 0 failed", { met: true });
  const done = await until(async () => ((await goalOf(lead.id))?.state === "done" ? thread(lead.id) : null));
  check(done?.goal.rounds === 7 && done.goal.checks.at(-1).met && !done.goal.waits, "the check says it's met, and the goal is done, with the rounds it took", JSON.stringify(done?.goal));
  check(!done?.goal.tokens, "and not the tokens Claude Code says with that, which it counts from when it last took the session up", JSON.stringify(done?.goal));
  check(await until(async () => !(await thread(lead.id)).busy), "its turn is over");
  check(await until(async () => (await row(lead.id)).effective !== "working"), "and it isn't working any more", (await row(lead.id)).effective);
  check(!/so you lead/.test((await agent(lead).get("/context")).text || ""), "nor leads");

  // ---------- its person's buttons ----------
  check((await tell(lead.id, { do: "resume" })).status === 409, "a goal that's done isn't resumed");
  check((await tell(lead.id, { do: "explode" })).status === 400, "what a goal doesn't do, it says");
  const stranger = as((await req("POST", "/api/auth/test-person", { body: { username: "stranger" } })).cookie);
  check((await stranger.post(`/api/sessions/${lead.id}/goal`, { do: "pause" })).status >= 400, "and nobody else has a say in it");
  const again = await tell(lead.id, { do: "set", text: "The docs build without a warning" });
  const typed = await wakeOf(lead.id);
  check(again.status === 200 && typed === "/goal The docs build without a warning", "a new goal on a thread goes to its agent as /goal", JSON.stringify([again, typed]));
  lead.again();
  lead.prompt(typed || "");
  const g2 = await until(async () => ((await goalOf(lead.id))?.text === "The docs build without a warning" ? goalOf(lead.id) : null));
  check(g2?.by === "you" && g2.state === "on" && !g2.rounds && !g2.checks?.length, "with nothing of the last one", JSON.stringify(g2));

  // Paused while a round runs: it's the last one. A message then is one round, and Resume has them go on.
  check((await tell(lead.id, { do: "pause" })).status === 200 && (await goalOf(lead.id))?.state === "paused", "Pause holds it");
  lead.runs("npm run docs");
  check(/paused/.test(lead.round("3 warnings left.", "3 warnings left") || ""), "the round it's on is the last");
  await until(async () => !(await thread(lead.id)).busy);
  const quiet = calls().length;
  await sleep(2500);
  check(calls().slice(quiet).every((c) => !c.args.includes("--resume")), "and nothing wakes it");
  check((await tell(lead.id, { do: "resume" })).status === 200, "Resume");
  const on = await wakeOf(lead.id);
  check(/resumed your goal\. Go on with it\./.test(on || ""), "has it go on", on);
  lead.again();
  lead.prompt(on || "");

  // One it starts that fails once it heard that one was on its way: its worktree is made first, and git says no.
  const site = path.join(HOME, "dev", "site");
  fs.mkdirSync(site, { recursive: true });
  for (const x of [["init", "-q", "-b", "main"], ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"]]) spawnSync("git", ["-C", site, ...x]);
  fs.writeFileSync(path.join(site, ".git", "hooks", "post-checkout"), "#!/bin/sh\necho 'the checkout hook said no' >&2\nexit 1\n", { mode: 0o755 });
  const sour = await agent(lead).post("/threads", { do: "start", prompt: "Rebase the docs", folder: site, worktree: true });
  check(sour.status === 200 && /while its worktree is checked out/.test(sour.text || ""), "one it starts in a worktree is on its way", JSON.stringify(sour));
  lead.runs("npm run docs");
  await until(async () => (await stateOf(owner.get)).launches?.some((l: Json) => l.error && l.prompt === "Rebase the docs"));
  await sleep(500);
  // (What's there for it as a round ends goes into the next one, rather than waking it.)
  const went = lead.round("Started one on the docs branch.", "3 warnings left");
  check(went === null && lead.stop.decision === "block" && /The thread you started with "Rebase the docs" couldn't start: .*the checkout hook said no/.test(lead.stop.reason), "that one can't, and the next round starts with why", JSON.stringify([went, lead.stop]));
  check(!/Message from the person/.test(lead.stop.reason || ""), "as agentbook's news, not its person's words");

  // At a limit.
  check((await tell(lead.id, { do: "limit", limit: { rounds: 1 } })).status === 200 && (await goalOf(lead.id))?.limit?.rounds === 1, "a limit counts from here");
  lead.runs("npm run docs");
  check(/at its limit/.test(lead.round("2 warnings left.", "2 warnings left") || ""), "at its limit the round is the last");
  const over = await until(async () => ((await goalOf(lead.id))?.state === "over" ? goalOf(lead.id) : null));
  check(!!over && goalWord(over, "over") === "Stopped after 1 round", "and the goal says what stopped it", JSON.stringify(over));
  await until(async () => !(await thread(lead.id)).busy);
  check((await tell(lead.id, { do: "resume" })).status === 200 && /gave your goal more room/.test((await wakeOf(lead.id)) || ""), "Go on gives it as much again");
  lead.again();
  lead.prompt("Go on");
  check((await tell(lead.id, { do: "limit", limit: null })).status === 200 && !(await goalOf(lead.id))?.limit, "and no limit is none");

  // Rounds that only talk.
  for (const [i, t] of ["I'd fix the last two next.", "Two are left, as I said.", "The last two are still to do."].entries()) {
    const r = lead.round(t, "2 warnings left");
    if (i < 2) check(r === null, `round ${i + 1} that only talks has another follow`, r);
    await until(async () => ((await goalOf(lead.id))?.checks?.at(-1)?.did === "talked" ? true : null), 4000);
    await sleep(120);
  }
  const stuck = await until(async () => ((await goalOf(lead.id))?.state === "stuck" ? thread(lead.id) : null));
  check(!!stuck, "three in a row that only talked are stuck", JSON.stringify((await goalOf(lead.id))?.checks?.slice(-3)));
  // Claude Code has one more on the way: held as it ends.
  check(/stuck/.test(lead.round("Looking again.", "2 warnings left") || ""), "whose next round is its last");
  await until(async () => !(await thread(lead.id)).busy);
  check((await until(async () => ((await row(lead.id)).effective === "needs" ? true : null))) === true, "a stuck goal is on Needs you", (await row(lead.id)).effective);
  const say = await owner.post(`/api/sessions/${lead.id}/messages`, { text: "The two are in cart.md" });
  const said = await wakeOf(lead.id);
  check(say.status < 300 && /The two are in cart\.md/.test(said || "") && (await until(async () => ((await goalOf(lead.id))?.state === "on" ? true : null))) === true, "until its person writes, which has it go on", JSON.stringify([say, said]));
  lead.again();
  lead.prompt("The two are in cart.md");

  // Other words, and none.
  const words = await tell(lead.id, { do: "words", text: "The docs build without a warning, links included" });
  const g3 = await goalOf(lead.id);
  check(words.status === 200 && g3?.text.endsWith("links included") && (g3.rounds || 0) > 0, "other words are the same goal, with what it did so far", JSON.stringify(g3));
  lead.runs("npm run docs");
  lead.round("Links next.", "Links aren't checked yet");
  await until(async () => !(await thread(lead.id)).busy);
  const reset = await wakeOf(lead.id);
  check(reset === "/goal The docs build without a warning, links included", "which go to its agent once its turn is over", reset);
  const wakes = () => calls().filter((c) => c.args.includes("--resume") && c.args.includes(lead.id)).length;
  const wakened = wakes();
  lead.again();
  await sleep(2500);
  check(wakes() === wakened && (await row(lead.id)).effective === "working", "woken with those, it's at work before its turn starts, and nothing nudges it", JSON.stringify(calls().at(-1)?.args));
  lead.prompt(reset || "");
  await until(async () => (await thread(lead.id)).busy);
  const clear = await tell(lead.id, { do: "clear" });
  check(clear.status === 200 && (await goalOf(lead.id)) === null, "Remove takes it off the thread", JSON.stringify(clear));
  lead.runs("npm run docs");
  check(/taken off/.test(lead.round("Checking the links.", "Links aren't checked yet") || ""), "the round it's on is the last");
  const cleared = await wakeOf(lead.id);
  check(cleared === "/goal clear" && (await goalOf(lead.id)) === null, "and its agent's goal goes too, once that's over", JSON.stringify([cleared, await goalOf(lead.id)]));

  // ---------- there before its start is ----------
  // Its session says hello, then Claude Code says which one it started, and only then comes its first prompt.
  {
    const words = "The footer is right";
    fs.writeFileSync(path.join(FAKE, "next.txt"), "slow-0001");
    fs.writeFileSync(path.join(FAKE, "slow.txt"), "1500");
    const making = owner.post("/api/launch", { agent: "claude", root: project, prompt: words, goal: true, mode: "admin" });
    const call = (await until(() => calls().find((c) => c.args.includes("--bg") && c.args[0].includes(words)))) as Json;
    const slow = session("slow-0001", Object.fromEntries(Object.entries(call?.env || {}).filter(([k, v]) => /^AGENTBOOK_L/.test(k) && v)));
    slow.hook("SessionStart", { source: "startup" });
    check(!(await goalOf(slow.id)), "a session can be there before agentbook hears which one it started");
    await making;
    const g = await until(() => goalOf(slow.id));
    check(g?.by === "you" && g.state === "on", "and has its goal from then on", JSON.stringify(g));
    const woken = () => calls().filter((c) => c.args.includes("--resume") && c.args.includes(slow.id));
    await sleep(2500);
    check(!woken().length, "its first turn may be a while coming: nothing nudges it before that", woken()[0]?.args[0]);
    slow.prompt(call?.args[0]);
    const { s: wren } = await launch("wren-0001", () => agent(slow).post("/threads", { do: "start", prompt: "Fix the footer links" }), "Fix the footer links");
    await until(async () => (await thread(wren.id)).busy);
    check(/1 thread it started is at work/.test(slow.round("Started one on the links.", "2 links are dead") || ""), "and waits for its threads", JSON.stringify(await goalOf(slow.id)));
    await until(async () => !(await thread(slow.id)).busy);
    wren.ends("Both links work.");
    const heard = await until(() => woken()[0]);
    check(/finished its turn: "Both links work\."/.test(heard?.args[0] || ""), "and hears from them", heard?.args[0]);
    await tell(slow.id, { do: "clear" });
  }

  // ---------- typed in a terminal ----------
  const own = session("own-0001");
  own.hook("SessionStart", { source: "startup" });
  own.prompt("/goal The changelog has every merge since June");
  const theirs = await until(() => goalOf(own.id));
  check(theirs?.by === "app" && theirs.state === "on", "one typed in Claude Code itself shows on its thread too", JSON.stringify(theirs));
  check(!/so you lead/.test((await agent(own).get("/context")).text || ""), "and makes no lead of it");
  own.runs("git log");
  own.unread("Nine merges are missing");
  own.round("All 41 are in.", "CHANGELOG.md lists 41 merges, and git log has 41", { met: true });
  const ownDone = await until(async () => ((await goalOf(own.id))?.state === "done" ? goalOf(own.id) : null));
  check(ownDone?.checks?.length === 2 && ownDone.rounds === 2, "and is done when its check says so, with two rounds read at once counted as two", JSON.stringify(ownDone));
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
} finally {
  if (server) {
    const gone = new Promise((r) => server!.once("exit", r));
    server.kill("SIGTERM");
    await gone;
  }
  if (!process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
