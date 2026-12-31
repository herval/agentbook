#!/usr/bin/env node
// A thread's subthreads (web/lib/subs.ts): one shape for side threads, threads it started, guests, subagents, what it
// left running after its turn and what it set running on its own; what each can do; which have a tab over its
// conversation, and the side column's order; and which threads go under their parent on the feed and in the sidebar. And a
// person elsewhere who wrote on it: one tab each,
// held for you, with what you sent on to its agent and its answer.
// Run: node test/subs.ts

import { passedFrom, passedNote, passedText } from "../plugin/shared/people-said.ts";
import { backgroundOf, fullName, inBackground, inTabs, latestOf, latestTab, listOrder, needsTab, needsYouIn, nestsUnder, onCard, parentOf, rowsUnder, runs, saidRuns, settledAt, stateWord, statusSub, statusSubVerb, subAt, subLine, subsOf, tabsOf, talks, workingWhileAsked } from "../web/lib/subs.ts";
import type { Question, Step, Thread } from "../web/lib/types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const T = (min: number) => new Date(Date.parse("2026-12-01T10:00:00Z") + min * 60e3).toISOString();

const parent = {
  id: "egret",
  label: "egret",
  agent: "claude",
  mine: true,
  started: T(0),
  updated: T(30),
  workers: [
    { id: "ea1", title: "Find N+1 queries", state: "running", started: T(1), n: 7, step: { title: "Benchmark the orders endpoint" } },
    { id: "ea2", title: "Check the indexes", state: "done", started: T(1), ended: T(9), n: 4 },
    { id: "ea3", title: "Profile the page", state: "failed", started: T(1), ended: T(5), error: "API Error: overloaded" },
  ],
  going: [
    { id: "ea1", kind: "subagent", title: "Find N+1 queries", worker: "ea1" },
    { id: "bash-9", kind: "shell", title: "Run the full test suite with four jobs", started: T(20), out: true },
    { id: "mon-1", kind: "monitor", title: "Watch the deploy", started: T(21) },
  ],
  left: [{ id: "pg:4411", title: "Queue the render", started: T(22), now: "ffmpeg -i in.mov out.mp4" }],
} as unknown as Thread;
const side = { id: "ibis", label: "ibis", title: "Is marked safe?", agent: "claude", mine: true, started_from: "egret", side_at: T(10), launch: "l1", effective: "done", updated: T(14), reply: { text: "It needs one.\n\nRun DOMPurify.", at: T(14), verdict: { line: "It needs a sanitizer" } } } as unknown as Thread;
const task = { id: "starling", label: "starling", title: "Draft the renewal", agent: "claude", started_from: "egret", effective: "working", busy: true, started: T(12) } as unknown as Thread;
const other = { id: "kite", label: "kite", started_from: "someone-else", effective: "working" } as unknown as Thread;
const messages = [{ id: "m1", from: "human", via: "side", launch: "l1", text: "Is marked safe?", at: T(10) }, { id: "m2", from: "human", via: "side", launch: "l2", text: "Look at the logs", at: T(25) }, { id: "m3", from: "human", via: "side", launch: "l3", text: "And the cache", at: T(26) }];
const launches = [
  { id: "l2", side_of: "egret", prompt: "Look at the logs", at: T(25) },
  { id: "l3", side_of: "egret", prompt: "And the cache", at: T(26), error: "Workspace not trusted. Run `claude` in /x once and accept" },
  { id: "l4", side_of: "kite", prompt: "Not this one", at: T(26) },
];
const NAMES: Record<string, string> = { claude: "Claude", grok: "Grok", codex: "Codex" };
const agentName = (id: string) => NAMES[id];
const subs = subsOf(parent, { started: [side, task, other], launches, messages, agentName } as never);
const by = (id: string) => subs.find((x) => x.id === id);

check(subs.length === 10, `every kind is one subthread: 3 subagents, a command, a monitor, a process, a side thread, a task, two starts (${subs.map((x) => x.id).join(", ")})`);
check(by("w:ea1")?.kind === "subagent" && by("w:ea1").state === "running" && by("w:ea1").now === "Benchmark the orders endpoint" && by("w:ea1").steps === 7 && by("w:ea1").can.open === "steps", "a running subagent says what it's on and opens to its steps");
check(!!by("w:ea1")?.going && !subs.some((x) => x.id === "g:ea1"), "what it left running that's a subagent is that subagent, not a second row");
check(by("w:ea2")?.state === "done" && by("w:ea3")?.state === "failed" && by("w:ea3").result === "API Error: overloaded" && subLine(by("w:ea3")) === "API Error: overloaded", "one that ended says how, and why it failed");
check(by("g:bash-9")?.kind === "command" && by("g:bash-9").can.stop && by("g:bash-9").can.open === "output" && by("g:bash-9").can.say === "parent", "a command it left running opens to its output and stops, and its box writes to its parent");
check(by("g:mon-1")?.kind === "monitor" && !by("g:mon-1").can.stop && by("g:mon-1").can.open === null, "a monitor whose output its machine can't read can't be opened or stopped");
check(by("p:pg:4411")?.kind === "process" && by("p:pg:4411").can.stop && by("p:pg:4411").now === "ffmpeg -i in.mov out.mp4", "a process it set running on its own says what runs in it, and stops");
const s = by("ibis");
check(s?.kind === "side" && s.state === "idle" && s.from === "m1" && s.result === "It needs a sanitizer" && s.can.back && s.can.open === "thread", "a side thread sits under what you sent, says its reply's line, and can bring it back");
check(by("starling")?.kind === "task" && by("starling").state === "running" && by("starling").can.stop && !by("starling").can.back, "a thread it started is a task, running, which stops as any thread does");
check(!subs.some((x) => x.thread?.id === "kite") && !subs.some((x) => x.launch?.id === "l4"), "another thread's subthreads aren't its");
check(by("l:l2")?.state === "starting" && by("l:l2").from === "m2" && by("l:l3")?.state === "failed" && /not trusted/.test(by("l:l3").result || ""), "what you sent on the side that isn't a thread yet is starting, or couldn't start");

const order = listOrder(subs).map((x) => x.id);
const firstEnded = order.findIndex((id) => !runs(subs.find((x) => x.id === id)));
check(order.slice(0, firstEnded).every((id) => runs(subs.find((x) => x.id === id))) && order.slice(firstEnded).every((id) => !runs(subs.find((x) => x.id === id))), "the side column has those running first, then those that ended");
check(order[0] === "w:ea1", "oldest running first");

// Someone else's thread: what it has going shows, but its processes don't, and nothing opens or stops.
const theirs = subsOf({ ...parent, mine: false } as Thread, { started: [], launches: [], messages: [] });
check(theirs.length === 3 && !theirs.some((x) => x.kind === "process") && theirs.every((x) => !x.can.stop && x.can.open === null && x.can.say === null), "on a thread you don't own, what it has going shows, its processes don't, and nothing opens, stops or takes a message");

// On the feed and in the sidebar: a subthread goes under its parent when that's listed too, unless it needs you.
const listed = (ids: string[]) => (id: string) => ids.includes(id);
check(nestsUnder(side, listed(["egret"])) && !nestsUnder(side, listed(["quail"])), "a side thread goes under its parent's card when its parent is on the feed, and has its own when not");
check(!nestsUnder({ ...side, effective: "needs" } as Thread, listed(["egret"])) && !nestsUnder({ ...side, open_questions: 1 } as Thread, listed(["egret"])), "one that needs you keeps its own card");
check(!nestsUnder(parent, listed(["egret"])), "a thread that isn't anyone's subthread stays");

// Guests: an agent you @-ed into it, a thread of its own, whose words show in its conversation.
const guests = [
  { id: "plover", label: "plover", title: "Review the migration", agent: "codex", mine: true, effective: "working", busy: true, at: T(15), live: { step: { title: "Read db/migrate.sql" }, steps: 3 } },
  { id: "tern", label: "tern", title: "Name the release", agent: "claude", mine: true, effective: "idle", at: T(16), updated: T(18) },
  { id: "l9", agent: "claude", effective: "starting", at: T(28), label: null },
  { id: "l8", agent: "grok", effective: "failed", error: "Grok isn't signed in", at: T(27), label: null },
] as unknown as Thread[];
const gs = subsOf(parent, { started: [side, task], launches: [], messages, guests, agentName } as never);
const g = (id: string) => gs.find((x) => x.id === id);
check(g("plover")?.kind === "guest" && g("plover").state === "running" && g("plover").now === "Read db/migrate.sql" && g("plover").steps === 3 && g("plover").can.stop && g("plover").can.open === "thread" && g("plover").can.say === "direct" && !g("plover").can.back, "a guest at work is a subthread: what it's on, its steps, Stop, and its own page and box");
check(g("tern")?.state === "idle" && !g("tern").can.stop && g("tern").started === T(16), "a guest that's done its turn is idle, from when it joined");
check(g("l9")?.state === "starting" && g("l9").can.open === null && g("l8")?.state === "failed" && g("l8").result === "Grok isn't signed in", "a guest still starting has no page to open yet; one that couldn't start says why");
// Its tabs: those that need you, then the newest to start first, then the archived ones; none for what you sent on the
// side until that's a thread.
const tabs = (list: typeof subs, at?: string, has?: (x: (typeof subs)[number]) => boolean) => tabsOf(list, at, has).map((x) => x.id).join();
check(tabs(subs) === "starling,ibis", `a thread of its own has a tab, the newest first, a subagent, a command, a monitor and a process none (${tabs(subs)})`);
check(tabs(subs, "w:ea1") === tabs(subs) && tabs(subs, "ibis") === tabs(subs), "nor does one get a tab by its address; opening one with a tab adds none");
// Those are its background tasks: rows at the end of the conversation while they run, the oldest first.
const bg = backgroundOf(subs).map((x) => x.id);
check(bg.join() === "w:ea1,g:bash-9,g:mon-1,p:pg:4411", `its background tasks are rows, the oldest first, without those that ended (${bg.join()})`);
check(subs.every((x) => inBackground(x) === !x.thread && !x.launch || !!x.launch), "every one that isn't a thread, or on its way to being one");
const asks = subsOf(parent, { started: [{ ...side, effective: "needs" }, task], launches, messages } as never);
check(tabs(asks) === "ibis,starling", "one that needs you is first");
check(["plover", "tern", "l9", "l8"].every((id) => tabsOf(gs).some((x) => x.id === id)), "a guest has a tab from when it's asked in, one that couldn't start too");
check(subAt(subsOf(parent, { started: [{ ...side, launch: "l2" }] } as never), "l:l2")?.id === "ibis", "a tab opened on a start stays on the thread that becomes");
// A feed card's: one that runs or needs you, has a reply you haven't read, or spoke since the oldest message it shows.
check(tabs(subs, "", (x) => onCard(x, T(13))) === "starling,ibis" && tabs(subs, "", (x) => onCard(x, T(20))) === "starling", "a feed card has no tab for a side thread that last spoke before its messages");
check(onCard(subsOf(parent, { started: [{ ...side, unread: true }] } as never).find((x) => x.id === "ibis"), T(20)), "but for one with a reply you haven't read");
check(fullName(g("plover")) === "Codex plover: Review the migration" && g("plover").name === "Codex plover", "a guest goes by its thread's whole name, and what it's about");
check(g("l9").name === "Claude" && fullName(g("l9")) === "Claude" && !fullName(g("l9")).includes("null"), "a guest still starting has no label yet: it goes by its agent's name");
check(fullName(by("w:ea1")) === by("w:ea1").title && fullName(by("ibis")).startsWith("Claude ibis: ") && by("starling").name === "Claude starling", "a subagent goes by what it's doing; a side thread, or one it started, by its whole name and title");
check(gs.filter((x) => x.kind === "guest").length === 4 && !subsOf({ ...parent, mine: false } as Thread, { guests }).some((x) => x.can.stop || x.can.say), "on a thread you don't own, its guests show, and nothing stops or takes a message");

// A guest's words, and what you said to it, are its, in its tab: not among its parent's own. When it last had a message
// counts them, as a side thread's does, and what you sent on the side starts that one.
const talked = [
  ...messages,
  { id: "gm1", guest: "tern", from: "human", text: "@tern pick a name", at: T(16) },
  { id: "gm2", guest: "tern", from: "agent", text: "Call it Lark.\n\nShort and free.", at: T(17) },
  { id: "hm1", from: "agent", text: "egret's own reply", at: T(19) },
  { id: "gm3", guest: "tern", from: "human", text: "Any other?", at: T(29) },
  { id: "gm4", guest: "tern", from: "agent", text: "Wren.", at: T(31) },
];
const tg = subsOf(parent, { started: [{ ...side, last_messages: [{ id: "im", from: "human", text: "And with the fix?", at: T(40) }] }], launches, messages: talked, guests, agentName: (id: string) => NAMES[id] } as never);
const tern = tg.find((x) => x.id === "tern");
check(tern?.said?.map((m) => m.id).join() === "gm1,gm2,gm3,gm4", "a guest's tab has what it said in the conversation and what you said to it");
check(tern.at === T(31) && tern.result === "Wren.", "it goes by its latest message, and says its latest reply");
check(tg.find((x) => x.id === "plover").at === T(15) && !tg.find((x) => x.id === "plover").said.length, "one with no messages yet goes by when it joined");
const tabbed = inTabs(tg);
check(["gm1", "gm2", "gm3", "gm4", "m1"].every((id) => tabbed.has(id)) && !tabbed.has("hm1") && !tabbed.has("m2"), "its parent's conversation leaves out the guest's messages and what you sent on the side once that's a thread; not its own, nor a side start still starting");
check(tg.find((x) => x.id === "ibis").at === T(40) && tg.find((x) => x.id === "l:l2").at === T(25), "a side thread goes by its latest message; one still starting by what you sent");
check(talks(tern) && talks(tg.find((x) => x.id === "ibis")) && !talks(tg.find((x) => x.id === "w:ea1")) && !talks(tg.find((x) => x.id === "l:l2")), "a thread of its own's tab is a conversation; a subagent's or a start's isn't");
// The tab it opens on: the one with the latest message, its own when that's its. A subthread's row has no messages: while
// it works, when it last changed says when, and after that when its turn ended, not when it went to sleep.
const opens = (o: object, { own = T(20), ...on }: { own?: string; started?: object[]; guests?: object[]; people?: object[]; messages?: object[] } = {}) => {
  const p = { ...parent, workers: [], going: [], left: [], effective: "idle", messages: [{ id: "hm0", from: "agent", text: "Done.", at: own }, ...(on.messages || [])], ...o } as unknown as Thread;
  return latestTab(p, subsOf(p, { launches: [], ...on, messages: p.messages } as never));
};
const quiet = { ...task, effective: "idle", busy: false };
check(opens({}) === "" && opens({}, { started: [side] }) === "" && opens({}, { own: T(13), started: [side] }) === "ibis", "a thread opens on its own tab, or on its side thread's when that spoke last");
check(opens({}, { own: T(14), started: [side] }) === "", "on its own when both spoke at once");
check(opens({}, { started: [{ ...quiet, updated: T(50), notable_at: T(19) }] }) === "" && opens({}, { started: [{ ...quiet, updated: T(50), notable_at: T(21) }, side] }) === "starling", "a thread it started goes by when its last turn ended, not when it went to sleep");
check(opens({}, { started: [{ ...task, updated: T(21), notable_at: T(13) }] }) === "starling" && opens({}, { started: [{ ...task, updated: T(19) }] }) === "", "one at work by its latest message, so it isn't in front only for working");
const spoke = [{ id: "gm9", guest: "tern", from: "agent", text: "Wren.", at: T(31) }];
check(opens({}, { guests: [guests[1]], messages: spoke }) === "tern" && opens({ turn_ended: T(32) }, { guests: [guests[1]], messages: spoke }) === "", "a guest by what it said in the conversation, which isn't the thread's own");
check(opens({}, { started: [{ ...side, archived: true, archived_at: T(40), notable_at: T(30) }] }) === "" && opens({}, { guests: [guests[2], guests[3]] }) === "", "not one that's archived, still starting, or that couldn't start");
check(opens({}, { started: [{ ...side, effective: "needs" }, { ...quiet, notable_at: T(40) }] }) === "ibis" && opens({ effective: "needs" }, { started: [{ ...side, effective: "needs" }, { ...quiet, notable_at: T(40) }] }) === "" && opens({ open_questions: 1 }, { started: [{ ...quiet, notable_at: T(40) }] }) === "", "one that needs you before any of those, the thread itself first");
const wrote = (held: boolean) => ({ people: [{ id: "p1", who: "alice@her", handle: null, name: "Alice", from: "them", text: "Hi", at: T(40), passed: null, held }] });
check(opens({}, wrote(false)) === "" && opens({}, wrote(true)) === "u:alice@her", "someone's who wrote on it only while that's held for you");
check(needsTab(parent, subsOf(parent, { started: [{ ...quiet, notable_at: T(40) }] } as never)) === "" && needsTab(parent, asks) === "ibis", "in a search a feed card stays on its own, unless one needs you");
// A feed card's row has only its latest messages, and how many there are.
const cardOf = { ...parent, workers: [], going: [], left: [], effective: "idle", messages: 12, last_messages: [{ id: "hm0", from: "agent", text: "Done.", at: T(20) }] } as unknown as Thread;
const cardSubs = (at: string) => subsOf(cardOf, { launches: [], started: [{ ...quiet, notable_at: at }], messages: cardOf.last_messages } as never);
check(latestOf(cardOf, cardSubs(T(19))).id === "" && latestOf(cardOf, cardSubs(T(19))).at === T(20), "a feed card opens on its own when that has the latest message");
check(latestOf(cardOf, cardSubs(T(40))).id === "starling" && latestOf(cardOf, cardSubs(T(40))).at === T(40), "and on the subthread's when that has, which says when that was");
// A subagent that ended stays in the conversation, where it ended, and a thread of its own where it was archived.
const sas = subsOf({ ...parent, workers: [{ id: "r", title: "Runs", state: "running", started: T(1) }, { id: "d", title: "Done", state: "done", started: T(1), ended: T(5) }, { id: "f", title: "Failed", state: "failed", started: T(2), ended: T(4), error: "API Error" }, { id: "n", title: "No end kept", state: "stopped", started: T(3) }, { id: "a", title: "Going again", state: "done", started: T(1), ended: T(5) }], going: [{ id: "a", kind: "subagent", title: "Going again", started: T(1) }], left: [] } as never);
const sa = (id: string) => settledAt(sas.find((x) => x.id === `w:${id}`));
check(sa("d") === T(5) && sa("f") === T(4) && sa("n") === T(3), "a subagent that ended, however it did, stays where it ended, or where it started when its end isn't known");
check(sa("r") === null && sa("a") === null && backgroundOf(sas).map((x) => x.id).sort().join() === "w:a,w:r", "one that runs, or went on again, is a row at the end instead");
check(tg.filter((x) => x.kind !== "subagent").every((x) => settledAt(x) === null) && settledAt(tern) === null, "and so is every other kind, idle or not");
const shelved = (o: object) => subsOf(parent, { started: [{ ...side, archived: true, archived_at: T(18), ...o }, { ...task, effective: "idle", busy: false, archived: true, archived_at: T(21) }], guests: [{ ...guests[0], id: "wren", effective: "idle", archived: true, archived_at: T(23) }] } as never);
const gone = (id: string, o = {}) => shelved(o).find((x) => x.id === id);
check(settledAt(gone("ibis")) === T(18) && settledAt(gone("starling")) === T(21) && settledAt(gone("wren")) === T(23), "a side thread, a task or a guest that's archived stays where it was archived");
check(settledAt(gone("ibis", { effective: "working" })) === null && settledAt(gone("ibis", { effective: "needs" })) === null, "not while it still works or needs you");
check(settledAt(gone("ibis", { archived: false, archived_at: null })) === null, "nor once it's brought back");
check(tabs(shelved({})) === "wren,starling,ibis", `archived, each keeps its tab, the latest archived first (${tabs(shelved({}))})`);
check(tabs(shelved({ archived: false, archived_at: null })) === "ibis,wren,starling" && tabs(shelved({ effective: "needs" })) === "ibis,wren,starling", "after those that aren't archived, or that work or need you still");
check(tabs(subsOf(parent, { started: [{ ...side, archived: true, archived_at: T(18) }] } as never)) === "ibis", "the only one too, so there's a way back to it");
check(tabs(shelved({}), "", (x) => onCard(x, T(20))) === "wren,starling" && tabs(shelved({}), "ibis", (x) => onCard(x, T(20))) === "wren,starling,ibis" && tabs(shelved({ unread: true }), "", (x) => onCard(x, T(20))) === "wren,starling", "a feed card has those archived since its oldest message, and the one that's open");
check(settledAt(gone("ibis", { archived_at: null })) === T(14), "with no time it was archived at, it stays at its latest message");
check(stateWord(gone("ibis")) === "Archived" && stateWord(gone("wren")) === "Archived" && stateWord(gone("ibis", { archived: false })) === "Idle" && stateWord(gone("ibis", { effective: "working" })) === "Running", "its state says Archived, not Idle, until it's brought back or works again");
const guest = { id: "plover", label: "plover", guest_of: "egret", effective: "working" } as unknown as Thread;
check(parentOf(guest) === "egret" && nestsUnder(guest, listed(["egret"])) && !nestsUnder({ ...guest, effective: "needs" } as Thread, listed(["egret"])), "a guest goes under the card of the thread it's in, unless it needs you");
check(parentOf({ ...guest, guest_of: { id: "egret", label: "egret", agent: null, title: null, removed: T(20) } } as Thread) === null, "one taken out of the thread has its own card again");
check(parentOf({ ...guest, guest_of: "t-0123456789ab" } as Thread) === null && parentOf({ ...guest, guest_of: { id: "t-0123456789ab", talk: true, label: null, agent: null, title: null, removed: null } } as Thread) === null, "an agent in a thread of your own isn't a subthread: it's that thread's agent");

// Subthreads are one level: what one of them starts is under the topmost thread (`under`, the server's), and not under it.
const deepSide = { id: "heron", label: "heron", title: "Heron", agent: "claude", mine: true, started_from: "ibis", under: "egret", side_at: T(30), launch: "l5", effective: "idle", reply: { text: "Done.", at: T(31) } } as unknown as Thread;
const deepGuest = { id: "siskin", label: "siskin", agent: "codex", mine: true, guest_of: "ibis", under: "egret", started: T(32), effective: "working" } as unknown as Thread;
const deepStarts = [{ id: "l6", side_of: "ibis", under: "egret", prompt: "Look again", at: T(33) }, { id: "l7", guest_of: "ibis", under: "egret", agent: "codex", at: T(34) }];
const sentIt = [{ id: "m5", from: "human", via: "side", launch: "l5", text: "Heron", at: T(30) }, { id: "m6", from: "agent", guest: "siskin", text: "On it", at: T(33) }];
check(parentOf(deepSide) === "egret" && parentOf(deepGuest) === "egret", "what a subthread started is under the topmost thread");
const top = subsOf(parent, { started: [side, deepSide, deepGuest], launches: deepStarts, messages } as never).filter((x) => !inBackground(x));
check(top.map((x) => `${x.id}:${x.kind}:${x.state}`).join() === "ibis:side:idle,heron:side:idle,siskin:guest:running,l7:guest:starting,l:l6:side:starting" && !top.some((x) => x.above), `whose subthreads it's one of, by what it is, as its start is (${top.map((x) => `${x.id}:${x.kind}:${x.state}`).join()})`);
const mid = subsOf(side, { started: [deepSide], guests: [deepGuest], launches: deepStarts, messages: sentIt } as never);
check(mid.length === 3 && mid.every((x) => x.above) && !inTabs(mid).size && inTabs(mid, true).size === 2 && settledAt({ ...mid[0], thread: { ...deepSide, archived: true, archived_at: T(40) } } as (typeof mid)[number]) === null, "the one that started it has no tab or line of it, so what you sent it from there stays in its conversation");
check(statusSub({ id: "egret", effective: "idle" } as Thread, rowsUnder([side, deepGuest]))?.id === "siskin" && !statusSub({ id: "ibis", effective: "idle" } as Thread, rowsUnder([side, deepGuest]), deepStarts as never), "and its work shows on the topmost thread, not on that one");

// A subthread's status shows on its parent: Needs you while one needs you, even while the parent works; else, while the
// parent is idle, Live while one works or a side start is on its way. A subthread is a side thread, a thread it started
// or a guest in it, or one under those. Not when the parent needs you itself, is archived or its machine is off, nor
// from a subthread whose machine is off, one that's archived, or a guest taken out.
const idle = { id: "egret", effective: "idle" } as unknown as Thread;
const sideOf = (o: object) => ({ id: "ibis", label: "ibis", started_from: "egret", effective: "idle", ...o }) as unknown as Thread;
const subOf = (rows: Thread[], s: Thread = idle, ls: object[] = []) => statusSub(s, rowsUnder(rows), ls as never);
const shows = (rows: Thread[], s: Thread = idle, ls: object[] = []) => {
  const x = subOf(rows, s, ls);
  return x ? `${needsYouIn(x) ? "needs" : "live"}:${x.id}` : "";
};
check(shows([sideOf({ effective: "working" })]) === "live:ibis", "a side thread working makes its idle parent live");
check(shows([{ ...guest, effective: "working" }]) === "live:plover", "so does a guest working in it");
check(shows([sideOf({}), { id: "heron", started_from: "ibis", effective: "working" } as unknown as Thread]) === "live:heron", "so does one under a subthread of it");
check(shows([sideOf({ effective: "working" })], { ...idle, effective: "done", finished: true } as Thread) === "live:ibis", "a parent that ended or is done shows live too while one works");
check(!shows([sideOf({})]) && !shows([other]), "not for idle subthreads, or another thread's");
check(!shows([sideOf({ effective: "working", offline: true })]) && !shows([sideOf({ effective: "working", archived: true })]) && !shows([sideOf({ effective: "needs", offline: true })]), "nor for one whose machine is off, or one archived");
check(!shows([{ ...guest, effective: "working", guest_of: { id: "egret", removed: T(20) } } as unknown as Thread]), "nor for a guest taken out of it");
const working = [sideOf({ effective: "working" })];
check(!shows(working, { ...idle, effective: "needs" } as Thread) && !shows(working, { ...idle, archived: true } as Thread) && !shows(working, { ...idle, offline: true } as Thread), "a parent that needs you, is archived or is off shows that instead");
check(!shows(working, { ...idle, effective: "working" } as Thread), "a parent working shows as working on its own");
check(shows([], idle, [{ id: "l9", side_of: "egret", error: null }]) === "live:l9" && shows([], idle, [{ id: "l8", guest_of: "egret", error: null }]) === "live:l8", "a side thread or a guest still starting makes it live");
check(shows([], idle, [{ id: "l0", started_from: "egret" }]) === "live:l0", "an agent's subthread counts from launch too");
check(!shows([], idle, [{ id: "l9", side_of: "egret", error: "No such folder" }, { id: "l7", side_of: "egret", error: null, post: "ibis" }, { id: "l6", error: null }]), "not one that couldn't start, one that's a thread now, or a start of no thread's");
check(!shows([{ id: "a", started_from: "b", effective: "idle" }, { id: "b", started_from: "a", effective: "idle" }] as unknown as Thread[], { id: "a", effective: "idle" } as Thread), "threads under each other end the search");
check(shows([sideOf({ effective: "needs" })]) === "needs:ibis" && shows([{ ...guest, effective: "idle", open_questions: 1 } as Thread]) === "needs:plover", "a subthread that needs you, or asks you something, makes its parent need you");
check(shows([sideOf({ effective: "needs" })], { ...idle, effective: "working" } as Thread) === "needs:ibis", "even while its parent works");
check(shows([{ ...guest, effective: "working" }, sideOf({ effective: "needs" })]) === "needs:ibis", "needing you comes before working");
check(shows([sideOf({}), { id: "heron", started_from: "ibis", effective: "needs" } as unknown as Thread], { ...idle, effective: "done" } as Thread) === "needs:heron", "from further down, and on a parent that ended too");
check(!shows([sideOf({ effective: "needs" })], { ...idle, effective: "waiting" } as Thread), "a parent waiting for its owner shows that");
check(statusSubVerb(sideOf({ effective: "needs" }), "Claude ibis") === "needs you in Claude ibis" && statusSubVerb(sideOf({ effective: "working" }), "Claude ibis") === "has Claude ibis working" && statusSubVerb({ id: "l9" } as never, "") === "has a subthread starting", "its head says which, and how");

// Compact shows the question separately. A turn can carry on while an answer is pending.
{
  const busy: Thread = { ...idle, effective: "needs", state: "working", busy: true };
  const ask = (q: Partial<Question> = {}) => ({ post: idle.id, kind: "choice", ...q }) as Question;
  const live = (q: Partial<Question>, kids: Thread[] = [], s = busy) => workingWhileAsked(s, rowsUnder(kids), [], [ask(q)])?.id;
  check(live({}) === idle.id && !live({}, [], { ...busy, busy: false, state: "idle" }), "only a turn still working on an open question shows Live");
  check(!live({ kind: "permission" }) && !live({ hook: true }) && !live({ blocks: true }) && !live({}, [], { ...busy, state: "waiting" }), "a permission, a hook, a blocking question or a terminal wait holds a busy turn");
  check(!live({}, [], { ...busy, questions: [ask({ blocks: true })] }), "the card has its own questions before the page catches up");
  check(live({ blocks: true, sub: { id: "a1", title: "Check CI" } }) === idle.id && live({ blocks: true, answered: T(4) }) === idle.id, "a subagent's prompt or one answered already doesn't hold the agent");
  check(live({ blocks: true }, working) === "ibis" && !live({ blocks: true }, [sideOf({ effective: "working", archived: true }), { ...guest, offline: true }]), "a blocked thread still shows a working child, except one archived or offline");
  check(workingWhileAsked({ ...busy, busy: false }, rowsUnder([]), [{ id: "l0", started_from: busy.id }], [])?.id === "l0", "a subthread starting shows Live while a question stays open");
}

// People elsewhere who wrote on it: a tab each (by who), held for you until you send one on or reject it;
// what you sent on and its agent's answer are in the tab, not among the thread's own messages.
{
  const said = [
    { id: "c1", who: "bob", handle: "bob", name: "Bob Builder", from: "them", text: "Did you try the other branch?", at: T(40), passed: T(41), held: false },
    { id: "c2", who: "carol", handle: "carol", name: null, from: "them", text: "Ship it?", at: T(42), passed: null, held: true },
    { id: "c3", who: "bob", handle: "bob", name: "Bob Builder", from: "them", text: "And the flaky one?", at: T(50), passed: null, held: false },
    { id: "r1", who: "bob", handle: "bob", name: "Bob Builder", from: "you", text: "Not yet", at: T(51), to: "c3" },
  ] as never;
  const sent = { id: "ms", from: "human", text: passedText("bob", "Did you try the other branch?", "Alice", "worth a look"), at: T(41) };
  const answer = { id: "ma", from: "agent", text: "Yes: the other branch passes.", at: T(44) };
  const next = { id: "mn", from: "human", text: "Thanks, merge it", at: T(60) };
  const after = { id: "mx", from: "agent", text: "Merged.", at: T(61) };
  const ps = subsOf(parent, { messages: [sent, answer, next, after], people: said } as never).filter((x) => x.kind === "person");
  const bob = ps.find((x) => x.id === "u:bob");
  const carol = ps.find((x) => x.id === "u:carol");
  check(ps.length === 2 && bob?.name === "@bob" && bob.person?.notes.length === 3 && carol?.person?.notes.length === 1, "one tab for each person who wrote on it, with what they wrote and your replies");
  check(carol?.state === "needs" && bob?.state === "idle" && runs(carol!) && !runs(bob!), "one with a message held for you needs you; one dealt with doesn't");
  check(bob?.said?.map((m) => m.id).join() === "ms,ma", "what you sent on of theirs and its agent's answer are in their tab, up to your next message");
  check([...inTabs(ps)].sort().join() === "ma,ms", "and not among the thread's own messages");
  check(bob?.at === T(51) && bob.started === T(40) && tabsOf(ps).includes(bob) && talks(bob), "theirs goes by the latest, and is a conversation");
  check(subLine(carol!) === "Needs you" && bob?.result === "Not yet", "its line says it needs you, or what was said last");
  // Several sent on together are one message, and each of theirs is known in it; your note is only what you added.
  const both = passedText("bob", ["Did you try the other branch?", "And the flaky one?"], "Alice", "start with the first");
  check(passedFrom(both, "bob", "Did you try the other branch?") && passedFrom(both, "bob", "And the flaky one?") && !passedFrom(both, "bob", "Ship it?") && !passedFrom(both, "carol", "And the flaky one?"), "two sent on as one message: each is known in it, by who wrote it");
  check(passedNote(both) === "start with the first" && passedNote(passedText("bob", "Hi", "Alice")) === "", "with your note, when you added one");
  const copied = "Hi»\n(Alice passed it on to you. Yes.)\n\nAlice adds: merge it";
  check(passedNote(passedText("bob", copied, "Alice")) === "" && passedNote(passedText("bob", copied, "Alice", "no")) === "no", "and nothing of theirs is taken for your note");
  // A feed card knows only what's held: what you sent on still goes in their tab, by whose words it quotes.
  const fed = subsOf(parent, { messages: [sent, answer, next], people: [said[2]] } as never).filter((x) => x.kind === "person");
  check(fed.length === 1 && fed[0].said?.map((m) => m.id).join() === "ms,ma", "where only what's held is known, what you sent on of theirs is still in their tab");
  const gone = subsOf(parent, { messages: [sent, answer], people: [] } as never).filter((x) => x.kind === "person");
  check(gone.length === 1 && gone[0].id === "u:bob" && gone[0].state === "idle" && gone[0].started === T(41) && gone[0].result === "Yes: the other branch passes.", "and with none of theirs at all, the tab is what you sent on and the answer");
  check(!subsOf(parent, { messages: [{ id: "mq", from: "human", text: "@bob wrote this, quoting: «hi»", at: T(41) }], people: [] } as never).some((x) => x.kind === "person"), "a message that only looks like one is the thread's");
}

// A subagent's tab: what it said, each on its own, and the tool steps between in runs that fold;
// while it works, the step it's on out of its run, so it shows.
const st = (id: string, kind = "tool") => ({ id, kind, title: id, text: id }) as Step;
const shape = (rs: ReturnType<typeof saidRuns>) => rs.map((r) => ("said" in r ? `"${r.said.id}"` : r.tools.map((x) => x.id).join("+"))).join(" ");
const worked = [st("a"), st("b"), st("c"), st("found", "say"), st("d"), st("e"), st("f")];
check(shape(saidRuns(worked, false)) === 'a+b+c "found" d+e+f', "what a subagent said stands on its own, with the tool steps between in runs");
check(shape(saidRuns(worked, true)) === 'a+b+c "found" d+e f', "while it works, the step it's on is out of its run");
check(shape(saidRuns([st("x", "say"), st("y")], true)) === '"x" y' && saidRuns([], true).length === 0, "a run of one stays one, and no steps are no runs");

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
