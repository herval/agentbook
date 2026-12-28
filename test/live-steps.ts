#!/usr/bin/env node
// A thread's page hears of each step as its agent starts it, not a second or more later, and reads what a Codex agent
// writes as it's written: a step that grows, then is its reply. What the server keeps at the end is every step, as its
// transcript has them, one that ended long after it started too.
// Run: node test/live-steps.ts   (it says how long the steps took; AGENTBOOK_STEPS_ANY=1: whatever they took is fine)

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-live-steps-"));
const PORT = testPort(5140);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const env = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_CODEX_SOCK: SOCK,
  AGENTBOOK_CODEX_SYNC_MS: "1000",
  AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"),
  FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl"),
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const ANY = process.env.AGENTBOOK_STEPS_ANY === "1";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000, every = 20) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(every);
  }
};
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
let COOKIE = "";
const get = async (p: string): Promise<Json> => (await fetch(URL + p, { headers: { cookie: COOKIE } })).json();
const post = async (p: string, body: object = {}): Promise<Json> => {
  const r = await fetch(URL + p, { method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as object) };
};
const hook = (event: string, input: object, pid: number) =>
  new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { env: { ...env, AGENTBOOK_PID: String(pid) }, stdio: ["pipe", "ignore", "ignore"], timeout: 15000 });
    child.on("error", fail).on("exit", () => done());
    child.stdin.end(JSON.stringify({ cwd: project, ...input }));
  });

// A page's stream, and the open thread's steps as it makes them from what it hears, as web/lib/thread.ts does.
interface Heard {
  at: number;
  event: string;
  data: Json;
}
const heard: Heard[] = [];
let steps: Json[] = [];
let lines: Json[] = []; // each live line it heard
function listen(live: string) {
  let buf = "";
  return new Promise<void>((ready) => {
    http.get({ host: "127.0.0.1", port: PORT, path: `/api/live?live=${live}`, headers: { cookie: COOKIE } }, (res) => {
      res.on("data", (d) => {
        buf += d;
        for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
          const block = buf.slice(0, i);
          const event = block.match(/^event: (.*)$/m)?.[1];
          if (!event) continue;
          const data = JSON.parse(block.match(/^data: (.*)$/m)![1]);
          if (event === "hello") ready();
          if (event === "steps") steps = [...steps.slice(0, Math.min(data.from, data.total ?? Infinity)), ...data.steps];
          if (event === "live") lines.push(data.live);
          heard.push({ at: Date.now(), event, data });
        }
      });
    });
  });
}
async function open(id: string) {
  const q = await get(`/api/q/thread/${id}?live=page-of-steps-1`);
  steps = (await get(`/api/sessions/${id}/steps`)).steps || [];
  lines = [q.live];
  return q;
}

const T = path.join(HOME, "t.jsonl");
const write = (...entries: object[]) => fs.appendFileSync(T, entries.map((e) => JSON.stringify({ timestamp: new Date().toISOString(), ...e }) + "\n").join(""));
const you = (text: string) => ({ type: "user", message: { role: "user", content: text } });
const tool = (id: string, description: string) => ({ type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id, name: "Bash", input: { command: `echo ${id}`, description } }] } });
const says = (text: string) => ({ type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "text", text }] } });
const result = (id: string) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });

const ID = "bg-steps";
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: ID, sessionId: ID, kind: "background", state: "working", status: "busy", cwd: project, pid: 5000, name: ID }]));
const fakeCodex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore" });
await until(() => fs.existsSync(SOCK), 3000);
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 10000, 100);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  await listen("page-of-steps-1");

  // ---------- a Claude thread: each step as it starts ----------
  await hook("SessionStart", { session_id: ID, source: "startup", transcript_path: T }, 7000);
  write(you("Work on it"));
  await hook("UserPromptSubmit", { session_id: ID, prompt: "Work on it", transcript_path: T }, 7000);
  await until(async () => (await get(`/api/sessions/${ID}`)).busy);
  await open(ID);
  const took: number[] = [];
  for (let i = 0; i < 12; i++) {
    const t = Date.now();
    write(tool(`s${i}`, `Step ${i}`));
    await until(() => steps.some((x) => x.id === `s${i}`), 10000, 5);
    took.push(Date.now() - t);
    await sleep(130 + 70 * (i % 5));
    if (i) write(result(`s${i}`));
  }
  console.log(`      a Claude step shows after ${median(took)} ms (the middle one of ${took.length}; from ${Math.min(...took)} to ${Math.max(...took)})`);
  check(ANY || (median(took) < 700 && Math.max(...took) < 1800), "each step is on its page within a moment of starting");

  // ---------- many more, and the first one ending last ----------
  for (let i = 12; i < 80; i++) write(tool(`s${i}`, `Step ${i}`), result(`s${i}`));
  write(says("Nearly there."));
  await until(() => steps.length >= 81);
  write(result("s0"));
  await until(() => steps[0]?.done, 10000);
  const all = (await get(`/api/sessions/${ID}/steps`)).steps as Json[];
  check(all.length === 81 && all.every((x, i) => x.id === (i < 80 ? `s${i}` : x.id)) && all.slice(0, 80).every((x) => x.done), "every step is kept, in order, the first one's end too though it came last");
  check(JSON.stringify(steps) === JSON.stringify(all), "and the page has them as they're kept");

  // ---------- the next turn: nothing of the one before as what it's doing ----------
  await hook("Stop", { session_id: ID, stop_hook_active: false, last_assistant_message: "Nearly there.", transcript_path: T }, 7000);
  await until(async () => !(await get(`/api/sessions/${ID}`)).busy);
  const was = lines.length;
  await hook("UserPromptSubmit", { session_id: ID, prompt: "Go on", transcript_path: T }, 7000);
  await until(async () => (await get(`/api/sessions/${ID}`)).busy);
  const next = await get(`/api/q/thread/${ID}`);
  check(!next.live?.step && !lines.slice(was).some((l) => l?.step), "as its next turn starts, what it last did isn't what it's doing");

  // ---------- a Codex thread: what it writes, as it writes ----------
  await until(async () => (await get("/api/sessions/th-live")).rt?.name === "Codex");
  await open("th-live");
  const FULL = "Here is the plan.\n\nFirst the schema, then the import, and last the page that shows it all.";
  const mark = heard.length;
  await post("/api/sessions/th-live/messages", { text: "write it out" });
  const replied = () => heard.slice(mark).find((e) => e.event === "messages" && e.data.put.some((m: Json) => m.from === "agent" && m.text === FULL));
  await until(replied, 15000);
  const grew: { at: number; text: string }[] = [];
  for (const e of heard.slice(mark)) {
    const text = e.event === "steps" && e.data.steps.findLast((x: Json) => x.kind === "say")?.text;
    if (text && FULL.startsWith(text) && text !== grew.at(-1)?.text) grew.push({ at: e.at, text });
  }
  const deltas = fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.delta);
  console.log(`      a Codex reply of ${deltas.length} words came in ${grew.length} parts, the first ${grew.length ? grew[0].at - deltas[0].at : "-"} ms after its first word; the whole reply ${(replied()?.at || 0) - deltas[0].at} ms after`);
  check(ANY || (grew.length >= 5 && grew[0].at - deltas[0].at < 900 && grew.every((g, i) => !i || g.text.length > grew[i - 1].text.length)), "a reply shows as it's written, growing");
  await until(() => steps.at(-1)?.text === FULL);
  const says1 = steps.filter((x) => x.id === steps.at(-1)?.id);
  check(says1.length === 1 && says1[0].text === FULL, "as one step, whole at its end");
  const msgs = async () => ((await get("/api/sessions/th-live")).messages as Json[]).filter((m) => m.from === "agent" && m.text.startsWith("Here is the plan."));
  check((await msgs()).length === 1, "and one reply");

  // ---------- one stopped as it writes ----------
  await post("/api/sessions/th-live/messages", { text: "write half" });
  await until(() => steps.at(-1)?.text?.endsWith("the schema,") && steps.at(-1)?.turn !== says1[0]?.turn, 10000);
  await sleep(300);
  await post("/api/sessions/th-live/stop");
  await until(async () => !(await get("/api/sessions/th-live")).busy);
  await until(async () => (await msgs()).length === 2, 3000);
  check(ANY || (await msgs()).at(-1)?.text.trim() === "Here is the plan.\n\nFirst the schema,".trim(), "stopped as it writes, what it wrote stays, as its reply");

  // ---------- one stopped before Codex has said which turn it is ----------
  const calls = () => fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const asked = () => calls().find((l) => l.method === "turn/start" && JSON.stringify(l.params.input).includes("slow late start"));
  const stops = () => calls().filter((l) => l.method === "turn/interrupt").length;
  const before = stops();
  await post("/api/sessions/th-live/messages", { text: "slow late start" });
  await until(asked, 5000);
  const early = await post("/api/sessions/th-live/stop");
  check(early.status === 200 && stops() === before + 1, `Stop reaches a turn that's only starting (${early.status} ${early.error || ""})`);
  await sleep(1500);
  check(!(await get("/api/sessions/th-live")).busy, "and the turn doesn't go on");
  // And right behind the message, before the machine has handed that to Codex.
  await post("/api/sessions/th-live/messages", { text: "slow and stopped at once" });
  const atOnce = await post("/api/sessions/th-live/stop");
  check(atOnce.status === 200 && stops() === before + 2, `Stop right behind a message stops its turn (${atOnce.status} ${atOnce.error || ""})`);
  await sleep(500);
  check(!(await get("/api/sessions/th-live")).busy, "and that turn doesn't go on either");
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
  fakeCodex.kill();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
