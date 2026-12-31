// A pipeline's step, as a stand-in agent does one while FAKE_STEPS is set: what its prompt says of the step
// (cli/pipelines/engine.ts), reported with agentbook's tool over the MCP server its session was given.
import fs from "node:fs";

export const STEP_TOOL = "ab_pipeline_step";
export function stepIn(text: string): Record<string, unknown> | null {
  const at = process.env.FAKE_STEPS && /\{"run":"[^"]+","version":\d+,"stage":"([^"]+)"\}/.exec(text);
  return at ? { ...JSON.parse(at[0]), status: "done", result: `Did ${at[1]}` } : null;
}
// A round of a goal (/goal), as a stand-in agent does one: what FAKE_GOAL says now, a JSON file the test writes. `call`:
// a tool of agentbook's it calls in that round, once. `end`: how it, or its judge, ends the goal, and `why`; or its plan is
// out of usage (Codex). It changes a file too, but for one that only talks (`talks`) or runs a command (`looks`). `gap`: how
// long till the next one starts, or its judge is through with it (Hermes). `leaves`: it leaves a command running, once, until
// the file of that name is there (Antigravity).
export interface GoalRound {
  say?: string;
  talks?: boolean;
  looks?: boolean;
  ms?: number;
  gap?: number;
  call?: [string, object];
  end?: "done" | "blocked" | "needs_user" | "usage";
  why?: string;
  leaves?: string;
}
export function goalRound(): GoalRound {
  const file = process.env.FAKE_GOAL;
  if (!file || !fs.existsSync(file)) return {};
  const r = JSON.parse(fs.readFileSync(file, "utf8")) as GoalRound;
  if (r.call || r.leaves) fs.writeFileSync(file, JSON.stringify({ ...r, call: undefined, leaves: undefined }));
  return r;
}
export async function callBook(url: string, name: string, args: object): Promise<unknown> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return ((await r.json()) as { result?: unknown }).result;
}
