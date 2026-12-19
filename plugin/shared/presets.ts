// The composer's presets (Prefs.presets, types/server.ts): the picks a thread starts with, each under a name (`bird`):
// a bird's until its person gives it another (preset.rename), which the threads it starts take with a number
// ("gannet 9", "Reviewer 2": presetName). Kept with the person's account,
// so their phone and their Mac have the same ones, on every hub of theirs (mergePresets, server/hub-presets.ts).
import { BIRDS } from "./ids.ts";
import type { Iso, Prefs, Preset } from "./types.ts";

// The settings a preset is, without its name: two presets that are the same are one.
export const PRESET_PICKS = ["agent", "model", "effort", "mode", "ws", "branch", "where", "vis"] as const;
export const samePreset = (a: Partial<Preset>, b: Partial<Preset>): boolean => PRESET_PICKS.every((k) => (a[k] || "") === (b[k] || ""));
// The most a person keeps; saving one more lets the one used longest ago go.
export const MAX_PRESETS = 40;
// What `preset_used` keys an agent that starts the same way every time by, and a thread of yours.
export const agentPresetKey = (agent: string): string => `agent:${agent}`;
export const YOU_PRESET = "~you";

// A preset's name as it's kept (`v`: what someone typed, or another page sent), or null when it can't be one: up to 32
// letters, numbers, spaces, "-", "." and "_", a letter or number at both ends, so a message can name it, or a thread it
// started, with an @ or in a sentence. Not one every object has ("constructor"): `preset_used` is keyed by it.
export const PRESET_NAME_MAX = 32;
export function presetNameFrom(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 200) return null;
  const name = v.normalize("NFC").trim().replace(/ {2,}/g, " ");
  return name.length <= PRESET_NAME_MAX && /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N} ._-]*[\p{L}\p{M}\p{N}])?$/u.test(name) && !(name in {}) ? name : null;
}
// Two presets' names are one in any case, as an @ reads them.
export const samePresetName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

// A bird for a new preset: one no other preset has, nor an open thread (`taken`, their names), so "gannet" in a
// thread's name means one preset. From the birds threads are named after, starting at a random one.
export function presetBird(presets: Pick<Preset, "bird">[], taken: Iterable<string> = [], start = Math.floor(Math.random() * BIRDS.length)): string {
  const used = new Set([...presets.map((p) => p.bird.toLowerCase()), ...[...taken].map((t) => String(t).split(" ")[0])]);
  for (let i = 0; i < BIRDS.length; i++) {
    const b = BIRDS[(start + i) % BIRDS.length];
    if (!used.has(b)) return b;
  }
  return BIRDS[start % BIRDS.length];
}

// A thread started from a preset: its name and the next number no thread of these (`labels`) has had with it.
export function presetName(bird: string, labels: Iterable<string>): string {
  let n = 0;
  for (const l of labels) {
    const m = String(l || "").match(/^(.+) (\d+)$/);
    if (m && samePresetName(m[1], bird)) n = Math.max(n, Number(m[2]));
  }
  return `${bird} ${n + 1}`;
}

// ---------- where a preset works ----------
// What a branch pick asks a start for: "tree", a new worktree; "in:<branch>", one on that branch; else the folder as it
// stands.
export function branchRequest(value: string): { worktree?: boolean; branch?: string } {
  if (value === "tree") return { worktree: true };
  if (value.startsWith("in:")) return { worktree: true, branch: value.slice(3) };
  return {};
}
// Where a preset brought into a thread works: in its workspace (one of `workspaces`), as the feed's composer starts it
// there (that workspace's checkout on the agent's machine, `machine`, on the branch the preset keeps, else a clone of its
// repo), not in the thread's folder. Null when it keeps none, or the workspace can't be had on that machine (not checked
// out there, no repo to clone).
export function presetHomeIn<W extends { id: string; repo?: string | null; url?: string | null; checkouts: { machine: string; root: string }[] }>(p: Pick<Preset, "ws" | "branch">, workspaces: W[], machine: string | null | undefined) {
  const ws = p.ws ? workspaces.find((w) => w.id === p.ws) : null;
  const here = ws?.checkouts.find((c) => c.machine === machine);
  const clone = here ? null : ws?.url || ws?.repo || null;
  if (!ws || (!here && !clone)) return null;
  return { ws, root: here?.root || null, clone, branch: here ? p.branch || "" : "" };
}
// What a start takes for it (/api/launch, /api/sessions/:id/guests): the folder with its branch, or the clone.
export const placeRequest = (home: { root: string | null; clone: string | null; branch: string } | null): { root?: string; clone?: string; worktree?: boolean; branch?: string } =>
  !home ? {} : home.root ? { root: home.root, ...branchRequest(home.branch) } : { clone: home.clone };

// ---------- the same presets on every hub ----------
// A person's presets as a page keeps them: the list, when a thread last started from each, and the ones gone lately,
// by id with when, so a hub that still has one doesn't bring it back.
export interface PresetBook {
  list: Preset[];
  used: Record<string, Iso>;
  gone: Record<string, Iso>;
}
export const bookOf = (p: Prefs | null | undefined): PresetBook => ({ list: p?.presets || [], used: p?.preset_used || {}, gone: p?.preset_gone || {} });
// A preset's id, the same on every hub whatever its bird. One saved before they had ids: when it was made, and its
// bird then (its id is written on it before another bird ever is: mergePresets).
export const presetId = (p: Pick<Preset, "id" | "made" | "bird">): string => p.id || `${p.made}/${p.bird}`;
// How many of those gone are remembered: the latest.
const GONE_KEPT = 400;
export function presetGone(gone: Record<string, Iso>, id: string, at: Iso): void {
  if (!(gone[id] >= at)) gone[id] = at;
  const ids = Object.keys(gone);
  if (ids.length > GONE_KEPT) for (const old of ids.sort((a, b) => gone[a].localeCompare(gone[b]) || a.localeCompare(b)).slice(0, ids.length - GONE_KEPT)) delete gone[old];
}
const later = (a: Iso | undefined, b: Iso | undefined): Iso => ((a || "") >= (b || "") ? a || "" : b || "");

// Two hubs' presets as one, the same whichever hub works it out: each either has, but those gone on one. The same
// settings saved on both are one, the first made. Two with one name (a first preset is offered the same bird on every
// hub) keep both, the one made later under another bird. Past the most kept, the ones used longest ago go.
export function mergePresets(mine: PresetBook, theirs: PresetBook, now: Iso): PresetBook {
  const gone = { ...mine.gone };
  for (const [id, at] of Object.entries(theirs.gone)) presetGone(gone, id, at);
  const byId = new Map<string, { p: Preset; used: Iso }>();
  for (const from of [mine, theirs]) {
    for (const x of from.list) {
      const id = presetId(x);
      if (gone[id]) continue;
      const used = from.used[x.bird] || x.made;
      const had = byId.get(id);
      if (!had) byId.set(id, { p: { ...x, id }, used });
      else {
        // Given another name on one of them (renamed, or another bird below): the one given last.
        const [a, b] = [had.p.rebirds || 0, x.rebirds || 0];
        if (b > a || (b === a && x.bird < had.p.bird)) had.p = { ...had.p, bird: x.bird, ...(b ? { rebirds: b } : {}) };
        had.used = later(had.used, used);
      }
    }
  }
  let kept: { p: Preset; used: Iso }[] = [];
  for (const x of [...byId.values()].sort((a, b) => a.p.made.localeCompare(b.p.made) || a.p.id.localeCompare(b.p.id))) {
    const same = kept.find((k) => samePreset(k.p, x.p));
    if (same) {
      same.used = later(same.used, x.used);
      presetGone(gone, x.p.id, now);
    } else kept.push(x);
  }
  while (kept.length > MAX_PRESETS) {
    const old = kept.reduce((a, b) => (a.used <= b.used ? a : b));
    kept = kept.filter((k) => k !== old);
    presetGone(gone, old.p.id, now);
  }
  const birds = new Set<string>();
  for (const x of kept) {
    if (birds.has(x.p.bird.toLowerCase())) x.p = { ...x.p, bird: presetBird(kept.map((k) => k.p), [], BIRDS.indexOf(x.p.bird) + 1), rebirds: (x.p.rebirds || 0) + 1 };
    birds.add(x.p.bird.toLowerCase());
  }
  const used: Record<string, Iso> = {};
  for (const from of [mine, theirs]) for (const [k, at] of Object.entries(from.used)) if (k === YOU_PRESET || k.startsWith("agent:")) used[k] = later(used[k], at);
  for (const x of kept) used[x.p.bird] = x.used;
  return { list: kept.map((x) => x.p), used, gone };
}
