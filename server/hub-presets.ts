// Your composer's presets on every one of your hubs (plugin/shared/presets.ts, design/hubs-and-spokes.md): one saved,
// renamed or taken out on one hub's page is on, renamed or off the others, and the last used is first on all of them.
//
// - What goes: this page's person's presets, when each was last used, and the ones gone lately (so a hub that still
//   has one doesn't bring it back). Every page names another machine's agents its own way ("claude" on one is
//   "beta~claude" on the other), so an agent goes as its machine and its id there (core/machines.ts, refOf), and a
//   workspace, page or group by the id it has on its own machine's page (recordRef).
// - Taken: merged with the ones here (mergePresets), by this page's ids. One whose agent's machine this page doesn't
//   know yet is left, and the sender told (`missed`), so it sends them again once something changes.
// - Sent soon after they change here, by your hand or as another hub told it, to each of your hubs linked to this one;
//   again only once something changed since that page last took them, or once it said hello again. One that couldn't be
//   reached gets them a minute later, three times, then as it's next heard from. Never to a spoke, whose page has its
//   own machine's agents only.

import { agentPresetKey, mergePresets, presetId, presetNameFrom, YOU_PRESET } from "../plugin/shared/presets.ts";
import type { PresetBook } from "../plugin/shared/presets.ts";
import { canonical } from "../plugin/shared/signed.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import type { Iso, Preset } from "../plugin/shared/types.ts";
import type { RecordRef, Ref } from "./core/machines.ts";

export const PRESETS_PATH = "/api/cli/mesh/presets";

// A preset as it goes: its agent by its machine, its workspace and where it goes by their own ids, and its last use.
type Going = Omit<Preset, "agent" | "ws" | "where"> & { id: string; agent: Ref; ws?: RecordRef; page?: RecordRef; group?: RecordRef; used: Iso };
export interface SharedPresets {
  presets: Going[];
  gone: Record<string, Iso>;
  // When a thread last started from an agent that starts the same way every time, and from You.
  agents: { agent: Ref; at: Iso }[];
  you?: Iso;
}

interface Deps {
  // Your other machines' pages, linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // Whether a machine is a hub, as the list this page's machine keeps says.
  isHub: (machine: string) => boolean;
  // This page's person's presets as it keeps them (null while it isn't a hub), and another hub's merged with them.
  book: () => PresetBook | null;
  merge: (theirs: PresetBook) => void;
  // How this page names what a preset picks, and the other way round (core/machines.ts).
  names: {
    refOf: (agent: string) => Ref | null;
    idHere: (ref: Ref) => string | null;
    recordRef: (kind: "workspaces" | "pages" | "groups", id: string) => RecordRef;
    recordHere: (kind: "workspaces" | "pages" | "groups", ref: RecordRef) => string;
  };
  log: (line: string) => void;
}

const isTime = (v: unknown): v is Iso => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isText = (v: unknown, max: number): v is string => typeof v === "string" && !!v && v.length <= max;
const refFrom = (v: unknown): Ref | null => {
  const r = v as Ref | null;
  return r && typeof r === "object" && isText(r.machine, 200) && isText(r.local, 200) ? { machine: r.machine, local: r.local } : null;
};
const recordFrom = (v: unknown): RecordRef | null => {
  const r = v as RecordRef | null;
  return r && typeof r === "object" && isText(r.id, 200) ? { id: r.id, machine: isText(r.machine, 200) ? r.machine : null } : null;
};

export function createHubPresets(d: Deps) {
  const { refOf, idHere, recordRef, recordHere } = d.names;

  // ---------- what goes ----------
  function share(): SharedPresets | null {
    const b = d.book();
    if (!b) return null;
    const presets: Going[] = [];
    // `vis`: who sees it, on one saved while threads were public or private. It says nothing now, and no hub takes it.
    for (const { agent, ws, where, vis: _, ...p } of b.list as (Preset & { vis?: unknown })[]) {
      // An agent on a machine that isn't one of yours (or any more): only this page knows it.
      const ref = refOf(agent);
      if (!ref) continue;
      const group = where?.startsWith("group:") ? where.slice(6) : "";
      presets.push({
        ...p,
        id: presetId(p),
        agent: ref,
        ...(ws ? { ws: recordRef("workspaces", ws) } : {}),
        ...(group ? { group: recordRef("groups", group) } : where ? { page: recordRef("pages", where) } : {}),
        used: b.used[p.bird] || p.made,
      });
    }
    const agents = Object.entries(b.used).flatMap(([k, at]) => {
      const ref = k.startsWith("agent:") ? refOf(k.slice("agent:".length)) : null;
      return ref ? [{ agent: ref, at }] : [];
    });
    agents.sort((x, y) => canonical(x.agent).localeCompare(canonical(y.agent)));
    return { presets, gone: b.gone, agents, ...(b.used[YOU_PRESET] ? { you: b.used[YOU_PRESET] } : {}) };
  }

  // ---------- what another hub sent ----------
  // Its presets by this page's ids; `missed`, those whose agent's machine this page doesn't know.
  function read(body: unknown): { book: PresetBook; missed: number } {
    const b = (body && typeof body === "object" ? body : {}) as Partial<Record<keyof SharedPresets, unknown>>;
    const book: PresetBook = { list: [], used: {}, gone: {} };
    let missed = 0;
    for (const x of Array.isArray(b.presets) ? (b.presets as Partial<Going>[]) : []) {
      const ref = refFrom(x?.agent);
      if (!ref || !isText(x.id, 100) || !x.bird || presetNameFrom(x.bird) !== x.bird || !isTime(x.made)) continue;
      const agent = idHere(ref);
      if (!agent) {
        missed++;
        continue;
      }
      const p: Preset = { id: x.id, bird: x.bird, agent, made: x.made };
      if (Number.isInteger(x.rebirds) && x.rebirds > 0) p.rebirds = x.rebirds;
      for (const k of ["model", "effort", "mode"] as const) if (isText(x[k], 200)) p[k] = x[k];
      if (isText(x.branch, 300)) p.branch = x.branch;
      const [ws, page, group] = [recordFrom(x.ws), recordFrom(x.page), recordFrom(x.group)];
      if (ws) p.ws = recordHere("workspaces", ws);
      if (group) p.where = `group:${recordHere("groups", group)}`;
      else if (page) p.where = recordHere("pages", page);
      book.list.push(p);
      if (isTime(x.used)) book.used[p.bird] = x.used;
    }
    for (const [id, at] of Object.entries(b.gone && typeof b.gone === "object" ? b.gone : {})) if (isText(id, 100) && isTime(at)) book.gone[id] = at;
    for (const x of Array.isArray(b.agents) ? (b.agents as Partial<SharedPresets["agents"][number]>[]) : []) {
      const ref = refFrom(x?.agent);
      const agent = ref && idHere(ref);
      if (agent && isTime(x.at)) book.used[agentPresetKey(agent)] = x.at;
    }
    if (isTime(b.you)) book.used[YOU_PRESET] = b.you;
    return { book, missed };
  }
  // Another hub's (`from`, its name here), merged with the ones here. -> whether that changed any, and how many it
  // couldn't take; null while this page isn't a hub.
  function take(body: unknown, from: string): { took: boolean; missed: number } | null {
    const mine = d.book();
    if (!mine) return null;
    const { book, missed } = read(body);
    const took = canonical(mergePresets(mine, book, new Date().toISOString())) !== canonical(mine);
    if (took) d.merge(book);
    // It has what this page has now: nothing to send it back. Else it gets this page's, as do the others.
    const sig = canonical(share());
    if (!missed && sig === canonical(body)) sent.set(from, sig);
    soon();
    return { took, missed };
  }

  // ---------- sending ----------
  // The pages that take them: your other hubs' that have one, linked over iroh.
  const pages = () => d.peers().filter((r) => r.site && r.key && r.machine && d.isHub(r.machine));
  // What each page last took from this one (canonical), since this page started.
  const sent = new Map<string, string>();
  const busy = new Set<string>();
  const again = new Set<string>();
  const missed: Record<string, number> = {};
  async function sendTo(row: PeerRow): Promise<void> {
    const s = share();
    if (!s) return;
    const sig = canonical(s);
    if (sent.get(row.name) === sig) return;
    if (busy.has(row.name)) return void again.add(row.name);
    busy.add(row.name);
    try {
      const r = await d.fetch(row, PRESETS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(s), signal: AbortSignal.timeout(30e3) });
      if (r.status >= 500) throw new Error(`its page answered ${r.status}`);
      delete missed[row.name];
      // Older code (404), or not a hub there yet (it has no list you signed): they go again as one next changes here, or
      // that page says hello. So do the ones whose agent's machine that page doesn't know yet.
      if (!r.ok) return void d.log(`presets: ${row.name}'s page didn't take this page's presets (${r.status})`);
      const left = Number(((await r.json().catch(() => null)) as { missed?: unknown } | null)?.missed) || 0;
      if (left) d.log(`presets: ${row.name}'s page doesn't know the machine of ${left} of this page's presets yet`);
      else sent.set(row.name, sig);
    } catch (e) {
      const n = (missed[row.name] = (missed[row.name] || 0) + 1);
      d.log(`presets: couldn't send ${row.name}'s page this page's presets (${e.cause?.message || e.message}): ${n <= 3 ? "again in a minute" : "again once it's back"}`);
      if (n <= 3) soon(60e3);
    } finally {
      busy.delete(row.name);
      if (again.delete(row.name)) soon(0);
    }
  }
  // Sent once, soon (`ms`): a sooner send than the one due takes its place.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = 0;
  function soon(ms = 1000): void {
    if (timer && due <= Date.now() + ms) return;
    if (timer) clearTimeout(timer);
    due = Date.now() + ms;
    timer = setTimeout(() => {
      timer = null;
      for (const row of pages()) void sendTo(row);
    }, ms);
    timer.unref?.();
  }
  // A page said hello again (it restarted, or linked anew): it gets them again, as it may not have them.
  const forget = (name?: string) => (name ? sent.delete(name) : sent.clear());
  return { share, take, sendTo, soon, forget };
}
