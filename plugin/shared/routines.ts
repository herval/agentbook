// Routines: what runs on a schedule. One is three choices:
// - when: every N minutes, a cron (daily at 08:00, weekdays…), once at a time, only when you run it, or live: while
//   its page is open (a code routine for a page), every N seconds, with the page's filters as its inputs, its
//   widgets going to the screen rather than a version;
// - what (`kind`): "code", a small JavaScript module agentbook runs with no model, calling the same MCP tools an
//   agent would (ctx.tool) and commands (ctx.sh), but only the ones its reach names; or "agent", a prompt an agent
//   runs in a folder, each run a session started the way the composer starts one;
// - what it's linked to (`links`): any number of agents, pages and threads. Each shows it, and each run is told
//   about them. Where a run goes is its own choice: a new thread each time, or continuing one thread (`thread`), a
//   message to it that resumes it if it ended. A code routine for a page (`page`) writes the widgets it keeps there.
// An agent's version runs with no OK while it's nothing the agent couldn't do without asking (runsUnasked): a prompt it
// runs itself, or code that reaches nothing. Its owner OKs the rest before it runs: code that runs commands or calls
// tools, another agent's prompt, and a change to a routine they made. What they make or change themselves needs no OK.
//
// A routine: { id, kind, owner, page, thread, links: [{ kind: "agent" | "page" | "note" | "thread", id }], name, about, cant_keep, schedule, on, keeps: [widget ids], live_v (the
// version that runs: the newest one OK'd), code_v (the newest), ok_at, timeout, agent, by: { agent, post } |
// { user }, created, updated, fails (in a row), failing_since, last: { at, ok, ms, error, version, v, changed,
// lid, post, skipped }, last_ok, memo }.
// Its versions (state.routine_code): { id: "<rid>@<v>", routine, v, at, by, summary, test, ok: { at, by } | null,
// passed: "kept" | "newer" | "failed" | null }, with code and reach: { tools, commands } for code, and prompt, agent, root
// and model for an agent. One waits for an OK while it's newer than live_v and nothing passed it over. Its runs
// (state.routine_runs), newest last.
//
// The store applies the ops with applyRoutine(). The server schedules them (server/routines.ts); a code run is a
// CLI's (plugin/cli/routines.ts): a routine's code never runs on the server. An agent run is a session a machine
// starts, the way the composer starts one.

import { ARTIFACT_DATA } from "./artifacts.ts";
import { nextCron } from "./cron.ts";
import type { By, Iso, PageChange, Routine, RoutineCode, RoutineLink, RoutineOk, RoutineReach, RoutineRun, RoutineSchedule, RoutineTest, RoutineWatch, SignedRoutineOk, SignedRoutineOkAt, State, WatchPart } from "./types.ts";
import { sameWatch, unsureFrom, watchFrom, watchText } from "./watch.ts";
import { plural } from "./text.ts";

// When it runs, as an agent or the page sends it (scheduleFrom), or as it's stored.
export interface ScheduleGiven {
  kind?: RoutineSchedule["kind"];
  everyMs?: number;
  expr?: string;
  every?: unknown;
  cron?: unknown;
  at?: unknown;
  live?: unknown;
  manual?: unknown;
}
// A routine as a write sends it (JSON), before routineInput checks it.
export interface RoutineGiven {
  kind?: unknown;
  name?: unknown;
  about?: unknown;
  cant_keep?: unknown;
  links?: unknown;
  schedule?: string | number | ScheduleGiven | null;
  keeps?: unknown;
  timeout?: unknown;
  code?: unknown;
  file?: unknown;
  reach?: unknown;
  prompt?: unknown;
  agent?: unknown;
  root?: unknown;
  folder?: unknown;
  model?: unknown;
  feed?: unknown;
  watch?: unknown;
  tasks?: unknown;
  said?: unknown;
  guessed?: unknown;
  unsure?: unknown;
  [field: string]: unknown;
}
// What routineInput keeps of a write, checked: what routine.write takes.
export interface RoutineInput {
  kind?: Routine["kind"];
  name?: string;
  about?: string;
  cant_keep?: string;
  links?: RoutineLink[];
  schedule?: RoutineSchedule;
  keeps?: string[];
  timeout?: number;
  code?: string;
  reach?: RoutineReach;
  prompt?: string;
  agent?: string | null;
  root?: string | null;
  model?: string | null;
  // Whether its runs post to its person's feed (routine-feed.ts).
  feed?: boolean;
  watch?: RoutineWatch | null;
  said?: string | null;
  guessed?: string[];
  unsure?: WatchPart[];
}
// A line of a diff (lineDiff): the same (" "), taken out ("-"), added ("+"), or `n` unchanged lines folded ("…").
export interface DiffLine {
  t: " " | "+" | "-" | "…";
  text?: string;
  n?: number;
}
export interface LineDiff {
  lines: DiffLine[];
  added: number;
  removed: number;
}
// The routines running now, by id (a Map or a Set).
type Running = { has(rid: string): boolean } | null | undefined;
// The ops applyRoutine applies (below).
export type RoutineOp =
  | (RoutineInput & { t: "routine.write"; rid: string; machine?: string | null; home?: string | null; owner?: string | null; page?: string | null; thread?: string | null; by?: By | null; summary?: string; test?: RoutineTest | null })
  | { t: "routine.test"; rid: string; v: number; test: RoutineTest | null }
  | { t: "routine.ok"; rid: string; v: number; use?: boolean; by?: By | null; signed?: SignedRoutineOk | null; unasked?: boolean; failed?: boolean }
  | { t: "routine.signed"; rid: string; v: number; signed?: SignedRoutineOk | null }
  | { t: "routine.on"; rid: string; on?: boolean }
  // Whether its runs post to its person's feed.
  | { t: "routine.feed"; rid: string; on: boolean }
  | { t: "routine.fix"; rid: string; lid?: string; agent?: string | null }
  | { t: "routine.run"; rid: string; seq?: number; run?: Partial<RoutineRun> & Pick<RoutineRun, "at" | "ok" | "ms" | "why" | "v">; memo?: Record<string, unknown> }
  // What a routine keeps between runs, without a run: a watcher's matches seen.
  | { t: "routine.memo"; rid: string; memo: Record<string, unknown> }
  // `page`: archived with that page.
  | { t: "routine.archive"; rid: string; by?: By | null; page?: string | null; note?: string | null }
  // `by`: who brought it back, for the log only.
  | { t: "routine.restore"; rid: string; snapshot?: { routine?: Routine; code?: RoutineCode[]; runs?: RoutineRun[] } | null; archived?: Routine["archived"] | null; by?: By | null }
  | { t: "routine.remove"; rid: string };

// What a run is told of the docs its routine keeps, from the server or, signed, from its machine (gate.ts).
export const keepsDocs = (docs: { id: string; title?: string }[]): string =>
  docs.length
    ? `It keeps ${docs.length === 1 ? "the doc" : "the docs"} ${docs.map((n) => `"${String(n.title || n.id).slice(0, 120)}" (${n.id})`).join(", ")}: read ${docs.length === 1 ? "it" : "each"} with ab_note_read, whose instructions say how it's kept, and bring it up to date with ab_note_write if you made it, or with ab_note_suggest. If nothing needs changing, change nothing.`
    : "";

// What every agent routine's run is told about asking, after which routine it is: on its machine from its signed OK
// (gate.ts), else by the server (main.ts routinePrompt). Nobody watches it, so it decides for itself, but before it
// gives up on what only its owner can fix (a sign-in), it asks them and waits a while, rather than writing the run off.
// A watcher's own state, in its routine's memo under one key (watching.ts): when it was primed, what matches now, its
// newest matches, and its decider's answers. A code watcher's run never sees it, and what the run keeps leaves it be.
export const WATCHER_MEMO = "watcher";
export const watcherMemo = (r: { memo?: Record<string, unknown> | null } | null | undefined): Record<string, unknown> => ((r?.memo?.[WATCHER_MEMO] as Record<string, unknown>) || {});
export const codeMemo = (m: Record<string, unknown> | null | undefined): Record<string, unknown> => {
  const { [WATCHER_MEMO]: _w, ...own } = m || {};
  return own;
};
export const unwatched = (owner: string): string =>
  `Nobody is watching it run: make reasonable choices without asking, and say in the thread what you found. Use ab_ask for a decision that's ${owner}'s to make, and before giving up on something only they can fix (a site that's signed out, a passkey or 2FA prompt, an expired token, a missing permission): say exactly what to do, offer to go on once it's done or to skip this run, make skipping the default by a deadline later today (until), and wait for it (wait_seconds: 300). Once it's fixed, go on. If it isn't by then, do what doesn't need it and end your turn with the question still open: the answer starts your next turn. Write the run off as failed, on its pages or in the thread, only once they skip it or the default applies.`;

export const RUNS_KEPT = 200; // per routine
const CODE_MAX = 100 * 1024;
// An agent routine's prompt; a run adds a few lines about the routine before it, and post.start takes 12000.
const PROMPT_MAX = 8000;
export const MEMO_MAX = 64 * 1024;
export const MIN_EVERY_MS = 60e3;
export const LIVE_MIN_MS = 10e3; // a live routine runs at most this often while its page is open
const LIVE_EVERY_MS = 30e3;
export const AGENT_MIN_EVERY_MS = 3600e3; // an agent routine an agent writes runs at most hourly (you can set it more often)
export const TIMEOUT_MS = 60e3;
export const TIMEOUT_MAX_MS = 300e3;

const str = (v: unknown, max?: number): string => (v == null ? "" : String(v).slice(0, max));

/* ---------- what a routine is made of ---------- */

// When it runs, from what an agent or the page sends:
// - how often: "30m", "1h", "90 min", "2 hours", "1d", 1800 (seconds), { every: "30m" } -> { kind: "every", everyMs };
// - a cron, in this machine's time: "0 8 * * 1-5", { cron: "0 8 * * 1-5" } -> { kind: "cron", expr };
// - once: { at: "2026-10-12T09:00" } -> { kind: "at", at };
// - only when it's run: "manual" -> { kind: "manual" }.
// The shapes it stores come back as they are.
export function scheduleFrom(x: string | number | ScheduleGiven | null | undefined): RoutineSchedule {
  if (x && typeof x === "object" && x.kind) {
    if (x.kind === "every") return scheduleFrom({ every: x.everyMs / 1000 });
    if (x.kind === "cron") return scheduleFrom({ cron: x.expr });
    if (x.kind === "at") return scheduleFrom({ at: x.at });
    if (x.kind === "manual") return { kind: "manual" };
    if (x.kind === "watch") return { kind: "watch" };
    if (x.kind === "live") return scheduleFrom({ live: x.everyMs / 1000 });
  }
  const o: ScheduleGiven = x && typeof x === "object" ? x : {};
  if (x === "manual" || o.manual) return { kind: "manual" };
  if (x === "watch") return { kind: "watch" };
  // Live, while its page is open: "live", "live 30s", { live: "30s" } or { live: 30 } (seconds).
  const live = typeof x === "string" && /^live\b/i.test(x.trim()) ? x.trim().replace(/^live\s*(every\s*)?/i, "") : o.live;
  if (live !== undefined) {
    let ms = LIVE_EVERY_MS;
    if (typeof live === "number" && Number.isFinite(live)) ms = live * 1000;
    else if (live !== true && String(live ?? "").trim()) {
      const m = String(live).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?)?$/);
      if (!m) throw new Error(`"${live}" isn't how often: give seconds, like "live 30s".`);
      ms = Number(m[1]) * ((m[2] || "s")[0] === "m" ? 60e3 : 1e3);
    }
    if (ms < LIVE_MIN_MS) throw new Error("A live routine runs at most every 10 seconds.");
    return { kind: "live", everyMs: Math.round(ms) };
  }
  const cron = typeof x === "string" && x.trim().split(/\s+/).length === 5 ? x : o.cron;
  if (cron != null) {
    const expr = String(cron).trim().split(/\s+/).join(" ");
    if (!nextCron(expr)) throw new Error(`"${cron}" isn't a cron agentbook can read: five fields, minute hour day month weekday, like "0 8 * * 1-5".`);
    const next = nextCron(expr);
    if (nextCron(expr, Date.parse(next)) && Date.parse(nextCron(expr, Date.parse(next))) - Date.parse(next) < MIN_EVERY_MS) throw new Error("A routine runs at most once a minute.");
    return { kind: "cron", expr };
  }
  if (o.at != null) {
    const t = Date.parse(String(o.at));
    if (!t) throw new Error(`"${o.at}" isn't a time: give one like "2026-10-12T09:00".`);
    return { kind: "at", at: new Date(t).toISOString() };
  }
  const v = x && typeof x === "object" ? (x.every ?? x.everyMs / 1000) : x;
  let ms: number | null = null;
  if (typeof v === "number" && Number.isFinite(v)) ms = v * 1000;
  else {
    const m = String(v ?? "").trim().toLowerCase().match(/^(?:every\s+)?(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)?$/);
    if (m) ms = Number(m[1]) * ({ s: 1e3, m: 60e3, h: 3600e3, d: 864e5 }[(m[2] || "m")[0]] || 60e3);
    else if (/^(hourly|daily)$/i.test(String(v).trim())) ms = /^hourly$/i.test(String(v).trim()) ? 3600e3 : 864e5;
  }
  if (!ms) throw new Error('schedule is when it runs: how often ("30m", "1h"), a cron ("0 8 * * 1-5"), { at: "2026-10-12T09:00" } for once, "manual", or "live 30s" while its page is open.');
  if (ms < MIN_EVERY_MS) throw new Error("A routine runs at most once a minute.");
  return { kind: "every", everyMs: Math.round(ms) };
}
// How often it runs, for routines that run every so often: "every 30 min", "hourly", "every 2 hours", "daily".
export function everyText(s: RoutineSchedule | null | undefined): string {
  if (s && s.kind && s.kind !== "every") return scheduleText(s);
  const ms = s?.everyMs || 0;
  if (ms === 3600e3) return "hourly";
  if (ms === 864e5) return "daily";
  if (ms % 864e5 === 0) return `every ${ms / 864e5} days`;
  if (ms % 3600e3 === 0) return `every ${ms / 3600e3} hours`;
  return `every ${Math.round(ms / 60e3)} min`;
}
const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const pad2 = (n: string | number): string => String(n).padStart(2, "0");
// When it runs, in words: "every 30 min", "weekdays at 08:00", "Mondays at 09:30", "once, Oct 12 09:00", "when
// you run it".
export function scheduleText(s: RoutineSchedule | null | undefined): string {
  if (!s || s.kind === "every") return everyText(s);
  if (s.kind === "manual") return "when you run it";
  if (s.kind === "watch") return "as it sees matches";
  if (s.kind === "live") return `live while its page is open, every ${s.everyMs % 60e3 === 0 ? `${s.everyMs / 60e3} min` : `${Math.round(s.everyMs / 1000)} s`}`;
  if (s.kind === "at") return `once, ${new Date(s.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}`;
  const [min, hour, dom, mon, dow] = String(s.expr || "").split(" ");
  // Its days, in words: "daily", "weekdays", "weekends", "Mondays and Thursdays"; null when a cron's are odder.
  const days = dow === "*" ? "daily" : dow === "1-5" ? "weekdays" : dow === "0,6" || dow === "6,0" ? "weekends" : /^[0-7](,[0-7])*$/.test(dow || "") ? dow.split(",").map((d) => DAYS[Number(d) % 7]).join(", ").replace(/, (?=[^,]*$)/, " and ") : null;
  const on = days && days !== "daily" ? ` on ${days}` : "";
  // At its hours: "at 09:00", "at 09:00 and 17:00".
  const at = /^\d+$/.test(min) && /^\d+(,\d+)*$/.test(hour || "") ? `at ${hour.split(",").map((h) => `${pad2(h)}:${pad2(min)}`).join(", ").replace(/, (?=[^,]*$)/, " and ")}` : null;
  if (at && mon === "*") {
    if (dom === "*" && days) return `${days} ${at}`;
    const every = dom?.match(/^\*\/(\d+)$/)?.[1];
    if (every && dow === "*") return `every ${every} days ${at}`;
    if (/^\d+$/.test(dom) && dow === "*") return `monthly on the ${dom}${({ 1: "st", 2: "nd", 3: "rd", 21: "st", 22: "nd", 23: "rd", 31: "st" } as Record<string, string>)[dom] || "th"} ${at}`;
  }
  if (dom === "*" && mon === "*" && days) {
    if (/^\d+$/.test(min) && hour === "*") return `${min === "0" ? "hourly" : `hourly, at :${pad2(min)}`}${on}`;
    const step = hour?.match(/^\*\/(\d+)$/)?.[1];
    if (/^\d+$/.test(min) && step) return `every ${step} hours${min === "0" ? "" : `, at :${pad2(min)}`}${on}`;
    const mins = min?.match(/^\*\/(\d+)$/)?.[1];
    if (mins && hour === "*") return `every ${mins} min${on}`;
  }
  return `on the cron ${s.expr}`;
}
// How many times a day it runs, about: for the OK of an agent routine, which costs a model run each time.
export function runsPerDay(s: RoutineSchedule | null | undefined): number {
  if (!s || s.kind === "manual" || s.kind === "at" || s.kind === "live" || s.kind === "watch") return 0;
  if (s.kind === "every") return 864e5 / s.everyMs;
  let n = 0;
  for (let t = Date.now(), i = 0; i < 2000; i++) {
    const next = nextCron(s.expr, t);
    if (!next || Date.parse(next) > Date.now() + 7 * 864e5) break;
    n++;
    t = Date.parse(next);
  }
  return n / 7;
}

// What it may reach: MCP tools as "server/tool", and commands by name.
// `x`: what was sent (JSON), or a reach as it's stored.
export function reachFrom(x: unknown): RoutineReach {
  const r: { tools?: unknown; commands?: unknown } = x && typeof x === "object" ? x : {};
  const tools = [...new Set((Array.isArray(r.tools) ? r.tools : []).map((t) => str(t, 200).trim()).filter(Boolean))];
  for (const t of tools) if (!/^[^/\s]+\/[^/\s]+$/.test(t)) throw new Error(`reach.tools are "server/tool", like "acme-litellm/acme_eng-dd_span_stats" (not "${t}").`);
  const commands = [...new Set((Array.isArray(r.commands) ? r.commands : []).map((c) => str(c, 80).trim()).filter(Boolean))];
  for (const c of commands) if (!/^[\w.+-]+$/.test(c)) throw new Error(`reach.commands are commands by name, like "gh" (not "${c}").`);
  return { tools: tools.slice(0, 60), commands: commands.slice(0, 20) };
}
const sameReach = (a: unknown, b: unknown): boolean => JSON.stringify(reachFrom(a)) === JSON.stringify(reachFrom(b));
// What it reaches, in words: "acme-litellm: dd_span_stats, k8s_top · runs gh".
export function reachText(reach: unknown): string {
  const r = reachFrom(reach);
  const by: Record<string, string[]> = {};
  for (const t of r.tools) {
    const [server, tool] = t.split("/");
    (by[server] ||= []).push(tool);
  }
  const parts = Object.entries(by).map(([s, ts]) => `${s}: ${ts.join(", ")}`);
  if (r.commands.length) parts.push(`runs ${r.commands.join(", ")}`);
  return parts.join(" · ") || "nothing outside it";
}
// The tools a version reaches that the one before it didn't.
export const reachAdded = (from: unknown, to: unknown): string[] => {
  const a = reachFrom(from);
  const b = reachFrom(to);
  return [...b.tools.filter((t) => !a.tools.includes(t)), ...b.commands.filter((c) => !a.commands.includes(c)).map((c) => `the command ${c}`)];
};
export const soundsLikeWrite = (t: string): boolean => /(^|[_\-./])(create|update|delete|remove|toggle|set|start|stop|publish|send|post|write|apply|merge|close|comment|save|add|enable|disable)([_\-.]|$)/i.test(t);

const isLinkKind = (k: string): k is RoutineLink["kind"] => ["agent", "page", "note", "thread"].includes(k);
export function linksFrom(x: unknown): RoutineLink[] {
  if (!Array.isArray(x)) throw new Error('links is a list: [{ kind: "page", id: "reliability" }, { kind: "thread", id: "this" }].');
  const out: RoutineLink[] = [];
  for (const l of x) {
    const kind = str(l?.kind, 10);
    const id = str(l?.id, 200).trim();
    if (!isLinkKind(kind) || !id) throw new Error(`A link is { kind: "agent" | "page" | "note" | "thread", id } (not ${JSON.stringify(l)}).`);
    if (!out.some((o) => o.kind === kind && o.id === id)) out.push({ kind, id });
  }
  return out.slice(0, 20);
}

// What's sent, checked: the settings, and code and reach (or an agent routine's prompt, agent, folder and model)
// when they're given. `page`: the page it's for, when it's for one, so a code routine keeps widgets there. `user`:
// its owner sent it, from agentbook, rather than an agent. Throws with what's wrong.
// `prev`: the routine it changes, or null for a new one.
export function routineInput(b: RoutineGiven, prev: Routine | null, { page = prev?.page, user = false }: { page?: string | null; user?: boolean } = {}): RoutineInput {
  const kind: Routine["kind"] = prev?.kind || (b.kind === "agent" || (b.kind == null && b.prompt != null && b.code == null && b.file == null) ? "agent" : "code");
  if (b.kind != null && prev && b.kind !== prev.kind) throw new Error(`"${prev.name}" is ${prev.kind === "agent" ? "an agent" : "a code"} routine, and stays one. Make a new routine instead.`);
  const out: RoutineInput = prev ? {} : { kind };
  // A watcher's sentence, its guesses and what it couldn't place: what the form shows over its pills.
  if (b.said !== undefined) out.said = str(b.said, 600).trim() || null;
  if (Array.isArray(b.guessed)) out.guessed = b.guessed.map((g) => str(g, 40)).filter(Boolean).slice(0, 20);
  if (b.unsure !== undefined) out.unsure = unsureFrom(b.unsure);
  if (b.name != null || !prev) {
    out.name = str(b.name, 80).trim();
    if (!out.name) throw new Error(`A routine needs a name, like ${kind === "agent" ? '"Morning digest"' : '"Numbers"'}.`);
  }
  if (b.about != null) out.about = str(b.about, 600);
  if (b.cant_keep != null) out.cant_keep = str(b.cant_keep, 600);
  if (b.links != null) out.links = linksFrom(b.links);
  if (typeof b.feed === "boolean") {
    if (kind !== "agent") throw new Error('feed is for an agent routine (kind: "agent"): a code routine\'s runs start no threads.');
    out.feed = b.feed;
  }
  if (b.schedule != null || !prev) out.schedule = scheduleFrom(b.schedule ?? (kind === "agent" ? "manual" : "30m"));
  if (out.schedule?.kind === "live" && (kind !== "code" || !page)) throw new Error("A live routine is code that keeps widgets on a dashboard: it runs while the dashboard is open, so it needs page (the dashboard's id) and keeps.");
  // A watcher: what it watches for. What starts or stops matching is its routine's to act on, whatever its kind.
  const watching = (out.schedule || prev?.schedule)?.kind === "watch";
  if (watching && (b.watch != null || !prev?.schedule || prev.schedule.kind !== "watch")) out.watch = watchFrom(b.watch);
  if (!watching && b.watch != null) throw new Error('watch is for a watcher: give it schedule: "watch".');
  if (out.schedule?.kind === "every" && kind === "agent" && !user && out.schedule.everyMs < AGENT_MIN_EVERY_MS) throw new Error("An agent routine runs at most hourly, since each run is a model's. The person can set it to run more often.");
  if (kind === "code" && page && (b.keeps != null || !prev)) {
    if (!Array.isArray(b.keeps) || !b.keeps.length) throw new Error("keeps lists the ids of the widgets it writes: [\"m_p95\", \"c_hourly\"].");
    out.keeps = [...new Set(b.keeps.map((id) => str(id, 60).trim()).filter(Boolean))].slice(0, 60);
  } else if (!prev) out.keeps = [];
  if (b.timeout != null) out.timeout = Math.min(TIMEOUT_MAX_MS, Math.max(5e3, Number(b.timeout) * 1000 || TIMEOUT_MS));
  if (kind === "code") {
    if (b.code != null) {
      out.code = String(b.code);
      if (!out.code.trim()) throw new Error("code is the module's source: export default async function (ctx) { … }.");
      if (out.code.length > CODE_MAX) throw new Error("The code is over 100 KB.");
    } else if (!prev) throw new Error(`A new routine needs its code: export default async function (ctx) { … return { ${page ? "widgets: [...]" : "summary"} } }, or a prompt for an agent (kind: "agent").`);
    if (b.reach != null || !prev) out.reach = reachFrom(b.reach);
    return out;
  }
  // An agent routine's version: what it asks, of whom, where, with which model.
  if (b.prompt != null || !prev) {
    out.prompt = String(b.prompt ?? "").trim();
    if (!out.prompt) throw new Error("An agent routine needs its prompt: what the agent should do each time it runs.");
    if (out.prompt.length > PROMPT_MAX) throw new Error(`The prompt is ${out.prompt.length.toLocaleString("en-US")} characters, over the ${PROMPT_MAX.toLocaleString("en-US")} a routine's prompt can have. Make it shorter.`);
  }
  if (b.agent != null) out.agent = str(b.agent, 120).trim() || null;
  if (b.root != null || b.folder != null) out.root = str(b.root ?? b.folder, 1000).trim() || null;
  if (b.model != null) out.model = str(b.model, 80).trim() || null;
  return out;
}
// What a routine's version runs, as text: for diffs, and to tell two versions apart. A watcher's starts with what it
// watches for.
export const bodyOf = (c: Partial<RoutineCode> | null | undefined): string => [c?.watch ? `Watches ${watchText(c.watch)}` : "", c?.prompt != null ? c.prompt : c?.code != null ? c.code : ""].filter(Boolean).join("\n\n");
const sameAgentRun = (a: Partial<RoutineCode> | null | undefined, b: Partial<RoutineCode> | null | undefined) => a && b && a.prompt === b.prompt && (a.agent || null) === (b.agent || null) && (a.root || null) === (b.root || null) && (a.model || null) === (b.model || null) && sameWatch(a.watch, b.watch);

/* ---------- a line diff, for the OK ---------- */

// Lines the same (" "), taken out ("-") and added ("+"), with runs of unchanged lines folded to their edges
// ("…": how many). For two versions of a routine's code.
export function lineDiff(a: unknown, b: unknown, context = 2): LineDiff {
  const x = String(a ?? "").split("\n");
  const y = String(b ?? "").split("\n");
  const n = x.length;
  const m = y.length;
  if (n * m > 4e6) return { lines: [{ t: "…", text: "Too long to compare line by line." }], added: m, removed: n };
  const lcs = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const all: { t: " " | "+" | "-"; text: string; j?: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) all.push({ t: " ", text: x[i++], j: j++ });
    else if (j < m && (i >= n || lcs[i][j + 1] >= lcs[i + 1][j])) all.push({ t: "+", text: y[j++] });
    else all.push({ t: "-", text: x[i++] });
  }
  const near = all.map((l, k) => l.t !== " " || all.slice(Math.max(0, k - context), k + context + 1).some((o) => o.t !== " "));
  const lines: DiffLine[] = [];
  for (let k = 0; k < all.length; k++) {
    if (near[k]) lines.push({ t: all[k].t, text: all[k].text });
    else if (!near[k - 1] && lines.at(-1)?.t === "…") lines.at(-1).n++;
    else lines.push({ t: "…", n: 1 });
  }
  for (const l of lines) if (l.t === "…") l.text = `${plural(l.n, "line")} the same`;
  return { lines, added: all.filter((l) => l.t === "+").length, removed: all.filter((l) => l.t === "-").length };
}
export const diffText = (d: LineDiff, max = 6000): string => d.lines.map((l) => (l.t === "…" ? `  … ${l.text} …` : `${l.t} ${l.text}`)).join("\n").slice(0, max);

/* ---------- applying the ops (the store calls this) ---------- */

const versionsOf = (state: Pick<State, "routine_code">, rid: string): RoutineCode[] => state.routine_code.filter((c) => c.routine === rid);
export const versionOf = (state: Pick<State, "routine_code">, rid: string, v: number): RoutineCode | null => state.routine_code.find((c) => c.routine === rid && c.v === v) || null;
// Code that reaches nothing (no tools, no commands): a routine's test run, or one that only fetches and writes its page.
export const reachesNothing = (reach: Partial<RoutineReach> | null | undefined): boolean => !reach || ((!Array.isArray(reach.tools) || !reach.tools.length) && (!Array.isArray(reach.commands) || !reach.commands.length));
// Whether an agent's version runs without its owner's OK: one that does nothing the agent couldn't do without asking.
// - An agent routine's prompt that the agent runs itself (`self`: it, or its own thread, in a folder of its thread's or
//   one it named): each run is that agent, with the permissions it has in any thread. One written in a thread in Ask or
//   Plan runs only in that thread. Its machine has to have it on record (gate.ts), since a machine that keeps passkeys
//   runs it unsigned for that.
// - Code that reaches nothing (no command, no tool), which its test ran already. What does reach something runs with
//   none of the questions the agent would be asked.
// Never one its owner made, nor one whose last version they turned down: writing it again doesn't turn it on. Nor, while
// a version runs, one whose test failed (server/api/routines.ts keeps it out).
export function runsUnasked(state: Pick<State, "routine_code">, r: Routine, c: RoutineCode, by: string | null, self: boolean): boolean {
  if (!by || r.by?.agent !== by) return false;
  if (versionsOf(state, r.id).some((x) => x.passed === "kept" && x.v > (r.live_v || 0))) return false;
  if (c.watch?.check && !reachesNothing(c.watch.check.reach)) return false;
  return r.kind === "agent" ? self : reachesNothing(c.reach);
}
export const waiting = (state: Pick<State, "routine_code">, r: Routine): RoutineCode | null => versionsOf(state, r.id).find((c) => c.v > (r.live_v || 0) && !c.ok && !c.passed) || null;

// The page origin a passkey assertion was signed on, decoded without Node-only APIs so web/ can share this module.
function sigOrigin(sig: { clientDataJSON?: string } | null | undefined): string | null {
  const s = typeof sig?.clientDataJSON === "string" ? sig.clientDataJSON : "";
  if (!s) return null;
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const o = JSON.parse(new TextDecoder().decode(bytes))?.origin;
    return typeof o === "string" && o ? o : null;
  } catch {
    return null;
  }
}
const plainSig = (s: SignedRoutineOk): SignedRoutineOk => ({ envelope: s.envelope, sig: s.sig });
// Per-origin map of passkey signatures on a routine version's OK, including any legacy `ok.signed`.
function okSigsMap(ok: RoutineOk | null | undefined): Record<string, SignedRoutineOkAt> {
  const out: Record<string, SignedRoutineOkAt> = {};
  if (!ok) return out;
  if (ok.sigs && typeof ok.sigs === "object") {
    for (const [origin, entry] of Object.entries(ok.sigs)) {
      if (origin && entry?.envelope && entry?.sig) out[origin] = { envelope: entry.envelope, sig: entry.sig, ...(entry.at ? { at: entry.at } : {}) };
    }
  }
  if (ok.signed?.envelope && ok.signed?.sig) {
    const origin = sigOrigin(ok.signed.sig);
    if (origin && !out[origin]) out[origin] = { envelope: ok.signed.envelope, sig: ok.signed.sig, ...(ok.at ? { at: ok.at } : {}) };
  }
  return out;
}
// Every passkey signature stored on a routine version's OK, stripped to `{ envelope, sig }`.
export function okSignatures(ok: RoutineOk | null | undefined): SignedRoutineOk[] {
  if (!ok) return [];
  const map = okSigsMap(ok);
  const out = Object.values(map).map(plainSig);
  if (ok.signed?.envelope && ok.signed?.sig && !sigOrigin(ok.signed.sig)) out.push(plainSig(ok.signed));
  return out;
}
// Add or replace one page origin's passkey signature on an OK, preserving signatures from other hubs.
export function withRoutineSig(ok: RoutineOk, signed: SignedRoutineOk, at: Iso): RoutineOk {
  const sigs = okSigsMap(ok);
  const origin = sigOrigin(signed.sig);
  const clean = plainSig(signed);
  if (origin) sigs[origin] = { ...clean, at };
  return { at: ok.at, by: ok.by, ...(ok.unasked ? { unasked: true } : {}), signed: clean, ...(Object.keys(sigs).length ? { sigs } : {}) };
}
// Merge two copies of a routine version's OK from different hubs: keep every origin's newest signature.
export function mergeRoutineOk(have: RoutineOk | null | undefined, got: RoutineOk | null | undefined): RoutineOk | null {
  if (!have && !got) return null;
  if (!have) return got!;
  if (!got) return have;
  const a = okSigsMap(have);
  const b = okSigsMap(got);
  const sigs: Record<string, SignedRoutineOkAt> = { ...a };
  for (const [origin, entry] of Object.entries(b)) {
    const cur = sigs[origin];
    if (!cur || String(entry.at || "") > String(cur.at || "")) sigs[origin] = entry;
  }
  const latest = Object.values(sigs)
    .sort((x, y) => String(x.at || "").localeCompare(String(y.at || "")))
    .pop();
  const signed = latest ? plainSig(latest) : have.signed || got.signed;
  return { at: have.at || got.at, by: have.by || got.by, ...(have.unasked || got.unasked ? { unasked: true } : {}), ...(signed ? { signed } : {}), ...(Object.keys(sigs).length ? { sigs } : {}) };
}
// Whether another hub's copy of the same routine_code row adds an OK, a pass, or a new/newer origin signature.
export function routineCodeGains(have: RoutineCode, got: RoutineCode): boolean {
  if (!have.ok && got.ok) return true;
  if (!have.passed && got.passed) return true;
  if (!got.ok) return false;
  const a = okSigsMap(have.ok);
  const b = okSigsMap(got.ok);
  for (const [origin, entry] of Object.entries(b)) {
    const cur = a[origin];
    if (!cur || String(entry.at || "") > String(cur.at || "")) return true;
  }
  return false;
}

// Kept only when they don't, as one nobody set posts.
function setFeed(r: Routine, on: boolean): void {
  if (on) delete r.feed;
  else r.feed = false;
}
// `state`: a store's, or only its routines' parts (a routine's history, replayed on its own).
export function applyRoutine(state: Pick<State, "routines" | "routine_code" | "routine_runs"> & Partial<Pick<State, "sessions">>, op: RoutineOp, now: Iso): void {
  const r = state.routines[op.rid];
  switch (op.t) {
    case "routine.write": {
      let x = r;
      if (!x) {
        const kind = op.kind === "agent" ? "agent" : "code";
        if (kind === "code" ? !op.code : !op.prompt) break;
        // `owner`: whose it is, on a server many people use (a page's is its page owner's).
        x = state.routines[op.rid] = { id: op.rid, kind, owner: op.owner || null, page: op.page || null, thread: op.thread || null, links: [], name: op.name, about: "", cant_keep: "", schedule: op.schedule, on: true, keeps: op.keeps || [], timeout: TIMEOUT_MS, live_v: 0, code_v: 0, agent: op.by?.agent || null, by: op.by || null, created: now, updated: now, fails: 0, last: null, last_ok: null, memo: {} };
      }
      for (const k of ["name", "about", "cant_keep", "schedule", "keeps", "timeout", "links", "said", "guessed", "unsure"]) if (op[k] !== undefined) x[k] = op[k];
      if (op.feed !== undefined) setFeed(x, op.feed);
      if (op.thread !== undefined && r) x.thread = op.thread || null;
      x.updated = now;
      const newest = versionOf(state, x.id, x.code_v);
      let version: Pick<RoutineCode, "prompt" | "agent" | "root" | "model" | "watch"> | Pick<RoutineCode, "code" | "reach" | "watch"> | null = null;
      // A watcher's version carries what it watches for, whatever its kind.
      const watch = op.watch !== undefined ? op.watch : x.schedule?.kind === "watch" ? newest?.watch || null : null;
      if (x.kind === "agent") {
        const run = { prompt: op.prompt ?? newest?.prompt, agent: op.agent !== undefined ? op.agent : newest?.agent || null, root: op.root !== undefined ? op.root : newest?.root || null, model: op.model !== undefined ? op.model : newest?.model || null, ...(watch ? { watch } : {}) };
        if (run.prompt && (!newest || !sameAgentRun(newest, run))) version = run;
      } else {
        const reach = op.reach !== undefined ? op.reach : newest?.reach || { tools: [], commands: [] };
        const code = op.code ?? newest?.code;
        if (code != null && (!newest || newest.code !== code || !sameReach(newest.reach, reach) || !sameWatch(newest.watch, watch))) version = { code, reach, ...(watch ? { watch } : {}) };
      }
      if (version) {
        // A newer version passes over the one that waited before it.
        for (const c of versionsOf(state, x.id)) if (c.v > (x.live_v || 0) && !c.ok && !c.passed) c.passed = "newer";
        x.code_v = (x.code_v || 0) + 1;
        state.routine_code.push({ id: `${x.id}@${x.code_v}`, routine: x.id, v: x.code_v, at: now, by: op.by || null, ...version, summary: op.summary || "", test: op.test || null, ok: null, passed: null });
      }
      break;
    }
    case "routine.test": {
      const c = r && versionOf(state, r.id, op.v);
      if (c) c.test = op.test;
      break;
    }
    case "routine.ok": {
      // Use this version from now on (`use`), or keep the one that runs and pass this one over: kept out by its owner,
      // or because its test failed (`failed`), which it can still be used after, once a test of it works.
      const c = r && versionOf(state, r.id, op.v);
      if (!c || c.ok || (c.passed && !(op.use && c.passed === "failed"))) break;
      if (op.use) {
        // `signed`: its owner's passkey's OK of it, which its runs carry to a machine that keeps their keys.
        const base: RoutineOk = { at: now, by: op.by || null, ...(op.unasked ? { unasked: true } : {}) };
        c.ok = op.signed ? withRoutineSig(base, op.signed, now) : base;
        c.passed = null;
        for (const o of versionsOf(state, r.id)) if (o.v < c.v && o.v > (r.live_v || 0) && !o.ok && !o.passed) o.passed = "newer";
        r.live_v = c.v;
        r.ok_at = now;
        r.fails = 0;
      } else c.passed = op.failed ? "failed" : "kept";
      r.updated = now;
      break;
    }
    case "routine.signed": {
      // A version signed on this page (OK'd before keys were pinned, on another hub, or with a passkey since removed):
      // keeps any other page's signature alongside it so every hub can run it.
      const c = r && versionOf(state, r.id, op.v);
      if (c?.ok && op.signed) c.ok = withRoutineSig(c.ok, op.signed, now);
      break;
    }
    case "routine.on": {
      if (r) Object.assign(r, { on: !!op.on, updated: now });
      break;
    }
    case "routine.feed": {
      if (!r) break;
      setFeed(r, op.on);
      r.updated = now;
      break;
    }
    case "routine.memo": {
      if (r && op.memo && typeof op.memo === "object") r.memo = op.memo;
      break;
    }
    case "routine.fix": {
      // Its owner asked an agent to fix it: the launch that went out (`lid`), the newest only.
      if (r && op.lid) r.fix = { lid: op.lid, agent: op.agent || null, at: now };
      break;
    }
    case "routine.run": {
      if (!r || !op.run) break;
      const run = { ...op.run, id: op.run.id || `${r.id}#${op.seq}`, routine: r.id, page: r.page };
      state.routine_runs.push(run);
      // An agent run: the launch it started (`lid`), or the thread it wrote to (`post`). `skipped`: why it didn't run.
      r.last = { at: run.at, ok: run.ok, ms: run.ms, error: run.error || null, version: run.version || null, v: run.v, changed: run.changed || [], why: run.why, lid: run.lid || null, post: run.post || null, skipped: run.skipped || null };
      r.fails = run.ok ? 0 : (r.fails || 0) + 1;
      r.failing_since = run.ok ? null : r.failing_since || run.at;
      if (run.ok) {
        r.last_ok = run.at;
        if (op.memo !== undefined) r.memo = r.memo?.[WATCHER_MEMO] ? { ...op.memo, [WATCHER_MEMO]: r.memo[WATCHER_MEMO] } : op.memo;
      }
      const mine = state.routine_runs.filter((x) => x.routine === r.id);
      if (mine.length > RUNS_KEPT) {
        const drop = new Set(mine.slice(0, mine.length - RUNS_KEPT));
        state.routine_runs = state.routine_runs.filter((x) => !drop.has(x));
      }
      break;
    }
    // Removing one archives it, so one removed by accident can be brought back: it stops running and leaves the
    // lists, with its versions, runs and memo kept for a restore. So does archiving its page (`page`).
    case "routine.archive": {
      if (r) Object.assign(r, { archived: { at: now, by: op.by || null, ...(op.page ? { page: op.page } : {}), ...(op.note ? { note: op.note } : {}) }, updated: now });
      break;
    }
    // Back from the archive; or, with `snapshot` ({ routine, code, runs }), one deleted before archiving existed,
    // rebuilt from the log, put back (archived, when `archived` says so).
    case "routine.restore": {
      let x = r;
      if (!x && op.snapshot?.routine) {
        const s = structuredClone(op.snapshot);
        x = state.routines[op.rid] = { ...s.routine, id: op.rid };
        const codes = new Set(state.routine_code.map((c) => c.id));
        const runs = new Set(state.routine_runs.map((c) => c.id));
        state.routine_code.push(...(s.code || []).filter((c) => c.routine === op.rid && !codes.has(c.id)));
        state.routine_runs.push(...(s.runs || []).filter((c) => c.routine === op.rid && !runs.has(c.id)));
      }
      if (!x) break;
      if (op.archived) x.archived = op.archived;
      else delete x.archived;
      x.updated = now;
      break;
    }
    // Deleted for good: what removing did before archiving (old logs replay it).
    case "routine.remove": {
      if (!r) break;
      delete state.routines[r.id];
      state.routine_code = state.routine_code.filter((c) => c.routine !== r.id);
      state.routine_runs = state.routine_runs.filter((x) => x.routine !== r.id);
      break;
    }
  }
}

/* ---------- how they're shown ---------- */

// When it runs next. A code routine runs right away once a newer version is OK'd, to fill its widgets. Otherwise
// it's its schedule's next time after its last run (or after it was OK'd): an agent routine waits for its time.
// One that runs only when it's run, or ran once already, has none.
export function nextAt(r: Routine): number | null {
  if (!r.on || !r.live_v || r.archived) return null;
  const s = r.schedule || { kind: "every", everyMs: 1800e3 };
  if (s.kind === "manual" || s.kind === "live" || s.kind === "watch") return null;
  if (s.kind === "at") return r.last && Date.parse(r.last.at) >= Date.parse(s.at) ? null : Date.parse(s.at);
  if (r.kind !== "agent" && (!r.last || r.last.v !== r.live_v)) return Date.now();
  const since = Date.parse(r.last?.at || r.ok_at || r.created);
  if (s.kind === "cron") {
    const n = nextCron(s.expr, since);
    return n ? Date.parse(n) : null;
  }
  return since + (s.everyMs || 1800e3);
}
// A page routine's widgets are stale when its last two runs failed, or it hasn't refreshed them in 3 of its
// intervals.
export function staleSince(r: Routine): Iso | null {
  if (!r.live_v || r.kind !== "code" || !r.page || r.schedule?.kind === "live") return null;
  if (r.fails >= 2) return r.last_ok || r.created;
  const every = r.schedule?.kind === "every" ? r.schedule.everyMs : null;
  if (every && r.last_ok && Date.now() - Date.parse(r.last_ok) > 3 * every) return r.last_ok;
  return null;
}
// Everything it's linked to: the agent it runs as, the page it keeps, the thread it continues, and its links.
// `r`: a routine, or what of one says what it's linked to (a test run's stand-in, before the routine is made).
export type LinkedRoutine = Pick<Routine, "id"> & Partial<Pick<Routine, "live_v" | "code_v" | "kind" | "thread" | "agent" | "page" | "links">>;
export function routineLinks(state: Pick<State, "routine_code"> & Partial<Pick<State, "sessions">>, r: LinkedRoutine): RoutineLink[] {
  const run = versionOf(state, r.id, r.live_v) || versionOf(state, r.id, r.code_v);
  const runsAs = r.kind === "agent" ? (r.thread ? state.sessions?.[r.thread]?.agent : null) || run?.agent || r.agent : null;
  const all = [runsAs && { kind: "agent", id: runsAs }, r.page && { kind: "page", id: r.page }, r.thread && { kind: "thread", id: r.thread }, ...(r.links || [])].filter((l): l is RoutineLink => !!l);
  const out: RoutineLink[] = [];
  for (const l of all) if (!out.some((o) => o.kind === l.kind && o.id === l.id)) out.push(l);
  const order = { agent: 0, page: 1, note: 2, thread: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]);
}
export const linkedTo = (state: Pick<State, "routine_code"> & Partial<Pick<State, "sessions">>, r: Routine, kind: RoutineLink["kind"], id: string): boolean => routineLinks(state, r).some((l) => l.kind === kind && l.id === id);
// The thread an agent run became: its launch's, once the session registered.
const runPost = (state: Partial<Pick<State, "launches">>, x: { post?: string | null; lid?: string | null }): string | null => x.post || (x.lid && state.launches?.[x.lid]?.post) || null;

// A routine in brief, for its page in the feed's state and the Routines list: no code, no runs.
// `state`: a store's, or what of it a routine's summary reads.
export function routineSummary(state: RoutineState, r: Routine, running?: Running) {
  const w = waiting(state, r);
  const live = versionOf(state, r.id, r.live_v);
  const newest = versionOf(state, r.id, r.code_v);
  const run = live || newest;
  return {
    id: r.id,
    kind: r.kind || "code",
    name: r.name,
    about: r.about,
    on: r.on,
    // Whether its runs post to the feed; null when they start no thread of their own.
    feed: r.kind === "agent" && !r.thread ? r.feed !== false : null,
    archived: r.archived || null,
    every: r.schedule,
    when: scheduleText(r.schedule),
    links: routineLinks(state, r),
    page: r.page || null,
    thread: r.thread || null, // where its runs go: this thread, continued; null for a new thread each run
    keeps: r.keeps,
    live_v: r.live_v,
    code_v: r.code_v,
    reach: live?.reach || null,
    // An agent routine's: who runs it, where, and what it's asked (the version that runs, or the one waiting).
    ...(r.kind === "agent" ? { runs_as: run?.agent || r.agent, root: run?.root || null, model: run?.model || null, prompt: run?.prompt || "" } : {}),
    // A watcher's: what it watches for (the version that runs, or the one waiting), a tasks one's Then, and its sentence.
    ...(r.schedule?.kind === "watch" ? { watch: run?.watch || null } : {}),
    ...(r.said ? { said: r.said, guessed: r.guessed || [], unsure: r.unsure || [] } : r.schedule?.kind === "watch" ? { said: null, guessed: [], unsure: [] } : {}),
    waiting: w ? { v: w.v, at: w.at, summary: w.summary, by: w.by } : null,
    last: r.last ? { ...r.last, post: runPost(state, r.last) } : null,
    last_ok: r.last_ok,
    fails: r.fails,
    failing_since: r.fails ? r.failing_since || r.last?.at || null : null,
    stale: staleSince(r),
    // The agent last asked to fix it, and the thread that became, once it has one.
    fix: r.fix ? { ...r.fix, post: runPost(state, r.fix) } : null,
    next: nextAt(r) ? new Date(nextAt(r)).toISOString() : null,
    running: !!running?.has(r.id),
    agent: r.agent,
    by: r.by,
    created: r.created,
  };
}
// A page's routines and everyone's leave out the archived ones; `archived: true` keeps them in (Routines lists them
// under Archived, to restore).
type RoutineState = Pick<State, "routines" | "routine_code"> & Partial<Pick<State, "sessions" | "launches">>;
// (A page is linked by `page` or `links` alone: linkedTo looks up each one's code too, for the agent it runs as.)
export const routinesOfPage = (state: RoutineState, pid: string, running?: Running) =>
  Object.values(state.routines)
    .filter((r) => !r.archived && (r.page === pid || (r.links || []).some((l) => l.kind === "page" && l.id === pid)))
    .sort((a, b) => a.created.localeCompare(b.created))
    .map((r) => routineSummary(state, r, running));
export const allRoutines = (state: RoutineState, running?: Running, { archived = false }: { archived?: boolean } = {}) =>
  Object.values(state.routines)
    .filter((r) => archived || !r.archived)
    .sort((a, b) => a.created.localeCompare(b.created))
    .map((r) => routineSummary(state, r, running));

// What an agent routine's version changes besides its prompt: "runs as codex", "in ~/dev/app", "with opus".
export function runChanges(from: Partial<RoutineCode> | null | undefined, to: Partial<RoutineCode>): string[] {
  if (!from || to.prompt == null) return [];
  const out: string[] = [];
  if (!sameWatch(from.watch, to.watch) && to.watch) out.push(`watches ${watchText(to.watch)}`);
  if ((from.agent || null) !== (to.agent || null)) out.push(`runs as ${to.agent || "its writer"}`);
  if ((from.root || null) !== (to.root || null)) out.push(`in ${to.root || "its writer's folder"}`);
  if ((from.model || null) !== (to.model || null)) out.push(`with ${to.model || "the default model"}`);
  return out;
}

// One routine in full: its versions (newest first, with code or prompt, and each one's diff from the version
// before it), what waits for an OK (its diff from what runs, and what it adds to the reach), and its newest runs.
export function routineDetail(state: RoutineState & Pick<State, "routine_runs">, rid: string, running?: Running, { runs = 50 }: { runs?: number } = {}) {
  const r = state.routines[rid];
  if (!r) return null;
  const versions = versionsOf(state, rid).sort((a, b) => b.v - a.v);
  const live = versionOf(state, rid, r.live_v);
  const w = waiting(state, r);
  return {
    ...routineSummary(state, r, running),
    cant_keep: r.cant_keep,
    timeout: r.timeout,
    memo_size: JSON.stringify(r.memo || {}).length,
    versions: versions.map((c) => {
      const before = versions.find((o) => o.v < c.v);
      const d = before ? lineDiff(bodyOf(before), bodyOf(c)) : null;
      return { v: c.v, at: c.at, by: c.by, summary: c.summary, code: c.code, reach: c.reach, prompt: c.prompt, agent: c.agent, root: c.root, model: c.model, watch: c.watch, test: c.test, ok: c.ok ? { at: c.ok.at, by: c.ok.by, signed: okSignatures(c.ok).length > 0, ...(c.ok.unasked ? { unasked: true } : {}) } : null, passed: c.passed, live: c.v === r.live_v, diff: d, from: before?.v || null, also: runChanges(before, c) };
    }),
    change: w
      ? r.kind !== "code"
        ? { v: w.v, from: live?.v || null, diff: live ? lineDiff(bodyOf(live), bodyOf(w)) : null, also: runChanges(live, w), added: [], writes: [] }
        : { v: w.v, from: live?.v || null, diff: live ? lineDiff(live.code, w.code) : null, added: live ? reachAdded(live.reach, w.reach) : reachFrom(w.reach).tools, writes: reachFrom(w.reach).tools.filter(soundsLikeWrite) }
      : null,
    runs: state.routine_runs
      .filter((x) => x.routine === rid)
      .slice(-runs)
      .reverse()
      .map((x) => (x.lid ? { ...x, post: runPost(state, x) } : x)),
  };
}

/* ---------- what a run returned, checked ---------- */

// What a run of a routine's code returned on its machine (raw: { ok, ms, error, log, out, memo }, or { error } when
// the machine couldn't run it), checked as a write is: widgets it keeps, a memo that fits, and what they'd change
// on the page (`checkWrite(page, out)`). A run for no page returns a line, something notable, or an ask, and no
// widgets. -> { ok, ms, log, widgets, changes, summary, notable, ask, memo } or { ok: false, ms, error, log }.
// What a run's code returned (checkRun), as its machine sends it.
interface RunResult {
  ok?: boolean;
  ms?: unknown;
  error?: unknown;
  log?: string;
  out?: { widgets?: unknown; summary?: unknown; notable?: unknown; ask?: unknown };
  memo?: Record<string, unknown>;
}
// A run, checked: what it wrote, or why it failed (`error`).
export interface CheckedRun {
  ok: boolean;
  ms: number;
  log: string;
  error?: string;
  widgets?: unknown[];
  changes?: PageChange[];
  summary?: string;
  notable?: string;
  ask?: string;
  memo?: Record<string, unknown>;
}
// `checkWrite(page, write)`: the widgets a write to `page` would keep and what they'd change, or it throws.
export function checkRun(raw: unknown, { page, keeps, checkWrite }: { page?: string | null; keeps?: string[] | null; checkWrite: (page: string, write: { widgets: unknown[]; summary: unknown }) => { widgets: unknown[]; changes: PageChange[] } }): CheckedRun {
  const result: RunResult = raw && typeof raw === "object" ? raw : {};
  const ms = Number(result.ms) || 0;
  if (!result.ok) return { ok: false, ms, error: str(result.error || "It didn't run.", 2000), log: result.log || "" };
  const out: RunResult["out"] = result.out && typeof result.out === "object" ? result.out : {};
  // An artifact's live routine returns { data }: its frame's agentbook.data (ARTIFACT_DATA in shared/artifacts.ts).
  const forArtifact = keeps?.length === 1 && keeps[0] === ARTIFACT_DATA;
  const list: unknown[] | null = Array.isArray(out.widgets) ? out.widgets : forArtifact && "data" in out ? [{ id: ARTIFACT_DATA, data: (out as { data?: unknown }).data ?? null }] : null;
  const fail = (error: string): CheckedRun => ({ ok: false, ms, error, log: result.log || "" });
  if (!page) {
    if (list?.length) return fail("It returned widgets, but it isn't for a dashboard. It should return { summary, notable?, ask? }.");
    if (JSON.stringify(result.memo || {}).length > MEMO_MAX) return fail("The memo is over 64 KB.");
    return { ok: true, ms, log: result.log || "", widgets: [], changes: [], summary: str(out.summary, 200), notable: str(out.notable, 200), ask: str(out.ask, 500), memo: result.memo };
  }
  if (!list) return fail(forArtifact ? "It returned no data. An artifact's routine returns { data }, what its frame gets as agentbook.data." : 'It returned no widgets. It should return { widgets: [{ id, data }], summary? }.');
  const kept = new Set(keeps || []);
  const strays = list.map((w) => String((w as { id?: unknown } | null)?.id ?? "")).filter((id) => !kept.has(id));
  if (strays.length) return fail(`It wrote ${strays.map((s) => `"${s}"`).join(", ")}, which it doesn't keep. It keeps ${[...kept].join(", ")}.`);
  if (JSON.stringify(result.memo || {}).length > MEMO_MAX) return fail("The memo is over 64 KB.");
  let check;
  try {
    check = checkWrite(page, { widgets: list, summary: out.summary });
  } catch (e) {
    return fail(e.message);
  }
  return { ok: true, ms, log: result.log || "", widgets: check.widgets, changes: check.changes, summary: str(out.summary, 200), notable: str(out.notable, 200), ask: str(out.ask, 500), memo: result.memo };
}
