#!/usr/bin/env node
// The composer's presets (plugin/shared/presets.ts): kept with your account (/api/me/presets, and /api/auth/me says
// them), one the same as another kept once, each under a bird, or the name you give it; and a thread started from one
// named its name and the next number ("gannet 1", "gannet 2"), while one started without keeps a bird of its own. And
// named with an @: what the agent that reads it is told, which can bring one in (ab_ping), and in a thread of your own.
// Claude is a stand-in.
// Run: node test/presets.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BIRDS } from "../plugin/shared/ids.ts";
import { placeRequest, presetBird, presetHomeIn, presetName, presetNameFrom, samePreset } from "../plugin/shared/presets.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

// ---------- names ----------
check(presetName("gannet", []) === "gannet 1", "a preset's first thread is its bird and 1");
check(presetName("gannet", ["gannet 1", "gannet 4", "falcon 9", "gannet", "heron 2"]) === "gannet 5", "the next is past the highest number its bird has had, whatever other birds have");
check(presetName("GPT 6", ["GPT 6 2", "gpt 6 3", "GPT 9"]) === "GPT 6 4" && presetName("GPT", ["GPT 6 2"]) === "GPT 1", "one with spaces and numbers in its name counts its own threads only, in any case");
check(presetNameFrom("  Code   reviewer ") === "Code reviewer" && presetNameFrom("Revisão 5.5") === "Revisão 5.5" && presetNameFrom("x") === "x", "a preset's name is letters, numbers, spaces, dots and dashes, trimmed");
const badNames = ["", " ", "a/b", "agent:x", "@me", "~you", "two\nlines", "-x", "x.", "constructor", "x".repeat(33), null, 3, {}].filter((v) => presetNameFrom(v) !== null);
check(!badNames.length, `and nothing an @ or a sentence couldn't hold (${JSON.stringify(badNames)})`);
const bird = presetBird([{ bird: "gannet" }], ["falcon 2", "heron"], BIRDS.indexOf("gannet"));
check(!["gannet", "falcon", "heron"].includes(bird) && BIRDS.includes(bird), "a new preset's bird is one no preset and no open thread has");
check(samePreset({ agent: "claude", model: "", ws: "w1" }, { agent: "claude", ws: "w1" }) && !samePreset({ agent: "claude", mode: "full" }, { agent: "claude" }), "two presets with the same settings are the same, whatever their birds");

// ---------- where one works ----------
const places = [{ id: "w1", repo: "acme/app", checkouts: [{ machine: "brick", root: "/dev/app" }] }, { id: "w2", repo: null, checkouts: [{ machine: "brick", root: "/dev/notes" }] }];
const placed = (p: { ws?: string; branch?: string }, machine = "brick") => JSON.stringify(placeRequest(presetHomeIn(p, places, machine)));
check(placed({ ws: "w1", branch: "tree" }) === '{"root":"/dev/app","worktree":true}' && placed({ ws: "w1", branch: "in:main" }) === '{"root":"/dev/app","worktree":true,"branch":"main"}', `a preset works in its workspace's checkout on its agent's machine, on the branch it keeps (${placed({ ws: "w1", branch: "tree" })} ${placed({ ws: "w1", branch: "in:main" })})`);
check(placed({ ws: "w1", branch: "tree" }, "kiln") === '{"clone":"acme/app"}' && placed({ ws: "w2" }, "kiln") === "{}" && placed({}) === "{}" && placed({ ws: "gone" }) === "{}", "in a clone where that machine has none, and nowhere of its own with no repo, no workspace or one that's gone");

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-presets-"));
const PORT = testPort(5590, 45);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(HOME, "cli"));
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
let COOKIE = "";
const call = (p: string, opts: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
const get = async (p: string): Promise<Json> => (await call(p)).json();
const post = async (p: string, body?: unknown): Promise<Json> => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};
const state = () => stateOf(get);
// A session Claude Code started for a launch says hello, with no name given (AGENTBOOK_LABEL unset), as one agentbook
// starts does.
const hook = (event: string, input: Record<string, unknown>, pid: number, more: Record<string, string> = {}) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: project, ...input }), env: { ...env, AGENTBOOK_PID: String(pid), ...more }, encoding: "utf8", timeout: 15000 });
const start = async (sid: string, pid: number, body: Record<string, unknown>) => {
  fs.writeFileSync(path.join(FAKE, "next.txt"), sid);
  const r = await post("/api/launch", { root: project, agent: "claude", ...body });
  await until(async () => (await state()).launches?.find((l) => l.id === r.lid && l.session));
  hook("SessionStart", { session_id: sid, source: "startup" }, pid, { AGENTBOOK_LAUNCH_ID: r.lid });
  return (await until(async () => (await state()).sessions.find((s) => s.id === sid)))?.label as string | undefined;
};

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  // Under a loaded machine (the suite runs four at a time) the server can take a while to come up.
  if (!(await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 45000))) throw new Error("the server didn't come up");
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- kept with the account ----------
  check(JSON.stringify((await get("/api/auth/me")).presets) === JSON.stringify({ list: [], used: {} }), "you start with no presets");
  const gannet = { bird: "gannet", agent: "claude", model: "opus", effort: "high", mode: "auto", ws: "w-platform", branch: "tree", where: "", vis: "private" };
  const saved = await post("/api/me/presets", { save: gannet });
  check(saved.status === 200 && saved.saved === "gannet" && saved.presets.list.length === 1 && saved.presets.list[0].mode === "auto" && !!saved.presets.used.gannet, "a preset saved is kept, under its bird, used now");
  const again = await post("/api/me/presets", { save: { ...gannet, bird: "skua" } });
  check(again.saved === "gannet" && again.presets.list.length === 1, "one the same as it is kept once, under the bird it had");
  await post("/api/me/presets", { save: { ...gannet, bird: "falcon", effort: "max" } });
  check((await get("/api/auth/me")).presets.list.map((p: Json) => p.bird).join() === "gannet,falcon", "and one that differs is another, which /api/auth/me says");
  check((await post("/api/me/presets", { save: { ...gannet, bird: "not/a:name", effort: "low" } })).status === 400, "a name a preset can't have is refused");
  check((await post("/api/me/presets", { save: { bird: "kite" } })).status === 400, "and one with no agent");
  const used = await post("/api/me/presets", { used: "agent:pato" });
  check(!!used.presets.used["agent:pato"], "a thread started from an agent that starts the same way every time is noted, by the agent");
  const removed = await post("/api/me/presets", { remove: "falcon" });
  check(removed.presets.list.map((p: Json) => p.bird).join() === "gannet" && !removed.presets.used.falcon, "a preset removed goes, and when it was used with it");

  // ---------- another name ----------
  await post("/api/me/presets", { save: { ...gannet, bird: "heron", effort: "low" } });
  const when = (await get("/api/auth/me")).presets.used.heron;
  const renamed = await post("/api/me/presets", { rename: "heron", to: " Code  reviewer " });
  const reviewer = renamed.presets?.list.find((p: Json) => p.bird === "Code reviewer");
  check(renamed.status === 200 && renamed.presets.list.length === 2 && reviewer?.effort === "low" && !!when && renamed.presets.used["Code reviewer"] === when && !renamed.presets.used.heron, "a preset renamed keeps its settings and when it was last used");
  const cased = await post("/api/me/presets", { rename: "Code reviewer", to: "code reviewer" });
  check(cased.presets?.list.some((p: Json) => p.bird === "code reviewer"), "its letters' case can change");
  await post("/api/me/presets", { rename: "code reviewer", to: "Code reviewer" });
  const refused = [
    await post("/api/me/presets", { rename: "Code reviewer", to: "GANNET" }),
    await post("/api/me/presets", { rename: "Code reviewer", to: "a/b" }),
    await post("/api/me/presets", { rename: "Code reviewer" }),
    await post("/api/me/presets", { rename: "heron", to: "Other" }),
  ];
  check(refused.map((r) => r.status).join() === "409,400,400,404" && (await get("/api/auth/me")).presets.list.map((p: Json) => p.bird).join() === "gannet,Code reviewer", `another preset's name, one that isn't a name, none, and a preset that isn't there are refused (${refused.map((r) => `${r.status} ${r.error}`).join("; ")})`);

  // ---------- its threads' names ----------
  const first = await start("sess-g1", 930001, { prompt: "Tidy the logs", bird: "gannet" });
  check(first === "gannet 1", `a thread started from gannet is named gannet 1 (${first})`);
  const second = await start("sess-g2", 930002, { prompt: "Bump the deps", bird: "gannet" });
  check(second === "gannet 2", `the next one gannet 2 (${second})`);
  const named = await start("sess-r1", 930006, { prompt: "Review the diff", bird: "Code reviewer" });
  const named2 = await start("sess-r2", 930007, { prompt: "Review it again", bird: "Code reviewer" });
  check(named === "Code reviewer 1" && named2 === "Code reviewer 2", `threads started from a renamed one take its new name (${named}, ${named2})`);
  const agents = await post("/api/me/presets", { rename: "Code reviewer", to: "claude" });
  check(agents.status === 409 && /Claude/.test(agents.error), `an agent's name is refused, as an @ would mean either (${agents.status} ${agents.error})`);
  const plain = await start("sess-p", 930003, { prompt: "Read the README" });
  check(!!plain && !/^gannet/.test(plain) && BIRDS.includes(plain.split(" ")[0]), `one started without a preset gets a bird of its own (${plain})`);
  const odd = await start("sess-o", 930004, { prompt: "Odd one", bird: "dra/gon" });
  check(!!odd && !/^dra/.test(odd), "a name that isn't one isn't passed on");

  // ---------- brought into a thread from a reply's @ ----------
  // A preset named in a thread's box: a guest with its model, effort and mode, its name its bird and a number.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-gu");
  const brought = await post("/api/sessions/sess-p/guests", { agent: "claude", text: "Check the logs too", model: "sonnet", effort: "high", mode: "plan", bird: "puffin" });
  check(brought.status === 200 && !!brought.lid, `a preset brought into a thread starts (${brought.status} ${brought.error || ""})`);
  const gl = (await until(async () => (await state()).launches?.find((l) => l.id === brought.lid && l.session))) as Json | undefined;
  check(gl?.model === "sonnet" && gl?.effort === "high" && gl?.mode === "plan", `with the preset's model, effort and mode (${gl?.model} ${gl?.effort} ${gl?.mode})`);
  hook("SessionStart", { session_id: "sess-gu", source: "startup" }, 930005, { AGENTBOOK_LAUNCH_ID: String(brought.lid) });
  const guest = (await until(async () => (await state()).sessions.find((s) => s.id === "sess-gu")))?.label;
  check(guest === "puffin 1", `and named after its bird (${guest})`);
  check(gl?.root === project, `one whose preset keeps no workspace works where any agent brought in does: the thread's folder here (${gl?.root})`);
  check((await post("/api/sessions/sess-p/guests", { agent: "claude", text: "Again", model: "not a model!" })).status === 400, "a model that isn't one is refused");
  // One whose preset keeps a workspace works in that workspace's folder (the page sends it, as /api/launch takes it),
  // not the thread's.
  const lib = path.join(HOME, "dev", "lib");
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-gw");
  const homed = await post("/api/sessions/sess-p/guests", { agent: "claude", text: "Look at the lib", bird: "gannet", mode: "auto", root: lib });
  const hl = (await until(async () => (await state()).launches?.find((l) => l.id === homed.lid && l.session))) as Json | undefined;
  check(homed.status === 200 && hl?.root === lib, `a preset with a workspace brought into a thread works in its workspace's folder, not the thread's (${homed.status} ${hl?.root})`);

  // ---------- named further on in a message ----------
  // It brings nothing in: the thread's agent is told what it is, and its ab_ping brings it in, as the preset has it.
  const ws = (await post("/api/workspaces", { folder: { path: lib } })).id;
  await post("/api/me/presets", { save: { bird: "Lib reader", agent: "claude", model: "sonnet", effort: "low", mode: "plan", ws, branch: "", where: "", vis: "private" } });
  await post("/api/me/presets", { save: { bird: "skua", agent: "claude", model: "opus", effort: "high", mode: "full", ws: "", branch: "", where: "", vis: "private" } });
  await post("/api/hello", { proc: "p-host", label: "swallow", agent: "Claude", session_id: "sess-host", cwd: project });
  const host = (p: string, body?: unknown) => (body ? post(`/api/procs/p-host${p}`, body) : get(`/api/procs/p-host${p}`));
  const guests = async () => (await get("/api/sessions/sess-host")).guests || [];
  const told = async (text: string) => {
    await post("/api/sessions/sess-host/messages", { text });
    return ((await host("/events?ack=1")).events || []).map((e: Json) => e.event.text || "").join("\n") as string;
  };
  const early = await host("/thread/ping", { to: "Lib reader", text: "hi" });
  check(early.status === 404 && !(await guests()).length, `a preset nobody named here can't be pinged in (${early.status} ${early.error})`);
  const note = await told("Ask @lib reader what the parser does, then fix the callers");
  check(/their preset "Lib reader", which starts Claude on /.test(note) && /in their workspace lib, on sonnet low/.test(note) && /ab_ping\(\{ to: "Lib reader"/.test(note), `the agent is told what the preset it names starts, and how to bring it in (${note.slice(0, 500)})`);
  check(!(await guests()).length, "and nothing joins");
  check(!/their preset/.test(await told("gannet 1 is done, and so is @gannet 1")), "the name of one of its threads isn't the preset's");
  const pinged = async (sid: string, to: string, text: string) => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), sid);
    const r = await host("/thread/ping", { to, text });
    const l = (await until(async () => (await state()).launches?.find((x) => r.guest && String(r.guest).endsWith(x.id) && x.session))) as Json | undefined;
    return { r, l };
  };
  const reader = await pinged("sess-lib", "@Lib reader", "what does the parser do?");
  check(reader.r.status === 200 && reader.l?.model === "sonnet" && reader.l?.effort === "low" && reader.l?.mode === "plan" && reader.l?.root === lib, `its ping brings the preset in, with its model, effort and mode, in its workspace (${JSON.stringify(reader.r)} ${reader.l?.model} ${reader.l?.effort} ${reader.l?.mode} ${reader.l?.root})`);
  const start1 = fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).findLast((c: Json) => c.args.some((a: string) => a.includes("what does the parser do?")));
  const first1 = String(start1?.args.find((a: string) => a.includes("what does the parser do?")) || "");
  check(first1.startsWith("Ask @lib reader what the parser does") && /the workspace of the preset oscar brought you in with/.test(first1), `it starts with the words that named it, and hears where it works (${first1.slice(0, 900)})`);
  hook("SessionStart", { session_id: "sess-lib", source: "startup" }, 930010, { AGENTBOOK_LAUNCH_ID: String(reader.l?.id) });
  check((await until(async () => (await state()).sessions.find((s) => s.id === "sess-lib")))?.label === "Lib reader 1", "under its name and a number");
  const second1 = await host("/thread/ping", { to: "Lib reader", text: "and the lexer?" });
  check(second1.status === 200 && !second1.guest && (await guests()).length === 1, `pinged again by the preset's name, it's the thread it started (${JSON.stringify(second1)})`);
  await told("Get a review from @skua too");
  const full = await pinged("sess-skua", "skua", "please review");
  check(full.r.status === 200 && full.l?.model === "opus" && full.l?.mode !== "full" && /only oscar starts one in that/.test(full.r.text), `a ping doesn't start one in Full access, and says so (${full.l?.mode} ${full.r.text || full.r.error})`);

  // ---------- in a thread of your own ----------
  const talk = await post("/api/talks", { text: "Compare the two parsers" });
  const send = async (sid: string, body: Json) => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), sid);
    const r = await post(`/api/talks/${talk.id}/send`, { mid: talk.mid, ...body });
    return { r, l: (await until(async () => (await state()).launches?.find((x) => x.id === r.lid && x.session))) as Json | undefined };
  };
  const t1 = await send("sess-t1", { agent: "claude", bird: "Lib reader", model: "sonnet", effort: "low", mode: "plan", root: lib });
  const t2 = await send("sess-t2", { agent: "claude", bird: "gannet", model: "opus", effort: "high", mode: "auto" });
  check(t1.r.status === 200 && t1.l?.model === "sonnet" && t1.l?.effort === "low" && t1.l?.mode === "plan" && t1.l?.root === lib, `a preset named in a thread of yours starts as it's kept, in its workspace (${JSON.stringify(t1.r)} ${t1.l?.root})`);
  check(t2.r.status === 200 && !!t2.r.lid && t2.r.lid !== t1.r.lid && t2.l?.model === "opus", `another preset with the same agent starts a thread of its own (${JSON.stringify(t2.r)})`);
  check((await send("sess-t3", { agent: "claude", bird: "gannet", model: "not a model!" })).r.status === 400, "a model that isn't one is refused there too");
} finally {
  server.kill("SIGTERM");
  await sleep(300);
}
fs.rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
