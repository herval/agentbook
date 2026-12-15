#!/usr/bin/env node
// The Feed as a chat, worked out (web/lib/chat.ts): which channel the Feed's filters are and back, what each
// channel counts, your agents by machine, what a thread says as one message, and which of its subthreads show under it.
// Run: node test/chat.ts

import assert from "node:assert/strict";
import { askIsTitle, birdHue, chatLines, chatMachines, chatRows, countIn, drawnFor, exchangeOf, filtersOf, helpersOf, meanwhile, placeOf, saysOf, speakersOf } from "../web/lib/chat.ts";
import type { ChatPlace } from "../web/lib/chat.ts";
import type { Sub } from "../web/lib/subs.ts";
import type { AgentRow, MachineRow, Message, Question, Scope, Step, Thread } from "../web/lib/types.ts";

const agent = (id: string, machine: string, extra: Partial<AgentRow> = {}): AgentRow => ({ id, name: id, kind: "claude-code", machine, mine: true, ...extra }) as AgentRow;
const box = (name: string, extra: Partial<MachineRow> = {}): MachineRow => ({ name, mine: true, online: true, ...extra });
const agents = [agent("claude", "laptop"), agent("codex", "laptop"), agent("tower~claude", "tower"), agent("pato", "laptop", { host: "tower" }), agent("solo", "attic"), agent("shy", "laptop", { hidden: true }), agent("ana~claude", "ana", { mine: false })];
const machines = chatMachines(agents, [box("tower"), box("attic", { online: false }), box("laptop"), box("empty"), box("ana", { mine: false })], "laptop");
assert.deepEqual(
  machines,
  [
    { name: "laptop", off: false, agents: ["claude", "codex"] },
    { name: "attic", off: true, agents: ["solo"] },
    { name: "tower", off: false, agents: ["tower~claude", "pato"] },
  ],
  "this page's machine first, then by name, each with your agents on it: an OpenClaw one on its gateway's, none hidden, none of someone else's, no machine with none",
);

// A channel is the Feed's filters, there and back.
const dms = new Set(["pato", "solo"]);
const at = (scope: Partial<Scope>, status = "all") => placeOf({ agent: [], workspace: [], page: [], group: [], ...scope }, status, dms);
const places: ChatPlace[] = [{ kind: "all", id: "" }, { kind: "needs", id: "" }, { kind: "ws", id: "w1" }, { kind: "group", id: "g1" }, { kind: "dm", id: "pato" }];
for (const p of places) {
  const f = filtersOf(p);
  assert.deepEqual(placeOf(f.scope, f.status, dms), p, `${p.kind}, there and back`);
}
for (const [why, scope, status] of [
  ["two workspaces", { workspace: ["w1", "w2"] }, "all"],
  ["a workspace in a group", { workspace: ["w1"], group: ["g1"] }, "all"],
  ["an agent with no direct messages", { agent: ["claude"] }, "all"],
  ["two agents", { agent: ["pato", "solo"] }, "all"],
  ["a page", { page: ["p1"] }, "all"],
  ["a workspace's running threads", { workspace: ["w1"] }, "working"],
  ["what needs you in a workspace", { workspace: ["w1"] }, "needs"],
  ["every running thread", {}, "working"],
  ["a direct message in a workspace", { agent: ["pato"], workspace: ["w1"] }, "all"],
] as [string, Partial<Scope>, string][])
  assert.equal(at(scope, status).kind, "mixed", `${why}: no one channel`);

// What the channels count.
const thread = (id: string, extra: Partial<Thread> = {}): Thread => ({ id, agent: "claude", effective: "idle", updated: "2026-12-01T00:00:00Z", workspaces: ["w1"], mine: true, ...extra }) as Thread;
const rows = Object.fromEntries(
  [
    thread("idle", { unread: true }),
    thread("runs", { effective: "working", updated: "2026-12-02T00:00:00Z" }),
    thread("runs-later", { effective: "working", updated: "2026-12-03T00:00:00Z", group: "g1" }),
    thread("asks", { effective: "needs", unread: true, workspaces: ["w2"] }),
    thread("side", { started_from: "idle", effective: "working" }),
    thread("orphan", { started_from: "gone", workspaces: ["w2"] }),
    thread("tower", { agent: "tower~claude", effective: "working" }),
    thread("duck", { agent: "pato", workspaces: [] }),
    thread("put away", { archived: true, unread: true }),
    thread("hidden", { hidden: true, unread: true }),
    thread("theirs", { mine: false, unread: true }),
  ].map((t) => [t.id, t]),
);
const ids = (list: Thread[]) => list.map((t) => t.id).sort();
const is = { live: (t: Thread) => t.effective === "working", needs: (t: Thread) => t.effective === "needs" };
assert.deepEqual(ids(chatRows(rows)), ["asks", "duck", "idle", "orphan", "runs", "runs-later", "tower"], "yours, not archived or hidden, and no subthread where its parent is there");
const count = (p: ChatPlace) => {
  const c = countIn(chatRows(rows), p, is);
  return { n: c.n, needs: c.needs, unread: c.unread, live: c.live.map((t) => t.id) };
};
assert.deepEqual(count({ kind: "ws", id: "w1" }), { n: 4, needs: 0, unread: true, live: ["runs-later", "runs", "tower"] }, "a workspace's: the latest working first");
assert.deepEqual(count({ kind: "ws", id: "w2" }), { n: 2, needs: 1, unread: false, live: [] }, "what needs you is counted, not bold too");
assert.deepEqual(count({ kind: "dm", id: "pato" }), { n: 1, needs: 0, unread: false, live: [] }, "an agent's");
assert.equal(count({ kind: "all", id: "" }).n, 7);

// A thread as one message.
const msg = (id: string, from: string, text: string, extra: object = {}): Message => ({ id, from, text, at: `2026-12-01T10:00:0${id}Z`, ...extra }) as unknown as Message;
const says = (msgs: Message[], subs: Sub[] = []) => {
  const x = exchangeOf(thread("t", { last_messages: msgs }), subs);
  return [x.ask?.id || null, x.reply?.id || null];
};
assert.deepEqual(says([msg("1", "human", "fix it"), msg("2", "agent", "on it"), msg("3", "agent", "fixed")]), ["1", "3"], "the last thing you said, and the last of its reply");
assert.deepEqual(says([msg("1", "human", "a"), msg("2", "agent", "b"), msg("3", "human", "c")]), ["3", null], "while yours waits for an answer, what it said before isn't one");
assert.deepEqual(says([msg("2", "agent", "done")]), [null, "2"], "with yours further back");
assert.deepEqual(says([msg("1", "human", "a"), msg("2", "agent", "b"), msg("3", "agent", "", { file_id: "f" }), msg("4", "agent", "out", { command: "cost" })]), ["1", "2"], "a file or a command's output isn't its reply");
assert.deepEqual(says([msg("1", "human", "a"), msg("2", "agent", "b"), msg("3", "human", "@codex look", { guest: "g" }), msg("4", "agent", "looked", { guest: "g" })]), ["1", "2"], "what you said to an agent you brought in, and it to you, is on its own line");
assert.deepEqual(saysOf(msg("1", "agent", "All of it.\n\n---\n\nThe evidence.", { shape: { verdict: { line: "Fixed it" } } })), { line: "Fixed it", text: "All of it." }, "its verdict, and not what its agent folds away");
assert.deepEqual(saysOf(msg("1", "agent", "")), { line: "", text: "" });
assert.deepEqual(saysOf(null), { line: "", text: "" });

// What you asked, over it, unless its title is that.
assert.equal(askIsTitle("Say hi", "Say hi"), true);
const long = "Make the trip video ".repeat(9).trim();
assert.equal(askIsTitle(long, long.slice(0, 120)), true, "a title cut from what you asked");
assert.equal(askIsTitle("Fix the login bug and its test", "Fix the login bug"), false, "a short title that only starts as it does");
assert.equal(askIsTitle("", ""), false);
assert.equal(askIsTitle("Say hi", null), false);

// With no reply yet.
const mean = (extra: Partial<Thread>) => {
  const t = thread("t", extra);
  return meanwhile(t, exchangeOf(t));
};
const update = (text: string, at: string, extra: object = {}) => ({ text, at, ...extra }) as unknown as NonNullable<Thread["updates"]>[number];
assert.equal(mean({ text: "What it's about", last_messages: [msg("1", "human", "go")] }), "What it's about", "in its first turn, what it says it's about");
assert.equal(mean({ text: "About", last_messages: [msg("5", "human", "go")], updates: [update("Before", "2026-12-01T10:00:01Z"), update("Opened the PR", "2026-12-01T10:00:06Z"), update("Changed 3 files", "2026-12-01T10:00:07Z", { changes: {} })] }), "Opened the PR", "the latest result since you wrote, not the files it changed");
assert.equal(mean({ text: "About", last_messages: [msg("1", "agent", "old"), msg("5", "human", "go")] }), "", "in a later turn, nothing");

// Its subthreads, under it.
const sub = (id: string, kind: Sub["kind"], state: Sub["state"], started: string, extra: Partial<Sub> = {}): Sub => ({ id, kind, name: id, title: id, state, started, at: started, can: { open: null, stop: false, say: null, back: false }, ...extra });
const turn = "2026-12-01T10:00:00Z";
const before = "2026-12-01T09:00:00Z";
const now = "2026-12-01T10:00:05Z";
const helpers = (subs: Sub[]) => {
  const h = helpersOf(subs, turn);
  return { on: h.on.map((x) => x.id), over: h.over };
};
assert.deepEqual(helpers([sub("old", "subagent", "done", before), sub("ended", "subagent", "done", now), sub("runs", "subagent", "running", now), sub("server", "command", "running", before)]), { on: ["server", "runs", "ended"], over: 0 }, "while one runs, this turn's and any still going, the running first");
assert.deepEqual(helpers([sub("old", "subagent", "done", before), sub("a", "subagent", "done", now), sub("b", "subagent", "failed", now), sub("c", "command", "done", now)]), { on: [], over: 2 }, "once they've all ended, how many subagents this turn had");
const of = (id: string, extra: Partial<Thread> = {}) => ({ thread: thread(id, extra) });
assert.deepEqual(
  speakersOf([sub("quiet", "guest", "idle", before, of("quiet")), sub("spoke", "guest", "idle", now, of("spoke")), sub("asks", "side", "needs", before, of("asks")), sub("new", "task", "idle", before, of("new", { unread: true })), sub("starting", "guest", "starting", now), sub("helper", "subagent", "running", now)], turn).map((x) => x.id),
  ["asks", "new", "spoke"],
  "threads of their own that want you, have something new, or spoke since you wrote",
);

// The open thread, as a chat: everything said in it in order, each line by who said it.
const noon = (min: number, day = 1) => `2026-12-0${day}T12:${String(min).padStart(2, "0")}:00Z`;
const line = (id: string, from: Message["from"], when: string, extra: object = {}): Message => ({ ...msg("1", from, id), id, at: when, ...extra }) as Message;
const ask = (id: string, when: string, extra: Partial<Question> = {}) => ({ id, post: "t", kind: "choice", title: id, options: [], asked: when, answered: null, value: null, by: null, ...extra }) as unknown as Question;
const chat = (x: Partial<Parameters<typeof chatLines>[0]>) => chatLines({ id: "t", messages: [], at: (q) => q.asked, whoOf: (m) => (m.routine ? null : m.from === "human" ? "you" : ""), ...x });
const drawn = (x: Partial<Parameters<typeof chatLines>[0]>) => chat(x).map((l) => `${l.day ? "| " : ""}${l.more ? "+" : ""}${l.who === null ? "-" : l.who || "it"} ${l.key}`);
assert.deepEqual(
  drawn({ messages: [line("b", "agent", noon(2)), line("a", "human", noon(1)), line("c", "agent", noon(20)), line("d", "agent", noon(1, 2))], says: [{ id: "s", at: noon(3), text: "Looking" } as unknown as Step] }),
  ["| you a", "it b", "+it say:s", "it c", "| it d"],
  "by when it was said, what it said while it worked too; under one name while the same one goes on, until a while has passed or the day has",
);
assert.deepEqual(
  drawn({
    messages: [line("a", "human", noon(1)), line("z", "agent", noon(9))],
    questions: [ask("open", noon(8)), ask("picked", noon(2), { answered: noon(3), value: "Batch it", by: "human" }), ask("late", noon(4), { answered: noon(5), value: "200", by: "default" }), ask("may", noon(6), { kind: "permission", answered: noon(7), value: "allow", by: "human" }), ask("guest", noon(8), { post: "g" })],
  }),
  ["| you a", "it q:picked", "you a:picked", "it q:late", "- q:may", "it q:open", "g q:guest", "it z"],
  "what you answered is a line of yours; one that answered itself has none, and a permission is a note",
);
assert.deepEqual(
  chat({ messages: [line("a", "human", noon(1)), line("r", "human", noon(6), { routine: { id: "r", name: "Daily" } }), line("b", "agent", noon(7))], subs: [sub("one", "subagent", "done", noon(2)), sub("two", "subagent", "failed", noon(3)), sub("three", "subagent", "running", noon(4)), sub("ran", "command", "done", noon(5)), sub("server", "command", "running", noon(5)), sub("wren", "guest", "idle", noon(2), { at: noon(8) })] }).map((l) => (l.subs ? l.subs.map((x) => x.id).join("+") : `${l.who === null ? "-" : ""}${l.key}`)),
  ["a", "one+two", "three", "server", "-r", "b", "wren"],
  "subagents that ended are one note, a command has one while it runs, and a thread of its own is where it last spoke",
);
assert.deepEqual(drawnFor({}), []);
assert.deepEqual(drawnFor({ shape: { verdict: { kind: "done", line: "Fixed" }, replies: ["Merge it"], checks: [{ status: "passed", label: "tests" }] } }), [], "its line is in the chat, and what it suggests or what passed isn't worth a link");
assert.deepEqual(drawnFor({ shape: { verdict: { kind: "found", line: "x", open: [{ text: "Merge", whose: "you" }] }, checks: [{ status: "failed", label: "lint" }], cards: [{ title: "a" }] } }), ["what's next", "options to pick", "checks"]);

assert.equal(birdHue("finch"), birdHue("finch"));
assert.ok(new Set(["finch", "egret", "heron", "quail", "osprey", "wren", "kite", "tern"].map(birdHue)).size > 3, "birds of a channel are told apart");

console.log("ok  the chat: its channels are the Feed's filters, a thread is one message, and its subthreads are under it");
