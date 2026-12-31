#!/usr/bin/env node
// What gets in the way of a goal (plugin/cli/goals.ts), on Claude Code threads: set again in the words it had, a limit on
// one typed in the app, a server left running, a turn that ends needing its person, a thread that ended or was archived,
// an error nobody gets past, a queue its person holds, two leads that wait for each other, and agentbook off for a while.
// Each time it either goes on, or its bar says why not: none sleeps for good, and none goes on that was to stop. How one
// goes: test/goals.ts.
// Run: node test/goal-loop.ts

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lasting } from "../plugin/cli/goals.ts";
import { goesIn, newGoal } from "../plugin/shared/goals.ts";
import type { Goal } from "../plugin/shared/goals.ts";
import { capsOf } from "../plugin/shared/runtimes.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { type ClaudeGoal, claudeGoals, until } from "./harness-goals.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${typeof extra === "string" ? extra : JSON.stringify(extra)}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. The rules ----------
{
  const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
  const left = (kind: string, started: string | null = ago(1), ended = ago(1), o: Json = {}) => lasting({ id: "x", kind, started, ...o }, { turn_ended: ended });
  check(left("shell") && !left("agent") && !left("scheduled wakeup") && !left("task") && !left("shell", ago(1), ago(1), { worker: true }), "a command it left running can be there for good; a subagent, a wakeup and a job end by themselves");
  check(!left("monitor") && left("monitor", ago(31)) && left("cron", null, ago(31)) && !left("cron", null, ago(1)), "a monitor or a cron counts as sure to wake it for half an hour, and then as a server does");

  const at = ago(5);
  const goal = (state: Goal["state"]): Goal => ({ ...newGoal("Every check passes", "you", at), state });
  const news = { goal: true };
  check(goesIn({ goal: goal("on"), queue_paused: "stopped" }, news) && !goesIn({ goal: goal("paused") }, news) && !goesIn({ goal: goal("over") }, news) && !goesIn({}, news), "news for a goal waits with the goal, and not with a queue its person holds");
  const typed = { command: "goal" };
  check(goesIn({ queue_paused: "stopped" }, typed) && goesIn({ goal: goal("on"), queue_paused: "stopped" }, typed) && !goesIn({ goal: goal("paused"), queue_paused: "stopped" }, typed), "a goal set or taken off goes through that one too, unless the goal itself is held");
  check(!goesIn({ goal: goal("on"), queue_paused: "stopped" }, {}) && goesIn({ goal: goal("paused") }, {}), "what its person wrote waits with the queue alone");
  check(["codex", "antigravity", "grok"].every((k) => capsOf(k).goalTokens) && !["claude-code", "hermes", "openclaw"].some((k) => capsOf(k).goalTokens), "only Codex, Antigravity and Grok say as they go how many tokens a goal has used, which a limit on them needs");
}

// ---------- 2. Claude Code threads ----------
const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-goal-loop-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
const PORT = testPort(7450);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
fs.mkdirSync(path.join(HOME, "claude"));
// Claude's API, which a thread that an error cut off is picked up by once it answers.
const api = http.createServer((_q, res) => res.writeHead(404).end());
await new Promise<void>((r) => api.listen(PORT + 100, "127.0.0.1", r));
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_TERMINAL: "0", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT + 100}`,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0", AGENTBOOK_PICKUP_SEC: "0",
  AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_SETTLE_MS: "1500", AGENTBOOK_GOAL_LOOK_MS: "500", AGENTBOOK_GOAL_LEFT_MS: "2500", AGENTBOOK_GOAL_PASSES_MS: "500", AGENTBOOK_TURN_LOST_MS: "3000", AGENTBOOK_REPLY_WAIT_MS: "1500",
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
const { launch, resumes } = claudeGoals({ env, home: HOME, fake: FAKE, project, root: ROOT });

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
try {
  await begins();
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "owner" } })).cookie);
  const thread = (id: string) => owner.get(`/api/sessions/${id}`);
  const goalOf = async (id: string): Promise<Goal | null> => (await thread(id)).goal || null;
  const row = async (id: string): Promise<Json> => (await stateOf(owner.get)).sessions?.find((s: Json) => s.id === id) || {};
  const tell = (id: string, what: Json) => owner.post(`/api/sessions/${id}/goal`, what);
  const write = (id: string, text: string, o: Json = {}) => owner.post(`/api/sessions/${id}/messages`, { text, ...o });
  const agent = (s: ClaudeGoal) => ({ get: (p: string) => req("GET", `/api/procs/${s.proc()}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${s.proc()}${p}`, { body: body || {} }) });
  const becomes = (id: string, f: (g: Goal) => unknown, ms?: number) => until(async () => { const g = await goalOf(id); return g && f(g) ? g : null; }, ms);
  const idle = (id: string) => until(async () => !(await thread(id)).busy);
  // A thread its person starts as a goal, and one a thread starts itself.
  const goal = (id: string, words: string, o: Json = {}) => launch(id, () => owner.post("/api/launch", { agent: "claude", root: project, prompt: words, goal: true, mode: "admin", ...o }), words).then((x) => x.s);
  const starts = (by: ClaudeGoal, id: string, words: string) => launch(id, () => agent(by).post("/threads", { do: "start", prompt: words }), words).then(async ({ s }) => ((await until(async () => (await thread(id)).busy)), s));
  // What woke a sleeping one: the prompt it was taken up with, the next each time; and up it is, with that.
  const had = new Map<string, number>();
  const wakeOf = async (id: string, ms = 15e3): Promise<string> => {
    const n = had.get(id) || 0;
    const c = await until(() => resumes(id)[n], ms);
    if (c) had.set(id, n + 1);
    return c?.args[0] || "";
  };
  const wakes = async (s: ClaudeGoal, ms?: number): Promise<string> => {
    const text = await wakeOf(s.id, ms);
    s.again();
    if (text) s.prompt(text);
    return text;
  };
  // How one stands, for a check that fails.
  const how = async (id: string): Promise<Json> => {
    const { busy, state, archived, asleep, failed, when, going, goal, messages } = await thread(id);
    return { id, busy, state, archived, asleep, failed, when, going, goal: goal && { ...goal, checks: goal.checks?.length }, waiting: (messages || []).filter((m: Json) => m.queued).map((m: Json) => m.text.slice(0, 80)), last: (messages || []).at(-1)?.text?.slice(0, 200) };
  };
  const quiet = async (id: string, ms = 2500): Promise<boolean> => {
    const n = resumes(id).length;
    await sleep(ms);
    return resumes(id).length === n;
  };

  // ---------- set again in the words it had ----------
  const WORDS = "The tests pass";
  const a = await goal("again-0001", WORDS);
  a.runs("npm test");
  a.round("All 12 pass.", "12 passed", { met: true });
  await becomes(a.id, (g) => g.state === "done");
  const same = await tell(a.id, { do: "set", text: WORDS });
  const typed = await wakeOf(a.id);
  a.again();
  // Claude Code writes in its transcript before it has the new one there, so that's read again with the old one, met.
  a.write({ type: "system", subtype: "informational", content: "Taken up again" });
  await sleep(800);
  const on = await goalOf(a.id);
  check(same.status === 200 && typed === `/goal ${WORDS}` && on?.state === "on" && !on.rounds && !on.checks?.length, "a goal set again in the same words is on, though its agent still has the last one there, met", [same, typed, on]);
  a.prompt(typed);
  a.runs("npm test");
  check(a.round("One broke since.", "1 of 12 fails") === null, "and its rounds go on");
  const g1 = await becomes(a.id, (g) => g.rounds === 1);
  check(g1?.state === "on" && g1.by === "you" && g1.checks?.length === 1, "counted from there", g1 || (await goalOf(a.id)));
  a.runs("npm test");
  a.round("All 12 pass.", "12 passed again", { met: true });
  check(await becomes(a.id, (g) => g.state === "done" && g.rounds === 2), "until it's met", await goalOf(a.id));

  // ---------- the same, typed in its own app ----------
  a.prompt(`/goal ${WORDS}`);
  const app = await becomes(a.id, (g) => g.state === "on");
  check(app?.by === "app" && !app.rounds && !app.checks?.length, "typed in its own app once it's met, it's on again too, and no lead for that", app || (await goalOf(a.id)));
  await tell(a.id, { do: "limit", limit: { rounds: 1 } });
  a.runs("npm test");
  check(/at its limit/.test(a.round("Two fail.", "2 of 12 fail") || ""), "a limit its person gives that one holds it too");
  check(await becomes(a.id, (g) => g.state === "over"), "and it's over", await goalOf(a.id));
  check(await quiet(a.id), "with nothing that wakes it for one more, and one more");
  // More room, and its agent let go of it meanwhile (Claude Code's own cap on its rounds): it's set there again, still
  // not its person's.
  await tell(a.id, { do: "resume" });
  await wakes(a);
  a.round("Two still fail.", "It can't tell any more", { met: true, unfinished: true });
  await becomes(a.id, (g) => g.state === "over");
  await tell(a.id, { do: "resume", limit: null });
  const reset = await wakes(a);
  const kept = await goalOf(a.id);
  check(reset === `/goal ${WORDS}` && kept?.state === "on" && kept.by === "app", "one its agent let go of is set there again on Resume, and stays the app's", [reset, kept, resumes(a.id).map((c) => c.args[0].split("\n\n").at(-1))]);
  a.round("All pass.", "12 passed at last", { met: true });

  // ---------- a server it left running ----------
  const dev = await goal("devs-0001", "The page loads in a second");
  const job = await starts(dev, "pics-0001", "Shrink the pictures");
  dev.leaves({ id: "bdev1", kind: "shell", label: "npm run dev" });
  check(/1 thread it started is at work/.test(dev.round("Started one on the pictures.", "It loads in 4 seconds") || ""), "with a thread at work and a server running, it sleeps for the thread");
  await idle(dev.id);
  job.ends("The pictures are a tenth of what they were.");
  const small = await wakes(dev, 30e3);
  check(/a tenth of what they were/.test(small), "and hears of that one, though the server still runs", small || (await thread(dev.id)).messages.filter((m: Json) => m.goal));
  // A round that only talks, with nothing left to wait for but that server: it's left to that for a while, and no longer.
  check(/npm run dev still runs/.test(dev.round("I'd look at the fonts next.", "It loads in 2 seconds") || ""), "with only the server left it's held once it only talks");
  const still = await wakes(dev, 30e3);
  check(/"npm run dev" still runs, and nothing else you waited for does/.test(still), "and told a while later that nothing else is to come", still || (await thread(dev.id)).messages.filter((m: Json) => m.goal));
  dev.leaves();
  dev.round("It loads in 0.8 seconds.", "lighthouse says 0.8 s", { met: true });

  // ---------- a turn that ends needing its person ----------
  const pick = await goal("pick-0001", "The new theme is on every page");
  pick.runs("ls themes");
  const shaped = await agent(pick).post("/shape", { verdict: "needs_you", line: "Two themes fit", open: [{ text: "Use the dark one", whose: "me" }] });
  check(/it needs owner/.test(pick.round("Both themes fit. Which one?", "No theme is on any page") || ""), "a round that ends saying it needs its person is the last for now", [shaped, pick.stop]);
  await idle(pick.id);
  check((await goalOf(pick.id))?.state === "on" && (await row(pick.id)).effective === "needs" && (await quiet(pick.id)), "it's on Needs you, not stuck, and nothing wakes it", [await goalOf(pick.id), (await row(pick.id)).effective]);
  await write(pick.id, "The dark one");
  const dark = await wakes(pick);
  check(/The dark one/.test(dark), "their answer does", [dark, await how(pick.id)]);
  pick.runs("sed -i s/light/dark/ pages/*");
  check(pick.round("Put it on 3 of 9.", "6 pages have the old theme") === null, "and its rounds go on");

  // ---------- one that ended, and one that was put away ----------
  await tell(pick.id, { do: "pause" });
  pick.round("Stopping here.", "6 pages have the old theme");
  await idle(pick.id);
  pick.hook("SessionEnd", { reason: "other" });
  await until(async () => (await thread(pick.id)).state === "done", 5000);
  const gone = (await thread(pick.id)).state;
  const back = await tell(pick.id, { do: "resume" });
  const lit = await wakeOf(pick.id);
  await sleep(1200);
  check(back.status === 200 && /resumed your goal/.test(lit) && (await goalOf(pick.id))?.state === "on", "Resume on a thread that ended has it go on, and it stays on while Claude Code starts it", [gone, back, lit, await goalOf(pick.id)]);
  pick.again();
  pick.prompt(lit);
  await tell(pick.id, { do: "pause" });
  pick.round("Stopping again.", "6 pages have the old theme");
  await idle(pick.id);
  await owner.post(`/api/sessions/${pick.id}/flag`, { archived: true });
  await until(async () => (await thread(pick.id)).archived);
  await tell(pick.id, { do: "resume" });
  const again = await wakeOf(pick.id);
  await sleep(1200);
  check(/resumed your goal/.test(again) && !(await thread(pick.id)).archived && (await goalOf(pick.id))?.state === "on", "on an archived one it brings that back first", [again, (await thread(pick.id)).archived, await goalOf(pick.id)]);
  pick.again();
  pick.prompt(again);
  await owner.post(`/api/sessions/${pick.id}/flag`, { archived: true });
  check((await becomes(pick.id, (g) => g.state === "paused", 5000)) && (await quiet(pick.id)), "and archiving one whose goal is on pauses the goal: nothing wakes it out of the feed", await how(pick.id));

  // ---------- an error nobody gets past ----------
  const err = await goal("errs-0001", "The import takes a minute");
  err.runs("time npm run import");
  err.fails("invalid_request", "API Error: 400 The request is too long");
  const stuck = await becomes(err.id, (g) => g.state === "stuck");
  check(/too long/.test(stuck?.note || "") && (await until(async () => (await row(err.id)).effective === "needs")), "an error that doesn't pass has the goal stuck, with the error's words", stuck || (await goalOf(err.id)));
  await write(err.id, "Go on in smaller steps");
  await wakes(err);
  check((await becomes(err.id, (g) => g.state === "on")) && (await quiet(err.id, 1000)), "until the next turn starts", await goalOf(err.id));
  // One that passes: Claude Code is taken up again by itself, once here, and only then is it stuck.
  err.fails("server_error", "API Error: 500 Internal server error");
  const retry = await wakeOf(err.id);
  check(!!retry && (await goalOf(err.id))?.state === "on", "an error that passes is tried again first, with the goal on", [retry, await goalOf(err.id)]);
  err.again();
  err.prompt(retry);
  err.fails("server_error", "API Error: 500 Internal server error");
  const dead = await becomes(err.id, (g) => g.state === "stuck");
  check(/Internal server error/.test(dead?.note || ""), "and it's stuck once that's over too, rather than Working for good", dead || (await goalOf(err.id)));

  // ---------- a thread of its own with a goal ----------
  const boss = await goal("boss-0001", "Both importers are fast");
  const kid = await starts(boss, "kids-0001", "Make the CSV importer fast");
  // (Its person gives that one a goal, in its own app.)
  kid.prompt("/goal The CSV importer takes a second");
  await becomes(kid.id, (g) => g.state === "on");
  check(/1 thread it started is at work/.test(boss.round("Started one on CSV.", "Neither is fast") || ""), "a lead sleeps for the thread it started", boss.stop);
  await idle(boss.id);
  kid.runs("npm run bench");
  check(kid.round("It takes 3 seconds.", "It takes 3 seconds, not one") === null && (await quiet(boss.id)), "a thread with a goal of its own is at work from round to round, for the one that started it");
  kid.runs("npm run bench");
  kid.round("It takes 0.9 seconds.", "npm run bench says 0.9 s", { met: true });
  check(/It takes 0\.9 seconds/.test(await wakes(boss)), "which hears of it once that goal is met");
  kid.prompt("/goal The CSV importer has tests");
  await becomes(kid.id, (g) => g.state === "on" && /has tests/.test(g.text));
  check(/1 thread it started is at work/.test(boss.round("Waiting for its tests.", "One is fast") || ""), "and sleeps for that one again once it has another goal", boss.stop);
  await idle(boss.id);
  kid.fails("invalid_request", "API Error: 400 The request is too long");
  check(/stopped: .*too long/.test(await wakes(boss)), "or once an error has it stuck");
  boss.runs("npm run bench");

  // ---------- a queue its person holds ----------
  check((await write(boss.id, "Then write the changelog", { queue: true })).status === 200 && (await owner.post(`/api/sessions/${boss.id}/queue`, { op: "pause" })).status === 200, "its person queues something, and holds the queue");
  boss.runs("npm run bench");
  check(boss.round("One is fast.", "One importer is slow") === null && boss.stop?.decision !== "block", "the goal goes on past what's held there", boss.stop);
  const two = await starts(boss, "xmls-0001", "Make the XML importer fast");
  two.ends("The XML importer takes a second.");
  await until(async () => (await thread(boss.id)).messages.some((m: Json) => m.goal && /XML importer takes a second/.test(m.text)));
  boss.runs("git log");
  boss.round("Looked at the log.", "One importer is slow");
  check(boss.stop?.decision === "block" && /XML importer takes a second/.test(boss.stop.reason) && !/changelog/.test(boss.stop.reason), "its news goes in between two rounds, and what they hold doesn't", boss.stop);
  await tell(boss.id, { do: "clear" });
  boss.runs("git log");
  check(/taken off/.test(boss.round("Done looking.", "One importer is slow") || ""), "the goal taken off meanwhile, that round is the last");
  check((await wakeOf(boss.id)) === "/goal clear" && (await goalOf(boss.id)) === null, "and its agent hears of that, whatever else is held", (await thread(boss.id)).messages.filter((m: Json) => m.queued));

  // ---------- two that wait for each other ----------
  const group = (await owner.post("/api/groups", { name: "Launch" })).id;
  const one = await goal("ones-0001", "The site is up", { group, admin_in: true });
  const other = await goal("othe-0001", "The docs are up", { group, admin_in: true });
  await until(async () => (await row(one.id)).group === group && (await row(other.id)).group === group);
  const sent = [await agent(one).post("/thread/ping", { to: other.id, text: "Tell me when the docs are up" }), await agent(other).post("/thread/ping", { to: one.id, text: "Tell me when the site is up" })];
  // Each hears the other as its round ends, and says so in one more.
  for (const s of [one, other]) {
    s.runs("curl localhost");
    s.round("Asked the other.", "It isn't up");
  }
  one.runs("curl localhost");
  check(/1 thread it started is at work/.test(one.round("Waiting for the docs.", "It isn't up") || ""), "one of two leads that messaged each other waits for the other, which works", [sent, one.stop]);
  await idle(one.id);
  // (That one's turn is over, which the other hears first.)
  await until(async () => (await thread(other.id)).messages.some((m: Json) => m.goal && /Waiting for the docs/.test(m.text)));
  other.runs("curl localhost");
  check(other.round("Looked again.", "They aren't up") === null && /Waiting for the docs/.test(other.stop?.reason || ""), "which that one hears", other.stop);
  other.runs("curl localhost");
  check(other.round("Waiting for the site.", "They aren't up") === null && other.stop?.decision !== "block", "and it goes on, rather than both sleep for good", [other.stop, await how(one.id), await how(other.id)]);
  check((await goalOf(one.id))?.waits?.threads === 1 && (await thread(other.id)).busy, "the first still waits");

  // ---------- agentbook off for a while ----------
  const dozer = await goal("kept-0001", "The links all work");
  const old = await starts(dozer, "olds-0001", "Check the old links");
  dozer.runs("ls");
  dozer.round("Waiting for the old ones.", "9 links left");
  await idle(dozer.id);
  const mid = await goal("midr-0001", "The pictures load");
  mid.runs("ls");
  mid.round("Three left.", "3 pictures left");
  await becomes(mid.id, (g) => g.rounds === 1);
  await ends();
  old.ends("All the old links work.");
  mid.runs("ls");
  check(mid.round("Two left.", "2 pictures left") === null, "with agentbook off, a round ends as Claude Code has it", mid.stop);
  await begins();
  const heardOf = await wakes(dozer, 30e3);
  check(/All the old links work/.test(heardOf), "one asleep hears of what ended meanwhile, once agentbook is back", [heardOf, await how(dozer.id)]);
  check(!!(await becomes(mid.id, (g) => g.rounds === 2 && /2 pictures left/.test(g.checks?.at(-1)?.why || ""), 20e3)), "and one at work has the round that went by", await how(mid.id));
  mid.runs("ls");
  check(mid.round("One left.", "1 picture left") === null && !!(await becomes(mid.id, (g) => g.rounds === 3 && g.state === "on")), "and goes on", [mid.stop, await how(mid.id)]);
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
} finally {
  if (server) await ends();
  api.close();
  if (!process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
  else console.log(HOME);
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
