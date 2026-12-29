#!/usr/bin/env node
// What a thread on Admin (plugin/shared/admin.ts) is held to (server/core/reach.ts): turned on inside a group, a task or
// a page, that one's threads and the ones it started, in every tool; on the feed, all of them. No agent widens its own
// reach, and one that's out of what it was on for is off, never on over the feed.
// Run: node test/admin-reach.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-admin-reach-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
const PORT = testPort(6960);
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

  // Started from the page, so agentbook switches its mode.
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

  const row = async (id: string) => (await stateOf(owner.get)).sessions?.find((s: Json) => s.id === id) || {};
  const places = async () => ((await row("sess-chief")).admin_places || []).map((x: Json) => `${x.kind}:${x.name}`).join();
  const lists = async () => (await chief.post("/threads", {})).text || "";
  // Off Admin, it lists only the threads it started.
  const runsNone = async () => {
    const said = await lists();
    return /^Threads this one started/.test(said) && !/ibis|barbet|egret/.test(said);
  };
  const offNow = () => until(async () => !(await thread("sess-chief")).admin);

  // ---------- In a group ----------
  const group = (await owner.post("/api/groups", { name: "Launch", brief: "Ship it." })).id;
  const inGroup = (post: string, remove = false) => owner.post(`/api/groups/${group}/threads`, { post, remove });
  await inGroup("sess-chief");
  await inGroup("sess-work");
  check((await places()) === "group:Launch", "the page says what Admin would run there: the group's threads", await places());
  check((await mode("sess-chief", "admin")).status === 200 && (await thread("sess-chief")).admin === true, "its person puts a thread in the group on Admin");
  const told = (await chief.get("/context")).text || "";
  check(/on Admin, for the threads in the group "Launch"/.test(told) && /out of your reach/.test(told), "it's told what it's for", told.slice(-900));
  const grouped = await lists();
  check(/Claude ibis/.test(grouped) && !/barbet/.test(grouped) && /in the group "Launch"/.test(grouped), "it lists the group's threads, and no other", grouped);
  check((await chief.post("/thread/ping", { to: "ibis", text: "Rebase" })).status === 200 && (await heard(work)).some((m) => m.text.includes("Rebase")), "and messages them");
  const solo = agent("p-solo");
  check(!!(await chief.post("/thread/ping", { to: "barbet", text: "Rebase" })).asked && !(await heard(solo)).length, "but none outside it: its person is asked first, as for any thread");
  const stop = await chief.post("/threads", { do: "stop", thread: "sess-solo" });
  check(stop.status >= 400, "nor stops one", JSON.stringify(stop));
  const arch = await chief.post("/archive", { thread: "sess-solo" });
  check(arch.status >= 400 && !(await thread("sess-solo")).archived, "nor archives one", JSON.stringify(arch));
  // One of its own agent's, which it sees as any thread does, it still doesn't run.
  await req("POST", "/api/hello", { body: { proc: "p-near", label: "egret", agent: "Claude", session_id: "sess-near", cwd: project } });
  const near = await chief.post("/archive", { thread: "egret" });
  check(near.status === 403 && /isn't in the group "Launch"/.test(near.error) && !(await thread("sess-near")).archived, "a thread of its own agent's outside the group is refused, saying why", JSON.stringify(near));
  check((await chief.post("/threads", { do: "stop", thread: "egret" })).status === 403 && !/egret/.test(await lists()), "whatever it asks");

  // What an agent could try to widen it with.
  const pull = await chief.post("/group/threads", { group, thread: "egret" });
  check(pull.status === 403 && (await row("sess-near")).group !== group, "it can't pull a thread from outside into the group", JSON.stringify(pull));
  const other = (await owner.post("/api/groups", { name: "Other" })).id;
  await owner.post(`/api/groups/${other}/threads`, { post: "sess-near" });
  const move = await chief.post("/group/threads", { group: other, move: true });
  const moved = await agent("p-near").post("/group/threads", { group: other, thread: "swallow", move: true });
  check(move.status === 403 && moved.status === 403 && (await row("sess-chief")).group === group, "nor move to another group, nor be moved by another agent", JSON.stringify([move, moved]));

  // What it starts joins the group.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "made-kite");
  const going = chief.post("/threads", { do: "start", prompt: "Write the notes", folder: project });
  await until(() => calls().some((c) => JSON.stringify(c.args).includes("Write the notes")));
  await req("POST", "/api/hello", { body: { proc: "p-kite", label: "kite", agent: "Claude", session_id: "made-kite", cwd: project } });
  const made = await going;
  check(made.status === 200 && (await until(async () => (await row("made-kite")).group === group)), "a thread it starts joins the group", JSON.stringify(made));
  await inGroup("made-kite", true);
  check(/kite/.test(await lists()) && (await chief.post("/thread/ping", { to: "kite", text: "And the title" })).status === 200, "and it runs that one wherever it goes");

  // Out of the group: off, for good.
  await inGroup("sess-chief", true);
  check((await runsNone()), "taken out of the group, it's off Admin at once, not on over the feed");
  check(await until(async () => !(await row("sess-chief")).admin), "which the page says");
  await offNow();
  const news = JSON.stringify(await chief.get("/events?ack=1&news=1"));
  check(/off Admin now/.test(news), "and its agent hears with its next turn", news);
  await inGroup("sess-chief");
  await sleep(300);
  check(!(await thread("sess-chief")).admin && (await runsNone()), "put back, it stays off until its person picks it again");
  await inGroup("sess-chief", true);

  // ---------- On the feed ----------
  check((await places()) === "", "on the feed, the page says it would run them all", await places());
  await mode("sess-chief", "admin");
  const all = await lists();
  check(/ibis/.test(all) && /barbet/.test(all) && /egret/.test(all), "and it does", all);
  const task = (await owner.post("/api/tasks", { text: "Fix the login" })).id;
  await owner.post(`/api/tasks/${task}/link`, { post: "sess-chief" });
  check(/barbet/.test(await lists()) && (await places()) === "", "given a task there, it still runs them all");
  await inGroup("sess-chief");
  const held = await lists();
  check(/ibis/.test(held) && !/barbet/.test(held) && (await places()) === "group:Launch", "put in a group, only the group's", held);
  await inGroup("sess-chief", true);
  check(/barbet/.test(await lists()), "and taken out, them all again: that's what it was turned on for");
  await mode("sess-chief", "auto");
  await offNow();

  // ---------- On a task ----------
  const mine = (await owner.post("/api/tasks", { text: "Something else" })).id;
  await chief.post("/tasks/link", { ids: [mine] });
  check((await places()) === "task:Fix the login", "a task the agent linked itself to doesn't count, one its person linked does", await places());
  await owner.post(`/api/tasks/${task}/link`, { post: "sess-solo" });
  await mode("sess-chief", "admin");
  const tasked = await lists();
  check(/barbet/.test(tasked) && !/ibis/.test(tasked) && !/egret/.test(tasked) && /on the task "Fix the login"/.test(tasked), "on a task, it runs the task's threads", tasked);
  await chief.post("/tasks/link", { ids: [task], linked: false });
  check((await runsNone()) && (await offNow()), "and unlinking itself turns it off, rather than on over the feed");
  await owner.post(`/api/tasks/${task}/link`, { post: "sess-chief", linked: false });

  // ---------- On a page ----------
  const page = (await owner.post("/api/pages", { title: "Numbers" })).id;
  const onPage = (post: string, remove = false) => owner.post(`/api/pages/${page}/threads`, { post, remove });
  await onPage("sess-chief");
  await onPage("sess-near");
  check((await places()) === "page:Numbers", "on a page, the page's", await places());
  await mode("sess-chief", "admin");
  const paged = await lists();
  check(/egret/.test(paged) && !/ibis/.test(paged) && !/barbet/.test(paged) && /on the artifact "Numbers"/.test(paged), "which are the ones it runs", paged);
  await onPage("sess-chief", true);
  check((await runsNone()) && (await offNow()), "and off the page, it's off");

  // ---------- Started there ----------
  const begun = async (id: string, label: string, ask: () => Promise<Json>, words: string) => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const r = await ask();
    await until(() => calls().some((c) => JSON.stringify(c.args).includes(words)));
    await req("POST", "/api/hello", { body: { proc: `p-${label}`, label, agent: "Claude", session_id: id, cwd: project } });
    return until(async () => {
      const x = (await row(id)).admin_places || [];
      return x.length ? x.map((y: Json) => `${y.kind}:${y.name}`).join() : null;
    }).then((x) => x || JSON.stringify(r));
  };
  const from = await begun("made-paged", "plover", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: "Check the numbers", page }), "Check the numbers");
  check(from === "page:Numbers", "a thread started from a page is on it", from);
  const note = (await owner.post("/api/notes", { title: "Plan", text: "Ship on Tuesday." })).id;
  const said = await begun("made-noted", "wren", () => owner.post(`/api/notes/${note}/comments`, { cid: "cabc1234", mid: "mabc1234", quote: "Tuesday", nth: 0, text: "@Claude is Tuesday enough?", to: { agent: "claude" } }), "is Tuesday enough");
  check(said === "note:Plan", "and one a comment on a doc started is on that", said);

  // ---------- Started on Admin ----------
  // Its first words from agentbook are asked for as its session says hello, before a group or a task has the thread.
  const startOn = async (id: string, label: string, words: string, body: Json) => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const r = await owner.post("/api/launch", { agent: "claude", root: project, prompt: words, mode: "admin", ...body });
    if (r.status !== 200) return { r, first: "", row: {} as Json, listed: "" };
    await until(() => calls().some((c) => JSON.stringify(c.args).includes(words)));
    await req("POST", "/api/hello", { body: { proc: `p-${label}`, label, agent: "Claude", session_id: id, cwd: project } });
    const a = agent(`p-${label}`);
    const first = (await a.get("/context")).text || "";
    const listed = (await a.post("/threads", {})).text || "";
    await sleep(400);
    return { r, first, row: await row(id), listed };
  };
  const over = (x: Json) => (x.admin_places || []).map((y: Json) => `${y.kind}:${y.name}`).join();
  const began = (words: string) => calls().find((c) => JSON.stringify(c.args).includes(words))?.args || [];

  const wideOne = await startOn("new-feed", "heron", "Run the lot", {});
  check(wideOne.row.admin === true && !over(wideOne.row) && /bypassPermissions/.test(began("Run the lot").join(" ")), "a thread starts on Admin over the feed, in Full access", JSON.stringify([wideOne.r, wideOne.row.admin, over(wideOne.row), began("Run the lot")]));
  check(/put this thread on Admin: you run/.test(wideOne.first) && /barbet/.test(wideOne.listed), "it's told so before its first turn, and runs them all", wideOne.first.slice(-700));

  const crew = (await owner.post("/api/groups", { name: "Crew" })).id;
  const mate = agent("p-work");
  await owner.post(`/api/groups/${crew}/threads`, { post: "sess-work" });
  const inCrew = await startOn("new-crew", "egret", "Run the crew", { group: crew, admin_in: true });
  check(inCrew.row.admin === true && over(inCrew.row) === "group:Crew", "started in a group, it's for that one", JSON.stringify([inCrew.r, inCrew.row.admin, over(inCrew.row)]));
  check(/on Admin, for the threads in the group "Crew"/.test(inCrew.first) && /ibis/.test(inCrew.listed) && !/barbet/.test(inCrew.listed), "from its first words on", `${inCrew.first.slice(-500)} | ${inCrew.listed}`);
  const far = await agent("p-egret").post("/thread/ping", { to: "barbet", text: "Stop" });
  check(!!far.asked && !(await heard(solo)).some((m) => m.text.includes("Stop")), "and it reaches no thread outside without asking", JSON.stringify(far));
  check((await agent("p-egret").post("/thread/ping", { to: "ibis", text: "Tidy up" })).status === 200 && (await heard(mate)).some((m) => m.text.includes("Tidy up")), "only the ones there");
  await owner.post(`/api/groups/${crew}/threads`, { post: "new-crew", remove: true });
  check(!!(await until(async () => !(await thread("new-crew")).admin)), "taken out of the group, it's off");
  await owner.post(`/api/groups/${crew}/threads`, { post: "new-crew" });
  await sleep(400);
  check(!(await thread("new-crew")).admin, "and put back, it stays off");

  const job = (await owner.post("/api/tasks", { text: "Fix checkout" })).id;
  const onJob = await startOn("new-job", "siskin", "Run the fix", { task: "Fix checkout", on_task: job, admin_in: true });
  check(onJob.row.admin === true && over(onJob.row) === "task:Fix checkout" && /on the task "Fix checkout"/.test(onJob.first) && !/barbet/.test(onJob.listed), "started on a task, it's for that one, from its first words on", JSON.stringify([onJob.r, onJob.row.admin, over(onJob.row), onJob.first.slice(-400)]));
  check((await stateOf(owner.get)).tasks?.find((t: Json) => t.id === job)?.sent.length === 1, "and it's on the task once");
  const named = await startOn("new-named", "dunlin", `Run what @task:${job} needs`, { admin_in: true });
  check(over(named.row) === "task:Fix checkout", "so is one whose first message names the task", over(named.row));
  const fromPage = await startOn("new-page", "godwit", "Run the numbers", { page, admin_in: true });
  check(fromPage.row.admin === true && over(fromPage.row) === "page:Numbers" && /on the artifact "Numbers"/.test(fromPage.first), "and one started from a page is for that page's", JSON.stringify([fromPage.r, over(fromPage.row), fromPage.first.slice(-400)]));

  await owner.post(`/api/tasks/${job}/delete`);
  const gone = await owner.post("/api/launch", { agent: "claude", root: project, prompt: "Run what's left", mode: "admin", on_task: job, admin_in: true });
  check(gone.status === 409 && /gone/.test(gone.error), "one for something that's gone doesn't start over the feed instead", JSON.stringify(gone));
  check((await owner.post("/api/launch", { agent: "claude", root: project, prompt: "Plain", mode: "auto", on_task: job })).status === 200, "in any other mode, it starts all the same");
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
