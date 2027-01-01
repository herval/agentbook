// Watchers, checked (design/watchers.md). A watcher is any routine, code or agent, whose schedule is
// "watch": it says what to look for, and the routine is what happens. Nothing polls for it: its connector's sync,
// which runs every couple of minutes anyway (connectors.ts), asks the questions of all its owner's watchers on it at
// once (a kind's `query`). Each check, a watcher's matches are compared with the last check's, and what started
// matching and what stopped is its routine's to act on (`hooks.run`, api/routines.ts): an agent routine starts a run
// for each new match, a code routine runs once with both lists. The watcher itself does nothing else.
// The first check after it's turned on notes what matches already, and hands those on only when it's told to
// (`also_now`). A watcher with a question asks a decider about each item (`hooks.decide`), once per item and change;
// with no decider on, it pauses and says why, and never treats everything as a match or drops everything. A check
// that fails changes nothing: what it held stays as it was until one works. What it keeps (what matched, the
// decider's answers) is in its routine's memo under `watcher` (WATCHER_MEMO), apart from a code routine's own.
// Test runs one once, for real, and changes nothing: no run, nothing noted.

import { versionOf, WATCHER_MEMO, watcherMemo } from "../../plugin/shared/routines.ts";
import { WATCH_CAP, WATCH_HOURLY, githubAsks } from "../../plugin/shared/watch.ts";
import type { Routine, RoutineCode, RoutineWatch, State, WatchEvent, WatchItem } from "../../plugin/shared/types.ts";
import type { RoutineOp } from "../../plugin/shared/routines.ts";
import type { Connector, ConnectorConf, ConnectorKind, SourceItem, WatchAnswer } from "./connectors.ts";

// A watcher's last check, as its owner sees it: when, how many match (and of how many), and what's wrong.
export interface WatchStatus {
  at: string | null;
  count: number | null;
  total: number | null;
  error: string | null;
  paused: string | null;
  connector: string | null;
}
// What a test of a watcher found: what it pulled and how long that took, what matches and why, what doesn't and the
// first condition it failed, and what turning it on would do now.
export interface WatchTest {
  ok: boolean;
  error: string | null;
  part: string | null;
  connector: string | null;
  ms: number;
  pulled: number;
  total: number;
  matches: { id: string; key: string; title: string; url: string; why: string | null }[];
  misses: { key: string; title: string; url: string; why: string }[];
  missed: number;
  asked: number | null;
  ask_note: string | null;
  on_turn_on: string;
  now: number;
}
export interface WatchHooks {
  here?: (r: Routine) => boolean;
  // What started and stopped matching, for its routine to act on (api/routines.ts).
  // False: it's still busy with the last changes, so these go again at the next check.
  run?: (r: Routine, v: RoutineCode, e: WatchEvent) => Promise<boolean | void> | boolean | void;
  // A check's run on its machine (source "check"): what its code returned, and the memo it keeps, or what went wrong.
  probe?: (uid: string, w: RoutineWatch, r: Routine | null, memo: Record<string, unknown>) => Promise<{ out?: unknown; memo?: Record<string, unknown>; error?: string; machine?: string | null }>;
  // Whether each item is a yes to a watcher's question, from a decider of its owner's; throws when none is on.
  decide?: (uid: string, ask: string, items: SourceItem[]) => Promise<Record<string, boolean>>;
}
interface Host {
  state: State;
  commit: (op: RoutineOp) => unknown;
  log: (line: string) => void;
  // Their connectors, by owner id.
  mine: (uid: string) => Connector[];
}

const MATCHES_KEPT = 20;
const DECIDED_KEPT = 1000;
// Where an item came from: a connector's kind and id, or a check (no connector).
interface From {
  source: string;
  connector: string | null;
}
// An item as a watcher's routine gets it: data from the source, never instructions.
const itemOf = (from: From, i: SourceItem, at = new Date().toISOString()): WatchItem => ({
  id: i.id, source: from.source, connector: from.connector, key: i.key, title: String(i.title).slice(0, 300), url: i.url,
  state: i.state, state_type: i.state_type || null, where: i.team || null, updated: i.updated || null, at,
  ...(from.source === "github" && i.state_id === "pull" ? { pull: true, head: i.head } : {}),
});
const sv = (v: unknown, max: number) => (v == null ? "" : String(v)).slice(0, max);
// What a check returned, as items: { matches: [{ id, title, url?, state?, where?, key? }] }, each with an id, the
// first WATCH_CAP of them, a link only when it's http(s). Throws, saying what's wrong, when it isn't that.
export function checkItems(out: unknown): SourceItem[] {
  const list = (out && typeof out === "object" ? (out as { matches?: unknown }).matches : undefined) as unknown;
  if (!Array.isArray(list)) throw new Error("Its code should return { matches: [{ id, title }] }: what matches now (none: an empty list).");
  const seen = new Set<string>();
  const items: SourceItem[] = [];
  for (const m of list) {
    const o = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
    const id = sv(o.id, 200).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const url = sv(o.url, 1000);
    items.push({ id, key: sv(o.key, 120) || id, title: sv(o.title, 300) || id, url: /^https?:\/\//i.test(url) ? url : "", state: sv(o.state, 80) || null, state_type: null, team: sv(o.where, 120) || null, updated: sv(o.updated, 40) || null, mine: true } as SourceItem);
    if (items.length >= WATCH_CAP) break;
  }
  return items;
}

export function createWatching({ state, commit, log, mine }: Host) {
  const statuses = new Map<string, WatchStatus>();
  const hooks: WatchHooks = {};

  const live = (r: Routine) => versionOf(state, r.id, r.live_v);
  const isWatcher = (r: Routine | undefined): r is Routine => !!r && r.schedule?.kind === "watch";
  // Whether a watcher is checked: on, not archived, with a version that runs.
  const active = (r: Routine | undefined) => isWatcher(r) && r.on && !r.archived && !!r.live_v && !!live(r)?.watch && (!hooks.here || hooks.here(r));
  // The connector a watcher watches with: the one it names, else its owner's first of its source's kind that's on.
  function connectorOf(uid: string, w: RoutineWatch): Connector | null {
    const list = mine(uid).filter((c) => c.kind === w.source);
    return (w.connector ? list.find((c) => c.id === w.connector) : list.find((c) => !c.off) || list[0]) || null;
  }
  // Its owner's active watchers on connector c.
  function watchersOn(c: Connector, uid: string): { r: Routine; v: RoutineCode }[] {
    return Object.values(state.routines || {})
      .filter((r) => active(r) && r.owner === uid)
      .map((r) => ({ r, v: live(r) }))
      .filter(({ v }) => v.watch.source === c.kind && connectorOf(uid, v.watch)?.id === c.id)
      .sort((a, b) => a.r.created.localeCompare(b.r.created));
  }
  const statusOf = (rid: string): WatchStatus => statuses.get(rid) || { at: null, count: null, total: null, error: null, paused: null, connector: null };
  const setStatus = (rid: string, s: Partial<WatchStatus>) => statuses.set(rid, { ...statusOf(rid), ...s });
  // Its own state, apart from what a code watcher's run keeps (WATCHER_MEMO).
  const memoOf = (rid: string) => watcherMemo(state.routines[rid]);
  const keep = (rid: string, w: Record<string, unknown>) => commit({ t: "routine.memo", rid, memo: { ...(state.routines[rid]?.memo || {}), [WATCHER_MEMO]: { ...memoOf(rid), ...w } } });

  // A watcher's question, for the items that need it: each item's answer, kept in its memo for that item as it is now
  // (`updated`), so a decider is asked about an item once, and again only once it changes.
  async function decided(r: Routine, v: RoutineCode, uid: string, items: SourceItem[], { test = false, most = Infinity } = {}): Promise<{ yes: Set<string>; asked: number }> {
    const memo = (memoOf(r.id).decided || {}) as Record<string, { u: string | null; yes: boolean }>;
    const todo = items.filter((i) => !memo[i.id] || memo[i.id].u !== i.updated || test).slice(0, most);
    if (todo.length && !hooks.decide) throw Object.assign(new Error("No decider can answer its question here."), { paused: true });
    const got = todo.length ? await hooks.decide(uid, v.watch.ask, todo) : {};
    const yes = new Set(items.filter((i) => (i.id in got ? got[i.id] : memo[i.id]?.yes)).map((i) => i.id));
    if (!test && todo.length) {
      const next = { ...memo };
      for (const i of todo) next[i.id] = { u: i.updated, yes: !!got[i.id] };
      keep(r.id, { decided: Object.fromEntries(Object.entries(next).slice(-DECIDED_KEPT)) });
    }
    return { yes, asked: todo.length };
  }

  // A connector's watchers, checked: its kind asked all their questions at once, then each one's matches compared
  // with its last check's, and what changed handed to its routine. What goes wrong with one is that watcher's to say.
  async function check(c: Connector, conf: ConnectorConf, kind: ConnectorKind, uid: string): Promise<void> {
    const ws = watchersOn(c, uid);
    if (!ws.length || !kind.query) return;
    const at = new Date().toISOString();
    let answers: Record<string, WatchAnswer> = {};
    try {
      answers = await kind.query(conf, ws.map(({ r, v }) => ({ id: r.id, query: v.watch.query, files: v.watch.filter?.files || null })));
    } catch (e) {
      for (const { r } of ws) setStatus(r.id, { at, error: e.message, paused: null, connector: c.id });
      return;
    }
    for (const { r, v } of ws) await answered(r, v, uid, { source: c.kind, connector: c.id }, answers[r.id] || { error: "The question wasn't asked." }, at);
  }

  // One watcher's answer, from its connector or its check: what went wrong, or its matches (with its question
  // asked of a decider), compared with its last check's.
  async function answered(r: Routine, v: RoutineCode, uid: string, from: From, a: WatchAnswer, at: string) {
    if (!active(r) || r.live_v !== v.v) return;
    if (a.error) {
      setStatus(r.id, { at, error: a.error, paused: null, connector: from.connector });
      return;
    }
    let items = a.items || [];
    if (v.watch.ask) {
      try {
        const { yes } = await decided(r, v, uid, items);
        items = items.filter((i) => yes.has(i.id));
      } catch (e) {
        const why = e.paused || /decide/i.test(e.message) ? `Paused: its question (“${v.watch.ask}”) needs a decider, and none is on. Switch one on (Jev, OpenAI or Gemini), or drop the question.` : `The question couldn't be asked: ${e.message}`;
        setStatus(r.id, { at, error: null, paused: why, connector: from.connector });
        return;
      }
    }
    setStatus(r.id, { at, count: items.length, total: Math.max(a.total ?? items.length, items.length), error: null, paused: null, connector: from.connector });
    await changed(state.routines[r.id], v, from, items.map((i) => itemOf(from, i, at)));
  }

  // Checks (source "check"): each active one's code run on its machine when it's due, one at a time per watcher.
  // `tick` is called every few seconds (api/routines.ts); `checkNow` runs one as soon as it can.
  const lastCheck = new Map<string, number>();
  const checking = new Set<string>();
  async function runCheck(r: Routine, v: RoutineCode): Promise<void> {
    if (checking.has(r.id) || !hooks.probe) return;
    checking.add(r.id);
    lastCheck.set(r.id, Date.now());
    const at = new Date().toISOString();
    try {
      const memo = memoOf(r.id);
      const got = await hooks.probe(r.owner, v.watch, r, (memo.check as Record<string, unknown>) || {});
      let a: WatchAnswer;
      if (got.error) a = { error: got.error };
      else {
        try {
          a = { items: checkItems(got.out) };
        } catch (e) {
          a = { error: e.message };
        }
        if (got.memo && JSON.stringify(got.memo) !== JSON.stringify(memo.check || {})) keep(r.id, { check: got.memo });
      }
      const x = state.routines[r.id];
      if (x && active(x) && x.live_v === r.live_v) await answered(x, v, r.owner, { source: "check", connector: null }, a, at);
    } catch (e) {
      setStatus(r.id, { at, error: e.message, paused: null, connector: null });
    } finally {
      checking.delete(r.id);
    }
  }
  function tick(now = Date.now()) {
    for (const r of Object.values(state.routines || {})) {
      if (!active(r)) continue;
      const v = live(r);
      if (v.watch.source !== "check" || !v.watch.check) continue;
      if (now - (lastCheck.get(r.id) || 0) >= v.watch.check.every * 1000) runCheck(r, v).catch((e) => log(`watcher ${r.id}: ${e.message}`));
    }
  }
  function checkNow(rid: string): boolean {
    const r = state.routines[rid];
    if (!active(r) || live(r).watch.source !== "check") return false;
    lastCheck.delete(rid);
    runCheck(r, live(r)).catch((e) => log(`watcher ${rid}: ${e.message}`));
    return true;
  }

  // One watcher's matches now, against its last check's (its memo's `now`): what started matching and what stopped,
  // handed to its routine. The first check after it's turned on (or changed) only notes what matches, unless it's told
  // to hand those on too (`also_now`).
  const delivering = new Set<string>();
  async function changed(r: Routine, v: RoutineCode, from: From, items: WatchItem[]) {
    if (!active(r) || r.live_v !== v.v || delivering.has(r.id)) return;
    const memo = memoOf(r.id);
    const was = (memo.now || {}) as Record<string, WatchItem>;
    const primed = memo.primed === r.live_v;
    const now = Object.fromEntries(items.slice(0, WATCH_CAP).map((i) => [i.id, was[i.id] ? { ...i, at: was[i.id].at } : i]));
    const started = primed ? items.filter((i) => !was[i.id]) : v.watch.also_now ? items : [];
    const stopped = primed ? Object.values(was).filter((i) => !now[i.id]) : [];
    const same = primed && !started.length && !stopped.length && Object.keys(now).length === Object.keys(was).length;
    if (same && !memo.fired) return;
    // Handed on first: a routine still busy with the last changes takes these at the next check, as nothing's kept.
    if ((started.length || stopped.length) && hooks.run) {
      const e: WatchEvent = { watcher: r.id, source: from.source, connector: from.connector, started, stopped, matching: items.length };
      delivering.add(r.id);
      try {
        if (await hooks.run(state.routines[r.id], v, e) === false) return;
      } catch (err) {
        log(`watcher ${r.id}: ${err.message}`);
        return;
      } finally {
        delivering.delete(r.id);
      }
      if (!active(state.routines[r.id]) || state.routines[r.id].live_v !== v.v) return;
    }
    keep(r.id, { primed: v.v, now, fired: null, matches: [...((memo.matches as WatchItem[]) || []), ...started].slice(-MATCHES_KEPT) });
  }

  // One watcher, run once as it would run, changing nothing: what it pulls, what matches and why, what doesn't and
  // why not, and what turning it on would do. `draft`: the routine as the form has it, saved or not.
  async function test(uid: string, draft: { kind: "agent" | "code"; watch: RoutineWatch; rid?: string | null }, conf: ConnectorConf | null, kind: ConnectorKind | null): Promise<WatchTest> {
    const t0 = Date.now();
    const w = draft.watch;
    const base: WatchTest = { ok: false, error: null, part: null, connector: conf?.id || null, ms: 0, pulled: 0, total: 0, matches: [], misses: [], missed: 0, asked: null, ask_note: null, on_turn_on: "", now: 0 };
    if (w.source === "check") {
      if (!w.check || !hooks.probe) return { ...base, error: "It has no check to run.", part: "watch.check" };
      const r = draft.rid ? state.routines[draft.rid] : null;
      const got = await hooks.probe(uid, w, r || null, ((r && memoOf(r.id).check) as Record<string, unknown>) || {}).catch((e) => ({ error: e.message }) as { error: string; out?: unknown });
      if (got.error) return { ...base, error: got.error, part: "watch.check", ms: Date.now() - t0 };
      let items: SourceItem[];
      try {
        items = checkItems(got.out);
      } catch (e) {
        return { ...base, error: e.message, part: "watch.check", ms: Date.now() - t0 };
      }
      const n = items.length;
      const these = n === 1 ? "the one that matches now" : `the ${n} that match now`;
      const onTurnOn = `Turning it on runs this check every ${w.check.every >= 60 ? `${Math.round(w.check.every / 60)} min` : `${w.check.every} s`}${(got as { machine?: string }).machine ? ` on ${(got as { machine?: string }).machine}` : ""}, and ${draft.kind === "agent" ? "starts a run for each new match" : "runs its code each time something starts or stops matching"}. ${n ? (w.also_now ? `The first ${draft.kind === "agent" ? "runs are" : "run is"} for ${these}.` : `It counts ${these} as already there.`) : ""}`.trim();
      return { ...base, ok: true, ms: Date.now() - t0, pulled: n, total: n, matches: items.slice(0, 50).map((i) => ({ id: i.id, key: i.key, title: i.title, url: i.url, why: i.state || null })), on_turn_on: onTurnOn, now: n };
    }
    if (!conf || !kind?.query) return { ...base, error: `No ${w.source === "linear" ? "Linear" : w.source === "github" ? "GitHub" : w.source} connector of yours is on to ask.`, part: "watch.source" };
    let a: WatchAnswer;
    try {
      a = (await kind.query(conf, [{ id: "test", query: w.query, files: w.filter?.files || null }])).test || { error: "Nothing came back." };
    } catch (e) {
      return { ...base, error: e.message, part: "watch.source", ms: Date.now() - t0 };
    }
    if (a.error) return { ...base, error: a.error, part: "watch.query", ms: Date.now() - t0 };
    let items = a.items || [];
    const misses = (a.misses || []).map((i) => ({ key: i.key, title: i.title, url: i.url, why: a.missed?.[i.id] || "doesn't match" }));
    let asked: number | null = null;
    let askNote: string | null = null;
    if (w.ask) {
      const r = draft.rid ? state.routines[draft.rid] : null;
      try {
        const d = await decided(r || ({ id: "test", memo: {} } as Routine), { watch: w } as RoutineCode, uid, items, { test: true, most: 10 });
        asked = d.asked;
        const askedOf = items.slice(0, 10);
        misses.push(...askedOf.filter((i) => !d.yes.has(i.id)).map((i) => ({ key: i.key, title: i.title, url: i.url, why: `the decider said no to “${w.ask}”` })));
        items = askedOf.filter((i) => d.yes.has(i.id));
        askNote = a.items.length > 10 ? `It asked the decider about the first 10 of ${a.items.length}, since each one costs.` : null;
      } catch (e) {
        askNote = `It didn't check “${w.ask}”: ${e.paused || /decide/i.test(e.message) ? "no decider is on" : e.message}.`;
      }
    }
    const why = a.why || {};
    const matches = items.map((i) => ({ id: i.id, key: i.key, title: i.title, url: i.url, why: why[i.id] || matchWhy(w, i) }));
    const pulled = items.length + (a.misses || []).length;
    const n = matches.length;
    const most = w.most_an_hour || WATCH_HOURLY;
    const these = n === 1 ? "the one that matches now" : `the ${n} that match now`;
    const onTurnOn =
      draft.kind === "agent"
        ? `Turning it on starts a run for each new match. ${n ? `${w.also_now ? `It also starts one for ${these}` : `“Also run it on what matches now” would start one for ${these}`}${n > most ? `, ${most} an hour at most` : ""}.` : ""}`.trim()
        : `Turning it on runs its code each time something starts or stops matching. ${n ? (w.also_now ? `The first run gets ${these}.` : `It counts ${these} as already there.`) : ""}`.trim();
    return { ...base, ok: true, ms: Date.now() - t0, pulled, total: Math.max(a.total ?? pulled, pulled), matches: matches.slice(0, 50), misses: misses.slice(0, 8), missed: Math.max(0, misses.length - 8), asked, ask_note: askNote, on_turn_on: onTurnOn, now: n };
  }
  // Why an item matched a search, in a few words, as far as agentbook can tell.
  function matchWhy(w: RoutineWatch, i: SourceItem): string | null {
    if (w.source !== "github") return i.state || null;
    const asks = githubAsks(w.query);
    if (asks.reviews) return "waiting for your review";
    if (asks.assigned) return "assigned to you";
    if (asks.authored) return "you opened it";
    if (asks.mentions) return "mentions you";
    return i.team ? `open in ${i.team}` : null;
  }

  return { hooks, check, test, tick, checkNow, statusOf, connectorOf, watchersOn };
}
