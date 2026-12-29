// A new pipeline: what one can start from, each by its faces, and then its editor.
import { useMemo, useState } from "react";
import type { Draft } from "../../../plugin/shared/pipeline-draft.ts";
import { ASKED, type PipelineCatalog } from "../../../plugin/shared/pipelines.ts";
import { plural } from "../../lib/format.ts";
import { go, replaceHash } from "../../lib/route.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { href, request, useReads, type Location } from "./data.ts";
import { Editor } from "./Editor.tsx";
import { Row } from "./Row.tsx";
import { placed } from "./row.ts";
import { Issue } from "./Run.tsx";
import { lineOf } from "./steps.ts";
import { fitted, templates } from "./templates.ts";
import { whenText } from "./when.ts";
import { doerOf } from "./who.tsx";

// Where a pipeline can be committed: a GitHub repository's checkout, on a branch.
export const takesNew = (c?: PipelineCatalog) => !!c?.repository && !!c.branch;

export const facts = (steps: number, gates: number, crons: string[] = []) =>
  [plural(steps, "step"), gates > 0 && plural(gates, "approval"), crons.length > 0 && whenText(crons)].filter(Boolean) as string[];

const Faces = ({ loc, draft }: { loc: Location; draft: Draft }) => (
  <Row
    plan={placed(lineOf(draft, (s) => doerOf(loc, s)?.page || null))} size="stuck"
    of={({ name, gate, agent }) => ({ name, face: gate != null ? <YouAvatar size="" /> : agent ? <Avatar agent={agent} /> : <span className="av"><Icon name="bot" /></span> })}
  />
);

// `from`: the template picked, "" while none is.
export function NewPipeline({ locs, from }: { locs: Location[]; from: string }) {
  const list = useReads<PipelineCatalog>(locs.map((loc) => request(loc, "catalog")));
  const [n, setN] = useState(0);
  const fit = locs.flatMap((loc, i) => (takesNew(list.answers[i]?.data) ? [{ loc, ...list.answers[i].data }] : []));
  const { loc, revision, branch } = fit[n] || fit[0] || {};
  const all = useMemo(() => {
    const has = new Set((loc?.source.agents || []).map((a) => a.harness));
    const here = [...ASKED.filter((h) => has.has(h)), ...[...has].filter((h) => !ASKED.includes(h))];
    return templates().map((t) => ({ ...t, draft: fitted(t.draft, here) }));
  }, [loc?.source]);
  if (!loc) return list.loading ? <Loading /> : <>
    {list.answers.map((a, i) => a?.error && <Issue key={href(locs[i])} error={`${locs[i].label} · ${a.error}`} refresh={list.refresh} />)}
    <div className="card pipe-blank"><Icon name="branch" /><h3>No checkout on a branch, with a GitHub origin.</h3></div>
  </>;
  const template = all.find((t) => t.id === from);
  if (template) return <Editor key={template.id} loc={loc} template={template} revision={revision} branch={branch} saved={(path) => replaceHash(href(loc, { path }))} />;
  return <div className="card pipe-list">
    <div className="pipe-list-head">
      <h2>New pipeline</h2>
      {fit.length > 1 && <select aria-label="Checkout" value={fit.findIndex((f) => f.loc === loc)} onChange={(e) => setN(Number(e.target.value))}>
        {fit.map((f, i) => <option key={href(f.loc)} value={i}>{f.loc.label}</option>)}
      </select>}
    </div>
    <ul className="pe-tpls">{all.map(({ id, label, draft: d }) => <li key={id}>
      <button type="button" onClick={() => go(href(loc, { make: id }))}>
        <span className="pe-tpl">{label ? <span className="pe-blank"><Icon name="plus" /></span> : <Faces loc={loc} draft={d} />}</span>
        <strong>{label || d.name}</strong>
        {!label && <small>{facts(d.steps.length, d.steps.reduce((sum, s) => sum + s.gates.length, 0), d.schedules.flatMap((s) => s.crons)).join(" · ")}</small>}
      </button>
    </li>)}</ul>
  </div>;
}
