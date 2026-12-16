#!/usr/bin/env node
// The Feed as a chat, worked out (web/lib/chat.ts): which chip the Feed's filters are and back, the last thing said in
// each thread and the list's order, and the open thread as who said what, with how a question in it is answered.
// Run: node test/chat.ts

import assert from "node:assert/strict";
import { answersBy, birdHue, chatLines, drawnFor, exchangeOf, filtersOf, firstOpen, inOrder, lastLine, placeOf, plainLine, saysOf } from "../web/lib/chat.ts";
import type { ChatPlace, LastLine } from "../web/lib/chat.ts";
import type { Sub } from "../web/lib/subs.ts";
import type { Message, Question, Scope, Thread } from "../web/lib/types.ts";

// A chip is the Feed's filters, there and back.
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
  assert.equal(at(scope, status).kind, "mixed", `${why}: no one chip`);

const thread = (id: string, extra: Partial<Thread> = {}): Thread => ({ id, agent: "claude", effective: "idle", updated: "2026-12-01T00:00:00Z", workspaces: ["w1"], mine: true, ...extra }) as Thread;

// A thread's latest exchange.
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

// The last thing said, for its row.
const ask = (id: string, when: string, extra: Partial<Question> = {}) => ({ id, post: "t", kind: "choice", title: id, options: [], asked: when, answered: null, value: null, by: null, ...extra }) as unknown as Question;
const last = (msgs: Message[], open: Question | null = null, extra: Partial<Thread> = {}) => {
  const l = lastLine(thread("t", { last_messages: msgs, ...extra }), open);
  return `${l.who || "-"} ${l.text}`;
};
const asked = msg("1", "human", "fix it");
const told = msg("2", "agent", "## It's **fixed**: see [the PR](https://x.y/1)\n\nMore.");
assert.equal(last([asked, told]), "agent It's fixed: see the PR", "its reply's first line, as plain words");
assert.equal(last([asked, msg("2", "agent", "All of it.", { shape: { verdict: { line: "Fixed" } } })]), "agent Fixed", "the line of its reply, where it has one");
assert.equal(last([told, msg("3", "human", "and the test?")]), "you and the test?", "what you said, while it waits for an answer");
assert.equal(last([asked, told], ask("Which one?", "2026-12-01T11:00:00Z")), "agent Which one?", "what it asks you, while that's open");
assert.equal(last([], ask("x", "2026-12-01T11:00:00Z", { kind: "permission", tool_name: "Bash" })), "agent Allow Bash?");
assert.equal(last([msg("1", "human", "Run the digest", { routine: { id: "r" } })]), "- Run the digest", "a routine's run isn't you");
assert.equal(last([msg("1", "human", 'This is a run of the routine "Digest" on agentbook (http://x). It is 8:00.\n\nWrite it.')]), "- Digest ran", "nor is the header its agent gets");
assert.equal(last([], null, { prompt: "Add a health check" }), "you Add a health check", "before its messages are here, what it was started with");
assert.equal(plainLine("\n```ts\nconst x = 1\n```"), "const x = 1");
assert.equal(plainLine(""), "");

// The list: pinned ones, then the latest said on top.
const row = (id: string, at: string, pinned = false) => ({ t: thread(id, { pinned }), last: { who: "you", text: "", at } as LastLine });
assert.deepEqual(inOrder([row("old", "2026-12-01"), row("new", "2026-12-03"), row("pin", "2026-11-01", true), row("mid", "2026-12-02")]).map((r) => r.t.id), ["pin", "new", "mid", "old"]);

// The open thread: everything said in it in order, each by who said it.
const sub = (id: string, kind: Sub["kind"], state: Sub["state"], started: string, extra: Partial<Sub> = {}): Sub => ({ id, kind, name: id, title: id, state, started, at: started, can: { open: null, stop: false, say: null, back: false }, ...extra });
const noon = (min: number, day = 1) => `2026-12-0${day}T12:${String(min).padStart(2, "0")}:00Z`;
const line = (id: string, from: Message["from"], when: string, extra: object = {}): Message => ({ ...msg("1", from, id), id, at: when, ...extra }) as Message;
const chat = (x: Partial<Parameters<typeof chatLines>[0]>) => chatLines({ id: "t", messages: [], at: (q) => q.asked, whoOf: (m) => (m.routine ? null : m.from === "human" ? "you" : ""), ...x });
const drawn = (x: Partial<Parameters<typeof chatLines>[0]>) => chat(x).map((l) => `${l.when ? "| " : ""}${l.more ? "+" : ""}${l.who === null ? "-" : l.who || "it"} ${l.key}`);
assert.deepEqual(
  drawn({ messages: [line("b", "agent", noon(2)), line("a", "human", noon(1)), line("b2", "agent", noon(3)), line("c", "agent", noon(20)), line("d", "agent", noon(1, 2))] }),
  ["| you a", "it b", "+it b2", "| it c", "| it d"],
  "by when it was said, the same one's together, and when over the first after a while or of its day",
);
assert.deepEqual(
  drawn({
    messages: [line("a", "human", noon(1)), line("z", "agent", noon(9))],
    questions: [ask("open", noon(8)), ask("later", noon(9)), ask("picked", noon(2), { answered: noon(3), value: "Batch it", by: "human" }), ask("late", noon(4), { answered: noon(5), value: "200", by: "default" }), ask("may", noon(6), { kind: "permission", answered: noon(7), value: "allow", by: "human" })],
  }),
  ["| you a", "it q:picked", "you a:picked", "it q:late", "+it z", "+it q:open"],
  "what you answered is yours; one that answered itself has no answer of yours, a permission you gave is gone, and of those open the first one shows, last",
);
assert.deepEqual(drawn({ questions: [ask("guest", noon(8), { post: "g" })] }), ["| g q:guest"], "a guest's question is the guest's");
assert.deepEqual(
  chat({ messages: [line("a", "human", noon(1)), line("r", "human", noon(6), { routine: { id: "r", name: "Daily" } })], subs: [sub("one", "subagent", "done", noon(2)), sub("two", "subagent", "running", noon(3)), sub("server", "command", "running", noon(5)), sub("wren", "guest", "idle", noon(2), { at: noon(8), thread: thread("wren") }), sub("ana", "person", "idle", noon(4))] }).map((l) => `${l.who === null ? "-" : ""}${l.key}`),
  ["a", "-sub:ana", "-r", "-sub:wren"],
  "other threads and people are in it, where they last spoke; its subagents and what it runs aren't",
);

// How a question is answered.
assert.equal(firstOpen([ask("b", noon(3)), ask("a", noon(2)), ask("done", noon(1), { answered: noon(2) })])?.id, "a");
assert.equal(firstOpen([]), null);
const by = (kind: Question["kind"], other = false) => Object.entries(answersBy({ kind, other } as Question)).filter(([, on]) => on).map(([k]) => k).join();
assert.deepEqual([by("permission"), by("approve"), by("choice"), by("choice", true), by("text"), by("multi"), by("file"), by("secret")], ["picks", "picks", "picks", "picks,words", "words", "", "", ""], "with a press, in the box, or on a card of its own");

assert.deepEqual(drawnFor({}), []);
assert.deepEqual(drawnFor({ shape: { verdict: { kind: "done", line: "Fixed" }, replies: ["Merge it"], checks: [{ status: "passed", label: "tests" }] } }), [], "its line is in the chat, and what it suggests or what passed isn't worth a link");
assert.deepEqual(drawnFor({ shape: { verdict: { kind: "found", line: "x", open: [{ text: "Merge", whose: "you" }] }, checks: [{ status: "failed", label: "lint" }], cards: [{ title: "a" }] } }), ["what's next", "options to pick", "checks"]);

assert.equal(birdHue("finch"), birdHue("finch"));
assert.ok(new Set(["finch", "egret", "heron", "quail", "osprey", "wren", "kite", "tern"].map(birdHue)).size > 3, "birds in a list are told apart");

console.log("ok  the chat: its chips are the Feed's filters, its list is by what was last said, and an open thread is who said what");
