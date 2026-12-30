#!/usr/bin/env node
// A push makes again only the threads a change touched (plugin/shared/touched.ts): the rows of a machine's others, and what
// a page's sidebar shows of them, are kept. Here, after every kind of op that counts as one thread's, and the ones that move
// things from one thread to another, what's kept is what would be made from nothing, and the others' rows are the same
// objects. (Every other test checks the same of its own servers as it goes: AGENTBOOK_CHECK_ROWS.)
// Run: node test/kept-rows.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KeptRows } from "../plugin/shared/store.ts";

// Nothing of agentbook's is imported above: its data folder is settled by whatever imports plugin/shared/home.ts first
// (test/harness.ts does), and the server's code opens the database there as it loads.
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-kept-rows-")));
Object.assign(process.env, { AGENTBOOK_HOME: path.join(BASE, "home"), HOME: path.join(BASE, "person"), AGENTBOOK_MEMORY_MESSAGES: "40", AGENTBOOK_RECORDS_SOON_MS: "1e9" });
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_FILES"]) delete process.env[k];
fs.mkdirSync(process.env.HOME);
process.env.AGENTBOOK_CHECK_ROWS ??= "1";
const { HOME } = await import("../plugin/shared/home.ts");
if (HOME !== process.env.AGENTBOOK_HOME) throw new Error(`this test's agentbook would be the one in ${HOME}`);
const { createStore, publicState, effectiveOf } = await import("../plugin/shared/store.ts");
const { ONE } = await import("../plugin/shared/touched.ts");

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
type Loose = { t: string; [k: string]: unknown };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- a machine's rows ---------- */
const store = createStore({ file: path.join(BASE, "agentbook.db"), filesDir: path.join(BASE, "files"), legacy: false });
const { state } = store;
const kept: KeptRows = new Map();
const rowsNow = () => new Map(publicState(state, { kept }).sessions.map((s) => [s.id, s]));
const put = (op: Loose, at = new Date().toISOString()) => (store.ingest as (op: Loose) => unknown)({ ...op, at });
const hello = (id: string, more = {}) => put({ t: "session.hello", proc: `p-${id}`, session_id: id, agent: "claude", agent_name: "Claude", kind: "claude-code", label: id, named: true, root: "/w", ...more });
for (const id of ["a", "b", "c", "d", "copy"]) {
  hello(id);
  put({ t: "message.add", post: id, mid: `m-${id}`, from: "human", via: "dash", text: `Do ${id}` });
  put({ t: "message.add", post: id, mid: `r-${id}`, from: "agent", text: `Did ${id}`, ext: `x-${id}` });
}
put({ t: "file.add", post: "a", fid: "f-a", from: "agent", name: "a.png", size: 1, stored: "a.png" });

// Each op, on `b` unless it says, and whether it's one thread's.
const step = { id: "h1", kind: "pr", about: "x", at: new Date().toISOString() };
const fallback = { agent: null, why: "usage", at: new Date().toISOString() };
const pipeline = { name: "Ship", path: "ship.json", status: "running", at: new Date().toISOString(), visits: [{ step: "one", post: "d", at: new Date().toISOString() }] };
const ops: Loose[] = [
  { t: "session.status", state: "working", turn: "start", text: "Reading" },
  { t: "session.shape", shape: { verdict: { line: "Done" } } },
  { t: "session.status", turn: "end" },
  { t: "session.post", title: "A headline", text: "Why" },
  { t: "session.update", text: "Shipped" },
  { t: "session.pr", url: "https://github.com/o/r/pull/1", number: 1, repo: "o/r", how: "opened" },
  { t: "session.pr", url: "https://github.com/o/r/pull/1", gh: { state: "open" } },
  { t: "session.attach", key: "n", type: "note", title: "Note", data: { text: "One" } },
  { t: "session.attach", key: "n", data: { text: "Two" } },
  { t: "session.run", mid: "m-b", block: 0, state: "running" },
  { t: "session.flag", pinned: true },
  { t: "session.flag", archived: true },
  { t: "session.flag", archived: false },
  { t: "session.flag", dismissed: new Date().toISOString() },
  { t: "question.ask", qid: "q-b", title: "Which?", options: ["x", "y"], key: "k" },
  { t: "question.ask", qid: "q-b2", title: "Which now?", options: ["x", "y"], key: "k" },
  { t: "question.answer", qid: "q-b2", value: "x" },
  { t: "question.ask", qid: "q-b3", title: "Rebase first?", options: ["x", "y"], lead: "a" },
  { t: "question.pass", qid: "q-b3", post: "b" },
  { t: "session.goal", goal: { text: "Every check passes", state: "on", by: "you", at: "2026-12-29T10:00:00.000Z", since: "2026-12-29T10:00:00.000Z" } },
  { t: "session.goal", goal: null },
  { t: "session.booked", next: { day: "2027-01-08", text: "Tag the release" } },
  { t: "session.booked", next: null },
  { t: "session.off", off: true },
  { t: "session.off", off: false },
  { t: "session.group", gid: "g1" },
  { t: "session.wip", sid: "w1" },
  { t: "session.paged", pid: "pg1" },
  { t: "session.when", hook: step },
  { t: "session.when", id: "h1" },
  { t: "session.visibility", visibility: "private" },
  { t: "session.where", branch: "other", cwd: "/w/x" },
  { t: "session.landed", branch: "other" },
  { t: "session.skills", skills: [{ name: "s" }] },
  { t: "session.mcps", mcps: [{ name: "m" }] },
  { t: "session.paused", paused: "you" },
  { t: "session.paused", paused: null },
  { t: "session.from", started_from: "a", by: "you" },
  { t: "session.pipeline", pipeline },
  { t: "session.model", model: "claude-opus-5-6" },
  { t: "session.mode", mode: "plan", pick: "auto" },
  { t: "session.effort", effort: "high" },
  { t: "session.fallback", fallback },
  { t: "session.fallback", fallback: null },
  { t: "session.snapshot", ai_title: "Its name", model: "claude-opus-5-6", stats: { steps: 3 }, context: { used: 9, max: 10 }, loops: [] },
  { t: "message.add", mid: "m-q", from: "human", via: "dash", text: "And then?", queue: true },
  { t: "message.release", mid: "m-q" },
  { t: "message.add", mid: "m-last", from: "agent", text: "All done." },
  { t: "message.text", ext: "x-b", text: "Did b, again" },
  { t: "message.fail", mids: ["m-q"], error: "Couldn't reach Claude." },
  { t: "message.retry", mid: "m-q" },
  { t: "message.drop", mids: ["m-q"] },
  { t: "message.add", mid: "m-f", from: "human", via: "dash", text: "Look", files: ["f-a"] }, // a's picture, now b's
  { t: "message.files", ext: "x-b", files: ["f-a"] },
  { t: "file.add", fid: "f-b", from: "agent", name: "b.png", size: 2, stored: "b.png" },
  { t: "file.size", fid: "f-b", size: 5 },
  { t: "file.blob", fid: "f-b", blob: "0".repeat(64), size: 6 },
  { t: "file.remove", fid: "f-b" },
  { t: "session.status", failed: "authentication_error", text: "Log in", turn: "end" },
  { t: "session.sleep", reason: "Asleep" },
  { t: "launch.add", lid: "l1", post: "b", agent: "claude", root: "/w", prompt: "Go on", resume: true }, // wakes b
  { t: "launch.fail", lid: "l1", error: "It couldn't start." },
  { t: "session.gone", reason: "Ended" },
  { t: "session.fold", post: "c", copy: "copy" }, // the copy's conversation goes to c
  { t: "session.hello", proc: "p-d", session_id: "e", agent: "claude", kind: "claude-code", label: "e", named: true }, // d is cleared, and e starts
  { t: "agent.hidden", agent: "claude", hidden: true },
  { t: "outbox.ack", oids: [] },
];
rowsNow();
const wrong: string[] = [];
const spread: string[] = [];
const idle: string[] = [];
const seen = new Set<string>();
const NO_THREAD = ["post", "qid", "lid", "fid"];
for (const op0 of ops) {
  const op = NO_THREAD.some((k) => k in op0) && !["question.ask", "file.add"].includes(op0.t) ? op0 : op0.t.startsWith("agent.") || op0.t === "outbox.ack" || op0.t === "session.hello" ? op0 : { post: "b", ...op0 };
  const was = rowsNow();
  const before = JSON.stringify(state.sessions.b) + JSON.stringify(state.messages) + JSON.stringify(state.questions) + JSON.stringify(state.files);
  put(op);
  const now = rowsNow();
  if (!same([...now.values()], publicState(state).sessions)) wrong.push(op.t);
  if (!ONE.has(op.t) || (op.files as unknown[])?.length) continue;
  seen.add(op.t);
  if (before === JSON.stringify(state.sessions.b) + JSON.stringify(state.messages) + JSON.stringify(state.questions) + JSON.stringify(state.files)) idle.push(op.t);
  // (`d` is a step of b's pipeline once it has one, which its own row says.)
  for (const [id, row] of now) if (id !== "b" && !(id === "d" && op.t === "session.pipeline") && row !== was.get(id)) spread.push(`${op.t}: ${id}`);
  if (now.get("b") === was.get("b")) spread.push(`${op.t}: b is the same object`);
}
check(!wrong.length, `after each of ${ops.length} ops, the rows kept are the ones made from nothing${wrong.length ? `: not after ${wrong.join(", ")}` : ""}`);
check(!spread.length, `an op of one thread makes that thread's row again, and no other${spread.length ? `: ${spread.join("; ")}` : ""}`);
const untried = [...ONE].filter((t) => !seen.has(t));
check(!untried.length, `every kind that counts as one thread's was tried${untried.length ? `: not ${untried.join(", ")}` : ""}`);
check(!idle.length, `and each one did something${idle.length ? `: not ${idle.join(", ")}` : ""}`);
check(!kept.has("d") === !state.sessions.d && kept.size <= Object.keys(state.sessions).length, "a thread that's gone isn't kept");

/* ---------- what a machine says between turns, and how a guest's thread is going ---------- */
{
  const work = [{ id: "sh", kind: "shell", title: "npm test", started: new Date().toISOString() }];
  const at = (going: () => typeof work | null) => publicState(state, { kept, going: (s) => (s.id === "a" ? going() : null) }).sessions.find((s) => s.id === "a");
  const quiet = at(() => null);
  const busy = at(() => work);
  check(quiet.effective !== "working" && busy.effective === "working" && at(() => work) === busy && at(() => null).effective === quiet.effective, "a thread with work going between its turns says so, and no longer once that's over");
  const how = () => [effectiveOf(state, "c"), effectiveOf(state, "c")].join();
  const first = how();
  put({ t: "session.status", post: "c", state: "working", turn: "start" });
  const going = how();
  put({ t: "session.status", post: "c", state: "idle", turn: "end" });
  put({ t: "question.ask", post: "c", qid: "q-c", title: "Which?", options: ["x"] });
  const asks = how();
  put({ t: "question.answer", qid: "q-c", value: "x" });
  check(first === "idle,idle" && going === "working,working" && asks === "needs,needs" && how() === "idle,idle", "how a guest's thread is going follows its turns and what it asks");
}

/* ---------- histories out of memory and back ---------- */
{
  const old = (n: number) => new Date(Date.now() - 864e5 + n * 1000).toISOString();
  for (let i = 0; i < 12; i++) {
    (store.ingest as (op: Loose) => unknown)({ t: "session.hello", proc: `p-o${i}`, session_id: `o${i}`, agent: "claude", kind: "claude-code", label: `o${i}`, named: true, at: old(i) });
    for (let m = 0; m < 6; m++) put({ t: "message.add", post: `o${i}`, mid: `o${i}-${m}`, from: m % 2 ? "agent" : "human", via: "dash", text: `Line ${m}`, when: old(i) }, old(i));
  }
  rowsNow();
  store.checkpoint(true);
  const out = Object.keys(state.sessions).filter((id) => state.cold.has(id));
  const right = () => same([...rowsNow().values()], publicState(state).sessions);
  check(out.length > 0 && right(), `with ${out.length} histories out of memory, the rows are still right`);
  put({ t: "message.add", post: out[0], mid: "back", from: "agent", text: "Back" });
  check(!state.cold.has(out[0]) && right() && rowsNow().get(out[0]).messages === 7, "one that comes back is counted whole");
}
store.close();

/* ---------- the page's rows ---------- */
{
  const { relay, state: server, storage, commit, accounts } = await import("../server/core/state.ts");
  const { AccountTables } = await import("../server/storage/accounts.ts");
  const { viewForReq } = await import("../server/api/views.ts");
  const { sideOf, isKept } = await import("../server/side.ts");
  const at = new Date().toISOString();
  storage.use(AccountTables).insertUser({ id: "u1", username: "oscar", password: "x", role: "admin", created: at } as never);
  storage.use(AccountTables).insertUser({ id: "u2", username: "olga", password: "x", role: "member", created: at } as never);
  const D = relay.device("d1", { name: "laptop", user_id: "u1" });
  const E = relay.device("d2", { name: "tower", user_id: "u1" });
  D.seen = E.seen = Date.now();
  D.polls = E.polls = 1;
  const on = (M: typeof D, op: Loose) => (M.store.ingest as (op: Loose) => unknown)({ at: new Date().toISOString(), ...op });
  for (const [M, ids] of [[D, ["a", "b", "c"]], [E, ["b", "z"]]] as const)
    for (const id of ids) {
      on(M, { t: "session.hello", proc: `p-${id}`, session_id: id, agent: "claude", agent_name: "Claude", kind: "claude-code", label: id, named: true, root: "/w" });
      on(M, { t: "message.add", post: id, mid: `m-${id}`, from: "agent", text: `Did ${id}` });
    }
  // b is on both: the second's is named after its machine, from when the page first says its name. Its own `z` came from it.
  on(E, { t: "session.from", post: "z", started_from: "b", by: "you" });
  const req = { user: accounts.byId("u1") } as Parameters<typeof viewForReq>[0];
  const rows: NonNullable<Parameters<typeof sideOf>[1]> = new Map();
  const side = () => sideOf(viewForReq(req) as Parameters<typeof sideOf>[0], rows);
  const whole = () => sideOf(viewForReq(req) as Parameters<typeof sideOf>[0]);
  const id = (M: typeof D, local: string) => `thread:${relay.idOf(M, local)}`;
  side();
  relay.idOf(D, "b");
  const other = relay.idOf(E, "b");
  check(other !== "b" && (side().records[id(E, "z")] as { started_from?: string }).started_from === other, "a thread named after its machine is linked by that name");

  const changes: [string, () => unknown, string[]][] = [
    ["a message", () => on(D, { t: "message.add", post: "a", mid: "m-new", from: "agent", text: "More" }), [id(D, "a")]],
    ["a new title", () => on(D, { t: "session.post", post: "b", title: "Renamed" }), [id(D, "b")]],
    ["a pin", () => accounts.pin("u1", relay.idOf(D, "c"), true), [id(D, "c")]],
    ["its turn's start, as its machine says it", () => on(E, { t: "session.status", post: "z", state: "working", turn: "start" }), [id(E, "z")]],
    ["a group", () => (commit({ t: "group.create", gid: "g1", name: "Ship", owner: "u1", by: { user: "oscar" }, members: [] } as never), commit({ t: "group.post", gid: "g1", post: relay.idOf(D, "a"), by: { user: "oscar" } } as never)), [id(D, "a")]],
    ["another member of the group", () => commit({ t: "group.post", gid: "g1", post: relay.idOf(D, "b"), by: { user: "oscar" } } as never), [id(D, "b")]],
    ["someone put on it", () => commit({ t: "thread.people", post: relay.idOf(D, "a"), user: "u2", role: "view", by: "oscar" } as never), [id(D, "a")]],
    ["what they may do on it", () => commit({ t: "thread.people", post: relay.idOf(D, "a"), user: "u2", role: "edit", by: "oscar" } as never), [id(D, "a")]],
    ["something it writes nowhere on its row", () => on(D, { t: "session.shape", post: "a", shape: { verdict: { line: "x" } } }), []],
    ["when its machine tries again", () => relay.ingest(E, { info: { "post:z": { pickup: "2030-01-01T00:00:00Z" } } }), [id(E, "z")]],
    ["a machine that goes off", () => (E.polls = 0, E.seen = 0), [id(E, "b"), id(E, "z")]],
    ["its archiving", () => on(D, { t: "session.flag", post: "c", archived: true }), [id(D, "c")]],
  ];
  for (const [what, change, of] of changes) {
    const was = side().records;
    change();
    const now = side();
    const made = whole();
    const moved = Object.keys({ ...was, ...now.records }).filter((k) => k.startsWith("thread:") && was[k] !== now.records[k]).sort();
    check(same(now, made) && same(moved, [...of].sort()), `${what}: ${of.length || "no"} row${of.length === 1 ? "" : "s"} made again${same(now, made) ? "" : ", and the sidebar isn't the one made from nothing"}${same(moved, [...of].sort()) ? "" : ` (${moved.join(", ") || "none"})`}`);
  }
  const s = side();
  check(!("pickup" in (s.records[id(E, "z")] as object)), "while it's off, nothing says when it tries again");
  check(Object.entries(s.records).every(([k, r]) => !k.startsWith("thread:") || isKept(r as object)) && !Object.entries(whole().records).some(([k, r]) => k.startsWith("thread:") && isKept(r as object)), "only rows made for an open page are said as JSON once");
  // A group's count, as counted over its threads' whole records before.
  check((s.records["group:g1"] as { posts?: number }).posts === 2 && Object.keys(server.group_posts).length === 2, "the group counts its two threads");
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
