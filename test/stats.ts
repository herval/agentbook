#!/usr/bin/env node
// The numbers on Settings › Stats (server/stats.ts), from made-up threads: which messages, answers, pull requests and
// lines count and in which days, how a thread's time worked is shared out over its turns, days and hours in the person's
// time zone, history that's only in the database, and what's named in the lists and the highlights.
// Run: node test/stats.ts

import assert from "node:assert/strict";
import { clockIn, gather, middle, most, once, statsOf, turnsOf } from "../server/stats.ts";
import type { StatPost, StatStore } from "../server/stats.ts";
import type { Spent } from "../plugin/shared/tokens.ts";
import type { Message, Question, Session } from "../plugin/shared/types.ts";

const pass = (what: string) => console.log(`PASS  ${what}`);
const MIN = 60e3;
const H = 3600e3;
const TZ = "America/Sao_Paulo"; // three hours behind UTC, all year
const NOW = Date.parse("2026-12-25T15:00:00Z"); // a Friday, 12:00 there
// A time there, on a day of December 2026.
const there = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 11, day, hour + 3, minute)).toISOString();

let n = 0;
const from = (post: string, at: string, more: object = {}) => ({ id: `m${++n}`, post, at, from: "human", via: "dash", text: "go on", ...more }) as unknown as Message;
const reply = (post: string, at: string) => from(post, at, { from: "agent", via: "agent" });
const asked = (post: string, kind: string, value: string, at: string, answered: string | null, by = "human") => ({ id: `q${++n}`, post, kind, value, asked: at, answered, by }) as unknown as Question;
const thread = (id: string, started: string, worked: number, more: object = {}, of: Partial<StatPost> = {}): StatPost => ({ id, title: `Thread ${id}`, agent: { id: "claude", name: "Claude" }, model: "claude-opus-5-6", workspaces: ["app"], ...of, s: { id, started, stats: { worked_ms: worked }, ...more } as unknown as Session });
const pr = (url: string, closed: string | null, more: object = {}) => ({ [url]: { url, how: "opened", gh: { state: closed ? "merged" : "open", closed }, ...more } });

// ---------- the small ones ----------
assert.equal(middle([]), null);
assert.equal(middle([9, 1, 5]), 5);
assert.equal(middle([1, 3, 5, 100]), 4);
assert.deepEqual(most([[0, 10], [10, 20]])?.n, 1, "one that ends as another starts isn't at once with it");
assert.deepEqual(most([[0, 10], [5, 20], [6, 7]]), { n: 3, at: 6 });
assert.deepEqual(turnsOf(0, [{ at: 5, human: false }, { at: 8, human: false }, { at: 10, human: true }, { at: 11, human: true }, { at: 20, human: false }, { at: 30, human: true }]), [[0, 5], [10, 20]]);
pass("a turn runs from a message to the reply that ends it, and one with no reply isn't one");

const ny = clockIn("America/New_York");
const read = (t: string) => new Date(ny(Date.parse(t))).toISOString().slice(0, 16);
assert.equal(read("2026-11-01T05:30:00Z"), "2026-11-01T01:30");
assert.equal(read("2026-11-01T06:30:00Z"), "2026-11-01T01:30");
assert.equal(read("2026-07-01T12:00:00Z"), "2026-07-01T08:00");
assert.equal(clockIn("Nowhere/Land")(NOW), NOW);
pass("hours follow the person's clock through a change of the clocks, and an unknown time zone is UTC");

// ---------- threads ----------
const posts = [
  // Two turns: 30 minutes on the 24th at 23:45 there (the 25th in UTC), 90 on the 25th.
  thread("a", there(24, 23, 45), 2 * H, { prs: { ...pr("https://github.com/x/app/pull/1", there(25, 9)), ...pr("https://github.com/x/app/pull/2", null), ...pr("https://github.com/x/app/pull/3", there(25, 9), { how: "branch" }), ...pr("https://github.com/x/app/pull/4", there(25, 9), { off: true }) }, updates: [{ at: there(25, 0, 15), changes: { add: 100, del: 5 } }, { at: there(25, 10), changes: { add: 40, del: 0 } }, { at: there(25, 10), text: "Shipped" }] }),
  // A turn left open for days, which counts for no more than the thread worked. The same pull request as a's.
  thread("b", there(20, 10), 1 * H, { prs: pr("https://github.com/X/app/pull/1", there(25, 9)) }, { agent: { id: "codex", name: "Codex" }, model: "gpt-6-astra", workspaces: ["app", "app", "site"] }),
  // Says nothing of how long it worked (OpenClaw): a thread, with no time.
  thread("c", there(21, 8), 0, { stats: undefined }, { agent: { id: "claw", name: "Claw" }, workspaces: [] }),
  // The seven days before.
  thread("d", there(15, 10), 3 * H, { updates: [{ at: there(15, 11), changes: { add: 7, del: 0 } }] }),
];
const store: StatStore = {
  // "a" is in memory: one message more than its rows, which are older.
  messages: [reply("a", there(25, 0, 15)), from("a", there(25, 9)), reply("a", there(25, 10, 30)), from("a", there(25, 11), { queued: true })],
  questions: [asked("a", "permission", "allow", there(25, 9, 10), there(25, 9, 11)), asked("a", "permission", "deny", there(25, 9, 20), there(25, 9, 23)), asked("a", "choice", "Go", there(25, 9, 30), there(25, 9, 39)), asked("a", "choice", "Go", there(25, 9, 30), there(25, 9, 31), "gone"), asked("a", "choice", "", there(25, 9, 40), null)],
  cold: {
    rows: () => [asked("d", "choice", "Go", there(15, 10), there(15, 10, 5))],
    on: (_, post) => (opened.push(post), old.filter((m) => m.post === post)),
  },
};
const old: Message[] = [
  reply("a", there(25, 0, 15)),
  reply("b", there(24, 10)),
  // Not yours: a channel's, a routine's, a ping, one agentbook wrote for you.
  ...["discord", "telegram"].map((via) => from("c", there(22, 9), { via })),
  from("c", there(22, 9), { routine: "r1" }),
  from("c", there(22, 9), { ping: true }),
  from("c", there(22, 9), { own: "" }),
  from("c", there(22, 9), { via: "terminal" }),
  from("c", there(23, 9), { own: "what I typed" }),
  from("d", there(15, 10, 30)),
  reply("d", there(15, 13)),
  from("gone", there(25, 9)),
  // More of them than the server reads in one go.
  ...Array.from({ length: 600 }, () => from("d", there(16, 20))),
];
const opened: string[] = [];
// By the hour in UTC: 02:00 on the 25th is still the 24th there.
const spent: Record<string, Spent> = {
  a: { "2026-12-25T02": { "claude-opus-5-6": [1e6, 0, 0, 0, 0] }, "2026-12-25T13": { "claude-opus-5-6": [0, 1e6, 0, 0, 0], "claude-opus-5-6+fast": [1e6, 0, 0, 0, 0] } },
  b: { "2026-12-24T13": { "gpt-9-nova": [500, 0, 0, 0, 0] } },
};
const threads = await gather(store, posts, { spentOf: (post) => spent[post] || null });
assert.deepEqual(opened, ["b", "c", "d"]);
assert.equal(threads.find((t) => t.id === "d")?.said.length, 601);
pass("a thread out of memory is read from the database, by itself, and no other is");
let rests = 0;
const hundred: StatStore = { messages: [], questions: [], cold: { rows: () => [], on: (_, post) => Array.from({ length: 100 }, () => from(post, there(25, 9))) } };
await gather(hundred, Array.from({ length: 10 }, (_, i) => thread(`h${i}`, there(25, 9), H)), { rest: async () => void rests++ });
assert.equal(rests, 3);
pass("and the server answers others after every few");

const week = statsOf(threads, "7", TZ, NOW);
assert.deepEqual(week.now, { worked: 3 * H, threads: 3, said: 3, merged: 1, lines: 140, answered: 3, tokens: 3_000_500, cost: 4 + 20 + 8 });
pass("the last 7 days: only messages you wrote, a pull request two threads share once, lines of each turn");
assert.deepEqual(week.before, { worked: 3 * H, threads: 1, said: 601, merged: 0, lines: 7, answered: 1, tokens: 0, cost: 0 });
assert.equal(statsOf(threads, "all", TZ, NOW).before, null);
pass("and the 7 before them, which all time has none of");

assert.equal(week.by, "day");
assert.deepEqual(week.bars.map((b) => b.from), ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]);
assert.deepEqual(week.bars.map((b) => b.worked), [0, 1 * H, 0, 0, 0, 0.5 * H, 1.5 * H]);
pass("time worked goes to the days of a thread's turns, as long as each was, on the person's days");
assert.deepEqual(week.bars.slice(4).map((b) => [b.tokens, b.cost]), [[0, 0], [1_000_500, 4], [2e6, 28]], "11 at night there isn't the next day");
pass("and tokens to the days they were used on, with what they cost");

assert.equal(week.clock[1][9], 1, "Tuesday at 9");
assert.equal(week.clock[4][9], 1, "Friday at 9");
assert.equal(week.clock.flat().reduce((a, b) => a + b), 3);
pass("your messages by weekday and hour there");

assert.deepEqual(week.agents, [{ name: "Claude", id: "claude", worked: 2 * H }, { name: "Codex", id: "codex", worked: 1 * H }]);
assert.deepEqual(week.workspaces, [{ name: "app", worked: 3 * H, cost: 32 }, { name: "site", worked: 1 * H }]);
assert.deepEqual(week.answers, { median: 3 * MIN, allowed: 1, permissions: 2 });
assert.deepEqual(week.records, { day: { day: "2026-12-25", worked: 1.5 * H }, thread: { id: "a", title: "Thread a", worked: 2 * H }, together: null, streak: { days: 2, from: "2026-12-22", to: "2026-12-23" } });
pass("agents with time only, two workspaces of one name as one, the answers and the highlights");

// "b" worked on a day with no tokens counted.
assert.deepEqual(week.spend, { counted: 2 / 3, models: [{ name: "claude-opus-5-6", tokens: 3e6, cost: 32 }, { name: "gpt-9-nova", tokens: 500, cost: null }] });
const later = (days: number) => statsOf(threads, "7", TZ, NOW + days * 24 * H);
assert.deepEqual([later(1).now.tokens, later(6).now.cost, later(7).now.tokens], [3_000_500, 28, 0]);
pass("tokens by model and what they cost, on the person's days, a model with no price saying so, and how much of the time worked they're for");
const used = (hours: string[]) => async (id: string, day: number) => (await gather({ messages: [], questions: [] }, [thread(id, there(day, 9), H)], { spentOf: () => Object.fromEntries(hours.map((h) => [h, { "claude-opus-5-6": [1e6, 0, 0, 0, 0] as [number, number, number, number, number] }])) }))[0];
const [mine, was, blank] = [await used(["2026-12-25T13"])("n", 25), await used(["2026-12-16T03"])("w", 15), await used([])("g", 15)];
assert.deepEqual([statsOf([mine, was], "7", TZ, NOW).before?.cost, statsOf([mine, was, blank], "7", TZ, NOW).before?.cost, statsOf([mine, was, { ...blank, started: mine.started }], "7", TZ, NOW).before?.cost], [4, 0, 0]);
pass("the days before are only compared when the tokens of both are counted, a turn's that went on past midnight too");

// The same OpenClaw thread on two machines, one with less of its history.
const copies = [...(await gather({ messages: [from("claw:main", there(25, 9))], questions: [] }, [thread("claw:main", there(25, 9), 0)])), ...(await gather({ messages: [from("claw:main", there(25, 9)), from("claw:main", there(25, 10))], questions: [] }, [thread("claw:main", there(25, 9), 0)])), ...threads];
const [twice, counted] = [statsOf(copies, "7", TZ, NOW).now, statsOf(once(copies), "7", TZ, NOW).now];
assert.deepEqual([twice.threads, twice.said, counted.threads, counted.said, counted.worked], [5, 6, 4, 5, week.now.worked]);
pass("a thread two machines have counts once, by the copy with the most in it");

const many = await gather({ messages: [], questions: [] }, Array.from({ length: 8 }, (_, i) => thread(`t${i}`, there(25, 9), (8 - i) * H, {}, { agent: { id: `a${i}`, name: `Agent ${i}` } })));
const listed = statsOf(many, "7", TZ, NOW).agents;
assert.deepEqual(listed.map((x) => [x.name, x.worked / H, x.rest]), [["Agent 0", 8, undefined], ["Agent 1", 7, undefined], ["Agent 2", 6, undefined], ["Agent 3", 5, undefined], ["Agent 4", 4, undefined], ["", 6, 3]]);
assert.equal(statsOf(many.slice(0, 6), "7", TZ, NOW).agents.length, 6);
const eight = await gather({ messages: [], questions: [] }, [thread("s", there(25, 9), H)], { spentOf: () => ({ "2026-12-25T13": Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i === 7 ? "claude-opus-5-6" : `gpt-9-${i}`, [i === 7 ? 1 : 100 - i, 0, 0, 0, 0]])) }) });
assert.deepEqual(statsOf(eight, "7", TZ, NOW).spend.models.at(-1), { name: "", tokens: 95 + 94 + 1, cost: 4e-6, rest: 3 });
pass("past five the rest are one row, unless that's one agent");

// All time: a thread from March with no time doesn't stretch the bars back to March.
const long = (started: string, worked: number, id: string) => thread(id, started, worked);
const back = async (...p: StatPost[]) => statsOf(await gather({ messages: [], questions: [] }, p), "all", TZ, NOW);
const weeks = await back(long("2026-03-10T12:00:00Z", 0, "x"), long("2026-10-07T12:00:00Z", H, "y"), long(there(25, 9), H, "z"));
assert.deepEqual([weeks.now.threads, weeks.by, weeks.bars[0], weeks.bars.at(-1)], [3, "week", { from: "2026-10-05", to: "2026-10-11", worked: H, tokens: 0, cost: 0 }, { from: "2026-12-21", to: "2026-12-25", worked: H, tokens: 0, cost: 0 }]);
const months = await back(long("2025-01-31T12:00:00Z", H, "y"), long(there(25, 9), H, "z"));
assert.deepEqual([months.by, months.bars.length, months.bars[0], months.bars[1].from], ["month", 24, { from: "2025-01-01", to: "2025-01-31", worked: H, tokens: 0, cost: 0 }, "2025-02-01"]);
pass("all time goes by week, then by month, from the first time worked");

const none = statsOf([], "all", TZ, NOW);
assert.deepEqual([none.now.threads, none.bars.length, none.answers.median, none.records.day, none.records.thread, none.records.streak], [0, 1, null, null, null, null]);
pass("no threads, no numbers");
console.log("\nAll passed");
