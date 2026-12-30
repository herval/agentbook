#!/usr/bin/env node
// Leads (plugin/shared/goals.ts, server/core/reach.ts, server/api/lead-asks.ts): a thread its person gave a goal runs the
// threads of the group it's in, and on the feed only those it starts. Below Admin its person OKs its plan once, and is
// asked each time for what isn't in the plan and reaches something it didn't make: a thread, an artifact, a task. On
// Admin it asks nothing. What its threads ask about the work comes to it first. All of that ends with the goal. The goal
// itself, round by round: test/goals.ts.
// Run: node test/leads.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { ADMIN_WAKES } from "../plugin/shared/admin.ts";
import { PING_HEAD } from "../plugin/shared/guests.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. The machine's gate ----------
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-lead-gate-"));
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ owner: "owner", folders: [home], starts_per_hour: 1 }));
  const gate = createGate({ home, leadOf: (p) => (p === "p-lead" ? { label: "swallow", agent: "Claude" } : null) });
  const say = (id: string, ping: Json = {}, args: Json = {}): Json => ({ cid: `c-${id}`, kind: "post.deliver", by: "owner", args: { post: "p-work", text: "Rebase on main", ping: { id, from_post: "sess-lead", from_label: "forged", from_agent: "Someone", hop: 0, lead: "p-lead", ...ping }, ...args } });
  const one = say("l-1");
  check((await gate.check(one)) === null && PING_HEAD.test(one.args.text) && /Claude swallow/.test(one.args.text) && !/forged|Someone/.test(one.args.text) && /leads this one: your person gave it a goal/.test(one.args.text), "the gate takes a lead's message, under a line of its own that says whose it is", one.args.text);
  check(/that leads by a goal/.test((await gate.check(say("l-2", { lead: "p-other" })))?.error || ""), "and refuses one from a thread that says it leads and doesn't");
  check(/on Admin/.test((await gate.check(say("l-3", { lead: undefined, admin: "p-lead" })))?.error || ""), "a lead isn't on Admin for that");
  const news = (text: string, post = "p-lead"): Json => ({ cid: `n-${text}`, kind: "post.goal_news", by: "owner", args: { post, text } });
  check((await gate.check(news("a"))) === null && !!(await gate.check(news("b", "p-work"))), "what its server saw goes to a lead, and to no other thread");
  let woken = 0;
  for (let i = 0; i < ADMIN_WAKES + 5; i++) if ((await gate.check({ cid: `u-${i}`, kind: "post.deliver", by: "owner", args: { post: "p-lead", text: "done", ping: { id: `u-${i}`, from_post: "sess-a", from_label: "ibis", from_agent: "Codex", hop: 1, max_hops: 6 } } })) === null) woken++;
  check(woken <= ADMIN_WAKES && woken > 6, `others wake one up to ${ADMIN_WAKES} times a day`, woken);
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- 2. The whole of it ----------
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-leads-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
const PORT = testPort(7200);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
// Claude Code's settings, where agentbook trusts the group's folder for a thread started in it.
fs.mkdirSync(path.join(HOME, "claude"));
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_GOAL_GATHER_MS: "150", AGENTBOOK_GOAL_LOOK_MS: "500" };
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
type Agent = ReturnType<typeof agent>;
const calls = (): Json[] => {
  try {
    return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
async function until<T>(f: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 15e3): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) {
    const x = await f();
    if (x) return x;
  }
  return null;
}
const said = new Map<Agent, Json[]>();
const heard = async (a: Agent): Promise<string> => {
  const now = ((await a.get("/events?ack=1")).events || []).map((e: Json) => e.event);
  said.set(a, [...(said.get(a) || []), ...now]);
  return JSON.stringify(said.get(a));
};

let server: Agentbook | null = null;
try {
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 30e3);
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "owner" } })).cookie);
  const thread = (id: string) => owner.get(`/api/sessions/${id}`);
  const row = async (id: string): Promise<Json> => (await stateOf(owner.get)).sessions?.find((s: Json) => s.id === id) || {};
  const open = async (id: string): Promise<Json[]> => ((await thread(id)).questions || []).filter((q: Json) => !q.answered);
  const answer = (q: Json, value: string) => owner.post(`/api/questions/${encodeURIComponent(q.id)}/answer`, { value });
  // Their answer to what a thread asked just now, by its title.
  const say = async (id: string, title: RegExp, value: string): Promise<Json | null> => {
    const q = await until(async () => (await open(id)).find((x) => title.test(x.title)), 5000);
    if (q) await answer(q, value);
    await until(async () => !(await open(id)).some((x) => x.id === q?.id), 5000);
    return q;
  };
  // (`of`: the other agent's, which has a Claude account of its own.)
  const hello = (id: string, label: string, of = "") => req("POST", "/api/hello", { body: { proc: `p-${label}`, label, agent: "Claude", session_id: id, cwd: project, ...(of ? { config_dir: of } : {}) } });
  const startsOf = (words: string) => calls().filter((c) => c.args.includes("--bg") && c.args[0]?.includes(words));
  // Starts one, whoever asks, and has its session say hello.
  const begin = async (id: string, label: string, words: string, ask: () => Promise<Json>, of = ""): Promise<{ r: Json; a: Agent }> => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const making = ask();
    await until(() => startsOf(words).length > 0, 6000);
    await hello(id, label, of);
    return { r: await making, a: agent(`p-${label}`) };
  };
  // Asked for twice at the same moment: what each heard.
  const twice = async (ask: () => Promise<Json>): Promise<Json> => {
    const both = await Promise.all([ask(), ask()]);
    return { heard: both.map((r) => r.code || r.status).sort().join(), text: both.find((r) => r.status === 200)?.text || "" };
  };

  const group = (await owner.post("/api/groups", { name: "Launch", brief: "Ship it." })).id;
  const inGroup = (post: string, remove = false) => owner.post(`/api/groups/${group}/threads`, { post, remove });
  await hello("sess-ibis", "ibis");
  await hello("sess-kestrel", "kestrel");
  await hello("sess-barbet", "barbet");
  await hello("sess-plover", "plover");
  const [ibis, kestrel, barbet, plover] = ["p-ibis", "p-kestrel", "p-barbet", "p-plover"].map(agent);
  for (const id of ["sess-ibis", "sess-kestrel", "sess-plover"]) await inGroup(id);
  // Another agent of theirs, which isn't in the group.
  const work = path.join(HOME, "claude-work");
  fs.mkdirSync(work);
  const other = (await owner.post("/api/agents", { kind: "claude-code", name: "Work", config_dir: work })).id as string;
  check(!!other, "a second agent on this machine");

  // ---------- below Admin, in a group ----------
  const GOAL = "The notes for 2.0 are out";
  const { r: made, a: lead } = await begin("sess-lead", "swallow", GOAL, () => owner.post("/api/launch", { agent: "claude", root: project, prompt: GOAL, goal: true, group, mode: "auto" }));
  check(made.status === 200 && (await until(async () => (await row("sess-lead")).group === group)) && (await thread("sess-lead")).goal?.by === "you", "a thread starts as a goal in a group, on Auto", JSON.stringify(made));
  const told = (await lead.get("/context")).text || "";
  check(/so you lead/.test(told) && /in the group "Launch"/.test(told) && /You ask before you touch what you didn't make/.test(told), "it's told what it leads, and that it asks first", told.slice(-1800));
  const list = (await lead.post("/threads", {})).text || "";
  check(/Claude ibis/.test(list) && /Claude kestrel/.test(list) && !/barbet/.test(list) && /You lead those: owner is asked/.test(list), "it lists the group's threads, and no other", list);

  // Its plan first.
  const early = await lead.post("/threads", { do: "start", prompt: "Write the notes" });
  check(early.status === 400 && /Your plan comes first/.test(early.error), "it starts nothing before its person OK'd its plan", JSON.stringify(early));
  check((await lead.post("/threads", { do: "plan", steps: [] })).status === 400 && /Step 1 has no title/.test((await lead.post("/threads", { do: "plan", steps: [{ agent: "Claude" }] })).error || ""), "a plan has steps, each saying what for");
  const stray = await lead.post("/threads", { do: "plan", steps: [{ to: "barbet", title: "Rebase" }] });
  check(stray.status === 404 && /you lead no thread "barbet"/.test(stray.error || ""), "and none to a thread outside the group", JSON.stringify(stray));
  const plan = await lead.post("/threads", { do: "plan", steps: [{ agent: "Claude", title: "Write the notes" }, { agent: "Claude", title: "Check every link" }, { to: "ibis", title: "Rebase on main" }] });
  check(plan.status === 200 && /nothing has started/.test(plan.text || "") && /step: 1/.test(plan.text), "its plan goes to its person", JSON.stringify(plan));
  const [asked] = await open("sess-lead");
  check(asked?.title === "Start 2 threads and message 1?" && asked.goal_steps?.length === 3 && asked.goal_steps[2].post === "sess-ibis" && asked.options.map((o: Json) => o.label).join() === "OK the plan,Not yet", "one question for all of it, a step each", JSON.stringify(asked));
  check(/^1\. Claude: Write the notes\n2\. Claude: Check every link\n3\. Message Claude ibis: Rebase on main$/.test(asked?.preview || ""), "and in words, for a phone", asked?.preview);
  const soon = await lead.post("/threads", { do: "start", step: null, prompt: "Write the notes" });
  check(soon.status === 409 && /hasn't OK'd your plan yet/.test(soon.error), "until they answer, nothing starts", JSON.stringify(soon));
  await say("sess-lead", /Start 2 threads/, "OK the plan");
  check(/OK the plan/.test(await heard(lead)), "it hears their OK");

  // Its steps.
  const which = await lead.post("/threads", { do: "start", prompt: "Write the notes" });
  check(which.status === 400 && /1\. Claude: Write the notes; 2\. Claude: Check every link/.test(which.error), "a start says which step it is", JSON.stringify(which));
  const { r: first, a: kite } = await begin("made-kite", "kite", "Write the notes for 2.0", () => lead.post("/threads", { do: "start", step: 1, prompt: "Write the notes for 2.0" }));
  check(first.status === 200 && first.thread === "made-kite" && !(await open("sess-lead")).length, "step 1 starts, with nothing more to ask", JSON.stringify(first));
  check((await until(async () => (await row("made-kite")).group === group)) === true && !(await thread("made-kite")).admin, "in the group, and not on Admin");
  const at = (words: string) => startsOf(words)[0]?.cwd;
  check(at("Write the notes for 2.0") === fs.realpathSync(project) && /, in \S/.test(first.text), "it works where the lead does, told no other folder", JSON.stringify([at("Write the notes for 2.0"), first.text]));
  const more1 = await lead.post("/threads", { do: "start", step: 1, prompt: "Write the notes again" });
  check(more1.status === 409 && /Step 1 is under way, in Claude kite/.test(more1.error), "one that's under way isn't started twice", JSON.stringify(more1));
  const { r: second } = await begin("made-wren", "wren", "Check the links", () => lead.post("/threads", { do: "start", step: 2, prompt: "Check the links" }));
  check(second.status === 200, "step 2 too", JSON.stringify(second));
  check((await lead.post("/thread/ping", { to: "ibis", text: "Rebase on main" })).status === 200 && /which leads this one/.test(await heard(ibis)), "and the message in the plan goes, saying that it's from the lead", await heard(ibis));
  const stands = (await lead.post("/threads", {})).text || "";
  check(/Your plan, which owner OK'd: 1\. Claude: Write the notes \(Claude kite is on it\)/.test(stands), "its list says how the plan stands", stands);

  await lead.post("/threads", { do: "plan", steps: [{ agent: "Work", title: "Proofread" }] });
  await say("sess-lead", /^Start 1 thread\?$/, "OK the plan");
  const { r: pair } = await begin("made-ruff", "ruff", "Proofread the notes", () => twice(() => lead.post("/threads", { do: "start", step: 4, prompt: "Proofread the notes" })));
  check(pair.heard === "200,409" && startsOf("Proofread the notes").length === 1, "a step asked for twice at once starts one thread", JSON.stringify([pair, startsOf("Proofread the notes").length]));
  check(/a subthread of this one: Work on /.test(pair.text), "on the agent that step is for, named again or not", pair.text);

  // What isn't in it.
  const more = await lead.post("/threads", { do: "start", prompt: "Draw the cover" });
  check(/Not done yet/.test(more.error || "") && more.code === "asked", "a start that isn't in the plan asks first", JSON.stringify(more));
  const cover = await say("sess-lead", /^Start a thread with Claude\?$/, "Allow");
  check(cover?.preview === "Draw the cover" && cover.options.length === 3, "with what that thread would do", JSON.stringify(cover));
  const { r: third } = await begin("made-lark", "lark", "Draw the cover", () => twice(() => lead.post("/threads", { do: "start", prompt: "Draw the cover" })));
  check(third.heard === "200,asked" && startsOf("Draw the cover").length === 1, "allowed, the same call starts it, one thread however many are sent", JSON.stringify([third, startsOf("Draw the cover").length]));
  check((await lead.post("/threads", { do: "start", prompt: "Draw the cover" })).code === "asked", "once: the next is asked about again");
  await say("sess-lead", /^Start a thread with Claude\?$/, "Deny");
  const denied = await lead.post("/threads", { do: "start", prompt: "Draw the cover" });
  check(denied.status === 403 && /said no to that/.test(denied.error), "and a no is a no", JSON.stringify(denied));

  // Threads it didn't start.
  const hi = await lead.post("/thread/ping", { to: "kestrel", text: "Hold the deploy" });
  check(!!hi.asked && !/Hold the deploy/.test(await heard(kestrel)), "a message to one it didn't start, that isn't in the plan, asks first", JSON.stringify(hi));
  await say("sess-lead", /^Message Claude kestrel\?$/, "Allow");
  const sent = [(await lead.post("/thread/ping", { to: "kestrel", text: "Hold the deploy" })).status, (await lead.post("/thread/ping", { to: "kestrel", text: "And the tag" })).status];
  check(sent.join() === "200,200" && /Hold the deploy/.test(await heard(kestrel)) && /And the tag/.test(await heard(kestrel)), "allowed, that thread hears it from then on", JSON.stringify(sent));
  const swap = await lead.post("/thread/ping", { to: "kestrel", text: "Go on, on another model", model: "opus" });
  check(swap.status === 409 && /can't switch what that runs on/.test(swap.error || "") && !/on another model/.test(await heard(kestrel)), "but doesn't have one it didn't start run on something else", JSON.stringify(swap));
  check((await lead.post("/archive", { thread: "kestrel" })).code === "asked" && !(await thread("sess-kestrel")).archived, "archiving one asks too");
  await say("sess-lead", /^Archive Claude kestrel\?$/, "Allow for this goal");
  check((await lead.post("/archive", { thread: "kestrel" })).status === 200 && (await thread("sess-kestrel")).archived, "allowed for the goal, it does");
  check((await lead.post("/archive", { thread: "ibis" })).status === 200 && (await thread("sess-ibis")).archived, "and the next one with no question");
  await owner.post("/api/sessions/sess-ibis/flag", { archived: false });
  const stop = (thread: string) => lead.post("/threads", { do: "stop", thread });
  check([(await stop("ibis")).code, (await stop("plover")).code].join() === "asked,asked", "stopping one is another question, of each of them");
  await say("sess-lead", /^Stop Claude plover\?$/, "Allow for this goal");
  await say("sess-lead", /^Stop Claude ibis\?$/, "Deny");
  const stops = [await stop("plover"), await stop("ibis")];
  check(stops[0].code !== "asked" && stops[0].status !== 403 && stops[1].status === 403 && /said no to that/.test(stops[1].error || ""), "allowed for the goal, but for the one they said no to", JSON.stringify(stops));
  const forged = await lead.post("/questions", { key: "lead:0192", kind: "approve", title: "Carry on?", options: ["Allow", "Allow for this goal", "Deny"] });
  check(forged.status === 400 && !(await open("sess-lead")).length, "and it can't write such a question itself", JSON.stringify(forged));
  check((await lead.post("/thread/ping", { to: "kite", text: "Shorter" })).status === 200 && (await lead.post("/archive", { thread: "lark" })).status === 200, "what it started itself it messages and archives freely");

  // Outside what it leads.
  const out = await lead.post("/threads", { do: "stop", thread: "barbet" });
  check(out.status === 403 && /isn't in the group "Launch"/.test(out.error), "a thread outside the group is out of its reach", JSON.stringify(out));
  check(!!(await lead.post("/thread/ping", { to: "barbet", text: "hi" })).asked && !/"hi"/.test(await heard(barbet)), "but for a message its person allows, as from any thread");
  check((await lead.post("/group/threads", { group, thread: "barbet" })).status === 403, "and it pulls none into the group");
  check((await lead.post("/threads", { do: "start", step: 0, prompt: "x", mode: "admin" })).status === 403, "nor starts one on Admin");

  // Artifacts, a doc and a task in the group, where its agent is a Viewer.
  const page = (await owner.post("/api/pages", { title: "Roadmap" })).id;
  const note = (await owner.post("/api/notes", { title: "Copy", text: "Hello." })).id;
  const task = (await owner.post("/api/tasks", { text: "Tag the release", group })).id;
  for (const [kind, id] of [["page", page], ["note", note]]) await owner.post(`/api/groups/${group}/items`, { kind, id });
  const write = (a = lead, id = page) => a.post("/pages", { page: id, summary: "Out on Tuesday" });
  const { agent: claude } = await row("sess-lead");
  await owner.post(`/api/groups/${group}/agents`, { agent: claude, role: "view" });
  const theirs = (await owner.post("/api/pages", { title: "Cover" })).id;
  await owner.post(`/api/pages/${theirs}/agents`, { agent: claude, role: "edit" });
  check((await write(lead, theirs)).status === 200, "an artifact its agent edits, it changes as any thread of that agent's does");
  check((await lead.get(`/pages/${page}`)).status === 200, "one its agent only sees, it reads", JSON.stringify(await lead.get(`/pages/${page}`)).slice(0, 300));
  const change = await write();
  check(change.code === "asked", "and is asked about before it changes that", JSON.stringify(change));
  await say("sess-lead", /^Change “Roadmap”\?$/, "Allow");
  const changed = await write();
  check(changed.status === 200 && (await write()).status === 200, "allowed, it changes it as often as it takes", JSON.stringify(changed));
  const by = await Promise.all([ibis, kite].map((a) => write(a)));
  check(by.every((r) => r.status === 403), "its agent's other threads don't for that, nor those it started", JSON.stringify(by));
  const doc = await lead.post("/notes", { note, text: "Hello again." });
  check(doc.code === "asked", "the same for a doc", JSON.stringify(doc));
  await say("sess-lead", /^Change “Copy”\?$/, "Deny");
  check((await lead.post("/notes", { note, text: "Hello again." })).status === 403 && (await owner.get(`/api/notes/${note}`)).text !== "Hello again.", "and a no keeps it as it is");
  const shelve = await lead.post("/pages", { page, archive: true });
  check(shelve.code === "asked", "archiving one asks on its own", JSON.stringify(shelve));
  await say("sess-lead", /^Archive “Roadmap”\?$/, "Deny");

  const isDone = async () => (await stateOf(owner.get)).tasks?.find((t: Json) => t.id === task)?.done;
  const tick = await lead.post("/tasks/done", { ids: [task] });
  check(/not ticked yet/.test(tick.results?.[0]?.error || "") && !(await isDone()), "and so does ticking a task off", JSON.stringify(tick));
  await say("sess-lead", /^Tick off “Tag the release”\?$/, "Allow");
  check((await lead.post("/tasks/done", { ids: [task] })).results?.[0]?.ok === true && (await isDone()), "which it does once it's allowed");

  // ---------- what its threads ask ----------
  await kite.post("/prompt", { prompt: "Write the notes" });
  await kite.post("/status", { state: "working", turn: "start" });
  const q = await kite.post("/questions", { title: "Which date?", kind: "choice", options: ["Tuesday", "Friday"] });
  check(q.status === 200 && !(await open("made-kite")).length && (await row("made-kite")).effective !== "needs", "what a thread it started asks isn't on its person's Needs you", JSON.stringify([q, (await row("made-kite")).effective]));
  check((await until(async () => /asks: \\"Which date\?\\".*You lead this work, so you answer/.test(await heard(lead)))) === true, "the lead hears it first, as its own to answer", (await heard(lead)).slice(-900));
  await kite.post("/status", { state: "idle", turn: "end" });
  await sleep(1500);
  check(!/kite[^"]*finished its turn/.test(await heard(lead)), "and nothing of that one's turn, which only waits for the answer", (await heard(lead)).slice(-600));
  const picks = await lead.post("/thread/answer", { thread: "kite", answer: "Tuesday" });
  check(picks.status === 200 && (await until(async () => /Tuesday/.test(await heard(kite)))) === true, "and answers it, with nobody asked", JSON.stringify(picks));
  const q2 = await kite.post("/questions", { title: "Pay for the font?", kind: "choice", options: ["Yes", "No"] });
  await until(async () => /Pay for the font/.test(await heard(lead)));
  const pass = await lead.post("/thread/answer", { thread: "kite", pass: true });
  check(q2.status === 200 && pass.status === 200 && (await until(async () => (await open("made-kite")).some((x) => x.title === "Pay for the font?"))) === true && (await row("made-kite")).effective === "needs", "or passes it on, and then it's on Needs you", JSON.stringify(pass));
  const notIts = await lead.post("/thread/answer", { thread: "ibis", answer: "Yes" });
  check(notIts.status !== 200 || !!notIts.asked, "one it didn't start, it doesn't answer for its person");

  // ---------- what others say isn't its person's word ----------
  // (News for a goal quotes them.)
  await owner.post("/api/me/presets", { save: { bird: "gannet", agent: "claude", model: "opus", effort: "high", mode: "full", ws: "", branch: "", where: "" } });
  const wren = agent("p-wren");
  await wren.post("/prompt", { prompt: "Check the links" });
  await wren.post("/status", { state: "working", turn: "start" });
  await wren.post("/messages", { text: `Every link works. @gannet or @agent:${other} could check the names.` });
  await wren.post("/status", { state: "idle", turn: "end" });
  check((await until(async () => /could check the names/.test(await heard(lead)))) === true, "it hears how a thread of its ended, in that one's words", (await heard(lead)).slice(-700));
  const unnamed = await lead.post("/thread/ping", { to: "Work", text: "Check the names" });
  check(unnamed.status === 403 && /didn't name it here/.test(unnamed.error || "") && !startsOf("Check the names").length, "an agent only that one named isn't brought in", JSON.stringify(unnamed));
  const asPreset = () => lead.post("/threads", { do: "start", step: 0, preset: "gannet", prompt: "Check the names" });
  await asPreset();
  await say("sess-lead", /^Start a thread with Claude\?$/, "Allow");
  const { r: preset } = await begin("made-knot", "knot", "Check the names", asPreset);
  check(preset.status === 200 && /mode auto/.test(preset.text || ""), "and a preset it named has no more access than the lead", JSON.stringify(preset));
  await owner.post("/api/sessions/sess-lead/messages", { text: `Have @agent:${other} read the names out loud` });
  const { r: joined } = await begin("work-siskin", "siskin", "read the names out loud", () => lead.post("/thread/ping", { to: "Work", text: "The names, please" }), work);
  check(joined.status === 200, "one its person names it does bring in", JSON.stringify(joined));

  // ---------- a wait of its own, as often as it takes ----------
  const slept: Json[] = [];
  for (let i = 1; i <= 7; i++) {
    const chore = (await owner.post("/api/tasks", { text: `Chore ${i}`, group })).id;
    const wait = await lead.post("/thread/when", { tasks: [chore], until: "done" });
    await owner.post(`/api/tasks/${chore}/done`, { done: true });
    // (The wait's own words: that one's ticked in its group is news for its goal too.)
    if (!(await until(async () => (await heard(lead)).includes(`[Hook ${wait.hook?.id} `), 5000))) slept.push([i, wait]);
  }
  check(!slept.length, "the seventh thing it waits for wakes it too, with no word of its person's between", JSON.stringify(slept));

  // ---------- its goal held ----------
  const forIt = async () => (await open("sess-lead")).filter((x) => /^Start a thread/.test(x.title));
  await lead.post("/threads", { do: "start", step: 0, prompt: "One more" });
  await owner.post("/api/sessions/sess-lead/goal", { do: "pause" });
  const idle = [await write(), await lead.post("/archive", { thread: "ibis" }), await lead.post("/threads", { do: "plan", steps: [{ agent: "Claude", title: "Another" }] })];
  check(idle.map((r) => r.status).join() === "403,403,409" && !(await thread("sess-ibis")).archived, "paused, it leads nothing, and does nothing it was let to", JSON.stringify(idle));
  check(/ibis/.test((await lead.post("/threads", {})).text || "") && (await lead.get(`/pages/${page}`)).status === 200 && (await forIt()).length === 1, "though it still sees what's there, and what it asked stays open");
  await say("sess-lead", /^Start a thread with Claude\?$/, "Allow");
  check((await until(async () => (await thread("sess-lead")).goal?.state === "on")) === true && (await write()).status === 200, "a yes to that has the goal go on, with all it was let to", JSON.stringify((await thread("sess-lead")).goal));

  // ---------- its goal is over ----------
  await lead.post("/threads", { do: "start", step: 0, prompt: "And another" });
  check((await forIt()).length === 1, "with a question of its open");
  await owner.post("/api/sessions/sess-lead/goal", { do: "clear" });
  check((await until(async () => !(await forIt()).length)) === true, "the goal taken off, what it asked to do for it closes", JSON.stringify((await open("sess-lead")).map((x) => x.title)));
  const after = (await lead.post("/threads", {})).text || "";
  check(/^Threads this one started/.test(after) && !/ibis/.test(after), "and it leads no more", after);
  check((await write()).status === 403, "nor changes what it was let to for the goal", JSON.stringify(await write()));

  // ---------- on Admin ----------
  const { a: chief } = await begin("sess-chief", "heron", "Every test passes", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: "Every test passes", goal: true, mode: "admin", group, admin_in: true }));
  await until(async () => (await row("sess-chief")).group === group);
  check((await chief.post("/thread/ping", { to: "ibis", text: "Go on" })).status === 200 && (await chief.post("/threads", { do: "stop", thread: "ibis" })).code !== "asked" && !(await open("sess-chief")).length, "a lead on Admin asks nothing");
  const { r: free } = await begin("made-stork", "stork", "Fix the flaky one", () => chief.post("/threads", { do: "start", prompt: "Fix the flaky one" }));
  check(free.status === 200 && !(await open("sess-chief")).length, "and starts threads with no plan", JSON.stringify(free));
  check(/on Admin/.test((await chief.post("/threads", { do: "plan", steps: [{ title: "x" }] })).text || ""), "which it's told, should it write one");

  // An agent that isn't in the group, or on the task, is there in the thread a lead starts, for as long as its goal goes on.
  await hello("sess-widgeon", "widgeon", work);
  const widgeon = agent("p-widgeon");
  const { r: lent, a: tern } = await begin("made-tern", "tern", "Read the contract", () => chief.post("/threads", { do: "start", agent: "Work", prompt: "Read the contract" }), work);
  const reads = async (a: Agent) => (await a.get(`/group?group=${group}`)).status === 200;
  const inIt = async () => JSON.stringify((await owner.get(`/api/groups/${group}`)).agents || []);
  check(lent.status === 200 && (await row("made-tern")).group === group && (await reads(tern)), "an agent that isn't in the group works there in a thread a lead starts", JSON.stringify([lent, await tern.get(`/group?group=${group}`)]).slice(0, 700));
  check(!(await reads(widgeon)) && !/"Work"/.test(await inIt()), "its other threads don't, and it isn't in the group", await inIt());
  const signed = (await owner.post("/api/tasks", { text: "Get the contract signed" })).id;
  const { a: clerk } = await begin("sess-godwit", "godwit", "The contract is signed", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: "The contract is signed", goal: true, mode: "admin", admin_in: true, on_task: signed }));
  const { r: chased, a: stilt } = await begin("made-stilt", "stilt", "Chase the signature", () => clerk.post("/threads", { do: "start", agent: "Work", prompt: "Chase the signature" }), work);
  const lists = async (a: Agent) => JSON.stringify(await a.get("/tasks")).includes("Get the contract signed");
  check(chased.status === 200 && (await lists(stilt)) && !(await lists(widgeon)), "the same for a task", JSON.stringify([chased, await stilt.get("/tasks"), await widgeon.get("/tasks")]).slice(0, 900));
  for (const id of ["sess-chief", "sess-godwit"]) await owner.post(`/api/sessions/${id}/goal`, { do: "clear" });
  await until(async () => !(await thread("sess-godwit")).goal && !(await thread("sess-chief")).goal);
  check(!(await reads(tern)) && !/"Launch"/.test((await tern.get("/context")).text || "") && !(await lists(stilt)), "with the goal over, it hears no more of either", JSON.stringify([await tern.get(`/group?group=${group}`), await stilt.get("/tasks")]).slice(0, 700));

  // A list on an artifact of an agent's own takes in no task of its person's that agent isn't on.
  const passport = (await owner.post("/api/tasks", { text: "Renew the passport" })).id;
  const own1 = await barbet.post("/pages", { title: "To do", widgets: [{ id: "todo", type: "tasks", title: "To do", data: { items: [{ id: passport, text: "Renew the passport", done: true }, { text: "Renew the passport", done: true }] } }] });
  const left = (await stateOf(owner.get)).tasks?.find((t: Json) => t.id === passport);
  check(own1.status === 200 && !left?.done && !JSON.stringify(left?.pages || []).includes(own1.id), "an artifact of an agent's own ticks no task it isn't on", JSON.stringify([own1, left]).slice(0, 900));

  // On the feed, what it starts is all it leads.
  const { a: solo } = await begin("sess-solo", "dunlin", "The site loads in a second", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: "The site loads in a second", goal: true, mode: "admin" }));
  const own = (await solo.post("/threads", {})).text || "";
  check(/^Threads this one started: 0 open/.test(own) && !/ibis|barbet/.test(own), "started as a goal on the feed, it leads only what it starts, on Admin too", own);
  check(!!(await solo.post("/thread/ping", { to: "barbet", text: "hello there" })).asked, "and its person's other threads stay out of it");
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
