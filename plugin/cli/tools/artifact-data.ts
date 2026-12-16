// ab_artifact_data (design/unified-artifacts.md, "App"): the rows an app keeps, which its page reads and writes with
// claude.use("db"), read and written by an agent as its person. What's said here of paths and rules is
// plugin/shared/app-rows.ts's; the server does the rest (server/api/app-data.ts).

import path from "node:path";
import { refusal } from "../artifact-files.ts";
import { tool, text, err } from "./tool.ts";
import { pathOn } from "./disk.ts";

type Write = { path?: unknown; data?: unknown; merge?: unknown; delete?: unknown };
// Rows from a JSON file: [{ path, data }], or { "tasks/t1": { … } }.
function writesIn(json: unknown): Write[] | null {
  if (Array.isArray(json)) return json as Write[];
  return json && typeof json === "object" ? Object.entries(json).map(([path, data]) => ({ path, data })) : null;
}

// What's in a filter: the field and the operator, then a value of any plain kind, or a list of them (in, not-in).
const VALUE = { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] } as const;
const FILTER_PART = { anyOf: [...VALUE.anyOf, { type: "array", items: VALUE }] } as const;

export default tool({
  name: "ab_artifact_data",
  description: `Read or write the rows an app keeps: what its page stores with \`await claude.use("db")\`, outside its files, so they stay through its versions (ab_artifact_guide, topic data). Use it to read what people put in an app (votes, a checklist, a form's answers), to fill one you made, or to bring over an app's rows from claude.ai. Whoever has the app open sees a change at once.
- artifact alone: what it keeps (each collection, how many rows), its rules, and me, your person's id in it.
- path: a row ("tasks/t1", an even number of parts) or a collection ("tasks", odd), with where: [["done", "==", false]] (==, !=, <, <=, >, >=, in, not-in, array-contains), order: ["due", "desc"] and limit.
- writes: [{ path, data }] puts each row in whole, { path, data, merge: true } changes some of a row's fields, { path, delete: true } takes one out: all of them or none, up to 2000. Or file: a JSON file where you work, [{ path, data }] or { "tasks/t1": { … } }, for many.
You read and write as your person does: what the app's rules keep from them, and other people's own rows (data/users/<id>/…), you don't get either.`,
  inputSchema: {
    type: "object",
    properties: {
      artifact: { type: "string", description: "The app's id." },
      path: { type: "string", description: "A row's path or a collection's, to read it." },
      where: { type: "array", items: { type: "array", items: FILTER_PART }, description: 'Filters on a collection: [field, op, value].' },
      order: { type: "array", items: { type: "string" }, description: '[field, "asc" or "desc"].' },
      limit: { type: "number" },
      writes: { type: "array", items: { type: "object" }, description: "[{ path, data, merge? } or { path, delete: true }]." },
      file: { type: "string", description: "A JSON file of rows to write, where you work." },
    },
    required: ["artifact"],
  },
  brief: "ab_artifact_data: read or write the rows an app keeps (claude.use(\"db\") in its page).",
  async run(args, { call, disk, where }) {
    if (!args.artifact) return err("Which app? artifact: its id.");
    let writes: Write[] | undefined = Array.isArray(args.writes) ? (args.writes as Write[]) : undefined;
    if (args.file) {
      if (writes) return err("Give the rows one way: writes or file.");
      const p = pathOn(disk, where, String(args.file));
      const secret = refusal(path.resolve(p));
      if (secret) return err(secret);
      let json: unknown;
      try {
        json = JSON.parse((await disk.read(p)).toString("utf8"));
      } catch (e) {
        return err(`Couldn't read rows from ${p}: ${(e as Error).message}`);
      }
      const got = writesIn(json);
      if (!got?.length) return err(`${p} has no rows: [{ path, data }], or { "tasks/t1": { … } }.`);
      writes = got;
    }
    const r = await call("POST", "/artifacts/data", { artifact: String(args.artifact), ...(writes ? { writes } : { path: args.path, where: args.where, order: args.order, limit: args.limit }) }, { timeout: 60000 });
    if (writes) return text(`${[r.wrote ? `Wrote ${r.wrote} row${r.wrote === 1 ? "" : "s"}` : "", r.deleted ? `${r.wrote ? "took out" : "Took out"} ${r.deleted}` : ""].filter(Boolean).join(", ")} in "${r.title}" (${r.rows} in all): ${r.url}`);
    if (!args.path) {
      const rules = r.rules?.length ? `Its rules: ${JSON.stringify(r.rules)}` : "No rules of its own: whoever sees it reads, the people who keep it write, and data/users/<id>/ is each person's own.";
      const kept = r.collections?.length ? `It keeps ${r.rows} row${r.rows === 1 ? "" : "s"} you can read:\n${r.collections.map((c: { path: string; rows: number }) => `- ${c.path}: ${c.rows}`).join("\n")}` : "It keeps no rows you can read yet.";
      return text(`"${r.title}" (${r.id}): ${r.url}\n${kept}\n${rules}\nme: ${r.me} (${r.level})`);
    }
    if ("row" in r) return text(r.row ? `${r.path}:\n${JSON.stringify(r.row, null, 1)}` : `There's no row "${r.path}" that you can read.`);
    const rows = r.rows as { path: string; data: unknown }[];
    return text(`${r.path}: ${r.total} row${r.total === 1 ? "" : "s"}${rows.length < r.total ? `, the first ${rows.length} of them here (narrow it with where, or set order and limit)` : ""}\n${rows.map((x) => `${x.path} ${JSON.stringify(x.data)}`).join("\n")}`);
  },
});
