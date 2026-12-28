// Who does a workflow's steps. A step names what kind of agent it needs, and the machine's agents of that kind can each be
// the one: the first is, by its own name where there's only one to be.
import { runtimeInfo } from "../../../plugin/shared/runtimes.ts";
import { agentOf } from "../../lib/store.ts";
import { Avatar } from "../Avatar.tsx";
import { launchModel, modelName } from "../bar/compose-state.ts";
import type { Location } from "./data.ts";

// `agent`: its id on the page, "" where the machine has none.
export type Who = { agent: string; name: string; model: string };

export function whoOf({ source }: Location, harness: string, model = ""): Who {
  const [first, ...others] = source.agents.filter((a) => a.harness === harness);
  const agent = first?.page || "";
  // No model named: the one its agent starts with, where that's known.
  const usual = !model && agent && agentOf(agent).models?.default ? launchModel(agent, {})?.shown : "";
  return { agent, name: first && !others.length ? first.name : runtimeInfo(harness).name, model: model ? modelName(agent, model) : usual || "" };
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

// Everyone with a step, on a row of the list.
export function Team({ loc, harnesses }: { loc: Location; harnesses: string[] }) {
  const all = harnesses.map((h) => whoOf(loc, h));
  return <span className="pe-team">
    <span className="pe-faces">{all.map((who, i) => <Face key={i} who={who} />)}</span>
    {all.map((who) => who.name).join(", ")}
  </span>;
}
