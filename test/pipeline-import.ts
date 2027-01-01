#!/usr/bin/env node
// Pipelines of a repository that's on two of a person's machines, each a workspace: each is on the list once, comes from
// whichever checkout has the newest, and runs on either machine. A newer version is found and imported, or not, an older
// one is used again, and an edit is a version too. Each machine starts the version that was signed there, until its
// person says otherwise, or the pipeline is deleted. A machine with an older agentbook-cli is told to update.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { draftOf, type Draft } from "../plugin/shared/pipeline-draft.ts";
import { PROTOCOL, takenFields } from "../plugin/shared/protocol.ts";
import type { PipelineCheckout, PipelineList, PipelineRuns, PipelinesFound, PipelineWhole } from "../plugin/shared/pipelines.ts";
import { atWork, commitFactory, digest } from "./harness-pipelines.ts";
import { sql } from "./harness-sql.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { halves, spawnAgentbook, testPort } from "./harness.ts";

const TEST = import.meta.dirname;
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-import-")));
const port = testPort(4760);
const url = `http://127.0.0.1:${port}`;
const common: NodeJS.ProcessEnv = {
  ...process.env, FAKE_STEPS: "1", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_TERMINAL: "0",
  CLAUDE_CONFIG_DIR: path.join(BASE, "claude"), AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_PIPELINES_TICK_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID"]) delete common[k];
// Each with its checkouts in a folder of its own, which it looks through.
const machine = (name: string, more: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...common, AGENTBOOK_HOME: path.join(BASE, name), AGENTBOOK_MACHINE: name, AGENTBOOK_CLONE_DIR: path.join(BASE, name, "dev"), ...more });
const deskEnv = machine("desk", { AGENTBOOK_PORT: String(port) });
const lapEnv = machine("laptop", { AGENTBOOK_PORT: String(port + 100), AGENTBOOK_HUB: url });
const onDesk = path.join(BASE, "desk", "dev", "sample");
// Not where its machine looks for checkouts, and nothing ever ran there.
const onLaptop = path.join(BASE, "laptop", "work", "clients", "sample");

let cookie = "";
async function request(endpoint: string, body?: object, status = 200): Promise<Json> {
  const r = await fetch(url + endpoint, { headers: { cookie, "content-type": "application/json" }, method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  assert.equal(r.status, status, `${endpoint} · ${r.status} ${JSON.stringify(data).slice(0, 600)}`);
  return data;
}
async function until<T>(fn: () => T | Promise<T>, message: string, ms = 20e3): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const v = await fn();
    if (v) return v;
  }
  throw Error(message);
}

// The digest, for the agent both machines have. `when`: when it's committed.
function commit(project: string, minute: number, prompt: string, cron?: string) {
  process.env.GIT_COMMITTER_DATE = new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString();
  const files = digest(cron, undefined, undefined, { "workers/writer/worker.md": '---\nworkerRole: foreman\nharness: { type: fake-acp, model: "" }\n---\nYou write.' });
  commitFactory(project, "digest", { ...files, "factory.yaml": files["factory.yaml"].replace("Gather the news.", prompt) });
  delete process.env.GIT_COMMITTER_DATE;
}
commit(onDesk, 0, "First.");
commit(onLaptop, 0, "First.");
commit(onLaptop, 5, "Second.");
// A repository with nothing in it yet.
fs.mkdirSync(path.join(BASE, "desk", "dev", "empty"));
execFileSync("git", ["init", "-q"], { cwd: path.join(BASE, "desk", "dev", "empty") });

const desk = spawnAgentbook({ env: deskEnv, stdio: process.env.DEBUG ? "inherit" : "ignore" });
let laptop: ReturnType<typeof spawnAgentbook> | null = null;
try {
  const healthy = (base: string) => until(async () => (await fetch(base + "/api/health").catch(() => null))?.ok, `Nothing at ${base}`);
  await healthy(url);
  const auth = await fetch(url + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  cookie = auth.headers.get("set-cookie").split(";")[0];
  const asked = await request("/api/devices/start", { name: "laptop" });
  await request("/api/devices/approve", { code: asked.code });
  lapEnv.AGENTBOOK_HUB_TOKEN = (await request(`/api/devices/poll?poll=${encodeURIComponent(asked.poll)}`)).token;
  laptop = spawnAgentbook({ env: lapEnv, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await healthy(`http://127.0.0.1:${port + 100}`);
  for (const [env, at, project] of [[deskEnv, halves(port).cli, onDesk], [lapEnv, port + 100, onLaptop]] as const) {
    for (const args of [["allow", project], ["acp", "add", "Fake ACP", "--", process.execPath, path.join(TEST, "fake-acp.ts")]]) execFileSync(path.resolve(TEST, "../bin/agentbook-cli"), args, { env: { ...env, AGENTBOOK_PORT: String(at) } });
  }

  // ---------- one list, from the database ----------
  const list = async () => await request("/api/pipelines") as PipelineList;
  const says = async (m: string, root: string) => (await stateOf(request)).folders.some((f) => f.machine === m && f.root === root && f.remote === "github.com/example/sample");
  await until(() => says("desk", onDesk), "The desk doesn't say what it has");
  assert.equal(await says("laptop", onLaptop), false);
  // The folder on each, as they were added there, and then the repository: the same one, however that was added.
  const repo = await request("/api/workspaces", { name: "Sample", folder: { machine: "desk", path: onDesk } });
  const folder = await request("/api/workspaces", { name: "On my laptop", folder: { machine: "laptop", path: onLaptop } });
  await until(() => says("laptop", onLaptop), "The laptop doesn't say which repository its workspace is of");
  const named = await request("/api/workspaces", { name: "By name", repo: "example/sample" });
  assert.equal(new Set([repo, folder, named].map((w) => w.id)).size, 3);
  const beside = await request("/api/workspaces", { name: "Empty", folder: { machine: "desk", path: path.join(BASE, "desk", "dev", "empty") } });
  const spots = async (id: string) => (await list()).workspaces.find((w) => w.id === id).checkouts;
  const [mine, theirs] = await until(async () => {
    const all = await spots(repo.id);
    const at = ["desk", "laptop"].map((m) => all.find((c) => c.machine === m && c.online && c.agents.some((a) => a.harness === "fake-acp")));
    return at.every(Boolean) && at;
  }, "The agents never showed");
  const { workspaces, pipelines } = await list();
  assert.deepEqual([workspaces.map((w) => [w.name, w.same]), pipelines], [[["Sample", repo.id], ["On my laptop", repo.id], ["By name", repo.id], ["Empty", beside.id]], []]);
  for (const id of [repo.id, folder.id, named.id]) assert.deepEqual((await spots(id)).map((c) => c.root).sort(), [onDesk, onLaptop].sort());
  assert.deepEqual([mine.root, theirs.root, mine.older], [onDesk, onLaptop, undefined]);

  // ---------- importing ----------
  const looked = async (id = repo.id) => await request(`/api/workspaces/${id}/pipelines/found?again=1`) as PipelinesFound;
  const FILE = ".agents/pipelines/digest/factory.yaml";
  const brought = async (at: PipelineCheckout, id = repo.id) => await request(`/api/workspaces/${id}/pipelines/import`, { machine: at.machine, folder: at.folder, path: FILE }) as PipelineWhole;
  const first = await looked();
  assert.deepEqual([first.found.map((f) => [f.name, f.path, f.machine, f.at, f.subject, f.id, f.newer]), first.unread], [[["Daily digest", FILE, "laptop", "2026-12-01T09:05:00.000Z", "digest", undefined, undefined]], []], "one, from the checkout that has the newest");
  assert.deepEqual(await looked(beside.id), { found: [], unread: [{ machine: "desk", root: path.join(BASE, "desk", "dev", "empty"), error: "No Git commit in the workspace folder." }] });
  const { pipeline: p, checkouts } = await brought(theirs);
  const prompt = (x: PipelineWhole["pipeline"]) => x.definition.graph.stages[0].prompt;
  assert.deepEqual([p.v, prompt(p), p.path, p.workspace, checkouts.length], [1, "Second.", FILE, repo.id, 2]);
  // Again, from the other workspace too: the same one, as it was.
  for (const id of [repo.id, folder.id, named.id]) assert.deepEqual((await brought(theirs, id)).pipeline, p);
  assert.deepEqual((await list()).pipelines.map((x) => [x.id, x.v]), [[p.id, 1]], "once, though three workspaces and two machines have it");
  assert.deepEqual((await looked(folder.id)).found.map((f) => [f.id, f.newer]), [[p.id, undefined]]);
  console.log("PASS  a pipeline that's on two machines, in three workspaces, is imported once, from the newest commit");

  // ---------- a newer version, or not ----------
  const versions = async () => (await request(`/api/pipelines/${p.id}/versions`)) as { live: string; versions: { id: string; v: number; from?: Json; definition: PipelineWhole["pipeline"]["definition"] }[] };
  const now = async () => (await request(`/api/pipelines/${p.id}`) as PipelineWhole).pipeline;
  commit(onDesk, 10, "Third.");
  const { found: [newer] } = await looked();
  assert.deepEqual([newer.id, newer.newer, newer.machine, newer.at], [p.id, true, "desk", "2026-12-01T09:10:00.000Z"]);
  assert.deepEqual([(await now()).v, prompt(await now())], [1, "Second."], "looking changes nothing");
  // Looked at again within a minute, nothing is read: what's new since shows with the next look.
  commit(onDesk, 11, "Fourth.");
  assert.equal((await request(`/api/workspaces/${repo.id}/pipelines/found`) as PipelinesFound).found[0].at, newer.at);
  const got = (await brought(mine)).pipeline;
  assert.deepEqual([got.id, got.v, got.versions, prompt(got)], [p.id, 2, 2, "Fourth."]);
  const kept = await versions();
  assert.deepEqual([kept.live, kept.versions.map((v) => [v.v, v.definition.graph.stages[0].prompt, v.from.at, v.from.commit.length])], [got.live, [[2, "Fourth.", "2026-12-01T09:11:00.000Z", 40], [1, "Second.", "2026-12-01T09:05:00.000Z", 40]]], "newest first");
  // The older one again, and the newer one isn't offered as news: it's here.
  const older = (await request(`/api/pipelines/${p.id}/use`, { version: p.live }) as PipelineWhole).pipeline;
  assert.deepEqual([older.v, older.live, prompt(older), older.versions], [1, p.live, "Second.", 2]);
  assert.equal((await looked()).found[0].newer, undefined);
  await request(`/api/pipelines/${p.id}/use`, { version: "none" }, 404);
  // Importing one that's here already puts that in use.
  assert.deepEqual([(await brought(mine)).pipeline.v, (await now()).versions], [2, 2]);
  console.log("PASS  a newer version is found and imported, and an older one is used again");

  // ---------- an edit ----------
  const save = (change: (d: Draft) => void, was: string, more: object = {}, status = 200) => {
    const d = draftOf(got.definition);
    change(d);
    return request(`/api/pipelines/${p.id}`, { draft: d, was, ...more }, status);
  };
  const edited = (await save((d) => { d.steps[0].prompt = "Mine."; }, got.live) as PipelineWhole).pipeline;
  assert.deepEqual([edited.v, prompt(edited), (await versions()).versions[0].from], [3, "Mine.", undefined]);
  assert.deepEqual([(await save((d) => { d.steps[0].prompt = "Mine."; }, edited.live)).pipeline.v, (await now()).versions], [3, 3], "saved as it is, it's no new version");
  // Another tab began from the version before.
  assert.deepEqual(await save((d) => { d.steps[0].prompt = "The other tab's."; }, got.live, {}, 409), { error: "v3 changed Daily digest.", stale: 3 });
  const over = await save((d) => { d.steps[0].prompt = "The other tab's."; }, got.live, { over: true }) as PipelineWhole;
  assert.deepEqual([over.pipeline.v, prompt(over.pipeline)], [4, "The other tab's."]);
  assert.match((await save((d) => { d.steps[0].prompt = ""; }, over.pipeline.live, {}, 400)).error, /Gather has no instructions/);
  assert.equal((await now()).v, 4);
  // Who does a step on a machine is that machine's own, and no version.
  const [agent] = theirs.agents.filter((a) => a.harness === "fake-acp");
  const picked = (await request(`/api/pipelines/${p.id}`, { draft: draftOf(over.pipeline.definition), was: over.pipeline.live, picks: { laptop: { gather: agent.id, gone: agent.id }, desk: {}, elsewhere: { gather: "claude" } } }) as PipelineWhole).pipeline;
  assert.deepEqual([picked.v, picked.picks], [4, { laptop: { gather: agent.id } }]);
  // The repository goes on, which is news again.
  commit(onLaptop, 20, "Fifth.");
  assert.deepEqual((await looked()).found.map((f) => [f.machine, f.newer]), [["laptop", true]]);
  // Also when the desk's Git can't say when its own changed, though it has a later commit: that's about something else.
  const forgets = (project: string, minute: number) => {
    const git = (...args: string[]) => String(execFileSync("git", ["-C", project, ...args], { env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString() } })).trim();
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "Something else");
    const oldest = git("rev-parse", "HEAD~2^{tree}");
    const object = path.join(project, ".git/objects", oldest.slice(0, 2), oldest.slice(2));
    fs.renameSync(object, object + "-away");
    return () => fs.renameSync(object + "-away", object);
  };
  const back = [forgets(onDesk, 30)];
  assert.deepEqual((await looked()).found.map((f) => [f.machine, f.newer, f.at, f.subject]), [["laptop", true, "2026-12-01T09:20:00.000Z", "digest"]]);
  // With none that can say, the one that's checked out latest, and no word on when that changed.
  back.push(forgets(onLaptop, 40));
  assert.deepEqual((await looked()).found.map((f) => [f.machine, f.newer, "at" in f, "about" in f, f.subject]), [["laptop", true, false, false, undefined]]);
  for (const f of back) f();
  assert.equal((await looked()).found[0].at, "2026-12-01T09:20:00.000Z");
  // A new one of its own, with no file.
  const draft = { ...draftOf(got.definition), name: "By hand", schedules: [] };
  const hand = (await request("/api/pipelines", { workspace: folder.id, draft }) as PipelineWhole).pipeline;
  assert.deepEqual([hand.v, hand.path, hand.workspace], [1, undefined, repo.id], "it's in the one that stands for all three");
  assert.deepEqual((await list()).pipelines.map((x) => `${x.name} v${x.v}`), ["By hand v1", "Daily digest v4"]);
  await request("/api/pipelines", { workspace: folder.id, draft: { ...draft, name: " " } }, 400);
  await request("/api/pipelines", { workspace: "none", draft }, 404);
  console.log("PASS  an edit is a version, unless it changes nothing, and never over one that was saved meanwhile unless its person says so");

  // ---------- on either machine ----------
  const send = (at: PipelineCheckout, fields: object, status = 200) => request(`/api/workspaces/${repo.id}/pipelines`, { machine: at.machine, folder: at.folder, id: randomUUID(), version: 0, ...fields }, status);
  const runs = async (at: PipelineCheckout, id = repo.id) => (await request(`/api/pipeline-runs?machine=${at.machine}&workspace=${id}`) as PipelineRuns).runs;
  const live = await now();
  for (const at of [mine, theirs]) {
    await send(at, { action: "run", input: `On ${at.machine}`, ...atWork(live, at) });
    await until(async () => (await runs(at))[0]?.status === "waiting", `The run on ${at.machine} never got to its approval`);
    assert.deepEqual((await runs(at)).map((r) => [r.pipeline, r.v, r.input, r.workspace, r.machine, r.folder]), [[p.id, 4, `On ${at.machine}`, repo.id, at.machine, at.folder]]);
    const { last } = (await list()).pipelines.find((x) => x.id === p.id);
    assert.deepEqual([last.machine, last.folder, last.status], [at.machine, at.folder, "waiting"], "the list has the newest run, wherever");
  }
  // On a schedule on both, each with the version that was signed there.
  const on = async () => (await now()).on.map((s) => `${s.machine} v${s.v} ${s.crons}`).sort();
  const turn = (at: PipelineCheckout, x: PipelineWhole["pipeline"]) => send(at, { action: "schedule", on: ["morning"], ...atWork(x, at) });
  await turn(mine, live);
  await turn(theirs, live);
  assert.deepEqual(await on(), ["desk v4 0 9 * * 1-5", "laptop v4 0 9 * * 1-5"]);
  const timed = (await save((d) => { d.schedules[0].crons = ["0 7 * * *"]; }, live.live) as PipelineWhole).pipeline;
  assert.deepEqual([timed.v, await on()], [5, ["desk v4 0 9 * * 1-5", "laptop v4 0 9 * * 1-5"]], "a save alone starts nothing its person didn't sign");
  await turn(mine, timed);
  assert.deepEqual(await on(), ["desk v5 0 7 * * *", "laptop v4 0 9 * * 1-5"]);
  // Off on one takes nobody to do the steps, and leaves the other.
  await send(theirs, { action: "schedule", pipeline: p.id, use: timed.live, on: [] });
  assert.deepEqual(await on(), ["desk v5 0 7 * * *"]);
  await turn(theirs, timed);
  console.log("PASS  each machine runs the version its person picked there, and starts the one they signed");

  // ---------- an older agentbook-cli ----------
  // It says what it takes as it connects, and here the test says so for the laptop.
  const takes = takenFields();
  const hello = async (without?: string) => {
    const body = JSON.stringify({ protocol: PROTOCOL, takes: { ...takes, "post.pipeline": takes["post.pipeline"].filter((f) => f !== without) } });
    assert.ok((await fetch(`${url}/api/cli/hello`, { method: "POST", headers: { authorization: `Bearer ${lapEnv.AGENTBOOK_HUB_TOKEN}`, "content-type": "application/json" }, body })).ok);
  };
  await hello("definition");
  assert.deepEqual((await spots(repo.id)).map((c) => [c.machine, c.older]).sort(), [["desk", undefined], ["laptop", true]]);
  assert.equal((await send(theirs, { action: "run", input: "", ...atWork(timed, theirs) }, 409)).error, "Update agentbook-cli on laptop.");
  assert.equal((await send(theirs, { action: "schedule", on: ["morning"], ...atWork(timed, theirs) }, 409)).error, "Update agentbook-cli on laptop.");
  assert.deepEqual([(await now()).v, (await runs(theirs)).length], [5, 1], "what it ran is still there");
  await hello("answers");
  const pending = (await runs(theirs))[0];
  const approval = `/api/sessions/${encodeURIComponent(pending.thread)}/pipeline`;
  assert.equal((await request(approval, { action: "approve", version: pending.version, answers: ["Soil"] }, 409)).error, "Update agentbook-cli on laptop.");
  assert.equal((await runs(theirs))[0].status, "waiting", "an older machine must not receive an approval stripped of the selection");
  await hello();
  assert.deepEqual((await spots(repo.id)).map((c) => c.older), [undefined, undefined]);
  console.log("PASS  a machine with an older agentbook-cli runs none, and says what to update");

  // Conversion uses the original machine ids and schedule slots. In
  // particular, the page never starts a second copy of either schedule.
  const saved = await versions();
  const convert = { draft: draftOf(timed.definition), was: timed.live, adopt: true, flows: true };
  await hello("flows");
  const pathTo = "/api/pipelines/" + p.id;
  assert.match((await request(pathTo, convert, 409)).error, /laptop/);
  await hello();
  const upgraded = (await request(pathTo, convert)).pipeline;
  assert.equal(upgraded.generation, 1);
  assert.deepEqual([upgraded.id, upgraded.live, upgraded.path, upgraded.picks], [p.id, timed.live, timed.path, timed.picks]);
  assert.deepEqual(await versions(), saved);
  assert.deepEqual(await on(), ["desk v5 0 7 * * *", "laptop v5 0 7 * * *"]);
  await request(pathTo, { was: timed.live, draft: convert.draft }, 409);
  await request(pathTo, { ...convert, generation: 0, over: true }, 409);
  await request(pathTo + "/delete", {}, 409);
  await request(pathTo + "/archive", { generation: 1, archived: true }, 409);
  const fourth = saved.versions.find((v) => v.v === 4);
  const using = await request(pathTo + "/use", { version: fourth.id, generation: 1 });
  assert.equal(using.pipeline.generation, 2);
  await request(pathTo + "/use", { version: timed.live, generation: 2 });
  await request(pathTo, { ...convert, generation: 1 }, 409);
  assert.deepEqual(await on(), ["desk v5 0 7 * * *", "laptop v5 0 7 * * *"]);
  console.log("PASS  adoption preserves origin, version ids and per-checkout clocks, including across stale and older writers");

  const temporary = (await request("/api/pipelines", { flows: true, adopt: true, workspace: repo.id, draft: { ...convert.draft, name: "Archive example" } })).pipeline;
  const target = "/api/pipelines/" + temporary.id;
  const archived = (await request(target + "/archive", { archived: true, generation: 1 })).pipeline;
  assert.equal(archived.archived, true);
  assert.ok(!(await list()).pipelines.some((x) => x.id === temporary.id));
  await send(mine, { action: "run", ...atWork(archived, mine) }, 409);
  const restored = (await request(target + "/archive", { archived: false, generation: archived.generation })).pipeline;
  assert.deepEqual([restored.on, restored.live, restored.versions], [[], temporary.live, 1]);
  await request(target + "/archive", { archived: true, generation: restored.generation });
  console.log("PASS  archive preserves the definition and restore leaves every schedule off");

  // ---------- deleting ----------
  // The first workspace goes, and the next has the pipelines from then on. The desk is still where one is on.
  await request(`/api/workspaces/${repo.id}/delete`, {});
  assert.deepEqual([(await list()).pipelines.map((x) => [x.name, x.workspace]), await on()], [[["By hand", folder.id], ["Daily digest", folder.id]], ["desk v5 0 7 * * *", "laptop v5 0 7 * * *"]]);
  assert.deepEqual((await spots(folder.id)).map((c) => c.machine).sort(), ["desk", "laptop"]);
  // So are the runs, which were all started from the one that's gone.
  for (const at of [mine, theirs]) {
    const [ran, ...others] = await runs(at, folder.id);
    assert.deepEqual([ran.input, others], [`On ${at.machine}`, []]);
    const { run } = await request(`/api/workspaces/${folder.id}/pipelines?machine=${at.machine}&folder=${at.folder}&view=run&id=${ran.id}`);
    assert.deepEqual([run.input, run.pipeline, run.v], [ran.input, p.id, 4]);
  }
  const signedOn = (name: string) => sql(path.join(BASE, name, "storage.db")).prepare("select pipeline, workspace from pipeline_schedules").all().map((r) => [r.pipeline, r.workspace]);
  assert.deepEqual(["desk", "laptop"].map(signedOn), [[[p.id, repo.id]], [[p.id, repo.id]]]);
  // Then that one, and no machine starts any more, though each was turned on in the workspace that's long gone.
  await request(`/api/pipelines/${hand.id}/delete`, {});
  assert.deepEqual((await list()).pipelines.map((x) => x.id), [p.id]);
  await request(`/api/workspaces/${named.id}/delete`, {});
  assert.equal((await list()).pipelines.length, 1);
  // The laptop is off by then, and hears of that as it's back.
  laptop.kill();
  await until(async () => (await spots(folder.id)).some((c) => c.machine === "laptop" && !c.online), "The laptop never went off");
  await request(`/api/workspaces/${folder.id}/delete`, {});
  assert.deepEqual((await list()).pipelines, []);
  await request(`/api/pipelines/${p.id}`, undefined, 404);
  await until(() => !signedOn("desk").length, "A deleted pipeline's schedule is still on");
  assert.equal(signedOn("laptop").length, 1);
  laptop = spawnAgentbook({ env: lapEnv, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(() => !signedOn("laptop").length, "A deleted pipeline's schedule is still on where its machine was off");
  for (const at of [mine, theirs]) {
    const link = `/api/pipeline-runs?history=1&machine=${at.machine}`;
    const { runs, unread } = await request(link);
    assert.deepEqual(unread, []);
    assert.deepEqual(runs.map((r) => [r.pipeline, r.input, r.v]), [[p.id, `On ${at.machine}`, 4]]);
    const kept = await request(link + "&id=" + runs[0].id);
    assert.equal(kept.run.input, runs[0].input);
  }
  console.log("PASS  Machine history, including run evidence, survives removing the last workspace and reconnecting.");
  console.log("PASS  a workspace's pipelines stay with another of the same repository, and are gone from every machine with the last");
} finally {
  desk.kill();
  laptop?.kill();
}
