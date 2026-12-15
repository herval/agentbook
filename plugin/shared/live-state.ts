// What readers set in a live block (server/live-block.ts): a page's html widget, a dashboard's html panel, or a doc's
// figure. One JSON value for each, on the record of the page (by the widget's id) or the doc (by the file's name), so it
// travels with it between your agentbooks. It isn't a version and isn't news: the page's version, and when it was last
// updated, stay as they were.

import type { Iso } from "./types.ts";

export interface LiveState {
  v: unknown;
  at: Iso;
  // Who set it: a username.
  by?: string;
}
export type LiveStates = Record<string, LiveState>;

export const STATE_BYTES = 16 * 1024; // one block's
export const STATES_BYTES = 256 * 1024; // all of a page's or a doc's

const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v ?? null)).length;
// What's wrong with a block's new state, or null. `had`: the others' it goes beside.
export function stateProblem(v: unknown, id: string, had: LiveStates | undefined): string | null {
  if (v === undefined) return "Give its state: a JSON value, or null for none.";
  if (size(v) > STATE_BYTES) return "A block's state may be up to 16 KB: keep what was picked, not what's worked out from it.";
  const others = Object.entries(had || {}).reduce((n, [k, s]) => n + (k === id ? 0 : size(s.v)), 0);
  return others + size(v) > STATES_BYTES ? "The blocks here keep 256 KB together already." : null;
}
// The states with one block's set, or taken off (null).
export function withState(had: LiveStates | undefined, id: string, v: unknown, at: Iso, by?: string | null): LiveStates {
  const out = { ...(had || {}) };
  delete out[id];
  if (v !== null && v !== undefined) out[id] = { v, at, ...(by ? { by } : {}) };
  return out;
}
// Only those of the blocks still there.
export const statesOf = (had: LiveStates | undefined, ids: string[]): LiveStates => Object.fromEntries(Object.entries(had || {}).filter(([k]) => ids.includes(k)));
