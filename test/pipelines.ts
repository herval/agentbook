#!/usr/bin/env node
// The workspace page, relay, machine gate, actual thread driver, and a fake
// Codex socket and `claude` command. Only step results, and the hooks Claude Code
// runs, are supplied by the test in the agent's place.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { sql } from "./harness-sql.ts";
import { commitFactory, digest, opinion, reviewCheckout } from "./harness-pipelines.ts";
import { makePasskey } from "./fake-passkey.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stateOf } from "./harness-state.ts";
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
  AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_PIPELINES_TICK_MS: "300",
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
  const signed = async (fields: Record<string, unknown>, expected = 200, to = endpoint) => {
    const { sign: envelope, keys } = await request(to, fields, 428);
    assert.ok(keys.includes(phone.record.id));
    assert.equal(envelope.kind, "post.pipeline");
    assert.equal(envelope.args.version, fields.version);
    const signature = { envelope, sig: phone.sign(envelope, site) };
    if (fields.action === "approve" && fields.answer) {
      await request(to, { ...fields, action: "reject", signed: signature }, 409);
    }
    return request(to, { ...fields, signed: signature }, expected);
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

  // A second worker on Claude Code: a thread each, and a loop back to the first.
  commitFactory(project, "second-opinion", opinion("herval", "agentbook"));
  const two = await request(query + "catalog");
  const duo = two.pipelines.find((p) => p.name === "Second opinion");
  assert.deepEqual([...duo.problems, ...duo.needs], []);
  const claude = path.join(env.FAKE_CLAUDE_DIR, "calls.jsonl");
  const ran = () => (fs.existsSync(claude) ? fs.readFileSync(claude, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c) => c.args.includes("--bg"));
  const session = randomUUID();
  // Claude Code's own hooks, as a background session's process runs them.
  const hook = (pid: number, event: string, input: Record<string, unknown> = {}) => execFileSync(process.execPath, [path.resolve(test, "../plugin/hooks/hook.ts"), event], {
    input: JSON.stringify({ session_id: session, cwd: project, ...input }), stdio: ["pipe", "ignore", "inherit"],
    env: { ...env, AGENTBOOK_PID: String(pid), CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_JOB_DIR: path.join(env.CLAUDE_CONFIG_DIR, "jobs", session.slice(0, 8)) },
  });
  const pair = { ...base, id: randomUUID(), revision: two.revision, path: duo.path, action: "run", version: 0, input: "linger over the sky" };
  await signed(pair, 409);
  await request(endpoint, { ...pair, agents: { writer: "codex", checker: "missing" } }, 409);
  await signed({ ...pair, agents: { writer: "codex", checker: "claude" } });
  const writer = (await detail(pair.id)).post;
  const turns = () => calls("turn/start").filter((c) => c.params.threadId === writer.split("~").at(-1));
  assert.match(JSON.stringify(turns()[0].params), /Run Second opinion · Write/);
  const say = (who: string, version: number, stage: string, result: string, extra = {}) => request(`/api/procs/${encodeURIComponent(who)}/pipeline-step`, { run: pair.id, version, stage, result, status: "done", ...extra });
  const codex = "codex:" + writer.split("~").at(-1);
  const checker = (pid: number) => `${os.hostname().split(".")[0]}-${pid}`;
  fs.writeFileSync(path.join(env.FAKE_CLAUDE_DIR, "next.txt"), session);
  assert.match((await say(codex, 1, "draft", "Rayleigh scattering")).instruction, /Another agent has the next step, Doubt/);
  await until(() => ran().length, "Claude Code never started");
  const [begun] = ran();
  const flag = (name: string) => begun.args[begun.args.indexOf(name) + 1];
  assert.deepEqual([flag("--permission-mode"), flag("--disallowedTools"), flag("--model")], ["plan", "ExitPlanMode", "claude-opus-5-6"]);
  assert.match(begun.args[0], /^Run Second opinion · Doubt\n\nlinger over the sky\n/);
  assert.ok(begun.args[0].includes("You doubt.") && begun.args[0].includes(JSON.stringify({ step: "Write", result: "Rayleigh scattering" })));
  assert.equal(begun.cwd, fs.realpathSync(project));
  hook(930001, "SessionStart", { source: "startup" });
  assert.equal((await detail(pair.id)).status, "running", "Claude Code says a turn ended as it starts");
  hook(930001, "UserPromptSubmit", { prompt: begun.args[0] });
  const doubting = await detail(pair.id);
  assert.deepEqual([doubting.stage, doubting.agent, doubting.status], ["check", "claude", "running"]);
  assert.ok(doubting.post !== writer && doubting.visits[0].post === writer && doubting.visits[1].post === doubting.post);
  await say(checker(930001), 2, "check", "Go slow: ozone is missing", { edge: 1, reason: "Incomplete" });
  await until(() => turns().length === 2, "The first agent never heard back");
  const back = JSON.stringify(turns()[1].params);
  assert.ok(back.includes("Next step · Write") && back.includes("Go slow: ozone is missing") && !back.includes("Rayleigh"));
  await until(async () => (await request("/api/sessions/" + encodeURIComponent(writer))).session?.busy !== false, "No turn for the first agent");
  await say(codex, 3, "draft", "Scattering, and ozone at dusk");
  assert.equal(ran().length, 1, "the second agent's turn isn't cut short");
  hook(930001, "Stop");
  const listed = path.join(env.FAKE_CLAUDE_DIR, "agents.json");
  fs.writeFileSync(listed, JSON.stringify(JSON.parse(fs.readFileSync(listed, "utf8")).map((a) => ({ ...a, status: "idle" }))));
  await until(() => ran().length === 2, "Claude Code never woke");
  const woken = ran()[1];
  assert.equal(woken.args[woken.args.indexOf("--resume") + 1], session);
  assert.ok(woken.args[0].includes("Next step · Doubt") && woken.args[0].includes("Scattering, and ozone at dusk") && !woken.args[0].includes("Go slow: ozone is missing"));
  hook(930002, "SessionStart", { source: "resume" });
  assert.equal((await detail(pair.id)).status, "running", "nor does waking end the step");
  hook(930002, "UserPromptSubmit", { prompt: woken.args[0] });
  await say(checker(930002), 4, "check", "Nothing is wrong", { edge: 2, reason: "Complete" });
  const agreed = await detail(pair.id);
  assert.equal(agreed.status, "succeeded");
  assert.deepEqual(agreed.visits.map((v) => [v.stage, v.agent, v.post === writer]), [["draft", "codex", true], ["check", "claude", false], ["draft", "codex", true], ["check", "claude", false]]);
  assert.equal(new Set(agreed.visits.map((v) => v.post)).size, 2);
  console.log("PASS  a Claude Code step starts with the results so far, sends the work back to Codex and wakes for its second look");

  // On a schedule, once its owner has signed for that. The machine starts the runs, and no page is asked.
  commitFactory(project, "digest", digest("0 9 * * 1-5", "herval", "agentbook"));
  const news = (await request(query + "catalog")).pipelines.find((p) => p.name === "Daily digest");
  assert.deepEqual([...news.problems, ...news.needs, ...(news.crons || [])], []);
  const morning = { ...base, id: "morning", revision: news.revision, path: news.path, version: 0 };
  const view = async () => (await request(query + "definition&path=" + encodeURIComponent(news.path))).schedules.morning;
  assert.equal(await view(), undefined);
  await signed({ ...morning, action: "schedule", agent: "claude" }, 409);
  await signed({ ...morning, action: "schedule" });
  assert.ok(Date.parse((await view()).next) > Date.now());
  assert.deepEqual((await request(query + "catalog")).pipelines.find((p) => p.path === news.path).crons, ["0 9 * * 1-5"]);
  const threads = calls("thread/start").length;
  const db = sql(path.join(home, "storage.db"));
  // The machine is off since before the start was due, and on again after.
  async function overdue(at: string) {
    const { data } = db.prepare("select data from pipeline_schedules").get();
    db.prepare("update pipeline_schedules set data = ?").run(JSON.stringify({ ...JSON.parse(String(data)), next: at }));
    await server.restart("agentbook-cli");
    await until(async () => (await request(endpoint)).checkouts.find((c) => c.machine === machine)?.online, "No machine after restart");
  }
  const scheduled = async () => (await request(query + "runs")).runs.filter((r) => r.automation);
  await overdue("2026-01-05T09:00:00.000Z");
  await until(async () => (await scheduled())[0]?.post, "No scheduled run");
  const [digested] = await scheduled();
  assert.deepEqual([digested.automation, digested.name, digested.input, digested.status], ["morning", "Daily digest", "What changed since yesterday? Go slow.", "running"]);
  assert.deepEqual((await view()).last, { at: "2026-01-05T09:00:00.000Z", run: digested.id });
  const finish = async ({ id, post }) => {
    await request(`/api/procs/${encodeURIComponent("codex:" + post.split("~").at(-1))}/pipeline-step`, { run: id, version: 1, stage: "gather", result: "Nothing new", status: "done" });
    await signed({ ...morning, id, revision: (await detail(id)).revision, action: "approve", version: 2, answer: "Publish" });
    assert.equal((await detail(id)).status, "succeeded");
  };
  await finish(digested);
  assert.deepEqual([(await scheduled()).length, calls("thread/start").length], [1, threads + 1], "one start for however many went by");
  // From then on it goes by the newest commit, here one that can't run and then one that can.
  const daily = digest("0 9 * * *", "herval", "agentbook");
  commitFactory(project, "digest", { ...daily, "factory.yaml": daily["factory.yaml"].replace("to: gather", "to: gone") });
  assert.deepEqual((await view()).crons, ["0 9 * * *"]);
  await overdue("2026-01-06T09:00:00.000Z");
  const agentOf = async () => (await stateOf(request)).agents.find((a) => a.name === "Codex");
  await until(async () => (await agentOf()).pipelines?.length, "Nobody hears of the missed start");
  const [stuck] = (await agentOf()).pipelines;
  assert.deepEqual([stuck.name, stuck.at, stuck.error], ["Daily digest", "2026-01-06T09:00:00.000Z", "factory.yaml · Unknown target start → gone."]);
  assert.equal(stuck.link, "#/people/tester/pipelines?" + new URLSearchParams({ workspace: ws.id, machine, folder, path: news.path }));
  assert.equal((await scheduled()).length, 1);
  commitFactory(project, "digest", daily);
  await overdue("2026-01-07T09:00:00.000Z");
  await until(async () => (await scheduled()).length === 2 && (await scheduled())[0].post, "No run of the newest commit");
  assert.equal((await scheduled())[0].revision, (await request(query + "catalog")).revision);
  await finish((await scheduled())[0]);
  await until(async () => !(await agentOf()).pipelines, "Still on the bell");
  await signed({ ...morning, action: "unschedule" });
  assert.equal(await view(), undefined);
  await signed({ ...morning, action: "schedule", revision: (await request(query + "catalog")).revision });
  console.log("PASS  a schedule its owner signed for starts one overdue run after a restart, and goes by the newest commit from then on");

  fs.writeFileSync(path.join(project, ".agents/pipelines/review-change/factory.yaml"), "schemaVersion: old\n");
  git("commit", "-qam", "Change the factory");
  await signed({ ...start, id: randomUUID(), input: "New request on a stale revision" }, 409);
  assert.equal((await detail()).definition.graph.stages.length, 3);
  assert.equal((await request(query + "runs")).runs.length, 8);
  const mine = cookie;
  const other = await fetch(url + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alice" }) });
  cookie = other.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  await request(query + "run&id=" + id, undefined, 404);
  await request(endpoint, start, 404);
  cookie = "";
  await request(endpoint, undefined, 401);
  console.log("PASS  live revision check, historical graph and private history");

  // A folder of the repository's: its machine only lists the repository.
  cookie = mine;
  const inner = path.join(project, "notes");
  for (const [file, text] of Object.entries(digest("0 9 * * 1-5", "herval", "agentbook"))) {
    const to = path.join(inner, ".agents/pipelines/digest", file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
  }
  git("add", "notes");
  git("commit", "-qm", "Notes");
  const plain = { name: "Notes", folder: { machine, path: inner } };
  const { sign: trust } = await request("/api/workspaces", plain, 428);
  const notes = await request("/api/workspaces", { ...plain, signed: { envelope: trust, sig: phone.sign(trust, site) } });
  const beside = `/api/workspaces/${notes.id}/pipelines`;
  const [spot] = (await request(beside)).checkouts;
  const { revision } = await request(`${beside}?machine=${machine}&folder=${spot.folder}&view=catalog`);
  await signed({ ...morning, folder: spot.folder, action: "schedule", revision }, 200, beside);
  const kept = () => db.prepare("select workspace from pipeline_schedules order by workspace").all().map((r) => r.workspace);
  assert.deepEqual(kept(), [ws.id, notes.id].sort());
  await request(`/api/workspaces/${notes.id}/delete`, {});
  await until(() => kept().length === 1, "A deleted folder's schedule is still on");
  assert.deepEqual(kept(), [ws.id]);
  await request(`/api/workspaces/${ws.id}/delete`, {});
  await until(() => !kept().length, "A deleted workspace's schedule is still on");
  console.log("PASS  a deleted workspace's schedules are gone from the machine");
} finally {
  server.kill();
  fake.kill();
}
