import { nestsUnder } from "./subs.ts";
import type { AgentRow, GroupRow, LaunchRow, MachineRow, NoteRow, PageRow, Thread } from "./types.ts";

// The pipeline's run a thread has a step of, which has the row and is what's counted in the sidebar's places.
export const runOf = <T extends Pick<Thread, "pipeline" | "started_from">>(s: T, rows: Record<string, T>): T | null => (rows[s.started_from || ""]?.pipeline ? rows[s.started_from!] : null);

// Agents to list under Agents in the sidebar: active ones that have at least one non-archived, non-hidden thread
// (or a thread currently launching), plus whichever agent's profile or thread is currently open. While picking which
// agents are active (`editing`), all of your own agents show as switches regardless of threads.
export function sidebarAgents(
  ordered: AgentRow[],
  rows: Record<string, Pick<Thread, "agent" | "archived" | "hidden">>,
  {
    launches = [],
    editing = false,
    shutAll = false,
    has = () => false,
  }: {
    launches?: Pick<LaunchRow, "agent" | "post" | "error">[];
    editing?: boolean;
    shutAll?: boolean;
    has?: (a: AgentRow) => boolean;
  } = {},
): AgentRow[] {
  const active = new Set<string>();
  for (const s of Object.values(rows)) {
    if (s.agent && !s.archived && !s.hidden) active.add(s.agent);
  }
  for (const l of launches) {
    if (l.agent && !l.post && !l.error) active.add(l.agent);
  }
  const hidden = (a: AgentRow) => a.mine !== false && !!a.hidden;
  return ordered.filter((a) => {
    if (shutAll) return !hidden(a) && has(a);
    // A machine logged out (Disconnect, Unlink) keeps its threads, but its agents take nothing more, so they stay off
    // the list as they do off the Agents tab, unless you're on one's profile or thread. A machine that logs in again
    // with a new store comes back as a new machine of the same name, and its agents would show twice. So does one its
    // runtime no longer has (deleted from OpenClaw).
    if (a.machine_gone || a.gone) return !editing && has(a);
    if (editing && a.mine !== false) return true;
    if (hidden(a)) return false;
    return active.has(a.id) || !!a.working || has(a);
  });
}

// Your machines, for the sidebar to list under Machines, each with its threads going: the ones that run or wait on you
// (`live`, `needs`), not archived or hidden, and the one you're on (`here`) whatever it's doing, so it doesn't go from
// under you as its turn ends. A thread is on its agent's machine: for an OpenClaw agent, its gateway's (`host`) when
// that's a machine of yours too. A subthread goes under its parent when that's listed. They're in their agents' order,
// by name, so a row stays where it is as others come and go; an agent's, the ones that need you first, then the newest.
// This page's machine is first, then yours by name, with or without threads; then other people's, only while a thread of
// theirs you can see is going. An agent you've hidden, and one that's gone with its machine (logged out, so its machine
// linked again under the same name would list it twice) or from its runtime, has none here but the one you're on. A
// pipeline's run is no agent's: it goes on the machine it runs on, over the agents'.
export interface MachineThreads<T> {
  name: string;
  owner: string; // whose it is, when it isn't yours
  machine: MachineRow | null;
  threads: T[];
  live: number;
  needs: number;
  syncing: boolean;
}
type MachineThread = PlaceThread & Pick<Thread, "agent" | "machine" | "pipeline" | "mine" | "owner">;
export function sidebarMachines<T extends MachineThread>(
  rows: Record<string, T>,
  { agents = [], machines = [], machine = "" }: { agents?: AgentRow[]; machines?: MachineRow[]; machine?: string | null },
  { live, needs, here = null }: { live: (s: T) => boolean; needs: (s: T) => boolean; here?: T | null },
): MachineThreads<T>[] {
  const mine = machines.filter((m) => m.mine);
  const names = new Set(mine.map((m) => m.name));
  const byId = new Map(agents.map((a) => [a.id, a]));
  const groups = new Map<string, MachineThreads<T> & { all: T[] }>();
  const group = (name: string, owner = "") => {
    const key = `${owner}\n${name}`;
    if (!groups.has(key)) groups.set(key, { name, owner, machine: owner ? null : mine.find((m) => m.name === name) || null, threads: [], live: 0, needs: 0, syncing: false, all: [] });
    return groups.get(key)!;
  };
  for (const m of mine) group(m.name);
  const placeOf = (a: AgentRow, s?: T) => (a.mine === false ? { name: s?.machine || a.machine || "", owner: a.owner || "" } : { name: a.host && names.has(a.host) ? a.host : s?.machine || a.machine || machine || "", owner: "" });
  for (const a of agents) if (a.syncing && a.mine !== false && names.has(placeOf(a).name)) group(placeOf(a).name).syncing = true;
  const going = Object.values(rows).filter((s) => !s.archived && !s.hidden && !s.finished && !runOf(s, rows) && (live(s) || needs(s)));
  if (here && !going.some((s) => s.id === here.id)) going.push(here);
  for (const s of going) {
    const a = s.agent ? byId.get(s.agent) : null;
    if (s.pipeline && s.machine) group(s.machine, s.mine === false ? s.owner || "" : "").all.push(s);
    if (!a || (s.id !== here?.id && (a.gone || a.machine_gone || (a.mine !== false && a.hidden)))) continue;
    const at = placeOf(a, s);
    if (at.name && (a.mine !== false || at.owner)) group(at.name, at.owner).all.push(s);
  }
  const nameOf = (s: T) => byId.get(s.agent!)?.name || "";
  for (const g of groups.values()) {
    const ids = new Set(g.all.map((s) => s.id));
    const counted = g.all.filter((s) => !runOf(s, rows));
    g.live = counted.filter((s) => live(s)).length;
    g.needs = counted.filter((s) => needs(s)).length;
    g.threads = g.all
      .filter((s) => s.id === here?.id || !nestsUnder(s as unknown as Thread, (p) => ids.has(p)))
      .sort((x, y) => nameOf(x).localeCompare(nameOf(y)) || String(x.agent).localeCompare(String(y.agent)) || Number(needs(y)) - Number(needs(x)) || String(y.started || "").localeCompare(String(x.started || "")));
  }
  return [...groups.values()]
    .sort((x, y) => Number(!!x.owner) - Number(!!y.owner) || Number(y.name === machine) - Number(x.name === machine) || x.name.localeCompare(y.name) || x.owner.localeCompare(y.owner))
    .map(({ all: _, ...g }) => g);
}

// The groups and artifacts (docs, pages, dashboards, apps) your agents are working on, for the sidebar to list under
// Groups and Artifacts: each with a thread on it that runs or waits on you (`live`, `needs`), not archived or hidden.
// A thread is on the page it started from or last changed (`page`), in its group (`group`), and on the notes it's tied
// to (a note's `linked`: it made it, named it, edited it last, or commented or suggested in it; reading one isn't
// working on it). A subthread goes under its parent when that's on the place too. Places with threads running come
// first, then the one whose threads moved last; their threads, the ones that need you first. Archived places don't show.
export type PlaceKind = "group" | "page" | "dashboard" | "artifact" | "note";
export interface Place<T> {
  kind: PlaceKind;
  id: string;
  threads: T[];
  live: number;
  needs: number;
}
// A place as sidebarPlaces reads it: its id, whether it's archived, and what else of it `K` names.
type PlaceRow<R extends { id: string }, K extends keyof R = never> = Pick<R, "id"> & Partial<Pick<R, K | ("archived" & keyof R)>>;
type PlaceThread = Pick<Thread, "pipeline" | "id" | "page" | "group" | "archived" | "hidden" | "updated" | "started" | "effective" | "finished" | "open_questions" | "started_from" | "guest_of">;
export function sidebarPlaces<T extends PlaceThread>(
  rows: Record<string, T>,
  { pages = [], groups = [], notes = [] }: { pages?: PlaceRow<PageRow, "kind">[]; groups?: PlaceRow<GroupRow>[]; notes?: PlaceRow<NoteRow, "linked">[] },
  { live, needs }: { live: (s: T) => boolean; needs: (s: T) => boolean },
): { group: Place<T>[]; artifact: Place<T>[] } {
  const going = Object.values(rows).filter((s) => !s.archived && !s.hidden && !s.finished && !runOf(s, rows) && (live(s) || needs(s)));
  const byPage = new Map<string, T[]>();
  const byGroup = new Map<string, T[]>();
  const byId = new Map<string, T>();
  const add = (m: Map<string, T[]>, k: string | null | undefined, s: T) => k && m.set(k, [...(m.get(k) || []), s]);
  for (const s of going) {
    add(byPage, s.page, s);
    add(byGroup, s.group, s);
    byId.set(s.id, s);
  }
  const moved = (s: T) => String(s.updated || s.started || "");
  const place = (kind: PlaceKind, id: string, on: T[] | undefined): Place<T> | null => {
    if (!on?.length) return null;
    const ids = new Set(on.map((s) => s.id));
    const threads = on.filter((s) => !nestsUnder(s as Thread, (p) => ids.has(p))).sort((x, y) => Number(needs(y)) - Number(needs(x)) || moved(y).localeCompare(moved(x)));
    return { kind, id, threads, live: on.filter(live).length, needs: on.filter(needs).length };
  };
  const last = (p: Place<T>) => p.threads.map(moved).sort().pop() || "";
  const order = (list: (Place<T> | null)[]) => (list.filter(Boolean) as Place<T>[]).sort((x, y) => Number(!!y.live) - Number(!!x.live) || last(y).localeCompare(last(x)));
  const open = <X extends { archived?: unknown }>(list: X[]) => list.filter((x) => !x.archived);
  return {
    group: order(open(groups).map((g) => place("group", g.id, byGroup.get(g.id)))),
    artifact: order([
      ...open(pages).map((p) => place(p.kind || "page", p.id, byPage.get(p.id))),
      ...open(notes).map((n) => place("note", n.id, (n.linked || []).map((id) => byId.get(id)).filter((s): s is T => !!s))),
    ]),
  };
}
