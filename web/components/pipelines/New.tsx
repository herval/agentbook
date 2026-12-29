// A new workflow: what one can start from, each drawn small, and then its editor.
import { useMemo, useState } from "react";
import type { Draft } from "../../../plugin/shared/pipeline-draft.ts";
import { ASKED, type PipelineCatalog } from "../../../plugin/shared/pipelines.ts";
import { plural } from "../../lib/format.ts";
import { replaceHash } from "../../lib/route.ts";
import { agentOf } from "../../lib/store.ts";
import { avatarOf, avatarUrl } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { href, request, useReads, type Location } from "./data.ts";
import { Editor } from "./Editor.tsx";
import { Issue } from "./Run.tsx";
import { fitted, templates } from "./templates.ts";
import { whenText } from "./when.ts";
import { whoOf } from "./who.tsx";

// Where a workflow can be committed: a GitHub repository's checkout, on a branch.
export const takesNew = (c?: PipelineCatalog) => !!c?.repository && !!c.branch;

export const facts = (steps: number, gates: number, crons: string[] = []) =>
  [plural(steps, "step"), gates > 0 && plural(gates, "approval"), crons.length > 0 && whenText(crons)].filter(Boolean) as string[];

// A bar with a face for a step, a diamond for an approval, and the way round for an arrow that jumps.
function Mini({ loc, draft: { steps } }: { loc: Location; draft: Draft }) {
  const at: Record<string, number> = {};
  const parts: React.ReactNode[] = [];
  let y = 10;
  for (const [i, s] of steps.entries()) {
    const { agent } = whoOf(loc, s.harness);
    const face = agent && avatarUrl(agent, avatarOf(agentOf(agent)));
    at[s.id] = y + 9;
    parts.push(<rect key={s.id} x="22" y={y} width="96" height="18" />);
    if (face) parts.push(<image key={`${s.id} face`} x="26" y={y + 3} width="12" height="12" href={face} />);
    parts.push(<path key={`${s.id} name`} className="t" d={`M44 ${y + 9}h${Math.min(62, 14 + s.name.length * 2.4)}`} />);
    y += 18;
    for (const g of s.gates) {
      parts.push(<path key={`${s.id} ${g.id}`} d={`M70 ${y}v8`} />, <path key={`${s.id} ${g.id} asks`} className="g" d={`M70 ${y + 8}l7 7-7 7-7-7z`} />);
      y += 22;
    }
    if (i < steps.length - 1) parts.push(<path key={`${s.id} next`} d={`M70 ${y}v9`} />);
    y += 9;
  }
  for (const s of steps) for (const e of s.to.slice(1)) if (at[e.stage]) parts.push(<path key={`${s.id} ${e.stage}`} d={`M118 ${at[s.id]}h9v${at[e.stage] - at[s.id]}h-9`} />);
  return <svg className="pe-mini" viewBox={`0 0 140 ${y + 1}`} width="140" height={y + 1} aria-hidden="true">{parts}</svg>;
}

// `from`: the template picked, "" while none is. `back`: the list.
export function NewWorkflow({ locs, from, back }: { locs: Location[]; from: string; back: string }) {
  const list = useReads<PipelineCatalog>(locs.map((loc) => request(loc, "catalog")));
  const [n, setN] = useState(0);
  const fit = locs.flatMap((loc, i) => (takesNew(list.answers[i]?.data) ? [{ loc, revision: list.answers[i].data.revision }] : []));
  const { loc, revision } = fit[n] || fit[0] || {};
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
  if (template) return <Editor key={template.id} loc={loc} template={template} revision={revision}
    saved={({ path }) => replaceHash(href(loc, { path }))} shut={() => replaceHash(href(loc, { make: "" }))} />;
  return <div className="card pipe-list">
    <div className="pipe-list-head pe-new">
      <a className="icon-btn" aria-label="Back" title="Back" href={back}><Icon name="back" /></a>
      <h2>New workflow</h2>
      {fit.length > 1 && <select aria-label="Checkout" value={fit.findIndex((f) => f.loc === loc)} onChange={(e) => setN(Number(e.target.value))}>
        {fit.map((f, i) => <option key={href(f.loc)} value={i}>{f.loc.label}</option>)}
      </select>}
    </div>
    <ul className="pe-tpls">{all.map(({ id, label, draft: d }) => <li key={id}>
      <button type="button" onClick={() => replaceHash(href(loc, { make: id }))}>
        <span>{label ? <span className="pe-blank"><Icon name="plus" /></span> : <Mini loc={loc} draft={d} />}</span>
        <strong>{label || d.name}</strong>
        {!label && <small>{facts(d.steps.length, d.steps.reduce((sum, s) => sum + s.gates.length, 0), d.schedules.flatMap((s) => s.crons)).join(" · ")}</small>}
      </button>
    </li>)}</ul>
  </div>;
}
