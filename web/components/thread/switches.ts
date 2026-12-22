// What a thread runs on and whether that switches from here: what its reply box's chips (Switch.tsx) and Chrome's side
// panel (extension/composer.tsx) ask of a thread before they offer a model, an effort or a mode.
import { drivenBy, kindCaps } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agentOf } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import type { Mode } from "../../../plugin/shared/runtimes.ts";

export const capsOf = (s: Thread) => drivenBy(s)?.caps || kindCaps(agentOf(s.agent).kind);

// Whether its model, effort and mode switch from here: a thread its runtime drives (Codex's), or a Claude Code session
// in the background or one that ended, which agentbook wakes or resumes on them, for its owner. One open in
// a terminal (or Claude Desktop) switches there, and one in the cloud on its cloud's page.
export function switchesHere(s: Thread) {
  if (s.cloud || s.rt?.kind === "cloud" || s.mine === false) return false;
  if (drivenBy(s)) return true;
  return !!capsOf(s)?.resumes && !!s.session_id && (s.rt?.kind === "background" || s.effective === "done");
}

// The model it ran on, as its picker names it (Claude Code says "claude-opus-5-5"; its picker has "opus").
export function ranOn(s: Thread, list: { id: string }[]) {
  const family = String(s.model || "").match(/^claude-([a-z]+)-/)?.[1];
  return list.find((x) => x.id === s.model || x.id === family)?.id || "";
}

export const switchTo = (s: Thread, what: "model" | "effort" | "mode", value: string) => post(`/api/sessions/${encodeURIComponent(s.id)}/${what}`, { [what]: value });

// The modes a thread can be switched to: Full access only by its owner (and shown to anyone while it's in it).
export function modesOf(s: Thread): Mode[] {
  const caps = capsOf(s);
  if (!caps?.switchesMode || s.rt?.modes === false) return [];
  const available = agentOf(s.agent)?.modes ?? caps.modes;
  return available.filter((x) => x !== "full" || s.mine !== false || s.mode === "full");
}

// Whether the mode picked for it waits for its next turn: where its runtime switches modes then, and for a move into
// Full access or out of it where that runs apart (caps.fullApart).
export function modeWaits(s: Thread) {
  const caps = capsOf(s);
  return !!s.mode_pick && (caps?.switchesMode !== "now" || (caps.fullApart && (s.mode_pick === "full") !== (s.mode === "full")));
}
