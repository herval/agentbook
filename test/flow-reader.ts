#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFlow } from "../server/flow-reader.ts";
import type { Catalog } from "../server/watch-reader.ts";

const agent = (name: string, machine: string) => ({ name, id: name + "-" + machine, kind: name.toLowerCase(), machine, machine_id: machine, online: true });
const cat: Catalog = {
  agents: [agent("Claude", "desk"), agent("Codex", "desk"), agent("Claude", "away")],
  connectors: [{ id: "source", kind: "github", name: "GitHub", usable: true }], decider: false,
  repos: ["acme/storefront"], notes: [{ id: "1", title: "Daily" }],
  workspaces: [{ id: "work", name: "storefront", repo: "github.com/acme/storefront", folders: [] }],
};
const read = (text: string, refs: unknown = []) => readFlow(text, cat, refs, "desk");
const text = "Every 30 minutes, read the build checks. If any fail, have @Codex explain the failures. Ask me for approval. Then have @Claude draft a fix.";
const preview = await read(text);
assert.deepEqual(preview.phrases.map((p) => p.kind), ["trigger", "checks", "agent", "approval", "agent"]);
assert.equal(preview.schedule, "30m");
assert.equal(preview.phrases[2].condition, "failed > 0");
assert.equal(preview.phrases.at(-1).agent, "Claude-desk");
assert.deepEqual(preview.phrases.map((p) => text.slice(p.from, p.to)), [
  "Every 30 minutes", "read the build checks.", "If any fail, have @Codex explain the failures.", "Ask me for approval.", "Then have @Claude draft a fix.",
]);
const repeated = "Have @Claude check 📋.\nAsk me for approval.\nHave @Claude check 📋. Ask me for approval.";
const both = await read(repeated);
assert.equal(both.phrases[3].from, repeated.lastIndexOf("Ask"));
assert.equal(both.phrases[2].from, repeated.lastIndexOf("Have"));
assert.equal((await read("Have @Bob explain failures.")).phrases[0].agent, undefined);
assert.equal((await read("Every weekday at 9, have Claude on desk summarize changes.", [{ id: "Claude-desk", text: "Claude on desk", kind: "agent" }])).phrases[1].prompt, "summarize changes");
for (const line of [
  "Ask me before publishing.", "Have @Claude draft a fix and ask for permission.",
  "If billing fails, have @Codex report.", "Have @Codex retry unless cancelled.",
  "Every day, have @Claude check. Then have @Unknown publish after approval.",
  "Have @Claude report then have @Codex fix bugs.",
]) assert.ok((await read(line)).phrases.some((p) => p.problem), line);
const watch = await read("Watch for PRs in storefront, have @Claude review them.");
assert.equal(watch.watch?.source, "github");
assert.equal(watch.phrases[1]?.prompt, "review them");
assert.equal(watch.watch.also_now, undefined);
const hidden = await read("Have @Codex read the handbook.", [{ id: "unknown", kind: "note", text: "handbook" }]);
assert.deepEqual(hidden.links, []);
console.log("PASS  Flow previews bind known agents on one machine, keep exact spans and reject unresolved gates and conditions.");
