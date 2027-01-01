// Routines, kept and scheduled on the server: when each runs, what it did, and the OK for each version. A code
// routine's code never runs here: a run is a command to a machine of its person's (page_routine.run), which runs it
// under Node's permission model and sends back what it returned. An agent routine's run is a session a machine
// starts, or a message to its thread. See plugin/shared/routines.ts.

import { createHash } from "node:crypto";
import { uuidv7 } from "../plugin/shared/ids.ts";
import { checkRun, codeMemo, nextAt, reachFrom, TIMEOUT_MS, versionOf } from "../plugin/shared/routines.ts";
import type { CheckedRun, RoutineOp, WidgetUpdate } from "../plugin/shared/routines.ts";
import type { Iso, PageChange, Routine, RoutineCode, RoutineReach, RoutineRun, State, WatchEvent, WatchItem, Widget } from "../plugin/shared/types.ts";

const AT_ONCE = 3; // routines running at the same time
const LIVE_AT_ONCE = 4; // live runs at the same time, across pages
const str = (v: unknown, max: number) => (v == null ? "" : String(v).slice(0, max));
const hash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);

// A live run's inputs: the page's filters, ranges, and a widget's params.
export interface LiveInputs {
  filters?: Record<string, unknown>;
  ranges?: Record<string, unknown>;
  params?: Record<string, unknown>;
}
// What a code routine's code runs with on a machine (page_routine.run): its page's widgets as they are, and a live
// run's inputs.
export interface ExecArgs {
  root?: string;
  worktree?: boolean;
  visit?: string;
  rid: string;
  page: string | null;
  code: string;
  reach: RoutineReach;
  keeps: string[];
  memo: Record<string, unknown>;
  last: { at: Iso; ok: boolean } | null;
  timeout: number;
  widgets: Record<string, Pick<Widget, "id" | "type" | "title" | "data">>;
  filters?: Record<string, unknown>;
  ranges?: Record<string, unknown>;
  params?: Record<string, unknown>;
  live?: true;
  // A watcher's run: what started and stopped matching (watching.ts).
  event?: WatchEvent;
  // A watcher's check (watching.ts): its OK covers it as `check`.
  check?: true;
}
// A run of a routine, as its routine keeps it (its id, routine and page are the store's).
export type RunRecord = Omit<RoutineRun, "routine" | "page">;
type Start = Pick<RoutineRun, "id" | "request" | "item" | "source">;
// Interactive runs carry a one-use command, signed before the start is
// committed. Never persist a callback or queue one for a later dispatch.
type Prepared = Partial<Pick<RoutinesHost, "launch" | "exec">>;
// A live run's answer, kept for its interval: what its widgets show, or why it failed (with the last that worked).
export interface LiveAnswer {
  at: Iso;
  ok: boolean;
  ms: number;
  error: string | null;
  widgets: { id: unknown; data: unknown }[] | null;
  failed?: true;
}
// A test run: what it would change, said, ask and show, or why it failed.
export interface TestRun {
  at: Iso;
  ok: boolean;
  ms: number;
  error: string | null;
  log: string;
  changes: PageChange[];
  summary: string | null;
  ask: string | null;
  widgets: unknown[] | null;
}
export interface RoutinesHost {
  state: State;
  threadOf?: (id: string) => unknown;
  commit: (op: RoutineOp) => unknown;
  exec: (args: ExecArgs) => Promise<unknown>;
  checkWrite: Parameters<typeof checkRun>[1]["checkWrite"];
  writePage: (r: Routine, out: CheckedRun) => WidgetUpdate | null;
  postLine?: (r: Routine, out: CheckedRun) => void;
  launch: (r: Routine, c: RoutineCode, why: string, id?: string, due?: string, item?: WatchItem) => Promise<{ lid?: string; post?: string; skipped?: string } | null | undefined>;
  asleep?: (r: Routine, c: RoutineCode) => boolean;
  busy?: (r: Routine) => string | null;
  // Whether it fires on this page, of all the pages that keep it (core/machines.ts).
  firesHere?: (r: Routine) => boolean;
  log?: (line: string) => void;
}

// The scheduler. server/api/routines.ts, which knows pages, threads and machines, gives it:
// - `exec(args)`: a code routine's code run once on a machine, and what it returned, unchecked;
// - `checkWrite(pid, out)` and `writePage(r, out)`: a code run's widgets checked against its page, and written as
//   a version; `postLine(r, out)`: a code run's line on its thread;
// - `launch(r, version, why)`: an agent run, started: { lid } for a new session, { post } for a message to its
//   thread. Throws when it can't start. `busy(r)`: why an agent routine can't run now (its last run is still
//   working), or null; `firesHere(r)`: whether this page is the one it fires on (design/hubs-and-spokes.md);
// - `threadOf(id)`: a thread, by the page's id, wherever it is.
export type Routines = ReturnType<typeof createRoutines>;
export function createRoutines({ state, threadOf = () => null, commit, exec, checkWrite, writePage, postLine = () => {}, launch, asleep = () => false, busy = () => null, firesHere = () => true, log = () => {} }: RoutinesHost) {
  const running = new Map<string, { at: Iso; why: string }>(); // rid -> { at, why }
  const tested = new Map<string, TestRun>(); // hash of code, reach and keeps -> a test run, for the OK when it's saved unchanged

  function widgetsOf(page: string | null) {
    const p = page ? state.pages[page] : null;
    return Object.fromEntries((p?.widgets || []).map((w) => [w.id, { id: w.id, type: w.type, title: w.title, data: w.data }]));
  }
  function scriptArgs(r: Routine, c: RoutineCode, id: string): ExecArgs {
    return {
      rid: r.id, page: r.page || null, code: c.code, reach: c.reach, keeps: r.keeps || [], memo: codeMemo(r.memo),
      last: r.last ? { at: r.last.at, ok: r.last.ok } : null, timeout: r.timeout || TIMEOUT_MS, widgets: widgetsOf(r.page),
      ...(c.root ? { root: c.root } : {}), ...(c.worktree ? { worktree: true, visit: id } : {}),
    };
  }

  // Run code once, as a routine with this reach and these widgets, on the machine that runs it (`run`, exec unless
  // said): what it returned, checked, and its log. The page isn't touched. A live run gets the page's filters too
  // (`filters`: { filters, ranges, params }).
  async function execute({ rid, page, code, reach, keeps, memo, last, timeout, run = exec, filters = null, event = null }: { rid: string; page: string | null; code: string; reach: RoutineReach; keeps: string[]; memo?: Record<string, unknown>; last?: { at: Iso; ok: boolean } | null; timeout?: number; run?: (args: ExecArgs) => Promise<unknown>; filters?: LiveInputs | null; event?: WatchEvent | null }): Promise<CheckedRun> {
    const widgets = widgetsOf(page);
    const raw = await run({ rid: rid || "new", page: page || null, code, reach, keeps: keeps || [], memo: memo || {}, last: last || null, timeout: timeout || TIMEOUT_MS, widgets, ...(filters ? { filters: filters.filters || {}, ranges: filters.ranges || {}, params: filters.params || {}, live: true } : {}), ...(event ? { event } : {}) });
    return checkRun(raw, { page, keeps, checkWrite });
  }

  // An agent run: a session started with its prompt, or a message to its thread. One whose last run is still
  // working is skipped, and the skip is its run, so the next one comes at its next time.
  async function runAgent(r: Routine, c: RoutineCode, why: string, start: Start, prepared?: Prepared): Promise<RunRecord> {
    const at = new Date().toISOString();
    const due = r.due || at;
    const reason = !c.flow && busy(r);
    if (reason) {
      const runRec: RunRecord = { ...start, at, ms: 0, ok: true, why, v: c.v, skipped: reason };
      commit({ t: "routine.run", rid: r.id, run: runRec });
      return runRec;
    }
    const waiting = !prepared && c.flow && asleep(r, c);
    const row: RunRecord = { ...start, at, ms: 0, ok: false, pending: true, why, v: c.v, ...(c.flow && { due }),
      ...(waiting && { queued: c.flow.machine, generation: r.generation }) };
    commit({ t: "routine.run", rid: r.id, run: row });
    if (waiting) return row;
    return dispatch(r, c, row, prepared?.launch);
  }

  const starting = new Map<string, number>();
  async function dispatch(r: Routine, c: RoutineCode, { id, request, why, at, due, item }: RunRecord, send = launch): Promise<RunRecord> {
    starting.set(r.id, (starting.get(r.id) || 0) + 1);
    running.set(r.id, { at, why });
    const started = Date.now();
    try {
      let x: { ok: boolean; error?: string; lid?: string; post?: string; skipped?: string; unknown?: boolean };
      try {
        x = { ok: true, ...(await send(r, c, why, id, due, item)) };
      } catch (e) {
        x = { ok: false, error: e.message, ...(e.unknown && { unknown: true }) };
      }
      const runRec: RunRecord = { id, ...(request && { request }), at, ms: Date.now() - started, ok: x.ok, why, v: c.v, error: x.error || null, lid: x.lid || null, post: x.post || null, ...(x.skipped ? { skipped: x.skipped } : {}) };
      if (x.unknown) runRec.unknown = true;
      if (state.routines[r.id]) commit({ t: "routine.run", rid: r.id, run: runRec });
      if (!x.ok) log(`routine ${r.id}: ${x.error}`);
      return runRec;
    } finally {
      const left = starting.get(r.id) - 1;
      if (left) starting.set(r.id, left);
      else {
        starting.delete(r.id);
        running.delete(r.id);
      }
    }
  }

  // A run on the schedule, or Run now: its live version. A code run's widgets are written to its page, its line to
  // its thread.
  // `event`: a watcher's, what started and stopped matching, which a code run gets as ctx.event.
  async function run(rid: string, why = "schedule", event?: WatchEvent, start: Start = { id: uuidv7() }, prepared?: Prepared): Promise<RunRecord | null> {
    const r = state.routines[rid];
    if (!r) return null;
    const c = versionOf(state, rid, r.live_v);
    if (!c || (!c.flow && running.has(rid))) return null;
    if (r.kind === "agent" || c.flow) return runAgent(r, c, why, start, prepared);
    const { id } = start;
    const at = new Date().toISOString();
    commit({ t: "routine.run", rid, run: { ...start, at, ms: 0, ok: false, pending: true, why, v: c.v } });
    running.set(rid, { at, why });
    try {
      const check = (raw: unknown) => checkRun(raw, { page: r.page, keeps: r.keeps, checkWrite });
      let x: CheckedRun;
      try {
        x = check(await (prepared?.exec || exec)({ ...scriptArgs(r, c, id), ...(event ? { event } : {}) }));
      } catch (e) {
        x = check({ error: e.message });
      }
      let write: WidgetUpdate | null = null;
      if (x.ok && state.routines[rid] && r.page) {
        try {
          write = writePage(state.routines[rid], x);
        } catch (e) {
          Object.assign(x, { ok: false, error: e.message });
        }
      } else if (x.ok && !r.page && state.routines[rid]) {
        try {
          postLine(state.routines[rid], x);
        } catch (e) {
          log(`routine ${rid}: ${e.message}`);
        }
      }
      const version = write ? state.pages[write.pid].version + 1 : null;
      const runRec: RunRecord = { ...start, at, ms: x.ms, ok: x.ok, why, v: c.v, error: x.error || null, summary: x.summary || null, log: str(x.log, 8 * 1024), changed: x.ok ? x.changes.filter((ch) => ch.id).map((ch) => ch.id) : [], version, ask: x.ask || null, notable: x.notable || null };
      if (x.unknown) runRec.unknown = true;
      if (state.routines[rid]) commit({ t: "routine.run", rid, run: runRec, ...(x.ok ? { memo: x.memo || {} } : {}), ...(write ? { write } : {}) });
      if (!x.ok) log(`routine ${rid}: ${x.error.split("\n")[0]}`);
      return runRec;
    } finally {
      running.delete(rid);
    }
  }

  // A live run: its page is open, so its live version runs with the page's filters (and a widget's params) as its
  // inputs, and what it returns goes to the screen, not into a version. The answer is kept for its interval, for
  // these inputs, so another tab or a reload gets it without asking again; one run at a time for the same inputs.
  // `fresh: false` (someone who can't change the page) only takes what's kept.
  const liveKept = new Map<string, LiveAnswer>(); // "<rid>@<v>|<inputs>" -> { at, ok, ms, error, widgets }
  const liveRuns = new Map<string, Promise<LiveAnswer>>(); // same key -> the promise of its run
  async function liveRun(rid: string, inputs: LiveInputs = {}, { fresh = true } = {}): Promise<LiveAnswer | null> {
    const r = state.routines[rid];
    if (!r || r.schedule?.kind !== "live" || !r.on || !r.live_v || !r.page) return null;
    // What was picked, not the dates it comes to now, which move every second.
    const key = `${rid}@${r.live_v}|${JSON.stringify([inputs.filters || {}, inputs.params || {}])}`;
    const kept = liveKept.get(key);
    if (kept && (Date.now() - Date.parse(kept.at) < r.schedule.everyMs - 1000 || !fresh)) return kept;
    if (!fresh) return null;
    if (liveRuns.has(key)) return liveRuns.get(key);
    if (liveRuns.size >= LIVE_AT_ONCE) return kept || null;
    const c = versionOf(state, rid, r.live_v);
    if (!c) return null;
    const p = (async () => {
      const at = new Date().toISOString();
      const x = await execute({ rid, page: r.page, code: c.code, reach: c.reach, keeps: r.keeps, memo: codeMemo(r.memo), last: r.last ? { at: r.last.at, ok: r.last.ok } : null, timeout: Math.min(r.timeout || TIMEOUT_MS, 30e3), filters: inputs });
      const out: LiveAnswer = { at, ok: x.ok, ms: x.ms, error: x.error ? x.error.split("\n")[0] : null, widgets: x.ok ? (x.widgets as { id: unknown; data: unknown }[]).map((w) => ({ id: w.id, data: w.data })) : null };
      if (!x.ok) log(`routine ${rid} (live): ${out.error}`);
      // A failed run keeps showing the last answer that worked, saying it failed.
      liveKept.set(key, x.ok || !kept ? out : { ...kept, at, error: out.error, failed: true });
      if (liveKept.size > 500) liveKept.delete(liveKept.keys().next().value);
      return liveKept.get(key);
    })().finally(() => liveRuns.delete(key));
    liveRuns.set(key, p);
    return p;
  }

  // A test: code that may not be saved yet, run once as its routine would (on `run`'s machine), without writing
  // anything.
  async function test({ rid, page, code, reach, keeps, timeout, run: on }: { rid?: string | null; page: string | null; code: string; reach: RoutineReach; keeps: string[]; timeout?: number; run?: (args: ExecArgs) => Promise<unknown> }): Promise<TestRun> {
    const r = rid ? state.routines[rid] : null;
    const x = await execute({ rid: rid || "new", page, code, reach, keeps, memo: codeMemo(r?.memo), last: r?.last ? { at: r.last.at, ok: r.last.ok } : null, timeout: timeout || r?.timeout, run: on || exec });
    const t: TestRun = { at: new Date().toISOString(), ok: x.ok, ms: x.ms, error: x.error || null, log: str(x.log, 8 * 1024), changes: x.ok ? x.changes : [], summary: x.summary || null, ask: x.ask || null, widgets: x.ok ? x.widgets : null };
    tested.set(hash(JSON.stringify([code, reachFrom(reach), keeps])), t);
    setTimeout(() => tested.delete(hash(JSON.stringify([code, reachFrom(reach), keeps]))), 600e3).unref();
    return t;
  }
  const testedAlready = (code: string, reach: unknown, keeps: string[]): TestRun | null => tested.get(hash(JSON.stringify([code, reachFrom(reach), keeps]))) || null;

  // Every 15 seconds: the routines that are due, a few at a time. A server that was down runs an overdue routine
  // once, not once for every run it missed.
  function tick(): void {
    // Unsent starts are durable. Once the dispatch is recorded no restart
    // can send a second command, even if the acknowledgement never arrives.
    const queued = new Set<string>();
    for (const x of state.routine_runs) {
      if (!x.pending || !x.queued) continue;
      const r = state.routines[x.routine];
      if (!r || !firesHere(r)) continue;
      const c = versionOf(state, r.id, x.v);
      const manual = x.why === "now" || x.why === "manual";
      const stale = r.archived || x.interrupted || !manual && !r.on || x.v !== r.live_v || x.generation !== r.generation ||
        !c?.flow || c.flow.machine !== x.queued || !c.ok || r.page && (!state.pages[r.page] || state.pages[r.page].archived);
      if (stale || manual && Date.now() - Date.parse(x.at) >= 3600e3) {
        const skipped = stale ? "Flow changed before the machine connected." : `${x.queued} stayed offline for an hour.`;
        commit({ t: "routine.run", rid: r.id, run: { id: x.id, v: x.v, why: x.why, at: x.at, ms: 0, ok: true, skipped } });
        continue;
      }
      if (!manual && x.why !== "watch") queued.add(r.id);
      if (running.size >= AT_ONCE || running.has(r.id) || asleep(r, c)) continue;
      commit({ t: "routine.dispatch", rid: r.id, id: x.id });
      if (!x.queued && x.pending) dispatch(r, c, x).catch((e) => log(`routine ${r.id}: ${e.message}`));
    }
    const due = Object.values(state.routines)
      .filter((r) => r.on && r.live_v && !running.has(r.id) && !queued.has(r.id) && firesHere(r) && (!r.page || (state.pages[r.page] && !state.pages[r.page].archived)) && (!r.thread || threadOf(r.thread)))
      .filter((r) => nextAt(r) != null && nextAt(r) <= Date.now())
      .sort((a, b) => nextAt(a) - nextAt(b));
    for (const r of due.slice(0, Math.max(0, AT_ONCE - running.size))) {
      const immediate = r.generation && r.refreshed < r.live_v && Date.parse(r.due) > Date.now();
      run(r.id, immediate ? "new version" : "schedule").catch((e) => log(`routine ${r.id}: ${e.message}`));
    }
  }
  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    running,
    scriptArgs,
    run,
    liveRun,
    busy,
    test,
    testedAlready,
    tick,
    start() {
      // A lost reply doesn't mean the work failed to start. Never redeliver that occurrence.
      if (!timer) for (const run of state.routine_runs) {
        const r = state.routines[run.routine];
        if (!run.pending || run.queued || !r || !firesHere(r) || running.has(r.id)) continue;
        commit({ t: "routine.run", rid: r.id, run: { ...run, pending: false, unknown: true, error: "Connection lost before the result arrived." } });
      }
      timer ||= setInterval(tick, Number(process.env.AGENTBOOK_ROUTINES_TICK_MS || 15e3));
      timer.unref?.();
      setTimeout(tick, 3e3).unref?.();
    },
    stop: () => clearInterval(timer),
  };
}
