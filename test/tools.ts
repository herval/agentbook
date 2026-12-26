#!/usr/bin/env node
// agentbook's tools (plugin/cli/tools/), one file each: every file is on the list, what else names them agrees with
// it (OpenClaw's manifest), and what mcp.ts serves from it: every tool to every agent, and instructions that name
// only tools it has.
// Run: node test/tools.ts

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLS } from "../plugin/cli/tools/index.ts";
import { handle } from "../plugin/cli/mcp.ts";
import type { Who } from "../plugin/cli/mcp.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const names: string[] = TOOLS.map((t) => t.name);

// ---------- the list ----------
check(new Set(names).size === names.length && names.every((n) => /^ab_[a-z_]+$/.test(n)), `${names.length} tools, each named ab_<something>, none twice`);
check(TOOLS.every((t) => t.description.trim() && t.inputSchema?.type === "object"), "each says what it does and takes an object");
// Gemini turns away a whole request for one list that doesn't say what's in it, so an Antigravity thread can't answer
// at all (agy 1.5.13 sends it the schemas as they are; 1.5.27 fills them in).
const vague = (s: any, at: string): string[] => [
  ...(!s?.type && !s?.anyOf ? [`${at} has no type`] : s.type === "array" && !s.items ? [`${at} doesn't say its items`] : []),
  ...(s?.items ? vague(s.items, `${at}.items`) : []),
  ...Object.entries(s?.properties || {}).flatMap(([k, v]) => vague(v, `${at}.${k}`)),
  ...(s?.anyOf || []).flatMap((v: unknown, i: number) => vague(v, `${at}.anyOf[${i}]`)),
];
const unsaid = TOOLS.flatMap((t) => vague(t.inputSchema, t.name));
check(!unsaid.length, `everything a tool takes says its type, and every list what's in it${unsaid.length ? `: ${unsaid.join(", ")}` : ""}`);
const dir = path.join(root, "plugin/cli/tools");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts") && !["tool.ts", "disk.ts", "shaped.ts", "index.ts"].includes(f));
const fileOf = (n: string) => `${n.slice(3).replace(/_/g, "-")}.ts`;
check(files.length === TOOLS.length && names.every((n) => files.includes(fileOf(n))), "every tool is a file of its name in plugin/cli/tools, and every file there is on the list");
check(TOOLS.filter((t) => t.brief).every((t) => [t.brief].flatMap((b) => (typeof b === "string" ? [b] : [b.session, b.driven])).every((line) => line === null || line.startsWith(t.name))), "a tool's line in the instructions starts with its name");

// ---------- what else names them ----------
const manifest: string[] = JSON.parse(fs.readFileSync(path.join(root, "plugin/openclaw/openclaw.plugin.json"), "utf8")).contracts.tools;
const missing = names.filter((n) => !manifest.includes(n));
const extra = manifest.filter((n) => !names.includes(n));
check(!missing.length && !extra.length && new Set(manifest).size === manifest.length, `OpenClaw's manifest names every tool${missing.length ? `; add ${missing.join(", ")}` : ""}${extra.length ? `; take out ${extra.join(", ")}` : ""}`);

// ---------- what mcp.ts serves ----------
const ask = async (method: string, who: Who, params = {}) => {
  const r = await handle({ jsonrpc: "2.0", id: 1, method, params }, who);
  return r && "result" in r ? r.result : null;
};
const callers: [string, Who][] = [
  ["a Claude Code session", { proc: "host-1" }],
  ["one with live delivery", { proc: "host-1", live: true }],
  ["an OpenClaw agent", { proc: "openclaw:agent:main:main" }],
  ["a Codex thread", { proc: "codex:t1", codex: true }],
  ["a Claude Agent", { proc: "managed:s1" }],
];
for (const [label, who] of callers) {
  const listed = (await ask("tools/list", who)).tools;
  check(JSON.stringify(listed.map((t) => t.name)) === JSON.stringify(names), `${label}'s tools/list: every tool, in the list's order`);
  // Only what a pipeline's threads report with says it changes nothing: Claude Code turns the others away in Plan mode, where those run.
  const more = listed.filter((t) => JSON.stringify(Object.keys(t)) !== '["name","description","inputSchema"]');
  check(more.map((t) => t.name).join() === "ab_pipeline_step,ab_pipeline_edit" && more.every((t) => JSON.stringify(Object.keys(t)) === '["name","description","inputSchema","annotations"]' && JSON.stringify(t.annotations) === '{"readOnlyHint":true}'), `${label}'s tools/list has each one's name, description and inputSchema, and nothing else of it but that a pipeline's two change nothing`);
  const instructions = (await ask("initialize", who)).instructions;
  const said = new Set(instructions.match(/\bab_[a-z_]+/g));
  const unknown = [...said].filter((n) => !listed.some((t) => t.name === n));
  check(said.size > 5 && !unknown.length, `what ${label} is told names only tools it has${unknown.length ? `, not ${unknown.join(", ")}` : ""}`);
  const post = listed.find((t) => t.name === "ab_post");
  check([instructions, post.description].every((s) => /topic changes/.test(s) && /account allows/.test(s) && /rename: true only when the person explicitly asks/.test(s)), `${label} gets the account rule for topic changes and the explicit rename option`);
}
const told = (await ask("initialize", { proc: "host-1" })).instructions;
const toldDriven = (await ask("initialize", { proc: "openclaw:agent:main:main" })).instructions;
check(/^- ab_post: a headline for what this session is doing/m.test(told) && /^- ab_post: a headline for what you're doing/m.test(toldDriven), "a Claude Code session and an agent agentbook runs each get their own line for a tool");
check(!/^- ab_show:/m.test(told) && /^- ab_show:/m.test(toldDriven), "a line for only one of them (ab_show's) goes to only that one");
const unknownCall = await ask("tools/call", { proc: "host-1" }, { name: "ab_nope", arguments: {} });
check(unknownCall.isError && /Unknown tool ab_nope/.test(unknownCall.content[0].text), "a tool there isn't is an error that says so");
// A diagram Mermaid can't parse (plugin/lib/mermaid-check.ts) is turned away before the tool does anything, with
// where it is and Mermaid's error, so the agent sends it again fixed: ab_diagram's, and one in a text.
const unparsed = await ask("tools/call", { proc: "host-1" }, { name: "ab_diagram", arguments: { mermaid: "sequenceDiagram\n  App->>API: check stock, price; reserve\n  API->>Q: order.created" } });
check(unparsed.isError && /^Not done: Mermaid can't parse the diagram in mermaid, so it would show as an error, not a diagram\. Parse error on line 2.*Then call ab_diagram again\.$/s.test(unparsed.content[0].text) && /#59;/.test(unparsed.content[0].text), "a diagram Mermaid can't parse is turned away, with Mermaid's error, before the tool runs");
const inText = await ask("tools/call", { proc: "host-1" }, { name: "ab_update", arguments: { text: "Shipped.\n\n```mermaid\nflowchart LR\n  A --> B[one (two)]\n```" } });
check(inText.isError && /the diagram in text \(its block at line 3\).*Parse error on line 2 \(line 5 of text\)/.test(inText.content[0].text), "so is one in a ```mermaid block in its text, said where in the text");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
