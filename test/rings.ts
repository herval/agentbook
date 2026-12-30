#!/usr/bin/env node
// The thread map, from made-up threads: which agents and projects have a name and a colour of their own, who started a
// thread and who wrote to it, its subagents, the day it's under (server/rings.ts), its subagents of the steps kept in the
// database (server/work.ts), and where each circle goes (web/components/people/rings-layout.ts): apart, inside the
// picture, clear of the names, the oldest in the middle and what a thread started beside it, and all of it as high as a
// window has room for.
// Run: node test/rings.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Device } from "../server/relay.ts";
import { ringsOf } from "../server/rings.ts";
import { gather, statsOf } from "../server/stats.ts";
import type { StatPost, StatThread, StatWork } from "../server/stats.ts";
import { createWork } from "../server/work.ts";
import type { RingsQ, StatsRange } from "../plugin/shared/api.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { WorkTables } from "../plugin/shared/storage/work.ts";
import type { Message, Session } from "../plugin/shared/types.ts";
import { NAME, layoutRings } from "../web/components/people/rings-layout.ts";
import type { Circle } from "../web/components/people/rings-layout.ts";
import { closeSql, sql } from "./harness-sql.ts";
import type { DatabaseSync } from "./harness-sql.ts";

const pass = (what: string) => console.log(`PASS  ${what}`);
const TZ = "America/Sao_Paulo"; // three hours behind UTC, all year
const NOW = Date.parse("2026-12-25T15:00:00Z"); // 12:00 there
// A time there, so many days before that one.
const ago = (days: number, hour = 9, minute = 0) => new Date(Date.UTC(2026, 11, 25 - days, hour + 3, minute)).toISOString();

const KINDS: Record<string, string> = { claude: "claude-code", second: "claude-code", codex: "codex", claw: "openclaw", mine: "custom-thing" };
const agent = (id: string) => ({ id, name: id[0].toUpperCase() + id.slice(1), kind: KINDS[id] || "codex" });
let made = 0;
const thread = (by: string, at: string, more: Partial<StatPost> & { steps?: number } = {}): StatPost => {
  const { steps = 10, ...of } = more;
  const id = of.id || `t${++made}`;
  return { id, title: `Thread ${id}`, agent: agent(by), model: null, workspaces: ["app"], ...of, s: { id, started: at, stats: { worked_ms: 60e3, steps } } as unknown as Session };
};
const several = (n: number, by: string, at: (i: number) => string, more: Partial<StatPost> = {}) => Array.from({ length: n }, (_, i) => thread(by, at(i), more));
const read = (posts: StatPost[], messages: Message[] = [], work: StatWork = {}) => gather({ messages, questions: [] }, posts, work);
const rings = (threads: StatThread[], range: StatsRange = "30") => ringsOf(threads, range, TZ, NOW);
const names = (q: RingsQ) => q.agents.map((a) => `${a.of}/${a.name || `+${a.rest}`}`);
const places = (q: RingsQ) => q.projects.map((p) => [p.rest ? `+${p.rest}` : p.name, q.threads.filter((t) => q.projects[t.project] === p).length]);
const one = (q: RingsQ, id: string) => q.threads.find((t) => t.id === id);

// ---------- agents ----------
const mixed = await read([
  ...several(3, "claude", () => ago(20)),
  ...several(4, "codex", () => ago(2)),
  ...several(2, "second", () => ago(3)),
  thread("claw", ago(1)),
  thread("mine", ago(1)),
]);
const month = rings(mixed);
assert.deepEqual(names(month), ["Anthropic/Claude", "Anthropic/Second", "OpenAI/Codex", "/Mine", "OpenClaw/Claw"]);
pass("one maker's agents are side by side, the maker with the most threads first");
assert.equal(month.threads.length, statsOf(mixed, "30", TZ, NOW).now.threads);
const color = (q: RingsQ, id: string) => q.agents.find((a) => a.id === id)?.color;
const week = rings(mixed, "7");
assert.deepEqual(names(week), ["OpenAI/Codex", "Anthropic/Second", "/Mine", "OpenClaw/Claw"]);
assert.deepEqual(["codex", "claude", "second"].map((id) => color(month, id)), [0, 1, 2]);
assert.deepEqual(["codex", "second", "claw"].map((id) => color(week, id)), ["codex", "second", "claw"].map((id) => color(month, id)));
pass("an agent has the same colour in every range, whoever else is in it");

const crowd = [...several(6, "claude", () => ago(2)), ...Array.from({ length: 9 }, (_, i) => several(5 - Math.floor(i / 2), `a${i}`, () => ago(2))).flat()];
const ten = rings(await read(crowd));
assert.deepEqual([ten.agents.length, ten.agents.at(-1)], [8, { id: null, name: "", of: "", color: null, rest: 3 }]);
const folded = ten.threads.filter((t) => t.agent === 7);
assert.deepEqual([folded.length, [...new Set(folded.map((t) => t.who))]], [5, ["A6", "A7", "A8"]]);
assert.ok(ten.threads.every((t) => (t.agent === 7) === (t.who !== undefined)));
const eight = rings(await read(crowd.filter((p) => !["a7", "a8"].includes(p.agent.id))));
assert.deepEqual(eight.agents.at(-1), { id: "a6", name: "A6", of: "OpenAI", color: null });
pass("past seven the rest are one row, whose threads say their agent, unless that's one agent");

// ---------- projects ----------
const spots = await read([
  ...several(60, "claude", () => ago(2)),
  ...several(20, "claude", () => ago(2), { workspaces: ["site", "app"], repo: "x" }),
  ...several(12, "claude", () => ago(2), { workspaces: [], repo: "ledger" }),
  ...several(4, "claude", () => ago(2), { workspaces: [], repo: "github.com-Acme-Works-Ledger" }),
  ...several(2, "claude", () => ago(2), { workspaces: [], repo: "github.com/acme/orphan" }),
  ...several(3, "claude", () => ago(2), { workspaces: [], repo: "" }),
  thread("claude", ago(2), { id: "small", workspaces: ["tiny"] }),
  thread("claude", ago(2), { id: "smaller", workspaces: ["tinier"] }),
  thread("claude", ago(2), { id: "dotted", workspaces: [], repo: "next.js-site" }), // no address, so not the site
]);
assert.deepEqual(places(rings(spots)), [["app", 60], ["site", 20], ["ledger", 16], ["", 3], ["+4", 5]]);
pass("a thread is in its first workspace, or its folder, a clone named by its address in its repo's, and few of many threads are the rest");
assert.deepEqual([...["small", "smaller", "dotted"].map((id) => one(rings(spots), id).where), rings(spots).threads.filter((t) => t.where).length], ["tiny", "tinier", "next.js-site", 5]);
const lots = rings(await read(Array.from({ length: 10 }, (_, i) => several(12 - i, "claude", () => ago(2), { workspaces: [`p${i}`] })).flat()));
assert.deepEqual(places(lots).slice(6), [["p6", 6], ["+3", 12]]);
assert.deepEqual(places(rings(await read([thread("claude", ago(1), { workspaces: ["a"] }), thread("claude", ago(1), { workspaces: ["b"] })]))), [["a", 1], ["b", 1]]);
pass("seven have a name, the rest are one, whose threads say where they were");

// ---------- threads ----------
const ping = (post: string, by: string) => ({ id: `m${++made}`, post, at: ago(1), from: "human", via: "dash", text: "Look at this", ping: { from_post: by } }) as unknown as Message;
const family = await read(
  [
    thread("claude", ago(40), { id: "old" }),
    thread("claude", ago(3, 23, 45), { id: "a", steps: 400, title: "x".repeat(200) }),
    thread("codex", ago(2), { id: "b", from: "a", steps: 0 }),
    thread("codex", ago(1), { id: "c", from: "old" }),
    thread("codex", ago(-1), { id: "tomorrow" }),
  ],
  [ping("b", "a"), ping("b", "a"), ping("a", "c"), ping("c", "old"), ping("c", "c")],
  { subsOf: (post) => (post === "a" ? [{ title: "Read the log", at: 1000, done: 61_000 }, { title: "Still at work", at: 5000, done: 0 }] : post === "b" ? Array.from({ length: 70 }, (_, i) => ({ title: `Part ${i}`, at: 1, done: 2 })) : []) },
);
const kin = rings(family);
assert.deepEqual(kin.threads.map((t) => t.id), ["a", "b", "c"]);
assert.deepEqual(kin.threads.map((t) => t.from), [undefined, 0, undefined]);
assert.deepEqual(kin.threads.map((t) => t.talks), [[[2, 1]], [[0, 2]], undefined]);
pass("a thread says which started it and which wrote to it, of those in the range, and nothing of itself");
assert.deepEqual(kin.threads[0].subs, [{ title: "Read the log", ms: 60_000 }, { title: "Still at work", ms: null }]);
assert.deepEqual([kin.threads[1].subs.length, kin.threads[1].subs[0].title, kin.threads[2].subs], [60, "Part 10", undefined]);
pass("its subagents, the latest of very many, and how long each took once it's done");
assert.deepEqual([kin.threads.map((t) => t.steps), kin.threads[0].title.length], [[400, 0, 10], 90]);
assert.deepEqual([kin.by, kin.bars.length, kin.bars[kin.threads[0].bar], kin.bars.at(-1)], ["day", 30, { from: "2026-12-22", to: "2026-12-22" }, { from: "2026-12-25", to: "2026-12-25" }]);
assert.deepEqual([rings(family, "all").bars.length, rings(family, "all").threads[0].bar, one(rings(family, "all"), "c").from], [41, 0, 0]);
pass("it's under the day it began on, where the person is, and all time starts with the first");
const nobody = rings([], "all");
assert.deepEqual([nobody.threads, nobody.agents, nobody.projects, nobody.bars.length], [[], [], [], 1]);
pass("no threads, nothing to draw");

// ---------- subagents in the database ----------
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-rings-"));
const SCOPE = "device:d1";
const tool = (title: string, more: Record<string, unknown> = {}) => ({ id: title, kind: "tool", title, at: ago(1), ...more });
// Steps kept by an agentbook from before they had an index of their own.
class Before extends WorkTables {
  static schema = WorkTables.schema.slice(0, 1);
}
const storage = Storage.at(path.join(HOME, "storage.db"));
storage.use(Before, SCOPE).saveSteps("a", { total: 4, steps: [tool("Read a.ts"), tool("Subagent: Read the log", { done: ago(1, 9, 1) }), tool("Ran it", { input: '"title":"Subagent: not one"' }), tool("Subagent: Still at work")] });
const D = { id: "d1", store: { scope: SCOPE, storage } } as unknown as Device;
const work = createWork();
const keptOf = (post: string) => work.subagents(D, post).map((s) => [s.title, s.done && s.done - s.at]);
assert.deepEqual(keptOf("a"), [["Read the log", 60_000], ["Still at work", 0]]);
pass("a thread's subagents are those of its steps, of steps kept by an older agentbook too");
work.apply(D, { t: "post.steps", post: "a", from: 3, total: 5, steps: [tool("Subagent: Still at work", { done: ago(1, 9, 5) }), tool("Subagent: One more")], plan: null, turn: 1 } as Parameters<typeof work.apply>[1]);
work.apply(D, { t: "post.steps", post: "b", from: 0, total: 1, steps: [tool("Subagent: Of another thread")], plan: null, turn: 1 } as Parameters<typeof work.apply>[1]);
assert.deepEqual([keptOf("a"), keptOf("b")], [[["Read the log", 60_000], ["Still at work", 300_000], ["One more", 0]], [["Of another thread", 0]]]);
work.apply(D, { t: "post.steps", post: "a", from: 1, total: 2, steps: [tool("Read b.ts")], plan: null, turn: 2 } as Parameters<typeof work.apply>[1]);
assert.deepEqual([keptOf("a"), keptOf("b").length, keptOf("none")], [[], 1, []]);
pass("and follow its steps as they come, change and go");
// What the database does with each question the tables ask it here.
const db = sql(storage.file);
const how: string[] = [];
const asked = { prepare: (q: string) => (how.push(...db.prepare(`explain query plan ${q}`).all(SCOPE, "b").map((r) => String(r.detail))), db.prepare(q)) } as unknown as DatabaseSync;
assert.equal(new WorkTables(asked, SCOPE).subagentSteps("b").length, 1);
assert.deepEqual([how.length, /USING INDEX work_steps_subagents \(scope=\? AND post=\?\)/.test(how[0])], [1, true], how.join());
pass("without going through its other steps");
closeSql();
storage.close();
fs.rmSync(HOME, { recursive: true, force: true });

// ---------- where the circles go ----------
let seed = 7;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
type Drawn = Parameters<typeof layoutRings>[0];
// Threads in projects of these sizes, most of them short and a few very long, some with subagents or started by another.
function drawn(sizes: number[], longest = 1500): Drawn {
  const threads: RingsQ["threads"] = [];
  const left = sizes.slice();
  for (let i = 0; left.some((n) => n); i++) {
    const project = left.findIndex((n, p) => n && (rnd() < sizes[p] / 200 || left.every((m, o) => !m || o >= p)));
    left[project]--;
    const near = threads.findLastIndex((t) => t.project === project);
    threads.push({ id: `${i}`, title: "", agent: 0, project, bar: 0, at: i, steps: Math.round(longest ** rnd()) - 1, ...(near >= 0 && rnd() < 0.06 ? { from: near } : {}), ...(rnd() < 0.08 ? { subs: Array.from({ length: 1 + Math.floor(rnd() * 14) }, () => ({ title: "", ms: 1 })) } : {}) });
  }
  return { threads, projects: sizes.map((_, p) => ({ name: ["agentbook", "site", "a-very-long-name-for-a-folder", ""][p % 4] })) };
}
const HAIR = 0.1; // px
const far = (a: Circle, b: Circle) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const cases: [string, Drawn][] = [
  ["one", drawn([1])],
  ["three in as many projects", drawn([1, 1, 1])],
  ["a week", drawn([60, 30, 22, 9, 5, 4])],
  ["a month", drawn([400, 150, 130, 70, 64, 58, 75])],
  ["one large project", drawn([700])],
  ["seven small ones", drawn([5, 5, 5, 4, 4, 4, 4], 40)],
];
for (const [what, q] of cases)
  for (const [width, high] of [[780, 0], [520, 0], [340, 0], [280, 0], [2480, 820], [1360, 400], [920, 400]]) {
    const L = layoutRings(q, width, high);
    const all = [...L.threads, ...L.subs.flat()];
    const where = `${what}, ${width} px wide${high ? `, ${high} high` : ""}`;
    // A window's height is filled where there are threads enough, and passed by little.
    if (high) assert.ok(L.h <= high * 1.12, `${where}: ${Math.round(L.h)} px high`);
    if (high === 400 && q.threads.length > 600) assert.ok(L.h >= high * 0.85, `${where}: only ${Math.round(L.h)} px high`);
    assert.equal(all.length, q.threads.reduce((n, t) => n + 1 + (t.subs?.length || 0), 0), where);
    assert.ok(all.every((c) => c.r > 0 && c.x - c.r >= -HAIR && c.x + c.r <= width + HAIR && c.y - c.r >= -HAIR && c.y + c.r <= L.h + HAIR), `${where}: all inside`);
    const byX = [...all].sort((a, b) => a.x - b.x);
    const widest = Math.max(...all.map((c) => c.r));
    for (let i = 0; i < byX.length; i++) for (let j = i + 1; j < byX.length && byX[j].x - byX[i].x < byX[i].r + widest; j++) assert.ok(far(byX[i], byX[j]) >= byX[i].r + byX[j].r - HAIR, `${where}: none over another`);
    // A name is over its island, in a line of its own.
    for (const o of L.islands) {
      assert.ok(o.y >= NAME - HAIR && o.x - o.room / 2 >= -HAIR && o.x + o.room / 2 <= width + HAIR, `${where}: names inside`);
      assert.ok(all.every((c) => c.y + c.r <= o.y - NAME + HAIR || c.y - c.r >= o.y - HAIR || Math.abs(c.x - o.x) >= o.room / 2 + c.r - HAIR), `${where}: no circle under a name`);
    }
    for (const [i, a] of L.islands.entries()) for (const b of L.islands.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= (a.room + b.room) / 2 - HAIR || Math.abs(a.y - b.y) >= NAME - HAIR, `${where}: names apart`);
    q.threads.forEach((t, i) => assert.ok(Math.abs(L.threads[i].r - Math.max(L.least, L.k * Math.sqrt(t.steps))) < HAIR, `${where}: as large as its steps`));
  }
pass("circles as large as their threads' steps, none over another, a name or the edge, from 280 to 2,480 px wide, and inside a window's height");

const big = cases[4][1];
const L = layoutRings(big, 780);
const at = L.islands[0];
const out = big.threads.map((_, i) => far(L.threads[i], { x: at.x, y: at.y + at.h / 2, r: 0 }));
const tenth = Math.floor(out.length / 10);
assert.ok(middle(out.slice(0, tenth)) < middle(out.slice(tenth * 4, tenth * 5)) && middle(out.slice(tenth * 4, tenth * 5)) < middle(out.slice(-tenth)), "from the middle out");
pass("the oldest are in the middle and the newest at the edge");
const kids = big.threads.flatMap((t, i) => (t.from === undefined ? [] : [far(L.threads[i], L.threads[t.from]) - L.threads[i].r - L.threads[t.from].r]));
const subs = L.subs.flatMap((list, i) => list.map((c) => far(c, L.threads[i]) - c.r - L.threads[i].r));
assert.ok(kids.length > 20 && middle(kids) < at.w / 12 && subs.length > 100 && middle(subs) < at.w / 60, `beside (${middle(kids).toFixed(1)}, ${middle(subs).toFixed(1)} px of ${at.w.toFixed(0)})`);
pass("a thread's subagents are around it, and those it started beside it");
assert.deepEqual(layoutRings(big, 780), L);
pass("the same threads are always in the same places");
console.log("\nAll passed");
