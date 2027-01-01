// The post box's two pickers. A flow owns its draft choices and never changes launch defaults.
import { useEffect, useState } from "react";
import type { DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { writesFolder } from "../../../plugin/shared/pipelines.ts";
import type { AgentRow } from "../../lib/types.ts";
import { BranchPicker } from "../bar/BranchPicker.tsx";
import { RunFace, SettingsChip, runWords } from "../bar/SettingsChip.tsx";
import { howSays, howSettings, type How } from "./how.tsx";
import { CodeModules, ToolPicker } from "./CodeModules.tsx";
import type { Location } from "./data.ts";

export function StepOptions({ id, how, agents, choose, branch, tree, setTree }: {
  id: string; how?: How; agents: AgentRow[]; choose?: (h: How) => void;
  branch?: boolean; tree?: boolean; setTree: (on: boolean) => void;
}) {
  const says = how && howSays(how);
  const items = [
    { value: "", text: "Current folder" },
    { value: "tree", text: "Run’s worktree", tree: true },
  ];
  if (!says && !branch && !tree) return null;
  return <>
    <div className="step-options launch-opts chips" role="group" aria-label="Step settings">
      {says && <SettingsChip id={`step-${id}`} says={runWords(says)} face={<RunFace {...says} />} settings={howSettings(how, agents, choose)} />}
      {(branch || tree) && <BranchPicker id={`step-${id}:branch`} options={{ items, pick: items[tree ? 1 : 0] }}
        onPick={(v) => setTree(v === "tree")} />}
    </div>
    {!!tree && <p className="flow-warning">Local edits and ignored files stay in the current folder.</p>}
  </>;
}

export function FolderWarnings({ steps, automatic = false }: { steps: DraftStep[]; automatic?: boolean }) {
  const by = new Map(steps.map((s) => [s.id, s]));
  const messages = new Set<string>();
  for (const step of steps) {
    if (!writesFolder(step, step.mode)) continue;
    if (automatic && !step.worktree) messages.add(`${step.name} can change files in the current folder.`);
    const seen = new Set<string>();
    const walk = (s: DraftStep) => {
      seen.add(s.id);
      for (const e of s.to) {
        const next = by.get(e.stage);
        if (!next || seen.has(next.id)) continue;
        if (next.approval || next.decide) walk(next);
        else if (!!next.worktree !== !!step.worktree) messages.add(`${next.name} won’t see edits from ${step.name}.`);
      }
    };
    walk(step);
  }
  return <>{[...messages].map((msg) => <p className="flow-warning" key={msg}>{msg}</p>)}</>;
}

export const emptyScript = () => ({
  code: 'export default async function (ctx) {\n  return { summary: "Done", output: ctx.input ?? null };\n}',
  reach: { commands: [], tools: [] },
});

type Script = NonNullable<DraftStep["script"]>;
function Names({ label, names, placeholder, set }: { label: string; names: string[]; placeholder: string; set: (names: string[]) => void }) {
  const [value, type] = useState(names.join(", "));
  const split = (s: string) => s.split(/[,\s]+/).filter(Boolean);
  useEffect(() => {
    if (split(value).join() !== names.join()) type(names.join(", "));
  }, [names.join()]);
  return <label className="pw-f">{label}<input value={value} spellCheck={false} placeholder={placeholder}
    onChange={(e) => { type(e.target.value); set(split(e.target.value)); }} /></label>;
}

export function CodeFields({ step, loc, previous, set }: { step: DraftStep; loc: Location; previous?: Script; set: (s: Script) => void }) {
  const { script } = step;
  const key = JSON.stringify([step.id, loc.source.machine, loc.source.folder]);
  return <div className="flow-code-fields">
    <CodeModules key={key} step={step} loc={loc} previous={previous} set={set} />
    <textarea className="pw-text" data-f="prompt" aria-label="Code" value={script.code} autoCapitalize="off" autoCorrect="off" spellCheck={false}
      placeholder="export default async function (ctx) { … }" onChange={(e) => set({ ...script, code: e.target.value })} />
    {script.dashboard && <div className="pw-f">Widgets · <a href={`#/pages/${encodeURIComponent(script.dashboard.page)}`}>{script.dashboard.keeps.join(", ")}</a></div>}
    <Names label="Connector tools" placeholder="server/tool" names={script.reach.tools} set={(tools) => set({ ...script, reach: { ...script.reach, tools } })} />
    {loc.source.flows && loc.source.online && <ToolPicker key={key + "-tools"} loc={loc} script={script} set={set} />}
    <Names label="Commands" placeholder="git, gh" names={script.reach.commands} set={(commands) => set({ ...script, reach: { ...script.reach, commands } })} />
    <label className="pw-f">Timeout (seconds)<input type="number" min={5} max={300} placeholder="60" value={script.timeout == null ? "" : script.timeout / 1000}
      onChange={(e) => set({ ...script, timeout: e.target.value ? Number(e.target.value) * 1000 : undefined })} /></label>
  </div>;
}
