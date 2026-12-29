// A workflow's files as an edit leaves them. Only what the edit changed is written again, on the text the files have.
// Which worker does a step is worked out here: the editor knows a step's agent, and a worker is that agent with what it's
// told, in one thread for the whole run.
import { YAMLMap, YAMLSeq, isMap, isSeq, Pair, Scalar } from "yaml";
import { GATE_ASKS, GATE_TAKES, draftOf, editable, nextId } from "../../shared/pipeline-draft.ts";
import type { Draft, DraftEdge, DraftStep } from "../../shared/pipeline-draft.ts";
import type { Pipeline } from "../../shared/pipelines.ts";
import { MODE } from "./factory.ts";
import { parts, resource } from "./schema.ts";
import { drop, keyOf, mapAt, node, put, say, yamlFile, yamlOf } from "./yaml.ts";

export type Files = Record<string, string>;
// A file's new text, or null for one that goes. By the path in the workflow's folder.
export type Changes = Record<string, string | null>;
// `on`: the automations it made that are to be turned on.
export type Edit = { changes: Changes; on: string[] };

type Worker = { id: string; harness: string; model: string; edits?: true; instructions: string; lead: boolean; made?: boolean; changed?: boolean };

const STAGE = ["displayName", "description", "worker", "inputs", "prompt", "outputs", "gates", "to"];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Who does each step. A worker all of whose steps go to another agent becomes that agent. One that keeps some gets a
// second beside it, told the same, and one that's there already is taken before either. A step that changes files and one
// that only reads are two agents too: a thread is in one mode for the whole run.
export function staff(d: Draft, team: Omit<Worker, "made" | "changed">[]) {
  const workers: Worker[] = team.map(({ id, harness, model, edits, instructions, lead }) => ({ id, harness, model, edits, instructions, lead }));
  const fits = (w: Pick<Worker, "harness" | "model" | "edits">, s: DraftStep) => w.harness === s.harness && w.model === s.model && !w.edits === !s.edits;
  const twin = (s: DraftStep, told: string) => workers.find((w) => fits(w, s) && w.instructions === told);
  for (const w of workers) {
    const steps = d.steps.filter((s) => s.worker === w.id);
    const [first] = steps;
    if (!first || fits(w, first) || !steps.every((s) => fits(first, s)) || twin(first, w.instructions)) continue;
    Object.assign(w, { harness: first.harness, model: first.model, edits: first.edits, changed: true });
  }
  const of: Record<string, string> = {};
  for (const s of d.steps) {
    const own = workers.find((w) => w.id === s.worker);
    const told = own?.instructions ?? d.instructions ?? "";
    let w = own && fits(own, s) ? own : twin(s, told);
    if (!w) {
      w = { id: nextId("worker", ...workers.map((x) => x.id)), harness: s.harness, model: s.model, edits: s.edits, instructions: told, lead: !workers.length, made: true };
      workers.push(w);
    }
    of[s.id] = w.id;
  }
  return { workers, of };
}

// A Markdown file: its YAML, to change, and the text under it.
function markdown(file: string, source: string) {
  const { head, body } = parts(file, source);
  const yaml = yamlFile(head);
  return {
    map: yaml.map,
    text(under?: string) {
      const out = `---\n${yaml.text()}---\n${under == null ? body : under && under + "\n"}`;
      return source.includes("\r\n") ? out.replace(/\n/g, "\r\n") : out;
    },
  };
}
const markdownOf = (head: object, under: string) => `---\n${yamlOf(head)}---\n${under && under + "\n"}`;

function edges(stage: YAMLMap, to: DraftEdge[], was: DraftEdge[] = []) {
  if (to.length === 1 && !to[0].when) return put(stage, "to", to[0].stage, STAGE);
  const old = stage.get("to", true);
  const rows = isSeq(old) ? old.items : [];
  const list = new YAMLSeq();
  list.items = to.map((e, i) => {
    const at = was.findIndex((x) => same(x, e));
    const row = rows[at >= 0 ? at : to.length === was.length ? i : -1];
    if (!isMap(row)) return node(e);
    if (at < 0 && was[i].stage !== e.stage) put(row, "stage", e.stage);
    if (at < 0 && was[i].when !== e.when) put(row, "when", e.when);
    return row;
  });
  put(stage, "to", list, STAGE);
}

// The steps, in the order they're drawn in.
function steps(blueprint: YAMLMap, d: Draft, was: Draft | null, of: Record<string, string>, prompt: (s: DraftStep) => boolean) {
  const stages = mapAt(blueprint, "stages");
  const pairs = new Map(stages.items.map((p) => [keyOf(p), p]));
  // An approval can go to another step, with one put in front of it.
  const gates = new Map<string, Pair>([...pairs].flatMap(([id, p]) => mapAt(p.value as YAMLMap, "gates").items.map((g) => [`${id}/${keyOf(g)}`, g] as [string, Pair])));
  const named = new Map((was?.steps || []).flatMap((s) => s.gates.map((g) => [g.id, g] as const)));
  const spaced = stages.items.some((p, i) => i && (p.key as Scalar).spaceBefore);
  stages.items = d.steps.map((s, i) => {
    const before = was?.steps.find((x) => x.id === s.id);
    const pair = before ? pairs.get(s.id) : new Pair(Object.assign(new Scalar(s.id), { spaceBefore: spaced && i > 0 }), new YAMLMap());
    const stage = pair.value as YAMLMap;
    if (s.name !== before?.name) put(stage, "displayName", s.name, STAGE);
    if (of[s.id] !== before?.worker) put(stage, "worker", of[s.id], STAGE);
    if (s.inputs !== (before?.inputs || "")) say(stage, "inputs", s.inputs, STAGE);
    if (s.prompt !== before?.prompt && !prompt(s)) put(stage, "prompt", s.prompt, STAGE);
    if (s.outputs !== (before?.outputs || "")) say(stage, "outputs", s.outputs, STAGE);
    if (!same(s.gates, before?.gates || [])) {
      const list = new YAMLMap();
      list.items = s.gates.map((g) => {
        const old = named.get(g.id);
        const asks = g.prompt || GATE_ASKS, takes = g.outputs || GATE_TAKES;
        if (!old) return new Pair(new Scalar(g.name), node({ prompt: asks, outputs: takes }));
        const pair = gates.get(g.id);
        if (old.name !== g.name) pair.key = new Scalar(g.name);
        if (old.prompt !== asks) put(pair.value as YAMLMap, "prompt", asks);
        if (old.outputs !== takes) put(pair.value as YAMLMap, "outputs", takes);
        return pair;
      }) as never;
      if (list.items.length) put(stage, "gates", list, STAGE);
      else drop(stage, "gates");
    }
    if (!same(s.to, before?.to)) edges(stage, s.to, before?.to);
    return pair;
  }) as never;
  delete stages.range;
  delete stages.flow;
}

const trigger = (cron: string, i: number) => ({ provider: "schedule", event: "cron_fired", schedule: { name: i ? `schedule-${i + 1}` : undefined, cron } });

// What starts it by itself. Any other trigger an automation has stays.
function schedules(files: Files, d: Draft, was: Pipeline | null): Edit {
  const changes: Changes = {}, on: string[] = [];
  const old = (was?.automations || []).filter(editable);
  const taken = (was?.resources || []).filter((r) => r.kind === "automation").map((r) => r.file.split("/")[1]);
  const start = was?.graph.start[0].stage;
  // Its schedule triggers, which it can lose, and any others.
  const triggers = (map: YAMLMap) => {
    const list = map.get("triggers", true) as unknown as YAMLSeq<YAMLMap>;
    delete list.range;
    return list;
  };
  for (const s of d.schedules) {
    const a = old.find((x) => x.id === s.id);
    if (!a) {
      const id = nextId("schedule", ...taken);
      taken.push(id);
      changes[`automations/${id}/automation.md`] = markdownOf({ triggers: s.crons.map(trigger) }, s.input);
      if (s.on) on.push(id);
      continue;
    }
    const timed = !same(s.crons, a.crons), told = s.input !== a.input;
    // One that names the first step goes on naming it.
    const first = d.start !== start && resource("automation", a.file, files[a.file]).data.stage === start;
    if (!timed && !told && !first) continue;
    const { map, text } = markdown(a.file, files[a.file]);
    if (first) put(map, "stage", d.start);
    if (timed) {
      const list = triggers(map);
      const set = list.items.filter((t) => t.has("schedule"));
      s.crons.forEach((cron, i) => (set[i] ? put(mapAt(set[i], "schedule"), "cron", cron) : list.items.push(node(trigger(cron, i)) as YAMLMap)));
      list.items = list.items.filter((t) => !set.includes(t) || set.indexOf(t) < s.crons.length);
    }
    if (a.needs.length) drop(map, "enabled");
    changes[a.file] = text(told ? s.input : undefined);
  }
  for (const a of old) {
    if (d.schedules.some((s) => s.id === a.id)) continue;
    const { map, text } = markdown(a.file, files[a.file]);
    const list = triggers(map);
    list.items = list.items.filter((t) => !t.has("schedule"));
    changes[a.file] = list.items.length ? text() : null;
  }
  return { changes, on };
}

// `was`: the workflow as `files` have it, or null for a new one, which is for `repository`.
export function edited(d: Draft, was: Pipeline | null, files: Files = {}, repository = ""): Edit {
  const before = was && draftOf(was);
  const { workers, of } = staff(d, was?.team || []);
  const lead = workers.find((w) => w.lead);
  const { changes, on } = schedules(files, d, was);
  const [owner, name] = repository.split("/");
  const manifest = yamlFile(was ? files["factory.yaml"] : yamlOf({
    schemaVersion: "0.2.0", name: d.name, repositories: [{ owner, name }],
    workerDefaults: { harness: { type: lead.harness, model: lead.model } },
    blueprint: { worker: lead.id, start: { to: d.start }, stages: {} },
  }));
  const blueprint = mapAt(manifest.map, "blueprint");
  if (before && before.name !== d.name) put(manifest.map, "name", d.name);
  if (before && before.start !== d.start) put(mapAt(blueprint, "start"), "to", d.start);
  // Instructions in a file of their own stay there, unless another step reads the same one.
  const reads = new Map((was?.graph.stages || []).filter((s) => s.file).map((s) => [s.id, s.file]));
  steps(blueprint, d, before, of, (s) => {
    const file = reads.get(s.id);
    if (!file || [...reads.values()].filter((x) => x === file).length > 1) return false;
    changes[file] = s.prompt + "\n";
    return true;
  });
  changes["factory.yaml"] = manifest.text();
  for (const w of workers) {
    const file = `workers/${w.id}/worker.md`;
    const harness = { type: w.harness, model: w.model };
    if (w.made) changes[file] = markdownOf({ workerRole: w.lead ? "foreman" : undefined, harness: was || !w.lead ? harness : undefined, [MODE]: w.edits && "auto" }, w.instructions);
    else if (w.changed) {
      const { map, text } = markdown(file, files[file]);
      drop(map, "model");
      put(map, "harness", harness);
      if (w.edits) put(map, MODE, "auto");
      else drop(map, MODE);
      changes[file] = text();
    }
  }
  // A worker the edit left with no step goes, unless an automation names it, and so do the instructions of a step that did.
  const named = (was?.automations || []).map((a) => resource("automation", a.file, files[a.file]).data.worker);
  for (const id of new Set(before?.steps.map((s) => s.worker))) {
    if (id !== lead.id && !named.includes(id) && !Object.values(of).includes(id)) changes[`workers/${id}/worker.md`] = null;
  }
  for (const file of reads.values()) if (!d.steps.some((s) => reads.get(s.id) === file)) changes[file] = null;
  for (const [file, text] of Object.entries(changes)) if (text === files[file]) delete changes[file];
  return { changes, on };
}
