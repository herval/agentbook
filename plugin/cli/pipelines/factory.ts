import { harnessModes, harnessName, nearMode, nextStart, takesHarness, type FoundPipeline, type Pipeline, type PipelineAutomation, type PipelineEdge, type PipelineScope, type PipelineStage, type PipelineWorker } from "../../shared/pipelines.ts";
import { EFFORT, MODEL, STEP_MAX } from "../../shared/pipeline-draft.ts";
import { isMode } from "../../shared/runtimes.ts";
import { resource, type Kind } from "./schema.ts";

type Fields = Record<string, any>;
export type FactoryFiles = {
  paths: string[];
  read: (relative: string) => Promise<string>;
};
// A pipeline as its files have it, also one that can't run here: `problems` and `needs` say why. What can is taken from it
// as it's imported (readPipeline). The rest is what a page from before agentbook kept pipelines shows of one.
type Scope = Omit<PipelineScope, "stages"> & { stages: (PipelineStage & { file?: string; extends?: string; scope?: Scope })[] };
export type Factory = Omit<Pipeline, "graph" | "team" | "automations"> & {
  path: string; revision: string; stages: number; gates: number; workers: number; problems: string[]; needs: string[];
  graph?: Scope; team: (PipelineWorker & { runner?: string; secrets: string[]; spawnableBy?: string[] })[]; automations?: (PipelineAutomation & { file: string })[];
  repositories: string[]; resources: { kind: string; name: string; file: string; enabled?: boolean }[];
  harness?: string; model?: string;
};

const extras: [Kind, RegExp][] = [
  ["automation", /^automations\/([^/]+)\/automation\.md$/],
  ["runner", /^runners\/([^/]+)\.yaml$/],
  ["webhook", /^webhooks\/([^/]+)\.yaml$/],
  ["scorer", /^scorers\/([^/]+)\/scorer\.md$/],
  ["benchmark-suite", /^benchmarks\/([^/]+)\/suite\.yaml$/],
  ["benchmark-task", /^benchmarks\/[^/]+\/tasks\/([^/]+)\.yaml$/],
  ["import", /^imports\/([^/]+)\.ya?ml$/],
];

// What an automation can ask for that a run started here doesn't have.
const overrides: [string, string][] = [
  ["model", "Worker overrides"], ["harness", "Worker overrides"], ["runner", "Custom runner"],
  ["secrets", "Secrets"], ["mcpServers", "MCP servers"], ["requiredRepos", "Repository provisioning"],
];
// The longest input a run takes (protocol.ts's post.pipeline).
const INPUT = 6000;

export function cardOf(p: Factory): FoundPipeline {
  const { graph, team, repositories, resources, automations, ...card } = p;
  const harnesses = [...new Set((graph?.stages || []).map((s) => team.find((w) => w.id === s.worker)?.harness))].filter(Boolean);
  return harnesses.length ? { ...card, harnesses } as FoundPipeline : card;
}

// The one extension agentbook has: what a worker may do without asking, one of a thread's modes. With none it has Plan, or
// the least an agent without that has. Full access never asks anyone, so whoever imports or starts a pipeline sees which
// steps have it.
const MODE = "x-agentbook-mode";
const extended = (fields: Fields): boolean => !!fields && typeof fields === "object" && Object.entries(fields).some(([key, value]) => key.startsWith("x-") || extended(value));

// Parse each definition independently. A missing capability is different from a
// broken reference. Both keep the map inspectable, and both block execution.
export async function factory(path: string, revision: string, files: FactoryFiles): Promise<Factory> {
  const p: Factory = {
    path, revision, name: path.split("/").at(-2) || "Factory", team: [], resources: [], repositories: [],
    stages: 0, gates: 0, workers: 0, problems: [], needs: [],
  };
  function problem(s: string) {
    if (p.problems.length < 12) p.problems.push(s.slice(0, 300));
  }
  function needs(s: string) {
    if (!p.needs.includes(s) && p.needs.length < 12) p.needs.push(s);
  }
  async function load(kind: Kind, file: string) {
    try {
      const parsed = resource(kind, file, await files.read(file));
      if (parsed.data.extends) needs("Shared components");
      const { [MODE]: mode, ...rest } = parsed.data;
      if (kind === "worker" && extended(rest)) needs("Factory extensions");
      if (kind === "factory") {
        const copy = structuredClone(parsed.data);
        for (const step of Object.values<Fields>(copy.blueprint?.stages || {})) {
          if (typeof step["x-agentbook-worktree"] === "boolean") delete step["x-agentbook-worktree"];
        }
        if (extended(copy)) needs("Factory extensions");
      }
      if (kind === "worker" && mode != null && !isMode(mode)) needs(`Mode · ${String(mode).slice(0, 60)}`);
      return parsed;
    } catch (e) {
      problem(e.message);
      return null;
    }
  }
  const manifest = await load("factory", "factory.yaml");
  if (!manifest) return p;
  const f = manifest.data;
  p.name = f.name;
  p.description = f.description;
  p.repositories = f.repositories.map((r) => `${r.owner}/${r.name}`);
  if (p.repositories.length !== 1 || f.repositories[0]?.deferred) needs("Repository provisioning");
  if (f.hooks?.length) needs("Factory hooks");
  if (f.codeForges?.some((host) => host !== "github") || f.repositories.some((r) => r.codeForge && r.codeForge !== "github")) needs("Code forge mapping");
  if (f.networkPolicy != null) needs("Network policy");
  if (Object.keys(f.cloudProviders || {}).length || f.integrations?.length) needs("Cloud integrations");
  if (f.secrets?.length) needs("Secrets");
  if (Object.keys(f.mcpServers || {}).length) needs("MCP servers");
  const defaults = f.workerDefaults || f.agentDefaults || {};
  const stages = new Set<string>();
  const refs: [string, string, "stage" | "worker" | "runner"][] = [];
  for (const file of files.paths) {
    if (/^(?:workers\/[^/]+\/)?skills\//.test(file)) needs("Factory skills");
    if (/^(?:workers|automations|scorers|runners|routers)\/@/.test(file)) needs("Shared components");
    const id = /^workers\/([^/]+)\/worker\.md$/.exec(file)?.[1];
    if (!id) continue;
    const worker = await load("worker", file);
    if (!worker) continue;
    const w = worker.data;
    const base = defaults.harness || {};
    const h = w.harness || {};
    const same = !h.type || h.type === base.type;
    const shorthand = w.model ?? (!w.harness ? defaults.model : undefined);
    const harness = shorthand != null ? "codex" : h.type ?? base.type;
    const model = shorthand ?? h.model ?? (same ? base.model : undefined);
    const runner = w.runner ?? defaults.runner;
    const secrets = w.secrets ?? defaults.secrets ?? [];
    if (w.spawnableBy && f.blueprint) problem(`${file} · spawnableBy requires a factory without a blueprint.`);
    for (const parent of w.spawnableBy || []) refs.push([file, parent, "worker"]);
    if (runner) refs.push([file, runner, "runner"]);
    if (!w.extends && !f.extends && (!harness || model == null)) problem(`${file} · Missing harness or model.`);
    if (runner) needs("Custom runner");
    if (secrets.length) needs("Secrets");
    if (Object.keys(w.mcpServers ?? defaults.mcpServers ?? {}).length) needs("MCP servers");
    if (w.networkPolicy != null) needs("Network policy");
    if ((w.hooks ?? defaults.hooks)?.length) needs("Worker hooks");
    if (w.requiredRepos?.length) needs("Repository provisioning");
    if (h.auth || (same && base.auth)) needs("Harness credentials");
    // Null or "" clears the one it would inherit.
    const effort = (shorthand != null ? undefined : "reasoningLevel" in h ? h.reasoningLevel : same ? base.reasoningLevel : undefined) || undefined;
    if (effort && !EFFORT.test(effort)) needs(`Reasoning level · ${effort.slice(0, 60)}`);
    if (harness && !takesHarness(harness)) needs(`Harness · ${harnessName(harness).slice(0, 60)}`);
    if (harness && w[MODE] === "plan" && !harnessModes(harness).includes("plan")) needs(`Plan mode · ${harnessName(harness)}`);
    if (model && (/^router:/.test(model) || !MODEL.test(model))) needs("Model mapping");
    const mode = isMode(w[MODE]) ? w[MODE] : nearMode("plan", harnessModes(harness || ""));
    p.team.push({ id, description: w.description, lead: w.workerRole === "foreman", instructions: worker.body, harness, model, ...(effort ? { effort } : {}), mode, ...(mode === "plan" ? {} : { edits: true as const }), runner, secrets, spawnableBy: w.spawnableBy });
  }
  p.workers = p.team.length;
  const leads = p.team.filter((w) => w.lead);
  if (leads.length !== 1 && !p.needs.includes("Shared components")) problem("workers/ · Expected one foreman.");
  const lead = leads[0];
  p.harness = lead?.harness;
  p.model = lead?.model;
  if (!f.blueprint) needs("Worker delegation");
  if (f.blueprint?.extends) needs("Shared components");

  async function graph(scope: Fields, parents: string[]): Promise<Scope> {
    const worker = scope.worker;
    const children = Object.keys(scope.stages);
    if (!parents.length && lead && worker !== lead.id) problem(`factory.yaml · ${worker} must be the foreman.`);
    if (parents.includes(worker)) problem(`factory.yaml · Recursive worker ${worker}.`);
    refs.push(["factory.yaml", worker, "worker"]);
    function edges(from: string, to: string | PipelineEdge[]): PipelineEdge[] {
      const out = typeof to === "string" ? [{ stage: to }] : to;
      for (const e of out) {
        if (e.stage === "end" && from !== "start") continue;
        if (!children.includes(e.stage)) problem(`factory.yaml · Unknown target ${from} → ${e.stage}.`);
      }
      return out.map(({ stage, when }) => ({ stage, when }));
    }
    const start = edges("start", scope.start.to);
    if (start[0]?.when) needs("Conditional start");
    const rows: Scope["stages"] = [];
    for (const [id, s] of Object.entries<Fields>(scope.stages)) {
      if (stages.has(id) || /^(start|end|foreman)$|\//.test(id)) problem(`factory.yaml · Invalid or repeated stage ${id}.`);
      stages.add(id);
      const gates = Object.entries<Fields>(s.gates || {}).map(([name, gate]) => ({ name, prompt: gate.prompt, outputs: gate.outputs, when: gate.when }));
      if (gates.some((g) => g.when)) needs("Conditional approvals");
      if (gates.some((g) => /^\d+$/.test(g.name))) needs("Numeric approval names");
      p.gates += gates.length;
      const row: Scope["stages"][number] = {
        ...(s["x-agentbook-worktree"] === true ? { worktree: true } : {}),
        id, name: s.displayName || id, worker: s.worker || worker, description: s.description,
        inputs: s.inputs, outputs: s.outputs, gates, to: edges(id, s.to),
      };
      if (s.extends) {
        row.extends = s.extends;
        needs("Shared components");
      } else {
        refs.push([id, row.worker, "worker"]);
        if (s.stages) {
          needs("Nested pipeline");
          row.scope = await graph(s, [...parents, worker]);
        } else if (typeof s.prompt === "string") row.prompt = s.prompt;
        else {
          row.file = s.prompt.file;
          try {
            row.prompt = await files.read(row.file);
            if (!row.prompt.trim()) problem(`${row.file} · Empty prompt.`);
          } catch (e) {
            problem(e.message);
          }
        }
      }
      rows.push(row);
    }
    const reached = new Set(start.map((e) => e.stage));
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of reached) for (const e of byId.get(id)?.to || []) reached.add(e.stage);
    if (!reached.has("end")) problem(`factory.yaml · No path to end for ${worker}.`);
    return { worker, start, stages: rows };
  }
  if (f.blueprint?.stages) p.graph = await graph(f.blueprint, []);
  p.stages = stages.size;

  // An automation with a schedule. A run starts at the workflow's first step, so
  // that's the one it names, or the foreman, whom one naming neither is for.
  function scheduled(id: string, file: string, r: Fields, input: string) {
    const triggers = (r.triggers || []).filter((t: Fields) => t.schedule);
    if (!triggers.length) return;
    const crons = triggers.map((t: Fields) => t.schedule.cron.trim().replace(/\s+/g, " "));
    const missing = [
      r.enabled === false && "enabled: true",
      r.stage && r.stage !== p.graph?.start[0]?.stage && "Start at another step",
      r.worker && r.worker !== lead?.id && "Worker delegation",
      ...overrides.map(([key, name]) => r[key] != null && name),
      triggers.some((t: Fields) => t.filter) && "Trigger filters",
      extended(r) && "Factory extensions",
      ...crons.map((cron: string) => !nextStart([cron]) && `Cron · ${cron.slice(0, 60)}`),
      input.length > INPUT && "Shorter input",
    ].filter(Boolean) as string[];
    const automation: PipelineAutomation & { file: string } = { id, file, crons, input, needs: [...new Set(missing)] };
    if (r.displayName) automation.name = r.displayName;
    (p.automations ||= []).push(automation);
  }
  for (const file of files.paths) {
    for (const [kind, pattern] of extras) {
      const slug = pattern.exec(file)?.[1];
      if (!slug) continue;
      const res = await load(kind, file);
      if (!res) continue;
      const r = res.data;
      const name = r.displayName || r.name || r.title || slug;
      p.resources.push({ kind, file, name, enabled: r.enabled });
      if (kind === "automation") scheduled(slug, file, r, res.body);
      if (kind === "scorer") needs("Scorers");
      if (kind === "import") needs("Shared components");
      if (r.worker) refs.push([file, r.worker, "worker"]);
      if (r.stage) refs.push([file, r.stage, "stage"]);
      if (r.runner) refs.push([file, r.runner, "runner"]);
      if (kind === "scorer") {
        for (const w of r.workers || []) refs.push([file, w, "worker"]);
        for (const s of r.stages || []) refs.push([file, s, "stage"]);
      }
    }
  }
  for (const [source, id, kind] of refs) {
    const found = kind === "stage" ? stages.has(id) : kind === "worker" ? p.team.some((w) => w.id === id) : files.paths.includes(`runners/${id}.yaml`);
    if (!found && id.includes("/")) needs("Shared components");
    else if (!found) problem(`${source} · Unknown ${kind} “${id}”.`);
  }
  const told = (id: string) => p.team.find((w) => w.id === id)?.instructions.length || 0;
  if (p.graph?.stages.some((s) => JSON.stringify(s).length + told(s.worker) > STEP_MAX)) needs("Long stage instructions");
  return p;
}
