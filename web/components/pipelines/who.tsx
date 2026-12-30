// Who does a pipeline's steps. A step names what kind of agent it needs, and a machine's agents of that kind can each be
// the one: whichever its person picked there, or else the first.
import type { DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { harnessName } from "../../../plugin/shared/pipelines.ts";
import { agentOf } from "../../lib/store.ts";
import type { AgentRow } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { launchModel, modelName } from "../bar/compose-state.ts";
import type { Location } from "./data.ts";
import { doersOn } from "./how.tsx";

type Step = Pick<DraftStep, "name" | "harness" | "agent">;
// Nobody where the one picked isn't there any more, as on the machine: another of its kind can be another account. One of
// another kind was picked while the step was for that kind, and has no say in this.
export function doerOf({ source }: Location, s: Pick<Step, "harness" | "agent">) {
  const like = source.agents.filter((a) => a.harness === s.harness);
  const before = source.agents.some((a) => a.id === s.agent && a.harness !== s.harness);
  return s.agent && !before ? like.find((a) => a.id === s.agent) : like[0];
}
export const lacks = ({ source }: Location, s: Step) =>
  source.agents.some((a) => a.harness === s.harness) ? `Pick an agent for ${s.name.trim() || "the step with no name"}.` : `No active ${harnessName(s.harness)} agent on ${source.machine}.`;
// Your agents that can have a step there.
export function doersAt({ source }: Location): AgentRow[] {
  const here = source.agents.map((a) => a.page);
  return doersOn(source.machine).filter((a) => here.includes(a.id));
}

// `agent`: its id on the page, "" where the machine has none.
export type Who = { agent: string; name: string; model: string };

export function whoOf({ source }: Location, harness: string, model = ""): Who {
  const [first, ...others] = source.agents.filter((a) => a.harness === harness);
  const agent = first?.page || "";
  // No model named: the one its agent starts with, where that's known.
  const usual = !model && agent && agentOf(agent).models?.default ? launchModel(agent, {})?.shown : "";
  return { agent, name: first && !others.length ? first.name : harnessName(harness), model: model ? modelName(agent, model) : usual || "" };
}

// The one a run gave a step to, by its id on its machine.
export function whoDid({ source }: Location, id: string, model = ""): Who {
  const a = source.agents.find((x) => x.id === id);
  return { agent: a?.page || "", name: a?.name || id, model: model && a ? modelName(a.page, model) : model };
}

export const Face = ({ who }: { who: Who }) => (who.agent ? <Avatar agent={who.agent} size="av--xs" /> : null);

// On a step of the map: who, and the model, or how the step is going.
export function WhoLine({ who, says = who.model }: { who: Who; says?: string }) {
  return <span className="pe-who">
    <Face who={who} />
    <span>{who.name}</span>
    {says && <i>{says}</i>}
  </span>;
}
