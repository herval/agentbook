#!/usr/bin/env node
// The model and effort an agent picks for one its ping brings in (ab_ping's `model` and `effort`): checked against what
// that agent's machine lists, by id or name, or the newest that matches part of one; one it doesn't have starts nothing
// and lists the ones it has; what it started on, asked for or its default, is in the answer; and a ping that asks a
// guest there already for another switches it from its next turn, but not the thread they're in. An agent brings in
// another of itself only on a model it doesn't run on.
// Claude and Codex are stand-ins.
// Run: node test/ping-models.ts

import "./harness-home.ts";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listedModel, type AgentModels } from "../plugin/shared/api.ts";
import ping from "../plugin/cli/tools/ping.ts";
import { pickRun } from "../server/core/models.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${typeof extra === "string" ? extra : JSON.stringify(extra)}]` : ""}`);
  if (!cond) failures++;
};

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ping-models-"));
const PORT = testPort(6930);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const project = path.join(HOME, "project");
for (const d of [FAKE, project, path.join(HOME, "cli"), path.join(HOME, "claude")]) fs.mkdirSync(d);
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));

const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  AGENTBOOK_CODEX_SOCK: SOCK,
  AGENTBOOK_CODEX_SYNC_MS: "300",
  AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"),
  FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl"),
  AGENTBOOK_RUNTIME_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_CODEX", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR"]) delete env[k];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ms = 10000): Promise<T> {
  for (const end = Date.now() + ms; ; await sleep(100)) {
    const r = await fn();
    if (r || Date.now() > end) return r;
  }
}
let cookie = "";
async function request(p: string, body?: object): Promise<Json> {
  const r = await fetch(URL + p, { method: body ? "POST" : "GET", headers: { cookie, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, ...((await r.json()) as Json) };
}
const lines = (file: string): Json[] => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const starts = () => lines(LOG).filter((c) => c.method === "thread/start");
const claudes = () => lines(path.join(FAKE, "calls.jsonl")).filter((c) => (c.args || []).some((a: string) => String(a).includes("Peer message from")));

// What a thread ran on, as its agent's list has it.
{
  const list = [{ id: "opus" }, { id: "gpt-6-luna" }];
  check(listedModel(list, "claude-opus-5-5") === "opus" && listedModel(list, "gpt-6-luna") === "gpt-6-luna" && listedModel(list, "gpt-9") === "" && listedModel(null, "opus") === "", "a model a thread ran on is its agent's list's, or none");
}

// A part of a name is the newest model with those words, by its version and not by where its agent lists it.
{
  const m = (ids: string[], def = ids[0]): AgentModels => ({ list: ids.map((id) => ({ id, name: id, efforts: ["low", "high"], effort: "low" })), default: def, efforts: [], effort: null }) as AgentModels;
  const pick = (ids: string[], model: string, on = "") => pickRun(m(ids), "Codex", { model }, { model: on }, !!on).pick?.model || "";
  const codex = ["gpt-6-astra", "gpt-6.2-astra", "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.10-luna", "gpt-6.9-luna"];
  check(pick(codex, "astra") === "gpt-6.3-astra" && pick(codex, "Luna") === "gpt-6.10-luna", "part of a name is the newest that matches, 6.10 after 6.9", [pick(codex, "astra"), pick(codex, "Luna")]);
  check(pick(codex, "gpt-6-astra") === "gpt-6-astra" && pick(codex, "GPT6.2 Astra") === "gpt-6.2-astra" && pick(codex, "astra 6.2") === "gpt-6.2-astra", "a version said is that one, not the newest");
  check(!pick(codex, "gpt 9 astra") && !pick(codex, "ast") && !pick(codex, "-") && !pick(["opus", "sonnet"], "opus 5.5"), "one with a word no model has is none of them");
  check(pick(["claude-sonnet-4-20250514", "claude-sonnet-4-5-20250929", "claude-sonnet-5-fast", "claude-sonnet-5"], "sonnet") === "claude-sonnet-5", "a date isn't a version, and the plain one goes before its variant");
  check(pick(codex, "astra", "gpt-6-astra") === "gpt-6.3-astra" && pick(codex, "gpt-6-astra", "gpt-6.3-astra") === "gpt-6-astra", "one on an older of them goes to the newest, unless its version is said");
}

// The tool sends what its agent picked, and its agent reads the answer.
{
  let sent: Json = {};
  const call = async (_m: string, _r: string, body: Json) => ((sent = body), { text: "It runs on Sonnet at low effort." });
  const said = await ping.run({ to: "Claude", text: "hi", model: "sonnet", effort: "low" }, { call, who: {} } as unknown as Parameters<typeof ping.run>[1]);
  check(sent.model === "sonnet" && sent.effort === "low" && JSON.stringify(said).includes("runs on Sonnet"), "ab_ping sends the model and effort, and says what the answer says", { sent, said });
  const asks = async () => ({ asked: { question: "q-1", title: "Message Claude ibis?" } });
  const waits = JSON.stringify(await ping.run({ to: "ibis", text: "hi" }, { call: asks, who: {} } as unknown as Parameters<typeof ping.run>[1]));
  check(/Not sent yet/.test(waits) && /Message Claude ibis\?/.test(waits) && /same to and text/.test(waits), "a ping its person has to allow says so, and how to send it once they do", waits);
}

const codex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore" });
await until(() => fs.existsSync(SOCK));
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok);
  const login = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  cookie = (login.headers.get("set-cookie") || "").split(";")[0];

  // A thread of Claude's, in which the person asks for help, for each case: one guest per thread.
  const thread = async (n: string, asked = "Get a second opinion on the schema", agent = "Claude") => {
    await request("/api/hello", { proc: `p-${n}`, label: n, agent, session_id: `sess-${n}`, cwd: project });
    await request(`/api/sessions/sess-${n}/messages`, { text: asked });
    return {
      ping: (body: object) => request(`/api/procs/p-${n}/thread/ping`, body),
      guests: async () => ((await request(`/api/sessions/sess-${n}`)).guests || []) as Json[],
      hops: async () => ((await request(`/api/sessions/sess-${n}`)).messages || []).filter((m: Json) => m.via === "ping").length as number,
    };
  };
  // Codex's models reach the server with what its machine says of it.
  const models = (await until(async () => {
    const m = (await stateOf(request)).agents?.find((a: Json) => a.id === "codex")?.models as AgentModels | undefined;
    return m?.list?.length ? m : null;
  })) as AgentModels | null;
  check(models?.list?.map((m) => m.id).join() === "gpt-6.1-sol,gpt-6-luna", "the server has the models Codex lists", models);

  // ---------- one that doesn't exist ----------
  const wren = await thread("wren");
  const made = await wren.ping({ to: "Codex", text: "look at the schema", model: "gpt-9-made-up" });
  check(made.status === 400 && /has no model "gpt-9-made-up", so nothing was started/.test(made.error) && /gpt-6\.1-sol/.test(made.error) && /gpt-6-luna/.test(made.error), "a model Codex doesn't have is refused, with the ones it has", made);
  check(/gpt-6\.1-sol \(its default\)/.test(made.error), "and which is its default", made.error);
  const hidden = await wren.ping({ to: "Codex", text: "look at the schema", model: "gpt-old" });
  check(hidden.status === 400, "nor one it no longer lists", hidden);
  const deep = await wren.ping({ to: "Codex", text: "look at the schema", model: "gpt-6-luna", effort: "xhigh" });
  check(deep.status === 400 && /GPT-6-Luna has no effort "xhigh"/.test(deep.error) && /minimal, low, medium, high/.test(deep.error), "an effort that model doesn't take is refused, with the ones it takes", deep);
  check(!starts().length && !(await wren.guests()).length, "and nothing started, nor joined");

  // ---------- one that does ----------
  const luna = await wren.ping({ to: "Codex", text: "look at the schema", model: "GPT 6 Luna", effort: "High" });
  check(luna.status === 200 && luna.hop === 1 && luna.model === "gpt-6-luna" && luna.effort === "high", "one by its name, in any case, brings it in, the refused pings not counted", luna);
  check(/It runs on GPT-6-Luna at high effort\./.test(luna.text), "the answer says what it runs on", luna.text);
  const s1 = starts().at(-1);
  const t1 = lines(LOG).findLast((c) => c.method === "turn/start");
  check(starts().length === 1 && s1?.params.model === "gpt-6-luna" && t1?.params.effort === "high", "Codex was started on that model, and its turn on that effort", { s1: s1?.params, t1: t1?.params });

  // ---------- there already ----------
  const gone = await until(async () => (await wren.guests()).length === 1);
  check(gone, "it's the thread's guest");
  const guest = () => wren.guests().then((g) => g[0]?.id as string);
  const turns = () => lines(LOG).filter((c) => c.method === "turn/start");
  const codexTurn = async (text: string) => (await until(() => turns().find((c) => JSON.stringify(c.params.input).includes(text))))?.params;
  // What a guest is told as it joins has "ask" in it, on which the stand-in asks a question: it's in the middle of that
  // turn until the question is answered.
  const asking = (id: string) => until(async () => (await stateOf(request)).questions?.find((q: Json) => /Which color/.test(JSON.stringify(q)) && JSON.stringify(q).includes(id)));
  const answer = (q: Json | undefined) => request(`/api/questions/${encodeURIComponent(q?.id)}/answer`, { value: "Blue" });
  const asked = await asking(await guest());
  check(asked, "it's in the middle of a turn");
  const nope = await wren.ping({ to: "Codex", text: "never sent", model: "gpt-9-made-up" });
  check(nope.status === 400 && /has no model "gpt-9-made-up", so nothing was sent/.test(nope.error), "one that asks it for a model there isn't is refused", nope);
  const other = await wren.ping({ to: "Codex", text: "now on the other", model: "sol" });
  check(other.status === 200 && other.hop === 2 && !other.guest && /queued for after its current turn/.test(other.text) && /It ran on GPT-6-Luna at high effort, and is switched to GPT-6\.1-Sol at high effort from its next turn\./.test(other.text), "one that asks it for another model, by part of its name, switches it, and says from what to what", other);
  check(turns().length === 1, "not in the turn it's on");
  await answer(asked);
  const moved = await codexTurn("now on the other");
  check(moved?.model === "gpt-6.1-sol", "which its next one runs on", moved);
  const same = await wren.ping({ to: "Codex", text: "one more look", model: "gpt-6.1-sol", effort: "high" });
  check(same.status === 200 && same.hop === 3 && /It runs on GPT-6\.1-Sol at high effort already\./.test(same.text), "one that asks for what it runs on reaches it, and says so", same);
  const stays = await codexTurn("one more look");
  check(stays && !stays.model && !stays.effort, "switching nothing", stays);
  const less = await wren.ping({ to: "Codex", text: "and faster", effort: "low" });
  check(less.status === 200 && less.model === "gpt-6.1-sol" && less.effort === "low" && (await codexTurn("and faster"))?.effort === "low", "and one that asks for another effort, on the model it has", less);
  await wren.ping({ to: "Codex", text: "deepest now", effort: "xhigh" });
  await codexTurn("deepest now");
  const back = await wren.ping({ to: "Codex", text: "back on luna", model: "gpt-6-luna" });
  const lunaTurn = await codexTurn("back on luna");
  check(back.status === 200 && back.effort === "low" && lunaTurn?.model === "gpt-6-luna" && lunaTurn?.effort === "low", "an effort the new model doesn't take goes to that model's default", { back, lunaTurn });
  check(starts().length === 1 && !turns().some((c) => JSON.stringify(c.params.input).includes("never sent")), "none of them starting another, and the refused one never sent");
  const full = await wren.ping({ to: "Codex", text: "one too many", model: "sol" });
  const after = (await request(`/api/sessions/${encodeURIComponent(await guest())}`)) as Json;
  check(full.status === 429 && after.id === (await guest()) && !after.model_pick, "one over the limit switches nothing", { full, pick: after.model_pick });

  // ---------- nothing picked: its default, as Codex says it ----------
  // Its list calls GPT-6.1-Sol the default, but it starts on its config's GPT-6-Astra: the answer has what it started on.
  const heron = await thread("heron");
  const plain = await heron.ping({ to: "Codex", text: "look at the schema" });
  check(plain.status === 200 && plain.model === "gpt-6-astra" && /It runs on gpt-6-astra at medium effort, its default\./.test(plain.text), "with none picked, it says the default Codex really started on", plain);
  check(starts().length === 2 && !starts().at(-1)?.params.model, "and picks nothing for it", starts().at(-1)?.params);
  const ibis = await thread("ibis");
  const only = await ibis.ping({ to: "Codex", text: "look at the schema", effort: "low" });
  check(only.status === 200 && only.effort === "low" && lines(LOG).findLast((c) => c.method === "turn/start")?.params.effort === "low", "an effort alone goes on its default model", only);

  // ---------- Claude, and a preset ----------
  const plover = await thread("plover", "Ask Claude what it thinks", "Claude Two");
  const bad = await plover.ping({ to: "Claude", text: "what do you think?", model: "gpt-6-luna" });
  check(bad.status === 400 && /fable, opus, sonnet, haiku/.test(bad.error) && !claudes().length, "a model of another agent's is refused", bad);
  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-plover");
  const sonnet = await plover.ping({ to: "Claude", text: "what do you think?", model: "sonnet", effort: "low" });
  const args = claudes().at(-1)?.args || [];
  check(sonnet.status === 200 && /It runs on Sonnet at low effort\./.test(sonnet.text) && args[args.indexOf("--model") + 1] === "sonnet" && args[args.indexOf("--effort") + 1] === "low", "Claude is started on the model and effort picked", { sonnet, args });

  // Its subthread, in the middle of its first turn: once that ends, it wakes on the model the next ping asked for.
  const lid = claudes().at(-1)?.env?.AGENTBOOK_LAUNCH_ID;
  const hook = (event: string, input: object = {}, launch = lid) => spawnSync(process.execPath, [path.join(TEST, "..", "plugin", "hooks", "hook.ts"), event], { input: JSON.stringify({ session_id: "guest-plover", cwd: project, ...input }), env: { ...env, AGENTBOOK_URL: URL, AGENTBOOK_PID: "910077", AGENTBOOK_LABEL: "guest", ...(launch ? { AGENTBOOK_LAUNCH_ID: launch } : {}) }, encoding: "utf8", timeout: 15000 });
  hook("SessionStart", { source: "startup" });
  hook("UserPromptSubmit", { prompt: "what do you think?" });
  const its = async () => (await request("/api/sessions/guest-plover")) as Json;
  await until(async () => (await its()).rt?.kind === "background" && (await plover.guests())[0]?.id === "guest-plover");
  const opus = await plover.ping({ to: "guest-plover", text: "think harder", model: "opus" });
  check(opus.status === 200 && /It ran on Sonnet at low effort, and is switched to Opus at low effort from its next turn\./.test(opus.text) && (await its()).model_pick === "opus", "a Claude subthread is switched as well", { opus, pick: (await its()).model_pick });
  hook("Stop", { stop_hook_active: false });
  const woke = await until(() => lines(path.join(FAKE, "calls.jsonl")).find((c) => c.args?.includes("--resume") && c.args.includes("guest-plover") && /think harder/.test(c.args[0])));
  const saved = path.join(HOME, "claude", "jobs", "guest-pl", "state.json");
  const flags: string[] = fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved, "utf8")).respawnFlags || [] : [];
  check(woke && flags[flags.lastIndexOf("--model") + 1] === "opus" && (await until(async () => !(await its()).model_pick)), "and wakes on that one, with the ping, once its turn ends", { woke: woke?.args, flags });

  // ---------- a thread that joined, and the one they're in ----------
  const host = await thread("dotterel");
  const pick = async (id: string) => (await request(`/api/sessions/${encodeURIComponent(id)}`)).model_pick || "";
  await request("/api/launch", { prompt: "Build the endpoint", root: project, agent: "codex", model: "gpt-6-luna", effort: "low" });
  const running = await until(async () => (await stateOf(request)).sessions.find((x: Json) => x.agent === "codex" && /Build the endpoint/.test(JSON.stringify(x)))?.id as string);
  await until(async () => ((await request(`/api/sessions/${encodeURIComponent(running)}`)).messages || []).some((m: Json) => m.text === "Done: Build the endpoint"));
  const joined = await request("/api/sessions/sess-dotterel/guests", { thread: running, text: "what does it answer?" });
  const busy = await asking(running);
  const theirs = await host.ping({ to: running, text: "now deeper", model: "sol", effort: "high" });
  await answer(busy);
  const deeper = await codexTurn("now deeper");
  check(joined.status === 200 && !joined.lid && theirs.status === 200 && /It ran on GPT-6-Luna at low effort, and is switched to GPT-6\.1-Sol at high effort/.test(theirs.text), "a thread of its person's that joined is switched as well", { joined, theirs });
  check(deeper?.model === "gpt-6.1-sol" && deeper?.effort === "high" && deeper?.threadId === running, "and runs that ping on what was asked for", deeper);
  const api = await thread("godwit", "Build the page");
  await request("/api/sessions/sess-dotterel/guests", { thread: "sess-godwit", text: "@godwit what does it show?" });
  const typed = await host.ping({ to: "godwit", text: "and on haiku?", model: "haiku" });
  check(typed.status === 409 && /Couldn't switch .*godwit, so nothing was sent: .*terminal/.test(typed.error) && !(await pick("sess-godwit")), "one open in a terminal can't be: the ping isn't sent, and says why", typed);
  const up = await api.ping({ to: "dotterel", text: "you too", model: "haiku" });
  check(up.status === 409 && /isn't a guest in this thread/.test(up.error) && /nothing was sent/.test(up.error) && !(await pick("sess-dotterel")), "nor does a guest switch the thread it's in", up);
  check((await host.ping({ to: "godwit", text: "just this" })).status === 200, "a ping without a model reaches it");

  // ---------- another of itself, on another model ----------
  const before = claudes().length;
  const kite = await thread("kite", "Have Claude on Sonnet check the schema");
  // It runs on Opus, as its transcript has it: by its whole id, where its agent's list has "opus".
  const transcript = path.join(HOME, "kite.jsonl");
  fs.writeFileSync(transcript, JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { model: "claude-opus-5-6", content: [{ type: "text", text: "On it." }], usage: { input_tokens: 10, output_tokens: 1 } } }) + "\n");
  await request("/api/hello", { proc: "p-kite", label: "kite", agent: "Claude", session_id: "sess-kite", cwd: project, transcript });
  const kites = await until(async () => (await request("/api/sessions/sess-kite")).model === "claude-opus-5-6");
  check(kites, "a Claude thread's model is what its transcript says", (await request("/api/sessions/sess-kite")).model);
  const alone = await kite.ping({ to: "Claude", text: "check the schema" });
  check(alone.status === 409 && /is you: .*, on Opus\./.test(alone.error) && /only on another model/.test(alone.error), "without a model, its own agent is itself, and nothing starts", alone);
  const again = await kite.ping({ to: "Claude", text: "check the schema", model: "Opus", effort: "low" });
  check(again.status === 409 && /is you/.test(again.error), "nor on the model it runs on, whatever the effort", again);
  const none = await kite.ping({ to: "Claude", text: "check the schema", model: "gpt-6-luna" });
  check(none.status === 400 && /has no model "gpt-6-luna", so nothing was started/.test(none.error), "nor on one it doesn't have", none);
  check(claudes().length === before && !(await kite.guests()).length, "none of them starting anything", claudes().length - before);
  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-kite");
  const twin = await kite.ping({ to: "Claude", text: "is the index on the right column?", model: "sonnet" });
  const ran = claudes().at(-1)?.args || [];
  check(twin.status === 200 && twin.hop === 1 && twin.model === "sonnet" && /another Claude into this thread, beside you/.test(twin.text) && /It runs on Sonnet/.test(twin.text) && claudes().length === before + 1 && ran[ran.indexOf("--model") + 1] === "sonnet", "on another it's a second Claude, on that model", { twin, ran });
  const told = JSON.stringify(ran);
  check(/You're another Claude, on another model than Claude kite\./.test(told) && /was to Claude kite, who's on it: don't do it too/.test(told) && /is the index on the right column\?/.test(told), "told that what the person asked is the first one's, and only the ping its own", told);
  hook("SessionStart", { session_id: "guest-kite", source: "startup" }, claudes().at(-1)?.env?.AGENTBOOK_LAUNCH_ID);
  check(await until(async () => (await kite.guests())[0]?.id === "guest-kite"), "and it's the thread's guest", await kite.guests());
  const twice = await kite.ping({ to: "Claude", text: "and the foreign key?" });
  check(twice.status === 200 && twice.hop === 2 && !twice.guest && claudes().length === before + 1, "pinged by its agent's name from then on, it's that one, not a third", twice);

  await request("/api/me/presets", { save: { bird: "skua", agent: "codex", model: "gpt-6.1-sol", effort: "xhigh", mode: "auto", ws: "", branch: "", where: "", vis: "private" } });
  const kept = await (await thread("osprey", "Get a review from @skua")).ping({ to: "skua", text: "please review" });
  check(kept.status === 200 && kept.model === "gpt-6.1-sol" && kept.effort === "xhigh" && /It runs on GPT-6\.1-Sol at xhigh effort\./.test(kept.text), "a preset starts on its own, and the answer says so", kept);
  const over = await (await thread("petrel", "Get a review from @skua, on Luna")).ping({ to: "skua", text: "please review", model: "gpt-6-luna" });
  const turn = lines(LOG).findLast((c) => c.method === "turn/start");
  check(over.status === 200 && over.model === "gpt-6-luna" && over.effort === "medium" && starts().at(-1)?.params.model === "gpt-6-luna" && !turn?.params.effort, "a model picked goes over the preset's, whose effort that model doesn't take is left out", { over, turn: turn?.params });
  const named = await (await thread("dunlin", "Get a review from @skua")).ping({ to: "skua", text: "please review", model: "nope" });
  check(named.status === 400 && /has no model "nope"/.test(named.error), "and one it doesn't have is refused there too", named);
} finally {
  server.kill("SIGTERM");
  codex.kill();
  await sleep(300);
}
if (failures) {
  console.error(`\n${failures} failed (${HOME})`);
  process.exit(1);
}
fs.rmSync(HOME, { recursive: true, force: true });
console.log("\nall passed");
process.exit(0);
