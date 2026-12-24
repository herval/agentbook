#!/usr/bin/env node
// Hermes with its model on Codex's app server (openai_runtime: codex_app_server): each of its conversations runs in a
// Codex thread it opens, which Codex lists with its others. It's one thread on agentbook, Hermes's, with no Codex one
// beside it, and what its agent posts with agentbook's tools from there lands on it: from its first turn, when Hermes
// hasn't saved which Codex thread that is yet, and never on another. OpenClaw's can do the same, and it's the same
// for them. Each run of a cron job is a thread of Hermes's too, and a one-shot run is one once its agent uses those
// tools. Against fake-codex.ts, the databases this test writes as Hermes does, and fake-openclaw-gateway.ts.
// Run: node test/hermes-codex.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { startGateway } from "./fake-openclaw-gateway.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hermes-codex-"));
const PORT = testPort(6300);
const URL = `http://127.0.0.1:${PORT}`;
const HERMES_HOME = path.join(HOME, "hermes");
const FAKE = path.join(HOME, "fake");
const PROFILE = path.join(HERMES_HOME, "profiles", "brain");
const GATEWAY = path.join(HOME, "gateway");
const project = path.join(HOME, "dev", "app");
const other = path.join(HOME, "dev", "other");
for (const d of [PROFILE, FAKE, GATEWAY, project, other]) fs.mkdirSync(d, { recursive: true });
// The project as Hermes was given it, a link: Codex has the folder it leads to.
const linked = path.join(HOME, "app-link");
fs.symlinkSync(project, linked);
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const THREADS = path.join(HOME, "codex-threads.json");
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_OPENCLAW_BIN: path.join(HOME, "no-openclaw-here"),
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_HERMES_BIN: path.join(TEST, "fake-hermes.ts"),
  HERMES_HOME,
  FAKE_HERMES_DIR: FAKE,
  AGENTBOOK_HERMES_SYNC_MS: "200",
  AGENTBOOK_CODEX_SOCK: SOCK,
  AGENTBOOK_CODEX_SYNC_MS: "300",
  AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"),
  FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl"),
  AGENTBOOK_CLOUD_SYNC_MS: "600000",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_HERMES", "AGENTBOOK_CODEX", "AGENTBOOK_OPENCLAW", "AGENTBOOK_OPENCLAW_URL", "AGENTBOOK_OPENCLAW_TOKEN"]) delete env[k];

// The Codex threads other apps opened. Codex says whose each is (its originator), its first message and its folder.
const t0 = Math.floor(Date.now() / 1000);
const codexThread = (n: number, preview: string, originator = "hermes", cwd = fs.realpathSync(project)) => ({ id: `01a28e92-0000-7e62-8ebc-00000000000${n}`, sessionId: `s${n}`, source: "vscode", originator, preview, cwd, createdAt: t0 - 60, status: { type: "notLoaded" } });
// What Hermes puts before a cron job's prompt.
const CRON_WORDS = "[IMPORTANT: You are running as a scheduled cron job. Respond with \"[SILENT]\" when there is nothing new.]\n\n[CURRENT RUN TIME: Saturday]";
const IN = {
  voice: codexThread(1, "Absorb the voice"),
  week: codexThread(2, "Plan the week"),
  twins: codexThread(3, "Say hi"),
  later: codexThread(4, "And the second part?"),
  brain: codexThread(5, "Sort my notes"),
  elsewhere: codexThread(6, "Read the docs", "hermes", fs.realpathSync(other)),
  spoken: codexThread(7, "What's next?\n\n[Spoken reply: keep it brief]"),
  claw: codexThread(8, "Absorb the voice", "openclaw"),
  cron: codexThread(9, `${CRON_WORDS}\n\nWrite the digest`),
};
// OpenClaw's: one that begins with what OpenClaw tells its agent first, one a session was told the day before, and one
// only Hermes was told.
const CLAW = {
  context: { ...codexThread(0, "OpenClaw's own words to its agent.\n\nCurrent user request:\nFind the invoice", "openclaw"), id: "01a28e92-0000-7e62-8ebc-000000000012" },
  old: { ...codexThread(0, "Water the plants", "openclaw"), id: "01a28e92-0000-7e62-8ebc-000000000013" },
  hermes: { ...codexThread(0, "Plan the week", "openclaw"), id: "01a28e92-0000-7e62-8ebc-000000000014" },
};
const ONESHOT = { ...codexThread(0, "Count the files"), id: "01a28e92-0000-7e62-8ebc-000000000010" };
const SUBAGENT = { ...codexThread(0, "Profile the parser"), id: "01a28e92-0000-7e62-8ebc-000000000011" };
const CODEX = [...Object.values(IN), ...Object.values(CLAW), ONESHOT, SUBAGENT];
fs.writeFileSync(THREADS, JSON.stringify(CODEX));
// OpenClaw's sessions, each with what it was told and how long before the Codex threads began.
const clawTold = (key: string, text: string, before: number) => {
  const at = (t0 - 60 - before) * 1000;
  return { key, sessionId: key, agentId: "main", derivedTitle: text, createdAt: at, updatedAt: at, messages: [{ role: "user", content: text, timestamp: at }] };
};
const TOKEN = "the-gateway-token-1234";
const CLAWS = ["agent:main:voice", "agent:main:invoice", "agent:main:plants"];
fs.writeFileSync(path.join(GATEWAY, "state.json"), JSON.stringify({
  agents: [{ id: "main", identity: { name: "biscuit" }, workspace: linked }],
  sessions: [clawTold(CLAWS[0], "Absorb the voice", 2), clawTold(CLAWS[1], "Find the invoice", 2), clawTold(CLAWS[2], "Water the plants", 86400)],
  approvals: [],
  questions: [],
}));

// Hermes's database, its own and a profile's: the tables and columns agentbook reads. A session holds a lease while its
// turn runs, and gets the Codex thread it runs in (model_config.codex_thread_id) once its first turn there ends.
const database = (home: string) => {
  const db = new DatabaseSync(path.join(home, "state.db"));
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, created_source TEXT, title TEXT, parent_session_id TEXT, end_reason TEXT, started_at REAL, ended_at REAL,
      last_activity_at REAL, cwd TEXT, git_branch TEXT, model TEXT, model_config TEXT, hidden INTEGER DEFAULT 0);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, tool_call_id TEXT, tool_name TEXT, timestamp REAL, active INTEGER DEFAULT 1, display_kind TEXT);
    CREATE TABLE session_turn_leases (conversation_id TEXT, holder TEXT, acquired_at REAL, expires_at REAL);
    CREATE TABLE session_admissions (seq INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT, principal_id TEXT, target_session_id TEXT);`);
  return db;
};
const main = database(HERMES_HOME);
const brain = database(PROFILE);
const said = (db: DatabaseSync, id: string, role: string, text: string, at: number) => db.prepare("INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)").run(id, role, text, at);
// A conversation whose turn is running, on the message it began with.
const conversation = (db: DatabaseSync, id: string, text: string, source = "local") => {
  db.prepare("INSERT INTO sessions (id, source, created_source, started_at, last_activity_at, cwd, model, model_config) VALUES (?, ?, ?, ?, ?, ?, 'gpt-6-astra', '{}')").run(id, source, source === "local" ? "acp" : source, t0 - 61, t0 - 60, linked);
  said(db, id, "user", text, t0 - 60.5);
  db.prepare("INSERT INTO session_turn_leases VALUES (?, 'test', ?, ?)").run(id, t0 - 61, t0 + 3600);
};
const save = (id: string, codex: string) => main.prepare("UPDATE sessions SET model_config = ? WHERE id = ?").run(JSON.stringify({ codex_thread_id: codex }), id);
const rest = (id: string) => main.prepare("DELETE FROM session_turn_leases WHERE conversation_id = ?").run(id);
conversation(main, "h-voice", "Absorb the voice");
conversation(main, "h-week", "Plan the week");
conversation(main, "h-twin-1", "Say hi");
conversation(main, "h-twin-2", "Say hi");
conversation(main, "h-docs", "Read the docs");
conversation(main, "h-spoken", "What's next?");
conversation(brain, "h-brain", "Sort my notes");
// One that went on in a new Codex thread, having lost the one it ran in: that began with its latest message.
conversation(main, "h-later", "The first part");
save("h-later", "01a28e92-0000-7e62-8ebc-0000000000ff");
said(main, "h-later", "assistant", "Done.", t0 - 60.4);
said(main, "h-later", "user", "And the second part?", t0 - 60.3);
// A cron job with two runs going, one of which never uses agentbook's tools; a one-shot run; and a subagent's.
fs.mkdirSync(path.join(HERMES_HOME, "cron"));
fs.writeFileSync(path.join(HERMES_HOME, "cron", "jobs.json"), JSON.stringify({ jobs: [{ id: "digest01", name: "Morning digest", prompt: "Write the digest", schedule: { kind: "interval", minutes: 120 }, enabled: true, state: "scheduled", deliver: "local" }] }));
const fires = new DatabaseSync(path.join(HERMES_HOME, "cron", "executions.db"));
fires.exec("CREATE TABLE executions (id TEXT PRIMARY KEY, job_id TEXT, status TEXT, claimed_at TEXT, started_at TEXT, finished_at TEXT, error TEXT)");
for (const [id, text] of [["h-cron", "Write the digest"], ["h-cron-quiet", "Write yesterday's digest"]]) {
  conversation(main, id, `${CRON_WORDS}\n\n${text}`, "cron");
  main.prepare("INSERT INTO session_admissions (request_id, principal_id, target_session_id) VALUES (?, 'cron-owner', ?)").run(`cron:digest01:${id}`, id);
  fires.prepare("INSERT INTO executions (id, job_id, status, started_at) VALUES (?, 'digest01', 'running', ?)").run(id, new Date().toISOString());
}
fires.close();
conversation(main, "h-oneshot", "Count the files", "oneshot");
conversation(main, "h-sub", "Profile the parser", "subagent");
const HERMES = ["h-voice", "h-week", "h-twin-1", "h-twin-2", "h-docs", "h-spoken", "h-later", "h-brain"];

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const until = async <T>(fn: () => T | Promise<T>, ms = 10000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
};
let COOKIE = "";
const get = async (p: string): Promise<Json> => (await fetch(URL + p, { headers: { cookie: COOKIE } })).json();
const sessions = async (): Promise<Json[]> => (await stateOf(get)).sessions;
const codexLog = (): Json[] => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
// How many times agentbook has read Codex's list: what a sync brings in is there once another has begun.
const lists = () => codexLog().filter((e) => e.method === "thread/list").length;
const synced = async (n = 2) => {
  const from = lists();
  return until(() => lists() >= from + n);
};

const fakeCodex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore", env: { ...process.env, FAKE_CODEX_THREADS: THREADS } });
await until(() => fs.existsSync(SOCK), 15000);
const gw = await startGateway({ dir: GATEWAY, token: TOKEN, tickMs: 500 });
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 30000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  await fetch(URL + "/api/openclaw", { method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify({ url: gw.url, token: TOKEN }) });
  gw.approve(await until(() => gw.requests()[0]));

  const all = await until(async () => {
    const s = await sessions();
    return [...HERMES, ...CLAWS, "th-live"].every((id) => s.some((x) => x.id === id)) && s;
  });
  check(all && HERMES.every((id) => all.find((x) => x.id === id).agent !== "codex") && all.find((x) => x.id === "th-live").agent === "codex", "Hermes's conversations are its threads, and Codex's own are Codex's");
  await synced(3);
  const doubled = async () => (await sessions()).filter((x) => CODEX.some((t) => t.id === x.id)).map((x) => x.prompt);
  check(!(await doubled()).length, `the Codex threads Hermes and OpenClaw opened aren't on agentbook (${await doubled()})`);

  const RUNS = ["h-cron", "h-cron-quiet", "h-oneshot", "h-sub"];
  const on = async () => (await sessions()).map((x) => x.id).filter((id) => RUNS.includes(id)).sort().join();
  check((await on()) === "h-cron,h-cron-quiet", `its cron jobs' runs are its threads, and its one-shot and subagents' ones aren't (${await on()})`);

  // The agent there has agentbook's tools from Codex's own settings, whose calls say only which Codex thread they're from.
  const tools = await until(() => codexLog().find((e) => e.method === "config/value/write" && e.params.keyPath === "mcp_servers.agentbook")?.params.value.url);
  const tool = async (thread: string, name: string, args: object) => {
    const r = await fetch(tools, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: { threadId: thread } } }) });
    return ((await r.json()) as Json).result;
  };
  // What a call from a Codex thread names, with a title no other call gives.
  let calls = 0;
  const lands = async (thread: string) => {
    const title = `Headline ${++calls}`;
    const r = await tool(thread, "ab_post", { title });
    const at = async () => (await sessions()).filter((x) => x.title === title).map((x) => x.id).join();
    return r?.isError ? `refused: ${r.content?.[0]?.text}` : (await until(at, 4000)) || "nowhere";
  };
  const goes = async (thread: string, to: string, label: string) => {
    const at = await lands(thread);
    check(at === to, `${label} (${at})`);
  };
  const refused = async (thread: string, label: string) => {
    const at = await lands(thread);
    check(at.startsWith("refused"), `${label} (${at})`);
  };

  await goes(IN.voice.id, "h-voice", "in its first turn, a call from its Codex thread is the conversation's, through a link to its folder");
  await goes(IN.week.id, "h-week", "and another conversation's is that one's");
  await goes(IN.brain.id, "h-brain", "and a profile's is its own");
  await goes(IN.spoken.id, "h-spoken", "and one you spoke, which Codex has with a note after it");
  await goes(IN.later.id, "h-later", "and one that went on in a new Codex thread");
  const asked = await tool(IN.voice.id, "ab_ask", { question: "Ship the voice?", kind: "approve" });
  const open = await until(async () => JSON.stringify(await get("/api/sessions/h-voice")).includes("Ship the voice?"), 4000);
  check(!asked?.isError && open, "a question it asks there is on Hermes's thread");
  await refused(IN.twins.id, "two that began alike at once: agentbook doesn't guess which");
  await refused(IN.elsewhere.id, "one in another folder isn't taken for a conversation's that began alike");
  await goes(IN.claw.id, CLAWS[0], "one of OpenClaw's is its session that was told the same just before, and not Hermes's");
  await goes(CLAW.context.id, CLAWS[1], "also when OpenClaw tells its agent something first");
  await refused(CLAW.old.id, "and not a session told the same the day before");
  await refused(CLAW.hermes.id, "nor Hermes's, when no session of OpenClaw's was told that");
  await goes("th-live", "th-live", "a thread of Codex's own is still its own");

  await goes(IN.cron.id, "h-cron", "what a cron job's run posts is on its thread");
  await goes(ONESHOT.id, "h-oneshot", "a one-shot run is a thread once its agent posts");
  await refused(SUBAGENT.id, "a subagent's run isn't");
  await synced();
  check((await on()) === "h-cron,h-cron-quiet,h-oneshot", `and nothing else came on (${await on()})`);
  const cron = await get("/api/sessions/h-cron");
  const began = cron.messages?.[0];
  check(cron.messages?.length === 1 && began.via === "routine" && began.text === "Write the digest" && began.routine?.id === "digest01" && began.routine.name === "Morning digest" && !JSON.stringify(cron).includes("CURRENT RUN TIME"), `its thread says which job started it, in the job's words and not Hermes's (${JSON.stringify(cron.messages)})`);
  const runs = (await get("/api/agents/hermes/routines/digest01")).runs;
  check(runs?.find((r) => r.session === "h-cron")?.post === "h-cron" && runs.find((r) => r.session === "h-cron-quiet")?.post === "h-cron-quiet", "and the job's runs open their threads");

  // Its turn over, Hermes saves which Codex thread a conversation runs in, which settles it.
  said(main, "h-cron", "assistant", "Three commits landed.", t0);
  for (const id of [...HERMES, "h-cron"]) rest(id);
  const ended = await until(async () => {
    const s = await get("/api/sessions/h-cron");
    return s.messages?.some((m) => m.from === "agent" && m.text === "Three commits landed.") && !s.busy;
  });
  check(ended, "the run's last words are on its thread, which is done working");
  const write = (id: string) => fetch(`${URL}/api/sessions/${id}/messages`, { method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify({ text: "Make it shorter" }) });
  const no = await write("h-cron");
  check(no.status === 409 && /scheduled job/.test(((await no.json()) as Json).error) && /scheduled job/.test((await get("/api/sessions/h-cron")).rt?.blocked), "and which takes no messages, as Hermes takes none there");
  rest("h-oneshot");
  await until(async () => !(await get("/api/sessions/h-oneshot")).busy);
  const yes = await write("h-oneshot");
  const replied = await until(async () => (await get("/api/sessions/h-oneshot")).messages?.some((m) => m.from === "agent" && m.text === "Resumed: Make it shorter"));
  check(yes.status === 200 && replied, `the one-shot run's does (${JSON.stringify((await get("/api/sessions/h-oneshot")).messages)})`);
  save("h-twin-2", IN.twins.id);
  await goes(IN.twins.id, "h-twin-2", "once Hermes saves which, the call is that one's");
  check(!(await doubled()).length, "and still nothing is on agentbook twice");
} catch (e) {
  failures++;
  console.error(e);
} finally {
  server.kill();
  fakeCodex.kill();
  gw.close();
  main.close();
  brain.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${HOME}, kept a day)`);
process.exit(failures ? 1 : 0);
