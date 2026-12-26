#!/usr/bin/env node
// An OpenClaw thread two of your machines have, on a real page: each reaches the same gateway by another name for it, and
// has some of the thread's history the other hasn't. It's one thread in the lists and in Settings › Stats, and its page
// has what both have, each message once, with the files of either (server/relay.ts, server/api/views.ts). test/twins.ts
// has how they're known for one.
// Run: node test/one-gateway.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-one-gateway-")));
const PORT = testPort(4600);
const URL = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_CODEX: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", CLAUDE_CONFIG_DIR: path.join(HOME, "claude") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete env[k];
let cookie = "";
const call = async (method: string, p: string, body?: unknown, headers: Record<string, string> = { cookie }): Promise<Json> => {
  const r = await fetch(URL + p, { method, headers: { "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const holds = (file: string): boolean => {
  const db = new DatabaseSync(file, { readOnly: true });
  const twins = db.prepare("select count(*) as n from sqlite_master where name = 'twins'").get() as { n: number };
  const n = twins.n ? (db.prepare("select count(*) as n from twins").get() as { n: number }).n : 0;
  db.close();
  return n > 0;
};
const pass = (what: string) => console.log(`PASS  ${what}`);

const run = () => spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
const answers = async () => {
  for (const end = Date.now() + 15000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if ((await fetch(`${URL}/api/health`).catch(() => null))?.ok) return true;
  return false;
};
let server = run();
try {
  await answers();
  const signIn = await fetch(`${URL}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  cookie = (signIn.headers.get("set-cookie") || "").split(";")[0];
  const machine = async (name: string) => {
    const asked = await call("POST", "/api/devices/start", { name });
    await call("POST", "/api/devices/approve", { code: asked.code });
    const { token } = await call("GET", `/api/devices/poll?poll=${encodeURIComponent(asked.poll)}`);
    let seq = 0;
    return async (...ops: [string, object][]) => {
      const r = await call("POST", "/api/cli/ops", { ops: ops.map(([kind, args]) => ({ kind, seq: ++seq, at: new Date().toISOString(), args })) }, { authorization: `Bearer ${token}` });
      assert.equal(r.acked, seq, JSON.stringify(r));
    };
  };
  const KEY = "agent:gull:discord:channel:1";
  const agent = (host: string): [string, object] => ["agent.hello", { agent: "openclaw-gull", agent_name: "Gull", kind: "openclaw", host }];
  const thread: [string, object] = ["post.hello", { proc: `openclaw:${KEY}`, session_id: KEY, agent: "openclaw-gull", kind: "openclaw", label: "kite", channel: true, started: "2026-12-20T10:00:00.123Z" }];
  const said = (mid: string, day: number, text: string, more: object = {}): [string, object] => ["message.add", { post: KEY, mid, from: "agent", via: "discord", text, when: `2026-12-${day}T12:00:00.000Z`, ...more }];
  const orchard = await machine("orchard");
  const shed = await machine("shed3");
  await orchard(agent("shed"), thread, ["file.add", { fid: "f1", post: KEY, from: "agent", name: "gulls.csv", size: 4 }], said("m1", 20, "From the start", { ext: "x1", files: ["f1"] }), said("m2", 21, "Both have this", { ext: "x2" }), said("m3", 22, "Typed here, on the page.", { from: "human", via: "dash" }), said("m4", 25, "Another id for this", { ext: "x7" }));
  await shed(agent("Virtual-Machine-1"), thread, said("m1", 21, "Both have this", { ext: "x2" }), said("m2", 22, "[Fri] Typed here, on the page. [id: 7]", { from: "human", ext: "x3" }), said("m3", 23, "Ok", { ext: "x4" }), said("m4", 24, "Ok", { ext: "x5" }), said("m5", 25, "Another id for this", { ext: "x6", when: "2026-12-25T12:00:00.300Z" }));

  const list = await call("GET", "/api/q/feed?filter=all");
  assert.deepEqual(Object.keys(list.records).filter((k) => k.endsWith(KEY)), [`thread:${KEY}`]);
  pass("one thread in the lists");
  const page = await call("GET", `/api/sessions/${encodeURIComponent(KEY)}`);
  assert.deepEqual(page.messages.map((m: Json) => m.text), ["From the start", "Both have this", "Typed here, on the page.", "Ok", "Ok", "Another id for this"]);
  assert.equal(new Set(page.messages.map((m: Json) => m.id)).size, 6);
  assert.deepEqual([page.files.map((f: Json) => f.name), page.messages[0].files?.[0]?.id], [["gulls.csv"], page.files[0].id]);
  pass("its page has what either machine has, in order, each once, with its files");
  const stats = await call("GET", "/api/q/stats?range=all&tz=UTC");
  assert.equal(stats.now.threads, 1);
  pass("and Stats counts it once");

  // As it was before agentbook knew two names for one gateway, each machine's copy a thread of its own: the page starts,
  // and they're one again. What's set on one is set on the other while the machines are still being opened.
  await call("POST", `/api/sessions/${encodeURIComponent(KEY)}/flag`, { archived: true });
  const gone = new Promise((r) => server.once("exit", r));
  server.kill();
  await gone;
  const file = fs.readdirSync(HOME, { recursive: true }).map(String).find((f) => path.basename(f) === "storage.db" && holds(path.join(HOME, f)));
  const db = new DatabaseSync(path.join(HOME, file));
  const [first, second] = (db.prepare("select id, user_id as owner from devices where name in ('orchard', 'shed3') order by id").all() as { id: string; owner: string }[]);
  for (const t of ["ids", "twins", "homes"]) db.exec(`delete from ${t}`);
  for (const local of [KEY, "openclaw-gull"]) {
    db.prepare("insert into ids (device, local, global) values (?, ?, ?)").run(first.id, local, `other~${local}`);
    db.prepare("insert into ids (device, local, global) values (?, ?, ?)").run(second.id, local, local);
  }
  db.close();
  server = run();
  assert.ok(await answers(), "the page doesn't start");
  const again = await call("GET", "/api/q/feed?filter=all");
  assert.equal(again.status, 200);
  const both = await call("GET", `/api/sessions/${encodeURIComponent(KEY)}`);
  assert.deepEqual([both.messages.length, both.archived], [6, true]);
  assert.equal((await call("GET", `/api/sessions/${encodeURIComponent(`other~${KEY}`)}`)).status, 404);
  pass("two threads from before are one after a restart, with what was set on them");
} finally {
  server.kill();
}
console.log("\nAll passed");
process.exit(0);
