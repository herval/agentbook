#!/usr/bin/env node
// Mermaid diagrams agents write, asked of Mermaid itself (plugin/shared/mermaid.ts, plugin/lib/mermaid-check.ts): the ```mermaid
// blocks in a Markdown text and the diagrams in what an agent sends a tool, Mermaid's error said in a line, Mermaid's
// own answer from its worker, and the hook that hands Claude that error after it writes a file (hooks/hook.ts,
// MermaidCheck), as hooks.json starts it. A tool turning a diagram away is in test/tools.ts.
// Run: node test/mermaid.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cleanEnv } from "../plugin/lib/common.ts";
import { mermaidBlocks, mermaidInArgs, mermaidInFile, mermaidWhy } from "../plugin/shared/mermaid.ts";
import { mermaidError } from "../plugin/lib/mermaid-check.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};
const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-mermaid-"));

// A sequence diagram with a ; in a message, the way an agent writes one: Mermaid ends the message there, and reads
// what follows as a statement of its own.
const BROKEN = `sequenceDiagram
    participant App as Web app
    participant API as Orders API
    participant Q as Queue
    App->>API: POST /orders
    API->>API: check stock, price, limits; reserve
    API->>Q: order.created`;
const FIXED = BROKEN.replace("limits; reserve", "limits, then reserve");

// ---------- finding them ----------
const md = ["# Plan", "", "```mermaid", "sequenceDiagram", "  A->>B: hi", "```", "", "- a step", "  ~~~~ Mermaid", "  flowchart LR", "    A --> B", "  ~~~~", "", "````markdown", "```mermaid", "not a diagram: an example", "```", "````", "```mermaidx", "nor this", "```", "```mermaid", "graph TD", " a-->b"].join("\n");
const blocks = mermaidBlocks(md);
check(blocks.length === 3 && blocks[0].line === 3 && blocks[0].offset === 3 && blocks[0].src === "sequenceDiagram\n  A->>B: hi", "a ```mermaid block in Markdown: its source, and the line its fence is on", JSON.stringify(blocks));
check(blocks[1]?.line === 9 && blocks[1]?.src === "flowchart LR\n  A --> B" && blocks[2]?.line === 22 && blocks[2]?.src === "graph TD\n a-->b", "one indented in a list (~~~~, any case), and one left open to the end, as Markdown has them");
check(!blocks.some((b) => /example|nor this/.test(b.src)), "one shown inside another block, or another language, isn't a diagram");
check(mermaidInFile("flow.mmd", "graph TD\n a-->b").length === 1 && mermaidInFile("README.MD", md).length === 3 && !mermaidInFile("main.ts", md).length, "a file: a .mmd one whole, a Markdown one's blocks, any other none");
const inArgs = mermaidInArgs({ title: "x", mermaid: "```mermaid\nflowchart LR\n a-->b\n```", widgets: [{ type: "diagram", data: { mermaid: "pie\n \"a\" : 1" } }, { type: "diagram", data: { mermaid: "not a diagram" } }], text: "Done.\n\n```mermaid\ngraph TD\n a-->b\n```" });
check(inArgs.map((d) => d.at).join(" ") === "mermaid widgets[0].data.mermaid text" && inArgs[0].src === "flowchart LR\n a-->b" && inArgs[2].line === 3, "what an agent sends a tool: each mermaid it gives, fence off, and each block in its text, with where it is", JSON.stringify(inArgs));
check(!inArgs.some((d) => d.src === "not a diagram"), "a mermaid that names no kind of diagram is left to the tool, which says why itself");

// ---------- Mermaid's answer ----------
const t0 = Date.now();
const broken = await mermaidError(BROKEN);
check(/^Parse error on line 6:/.test(broken || ""), "Mermaid itself finds the ; that ends a message, on its line", broken);
console.log(`      (Mermaid loaded and answered in ${Date.now() - t0} ms)`);
const why = mermaidWhy(broken || "", 40);
check(why.startsWith("Parse error on line 6 (line 46 of the file)") && /limits; reserve/.test(why) && /found the end of a statement \(a line break, or a ;\)/.test(why) && !/Expecting/.test(why), "its error in a line: where, in the diagram and in the file, what it read there, and what it found", why);
check((await mermaidError(FIXED)) === null && (await mermaidError(BROKEN.replace("limits; reserve", "limits#59; reserve"))) === null, "worded without the ;, or with #59; for it, it parses");
const kinds = {
  flowchart: "flowchart LR\n  A[start] --> B{ok?}\n  B -->|yes| C[\"done (for now)\"]\n  B -- no --> A",
  state: "stateDiagram-v2\n  [*] --> Paid\n  Paid --> [*]",
  class: "classDiagram\n  Animal <|-- Duck",
  er: "erDiagram\n  CUSTOMER ||--o{ ORDER : places",
  gantt: "gantt\n  title Plan\n  section A\n  one :a1, 2026-01-01, 3d",
  mindmap: "mindmap\n  root\n    a\n    b",
  timeline: "timeline\n  2026 : v1",
  pie: 'pie\n  "a" : 1\n  "b" : 2',
  gitGraph: "gitGraph\n  commit\n  branch dev\n  commit\n  checkout main\n  merge dev",
  journey: "journey\n  title t\n  section s\n    a: 5: me",
  xychart: "xychart-beta\n  x-axis [a, b]\n  bar [1, 2]",
};
const wrong: string[] = [];
for (const [k, src] of Object.entries(kinds)) if ((await mermaidError(src)) !== null) wrong.push(k);
check(!wrong.length, "a diagram of each kind agents send parses, those that need a page to draw in too", wrong.join(", "));
check(/^Parse error on line 2:/.test((await mermaidError("flowchart LR\n  A --> B[one (two)]")) || "") && /^Parse error on line 3:/.test((await mermaidError("stateDiagram-v2\n  [*] --> A\n  A -> B")) || ""), "a flowchart label with ( ) not in quotes, and a state diagram's -> , are Mermaid's errors too");

// ---------- the hook ----------
const repo = path.join(dir, "repo");
fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
const plan = path.join(repo, "docs", "plan.md");
const doc = (...diagrams: string[]) => ["# Orders", "", "How it works:", "", ...diagrams.flatMap((d) => ["```mermaid", d, "```", ""])].join("\n");
const env = cleanEnv({ AGENTBOOK_HOME: path.join(dir, "home"), AGENTBOOK_OFF: "" });
// Claude Code's PostToolUse input for a Write or an Edit: what it was given, and the file as it was before.
const inputOf = (tool: string, now: string, was: string | null, file = plan) => {
  fs.writeFileSync(file, now);
  return JSON.stringify({ session_id: "s1", cwd: repo, hook_event_name: "PostToolUse", tool_name: tool, tool_input: tool === "Write" ? { file_path: file, content: now } : { file_path: file, old_string: "x", new_string: "y" }, tool_response: { filePath: file, originalFile: was } });
};
const hook = (input: string) => {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, "hooks", "hook.ts"), "MermaidCheck"], { input, env, encoding: "utf8", timeout: 30e3 });
  return { status: r.status, said: r.stdout.trim() ? JSON.parse(r.stdout) : null, err: r.stderr };
};
const wrote = hook(inputOf("Write", doc(FIXED, BROKEN), null));
const reason: string = wrote.said?.reason || "";
check(wrote.status === 0 && wrote.said?.decision === "block", "a file Claude writes with a diagram Mermaid can't parse: it's handed Mermaid's error", wrote.err || JSON.stringify(wrote.said));
check(/^agentbook: Mermaid can't parse a diagram you just wrote in docs\/plan\.md/.test(reason) && /- The diagram at line 15: Parse error on line 6 \(line 21 of the file\)/.test(reason) && /#59;/.test(reason) && !/line 5:/.test(reason), "only the one that doesn't parse, where it is in the file (from the folder Claude works in), and what usually breaks one", reason);
check(hook(inputOf("Edit", doc(FIXED, FIXED), doc(FIXED, BROKEN))).said === null, "an edit that fixes it hears nothing");
check(hook(inputOf("Edit", doc(BROKEN, FIXED, "graph TD\n  a-->b"), doc(BROKEN, FIXED))).said === null, "nor one that leaves a broken diagram the file had as it was: that isn't its doing");
const two = hook(inputOf("Edit", doc(BROKEN, "flowchart LR\n  A --> B[one (two)]", BROKEN.replace("Web app", "Phone app")), doc(BROKEN))).said?.reason || "";
check(/can't parse 2 diagrams/.test(two) && /line 15:/.test(two) && /line 20:/.test(two) && !/line 5:/.test(two), "one that adds two, or changes one, hears of those two", two);
check(hook(inputOf("Write", "graph TD\n  a-->", null, path.join(repo, "flow.mmd"))).said?.decision === "block" && hook(inputOf("Write", "graph TD\n  a-->b", null, path.join(repo, "flow.mmd"))).said === null, "a .mmd file is one diagram");
check(hook(inputOf("Write", doc(FIXED), null)).said === null && hook(JSON.stringify({ tool_name: "Write", tool_input: {} })).said === null, "a diagram that parses, or no file, and it says nothing");
const off = spawnSync(process.execPath, [path.join(PLUGIN, "hooks", "hook.ts"), "MermaidCheck"], { input: inputOf("Write", doc(BROKEN), null), env: { ...env, AGENTBOOK_OFF: "1" }, encoding: "utf8", timeout: 30e3 });
check(off.status === 0 && !off.stdout.trim(), "nor in a session started with agentbook off");

// As hooks.json starts it: only for a Markdown or .mmd file Claude wrote, and only when "mermaid" is in what it hands
// the hook, so another edit doesn't start Node.
const gate = JSON.parse(fs.readFileSync(path.join(PLUGIN, "hooks", "hooks.json"), "utf8")).hooks.PostToolUse.find((h) => h.matcher === "Write|Edit|MultiEdit");
check(gate && gate.hooks[0].command.includes("MermaidCheck"), "hooks.json runs it after Write, Edit and MultiEdit");
const shell = (input: string) => spawnSync("/bin/sh", ["-c", gate.hooks[0].command], { input, env: { ...env, CLAUDE_PLUGIN_ROOT: PLUGIN }, encoding: "utf8", timeout: 30e3 });
const viaShell = shell(inputOf("Edit", doc(BROKEN), null));
check(viaShell.status === 0 && JSON.parse(viaShell.stdout || "{}").decision === "block", "a Markdown file with a broken diagram: the shell starts it, and Claude is told", viaShell.stderr);
const code = path.join(repo, "draw.ts");
const notMd = shell(inputOf("Write", `// mermaid\nexport const x = "\`\`\`mermaid\\ngraph TD\\n  a-->";\n`, null, code));
const noWord = shell(inputOf("Write", "# Notes\n\nNo diagrams here.\n", null));
check(notMd.status === 0 && !notMd.stdout && noWord.status === 0 && !noWord.stdout, "another kind of file, or a Markdown file with no diagram: nothing starts");

fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
