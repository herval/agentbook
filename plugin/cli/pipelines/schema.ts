// The unmodified MIT-licensed Open Factory Spec 0.2.0 schemas in ./schemas
// https://github.com/warpdotdev/open-factory-spec/tree/131a6e04ef01c287967a0470a55a9cf48b05b907/schemas
// All references resolve locally. Only these fixed, versioned schemas compile.
import { Ajv2020 } from "ajv/dist/2020.js";
import { parseDocument } from "yaml";
import common from "./schemas/common.schema.json" with { type: "json" };
import factory from "./schemas/factory.schema.json" with { type: "json" };
import worker from "./schemas/worker.schema.json" with { type: "json" };
import automation from "./schemas/automation.schema.json" with { type: "json" };
import runner from "./schemas/runner.schema.json" with { type: "json" };
import webhook from "./schemas/webhook.schema.json" with { type: "json" };
import scorer from "./schemas/scorer.schema.json" with { type: "json" };
import benchmark_suite from "./schemas/benchmark-suite.schema.json" with { type: "json" };
import benchmark_task from "./schemas/benchmark-task.schema.json" with { type: "json" };
import imported from "./schemas/import.schema.json" with { type: "json" };

const schemas = {
  "common": common,
  "factory": factory,
  "worker": worker,
  "automation": automation,
  "runner": runner,
  "webhook": webhook,
  "scorer": scorer,
  "benchmark-suite": benchmark_suite,
  "benchmark-task": benchmark_task,
  "import": imported,
};
export type Kind = keyof typeof schemas;
const ajv = new Ajv2020({ strict: false, validateFormats: false, ownProperties: true });
for (const [name, doc] of Object.entries(schemas)) ajv.addSchema(doc, name + ".schema.json");

// Reject aliases and exotic mapping keys before turning YAML into normal JS objects.
// No shared references, object prototypes or non-JSON numbers in persisted plans.
function check(value: unknown, depth = 0) {
  if (depth > 48) throw Error("More than 48 levels of nesting.");
  if (typeof value === "number" && !Number.isFinite(value)) throw Error("Invalid number.");
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) throw Error(`Reserved key “${key}”.`);
    check(child, depth + 1);
  }
}

// A file's YAML, and the text under it: only a Markdown file has one.
export function parts(file: string, source: string) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (!file.endsWith(".md")) return { head: lines.join("\n"), body: "" };
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---");
  if (lines[0].trimEnd() !== "---" || end < 1) throw Error(`${file} · Missing --- frontmatter.`);
  return { head: lines.slice(1, end).join("\n"), body: lines.slice(end + 1).join("\n") };
}

export function resource(kind: Kind, file: string, source: string) {
  const md = file.endsWith(".md");
  const { head, body: under } = parts(file, source);
  const body = under.trim();
  const doc = parseDocument(head, { stringKeys: true, uniqueKeys: true, prettyErrors: false });
  const problem = doc.errors[0] || doc.warnings[0];
  if (problem) {
    const line = head.slice(0, problem.pos[0]).split("\n").length + Number(md);
    throw Error(`${file}:${line} · ${problem.message}`);
  }
  let data;
  try {
    data = md && !doc.contents ? {} : doc.toJS({ maxAliasCount: 0 });
    check(data);
  } catch (e) {
    throw Error(`${file} · ${e.message}`);
  }
  if (kind === "factory" && data?.schemaVersion !== "0.2.0") throw Error(`${file} · Expected schemaVersion "0.2.0".`);
  const validate = ajv.getSchema(kind + ".schema.json")!;
  if (!validate(data)) {
    const err = validate.errors![0];
    throw Error(`${file}${err.instancePath} · ${err.message}`);
  }
  if (kind === "scorer" && !body) throw Error(`${file} · Missing rubric.`);
  return { data: data as Record<string, any>, body };
}
