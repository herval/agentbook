// What Antigravity CLI keeps of a session, read-only: its transcript, one JSON record a line, at
// ~/.gemini/antigravity-cli/brain/<session>/.system_generated/logs/transcript.jsonl (the path its hooks are given).
// A USER_INPUT record starts a turn; a PLANNER_RESPONSE is what the model said (`content`) and the tools it called
// (`tool_calls`, each argument JSON-encoded), and the GENERIC records after it are those calls' outputs, in order.
// Its thinking stays out.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canon, SEEN_TOOL } from "../../transcript.ts";
import { addSay, addTool, blank, quietTool, short, toolDone } from "../kit/steps.ts";
import type { DriverDigest } from "../kit/steps.ts";

// Where agy keeps its data: AGENTBOOK_AGY_DATA says, for tests (agy's own --app-data-dir isn't read here).
const DATA = () => process.env.AGENTBOOK_AGY_DATA || path.join(os.homedir(), ".gemini", "antigravity-cli");
// Its MCP servers, as its settings have them, and the tools it last listed for each (mcp/<server>/<tool>.json).
export const agyMcpConfig = () => process.env.AGENTBOOK_AGY_MCP_CONFIG || path.join(os.homedir(), ".gemini", "config", "mcp_config.json");
export const agyMcpTools = () => path.join(DATA(), "mcp");
export const transcriptOf = (id: string) => path.join(DATA(), "brain", id, ".system_generated", "logs", "transcript.jsonl");

// Without --process-per-session, agy shared one MCP pool across sessions and wrote a fresh mcp/agentbook_<8hex>/
// schema folder for every session after the first. Sweep those leaked folders once agy isolates its sessions.
const LEAKED_MCP = /^agentbook_[0-9a-f]{8}$/;
export function cleanLeakedMcpDirs(): number {
  const dir = path.join(DATA(), "mcp");
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of entries) {
    if (!LEAKED_MCP.test(name)) continue;
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      removed++;
    } catch {}
  }
  return removed;
}

// agy's own tools, by the name and input agentbook knows each kind by. Others keep their name and input.
const TOOLS: Record<string, (a: Record<string, any>) => [string, Record<string, unknown>]> = {
  run_command: (a) => ["Bash", { command: a.CommandLine ?? a.command ?? "" }],
  view_file: (a) => ["Read", { file_path: a.AbsolutePath ?? a.file_path }],
  write_to_file: (a) => ["Write", { file_path: a.TargetFile ?? a.file_path, content: a.CodeContent ?? "" }],
  replace_file_content: (a) => ["Edit", { file_path: a.TargetFile ?? a.file_path }],
  multi_replace_file_content: (a) => ["Edit", { file_path: a.TargetFile ?? a.file_path }],
  grep_search: (a) => ["Grep", { pattern: a.Query ?? a.pattern, path: a.SearchPath ?? a.path }],
  find_by_name: (a) => ["Glob", { pattern: a.Pattern ?? a.pattern, path: a.SearchDirectory ?? a.path }],
  search_web: (a) => ["WebSearch", { query: a.query ?? a.Query }],
  read_url_content: (a) => ["WebFetch", { url: a.Url ?? a.url }],
};
// Whether a tool is one of agentbook's own (ab_post, ab_ask…), by the name agy gives it: mcp_agentbook_ab_post,
// or mcp_agentbook_<8hex>_ab_post in sessions started before --process-per-session isolated its MCP pool.
export const bookName = (name: unknown) => /^mcp_agentbook_(?:[0-9a-f]{8}_)?(ab_\w+)$/.exec(String(name || ""))?.[1] || null;
// A call to one of agentbook's tools, with the tool's own input: by that name, or through agy's call_mcp_tool, which
// says the server and the tool in its input (ServerName, ToolName, Arguments), and which agy calls by those. Null for
// any other call.
export function bookCall(name: unknown, args: Record<string, any> | null | undefined): { tool: string; args: Record<string, any> } | null {
  const a = args && typeof args === "object" ? args : {};
  const named = bookName(name);
  if (named) return { tool: named, args: a };
  if (name !== "call_mcp_tool" || a.ServerName !== "agentbook" || !/^ab_\w+$/.test(String(a.ToolName || ""))) return null;
  return { tool: a.ToolName, args: a.Arguments && typeof a.Arguments === "object" ? a.Arguments : {} };
}
// A tool call as a step's tool and input, and whether it stays off the steps (agentbook's own tools, but for those
// that read other threads). Null when agy didn't name it.
export function namedTool(name: unknown, args: Record<string, any> | null | undefined) {
  const n = String(name || "");
  if (!n) return null;
  const a = args && typeof args === "object" ? args : {};
  const book = bookCall(n, a);
  if (book) return { name: `mcp__agentbook__${book.tool}`, args: book.args, quiet: !SEEN_TOOL.test(`mcp__agentbook__${book.tool}`) };
  const [tool, input] = TOOLS[n]?.(a) || [n, a];
  return { name: tool, args: input, quiet: false };
}

// An argument as the transcript keeps it: JSON-encoded, else as it is.
const decoded = (args: Record<string, unknown> | null | undefined) =>
  Object.fromEntries(
    Object.entries(args || {}).map(([k, v]) => {
      try {
        return [k, typeof v === "string" ? JSON.parse(v) : v];
      } catch {
        return [k, v];
      }
    }),
  );

export function readLog(id: string): Record<string, any>[] | null {
  let text: string;
  try {
    text = fs.readFileSync(transcriptOf(id), "utf8");
  } catch {
    return null;
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {} // a line it's still writing
  }
  return out;
}

export function digestOf(records: Record<string, any>[], cwd?: string): DriverDigest {
  const d = blank();
  let waiting: (string | null)[] = []; // the calls whose outputs come next, by step id (null: one that's off the steps)
  for (const r of records) {
    const at = typeof r.created_at === "string" ? r.created_at : null;
    if (r.type === "USER_INPUT") {
      d.turn++;
      waiting = [];
    } else if (r.type === "PLANNER_RESPONSE") {
      if (r.model) d.model = r.model;
      if (typeof r.content === "string" && r.content.trim()) addSay(d, { id: `agy-${r.step_index}`, at, text: r.content });
      waiting = [];
      (Array.isArray(r.tool_calls) ? r.tool_calls : []).forEach((c, i) => {
        const t = namedTool(c?.name, decoded(c?.args));
        const id = `agy-${r.step_index}-${i}`;
        if (t?.quiet) quietTool(d, id, t.name);
        if (!t || t.quiet) return void waiting.push(null);
        addTool(d, { id, at, name: t.name, args: t.args, cwd });
        waiting.push(id);
      });
    } else if (r.type === "GENERIC" && waiting.length) {
      const id = waiting.shift();
      if (id) toolDone(d, id, { at, output: typeof r.content === "string" ? short(r.content, 4000) : "", error: r.status && r.status !== "DONE" ? String(r.content || r.status) : null });
    }
  }
  return d;
}

// Canonical arguments for matching an in-flight agentbook tool call, ignoring agy's injected UI `toolSummary`.
export const callArgsKey = (args: Record<string, unknown> | null | undefined) => {
  const { toolSummary: _, ...rest } = args && typeof args === "object" ? args : {};
  return canon(rest);
};

// Whether a session's transcript currently has an unanswered call to `name` with `want` (canonical args).
export function unansweredBookCall(id: string, name: string, want: string): boolean {
  const records = readLog(id);
  if (!records?.length) return false;
  let open: { name: string | null; key: string }[] = [];
  for (const r of records) {
    if (r.type === "USER_INPUT") open = [];
    else if (r.type === "PLANNER_RESPONSE") {
      open = (Array.isArray(r.tool_calls) ? r.tool_calls : []).map((c) => {
        const args = decoded(c?.args);
        const book = bookCall(c?.name, args);
        return { name: book?.tool || null, key: callArgsKey(book?.args || args) };
      });
    } else if (r.type === "GENERIC" && open.length) {
      open.shift();
    }
  }
  return open.some((c) => c.name === name && c.key === want);
}
