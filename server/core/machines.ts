// Which machine each record belongs to (design/hubs-and-spokes.md): a page (dashboards too), note, group, routine,
// task, workspace or pipeline is one machine's, by its id on its person's agentbook account, as threads are their agent's
// machine's. A hub's page keeps every machine's; a spoke's keeps its own only, and a machine that's a spoke and has no
// page of its own asks a hub only of what's its own (machineView).
//
// - Who made it says whose it is: an agent's record is its agent's machine's; a routine, its agent's or its thread's;
//   a task linked to a thread, that thread's; a workspace, the machine of the folder it was added with; a pipeline, its
//   workspace's; anything made by hand on a page (a repo added as a workspace too), that page's own machine's.
// - Stamped as it's made: every op that makes a record says `machine` (stamp, on this page's commit), so the log has
//   it and a record never changes machines by itself. One made before records had machines gets one, once, by the
//   same rules, as the page first runs this (upgrade).
// - Null: this page's own machine, on a page not on an agentbook account (it has no id to say), or whose own machine
//   the record turned out to be before it knew its id.

import type { Op } from "../../plugin/shared/ops.ts";
import type { RecordKind } from "../../plugin/shared/ops.ts";
import { MADE } from "../../plugin/shared/store.ts";
import { PeerTables } from "../../plugin/shared/storage/peers.ts";
import type { Device } from "../relay.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import { agentRef, postRef } from "./refs.ts";
import { accounts, commit, log, relay, stampWith, state, storage } from "./state.ts";

// This page's own machine: its id on the account and its name, as server/api/mesh.ts knows them (sayOwnMachine).
let own: () => { id: string | null; name: string | null } = () => ({ id: null, name: null });
export const sayOwnMachine = (f: typeof own) => void (own = f);
export const ownMachine = (): string | null => own().id;
export let flowsBlocked: () => string | null = () => null;
export const sayFlowsBlocked = (f: typeof flowsBlocked) => void (flowsBlocked = f);

// The machines that are hubs, as this page's own machine keeps the list you signed (server/api/mesh.ts, sayHubs);
// null with none signed yet, when your machines share as they did before there were hubs.
let hubs: () => string[] | null = () => null;
export const sayHubs = (f: typeof hubs) => void (hubs = f);
// Whether a machine of this page's is one of your hubs, or the page's own: the ones an MCP server is on until its owner
// says otherwise (server/api/mcp-calls.ts). A page on no agentbook account knows none as its own, and its machines have
// no page but this one: each of them is.
export function hubMachine(D: Device): boolean {
  const o = own();
  const m = machineOfDevice(D);
  if (!o.name && !o.id && !hubs()) return true;
  return (!!o.name && D.name === o.name) || (!!m && (m === o.id || !!hubs()?.includes(m)));
}
// Whether this page runs what your primary hub runs (server/primary.ts, as server/api/mesh.ts says): it's the hub
// acting as primary, or no list of hubs is signed (every page does it itself, as before).
let primary: () => boolean = () => true;
export const sayPrimary = (f: typeof primary) => void (primary = f);
export const primaryHere = (): boolean => primary();
// A machine asking this page for its agents that's a spoke, and so sees only what's its own here (a machine with no
// page of its own asks a hub): its id. Null for this page's own machine, a hub, someone else's machine, and any
// machine while no list is signed.
export function spokeAsking(D: Device): string | null {
  const m = machineOfDevice(D);
  const list = hubs();
  if (!m || !list || m === own().id || list.includes(m)) return null;
  return m;
}
// A machine of this page's, by its device here: its id on the account. This page's own, or one linked to it
// (server/mesh.ts); null for any other (someone else's machine, logged in to this page with a token).
export const machineOfDevice = (D: Device | null | undefined): string | null => (D ? machineNamed(D.name) : null);
// The same by the machine's name, as a workspace's folders say it.
export function machineNamed(name: string | null | undefined): string | null {
  if (!name) return null;
  const o = own();
  if (o.name && name === o.name) return o.id;
  return storage.use(PeerTables).get(name)?.machine || null;
}
// A machine of yours by its id on the account: its name, as the page names machines (an agent's, a thread's), or null
// for one this page doesn't know (unlinked since).
export function machineName(id: string | null | undefined): string | null {
  if (!id) return null;
  const o = own();
  if (o.id && id === o.id) return o.name;
  return storage.use(PeerTables).byMachine(id)?.name || null;
}
// The machine a record belongs to, by who made it: the thread it's for, else the agent that made it, else this
// page's own machine (made by hand here).
export function machineFor({ post = null, agent = null }: { post?: string | null; agent?: string | null }): string | null {
  const p = post ? postRef(post) : null;
  if (p) return machineOfDevice(p.D) ?? own().id;
  const a = agent ? agentRef(agent) : null;
  if (a) return machineOfDevice(a.D) ?? own().id;
  return own().id;
}
// A workspace's: the machine of the folder it was added with, when that's one of yours this page knows; else this
// page's own (a repo added by hand here).
export const workspaceMachine = (folders: { machine?: string }[] | null | undefined): string | null => machineNamed(folders?.[0]?.machine) ?? own().id;
// A subthread's (guests.ts): its host's, a thread of yours (talks.ts: the page's it was started on) or an agent's.
export const guestMachine = (host: string | null | undefined): string | null => (isTalkId(host) ? recordMachine(state.talks?.[host]) : machineFor({ post: host || null }));

// A thread, agent or launch on one of your machines, as another page of yours knows it: the machine, and its id
// there (its own, as its CLI says it). Each page names what's on a machine by ids of its own (a second machine's
// "claude" is "beta~claude" on one page and "claude" on another), so a record that names one goes with this
// (server/records.ts). Null for what isn't on one of your machines.
export type Ref = { machine: string; local: string };
export function refOf(id: string | null | undefined): Ref | null {
  const r = id ? relay.resolve(id) : null;
  const machine = r && machineOfDevice(r.D);
  return machine ? { machine, local: r.local } : null;
}
// Whether this page tells a group what a thread in it did, or puts a thread started in it there (server/api/groups.ts):
// one page only, or each hub that keeps the group and hears the thread would, each with its own line. The page of the
// thread's machine (`m`) when it keeps the group (a hub's keeps every group, a spoke's its own); else the first hub of
// the list you signed, which has every group and hears every machine's threads. A thread on a machine that isn't one
// of yours (a cloud machine's, someone else's) is only on this page; with no list signed, a group's threads are only
// on the page they joined it on.
export function tellsHere(m: string | null, group: { machine?: string | null }): boolean {
  const list = hubs();
  const self = own().id;
  if (!list?.length || !self || !m) return true;
  const keeps = list.includes(m) || recordMachine(group) === m;
  const page = m === self || !!storage.use(PeerTables).byMachine(m)?.site;
  return keeps && page ? m === self : list[0] === self;
}
// What `ref` names, by this page's id for it; null when no machine here is that one.
export function idHere(ref: Ref | null | undefined): string | null {
  if (!ref?.machine || typeof ref.local !== "string" || !ref.local) return null;
  const D = deviceHere(ref.machine);
  return D ? relay.idOf(D, ref.local) : null;
}
// A machine of yours, by its id on the account, as this page has it.
export function deviceHere(machine: string): Device | null {
  // A machine unlinked and logged in again is a new device, the old one kept: the one that isn't gone.
  const all = [...relay.devices.values()].filter((d) => machineOfDevice(d) === machine);
  return all.find((d) => !accounts.deviceById(d.id)?.revoked) || all[0] || null;
}
// The agents on a thing (plugin/shared/agents-on.ts) are what lets them in, so one on a machine this page doesn't know is
// kept by its machine and its id there, never by an id that's another agent's here ("claude" is each page's first).
const AWAY = /^\?([^/]+)\/(.+)$/;
export const awayAgent = (ref: Ref) => `?${ref.machine}/${ref.local}`;
const awayRef = (id: string): Ref | null => {
  const m = AWAY.exec(id);
  return m ? { machine: m[1], local: m[2] } : null;
};
export const isAway = (id: string) => AWAY.test(id);
// The machine an agent on a thing is on and its id there, and this page's id for one kept that way, once it knows it.
export const agentRefOf = (id: string): Ref | null => awayRef(id) || refOf(id);
export const agentHere = (id: string): string => (isAway(id) ? idHere(awayRef(id)) || id : id);
// A record's machine, as a spoke's view and the hubs' sending read it: null is this page's own.
export const recordMachine = (r: { machine?: string | null } | null | undefined): string | null => r?.machine ?? own().id;
// A workspace, page or group as your other pages know it: its id on its own machine's page, and that machine (null:
// one this page doesn't have). And which one here that is: one whose id another record had is under a new one
// (server/records.ts, `alias`); one not here yet comes under its own.
export type RecordRef = { id: string; machine: string | null };
type Named = Record<string, { id: string; machine?: string | null; alias?: string }>;
export function recordRef(kind: "workspaces" | "pages" | "groups", id: string): RecordRef {
  const r = ((state[kind] || {}) as unknown as Named)[id];
  return { id: r?.alias || id, machine: r ? recordMachine(r) : null };
}
export function recordHere(kind: "workspaces" | "pages" | "groups", ref: RecordRef): string {
  return Object.values((state[kind] || {}) as unknown as Named).find((r) => r.alias === ref.id && recordMachine(r) === ref.machine)?.id || ref.id;
}

// What the op that makes a record says of who made it.
type Maker = { post?: string | null; agent?: string | null };
function makerOf(op: Op): Maker | null {
  switch (op.t) {
    case "page.create":
    case "group.create":
      return { post: op.by?.post || null, agent: op.by?.agent || null };
    case "note.create":
      return { post: op.by?.post || null, agent: op.made || op.by?.agent || null };
    case "routine.write":
      return state.routines?.[op.rid] ? null : { post: op.thread || op.by?.post || null, agent: op.agent || op.by?.agent || null };
    case "task.add":
      return { post: op.posts?.[0]?.post || op.sent?.find((s) => s.post)?.post || null, agent: op.agent || null };
    // A post: its agent's machine; a key's (a source), the page it was posted to. A key: the page it was made on.
    case "fpost.put":
      return state.feed_posts?.[op.fid] ? null : { post: op.by?.post || null, agent: op.by?.agent || null };
    case "fsource.put":
      return state.feed_sources?.[op.sid] ? null : {};
  }
  return null;
}
// An op about to be committed: one that makes a record says its machine, unless it says one already (a record that
// came from another page, as it was made there).
export function stamp<T extends Op>(op: T): T {
  // A task, a workspace or a pipeline deleted for good: whose it was, as it goes from every page that has it
  // (server/records.ts).
  if (op.t === "task.remove" && !("machine" in op)) {
    const t = state.tasks?.[(op as Extract<Op, { t: "task.remove" }>).tid];
    return t ? { ...op, machine: recordMachine(t) } : op;
  }
  if (op.t === "workspace.remove" && !("machine" in op)) {
    const w = state.workspaces?.[(op as Extract<Op, { t: "workspace.remove" }>).wid];
    return w ? { ...op, machine: recordMachine(w) } : op;
  }
  if (op.t === "pipeline.remove" && !("machine" in op)) {
    const p = state.pipelines?.[(op as Extract<Op, { t: "pipeline.remove" }>).pid];
    return p ? { ...op, machine: recordMachine(p) } : op;
  }
  // A doc's new text says which machine's page it's written on, so two that were apart know what of each other's they have
  // (plugin/shared/notes-hubs.ts).
  if (op.t === "note.create" || op.t === "note.write" || op.t === "note.settle") op = { hub: own().id, ...op };
  if (!MADE[op.t] || "machine" in op) return op;
  if (op.t === "workspace.add") return { ...op, machine: workspaceMachine((op as Extract<Op, { t: "workspace.add" }>).folders) };
  if (op.t === "pipeline.save") {
    const { pid, workspace } = op as Extract<Op, { t: "pipeline.save" }>;
    return state.pipelines?.[pid] ? op : { ...op, machine: recordMachine(state.workspaces?.[workspace]) };
  }
  if (op.t === "talk.create") return { ...op, machine: own().id };
  if (op.t === "thread.guest") {
    const host = (op as Extract<Op, { t: "thread.guest" }>).host;
    return host ? { ...op, machine: guestMachine(host) } : op;
  }
  const who = makerOf(op);
  if (!who) return op;
  return { ...op, machine: machineFor(who), ...(op.t === "routine.write" || (op.t === "page.create" && (op as Extract<Op, { t: "page.create" }>).kind === "artifact") ? { home: own().id } : {}) };
}
// Whether a routine fires on this page: one page only, or it would fire once on each hub that keeps it. An app's rows are
// kept on one page the same way (server/api/app-data.ts). The page of the machine it belongs to; for a machine with no
// page, the page it was made on (where that machine's agents ask). One whose machine this page doesn't know of any more (removed from your account) doesn't fire anywhere.
export function firesHere(r: { machine?: string | null; home?: string | null; generation?: number; flow_home?: string | null }): boolean {
  if (r.generation && (r.flow_home || r.machine)) return (r.flow_home || r.machine) === own().id;
  // With no list signed, records stay where they are, so each fires where it is, as before there were hubs.
  if (!hubs()) return true;
  const self = own().id;
  const m = r.machine ?? null;
  if (!self || !m || m === self) return true;
  const row = storage.use(PeerTables).byMachine(m);
  if (!row) return false;
  return !row.site && (r.home ?? self) === self;
}

// A linked page keeps only the most recent runs in record sync. Ask the page
// with the clock for more. null means the source is no longer linked.
export function historyOn(r: Parameters<typeof firesHere>[0]): string | null | undefined {
  if (firesHere(r)) return undefined;
  if (r.generation && r.flow_home) return machineName(r.flow_home);
  const peer = r.machine && storage.use(PeerTables).byMachine(r.machine);
  return peer?.site ? peer.name : peer ? machineName(r.home) : null;
}

stampWith(stamp as <T>(op: T) => T);

// The records from before machines had records: each gets its machine once, by the same rules, as they were made.
// Only once this page knows its own machine (it's on an account), so none is stamped as nobody's. -> how many.
export function upgrade(): number {
  if (!own().id) return 0;
  let n = 0;
  const each = (kind: RecordKind, who: (r) => Maker) => {
    for (const [id, r] of Object.entries((state[kind] || {}) as Record<string, { machine?: string | null }>)) {
      if (r.machine !== undefined) continue;
      commit({ t: "record.machine", kind, id, machine: machineFor(who(r)) });
      n++;
    }
  };
  each("pages", (p) => ({ post: p.by?.post, agent: p.by?.agent }));
  each("notes", (x) => ({ post: x.by?.post, agent: x.made || x.by?.agent }));
  each("groups", (g) => ({ post: g.by?.post, agent: g.by?.agent }));
  each("routines", (r) => ({ post: r.thread, agent: r.agent || r.by?.agent }));
  each("tasks", (t) => ({ post: t.posts?.[0]?.post || t.sent?.find((s) => s.post)?.post, agent: t.agent }));
  for (const [id, w] of Object.entries(state.workspaces || {})) {
    if (w.machine !== undefined) continue;
    commit({ t: "record.machine", kind: "workspaces", id, machine: workspaceMachine(w.folders) });
    n++;
  }
  each("talks", () => ({}));
  for (const [id, g] of Object.entries(state.thread_guests || {})) {
    if (g.machine !== undefined) continue;
    commit({ t: "record.machine", kind: "thread_guests", id, machine: guestMachine(g.host) });
    n++;
  }
  if (n) log(`machines: ${n} record${n === 1 ? "" : "s"} from before records had machines now say whose they are`);
  return n;
}
