// A new pipeline: what one can start from, each by its faces, and then its editor.
import { useMemo } from "react";
import type { Draft } from "../../../plugin/shared/pipeline-draft.ts";
import { ASKED } from "../../../plugin/shared/pipelines.ts";
import { plural } from "../../lib/format.ts";
import { go, replaceHash, useRoute } from "../../lib/route.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { href, pipelineAt, type Location } from "./data.ts";
import { Editor, Place } from "./Editor.tsx";
import { Row } from "./Row.tsx";
import { placed } from "./row.ts";
import { lineOf } from "./steps.ts";
import { fitted, templates } from "./templates.ts";
import { whenText } from "./when.ts";
import { doerOf } from "./who.tsx";

const facts = ({ steps, schedules }: Draft) => {
  const gates = steps.reduce((sum, s) => sum + s.gates.length, 0);
  const crons = schedules.flatMap((s) => s.crons);
  return [plural(steps.length, "step"), gates > 0 && plural(gates, "approval"), crons.length > 0 && whenText(crons)].filter(Boolean).join(" · ");
};

const Faces = ({ loc, draft }: { loc: Location; draft: Draft }) => (
  <Row
    plan={placed(lineOf(draft, (s) => doerOf(loc, s)?.page || null))} size="stuck"
    of={({ name, gate, agent }) => ({ name, face: gate != null ? <YouAvatar size="" /> : agent ? <Avatar agent={agent} /> : <span className="av"><Icon name="bot" /></span> })}
  />
);

export function templateHref(loc: Location, template: string) {
  const { machine, folder } = loc.source;
  return `#/flows/new?${new URLSearchParams({ template, workspace: loc.workspace, machine, folder })}`;
}

// `loc`: where its steps' agents are picked, and which workspace it's for. `from`: the template picked, "" while none is.
export function NewPipeline({ places, loc, from }: { places: Location[]; loc?: Location; from: string }) {
  const flows = useRoute().name === "flows";
  const all = useMemo(() => {
    const has = new Set((loc?.source.agents || []).map((a) => a.harness));
    const here = [...ASKED.filter((h) => has.has(h)), ...[...has].filter((h) => !ASKED.includes(h))];
    return templates().map((t) => ({ ...t, draft: fitted(t.draft, here) }));
  }, [loc?.source]);
  if (!loc) return <div className="card pipe-blank"><Icon name="folder" /><h3>No workspace checkout</h3></div>;
  const address = (l: Location, make: string) => flows ? templateHref(l, make) : href(l, { make });
  const setLoc = (l: Location) => replaceHash(address(l, from));
  const template = all.find((t) => t.id === from);
  if (template) return <Editor key={template.id} places={places} loc={loc} setLoc={setLoc} template={template} saved={({ pipeline }) => replaceHash(pipelineAt(pipeline.id, loc))} />;
  return <div className="card pipe-list">
    <div className="pipe-list-head">
      <h2>{flows ? "Templates" : "New pipeline"}</h2>
      <div className="pipe-machine"><Place places={places} loc={loc} setLoc={setLoc} named /></div>
    </div>
    <ul className="pe-tpls">{all.map(({ id, label, draft: d }) => <li key={id}>
      <button type="button" onClick={() => go(address(loc, id))}>
        <span className="pe-tpl">{label ? <span className="pe-blank"><Icon name="plus" /></span> : <Faces loc={loc} draft={d} />}</span>
        <strong>{label || d.name}</strong>
        {!label && <small>{facts(d)}</small>}
      </button>
    </li>)}</ul>
  </div>;
}
