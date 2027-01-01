#!/usr/bin/env node
// Signed, end-to-end flow runs on a disposable page and a machine with the normal gate.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { reviewCheckout } from "./harness-pipelines.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import { startRemoteMcp } from "./fake-mcp-remote.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PipelineCheckout, PipelineList, PipelinesFound, PipelineWhole } from "../plugin/shared/pipelines.ts";
import { stateOf } from "./harness-state.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";

const test = import.meta.dirname;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-flows-"));
const project = path.join(home, "dev", "agentbook");
const sock = path.join(home, "codex.sock");
const log = path.join(home, "codex.log");
const port = testPort(4962);
const url = `http://127.0.0.1:${port}`;
const env = {
  ...process.env, AGENTBOOK_HOME: home, AGENTBOOK_URL: url, AGENTBOOK_PORT: String(port), AGENTBOOK_MACHINE: "work",
  AGENTBOOK_TERMINAL: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_CLAUDE: path.join(test, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: path.join(home, "fake"), CLAUDE_CONFIG_DIR: path.join(home, "claude"), CLAUDE_PLUGIN_ROOT: path.resolve(test, "../plugin"),
  AGENTBOOK_CODEX_SOCK: sock, AGENTBOOK_CODEX_BIN: path.join(test, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: path.join(home, "cli.log"),
  AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_PIPELINES_TICK_MS: "300",
  AGENTBOOK_ROUTINES_TICK_MS: "200", AGENTBOOK_FILE_SWEEP_MS: "300",
};
fs.mkdirSync(env.FAKE_CLAUDE_DIR);
const git = reviewCheckout(project);
const tools = await startRemoteMcp({ speaks: "now", tools: [{ name: "search" }] });
fs.writeFileSync(path.join(project, ".mcp.json"), JSON.stringify({ mcpServers: {
  example: { url: tools.mcp, headers: { "X-Example": "must-stay-local" } }, ignored: { type: "stdio", command: "false" },
} }));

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
async function until(fn: () => unknown, message: string, limit = 15000) {
  const end = Date.now() + limit;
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

  const checkout = async () => (await request("/api/pipelines?flows")).workspaces.find((x) => x.id === ws.id).checkouts[0];
  await until(async () => (await checkout())?.flows, "Missing Flow capability");
  const { machine, folder } = await checkout();
  const browse = "/api/workspaces/" + ws.id + "/pipelines?" + new URLSearchParams({ machine, folder, view: "tools" });
  const list = await request(browse);
  assert.deepEqual(list.names, ["example"]);
  assert.doesNotMatch(JSON.stringify(list), /must-stay-local|headers|http/);
  assert.equal(tools.sent.length, 0);
  assert.deepEqual((await request(browse + "&id=example")).names, ["search"]);
  assert.equal(tools.sent.some((x) => x.method === "tools/call"), false);
  console.log("PASS  Local MCP discovery sends only names, contacts the selected connector and calls no tools");
  const body = { flows: true, name: "Count", kind: "code", schedule: "30m", feed: false, root: project, target: machine, worktree: true,
    code: 'export default async function(ctx) {if (!(ctx.memo.count >= 2)) await ctx.sh("touch",["report"]); ctx.memo.count = (ctx.memo.count || 0) + 1; ctx.log("private-log"); return {summary: "total "+ctx.memo.count,output:{count:ctx.memo.count}}}', reach: { tools: [], commands: ["touch"] } };
  const apply = async (to: string, fields: object) => {
    const { sign: envelope } = await request(to, fields, 428);
    assert.equal(envelope.kind, "routine.ok");
    return request(to, { ...fields, signed: { envelope, sig: signPayload(phone, envelope, site) } });
  };
  const version = (x) => ({ v: x.code_v, live: x.live_v, generation: x.generation || 0, revision: x.revision });
  const preview = await request("/api/flow-review", body);
  assert.equal(preview.target, machine);
  assert.equal(preview.next, "now");
  assert.equal(preview.zone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(preview.starts, "336");
  assert.deepEqual(preview.access[0].commands, ["touch"]);
  assert.doesNotMatch(JSON.stringify(preview), /private-log|ctx/);
  await request("/api/flow-review", { ...body, flows: false }, 400);
  assert.equal((await request("/api/routines")).routines.length, 0);
  console.log("PASS  review shows the immediate script, schedule and commands without signing or creating a run");
  const applied = await apply("/api/routines", body);
  const available = await request("/api/flow-modules");
  assert.deepEqual(available.modules.map((m) => m.name), ["Count"]);
  assert.doesNotMatch(JSON.stringify(available), /private-log|ctx/);
  const moduleUrl = "/api/flow-modules?id=" + encodeURIComponent(available.modules[0].id);
  const { script } = await request(moduleUrl);
  assert.equal(script.code, body.code);
  assert.deepEqual(script.reach, body.reach);
  assert.equal(script.dashboard, undefined);
  const at = "/api/routines/" + applied.id;
  const history = "/api/flow-runs?routine=" + applied.id;
  const get = () => request(at);
  const latest = async () => (await get()).runs[0];
  const check = async (n: number) => {
    await until(async () => { const d = await get(); return d.runs.length >= n && !d.running && !d.runs[0].pending; }, "Run missing " + JSON.stringify((await get()).last));
    const row = await latest();
    assert.ok(row.ok, row.error);
    return row;
  };
  const first = await check(1);
  assert.equal(first.summary, "total 1");
  const before = await get();
  assert.equal(before.worktree, true);
  const manualRequest = { request: randomUUID() };
  const [started, duplicate] = await Promise.all([request(at + "/run", manualRequest), request(at + "/run", manualRequest)]);
  assert.ok(started.id);
  assert.equal(duplicate.id, started.id);
  assert.equal((await check(2)).summary, "total 2");
  assert.equal((await request(at + "/run", manualRequest)).id, started.id);
  await request(at + "/run", { request: "another-run" }, 400);
  assert.equal((await get()).next, before.next);
  assert.equal(calls("thread/start").length, 0);
  assert.equal((await request(history)).runs.length, 2);
  assert.ok((await request(history + "&storage=1")).bytes > 0);
  const stored = "/api/pipeline-runs?history=1&storage=1&machine=" + machine;
  assert.equal((await request(stored)).bytes, 0);
  const cards = (more = "") => request("/api/q/feed?feed=1&filter=posts&n=1" + more);
  assert.deepEqual((await cards()).list, []);
  await request(at + "/feed", { on: true });
  assert.equal((await get()).feed, true);
  const top = await cards();
  assert.equal(top.list.length, 1);
  assert.equal(top.records[top.list[0]].summary, "total 2");
  assert.ok(!JSON.stringify(top).includes("private-log"));
  const rest = await cards("&after=" + encodeURIComponent(top.next));
  assert.deepEqual(rest.list, ["result:" + first.id]);
  assert.equal(rest.next, null);
  assert.deepEqual((await cards("&sort=oldest")).list, rest.list);
  await request(at, { ...body, base: version(before) }, 409);
  console.log("PASS  signed worktree script, immediate refresh, feed, stale draft, manual run preserves cursor");
  const trees = "/api/flow-trees/" + encodeURIComponent("routine:" + applied.id);
  const [target] = (await request(trees + "?preview")).targets;
  assert.equal(target.trees.length, 2, JSON.stringify(target));
  const { id, branch, snapshot, files } = target.trees[0];
  assert.equal(files, 1);
  const discard = { machine, folder, trees: [{ id, branch, snapshot }] };
  const signRemoval = async () => {
    const { sign: envelope } = await request(trees, discard, 428);
    assert.equal(envelope.args.action, "discard");
    return { envelope, sig: phone.sign(envelope, site) };
  };
  await request(trees, { ...discard, folder: "other" }, 404);
  await request(trees, { ...discard, trees: [{ ...discard.trees[0], id: first.id }], signed: await signRemoval() }, 409);
  assert.deepEqual((await request(trees, { ...discard, signed: await signRemoval() })).removed, [id]);
  assert.deepEqual((await request(trees)).targets[0].trees.map((t) => t.id), [first.id]);
  assert.ok(!fs.existsSync(path.join(project, "report")));
  console.log("PASS  signed worktree cleanup revalidates the selection and leaves the other checkout alone");
  const one = { id: "first", name: "Count", worker: "", harness: "code", mode: "plan", model: "", effort: "", prompt: "", inputs: "", outputs: "", gates: [], to: [{ stage: "review" }], script: { code: body.code, reach: body.reach }, outputType: "json" };
  const draft = { name: body.name, start: "first", steps: [
    one, { ...one, id: "review", name: "Review", script: undefined, harness: "approval", approval: true, outputType: undefined, prompt: "Continue?", inputKey: "count", to: [{ stage: "show" }] },
    { ...one, id: "show", name: "Show", script: { code: 'export default async ctx => ({ summary: String(ctx.input), output: ctx.input })', reach: body.reach }, outputType: "number", to: [{ stage: "end" }] },
  ] };
  const flow = { workspace: ws.id, machine, folder, draft };
  const fields = { flows: true, base: version(await get()), name: body.name, flow, feed: false };
  const summary = await request("/api/flow-review?id=" + applied.id, fields);
  assert.equal(summary.next, before.next);
  assert.equal(summary.access.find((s) => s.id === "show").commands[0], "touch");
  assert.equal((await get()).code_v, 1);
  const ask = await request(at, fields, 428);
  const bad = await request(at, { ...fields, signed: { envelope: ask.sign, sig: signPayload(phone, { ...ask.sign, name: "Other" }, site) } }, 400);
  assert.match(bad.error, /signature/);
  assert.equal((await get()).code_v, 1);
  const changed = await apply(at, fields);
  assert.equal(changed.id, applied.id);
  assert.equal(changed.live_v, 2);
  assert.equal(changed.next, before.next);
  assert.equal(changed.steps.length, 3);
  await request("/api/flow-review?id=" + applied.id, fields, 409);
  assert.equal((await get()).runs.length, 2);
  await request(at, { name: "Old writer" }, 409);
  await request(at + "/run", {});
  const run = await check(3);
  const page = "/api/sessions/" + run.post;
  await until(async () => (await request(page)).pipeline?.status === "waiting", "No approval");
  const held = (await request(page)).pipeline;
  assert.deepEqual((await cards()).list, []);
  assert.equal(held.visits.length, 2);
  assert.equal(held.stages[0].kind, "code");
  const evidence = await request(page + "/pipeline?decision=" + held.version);
  assert.equal(evidence.decision.version, held.version);
  assert.equal(evidence.decision.choices[0].name, "Show");
  assert.equal(evidence.decision.choices[0].input, 3, "The first Code step kept the single script’s memo.");
  assert.equal(evidence.told, undefined);
  const action = { action: "approve", version: held.version };
  const { sign: decision } = await request(page + "/pipeline", action, 428);
  await request(page + "/pipeline", { ...action, signed: { envelope: decision, sig: phone.sign(decision, site) } });
  await until(async () => (await request(page)).pipeline?.status === "succeeded", "No success");
  assert.equal((await request(page)).pipeline.visits.length, 3);
  assert.equal((await request(history)).runs.length, 3);
  assert.equal((await request(history)).runs[0].status, "succeeded");
  assert.equal((await get()).next, before.next);
  assert.equal(calls("thread/start").length, 0);
  console.log("PASS  grow in place, no early activation, one run and one approval, zero agent starts");
  const inFeed = async () => (await request("/api/q/feed?feed=1&n=50")).list.some((key: string) => key.includes(run.post));
  assert.equal(await inFeed(), false);
  await request(at + "/feed", { on: true });
  await until(inFeed, "Run missing from the feed");
  await request(at + "/feed", { on: false });
  await until(async () => !await inFeed(), "Run remained in the feed");
  assert.deepEqual((await cards()).list, []);
  assert.equal((await request(history)).runs.length, 3);
  console.log("PASS  the only flow starts with Code and switching off the feed hides the complete run, preserving history");
  const count = { ...one, outputType: "number", to: [{ stage: "show" }], script: { reach: { commands: [], tools: [] },
    code: 'export default async ctx => {await new Promise(r=>setTimeout(r,300)); ctx.memo.n = (ctx.memo.n || 0) + 1; return {summary:"Count "+ctx.memo.n,output:ctx.memo.n}}' } };
  const counter = await apply("/api/routines", { flows: true, name: "Counter", schedule: "manual", feed: false,
    flow: { ...flow, draft: { name: "Counter", start: "first", steps: [count, draft.steps[2]] } } });
  const pathOf = "/api/routines/" + counter.id;
  for (let n = 1; n <= 5; n++) await request(pathOf + "/run", { request: randomUUID() });
  await until(async () => {
    const { runs } = await request("/api/flow-runs?routine=" + counter.id);
    return runs.length === 5 && runs.every((x) => x.status === "succeeded");
  }, "Five fetch-only flow runs did not complete");
  console.log("PASS  five signed starts share the step memo from read through receipt");

  // A suggestion includes no script bodies. A saved approval covers no
  // arbitrary inputs. A mention signs the exact command once per start.
  const mention = "/api/flow-mentions?" + new URLSearchParams({ machine, workspace: ws.id, folder: project });
  const mentionOf = async (rid: string) => {
    const { flows } = await request(mention);
    const row = flows.find((x) => x.id === "rt:" + rid);
    assert.ok(row, JSON.stringify(flows));
    assert.doesNotMatch(JSON.stringify(flows), /export default|private-log|must-stay-local/);
    return { id: row.id, key: row.key, request: randomUUID(), input: "Read 42" };
  };
  const startMention = async (run: Awaited<ReturnType<typeof mentionOf>>, kind: string) => {
    const { sign } = await request(mention, run, 428);
    assert.equal(sign.kind, kind);
    assert.equal(sign.args.ok, undefined);
    if (kind !== "page_routine.run") assert.equal(sign.args.own, run.input);
    if (kind === "post.start") assert.match(sign.args.prompt, /Read 42/);
    else assert.equal(sign.args.input, run.input);
    const signed = { envelope: sign, sig: phone.sign(sign, site) };
    await request(mention, { ...run, input: "Changed", signed }, 409);
    if (kind !== "page_routine.run") await request(mention, { ...run, own: "", signed }, 409);
    const result = await request(mention, { ...run, signed });
    if (kind === "post.pipeline") assert.ok(result.thread, "The run opens its thread directly");
    if (kind === "post.start") assert.ok(result.lid, "The run points to the new agent");
    assert.deepEqual(await request(mention, run), result);
    return result.id;
  };
  const echo = 'export default async ctx => ({summary: "Input " + ctx.input, output: ctx.input})';
  const echoFlow = await apply("/api/routines", { ...body, name: "Echo", schedule: "manual", code: echo, worktree: false });
  const typed = await mentionOf(echoFlow.id);
  await request("/api/flow-mentions?machine=missing", typed, 409);
  await request(mention, { ...typed, input: "a".repeat(6001) }, 400);
  await request(mention, { ...typed, input: "犬".repeat(3000) }, 400);
  assert.deepEqual((await request("/api/flow-mentions?thread=missing")).flows, []);
  const rid = await startMention(typed, "page_routine.run");
  const echoPath = "/api/routines/" + echoFlow.id;
  await until(async () => (await request(echoPath)).runs[0]?.summary === "Input Read 42", "No input in ctx.input");
  assert.deepEqual((await request(echoPath)).runs.map((r) => r.id), [rid]);
  const was = await mentionOf(echoFlow.id);
  await request(echoPath + "/feed", { on: true });
  await request(mention, was, 409);
  const chain = await apply("/api/routines", { flows: true, name: "Take input", schedule: "manual", feed: false,
    flow: { ...flow, draft: { name: "Take input", start: "first", steps: [
      { ...one, outputType: "number", script: { code: 'export default async ctx => ({summary:ctx.input,output:Number(ctx.input.slice(5))})', reach: body.reach }, to: [{ stage: "show" }] },
      draft.steps[2],
    ] } } });
  const graphId = await startMention(await mentionOf(chain.id), "post.pipeline");
  await until(async () => (await request("/api/flow-runs?routine=" + chain.id)).runs[0]?.status === "succeeded", "Typed graph failed");
  const graph = await request("/api/workspaces/" + ws.id + "/pipelines?" + new URLSearchParams({ machine, folder, view: "run", id: graphId }));
  assert.equal(graph.run.input, "Read 42");
  assert.equal(graph.run.visits[1].output, 42);
  const codex = (await checkout()).agents.find((a) => a.harness === "codex");
  assert.ok(codex);
  const agentFlow = await apply("/api/routines", { name: "Write a report", flows: true, kind: "agent", agent: codex.page,
    target: machine, root: project, prompt: "Summarize the findings.", schedule: "manual", feed: false });
  await startMention(await mentionOf(agentFlow.id), "post.start");
  await until(() => calls("turn/start").some((x) => JSON.stringify(x.params.input).includes("Read 42")), "Missing agent input");
  assert.equal(calls("thread/start").length, 1);
  assert.match(JSON.stringify(calls("turn/start").at(-1).params.input), /Summarize the findings/);
  console.log("PASS  signed mentions carry exact Code, graph and agent input, reject stale destinations and replay once");

  // Pause only this test's machine, keeping the second agentbook's page up.
  // The standalone check must alert, while a queued graph waits exactly once.
  const key = { request: randomUUID() };
  const queuedPath = pathOf + "/run";
  const checkPath = "/api/routines";
  const standalone = await apply(checkPath, { ...body, name: "Daily", schedule: "0 9 * * *", worktree: false,
    code: 'export default async ctx => {await ctx.sh("touch", ["awake"]);return {summary:"ready"}}' });
  const single = checkPath + "/" + standalone.id;
  await until(async () => (await request(single)).runs[0]?.ok, "Initial check missing");
  await server.signal("agentbook-cli", "SIGSTOP");
  try {
    await until(async () => (await checkout())?.online === false, "Machine stayed online", 90000);
    assert.deepEqual((await request(mention)).flows, []);
    const queued = await request(queuedPath, key);
    assert.equal(queued.queued, machine);
    assert.equal(queued.started, false);
    assert.deepEqual(await request(queuedPath, key), queued);
    for (let i = 1; i <= 2; i++) {
      await request(single + "/run", {});
      await until(async () => (await request(single)).fails === i, "Missing failure " + i);
    }
    const missed = await request(single);
    assert.ok(missed.failing_since);
    assert.ok(!missed.runs[0].unknown);
    assert.match(missed.runs[0].error, /offline/);
  } finally {
    await server.signal("agentbook-cli", "SIGCONT");
  }
  await until(async () => {
    const { runs } = await request("/api/flow-runs?routine=" + counter.id);
    return runs.length === 6 && runs.every((x) => x.status === "succeeded");
  }, "Flow did not recover on wake", 60000);
  assert.equal((await request(single)).fails, 2);
  console.log("PASS  a sleeping machine misses two standalone checks, queues a graph and resumes once");
} finally {
  tools.close();
  server.kill();
  fake.kill();
}
