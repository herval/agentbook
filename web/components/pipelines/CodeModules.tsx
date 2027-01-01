// A copy is a draft of the module alone. The step keeps its own inputs,
// worktree and dashboard. An agent never receives the rest of the flow.
import { useState } from "react";
import type { Draft, DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { ASKED } from "../../../plugin/shared/pipelines.ts";
import { lineDiff } from "../../../plugin/shared/routines.ts";
import { DiffLines } from "../routines/parts.tsx";
import { useAsk, type Asked } from "./AskBox.tsx";
import { request, useRead, useReads, type Location } from "./data.ts";

type Script = DraftStep["script"];
type Edit = { step: DraftStep; loc: Location; previous?: Script; set: (script: Script) => void };
type Catalog = { modules: { id: string; name: string }[] };
const endpoint = "/api/flow-modules";
const scriptText = (s: Script) => [
  "Commands · " + (s.reach.commands.join(", ") || "None"),
  "Connector tools · " + (s.reach.tools.join(", ") || "None"),
  "Timeout · " + (s.timeout || 60000) / 1000 + "s", "", s.code,
].join("\n");

function Compare({ from, to }: { from: Script; to: Script }) {
  return <pre className="rt-code"><DiffLines d={lineDiff(scriptText(from), scriptText(to))} /></pre>;
}

function AskModule({ step, loc, propose, cancel }: Pick<Edit, "step" | "loc"> & { propose: (s: Script) => void; cancel: () => void }) {
  const [asked, keep] = useState<Asked>({ threads: [] });
  const [draft] = useState<Draft>(() => ({
    name: step.name || "Code", start: step.id, schedules: [], steps: [{
      ...step, inputKey: undefined, inputFrom: undefined, gates: [], to: [{ stage: "end", when: "" }],
    }],
  }));
  const [problem, fail] = useState("");
  const asks = useAsk({
    loc, page: `module:${loc.source.machine}:${loc.workspace}:${step.id}`, draft, was: draft, asked, keep,
    apply(next) {
      const script = next.steps.find((s) => s.id === step.id)?.script;
      if (!script) fail("The agent returned no module.");
      else { fail(""); propose(script); }
    },
    undo: cancel,
  });
  return <>
    {asks.foot}
    {problem && <p role="alert">{problem}</p>}
  </>;
}

export function CodeModules({ step, loc, previous, set }: Edit) {
  const script = step.script;
  const [pick, select] = useState("");
  const [asking, ask] = useState(false);
  const [answer, propose] = useState<Script>();
  const [compare, show] = useState(false);
  const { data, error } = useRead<Catalog>(endpoint, undefined, true);
  const copy = useReads<{ script: Script }>(pick ? [endpoint + "?id=" + encodeURIComponent(pick)] : [], undefined, true).answers[0];
  const next = answer || copy?.data?.script;
  const machine = loc.workspace ? loc : { ...loc, workspace: "flow-scripts" };
  const author = loc.source.online && loc.source.flows && loc.source.agents.some((a) => ASKED.includes(a.harness));
  function close() { ask(false); select(""); propose(undefined); }
  return <section className="flow-modules">
    <div className="flow-where">
      <strong>JavaScript</strong>
      {!!data?.modules.length && !asking && <select aria-label="Existing module" value={pick} onChange={(e) => select(e.target.value)}>
        <option value="">Existing module</option>
        {data.modules.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>}
      {author && !pick && <button type="button" className="btn btn--line btn--sm" onClick={() => asking ? close() : ask(true)}>{asking ? "Close" : "Ask an agent"}</button>}
    </div>
    {asking && <AskModule step={step} loc={machine} propose={propose} cancel={close} />}
    {(error || copy?.error) && <p role="alert">{error || copy.error}</p>}
    {next && <div className="flow-compare">
      <Compare from={script} to={next} />
      <button type="button" className="btn btn--line btn--sm" onClick={() => {
        set({ code: next.code, reach: next.reach, timeout: next.timeout, dashboard: script.dashboard }); close();
      }}>Use module</button>
    </div>}
    {previous && scriptText(previous) !== scriptText(script) && <details onToggle={(e) => show(e.currentTarget.open)}>
      <summary>Compare changes</summary>
      {compare && <Compare from={previous} to={script} />}
    </details>}
  </section>;
}

export function ToolPicker({ loc, script, set }: Pick<Edit, "loc" | "set"> & { script: Script }) {
  const [server, choose] = useState("");
  const machine = loc.workspace ? loc : { ...loc, workspace: "flow-scripts" };
  const servers = useRead<{ names: string[] }>(request(machine, "tools"));
  const list = useReads<{ names: string[] }>(server ? [request(machine, "tools", { id: server })] : []).answers[0];
  const { tools } = script.reach;
  if (!servers.data?.names?.length) return null;
  return <div className="flow-where">
    <select aria-label="MCP server" value={server} onChange={(e) => choose(e.target.value)}>
      <option value="">MCP server</option>
      {servers.data.names.map((n) => <option key={n}>{n}</option>)}
    </select>
    {server && <select aria-label="MCP tool" value="" disabled={!list?.data?.names?.length} onChange={(e) => {
      const name = server + "/" + e.target.value;
      if (e.target.value && !tools.includes(name)) set({ ...script, reach: { ...script.reach, tools: [...tools, name] } });
    }}>
      <option value="">{list?.data ? list.data.names.length ? "Add tool" : "No tools" : "Loading…"}</option>
      {list?.data?.names?.map((n) => <option key={n} disabled={tools.includes(server + "/" + n)}>{n}</option>)}
    </select>}
    {list?.error && <p role="alert">{list.error}</p>}
  </div>;
}
