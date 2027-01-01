// Records travel page to page (design/hubs-and-spokes.md): the pages (dashboards too), notes, groups, routines, tasks,
// workspaces, pipelines, and posts on the feed with the keys that post them, on this page go to the pages of your other machines, as threads do. Each record belongs to one machine
// (core/machines.ts), and goes to every hub's page, and to its own machine's page when that's another one: a spoke's
// page gets its own records and no other machine's, and a hub's gets them all.
//
// - What goes is the record as it is now, whole, with its latest rows (versions, code, runs, a group's notes, files
//   and events): RECENT_ROWS of each, which the other page keeps with its own (record.put).
// - Which go: the ones this page's log (store.since) says changed since that page last took what this one sent
//   (its cursor, kept in the store's settings). With no cursor yet, or the log cut back past it, every record that
//   page should have. A record that came from that page isn't sent back to it.
// - Which kinds a page takes: each page says, as it sends records and as it answers them (an older one doesn't, and
//   takes the five before workspaces). One that says it takes a kind its cursor didn't cover (it got newer code)
//   starts over: it gets every record it should have, once.
// - Two pages changing one record: the later change wins (each record's `changed`); versions are kept from both. A note
//   is put together instead, both changes in it (plugin/shared/notes-hubs.ts): each page does it as the other's copy
//   arrives, and what comes out goes on to the rest.
// - An id that's another machine's record on the page it reaches (two pages that each named a page "notes" before
//   they shared any): kept both, the one that came under a new id, which it's known by there from then on (`alias`).
// - Over the iroh link the machines already have (server/mesh.ts), page to page: no token, as the connection is the
//   other machine. Only a hub's page sends what isn't its own machine's, and a page takes only that from a hub.
// - A routine fires on one page of all those that keep it (core/machines.ts, firesHere).
// - What you set on a thread or an agent (archived, hidden; an agent's name, picture and bio) goes as a record of its
//   own, one per thread or agent, whose marks merge by when each was set (plugin/shared/marks.ts, api/marks.ts). A
//   picture goes by its hash: a page without its bytes asks another page of yours for them.
// - Deleted: pages, notes, groups, routines, your own threads and subthreads are archived (or marked gone), which
//   travels as any change does. A task, a workspace or a pipeline deleted for good goes as `gone`, with when, and each
//   page deletes its copy unless it changed it later.
// - A group goes with the threads in it (`posts`), which the page it reaches keeps as its own (group_posts): a thread
//   that joins or leaves changes its group. A page that doesn't say it takes them (older code) gets them, and keeps
//   them on the group, where nothing reads them; what it sends back of them isn't taken.
// - Ids: what a record names on a machine (a thread, an agent, a launch) has an id of each page's own (a second
//   machine's "claude" is "beta~claude" on one page, "claude" on another). Each goes with its machine and its id
//   there (`refs`), and the page it reaches names it by its own: in the record (a page's contributors and who wrote
//   it, a note's comments) and in its rows (who wrote each version).
// - A copy as new as the one here that isn't the same (other ids, a group's threads), from the page of the machine it
//   belongs to, is taken too: a page that had a record before refs went gets it right once that page sends it again.
//   So are its rows this page has, made at the same time, with other ids.
//   Your own thread keeps both copies' messages, from any page.
//
// Not here: the bytes of an artifact's files, a doc's and a group's, which the page that takes the record asks for
// (./page-bytes.ts).

import type { Logged, RecordKind } from "../plugin/shared/ops.ts";
import { RECORD_ROWS, recordsOfOp, sameRow } from "../plugin/shared/store.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import { canonical } from "../plugin/shared/signed.ts";
import { isTalkId, talkGains } from "../plugin/shared/talks.ts";
import { pollGains } from "../plugin/shared/polls.ts";
import type { FeedPost } from "../plugin/shared/feed-posts.ts";
import { agentsGain, mergeAgentsOn } from "../plugin/shared/agents-on.ts";
import type { AgentOn, HasAgents } from "../plugin/shared/agents-on.ts";
import { toldOf } from "../plugin/shared/days.ts";
import { mergeMarks } from "../plugin/shared/marks.ts";
import { putNote } from "../plugin/shared/notes-hubs.ts";
import { mergeRoutineOk, routineCodeGains, takesFlowCopy } from "../plugin/shared/routines.ts";
import type { SavedPipeline } from "../plugin/shared/saved-pipelines.ts";
import type { Note, NoteVersion, RoutineCode, RoutineOk, Talk, Task, ThreadMark } from "../plugin/shared/types.ts";
import { commit, log, state, store } from "./core/state.ts";
import { agentHere, agentRefOf, awayAgent, firesHere, idHere, isAway, ownMachine, recordMachine, type Ref } from "./core/machines.ts";

export const RECORDS_PATH = "/api/cli/mesh/records";
const KINDS: RecordKind[] = ["pages", "notes", "routines", "groups", "tasks", "workspaces", "talks", "thread_guests", "thread_marks", "feed_posts", "feed_sources", "pipelines"];
// What a page takes, as it says: the kinds of record, a group's threads with it, and the ids a page or a note names
// and a record's rows name, by their machines (`refs_all`: one that says so for the first time had taken those as
// they were, another machine's "claude" as its own, so it's sent every record again and puts them right). One that
// doesn't say has older code, from before workspaces traveled.
// `agents_on`: the agents on a page, a doc, a group or a task (plugin/shared/agents-on.ts).
type Takes = RecordKind | "group_posts" | "refs_all" | "agents_on" | "flows";
const TAKES: Takes[] = [...KINDS, "group_posts", "refs_all", "agents_on", "flows"];
const BEFORE: Takes[] = ["pages", "notes", "routines", "groups", "tasks"];
const kindsSaid = (x: unknown): Takes[] => (Array.isArray(x) ? TAKES.filter((k) => x.includes(k)) : BEFORE);
// The ones deleted for good rather than archived: the op that deletes one, and its field for the record's id.
const REMOVED: Partial<Record<RecordKind, [string, string]>> = { tasks: ["task.remove", "tid"], workspaces: ["workspace.remove", "wid"], pipelines: ["pipeline.remove", "pid"] };
// Of each kind of row, the latest that go with a record.
const RECENT_ROWS = 20;
const BATCH = 40;
const SOON_MS = Number(process.env.AGENTBOOK_RECORDS_SOON_MS || 2000);

type Rec = { id: string; machine?: string | null; changed?: string; alias?: string };
type Obj = Record<string, unknown>;
// The fields of each kind of record that name a thread, agent or launch, by the page's ids: `f` turns each into the
// id that goes (as it is, noting its ref) or the one taken (this page's for its ref).
const at = (o: unknown, k: string, f: (id: string) => string) => {
  const x = o as Obj | null;
  if (x && typeof x[k] === "string" && x[k]) x[k] = f(x[k] as string);
};
const each = (list: unknown, k: string, f: (id: string) => string) => Array.isArray(list) && list.forEach((x) => at(x, k, f));
// Who did something (a By): its agent and its thread.
const by = (b: unknown, f: (id: string) => string) => ["agent", "post"].forEach((k) => at(b, k, f));
const byEach = (list: unknown, f: (id: string) => string, k = "by") => Array.isArray(list) && list.forEach((x) => by((x as Obj | null)?.[k], f));
// What's said on it: who said each thing, and the thread each comment talks to.
const comments = (r: Obj, f: (id: string) => string) => {
  for (const c of Array.isArray(r.comments) ? (r.comments as Obj[]) : []) {
    by(c?.by, f);
    ["launch", "post", "agent"].forEach((k) => at(c, k, f));
    by((c?.resolved as Obj | null)?.by, f);
    byEach(c?.msgs, f);
  }
};
const IDS: Partial<Record<RecordKind, (r: Obj, f: (id: string) => string) => void>> = {
  pages: (p, f) => {
    by(p.by, f);
    byEach(p.widgets, f);
    by((p.last as Obj | null)?.by, f);
    byEach(p.recent, f);
    each(p.agents, "agent", f);
    comments(p, f);
  },
  notes: (n, f) => {
    by(n.by, f);
    at(n, "made", f);
    each(n.agents, "agent", f);
    const last = n.last as Obj | null;
    by(last?.by, f);
    by((last?.accepted as Obj | null)?.by, f);
    comments(n, f);
    for (const s of Array.isArray(n.suggestions) ? (n.suggestions as Obj[]) : []) {
      by(s?.by, f);
      by((s?.settled as Obj | null)?.by, f);
    }
    each(n.refs, "post", f);
    each(n.refs, "launch", f);
  },
  groups: (g, f) => {
    each(g.agents, "agent", f);
    if (g.posts && typeof g.posts === "object") g.posts = Object.fromEntries(Object.entries(g.posts as Record<string, Obj>).map(([post, x]) => [f(post), (at(x, "agent", f), x)]));
  },
  routines: (r, f) => ["agent", "thread"].forEach((k) => at(r, k, f)),
  tasks: (t, f) => {
    ["agent", "from", "done_post", "lead"].forEach((k) => at(t, k, f));
    if (t.told && typeof t.told === "object") at(t.told as Obj, "lead", f);
    if (t.given && typeof t.given === "object") at(t.given as Obj, "post", f);
    each(t.posts, "post", f);
    each(t.sent, "post", f);
    each(t.sent, "launch", f);
    each(t.agents, "agent", f);
  },
  // A post on the feed: who posted it, who picked, who replied (an agent's thread; a person or a key names none), the
  // threads that heard those, and its poll's thread, voters and votes.
  feed_posts: (p, f) => {
    by(p.by, f);
    for (const x of Array.isArray(p.before) ? p.before : []) by(x, f);
    by((p.picked as Obj | null)?.by, f);
    byEach(p.said, f);
    for (const x of [p.picked, ...(Array.isArray(p.said) ? p.said : [])] as (Obj | null)[]) if (Array.isArray(x?.to)) x.to = x.to.map((id) => f(String(id)));
    const poll = p.poll as Obj | null;
    if (!poll) return;
    if (!isTalkId(poll.thread as string)) at(poll, "thread", f);
    if (Array.isArray(poll.voters)) for (const v of poll.voters) by(v, f);
    byEach(poll.votes, f);
    by((poll.closed as Obj | null)?.by, f);
  },
  thread_guests: (g, f) => ["host", "agent", "launch", "post"].forEach((k) => !(k === "host" && isTalkId(g.host)) && at(g, k, f)),
};
// The same for a record's rows (RECORD_ROWS). Not a routine OK's signed envelope: its passkey signed its ids as they
// were.
const ROW_IDS: Partial<Record<string, (r: Obj, f: (id: string) => string) => void>> = {
  page_versions: (v, f) => {
    by(v.by, f);
    byEach((v.snapshot as Obj | null)?.widgets, f);
  },
  note_versions: (v, f) => {
    by(v.by, f);
    by((v.accepted as Obj | null)?.by, f);
  },
  routine_code: (c, f) => {
    by(c.by, f);
    at(c, "agent", f);
    by((c.ok as Obj | null)?.by, f);
  },
  routine_runs: (r, f) => ["lid", "post"].forEach((k) => at(r, k, f)),
  group_notes: (n, f) => by(n.by, f),
  group_files: (x, f) => {
    by(x.by, f);
    at(x, "replaced", f);
  },
  group_events: (e, f) => at(e, "post", f),
};
// A record's and its rows' ids, each turned by `f`.
function idsOf(kind: RecordKind, record: Obj, rows: Record<string, Record<string, unknown>[]>, f: (id: string) => string) {
  IDS[kind]?.(record, f);
  for (const [part, list] of Object.entries(rows)) for (const r of list) ROW_IDS[part]?.(r as Obj, f);
}
// A group's threads, as they go with it: who each is, and when it joined (how far it has heard is each page's own).
const postsOf = (gid: string): Record<string, Obj> => Object.fromEntries(Object.entries(state.group_posts || {}).filter(([, m]) => m.group === gid).map(([post, m]) => [post, { agent: m.agent, who: m.who, at: m.at }]));
// A record as it travels: its kind, its id on the page that sends it, itself (its machine said, never null), and its
// latest rows.
export interface Travelling {
  kind: RecordKind;
  id: string;
  record: Rec;
  rows: Record<string, Record<string, unknown>[]>;
  // Deleted for good there, at record.changed.
  gone?: boolean;
  // What the record names on a machine, by the sending page's id: the machine and its id there.
  refs?: Record<string, Ref>;
}
interface Deps {
  // Your other machines' pages, linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // Whether a machine is a hub, as the list this page's machine keeps says.
  isHub: (machine: string) => boolean;
  // Whether this page's machine keeps a list you signed: with none, no record goes anywhere (as before there were hubs).
  listed: () => boolean;
  // What another page set on a thread or an agent, as taken here: set on it here too (api/marks.ts).
  marked?: (mark: ThreadMark) => void;
  // A record another page changed, as taken here (a task ticked there: api/mesh.ts closes its issue from here).
  taken?: (kind: RecordKind, id: string) => void;
  // One another page deleted for good, as this one had it.
  deleted?: (kind: RecordKind, was: { id: string }) => void;
}

// The kinds whose records say which agents are on them.
const HAS_AGENTS = new Set<RecordKind>(["pages", "notes", "groups", "tasks"]);
const recordsOf = (kind: RecordKind) => (state[kind] || {}) as unknown as Record<string, Rec>;
// When this page last deleted a record for good, as its log says (30 days of it), or "": a copy another page sends
// that's no newer is one it hadn't heard was deleted (a hub handing on what it got just before), not a change.
function deletedAt(kind: RecordKind, id: string): string {
  const [t, field] = REMOVED[kind] || [];
  if (!t) return "";
  return store.tables.opsWith(`"${field}":${JSON.stringify(id)}`).reduce((at, x) => (x.op.t === t && x.at > at ? x.at : at), "");
}
// The threads, agents and launches a record names (by this page's ids) that are another machine's than `m`.
function othersNamed(kind: RecordKind, r: Obj, m: string): Set<string> {
  const out = new Set<string>();
  IDS[kind]?.(structuredClone(r), (x) => {
    const ref = agentRefOf(x);
    if (ref && ref.machine !== m) out.add(x);
    return x;
  });
  return out;
}
// A record with its machine said and its latest rows, as it goes.
function travelling(kind: RecordKind, id: string): Travelling | null {
  const r = recordsOf(kind)[id];
  if (!r) return null;
  const rows: Travelling["rows"] = {};
  for (const [part, field] of RECORD_ROWS[kind]) {
    const mine = ((state[part] || []) as unknown as Record<string, unknown>[]).filter((x) => x[field] === id);
    const goes = new Set(mine.slice(-RECENT_ROWS));
    // Each of a group's files as it stands too, however long ago it changed: a folder may have more than that.
    if (part === "group_files") for (const v of new Map(mine.map((x) => [x.path, x])).values()) goes.add(v);
    // The version of a pipeline that's in use too: an old one can be.
    if (part === "pipeline_versions") for (const v of mine) if (v.id === (r as unknown as SavedPipeline).live) goes.add(v);
    if (mine.length) rows[part] = structuredClone(mine.filter((x) => goes.has(x)));
  }
  const record = structuredClone({ ...r, machine: recordMachine(r) }) as Obj;
  if (kind === "groups") record.posts = postsOf(id);
  const refs: Record<string, Ref> = {};
  idsOf(kind, record, rows, (x) => {
    const ref = agentRefOf(x);
    if (ref) refs[x] = ref;
    return x;
  });
  return { kind, id: r.alias || id, record: record as Rec, rows, ...(Object.keys(refs).length ? { refs } : {}) };
}
// Whether a copy as new as the one here isn't the same: other ids (from before they went with refs), or a thread in a
// group that isn't in it here (one that left changed the group since; an older page may not have had them all).
function differs(kind: RecordKind, id: string, record: Obj, mine: Rec): boolean {
  const got: Obj = { ...record, id };
  const here: Obj = { ...mine, id };
  if (kind === "groups") {
    delete got.posts;
    delete here.posts;
    const have = postsOf(id);
    if (record.posts && typeof record.posts === "object" && Object.entries(record.posts as Record<string, Obj>).some(([post, x]) => !have[post] || have[post].agent !== (x?.agent ?? null))) return true;
  }
  return canonical(got) !== canonical(here);
}

export function createRecords({ peers, fetch, isHub, listed, marked, taken, deleted }: Deps) {
  // Each page's cursor: the seq of this page's log it took up to, whether it was a hub then (one made a hub since
  // gets everything it didn't before), and the kinds of record it said it takes (none said: BEFORE).
  const sent: Record<string, { seq: number; hub: boolean; kinds?: Takes[] }> = (() => {
    try {
      return JSON.parse(store.tables.meta("records_sent") || "{}");
    } catch {
      return {};
    }
  })();
  const keep = () => store.tables.setMeta("records_sent", JSON.stringify(sent));
  // The pages that take records: your other machines' that have one, linked over iroh.
  const pages = () => peers().filter((r) => r.site && r.key && r.machine);
  // Whether `row`'s page gets this record: a hub's gets every machine's; any other, its own machine's only.
  const wants = (row: PeerRow, r: Rec) => isHub(row.machine) || recordMachine(r) === row.machine;

  // What to send `row` now: the records changed since its cursor (all it should have, with none), and the seq that
  // covers them.
  function due(row: PeerRow): { upTo: number; hub: boolean; items: Travelling[] } {
    const c = sent[row.name];
    const from = c?.seq ?? null;
    const full = from == null || from < 0 || store.pruned() > from || (isHub(row.machine) && !c.hub);
    const ids = new Map<string, [RecordKind, string]>();
    const gone: Travelling[] = [];
    let upTo = state.seq;
    if (full) for (const kind of KINDS) for (const id of Object.keys(recordsOf(kind))) ids.set(`${kind}\0${id}`, [kind, id]);
    else {
      const ops = store.since(from) as Logged[];
      upTo = ops.length ? Math.max(from, Number(ops.at(-1).seq) || state.seq) : from;
      for (const op of ops) {
        // One that came from that page goes back only if it changed here since.
        if (op.t === "record.put" && (op as { from?: string | null }).from === row.machine) continue;
        for (const at of recordsOfOp(op)) {
          const removed = REMOVED[at[0]]?.[0] === op.t ? (op as unknown as { machine?: string | null }).machine : null;
          if (removed && !recordsOf(at[0])[at[1]]) {
            if (wants(row, { id: at[1], machine: removed })) gone.push({ kind: at[0], id: at[1], record: { id: at[1], machine: removed, changed: op.at }, rows: {}, gone: true });
            continue;
          }
          ids.set(`${at[0]}\0${at[1]}`, at);
        }
      }
    }
    const items: Travelling[] = [];
    for (const [kind, id] of ids.values()) {
      const r = recordsOf(kind)[id];
      if (kind === "routines" && state.routines[id]?.generation && (!c?.kinds?.includes("flows") || !firesHere(state.routines[id]))) continue;
      if (kind === "pipelines" && state.pipelines[id]?.generation && (!c?.kinds?.includes("flows") || !firesHere(state.pipelines[id]))) continue;
      if (r && wants(row, r)) items.push(travelling(kind, id));
    }
    return { upTo, hub: isHub(row.machine), items: [...items.filter(Boolean), ...gone] };
  }

  // The pages being sent to now, and those asked again meanwhile: they're sent to again once that's done.
  const busy = new Set<string>();
  const again = new Set<string>();
  async function sendTo(row: PeerRow): Promise<void> {
    if (busy.has(row.name)) return void again.add(row.name);
    busy.add(row.name);
    try {
      const { upTo, hub, items } = due(row);
      let said: unknown = sent[row.name]?.kinds;
      // Learn about an upgrade even with no other records queued.
      const probe = !sent[row.name]?.kinds?.includes("flows");
      for (let i = 0; i < items.length || i === 0 && probe; i += BATCH) {
        const r = await fetch(row, RECORDS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ records: items.slice(i, i + BATCH), kinds: TAKES }), signal: AbortSignal.timeout(30e3) });
        if (r.status === 409) throw new Error("its machine keeps no list of hubs you signed yet");
        if (!r.ok) throw new Error(`its page answered ${r.status}`);
        said = ((await r.json().catch(() => null)) as { kinds?: unknown } | null)?.kinds;
      }
      if (items.length) log(`records: sent ${items.length} to ${row.name}'s page`);
      const was = sent[row.name];
      if (!was && kindsSaid(said).includes("flows") && [...Object.values(state.routines), ...Object.values(state.pipelines)].some((r) => r.generation)) {
        sent[row.name] = { seq: -1, hub, kinds: kindsSaid(said) };
        keep();
        soon();
      } else if (!heard(row.name, said) && (was?.seq !== upTo || was?.hub !== hub || !was.kinds)) {
        sent[row.name] = { seq: upTo, hub, kinds: kindsSaid(said) };
        keep();
      }
    } catch (e) {
      log(`records: couldn't send ${row.name}'s page what changed (${e.cause?.message || e.message}): again later`);
      later();
    } finally {
      busy.delete(row.name);
      if (again.delete(row.name)) soon();
    }
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  function soon(ms = SOON_MS) {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (!listed()) return;
      for (const row of pages()) void sendTo(row);
    }, ms);
    timer.unref?.();
  }
  const later = () => soon(60e3);
  store.onChange((op) => void (recordsOfOp(op).length && soon()));

  // Records another page sent: each taken as record.put, when it changes anything here. `from`: the sending machine,
  // and whether it's a hub (a spoke's page sends only its own; one claiming another machine's isn't taken). On a page
  // whose own machine isn't a hub, only its own machine's are taken. -> how many changed something.
  function take(list: unknown, from: { machine: string; hub: boolean; kinds?: unknown }): number {
    const self = ownMachine();
    const posts = kindsSaid(from.kinds).includes("group_posts");
    const agentsOn = kindsSaid(from.kinds).includes("agents_on");
    const here = self ? isHub(self) : true;
    let n = 0;
    for (const t of Array.isArray(list) ? (list as Travelling[]) : []) {
      if (!t || !KINDS.includes(t.kind) || typeof t.id !== "string" || !t.id || !t.record || typeof t.record !== "object") continue;
      const m = typeof t.record.machine === "string" ? t.record.machine : null;
      if (!m || (!from.hub && m !== from.machine) || (!here && m !== self)) continue;
      const recs = recordsOf(t.kind);
      // Here by the id it came with, or under the one it was given here when that was another machine's.
      let id = Object.values(recs).find((r) => r.alias === t.id && recordMachine(r) === m)?.id || t.id;
      const at = recs[id];
      if (at && recordMachine(at) !== m) {
        id = `${t.id}-${m.slice(0, 6)}`;
        for (let i = 2; recs[id] && recordMachine(recs[id]) !== m; i++) id = `${t.id}-${m.slice(0, 6)}-${i}`;
      }
      const mine = recs[id];
      const local = t.kind === "routines" ? state.routines[id] : t.kind === "pipelines" ? state.pipelines[id] : undefined;
      const flow = t.kind === "routines" || t.kind === "pipelines" ? takesFlowCopy(local, t.record, from.machine) : undefined;
      if (flow === false || flow && (!kindsSaid(from.kinds).includes("flows") || from.machine === self ||
        mine && firesHere(local))) continue;
      if (t.gone) {
        if (REMOVED[t.kind] && mine && recordMachine(mine) === m && String(mine.changed || "") <= String(t.record.changed || "")) {
          commit(t.kind === "tasks" ? { t: "task.remove", tid: id, forget: true, machine: m } : t.kind === "pipelines" ? { t: "pipeline.remove", pid: id, machine: m } : { t: "workspace.remove", wid: id, machine: m });
          deleted?.(t.kind, mine);
          n++;
        }
        continue;
      }
      // What another page set on a thread or an agent: each mark from the copy that set it later, by its machine and
      // its id there (the same on every page), and set on it here.
      if (t.kind === "thread_marks") {
        const r = t.record as unknown as ThreadMark;
        if (typeof r.local !== "string" || !r.local || (r.of !== "post" && r.of !== "agent") || !r.set || typeof r.set !== "object") continue;
        const { mark, changed } = mergeMarks(mine as unknown as ThreadMark, { id, machine: m, of: r.of, local: r.local, set: r.set, changed: String(r.changed || "") });
        if (!changed.length) continue;
        commit({ t: "record.put", kind: t.kind, id, record: mark as unknown as Obj, rows: {}, from: from.machine });
        marked?.(state.thread_marks[id]);
        n++;
        continue;
      }
      const got = structuredClone(t.record) as Obj;
      // A group's threads, from a page that says it takes them: what one that doesn't keeps on it is old.
      if (t.kind === "groups" && !posts) delete got.posts;
      // A page's contributors and a group's members are people: a page with older code may list agents too, which
      // aren't taken.
      const people = (k: string) => Array.isArray(got[k]) && (got[k] = (got[k] as Obj[]).filter((x) => typeof x?.user === "string"));
      if (t.kind === "pages") people("contributors");
      if (t.kind === "groups") people("members");
      const refs = t.refs && typeof t.refs === "object" ? t.refs : null;
      const sentRows: Travelling["rows"] = {};
      for (const [part] of RECORD_ROWS[t.kind]) {
        const list = t.rows && typeof t.rows === "object" ? t.rows[part] : null;
        if (Array.isArray(list)) sentRows[part] = list.filter((r) => r && typeof r === "object");
      }
      // The agents on it, by this page's ids: one this page doesn't know stays named by its machine, and one that came
      // without it isn't taken (whose it is here, nobody can say).
      const sentAgents = HAS_AGENTS.has(t.kind) && agentsOn && refs && Array.isArray(got.agents) ? (got.agents as AgentOn[]).flatMap((x) => (typeof x?.agent === "string" && typeof x.at === "string" && Object.hasOwn(refs, x.agent) ? [{ ...x, agent: idHere(refs[x.agent]) || awayAgent(refs[x.agent]) }] : [])) : [];
      delete got.agents;
      if (refs) idsOf(t.kind, got, sentRows, (x) => (Object.hasOwn(refs, x) && idHere(refs[x])) || x);
      if (sentAgents.length) got.agents = sentAgents;
      // A spoke's page names only its own machine's threads, agents and launches in what it sends, but those a hub
      // already put there (a thread of yours you added to its group). One more would pull another machine's thread
      // into what the spoke wrote: a group it hears, a task it's told of, a guest it reads.
      if (!from.hub) {
        const was = mine ? othersNamed(t.kind, t.kind === "groups" ? { ...mine, posts: postsOf(id) } : (mine as Obj), m) : new Set<string>();
        const more = [...othersNamed(t.kind, got, m)].filter((x) => !was.has(x));
        if (more.length) {
          log(`records: ${t.kind} ${id} from ${from.machine}'s page names ${more.length} of another machine's threads or agents: not taken`);
          continue;
        }
        // Nor does it take one out of its group: that's for the page the thread is on.
        if (t.kind === "groups" && got.posts && typeof got.posts === "object") {
          const here = postsOf(id);
          for (const x of was) if (here[x] && !(got.posts as Record<string, Obj>)[x]) (got.posts as Record<string, Obj>)[x] = here[x];
        }
      }
      delete got.alias;
      // The agents on it: each entry from whoever changed it last, whichever copy is later. A page with older code
      // doesn't say it takes them: what it sends back of them is old, or nothing.
      if (HAS_AGENTS.has(t.kind)) {
        const have = (mine as HasAgents | undefined)?.agents?.map((x) => (isAway(x.agent) ? { ...x, agent: agentHere(x.agent) } : x));
        const on = mergeAgentsOn(have, sentAgents);
        if (on?.length) got.agents = on;
        else delete got.agents;
      }
      const record = { ...got, machine: m, ...(id !== t.id ? { alias: t.id } : {}) } as Rec & Obj;
      if (!mine && REMOVED[t.kind] && String(record.changed || "") <= deletedAt(t.kind, id)) continue;
      if (t.kind === "notes" && mine) {
        if (takeNote(id, record as unknown as Note, (sentRows.note_versions || []) as unknown as NoteVersion[], from.machine, from.machine === m && m !== self)) {
          taken?.(t.kind, id);
          n++;
        }
        continue;
      }
      const newer = flow || !mine || String(record.changed || "") > String(mine.changed || "");
      // Who was told a task's day is here: of either copy, for the one that stands (plugin/shared/days.ts).
      const task = t.kind === "tasks" && mine ? [record, mine].map((x) => x as unknown as Task) : null;
      const told = task && (newer ? toldOf(task[0], task[1]) : toldOf(task[1], task[0]));
      if (told) record.told = told;
      else if (task) delete record.told;
      // As new and not the same: that page's is right only if the record is its machine's (not this one's).
      const same = !newer && from.machine === m && m !== self && String(record.changed || "") === String(mine.changed || "") && differs(t.kind, id, record, mine);
      const gains = !newer && ((t.kind === "talks" && talkGains(mine as unknown as Talk, record as unknown as Talk)) || (t.kind === "feed_posts" && pollGains((mine as unknown as FeedPost).poll, (record as unknown as FeedPost).poll)));
      // An older copy that knows of an agent on it, or off it, that this one doesn't, or that its day was told: the one
      // here, with that.
      const knows = {
        ...(!newer && !same && HAS_AGENTS.has(t.kind) && agentsGain((mine as HasAgents).agents, (record as HasAgents).agents) ? { agents: (record as HasAgents).agents } : {}),
        ...(!newer && !same && told && canonical(told) !== canonical(task![1].told ?? null) ? { told } : {}),
      };
      const adds = Object.keys(knows).length ? ({ ...mine, ...knows } as Rec & Obj) : null;
      // Its rows this page lacks, and from the page of the machine it belongs to, the ones it has that aren't the same
      // (other ids: taken before they went with refs), which take their place (`exact`).
      const exact = flow || from.machine === m && m !== self;
      const rows: Travelling["rows"] = {};
      for (const [part, field] of RECORD_ROWS[t.kind]) {
        const have = new Map(((state[part] || []) as unknown as Record<string, unknown>[]).map((r) => [String(r.id), r]));
        const take = (sentRows[part] || []).filter((r) => {
          const h = have.get(String(r.id));
          if (h && sameRow(h, r)) {
            if (part === "routine_code" && h[field] === id) {
              if (routineCodeGains(h as unknown as RoutineCode, r as unknown as RoutineCode)) return true;
              if (!exact) return false;
              const ok = mergeRoutineOk(h.ok as RoutineOk | null, r.ok as RoutineOk | null);
              return canonical({ ...r, [field]: id, ok }) !== canonical(h);
            }
            return exact && h[field] === id && canonical({ ...r, [field]: id }) !== canonical(h);
          }
          // This page's own, which that one keeps under an id told apart by when.
          const own = have.get(String(r.id).replace(/~\d+$/, ""));
          if (own && own !== h && sameRow(own, r)) return false;
          return !have.has(`${r.id}~${Date.parse(String(r.at)) || 0}`);
        });
        if (take.length) rows[part] = take;
      }
      if (!newer && !same && !gains && !adds && !Object.keys(rows).length) continue;
      commit({ t: "record.put", kind: t.kind, id, record: adds || (newer || same || gains ? record : null), rows, from: from.machine, ...(exact ? { exact: true } : {}) });
      if (newer) taken?.(t.kind, id);
      n++;
    }
    return n;
  }
  // A note there's one of here: the two put together, with the versions this page lacks. -> whether that changed anything.
  function takeNote(id: string, got: Note, rows: NoteVersion[], from: string, exact: boolean): boolean {
    const here = state.notes[id];
    const mine = state.note_versions.filter((v) => v.note === id);
    const put = putNote(here, got, mine, rows, exact);
    if (!put) return false;
    if (put.row) log(`records: note ${id}: this page's and ${from}'s page's put together`);
    commit({ t: "record.put", kind: "notes", id, record: put.note as unknown as Obj | null, rows: { note_versions: put.rows as unknown as Obj[] }, from: put.own ? null : from, ...(exact ? { exact: true } : {}) });
    return !!put.note;
  }
  // What another page said it takes (answering this one's records, or sending its own): one that takes a kind its
  // cursor didn't cover gets every record again, soon. -> whether it starts over.
  function heard(name: string, said: unknown): boolean {
    const c = sent[name];
    if (!c) return false;
    const kinds = kindsSaid(said);
    const gains = kinds.some((k) => !(c.kinds ?? BEFORE).includes(k));
    if (!gains && !(c.kinds ?? BEFORE).some((k) => !kinds.includes(k))) return false;
    sent[name] = { ...c, kinds, ...(gains ? { seq: -1 } : {}) };
    keep();
    if (gains) soon();
    return gains;
  }
  // A page unlinked: it starts over, if it's linked again (every record it should have).
  function forget(name: string) {
    if (sent[name] == null) return;
    delete sent[name];
    keep();
  }
  // Whether every other hub's page keeps the agents on things (core/may.ts holds agents to those lists only then: one
  // with older code would leave out what it put on one).
  const agentsKept = () => pages().every((row) => !isHub(row.machine) || !!sent[row.name]?.kinds?.includes("agents_on"));
  const flowsBlocked = () => listed() ? pages().find((row) => isHub(row.machine) && !sent[row.name]?.kinds?.includes("flows"))?.name || null : null;
  return { take, heard, forget, soon, sendTo, due, agentsKept, flowsBlocked, kinds: TAKES };
}
