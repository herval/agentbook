#!/usr/bin/env node
// How many steps a thread took from its start, how many failed and how long it worked, when agentbook-cli follows only
// the latest of it (plugin/cli/counts.ts): a long transcript cut anywhere and its two parts added up, what came before
// kept from one start to the next, and a real agentbook with test/fake-codex.ts, started again in the middle of a turn.
// Run: node test/step-counts.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { connectWs } from "../plugin/cli/runtimes/kit/ws.ts";
import type { Runtime } from "../plugin/cli/runtimes/runtime.ts";
import { createStore } from "../plugin/shared/store.ts";
import { WorkTables } from "../plugin/shared/storage/work.ts";
import { beyond, NONE, plus, saidOf, tallyOf } from "../plugin/shared/tally.ts";
import type { Session } from "../plugin/shared/types.ts";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import type { Json } from "./harness-types.ts";

// A digest reads this much of a transcript, for real 24 MB.
const READ = 9000;
process.env.AGENTBOOK_FIRST_READ = String(READ);
process.env.AGENTBOOK_FILL_MS = "0";
const { createCounts, tallyIn } = await import("../plugin/cli/counts.ts");
const { eachLine } = await import("../plugin/cli/log-tokens.ts");
const { createTranscripts } = await import("../plugin/cli/transcript.ts");

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-step-counts-")));
const pass = (what: string) => console.log(`PASS  ${what}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
setInterval(() => {}, 1000); // agentbook-cli's own timers don't keep a process up
const until = async <T>(fn: () => T | Promise<T>, ms = 10000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(50);
  }
};

// ---------- some lines of a file ----------
{
  const rows = Array.from({ length: 30 }, (_, i) => `${JSON.stringify({ n: i, said: "né".repeat(i % 7) })}\n`);
  const file = path.join(HOME, "rows.jsonl");
  fs.writeFileSync(file, rows.join(""));
  const begins = rows.map((_, i) => Buffer.byteLength(rows.slice(0, i).join("")));
  const size = fs.statSync(file).size;
  const read = async (o: { from?: number; to?: number }) => {
    const out: number[] = [];
    await eachLine(file, ['"n":'], (e) => void out.push(e.n), { ...o, rest: 0 });
    return out;
  };
  for (let at = 0; at <= size; at++) {
    const before = begins.flatMap((b, i) => (b < at ? [i] : []));
    const after = begins.flatMap((b, i) => (b >= at ? [i] : []));
    assert.deepEqual([await read({ to: at }), await read({ from: at })], [before, after], `cut at ${at}`);
  }
  assert.deepEqual(await read({ from: begins[3] + 1, to: begins[9] }), [4, 5, 6, 7, 8]);
  assert.deepEqual(await read({ from: begins[3], to: begins[3] }), []);
  // Of more than is read at once, with a line longer than that.
  const wide = [40, 1.2e6, 700, 9e5, 3, 2.4e6, 10].map((n, i) => `${JSON.stringify({ n: i, x: "x".repeat(n) })}\n`);
  fs.writeFileSync(file, wide.join(""));
  const starts = wide.map((_, i) => wide.slice(0, i).join("").length);
  for (const at of starts.flatMap((b) => [b - 1, b, b + 1, b + 5e5]).filter((b) => b > 0)) assert.deepEqual([...(await read({ to: at })), "|", ...(await read({ from: at }))], [...starts.keys()].flatMap((i) => (starts[i] < at ? [i] : [])).concat("|" as never, [...starts.keys()].filter((i) => starts[i] >= at)), `cut at ${at}`);
  pass("a file's lines from a byte on, or up to one: each on one side of the cut, wherever that is");
}

// ---------- a transcript ----------
const T0 = Date.parse("2026-12-20T10:00:00Z");
let tick = 0;
let made = 0;
const time = (n: number) => new Date(T0 + n * 1000).toISOString();
const line = (e: object) => `${JSON.stringify({ timestamp: time(tick++), sessionId: "s", ...e })}\n`;
const prompt = (text: string) => line({ type: "user", message: { role: "user", content: text } });
const use = (...calls: [id: string, name: string, input?: object][]) => line({ type: "assistant", message: { id: `m${made++}`, model: "claude-opus-5-6", content: calls.map(([id, name, input = {}]) => ({ type: "tool_use", id, name, input })) } });
const back = (id: string, content: string, failed = false) => line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(failed ? { is_error: true } : {}) }] } });
const took = (ms: number) => line({ type: "system", subtype: "turn_duration", durationMs: ms });
// A turn: a command, two at once of which one fails, a skill, a server's tool, and what shows no step.
const turnOf = (n: number) => {
  const id = (k: string) => `t${n}${k}`;
  return [
    prompt(`Do part ${n}`),
    use([id("a"), "Bash", { command: `make part-${n}` }]),
    back(id("a"), `built part ${n}`),
    line({ type: "assistant", message: { id: `m${made++}`, model: "claude-opus-5-6", content: [{ type: "text", text: `Part ${n} is "built".` }] } }),
    use([id("b"), "Read", { file_path: `/src/${n}.ts` }], [id("c"), "Bash", { command: "make test" }]),
    back(id("b"), `const said = '"type":"tool_use"';`),
    back(id("c"), "1 failing", true),
    use([id("d"), "Skill", { skill: "ship" }]),
    back(id("d"), "Launching"),
    use([id("e"), "mcp__linear__list_issues", { team: "web" }], [id("f"), "TodoWrite", { todos: [] }]),
    back(id("e"), "No such team", true),
    back(id("f"), "ok"),
    line({ type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", id: id("s"), name: "Bash", input: {} }] } }),
    took(1000 + n),
  ].join("");
};
const turnsOf = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => turnOf(from + i)).join("");
const comes = (n: number, worked = Array.from({ length: n }, (_, i) => 1000 + i).reduce((a, b) => a + b, 0)) => ({ steps: 5 * n, errors: 2 * n, worked, skills: n ? { ship: n } : {}, mcps: n ? { linear: n } : {} });
// Something that counts for nothing, `bytes` long.
const pad = (bytes: number) => `${JSON.stringify({ type: "pad", x: "" }).replace('""', `"${"x".repeat(bytes - 22)}"`)}\n`;
const session = (id: string, file: string, more: Partial<Session> = {}) => ({ id, session_id: id, transcript: file, cwd: HOME, ...more }) as Session;

const body = turnsOf(0, 3);
assert.ok(body.length + 100 < READ);
assert.equal(pad(60).length, 60);
{
  const whole = path.join(HOME, "whole.jsonl");
  fs.writeFileSync(whole, body);
  assert.deepEqual(tallyOf(createTranscripts().digest(session("w", whole))), comes(3));
  assert.deepEqual(await tallyIn(whole, { rest: 0 }), comes(3));
  pass("a transcript's steps, counted from its lines that say one, come to what following it does");

  // Every line cut, at its ends and in its middle, the newest READ bytes to one side.
  const cuts = new Set<number>();
  for (let b = 0; b < body.length; b = body.indexOf("\n", b) + 1) for (const c of [b - 1, b, b + 1, (b + body.indexOf("\n", b)) >> 1, body.indexOf("\n", b)]) if (c > 0) cuts.add(c);
  const file = path.join(HOME, "cut.jsonl");
  // A side thread, made in the middle of it: what's from before that is the conversation it was made from.
  const own = time([...body.slice(0, body.indexOf("Do part 1")).matchAll(/\n/g)].length);
  for (const since of [null, own])
    for (const cut of cuts) {
      fs.writeFileSync(file, body + pad(READ - body.length + cut));
      const d = createTranscripts().digest(session("c", file, { side_at: since }));
      assert.equal(d.from, cut + 1);
      const all = plus(await tallyIn(file, { to: d.from, since, rest: 0 }), tallyOf(d));
      assert.deepEqual(all, since ? { ...comes(2), worked: 1001 + 1002 } : comes(3), `cut at ${cut}: ${JSON.stringify(body.slice(cut, cut + 60))}`);
    }
  pass(`and so do its two parts, whichever of its lines it's cut in (${cuts.size} places), a side thread's too`);
}
assert.deepEqual(beyond(comes(3), comes(1)), { ...comes(2), worked: 1001 + 1002 });
assert.deepEqual([plus(NONE, comes(2)), beyond(comes(1), comes(2))], [comes(2), NONE]);

// ---------- from one start to the next ----------
const store = createStore({ file: path.join(HOME, "store", "agentbook.db"), filesDir: path.join(HOME, "store", "files"), legacy: false });
const post = (id: string) => store.state.sessions[id];
const LONG_AGO = "2026-12-21T08:00:00.000Z";
const boot = () => {
  const transcripts = createTranscripts({ midway: (s, d) => counts.midway(s, d) });
  const counts = createCounts({ store, locate: transcripts.locate, following: transcripts.following, runtimeOf: () => ({ id: "claude-code" }) as Runtime, rest: 0 });
  const save = (id: string) => void store.commit({ t: "session.snapshot", post: id, ...(transcripts.snapshot(post(id)) as object) });
  return { transcripts, counts, save };
};
const begin = (id: string, file: string, more: object = {}) => {
  store.commit({ t: "session.hello", proc: `p-${id}`, session_id: id, agent: "claude", label: id, kind: "claude-code", transcript: file, cwd: HOME });
  Object.assign(post(id), more);
};
const said = (id: string) => saidOf(post(id));
{
  const file = path.join(HOME, "long.jsonl");
  fs.writeFileSync(file, turnsOf(0, 2));
  begin("long", file);
  let now = boot();
  now.transcripts.digest(post("long"));
  now.save("long");
  assert.deepEqual(said("long"), comes(2));
  fs.appendFileSync(file, turnsOf(2, 9));
  now.transcripts.poll([post("long")]);
  now.save("long");
  assert.deepEqual(said("long"), comes(9));

  // Started again: it reads the newest of nine turns, says no less than it did, and goes on from there.
  now = boot();
  const d = now.transcripts.digest(post("long"));
  assert.ok(d.midway && d.tools < 45, `only its newest steps are read (${d.tools})`);
  now.save("long");
  assert.deepEqual(said("long"), comes(9));
  fs.appendFileSync(file, turnsOf(9, 10));
  now.transcripts.poll([post("long")]);
  now.save("long");
  assert.deepEqual(said("long"), comes(10));
  pass("a long thread says no less after a restart, and goes on counting");

  // While agentbook was off it took more, and its number was cut short by an agentbook from before this.
  const kept = () => store.storage.use(WorkTables, store.scope).counted("long");
  await until(() => kept());
  fs.appendFileSync(file, turnsOf(10, 14));
  store.commit({ t: "session.snapshot", post: "long", stats: { steps: 7, errors: 1, worked_ms: 5, files: 3 }, skill_uses: { ship: 1 }, mcp_uses: {} });
  post("long").updated = LONG_AGO;
  const rev = post("long").rev;
  now = boot();
  const from = now.transcripts.digest(post("long")).from;
  await until(() => kept()?.to === from);
  assert.deepEqual(said("long"), comes(14));
  assert.deepEqual([post("long").updated, post("long").stats.files, post("long").rev > rev], [LONG_AGO, 3, true]);
  now.save("long");
  assert.deepEqual(said("long"), comes(14), "and what it says next goes on from there");
  pass("what's before the part it reads is counted, and the thread put right where it is on its person's feed");

  // Started once more, what was counted isn't read again: here it's gone from the file.
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`${" ".repeat(from - 1)}\n`), fs.readFileSync(file).subarray(from)]));
  fs.appendFileSync(file, turnsOf(14, 17));
  now = boot();
  const next = now.transcripts.digest(post("long")).from;
  assert.ok(next > from);
  await until(() => kept()?.to === next);
  assert.deepEqual(said("long"), comes(17));
  // Nor when its session moved to a worktree, and its transcript with it.
  const moved = path.join(HOME, "elsewhere", "long.jsonl");
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(file, moved);
  fs.appendFileSync(moved, turnsOf(17, 18));
  post("long").transcript = moved;
  now = boot();
  now.transcripts.digest(post("long"));
  await until(() => kept()?.to > next);
  assert.deepEqual(said("long"), comes(18));
  pass("only what was added since is read at the next start");

  // Written over with a shorter one: read from its beginning, with nothing of the old one.
  fs.writeFileSync(moved, turnsOf(0, 1));
  now.transcripts.poll([post("long")]);
  now.save("long");
  assert.deepEqual(said("long"), comes(1));
  pass("a transcript written over is counted anew");
}

// ---------- those nobody is on ----------
{
  const file = (id: string, text: string) => {
    const f = path.join(HOME, `${id}.jsonl`);
    fs.writeFileSync(f, text);
    return f;
  };
  begin("cut", file("cut", turnsOf(0, 12)));
  begin("side", file("side", turnsOf(0, 12)), {});
  post("side").side_at = JSON.parse(turnsOf(0, 1).split("\n")[0]).timestamp; // all of it is from before
  begin("short", file("short", turnsOf(0, 1)));
  begin("fork", file("fork", turnsOf(0, 11)));
  begin("gone", path.join(HOME, "gone.jsonl"));
  for (const id of ["cut", "side", "short", "fork", "gone"]) {
    store.commit({ t: "session.snapshot", post: id, stats: { steps: 4, errors: 0, worked_ms: 9 } });
    post(id).updated = LONG_AGO;
  }
  store.commit({ t: "session.snapshot", post: "fork", stats: { steps: 400, errors: 0, worked_ms: 9 } });
  const ops: string[] = [];
  store.onChange((op) => void ops.push(`${op.t} ${(op as Json).post}`));
  await boot().counts.fillIn();
  assert.deepEqual([said("cut"), post("cut").updated], [comes(12), LONG_AGO]);
  assert.deepEqual([said("side").steps, said("short").steps, said("fork").steps, said("gone").steps], [4, 4, 400, 4]);
  assert.deepEqual(ops, ["session.snapshot cut"], "and only that one is told");
  await boot().counts.fillIn();
  assert.equal(ops.length, 1);
  // One of them goes on: from what was counted then.
  fs.appendFileSync(post("cut").transcript, turnsOf(12, 15));
  const now = boot();
  now.transcripts.digest(post("cut"));
  await until(() => said("cut").steps === 75);
  assert.deepEqual(said("cut"), comes(15));
  pass("threads cut short before are counted from their start, once each, and told only when they said less");
}
store.close();

// ---------- a real agentbook ----------
const project = path.join(HOME, "dev", "shop");
fs.mkdirSync(project, { recursive: true });
for (const paged of [true, false]) {
  const home = path.join(HOME, paged ? "paged" : "whole");
  fs.mkdirSync(path.join(home, "fake-claude"), { recursive: true });
  const PORT = await freePort(4600);
  const URL = `http://127.0.0.1:${PORT}`;
  const SOCK = path.join(home, "codex.sock");
  const LOG = path.join(home, "codex.jsonl");
  const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: home, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_HERMES: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(home, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: SOCK, AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_SNAPSHOT_MS: "100", AGENTBOOK_FILL_MS: "1500" };
  for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
  let cookie = "";
  const call = async (method: string, p: string, body?: unknown): Promise<Json> => {
    const r = await fetch(URL + p, { method, headers: { "content-type": "application/json", cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
  };
  const thread = (id: string) => call("GET", `/api/sessions/${id}`);
  const codex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore", env: { ...process.env, FAKE_CODEX_HISTORY_MS: "1500", ...(paged ? {} : { FAKE_CODEX_NO_PAGES: "1" }) } });
  await until(() => fs.existsSync(SOCK), 3000);
  const start = async () => {
    const child = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
    await until(async () => (await fetch(`${URL}/api/health`).catch(() => null))?.ok, 15000);
    return child;
  };
  const stop = async () => {
    server.kill();
    await until(() => server.exitCode !== null || server.signalCode !== null);
  };
  let server = await start();
  try {
    const signIn = await fetch(`${URL}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
    cookie = (signIn.headers.get("set-cookie") || "").split(";")[0];
    const arrived = await until(async () => ((t) => t.updated && t)(await thread("th-old")));
    const idle = () => until(async () => ((t) => t.rt?.name === "Codex" && !t.busy)(await thread("th-live")));
    const send = (text: string) => call("POST", "/api/sessions/th-live/messages", { text });
    const steps = async () => ((await call("GET", "/api/sessions/th-live/steps")).steps || []).filter((x: Json) => x.kind === "tool").map((x: Json) => x.title);
    const counted = (n: number) => until(async () => (await thread("th-live")).stats?.steps === n);

    for (let i = 1; i <= 3; i++) {
      await idle();
      await send("linear");
      await counted(i);
    }
    await idle();
    const { stats } = await thread("th-live");
    assert.equal(stats.steps, 3);
    // One more, which agentbook starts again in the middle of.
    await send("linear, then hold across reconnect");
    await until(async () => (await steps()).length === 4);
    await stop();
    server = await start();
    // It goes on while Codex is still saying what it did before.
    await until(async () => (await thread("th-live")).busy);
    fs.writeFileSync(`${LOG}.release`, "");
    await idle();
    await send("linear");
    await until(async () => (await steps()).length === 5);
    await counted(5);
    await sleep(500);
    const after = (await thread("th-live")).stats;
    assert.equal(after.steps, 5);
    assert.ok(after.worked_ms > stats.worked_ms, `${after.worked_ms} is more than ${stats.worked_ms}`);
    assert.deepEqual(await steps(), Array.from({ length: 5 }, () => "Use linear list issues"));
    await idle();
    await send("linear");
    await counted(6);
    assert.equal((await thread("th-live")).stats.steps, 6);
    pass(`a Codex thread keeps its steps and their count when agentbook starts again partway${paged ? "" : ", from a Codex that can't page them"}`);

    // One nobody wrote on here: counted from what Codex has of it, where it is on the feed.
    const old = await until(async () => ((t) => t.stats?.steps === 9 && t)(await thread("th-old")));
    assert.deepEqual([old?.stats, old?.updated], [{ steps: 9, errors: 1, worked_ms: 100000, files: 1 }, arrived.updated]);
    // Renamed in another Codex window, which is all agentbook hears of it.
    const other = await connectWs(SOCK, { onMessage: () => {}, onClose: () => {} });
    other.send(JSON.stringify({ id: 1, method: "thread/name/set", params: { threadId: "th-old", name: "A faster importer" } }));
    await until(async () => (await thread("th-old")).updated !== old.updated);
    const renamed = await thread("th-old");
    assert.ok(renamed.updated > old.updated);
    assert.deepEqual(renamed.stats, old.stats);
    pass("and one from before agentbook is counted too, where it is on the feed, and stays so");

    if (paged) {
      // A Claude Code session whose transcript is longer than what's read of it.
      const id = "5e55aaaa-0000-4000-8000-000000000001";
      const file = path.join(home, "claude", "projects", "shop", `${id}.jsonl`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, turnsOf(0, 11));
      const hook = (event: string, input: object) => spawnSync(process.execPath, [path.join(TEST, "..", "plugin", "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: project, session_id: id, transcript_path: file, ...input }), env: { ...env, AGENTBOOK_PID: String(process.pid), AGENTBOOK_LABEL: "wren" }, encoding: "utf8" });
      hook("SessionStart", { source: "startup" });
      hook("UserPromptSubmit", { prompt: "Do part 10" });
      await until(async () => (await thread(id)).stats?.steps === 55);
      assert.deepEqual(saidOf(await thread(id)), comes(11));
      await stop();
      fs.appendFileSync(file, turnsOf(11, 20));
      server = await start();
      await until(async () => (await thread(id)).stats?.steps === 100);
      assert.deepEqual(saidOf(await thread(id)), comes(20));
      pass("a Claude Code session longer than what's read of it says all its steps, what it did while agentbook was off too");
    }
    // In all of it, none of them ever said less than it had, on this machine or on the server.
    await stop();
    const db = new DatabaseSync(path.join(home, "storage.db"), { readOnly: true });
    const rows = db.prepare("select scope, op from events order by scope, seq").all() as { scope: string; op: string }[];
    db.close();
    const most: Record<string, Record<string, number>> = {};
    for (const { scope, op } of rows) {
      const { t, post: id, stats: s }: Json = JSON.parse(op);
      if (t !== "session.snapshot" || !s) continue;
      const had = ((most[scope] ||= {})[id] ||= 0);
      assert.ok(s.steps >= had, `${id} said ${s.steps} steps after ${had}`);
      most[scope][id] = s.steps;
    }
    assert.deepEqual(Object.values(most).map((m) => [m["th-live"], m["th-old"]]), [[6, 9], [6, 9]]);
  } finally {
    server.kill();
    codex.kill();
  }
}
console.log("\nAll passed");
process.exit(0);
