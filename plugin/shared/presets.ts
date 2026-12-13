// The composer's presets (Prefs.presets, types/server.ts): the picks a thread starts with, each under a bird's name,
// which the threads it starts take with a number ("gannet 9": presetName). Kept with the person's account,
// so their phone and their Mac have the same ones.
import { BIRDS } from "./ids.ts";
import type { Preset } from "./types.ts";

// The settings a preset is, without its name: two presets that are the same are one.
export const PRESET_PICKS = ["agent", "model", "effort", "mode", "ws", "branch", "where", "vis"] as const;
export const samePreset = (a: Partial<Preset>, b: Partial<Preset>): boolean => PRESET_PICKS.every((k) => (a[k] || "") === (b[k] || ""));
// The most a person keeps; saving one more lets the one used longest ago go.
export const MAX_PRESETS = 40;
// What `preset_used` keys an agent that starts the same way every time by, and a thread of yours.
export const agentPresetKey = (agent: string): string => `agent:${agent}`;
export const YOU_PRESET = "~you";

// A bird for a new preset: one no other preset has, nor an open thread (`taken`, their names), so "gannet" in a
// thread's name means one preset. From the birds threads are named after, starting at a random one.
export function presetBird(presets: Pick<Preset, "bird">[], taken: Iterable<string> = [], start = Math.floor(Math.random() * BIRDS.length)): string {
  const used = new Set([...presets.map((p) => p.bird), ...[...taken].map((t) => String(t).split(" ")[0])]);
  for (let i = 0; i < BIRDS.length; i++) {
    const b = BIRDS[(start + i) % BIRDS.length];
    if (!used.has(b)) return b;
  }
  return BIRDS[start % BIRDS.length];
}

// A thread started from a preset: its bird and the next number no thread of these (`labels`) has had with it.
export function presetName(bird: string, labels: Iterable<string>): string {
  let n = 0;
  for (const l of labels) {
    const m = String(l || "").match(/^(\S+) (\d+)$/);
    if (m && m[1] === bird) n = Math.max(n, Number(m[2]));
  }
  return `${bird} ${n + 1}`;
}
