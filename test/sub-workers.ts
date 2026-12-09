#!/usr/bin/env node
// A Claude Code session's subagents, as its page shows them (transcript.ts's workers), where agentbook doesn't read
// the call that started them: a session asleep since before agentbook started (it reads none of its transcript), and
// a long one read from its middle. Their own transcripts say what they did. Run: node test/sub-workers.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTranscripts } from "../plugin/cli/transcript.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sub-workers-"));
let failures = 0;
const check = (ok: unknown, label: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures++;
};
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
const line = (x: object) => JSON.stringify(x) + "\n";
const user = (text: string, at: string) => line({ type: "user", timestamp: at, message: { role: "user", content: text } });
const use = (id: string, name: string, input: object, at: string) => line({ type: "assistant", timestamp: at, message: { role: "assistant", model: "claude", content: [{ type: "tool_use", id, name, input }] } });

// A session with one subagent that finished and one still listed as going when the session fell asleep.
function session(name: string, own: string) {
  const file = path.join(HOME, `${name}.jsonl`);
  fs.writeFileSync(file, own);
  const subs = path.join(HOME, name, "subagents");
  fs.mkdirSync(subs, { recursive: true });
  fs.writeFileSync(path.join(subs, "agent-a1.meta.json"), JSON.stringify({ description: "Review the edits", toolUseId: "ag1", spawnDepth: 1, finished: true }));
  fs.writeFileSync(path.join(subs, "agent-a1.jsonl"), user("Review them", iso(5000)) + use("r1", "Read", { file_path: "/w/a.ts" }, iso(4000)) + use("r2", "Grep", { pattern: "x" }, iso(3000)));
  fs.writeFileSync(path.join(subs, "agent-a2.meta.json"), JSON.stringify({ description: "Run the benchmark", toolUseId: "ag2", spawnDepth: 1 }));
  fs.writeFileSync(path.join(subs, "agent-a2.jsonl"), user("Run it", iso(5000)) + use("b1", "Bash", { command: "npm run bench" }, iso(4000)));
  // Its own subagent's: not on the thread.
  fs.writeFileSync(path.join(subs, "agent-a3.meta.json"), JSON.stringify({ description: "Nested", toolUseId: "ag3", spawnDepth: 2, finished: true }));
  fs.writeFileSync(path.join(subs, "agent-a3.jsonl"), user("Deeper", iso(5000)));
  return file;
}

/* ---------- asleep since before agentbook started ---------- */
{
  const file = session("asleep", user("go", iso(9000)) + use("ag1", "Agent", { description: "Review the edits" }, iso(8000)));
  const slept = iso(1000);
  const s = { id: "p1", session_id: "asleep", transcript: file, cwd: "/w", state: "idle", asleep: true, slept, updated: slept };
  const t = createTranscripts();
  const ws = t.workers(s);
  const review = ws.find((w) => w.id === "ag1");
  const bench = ws.find((w) => w.id === "ag2");
  check(ws.length === 2, `an asleep session's subagents show without agentbook reading its own transcript (got ${ws.length})`);
  check(review?.title === "Review the edits" && review.state === "done" && !!review.ended, "one that finished is done, from what it says of itself");
  check(review?.n === 2 && review.steps?.length === 2, "with its own steps, for its card");
  check(bench?.state === "stopped" && bench.ended === slept, "one still going when the session fell asleep stopped then");
  check(!ws.some((w) => w.id === "ag3"), "a subagent's own subagent isn't one of the session's");

  const old = iso(2 * 24 * 3600e3);
  check(createTranscripts().workers({ ...s, id: "p2", slept: old, updated: old }).length === 0, "nothing for one asleep longer than its subagents show");

  // Once it wakes, its own transcript takes over.
  const awake = { ...s, asleep: false, state: "running" };
  t.digest(awake);
  check(t.workers(awake).find((w) => w.id === "ag1")?.state === "running", "once it's followed, its own transcript says how each is going");
}

/* ---------- a long transcript, read from its middle ---------- */
{
  const pad = "x".repeat(1 << 20);
  let own = user("go", iso(9000)) + use("ag1", "Agent", { description: "Review the edits" }, iso(8000));
  for (let i = 0; i < 26; i++) own += user(pad, iso(7000));
  own += user("and now?", iso(2000));
  const file = session("long", own);
  const s = { id: "p3", session_id: "long", transcript: file, cwd: "/w", state: "running" };
  const t = createTranscripts();
  t.digest(s);
  const ws = t.workers(s);
  check(ws.find((w) => w.id === "ag1")?.state === "done", "a long session's subagent that finished before the part read is still there, done");
  check(ws.find((w) => w.id === "ag2")?.state === "running", "and one that hasn't is still going");
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall passed");
fs.rmSync(HOME, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
