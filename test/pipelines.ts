#!/usr/bin/env node
// The workspace page, relay, machine gate, actual thread driver, and a fake
// Codex socket. Only step results are supplied by the test in the agent's place.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { reviewCheckout } from "./harness-pipelines.ts";
import { makePasskey } from "./fake-passkey.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";

const test = import.meta.dirname;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-"));
const project = path.join(home, "dev", "agentbook");
const sock = path.join(home, "codex.sock");
const log = path.join(home, "codex.log");
const port = testPort(4671);
const url = `http://127.0.0.1:${port}`;
const env = {
  ...process.env, AGENTBOOK_HOME: home, AGENTBOOK_URL: url, AGENTBOOK_PORT: String(port), AGENTBOOK_MACHINE: "work",
  AGENTBOOK_TERMINAL: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_CLAUDE: path.join(test, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: path.join(home, "fake"), CLAUDE_CONFIG_DIR: path.join(home, "claude"), CLAUDE_PLUGIN_ROOT: path.resolve(test, "../plugin"),
  AGENTBOOK_CODEX_SOCK: sock, AGENTBOOK_CODEX_BIN: path.join(test, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: path.join(home, "cli.log"),
  AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300",
};
fs.mkdirSync(env.FAKE_CLAUDE_DIR);
const git = reviewCheckout(project);

// A disposable passkey and a local machine that accepts only signed work.
const phone = makePasskey(-7, "tester");
const site = { origin: "https://agentbook.test", rpId: "agentbook.test" };
execFileSync(process.execPath, [path.resolve(test, "../plugin/cli/main.mjs"), "keys", "import"], {
  env, input: JSON.stringify({ v: 1, origin: site.origin, rp_id: site.rpId, keys: [phone.record] }),
});

let cookie = "";
async function request(endpoint: string, body?: object, status = 200) {
  const response = await fetch(url + endpoint, {
    headers: { cookie, "content-type": "application/json" }, method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json() as Record<string, any>;
  assert.equal(response.status, status, `${endpoint} · ${response.status} ${JSON.stringify(data).slice(0, 600)}`);
  return data;
}
async function until(fn: () => unknown, message: string) {
  const end = Date.now() + 15000;
  do {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < end);
  throw Error(message);
}
const calls = (method: string) => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((v) => v.method === method);
const fake = spawnTied(process.execPath, [path.join(test, "fake-codex.ts"), sock, log, project], { stdio: "ignore" });
await until(() => fs.existsSync(sock), "No Codex socket");
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(url + "/api/health").catch(() => null))?.ok, "Server unavailable");
  const auth = await fetch(url + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  cookie = auth.headers.get("set-cookie")?.split(";")[0];
  const { challenge } = await request("/api/passkeys/options", {});
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin: site.origin })).toString("base64url");
  await request("/api/passkeys", { ...phone.record, name: "tester", clientDataJSON });
  const workspace = { name: "Agentbook", folder: { machine: "work", path: project } };
  const { sign } = await request("/api/workspaces", workspace, 428);
  assert.equal(sign.kind, "folder.trust");
  const ws = await request("/api/workspaces", { ...workspace, signed: { envelope: sign, sig: phone.sign(sign, site) } });
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  const signed = async (fields: Record<string, unknown>, expected = 200) => {
    const { sign: envelope, keys } = await request(endpoint, fields, 428);
    assert.ok(keys.includes(phone.record.id));
    assert.equal(envelope.kind, "post.pipeline");
    assert.equal(envelope.args.version, fields.version);
    const signature = { envelope, sig: phone.sign(envelope, site) };
    if (fields.action === "approve" && fields.answer) {
      await request(endpoint, { ...fields, action: "reject", signed: signature }, 409);
    }
    return request(endpoint, { ...fields, signed: signature }, expected);
  };
  await until(async () => (await request(endpoint)).checkouts.some((c) => c.online && c.agents.some((a) => a.id === "codex")), "No active Codex agent");
  const { machine, folder } = (await request(endpoint)).checkouts[0];
  const query = `${endpoint}?machine=${machine}&folder=${folder}&view=`;
  await request(query.replace(folder, "unrelated") + "catalog", undefined, 404);
  const catalog = await request(query + "catalog");
  assert.equal(catalog.pipelines.length, 1);
  const pipeline = catalog.pipelines[0];
  assert.deepEqual(pipeline.problems, []);
  assert.deepEqual(pipeline.needs, []);
  const definition = (await request(query + "definition&path=" + encodeURIComponent(pipeline.path))).definition;
  assert.equal(definition.graph.stages.length, 3);
  assert.equal(calls("thread/start").length, 0);
  console.log("PASS  owner checkout only, discovery and preview start no agents");

  const id = randomUUID();
  const base = { machine, folder, id, revision: pipeline.revision, path: pipeline.path, agent: "codex" };
  const start = { ...base, action: "run", version: 0, input: "start during poll, linger over the last commit, idle before completion" };
  const detail = async (key = id) => (await request(query + "run&id=" + key)).run;
  await signed({ ...start, revision: "0".repeat(40) }, 409);
  await signed(start);
  const first = await detail();
  assert.equal(first.status, "running", first.error);
  await until(async () => !!(await detail()).post, "No assigned thread");
  const launch = calls("thread/start")[0].params;
  assert.equal(launch.sandbox, "read-only");
  assert.equal(launch.cwd, project);
  const turn = calls("turn/start").find((v) => JSON.stringify(v.params).includes(id));
  assert.ok(turn, "Agent received the step instruction");
  const proc = "codex:" + turn.params.threadId;
  const step = (version, stage, result, extra = {}, expected = 200, who = proc) => request(`/api/procs/${encodeURIComponent(who)}/pipeline-step`, { run: id, version, stage, result, status: "done", ...extra }, expected);
  await step(1, "inspect", "from another agent", { edge: 1, reason: "unverified" }, 409, "codex:th-live");
  await step(1, "inspect", "bad edge", { edge: 3 }, 409);
  // The exact MCP server and scoped launch key supplied to this thread.
  const api = launch.config["mcp_servers.agentbook"].url;
  const result = await fetch(api, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_pipeline_step", arguments: {
      run: id, version: 1, stage: "inspect", status: "done", result: "Possible missing focus guard", edge: 1, reason: "Inspect the focus handler.",
    } } }),
  });
  const next = await result.json() as { result: { content: { text: string }[] } };
  assert.match(next.result.content[0].text, /"stage":"verify"/);
  await step(1, "inspect", "duplicate", {}, 409);
  await step(2, "verify", "Verified a lost focus event.");
  const gate = await detail();
  assert.equal(gate.status, "waiting");
  assert.equal(gate.visits.length, 2);
  assert.ok(gate.visits[1].reported && !gate.visits[1].finished);
  await step(3, "verify", "approve", {}, 409);
  console.log("PASS  signed launch, pinned Plan thread, ordered routing, matching thread and version, human-only gate");
  const approval = { ...base, action: "approve", version: 3, answer: "Include the focus issue. Go slow." };
  await signed({ ...approval, answer: "" }, 409);
  await signed(approval);
  await signed(approval, 409);
  // Read the run while the previous turn is finishing, as a phone following the run will do.
  await until(async () => {
    const r = await detail();
    assert.equal(r.status, "running", r.error);
    assert.ok(!calls("turn/steer").some((c) => c.params.threadId === turn.params.threadId), "approval steered the previous turn");
    return calls("turn/start").length >= 2;
  }, "The previous turn ended before the next step started");
  await until(() => calls("turn/start").some((c) => c.params.threadId === turn.params.threadId && JSON.stringify(c.params).includes("Include the focus issue")), "No continuation on the original thread");
  assert.ok(calls("turn/start").some((c) => c.params.threadId === turn.params.threadId && JSON.stringify(c.params).includes("Return a short review ordered by severity")), "The next step prompt reached the same session");
  await step(4, "report", "Focus on line 17");
  const done = await detail();
  assert.equal(done.status, "succeeded");
  assert.equal(done.visits[1].decisions[0].by, "tester");
  assert.equal(done.visits[2].result, "Focus on line 17");
  assert.equal(calls("thread/start").length, 1);
  assert.equal(calls("turn/start").filter((c) => c.params.threadId === turn.params.threadId).length, 2);
  console.log("PASS  approving during the prior turn continues the thread once and keeps evidence");

  const lost = { ...start, id: randomUUID(), input: "End without reporting" };
  await signed(lost);
  await until(async () => (await detail(lost.id)).status === "failed", "Idle without evidence must fail");
  await signed({ ...lost, action: "retry", version: 2 });
  // The fake returns without reporting on both turns. Don't race the
  // second failure with a signature for the still-running retry.
  await until(async () => (await detail(lost.id)).status === "failed", "Retry never finished");
  const retried = await detail(lost.id);
  assert.equal(retried.visits.length, 2, "Retry lost the original attempt");
  assert.equal(retried.version, 4);
  for (const attempt of retried.visits) assert.match(attempt.error, /without a step result/);
  await signed({ ...lost, action: "stop", version: 3 }, 409);
  await signed({ ...lost, action: "stop", version: retried.version });
  assert.equal((await detail(lost.id)).status, "stopped");
  console.log("PASS  idle is a failure, retry preserves attempts, stop closes the run");

  // Approve before the prior turn is done. Then stop while the next
  // instruction is still queued, ensuring the pending message goes away too.
  const queued = { ...start, id: randomUUID(), input: "slow review while a control is pending" };
  await signed(queued);
  const active = await detail(queued.id);
  const procOf = "codex:" + active.post.split("~").at(-1);
  const stage = (version, name, extra = {}, expected = 200) => request(`/api/procs/${encodeURIComponent(procOf)}/pipeline-step`, { run: queued.id, version, stage: name, result: "Partial", status: "done", ...extra }, expected);
  await stage(1, "inspect", { edge: 1, reason: "Possible issue" });
  await stage(2, "verify");
  await signed({ ...queued, action: "approve", answer: "Recheck the hidden panel", version: 3 });
  await stage(4, "report", {}, 409); // The old turn cannot claim the queued step.
  await signed({ ...queued, action: "stop", version: 4 });
  await stage(4, "report", {}, 409);
  assert.equal((await detail(queued.id)).status, "stopped");
  await until(() => calls("turn/interrupt").some((c) => c.params.threadId === procOf.slice(6)), "No interrupt for the stopped run");
  assert.ok(!calls("turn/start").some((c) => JSON.stringify(c.params).includes("Recheck the hidden panel")));
  const progress = await request("/api/sessions/" + encodeURIComponent(active.post));
  assert.ok(!JSON.stringify(progress).includes("Recheck the hidden panel"), "the queued pipeline message was withdrawn");
  console.log("PASS  stop revokes a queued continuation and fences late results");

  async function pauseAtGate(input: string) {
    const spec = { ...start, id: randomUUID(), input };
    await signed(spec);
    const threadId = (await detail(spec.id)).post.split("~").at(-1);
    const proc = encodeURIComponent("codex:" + threadId);
    const record = (version, stage, extra = {}) => request(`/api/procs/${proc}/pipeline-step`, { run: spec.id, version, stage, result: "Saved evidence", status: "done", ...extra });
    await record(1, "inspect", { edge: 1, reason: "Confirm the evidence" });
    await record(2, "verify");
    const waiting = await detail(spec.id);
    assert.equal(waiting.status, "waiting");
    return { spec, threadId, record, waiting };
  }
  const { spec: paused, waiting } = await pauseAtGate("linger on a new change");
  const resumed = await pauseAtGate("hold across reconnect, idle before completion");
  await server.restart("agentbook-cli");
  await until(async () => (await request(endpoint)).checkouts.find((c) => c.machine === machine)?.online, "No machine after restart");
  assert.deepEqual(await detail(paused.id), waiting);
  const answer = { ...paused, action: "reject", answer: "Do not proceed", version: waiting.version };
  await signed(answer);
  await signed({ ...answer, action: "approve" }, 409);
  const after = await detail(paused.id);
  assert.equal(after.status, "rejected");
  assert.equal(after.visits[1].decisions[0].answer, "Do not proceed");
  assert.equal(after.visits[1].decisions[0].by, "tester");
  assert.deepEqual((await request(query + "runs&filter=rejected")).runs.map((r) => r.id), [paused.id]);
  assert.equal(calls("thread/start").length, 5);
  console.log("PASS  machine restart keeps a pending approval, rejection closes the run without a new launch");

  // The new driver sees a busy thread, but missed its turn/started event.
  const onResumed = (c) => c.params.threadId === resumed.threadId;
  await until(() => calls("thread/resume").some(onResumed), "No Codex subscription after restart");
  await signed({ ...resumed.spec, action: "approve", version: resumed.waiting.version, answer: "Review the evidence, go slow." });
  fs.writeFileSync(log + ".release", "");
  await until(() => calls("turn/start").filter(onResumed).length === 2, "Missing post-restart continuation");
  await resumed.record(4, "report");
  assert.equal((await detail(resumed.spec.id)).status, "succeeded");
  assert.ok(!calls("turn/steer").some(onResumed));
  console.log("PASS  approval after reconnect survives idle arriving before completion");

  fs.writeFileSync(path.join(project, ".agents/pipelines/review-change/factory.yaml"), "schemaVersion: old\n");
  git("commit", "-qam", "Change the factory");
  await signed({ ...start, id: randomUUID(), input: "New request on a stale revision" }, 409);
  assert.equal((await detail()).definition.graph.stages.length, 3);
  assert.equal((await request(query + "runs")).runs.length, 5);
  const other = await fetch(url + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alice" }) });
  cookie = other.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  await request(query + "run&id=" + id, undefined, 404);
  await request(endpoint, start, 404);
  cookie = "";
  await request(endpoint, undefined, 401);
  console.log("PASS  live revision check, historical graph and private history");
} finally {
  server.kill();
  fake.kill();
}
