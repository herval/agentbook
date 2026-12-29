// The composer's presets (plugin/shared/presets.ts), on top of its settings (SettingsChip.tsx). A preset sets the
// fields you can pick here. Save as preset, under them, keeps what's picked.
// Kept with your account (/api/me/presets), so your phone and your Mac have the same ones. The composer and a thread's
// reply box list them the same way (presetList); a thread's @ list (thread/guest-rows.ts) brings them in too. Agents that
// start the same way every time (an OpenClaw agent: its folder and model are OpenClaw's) are presets under their own
// names there.
import type { ReactNode } from "react";
import { effortsOf } from "../../../plugin/shared/api.ts";
import { BIRDS } from "../../../plugin/shared/ids.ts";
import { agentPresetKey, presetBird, presetId, PRESET_NAME_MAX, YOU_PRESET } from "../../../plugin/shared/presets.ts";
import { isRuntimeId, RUNTIMES } from "../../../plugin/shared/runtimes.ts";
import { agentWhere, DEFAULT_KIND, hiddenAgent, kindCaps, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { reEsc } from "../../lib/format.ts";
import type { AgentPick } from "../../lib/mentions.tsx";
import { agentOf, getApp, setApp, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AgentSeen } from "../../lib/types.ts";
import type { Preset } from "../../../plugin/shared/types.ts";
import { AgentFace, YouAvatar } from "../Avatar.tsx";
import { groupById } from "../groups/groups.ts";
import { pageById } from "../pages/pages.ts";
import { GATEWAY_WS, setCompose, setComposeMode } from "./compose.ts";
import type { ComposePicks } from "./compose.ts";
import { effortName, launchEffort, launchMode, launchModel, modelName, placeAt, setComposeUi, startAdmin } from "./compose-state.ts";
import type { PresetList } from "./SettingsChip.tsx";

// What a preset sets, without its name and when it was made: the composer's picks as it keeps them.
export type PresetPicks = Omit<Preset, "bird" | "made">;
// A row of the presets: one you saved (`preset`), an agent that starts the same way every time (`agent`), or a
// thread of your own. `key`: what `used` keys it by.
export interface PresetItem {
  key: string;
  kind: "saved" | "agent" | "you";
  name: string;
  agent: string | null;
  preset?: Preset;
  used: string;
}

const NONE: { list: Preset[]; used: Record<string, string> } = { list: [], used: {} };
export const usePresets = () => useApp((s) => s.auth.presets) || NONE;
export const getPresets = () => getApp().auth.presets || NONE;

async function send(body: object) {
  const r = await post<{ presets: typeof NONE; saved?: string }>("/api/me/presets", body, { quiet: true });
  if (r.ok && r.data.presets) setApp({ auth: { ...getApp().auth, presets: r.data.presets } });
  return r;
}
// Save one (one the same as it is kept instead), take one out, give one another name, or say a thread started from one.
export const savePreset = (bird: string, picks: PresetPicks) => send({ save: { bird, ...picks } });
export const removePreset = (bird: string) => send({ remove: bird });
export const renamePreset = (bird: string, to: string) => send({ rename: bird, to });
export const presetUsed = (key: string) => send({ used: key });

// The parts of a preset the screen decides. A group or page fixes the destination, a branch or pull request also
// fixes the checkout. A folder-based agent with no workspace uses the group's folder in a group, and only there.
export type PresetPlace = Pick<Preset, "where" | "ws" | "branch">;
export function presetHere(p: Preset, place: PresetPlace): Preset {
  const here = { ...p, ...place };
  if (!here.ws || here.ws === "~group") {
    here.ws = here.where?.startsWith("group:") && agentOf(p.agent).folders !== false ? "~group" : "";
  }
  return here;
}

const pickedPage = (where?: string | null) => (where && !where.startsWith("group:") ? where : null);
// What picking a workspace for an agent changes, at a place that names one or not (placeAt). The gateway of its app isn't
// a workspace: it's kept for that agent, and the other agents keep theirs.
export function wsPicked(s: ComposePicks, agent: string, ws: string, at: string | null): Partial<ComposePicks> {
  const gateway = ws === GATEWAY_WS;
  const next: Partial<ComposePicks> = !gateway ? { wsPick: ws } : s.wsPick === "~group" ? { wsPick: null } : {};
  if (agentOf(agent).gateway == null) return next;
  if (at) setComposeUi({ gatewayAt: gateway ? `${at}|${agent}` : "" });
  else next.gatewayPick = { ...s.gatewayPick, [agent]: gateway };
  return next;
}

// Apply the same picks as the individual menus. Tasks, routines and worktrees remember their own agent and workspace.
// Fields fixed here mustn't change what the feed will start next.
export function applyPreset(p: Preset, { place, agentId, tpKey, draft, hereWs, pageId }: { place: PresetPlace; agentId: string | null; tpKey: string | null; draft: string; hereWs: string | null; pageId: string | null }) {
  const machine = agentOf(p.agent).machine || getApp().data?.machine;
  const ws = place.ws == null ? p.ws || "" : undefined;
  const root = ws && workspaces().find((w) => w.id === ws)?.checkouts.find((c) => c.machine === machine)?.root;
  setCompose((s) => {
    const next: Partial<ComposePicks> = {
      presetPick: { ...s.presetPick, [draft]: presetId(p) },
      modelPick: { ...s.modelPick, [p.agent]: p.model || "" },
      effortPick: { ...s.effortPick, [p.agent]: p.effort || "" },
    };
    if (tpKey) next.taskPicks = { ...s.taskPicks, [tpKey]: { agent: p.agent, ws } };
    else {
      if (!agentId) next.agentPick = p.agent;
      if (ws != null) Object.assign(next, wsPicked(s, p.agent, ws, placeAt(draft, hereWs, place.where == null ? pickedPage(p.where) : pageId)));
    }
    if (place.where == null) next.pagePick = p.where || "";
    if (root) next.branchPick = { ...s.branchPick, [root]: p.branch || "" };
    return next;
  });
  setComposeMode(p.agent, p.mode || "");
  startAdmin(draft, null);
}

// A preset as the composer would have it once picked: a model, effort or mode that is its agent's default
// now reads "" (the composer keeps a default that way), so one saved naming Opus still is the one in use while Opus is
// the default; and a branch only where there's one to pick (its workspace checked out on the agent's machine, not a
// clone).
export function presetAsPicked(p: Preset): PresetPicks {
  const a = agentOf(p.agent);
  const model = launchModel(p.agent, { [p.agent]: p.model || "" });
  const effort = launchEffort(p.agent, { [p.agent]: p.model || "" }, { [p.agent]: p.effort || "" });
  const mode = launchMode(p.agent, { [p.agent]: p.mode || "" });
  const machine = a.machine || getApp().data?.machine;
  const checkout = p.ws && a.folders !== false ? workspaces().find((w) => w.id === p.ws)?.checkouts.find((c) => c.machine === machine) : null;
  return { ...p, model: model?.pick || "", effort: effort?.pick || "", mode: mode && mode.pick !== mode.def ? mode.pick : "", branch: checkout ? p.branch || "" : "" };
}

// An agent that starts the same way every time: one with neither a folder nor a repo to pick (an OpenClaw agent).
export const fixedAgent = (a: Pick<AgentSeen, "folders" | "repos"> | null | undefined) => !!a && a.folders === false && !a.repos;
// The bird a preset saved from Custom gets: one no preset has, the same one until it's saved.
const nextBird = (list: Pick<Preset, "bird">[]) => presetBird(list, [], (list.length * 37 + 11) % BIRDS.length);

// Your presets, last used first, of the agents a thread can start with here (`agents`): the ones you saved, the agents
// that start the same way every time, and (`you`) a thread of your own. Those never used go last, in their order.
export function presetItems(presets: typeof NONE, agents: (AgentSeen & { id?: string; name?: string })[], you: boolean): PresetItem[] {
  const here = new Set(agents.map((a) => a.id));
  const items: PresetItem[] = [
    ...[...presets.list].reverse().filter((p) => here.has(p.agent)).map((p): PresetItem => ({ key: p.bird, kind: "saved", name: p.bird, agent: p.agent, preset: p, used: presets.used[p.bird] || p.made || "" })),
    ...agents.filter(fixedAgent).map((a): PresetItem => ({ key: agentPresetKey(a.id), kind: "agent", name: a.name, agent: a.id, used: presets.used[agentPresetKey(a.id)] || "" })),
    ...(you ? [{ key: YOU_PRESET, kind: "you" as const, name: "You", agent: null, used: presets.used[YOU_PRESET] || "" }] : []),
  ];
  return items.map((x, i) => ({ x, i })).sort((a, b) => b.x.used.localeCompare(a.x.used) || a.i - b.i).map(({ x }) => x);
}

// Your saved presets a message can name for context ("ask @abastra"), for the words typed after its @: those whose
// agent can join a thread, last used first. Whoever gets the message is told what each starts, and can bring one in
// (ab_ping).
export function presetMentions(words: string[]): AgentPick[] {
  const agents = (getApp().data?.agents || []).filter((a) => a.mine !== false && !hiddenAgent(a) && !!kindCaps(a.kind || DEFAULT_KIND)?.guests);
  return presetItems(getPresets(), agents, false)
    .filter((x) => x.preset)
    .map((x): AgentPick => {
      const p = presetAsPicked(x.preset);
      const [who, ...how] = settingsWords(p);
      const sub = [who, repoWords(x.preset), ...how].filter(Boolean).join(" · ");
      return { kind: "mention", to: `preset:${x.name}`, agent: x.agent, name: x.name, sub, hay: `${x.name} ${sub} preset`, preset: true, used: x.used, full: p.mode === "full" };
    })
    .filter((r) => words.every((w) => new RegExp(`(^|[\\s_,(:/.-])${reEsc(w)}`).test(r.hay.toLowerCase())));
}

// The words for what it sets, in the order you'd tell presets apart by: its agent and machine, the repo it works in,
// the mode, then the rest. "Claude @ orchard · platform / new worktree · Auto · Opus high · Feed": the repo early, so a
// phone's narrow menu still shows it. Full access in amber (`amber`), so a risky preset never hides. `there`: brought
// into a thread, where it works there; it goes nowhere else.
export function picksWords(p: PresetPicks, amber = true, there?: string): ReactNode[] {
  if (p.agent === YOU_PRESET) return ["No agent: the ones you @ join it", whereWords(p.where)];
  const where = there === undefined ? whereWords(p.where) : "";
  if (fixedAgent(agentOf(p.agent))) return [...settingsWords(p, amber), where].filter(Boolean);
  return [agentAt(p), there ?? repoWords(p), modeWords(p, amber), modelWords(p), where].filter(Boolean);
}
// The repo it works in, and on what: "platform / new worktree", "platform / main". "" for none.
export function repoWords(p: Pick<PresetPicks, "agent" | "ws" | "branch">): string {
  const w = p.ws ? workspaces().find((x) => x.id === p.ws) : null;
  if (!w) return "";
  const a = agentOf(p.agent);
  const here = w.checkouts.find((c) => c.machine === (a.machine || getApp().data?.machine));
  const branch = p.branch === "tree" ? "new worktree" : p.branch?.startsWith("in:") ? p.branch.slice(3) : here?.branch || "";
  return branch ? `${w.name} / ${branch}` : w.name;
}
// Its agent and machine, then how it runs (model and effort, mode): what a preset sets wherever it starts, as the @ list
// in a thread's box says it (with where it works there: guest-rows.ts). One that starts the same way every time: its
// own setup.
export function settingsWords(p: Pick<PresetPicks, "agent" | "model" | "effort" | "mode">, amber = false): ReactNode[] {
  const a = agentOf(p.agent);
  if (fixedAgent(a)) return [`${isRuntimeId(a.runtime || a.kind) ? RUNTIMES[a.runtime || a.kind].name : a.kind} @ ${agentWhere(p.agent).machine} · its own setup`];
  return [agentAt(p), modelWords(p), modeWords(p, amber)].filter(Boolean);
}
const agentAt = (p: Pick<PresetPicks, "agent">) => `${agentOf(p.agent).name} @ ${agentWhere(p.agent).machine}`;
// Its model and effort ("Opus high"), when the agent has models to pick from.
function modelWords(p: Pick<PresetPicks, "agent" | "model" | "effort">): string {
  const m = agentOf(p.agent).models;
  if (!m?.list?.length) return "";
  const id = p.model || m.default || "";
  const effort = p.effort || effortsOf(m, id).effort;
  return [id ? modelName(p.agent, id) : "Default model", effort ? effortName(effort).toLowerCase() : ""].filter(Boolean).join(" ");
}
// Its mode ("Auto"), Full access in amber when `amber`.
function modeWords(p: Pick<PresetPicks, "agent" | "mode">, amber: boolean): ReactNode {
  const mode = launchMode(p.agent, { [p.agent]: p.mode || "" });
  if (!mode) return "";
  return mode.full ? (amber ? <b className="ps-amber" key="full">Full access</b> : "Full access") : mode.shown;
}
function whereWords(where: string | undefined): string {
  if (!where) return "Feed";
  if (where.startsWith("group:")) {
    const g = groupById(where.slice(6));
    return g ? `${g.emoji ? `${g.emoji} ` : ""}${g.name}` : "a group";
  }
  const p = pageById(where);
  return p ? `${p.emoji ? `${p.emoji} ` : ""}${p.title}` : "a page";
}

// An agent's face with the dot in its corner: green while it's online, grey while its machine is off (its tooltip says
// what happens then). A thread of your own has no agent, so no dot.
export const PresetFace = ({ agent, size = "av--xs" }: { agent: string | null; size?: string }) => (agent ? <AgentFace agent={agent} size={size} /> : <YouAvatar size={size} />);

// Your presets on top of a box's settings (SettingsChip.tsx), the same under a new post and a reply: `list`, last used
// first, each by its name with what it sets underneath, and the one in use (`on`) ticked. The pencil gives one another
// name. × is the only way out of your presets, and Undo puts it back. `there`: in a thread's box, where one works there
// (picksWords). `save`: what's picked, where none of them has it: Save as preset keeps that as a new one.
export function presetList({ list, on, there, onPick, save }: { list: Preset[]; on?: Preset | null; there?: (p: Preset) => string; onPick: (p: Preset) => void; save?: PresetPicks | null }): PresetList | undefined {
  if (!list.length && !save) return undefined;
  const PRESET = "preset:"; // a row's value: this, then its name
  const nameOf = (value: string) => value.slice(PRESET.length);
  return {
    rows: list.map((p) => {
      const sub = picksWords(presetAsPicked(p), false, there?.(p)).join(" · ");
      return { value: `${PRESET}${p.bird}`, text: p.bird, find: `${p.bird} ${sub}`, sub, face: <PresetFace agent={p.agent} />, on: p.bird === on?.bird, rename: PRESET_NAME_MAX, remove: "Remove" };
    }),
    onPick: (value) => {
      const p = list.find((x) => x.bird === nameOf(value));
      if (p) onPick(p);
    },
    onRemove: (value) => {
      // As it's kept: `list` can have it as it'd start here (presetHere).
      const p = getPresets().list.find((x) => x.bird === nameOf(value));
      if (!p) return;
      const { bird, made: _, ...picks } = p;
      void removePreset(bird).then((r) => r.ok && toast(`${bird} removed.`, { label: "Undo", run: () => void savePreset(bird, picks) }));
    },
    onRename: async (value, name) => {
      const r = await renamePreset(nameOf(value), name);
      return r.ok ? null : r.data.error || "Couldn't rename the preset.";
    },
    save: save ? () => {
      const bird = nextBird(getPresets().list);
      void savePreset(bird, save).then((r) => r.ok && toast(`Saved as a preset: ${bird}`));
    } : undefined,
  };
}
