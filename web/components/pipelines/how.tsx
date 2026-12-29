// What a step runs on, as a person picks it: the agent that does it, that one's model, how hard the model thinks and what
// the step may do without asking.
import { effortsOf } from "../../../plugin/shared/api.ts";
import { PIPELINE_KINDS, nearMode } from "../../../plugin/shared/pipelines.ts";
import { MODES } from "../../../plugin/shared/runtimes.ts";
import type { Mode } from "../../../plugin/shared/runtimes.ts";
import { hiddenAgent, kindCaps, machineOf, startable } from "../../lib/agents.ts";
import { agentOf, getApp } from "../../lib/store.ts";
import type { AgentRow } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { accessSetting, effortSetting } from "../bar/SettingsChip.tsx";
import type { RunSays, Setting } from "../bar/SettingsChip.tsx";
import { bySeniority, effortName, MODE_ROWS, modelName, modelRows } from "../bar/compose-state.ts";
import type { MenuRow } from "../MenuPick.tsx";

// `model` and `effort`: "" for the agent's own default.
export interface How {
  agent: string;
  model: string;
  effort: string;
  mode: Mode;
}

// Your agents on a machine that can have a step, the senior first.
export const doersOn = (machine: string): AgentRow[] =>
  (getApp().data?.agents || []).filter((a) => PIPELINE_KINDS.includes(a.kind) && startable(a) && !hiddenAgent(a) && machineOf(a) === machine).sort(bySeniority);

// All four for one that hasn't said its own: a step starts in the mode it's given, or not at all.
export const modesOf = (agent: string): readonly Mode[] => (agentOf(agent).acp?.fresh ? MODES : agentOf(agent).modes ?? kindCaps(agentOf(agent).kind)?.modes ?? []);
function effortsAt({ agent, model }: Pick<How, "agent" | "model">) {
  const m = agentOf(agent).models;
  return effortsOf(m, model || m?.default);
}
// The same as before, as far as the agent and the model that are picked now have that.
function fitted(how: How): How {
  return { ...how, effort: effortsAt(how).efforts.includes(how.effort) ? how.effort : "", mode: nearMode(how.mode, modesOf(how.agent)) };
}
function withAgent(how: How, agent: string): How {
  const same = agentOf(agent).kind === agentOf(how.agent).kind || agentOf(agent).models?.list?.some((x) => x.id === how.model);
  return fitted({ ...how, agent, model: same ? how.model : "" });
}

export function howSettings(how: How, doers: AgentRow[], set: (how: How) => void): Setting[] {
  const m = agentOf(how.agent).models;
  const list = m?.list || [];
  const own = !how.model || how.model === m?.default;
  const out: Setting[] = [
    {
      key: "agent", label: "Agent", what: "agent",
      face: (
        <>
          <Avatar agent={how.agent} size="av--xs" />
          <span className="opt-v">{agentOf(how.agent).name}</span>
        </>
      ),
      rows: doers.map((a) => ({ value: a.id, text: a.name, face: <Avatar agent={a.id} size="av--xs" />, on: a.id === how.agent })),
      onPick: (agent) => set(withAgent(how, agent)),
    },
  ];
  const models: MenuRow[] = [
    ...(list.some((x) => x.id === m?.default) ? [] : [{ value: "", text: m?.default ? modelName(how.agent, m.default) : "Default", note: m?.default ? "default" : "", on: own }]),
    // One the pipeline's file names, and the agent's picker doesn't.
    ...(own || list.some((x) => x.id === how.model) ? [] : [{ value: how.model, text: modelName(how.agent, how.model), on: true }]),
    ...modelRows(list, (x) => (x.id === m.default ? { value: "", text: x.name, note: "default", on: own } : { value: x.id, text: x.name, on: x.id === how.model })),
  ];
  if (models.length > 1)
    out.push({
      key: "model", label: "Model", what: "model", rows: models, onPick: (model) => set(fitted({ ...how, model })),
      face: <span className="opt-v">{models.find((r) => r.on)?.text}</span>,
    });
  const { efforts, effort } = effortsAt(how);
  if (efforts.length) {
    const rows = efforts.map((e) => ({ value: e === effort ? "" : e, text: effortName(e), on: e === (how.effort || effort) }));
    out.push(effortSetting(efforts.includes(effort) ? rows : [{ value: "", text: "Default", on: !how.effort }, ...rows], (v) => set({ ...how, effort: v })));
  }
  const modes = modesOf(how.agent);
  if (modes.length) out.push(accessSetting(modes.map((x) => ({ value: x, text: MODE_ROWS[x].text, note: MODE_ROWS[x].note, on: x === how.mode })), (v) => set({ ...how, mode: v as Mode })));
  return out;
}

export function howSays(how: How): RunSays {
  const a = agentOf(how.agent);
  const model = how.model || a.models?.default;
  const { efforts, effort } = effortsAt(how);
  const id = how.effort || effort;
  return { agent: how.agent, name: a.name, model: model ? modelName(how.agent, model) : "", effort: id ? { id, levels: efforts.length, at: efforts.indexOf(id) } : null, mode: how.mode };
}
