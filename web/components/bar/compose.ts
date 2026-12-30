// What the composer has picked (app.ts S.agentPick, S.wsPick, S.pagePick, S.modelPick, S.effortPick, S.branchPick,
// S.taskPicks), shared by the composer and the filter bar that narrows it.
import { create } from "zustand";
import type { Preset } from "../../../plugin/shared/types.ts";

// The composer starts with what you last posted with, in this browser: the agent, the workspace, each agent's
// model, effort and mode, each folder's branch, and the design system (Artifacts' New). A pick that no
// longer fits (an agent gone, a branch deleted, a mode its agent doesn't offer) falls back to the
// default, as the composer reads it.
const COMPOSE_KEY = "agentbook.compose";
// Only an explicit mode pick writes this key. A tab saving its workspace or agent can't overwrite another tab's mode.
const MODE_PREFIX = COMPOSE_KEY + ".mode.";
const COMPOSE_PICKS = { agentPick: "string", wsPick: "string", gatewayPick: "object", modelPick: "object", effortPick: "object", modePick: "object", branchPick: "object", designPick: "string" } as const;

// The workspace picker's row for an agent whose app has agentbook as a channel (Hermes's): the app's own gateway.
export const GATEWAY_WS = "~gateway";

// What's picked in a box that keeps its picks for it alone, as a preset keeps a thread's settings: only what's picked there.
// One a task is written in has two more: the person it's for, by username, instead of an agent, and its day ("2027-01-08").
// "" for none.
export type BoxPicks = Partial<Omit<Preset, "bird" | "made" | "ws">> & { ws?: string | null; person?: string; day?: string };

export interface ComposePicks {
  // The workspace picked in the composer, or "" for none; null: not picked yet.
  wsPick: string | null;
  // Per agent whose app has agentbook as a channel: whether its threads go to the app's gateway. They do until you pick
  // a workspace, or none, for that agent (false), and again once you pick the gateway.
  gatewayPick: Record<string, boolean>;
  // The agent picked in the feed's composer ("~you": a thread of yours).
  agentPick: string | null;
  // A task's, a worktree's or a routine's own composer, on its page: its key ("<task>", "wip:<id>", "routine:<key>")
  // -> { agent, ws } picked there, and for a task that says how it starts, the rest too. A box a task is written in
  // (../tasks/picks.tsx): its key ("task-new") -> everything picked there.
  taskPicks: Record<string, BoxPicks>;
  // An explicit choice per draft while the app is open. The same settings can belong to presets for different pages.
  presetPick: Record<string, string>;
  // Where the composer's thread goes: "" your feed, a page's id, or a group's as "group:<id>".
  pagePick: string;
  // The model picked, per agent ("" for its default).
  modelPick: Record<string, string>;
  // The effort picked, per agent ("" for its model's default).
  effortPick: Record<string, string>;
  // The mode picked, per agent ("" for Auto), Full access included.
  modePick: Record<string, string>;
  // The branch picked, per folder: its menu's value ("" for the folder's branch).
  branchPick: Record<string, string>;
  // The design system a new page, canvas, deck or dashboard is drawn with, by its id ("" for none).
  designPick: string;
}

// What this browser kept, as the old page kept it.
function loadCompose(): Partial<ComposePicks> {
  try {
    const saved = (JSON.parse(localStorage.getItem(COMPOSE_KEY) || "null") || {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, type] of Object.entries(COMPOSE_PICKS)) if (saved[k] != null && typeof saved[k] === type) out[k] = saved[k];
    return out as Partial<ComposePicks>;
  } catch {
    return {};
  }
}
function savedModes(legacy: ComposePicks["modePick"] = {}) {
  const modes = { ...legacy };
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(MODE_PREFIX)) modes[key.slice(MODE_PREFIX.length)] = localStorage.getItem(key) ?? "";
    }
  } catch {}
  return modes;
}
function saveCompose(s: ComposePicks) {
  try {
    localStorage.setItem(COMPOSE_KEY, JSON.stringify(Object.fromEntries(Object.keys(COMPOSE_PICKS).map((k) => [k, s[k as keyof ComposePicks]]))));
  } catch {}
}

export const useCompose = create<ComposePicks>(() => {
  const saved = loadCompose();
  return { wsPick: null, gatewayPick: {}, agentPick: null, taskPicks: {}, presetPick: {}, pagePick: "", modelPick: {}, effortPick: {}, branchPick: {}, designPick: "", ...saved, modePick: savedModes(saved.modePick) };
});
export const getCompose = useCompose.getState;
// Pick something, and keep what's kept.
export function setCompose(p: Partial<ComposePicks> | ((s: ComposePicks) => Partial<ComposePicks>)) {
  useCompose.setState(p);
  saveCompose(useCompose.getState());
}
// A box's own picks: some more of them, or none any more.
export const setBoxPicks = (box: string, p: BoxPicks) => setCompose((s) => ({ taskPicks: { ...s.taskPicks, [box]: { ...s.taskPicks[box], ...p } } }));
export function dropBoxPicks(box: string) {
  const { [box]: had, ...taskPicks } = getCompose().taskPicks;
  if (had) setCompose({ taskPicks });
}
export function setComposeMode(agent: string, mode: string) {
  try {
    localStorage.setItem(MODE_PREFIX + agent, mode);
  } catch {}
  setCompose((s) => ({ modePick: { ...s.modePick, [agent]: mode } }));
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.storageArea === localStorage && (event.key === null || event.key?.startsWith(MODE_PREFIX))) {
      useCompose.setState({ modePick: savedModes(loadCompose().modePick) });
    }
  });
}
