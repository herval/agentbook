// Records travel page to page (design/hubs-and-spokes.md): the pages (dashboards too), notes, groups, routines, tasks
// and workspaces on this page go to the pages of your other machines, as threads do. Each record belongs to one machine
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
// - Two pages changing one record: the later change wins (each record's `changed`); versions are kept from both.
// - An id that's another machine's record on the page it reaches (two pages that each named a page "notes" before
//   they shared any): kept both, the one that came under a new id, which it's known by there from then on (`alias`).
// - Over the iroh link the machines already have (server/mesh.ts), page to page: no token, as the connection is the
//   other machine. Only a hub's page sends what isn't its own machine's, and a page takes only that from a hub.
// - A routine fires on one page of all those that keep it (core/machines.ts, firesHere).
// - Deleted: pages, notes, groups and routines are archived, which travels as any change does. A task or a workspace
//   deleted for good goes as `gone`, with when, and each page deletes its copy unless it changed it later.
//
// Not here: the bytes of a picture on a page, or a group's file (blobs); a page opens one it lacks as missing.

import type { Logged, RecordKind } from "../plugin/shared/ops.ts";
import { RECORD_ROWS, recordOf } from "../plugin/shared/store.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import { commit, log, state, store } from "./core/state.ts";
import { ownMachine, recordMachine } from "./core/machines.ts";

export const RECORDS_PATH = "/api/cli/mesh/records";
const KINDS: RecordKind[] = ["pages", "notes", "routines", "groups", "tasks", "workspaces"];
// What a page takes, as it says; one that doesn't say has older code, from before workspaces traveled.
const BEFORE: RecordKind[] = ["pages", "notes", "routines", "groups", "tasks"];
const kindsSaid = (x: unknown): RecordKind[] => (Array.isArray(x) ? KINDS.filter((k) => x.includes(k)) : BEFORE);
// The ones deleted for good rather than archived: the op that deletes one, and its field for the record's id.
const REMOVED: Partial<Record<RecordKind, [string, string]>> = { tasks: ["task.remove", "tid"], workspaces: ["workspace.remove", "wid"] };
// Of each kind of row, the latest that go with a record.
const RECENT_ROWS = 20;
const BATCH = 40;
const SOON_MS = Number(process.env.AGENTBOOK_RECORDS_SOON_MS || 2000);

type Rec = { id: string; machine?: string | null; changed?: string; alias?: string };
// A record as it travels: its kind, its id on the page that sends it, itself (its machine said, never null), and its
// latest rows.
export interface Travelling {
  kind: RecordKind;
  id: string;
  record: Rec;
  rows: Record<string, Record<string, unknown>[]>;
  // Deleted for good there, at record.changed.
  gone?: boolean;
}
interface Deps {
  // Your other machines' pages, linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // Whether a machine is a hub, as the list this page's machine keeps says.
  isHub: (machine: string) => boolean;
  // Whether this page's machine keeps a list you signed: with none, no record goes anywhere (as before there were hubs).
  listed: () => boolean;
}

const recordsOf = (kind: RecordKind) => (state[kind] || {}) as unknown as Record<string, Rec>;
// When this page last deleted a record for good, as its log says (30 days of it), or "": a copy another page sends
// that's no newer is one it hadn't heard was deleted (a hub handing on what it got just before), not a change.
function deletedAt(kind: RecordKind, id: string): string {
  const [t, field] = REMOVED[kind] || [];
  if (!t) return "";
  return store.tables.opsWith(`"${field}":${JSON.stringify(id)}`).reduce((at, x) => (x.op.t === t && x.at > at ? x.at : at), "");
}
// A record with its machine said and its latest rows, as it goes.
function travelling(kind: RecordKind, id: string): Travelling | null {
  const r = recordsOf(kind)[id];
  if (!r) return null;
  const rows: Travelling["rows"] = {};
  for (const [part, field] of RECORD_ROWS[kind]) {
    const mine = ((state[part] || []) as unknown as Record<string, unknown>[]).filter((x) => x[field] === id);
    if (mine.length) rows[part] = mine.slice(-RECENT_ROWS);
  }
  return { kind, id: r.alias || id, record: { ...r, machine: recordMachine(r) }, rows };
}

export function createRecords({ peers, fetch, isHub, listed }: Deps) {
  // Each page's cursor: the seq of this page's log it took up to, whether it was a hub then (one made a hub since
  // gets everything it didn't before), and the kinds of record it said it takes (none said: BEFORE).
  const sent: Record<string, { seq: number; hub: boolean; kinds?: RecordKind[] }> = (() => {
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
    const full = from == null || store.pruned() > from || (isHub(row.machine) && !c.hub);
    const ids = new Map<string, [RecordKind, string]>();
    const gone: Travelling[] = [];
    let upTo = state.seq;
    if (full) for (const kind of KINDS) for (const id of Object.keys(recordsOf(kind))) ids.set(`${kind}\0${id}`, [kind, id]);
    else {
      const ops = store.since(from) as Logged[];
      upTo = ops.length ? Math.max(from, Number(ops.at(-1).seq) || state.seq) : from;
      for (const op of ops) {
        const at = recordOf(op);
        // One that came from that page goes back only if it changed here since.
        if (!at || (op.t === "record.put" && (op as { from?: string | null }).from === row.machine)) continue;
        const removed = REMOVED[at[0]]?.[0] === op.t ? (op as unknown as { machine?: string | null }).machine : null;
        if (removed && !recordsOf(at[0])[at[1]]) {
          if (wants(row, { id: at[1], machine: removed })) gone.push({ kind: at[0], id: at[1], record: { id: at[1], machine: removed, changed: op.at }, rows: {}, gone: true });
          continue;
        }
        ids.set(`${at[0]}\0${at[1]}`, at);
      }
    }
    const items: Travelling[] = [];
    for (const [kind, id] of ids.values()) {
      const r = recordsOf(kind)[id];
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
      for (let i = 0; i < items.length; i += BATCH) {
        const r = await fetch(row, RECORDS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ records: items.slice(i, i + BATCH), kinds: KINDS }), signal: AbortSignal.timeout(30e3) });
        if (r.status === 409) throw new Error("its machine keeps no list of hubs you signed yet");
        if (!r.ok) throw new Error(`its page answered ${r.status}`);
        said = ((await r.json().catch(() => null)) as { kinds?: unknown } | null)?.kinds;
      }
      if (items.length) log(`records: sent ${items.length} to ${row.name}'s page`);
      const was = sent[row.name];
      if (!heard(row.name, said) && (was?.seq !== upTo || was?.hub !== hub || !was.kinds)) {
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
  store.onChange((op) => void (recordOf(op) && soon()));

  // Records another page sent: each taken as record.put, when it changes anything here. `from`: the sending machine,
  // and whether it's a hub (a spoke's page sends only its own; one claiming another machine's isn't taken). On a page
  // whose own machine isn't a hub, only its own machine's are taken. -> how many changed something.
  function take(list: unknown, from: { machine: string; hub: boolean }): number {
    const self = ownMachine();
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
      if (t.gone) {
        if (REMOVED[t.kind] && mine && recordMachine(mine) === m && String(mine.changed || "") <= String(t.record.changed || "")) {
          commit(t.kind === "tasks" ? { t: "task.remove", tid: id, forget: true, machine: m } : { t: "workspace.remove", wid: id, machine: m });
          n++;
        }
        continue;
      }
      const record = { ...t.record, machine: m, ...(id !== t.id ? { alias: t.id } : {}) };
      if (!mine && REMOVED[t.kind] && String(record.changed || "") <= deletedAt(t.kind, id)) continue;
      const newer = !mine || String(record.changed || "") > String(mine.changed || "");
      const rows: Travelling["rows"] = {};
      for (const [part] of RECORD_ROWS[t.kind]) {
        const have = new Map(((state[part] || []) as unknown as Record<string, unknown>[]).map((r) => [String(r.id), r]));
        const fresh = (t.rows?.[part] || []).filter((r) => r && typeof r === "object" && have.get(String(r.id))?.at !== r.at && !have.has(`${r.id}~${Date.parse(String(r.at)) || 0}`));
        if (fresh.length) rows[part] = fresh;
      }
      if (!newer && !Object.keys(rows).length) continue;
      commit({ t: "record.put", kind: t.kind, id, record: newer ? record : null, rows, from: from.machine });
      n++;
    }
    return n;
  }
  // What another page said it takes (answering this one's records, or sending its own): one that takes a kind its
  // cursor didn't cover gets every record again, soon. -> whether it starts over.
  function heard(name: string, said: unknown): boolean {
    const c = sent[name];
    if (!c || !kindsSaid(said).some((k) => !(c.kinds ?? BEFORE).includes(k))) return false;
    delete sent[name];
    keep();
    soon();
    return true;
  }
  // A page unlinked: it starts over, if it's linked again (every record it should have).
  function forget(name: string) {
    if (sent[name] == null) return;
    delete sent[name];
    keep();
  }
  return { take, heard, forget, soon, sendTo, due, kinds: KINDS };
}
