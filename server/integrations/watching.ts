// Watchers, checked (design/tasks-from-watchers.md). A watcher is a routine whose schedule is "watch": nothing polls
// for it. Its connector's sync, which runs every couple of minutes anyway (connectors.ts), asks the questions of all
// its owner's watchers on it at once (a kind's `query`), and then:
// - a Tasks watcher ("tasks") keeps what matches on its owner's Tasks, while it matches. One task per item, whatever
//   matched it: the task notes which watchers hold it (`source.watchers`), and it leaves, ticked with why, only once
//   none of them does. A watcher that's off, or gone, lets go of its tasks the same way;
// - an agent watcher starts a run for each new match (`hooks.run`, api/routines.ts), at most so many an hour. The
//   first check after it's turned on notes what matches already as seen, unless it's told to run on those too.
// A watcher with a question asks a decider about each item (`hooks.decide`), once per item and change; with no decider
// on, it pauses and says why, and never treats everything as a match or drops everything.
// Test runs one once, for real, and changes nothing: no task, no run, nothing marked seen.

import { titled } from "../../plugin/shared/text.ts";
import { versionOf } from "../../plugin/shared/routines.ts";
import { WATCH_CAP, WATCH_HOURLY, githubAsks } from "../../plugin/shared/watch.ts";
import type { Routine, RoutineCode, RoutineWatch, State, TaskSource, WatchItem } from "../../plugin/shared/types.ts";
import type { RoutineOp } from "../../plugin/shared/routines.ts";
import type { TaskOp } from "../../plugin/shared/ops.ts";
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
  matches: { id: string; key: string; title: string; url: string; why: string | null; on_tasks?: boolean }[];
  misses: { key: string; title: string; url: string; why: string }[];
  missed: number;
  asked: number | null;
  ask_note: string | null;
  on_turn_on: string;
  now: number;
}
export interface WatchHooks {
  // An agent watcher's new matches: a run for each, at most so many an hour (api/routines.ts).
  run?: (r: Routine, v: RoutineCode, items: WatchItem[]) => Promise<void> | void;
  // Whether each item is a yes to a watcher's question, from a decider of its owner's; throws when none is on.
  decide?: (uid: string, ask: string, items: SourceItem[]) => Promise<Record<string, boolean>>;
}
interface Host {
  state: State;
  commit: (op: TaskOp | RoutineOp) => unknown;
  log: (line: string) => void;
  workspaceOf: (owner: string, ref: string | null) => string | null;
  issueTaskId: (owner: string, kind: string, issue: string) => string;
  // Their connectors, by owner id.
  mine: (uid: string) => Connector[];
}

const SEEN_KEPT = 2000;
const MATCHES_KEPT = 20;
const DECIDED_KEPT = 1000;
const FIELDS = ["connector", "key", "url", "title", "state", "state_type", "state_id", "team"] as const;
const src = (c: Connector, i: SourceItem) => ({ connector: c.id, kind: c.kind, id: i.id, key: i.key, url: i.url, title: i.title, state: i.state, state_type: i.state_type, state_id: i.state_id, team: i.team, updated: i.updated });
const isOpen = (i: SourceItem | undefined) => !!i && i.state_type !== "completed" && i.state_type !== "canceled";
const itemOf = (i: SourceItem): WatchItem => ({ id: i.id, key: i.key, title: String(i.title).slice(0, 300), url: i.url, state: i.state, at: new Date().toISOString() });
const sameList = (a: string[] | undefined, b: string[]) => (a || []).length === b.length && b.every((x) => (a || []).includes(x));

export function createWatching({ state, commit, log, workspaceOf, issueTaskId, mine }: Host) {
  const statuses = new Map<string, WatchStatus>();
  // Why the next check lets go of a watcher's items, said by what changed it (a connector's switch, a workspace's
  // sync): for all of them, or only one repo's.
  const pending = new Map<string, { why: string; repo?: string }[]>();
  const hooks: WatchHooks = {};

  const live = (r: Routine) => versionOf(state, r.id, r.live_v);
  const isWatcher = (r: Routine | undefined): r is Routine => !!r && r.schedule?.kind === "watch";
  // Whether a watcher is checked: on, not archived, with a version that runs.
  const active = (r: Routine | undefined) => isWatcher(r) && r.on && !r.archived && !!r.live_v && !!live(r)?.watch;
  // The connector a watcher watches with: the one it names, else its owner's first of its source's kind that's on.
  function connectorOf(uid: string, w: RoutineWatch): Connector | null {
    const list = mine(uid).filter((c) => c.kind === w.source);
    return (w.connector ? list.find((c) => c.id === w.connector) : list.find((c) => !c.off) || list[0]) || null;
  }
  // Its owner's active watchers on connector c.
  function watchersOn(c: Connector, uid: string): { r: Routine; v: RoutineCode }[] {
    return Object.values(state.routines)
      .filter((r) => active(r) && r.owner === uid)
      .map((r) => ({ r, v: live(r) }))
      .filter(({ v }) => v.watch.source === c.kind && connectorOf(uid, v.watch)?.id === c.id)
      .sort((a, b) => a.r.created.localeCompare(b.r.created));
  }
  const statusOf = (rid: string): WatchStatus => statuses.get(rid) || { at: null, count: null, total: null, error: null, paused: null, connector: null };
  const setStatus = (rid: string, s: Partial<WatchStatus>) => statuses.set(rid, { ...statusOf(rid), ...s });

  // A watcher's question, for the items that need it: each item's answer, kept in its memo for that item as it is now
  // (`updated`), so a decider is asked about an item once, and again only once it changes.
  async function decided(r: Routine, v: RoutineCode, uid: string, items: SourceItem[], { test = false, most = Infinity } = {}): Promise<{ yes: Set<string>; asked: number }> {
    const memo = (r.memo?.decided || {}) as Record<string, { u: string | null; yes: boolean }>;
    const todo = items.filter((i) => !memo[i.id] || memo[i.id].u !== i.updated || test).slice(0, most);
    if (todo.length && !hooks.decide) throw Object.assign(new Error("No decider can answer its question here."), { paused: true });
    const got = todo.length ? await hooks.decide(uid, v.watch.ask, todo) : {};
    const yes = new Set(items.filter((i) => (i.id in got ? got[i.id] : memo[i.id]?.yes)).map((i) => i.id));
    if (!test && todo.length) {
      const next = { ...memo };
      for (const i of todo) next[i.id] = { u: i.updated, yes: !!got[i.id] };
      const keep = Object.fromEntries(Object.entries(next).slice(-DECIDED_KEPT));
      commit({ t: "routine.memo", rid: r.id, memo: { ...(state.routines[r.id]?.memo || {}), decided: keep } });
    }
    return { yes, asked: todo.length };
  }

  // A connector's watchers, checked: its kind asked all their questions at once, then each does its Then. The number
  // of items on Tasks from it, or null when none of its watchers puts anything there.
  async function check(c: Connector, conf: ConnectorConf, kind: ConnectorKind, uid: string): Promise<number | null> {
    const ws = watchersOn(c, uid);
    const at = new Date().toISOString();
    let answers: Record<string, WatchAnswer> = {};
    try {
      if (ws.length && kind.query) answers = await kind.query(conf, ws.map(({ r, v }) => ({ id: r.id, query: v.watch.query, files: v.watch.filter?.files || null })));
    } catch (e) {
      // The source out of reach: each watcher says so, and keeps what it holds (the connector says so too).
      for (const { r } of ws) setStatus(r.id, { at, error: e.message, paused: null, connector: c.id });
      throw e;
    }
    const results: { r: Routine; v: RoutineCode; items: SourceItem[] | null }[] = [];
    for (const { r, v } of ws) {
      const a = answers[r.id] || { error: "Its question wasn't asked." };
      if (a.error) {
        setStatus(r.id, { at, error: a.error, paused: null, connector: c.id });
        results.push({ r, v, items: null });
        continue;
      }
      let items = a.items || [];
      if (v.watch.ask) {
        try {
          const { yes } = await decided(r, v, uid, items);
          items = items.filter((i) => yes.has(i.id));
        } catch (e) {
          const why = e.paused || /decide/i.test(e.message) ? `Paused: its question (“${v.watch.ask}”) needs a decider, and none is on. Switch one on (Jev, OpenAI or Gemini), or drop the question.` : `Its question couldn't be asked: ${e.message}`;
          setStatus(r.id, { at, error: null, paused: why, connector: c.id });
          results.push({ r, v, items: null });
          continue;
        }
      }
      setStatus(r.id, { at, count: items.length, total: Math.max(a.total ?? items.length, items.length), error: null, paused: null, connector: c.id });
      results.push({ r, v, items });
    }
    for (const x of results) if (x.r.kind === "agent" && x.items) await fresh(x.r, x.v, x.items);
    const tasky = results.filter((x) => x.r.kind === "tasks");
    const n = await syncTasks(c, conf, kind, uid, tasky);
    return tasky.length || n ? n : null;
  }

  // An agent watcher's matches: the ones it hasn't seen start runs. The first check after it's turned on notes what
  // matches as seen, and runs on those too only when it's told to (`also_now`).
  async function fresh(r: Routine, v: RoutineCode, items: SourceItem[]) {
    const memo = r.memo || {};
    const seen = new Set<string>((memo.seen as string[]) || []);
    const primed = memo.primed === r.live_v;
    const unseen = items.filter((i) => !seen.has(i.id));
    if (primed && !unseen.length) return;
    const newOnes = primed || v.watch.also_now ? unseen : [];
    for (const i of items) seen.add(i.id);
    const matches = [...((memo.matches as WatchItem[]) || []), ...newOnes.map(itemOf)].slice(-MATCHES_KEPT);
    commit({ t: "routine.memo", rid: r.id, memo: { ...memo, primed: r.live_v, seen: [...seen].slice(-SEEN_KEPT), matches } });
    if (newOnes.length && hooks.run) await Promise.resolve(hooks.run(state.routines[r.id], v, newOnes.map(itemOf))).catch((e) => log(`watcher ${r.id}: ${e.message}`));
  }

  // Tasks, kept in step with a connector's Tasks watchers (what connectors.ts's syncTasks did, per watcher): new items
  // on top of the list, in the order their watchers found them; renames and reopens followed; an item that no watcher
  // holds any more ticked with why. A watcher whose check failed keeps what it held as it was.
  async function syncTasks(c: Connector, conf: ConnectorConf, kind: ConnectorKind, owner: string, results: { r: Routine; v: RoutineCode; items: SourceItem[] | null }[]): Promise<number> {
    const checked = new Set(results.filter((x) => x.items).map((x) => x.r.id));
    const stuck = new Set(results.filter((x) => !x.items).map((x) => x.r.id));
    const found = new Map<string, { item: SourceItem; by: string[]; r: Routine; v: RoutineCode }>();
    for (const x of results) {
      if (!x.items) continue;
      for (const i of x.items.slice(0, WATCH_CAP)) {
        const f = found.get(i.id);
        if (f) f.by.push(x.r.id);
        else found.set(i.id, { item: i, by: [x.r.id], r: x.r, v: x.v });
      }
    }
    const sourced = Object.values(state.tasks).filter((t) => t.owner === owner && t.source?.kind === c.kind);
    const byIssue = new Map(sourced.map((t) => [t.source.id, t]));
    const fresh = [...found.values()].filter((f) => !byIssue.has(f.item.id));
    if (fresh.length) {
      const open = Object.values(state.tasks).filter((t) => t.owner === owner && !t.done && !t.removed);
      const top = open.length ? Math.min(...open.map((t) => t.rank)) : 0;
      fresh.forEach((f, n) => {
        const { text, note } = titled(f.item.title);
        const then = f.v.tasks || { workspace: null, agent: null, close: false };
        const repoWs = then.workspace === "repo" ? (c.kind === "github" && f.item.team ? workspaceOf(owner, `github.com/${f.item.team}`) : null) : null;
        const workspace = then.workspace === "repo" ? repoWs || (then.fallback ? workspaceOf(owner, then.fallback) : null) : then.workspace ? workspaceOf(owner, then.workspace) : null;
        commit({ t: "task.add", tid: issueTaskId(owner, c.kind, f.item.id), owner, text, note: note || undefined, workspace, agent: then.agent, rank: top - fresh.length + n, source: { ...src(c, f.item), watchers: f.by } as TaskSource });
      });
    }
    for (const f of found.values()) {
      const t = byIssue.get(f.item.id);
      if (!t || t.removed) continue;
      const i = f.item;
      const s = src(c, i);
      // The watchers that hold it: the ones that match it now, and the ones whose check failed that held it.
      const by = [...f.by, ...(t.source.watchers || []).filter((w) => stuck.has(w) && !f.by.includes(w))];
      const reopen = t.done && (t.done_by === "sync" || (t.source.closed && String(i.updated) > t.done_at));
      const was = titled(t.source.title);
      const now = i.title !== t.source.title && t.text === was.text ? titled(i.title) : null;
      const note = now && (t.note || "") === was.note && now.note !== was.note ? now.note : undefined;
      if (!reopen && !now && !t.source.gone && sameList(t.source.watchers, by) && FIELDS.every((k) => t.source[k] === s[k])) continue;
      commit({ t: "task.sync", tid: t.id, text: now?.text, ...(note !== undefined ? { note } : {}), source: { ...s, watchers: by, gone: null, ...(reopen ? { closed: null, was: null } : {}) }, ...(reopen ? { done: false } : {}) });
    }
    // What's left: on Tasks from this connector, matched by none of its watchers now. A watcher whose check failed
    // keeps its own; one that's off or gone lets go; one from before watchers (no `watchers`) goes once every
    // watcher here was checked.
    const left = sourced.filter((t) => t.source.connector === c.id && !found.has(t.source.id));
    const going: typeof left = [];
    for (const t of left) {
      const holders = t.source.watchers;
      if (!holders) {
        if (!stuck.size && checked.size) going.push(t);
        continue;
      }
      const keep = holders.filter((w) => stuck.has(w));
      if (keep.length) {
        if (!sameList(holders, keep)) commit({ t: "task.sync", tid: t.id, source: { watchers: keep } });
        continue;
      }
      going.push(t);
    }
    // Deleted here, and matched by nothing now: forgotten, so it comes back if it matches again.
    for (const t of going.filter((t) => t.removed)) commit({ t: "task.remove", tid: t.id, forget: true });
    const open = going.filter((t) => !t.removed && !t.done);
    if (open.length && kind.lookup) {
      const looked = new Map((await kind.lookup(conf, open.map((t) => t.source.id))).map((i) => [i.id, i]));
      for (const t of open) {
        const i = looked.get(t.source.id);
        const held = t.source.watchers?.length ? t.source.watchers : [...checked].slice(0, 1);
        // Its watchers stay noted, done: whether unticking it reopens the issue there is theirs to say.
        commit({ t: "task.sync", tid: t.id, done: true, source: { ...(i ? src(c, i) : {}), gone: goneWhy(kind, i, held) } });
      }
    }
    for (const rid of checked) pending.delete(rid);
    for (const t of going) for (const rid of t.source.watchers || []) if (!checked.has(rid)) pending.delete(rid);
    return found.size;
  }

  // Why an item left: closed or merged there first; then what changed its watcher said (turned off, a repo left
  // out); then what the kind can tell from the watcher's question.
  function goneWhy(kind: ConnectorKind, i: SourceItem | undefined, held: string[]): string {
    const rs = held.map((rid) => state.routines[rid]).filter(Boolean);
    if (!isOpen(i) && i) return kind.watchGone ? kind.watchGone(i, { name: "", query: "" }) : `${i.state}`;
    for (const r of rs) {
      const p = (pending.get(r.id) || []).find((x) => !x.repo || x.repo.toLowerCase() === String(i?.team || "").toLowerCase());
      if (p) return p.why;
    }
    const off = rs.find((r) => !active(r));
    if (off && i) return off.archived ? "Its watcher was removed" : "Its watcher was turned off";
    const r = rs[0];
    const v = r && live(r);
    if (kind.watchGone) return kind.watchGone(i, { name: r?.name || "its watcher", query: v?.watch?.query || "" });
    return i ? `${i.state}` : "Gone";
  }

  // One watcher, run once as it would run, changing nothing: what it pulls, what matches and why, what doesn't and
  // why not, and what turning it on would do. `draft`: the routine as the form has it, saved or not.
  async function test(uid: string, draft: { kind: "agent" | "tasks"; watch: RoutineWatch; rid?: string | null }, conf: ConnectorConf | null, kind: ConnectorKind | null): Promise<WatchTest> {
    const t0 = Date.now();
    const w = draft.watch;
    const base: WatchTest = { ok: false, error: null, part: null, connector: conf?.id || null, ms: 0, pulled: 0, total: 0, matches: [], misses: [], missed: 0, asked: null, ask_note: null, on_turn_on: "", now: 0 };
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
    const onTasks = new Set(Object.values(state.tasks).filter((t) => t.owner === uid && !t.done && !t.removed && t.source?.kind === w.source).map((t) => t.source.id));
    const matches = items.map((i) => ({ id: i.id, key: i.key, title: i.title, url: i.url, why: why[i.id] || matchWhy(w, i), ...(onTasks.has(i.id) ? { on_tasks: true } : {}) }));
    const pulled = items.length + (a.misses || []).length;
    const n = matches.length;
    const onTurnOn =
      draft.kind === "tasks"
        ? n
          ? `Turning it on puts ${n === 1 ? "this one" : `these ${n}`} on Tasks${matches.filter((m) => m.on_tasks).length ? ` (${matches.filter((m) => m.on_tasks).length} already there)` : ""}, and each leaves when it stops matching.`
          : "Turning it on puts nothing on Tasks yet: what matches later goes there."
        : `Turning it on runs it only on what shows up after. ${n ? `“Also run it on the ${n === 1 ? "one" : n} that match${n === 1 ? "es" : ""} now” would start ${n} ${n === 1 ? "run" : "runs"}${n > (w.most_an_hour || WATCH_HOURLY) ? `, ${w.most_an_hour || WATCH_HOURLY} an hour at most` : ""}.` : ""}`.trim();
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

  return {
    hooks,
    check,
    test,
    statusOf,
    connectorOf,
    watchersOn,
    // What changed a watcher says why its items leave at its next check: all of them, or one repo's.
    letGo(rid: string, why: string, repo?: string) {
      pending.set(rid, [...(pending.get(rid) || []).filter((p) => p.repo !== repo), { why, ...(repo ? { repo } : {}) }]);
    },
    // A watcher's tasks, by whether it holds them: how many are on Tasks from it now.
    held: (rid: string) => Object.values(state.tasks).filter((t) => !t.removed && !t.done && t.source?.watchers?.includes(rid)).length,
  };
}
