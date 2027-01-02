#!/usr/bin/env node
// agentbook as one of Hermes's channels: the page's Install puts agentbook's plugin in Hermes's plugins folder and
// enables it, and a stand-in gateway (fake-hermes-gateway.py) loads that very plugin and dials agentbook. A thread starts
// in the gateway, is written to, steered, stopped, allowed and answered over it, has agentbook's tools, sends files, and
// goes on after a restart; Hermes writes on its own; and Remove takes the plugin out.
// Run: node test/hermes-channel.ts

import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { hermesHome } from "./harness-hermes.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hermes-channel-")));
const PORT = testPort(4560);
const URL = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "app");
const H = hermesHome(HOME, project);
const { FAKE, PLUGIN, db, lines } = H;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CLOUD_SYNC_MS: "600000", ...H.env };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL"]) delete env[k];

const heard = () => lines("gateway.jsonl");
let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let COOKIE = "";
const req = (p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
const get = async (p: string): Promise<Json> => (await req(p)).json();
const post = async (p: string, body: unknown = {}) => {
  const r = await req(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const state = () => stateOf(get);
const until = async <T>(fn: () => T | Promise<T>, ms = 12000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
const said = async (id: string): Promise<string[]> => ((await get(`/api/sessions/${encodeURIComponent(id)}`)).messages || []).map((m) => `${m.from}: ${m.text}`);
const says = (id: string, line: string) => until(async () => (await said(id)).includes(line));
const times = async (id: string, line: string) => (await said(id)).filter((x) => x === line).length;
const write = (id: string, text: string) => post(`/api/sessions/${encodeURIComponent(id)}/messages`, { text });
const thread = async (id: string) => (await state()).sessions.find((x) => x.id === id);
const row = async () => (await get("/api/runtimes")).runtimes?.find((r) => r.kind === "hermes");
const channel = async (want: string) => until(async () => (await row())?.channel?.state === want);
const question = (id: string, kind: string) => until(async () => (await state()).questions.find((q) => q.post === id && q.kind === kind && !q.answered));

let serverLog = "";
let server: ReturnType<typeof spawnAgentbook>;
let gateway: ChildProcess;
async function startServer() {
  server = spawnAgentbook({ env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
function startGateway() {
  gateway = H.gateway("pipe");
  gateway.stdout.on("data", (d) => (serverLog += d));
  gateway.stderr.on("data", (d) => (serverLog += d));
}
const ended = (p: ChildProcess) => new Promise((ok) => (p.exitCode != null || p.signalCode ? ok(null) : p.once("exit", ok)));

try {
  await startServer();
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- the plugin, installed ----------
  check(await channel("off"), "Hermes's row says the channel isn't there");
  check((await state()).agents.find((a) => a.id === "hermes")?.gateway === undefined, "and nothing starts in its gateway");
  fs.writeFileSync(path.join(FAKE, "plugins-fail"), "");
  await post("/api/runtimes/channel", { kind: "hermes", on: true });
  const refused = await until(async () => (await row())?.channel?.error);
  check(/hermes plugins enable: Plugin 'agentbook' was refused\./.test(refused || ""), `an install Hermes refuses says why (${refused})`);
  fs.renameSync(path.join(FAKE, "plugins-fail"), path.join(FAKE, "plugins-failed"));
  startGateway();
  const installed = await post("/api/runtimes/channel", { kind: "hermes", on: true });
  check(installed.status === 200 && (await channel("on")), "Install puts it in, and Hermes's running gateway connects");
  const link = JSON.parse(fs.readFileSync(path.join(PLUGIN, "link.json"), "utf8"));
  check((fs.statSync(path.join(PLUGIN, "link.json")).mode & 0o777) === 0o600 && (fs.statSync(link.socket).mode & 0o777) === 0o600, "its key and its socket are its owner's alone");
  const ran = lines("calls.jsonl").filter((c) => c.cmd === "plugins" || c.cmd === "config").map((c) => c.args.join(" "));
  check(ran.includes("plugins enable agentbook --no-allow-tool-override") && ran.includes("config set platforms.agentbook.enabled true"), `through Hermes's own commands (${ran.join(" | ")})`);
  const tools = heard().filter((x) => x.tool);
  check(tools.some((x) => x.tool === "ab_post") && tools.every((x) => x.platforms.join() === "agentbook"), "agentbook's tools are there, for its chats alone");
  check(await until(async () => (await state()).agents.find((a) => a.id === "hermes")?.gateway === true), "and the page can start a thread in its gateway");

  // Whoever dials without the key isn't taken, and learns nothing.
  const stranger = await new Promise<string>((ok) => {
    let got = "";
    const s = net.connect(link.socket, () => s.write(`${JSON.stringify({ t: "hello", nonce: "n", proof: "0".repeat(64) })}\n${JSON.stringify({ t: "post", chat: "home", id: "1", text: "Hello from nobody" })}\n`));
    s.on("data", (d) => (got += d));
    s.on("close", () => ok(got));
    s.on("error", () => ok(got));
  });
  check(stranger === "" && (await channel("on")), "a program without the key is turned away");

  // ---------- a thread in its gateway ----------
  const launched = await post("/api/launch", { prompt: "List the files", agent: "hermes", gateway: true });
  const id = await until(async () => (await state()).sessions.find((x) => x.launch === launched.lid)?.id, 20000);
  check(launched.status === 200 && id?.startsWith("gw_"), `a thread starts there, as a chat of its own (${launched.status} ${launched.error || id})`);
  check(await says(id, "agent: Done: List the files"), `and shows what Hermes says (${(await said(id)).join(" | ")})`);
  await sleep(2000);
  check((await times(id, "agent: Done: List the files")) === 1 && (await times(id, "human: List the files")) === 1, `each message once (${(await said(id)).join(" | ")})`);
  const first = heard().find((x) => x.text?.startsWith("List the files"));
  check(first?.user === "owner" && first.allowed === "owner" && !lines("calls.jsonl").some((c) => c.method === "session/new"), "Hermes hears its owner, and nothing went over ACP");
  const steps = await get(`/api/sessions/${id}/steps`);
  check(steps.steps?.some((x) => x.kind === "tool" && x.title === "Run ls"), "with its steps");
  check((await post("/api/launch", { prompt: "List the files", agent: "hermes", gateway: true, root: project })).status === 400, "one there takes no folder");

  await write(id, "And the tests");
  check(await says(id, "agent: Done: And the tests"), "what you write goes to the same chat");
  check(new Set(heard().filter((x) => x.text).map((x) => x.chat)).size === 1, "the same one each time");

  // ---------- steered, stopped, allowed, asked ----------
  await write(id, "Wait for me");
  await until(async () => (await thread(id))?.busy);
  await write(id, "go left");
  check(await says(id, "agent: Steered: go left"), `what you write mid-turn steers it (${(await said(id)).slice(-3).join(" | ")})`);
  check((await times(id, "human: go left")) === 1 && !(await said(id)).some((x) => /OUT-OF-BAND/.test(x)), "said once, in your words");
  await write(id, "Wait again");
  await until(() => heard().some((x) => x.text === "Wait again"));
  await until(async () => (await thread(id))?.busy);
  const stop = await post(`/api/sessions/${id}/stop`);
  check(stop.status === 200 && (await until(async () => !(await thread(id))?.busy)), `Stop ends the turn (${stop.status} ${stop.error || ""})`);
  await sleep(2000);
  check(!(await said(id)).some((x) => /Steer queued|Stopped\./.test(x)), "and what Hermes answers to either isn't said on the thread");

  await write(id, "Delete the build folder");
  const allow = await question(id, "permission");
  check(allow?.preview === "rm -rf build" && allow.detail === "recursive delete", "what Hermes asks to run waits on the thread");
  await post(`/api/questions/${allow.id}/answer`, { value: "allow" });
  check(await says(id, "agent: Deleted."), "Allow lets it");
  check(heard().find((x) => x.choice)?.choice === "once", "that once");
  await write(id, "Delete the build folder");
  const deny = await question(id, "permission");
  await post(`/api/questions/${deny.id}/answer`, { value: "deny" });
  check(await says(id, "agent: Not deleted."), "Deny doesn't");
  await write(id, "Delete the build folder");
  const keep = await question(id, "permission");
  check(keep?.always === "recursive delete", `one Hermes can keep says what "always" covers (${keep?.always})`);
  await post(`/api/questions/${keep.id}/answer`, { value: "always" });
  check(await until(() => heard().filter((x) => x.choice).at(-1)?.choice === "always"), "Always allow is Hermes's own always");
  await until(async () => !(await thread(id))?.busy);
  await write(id, "Delete the build folder, just once");
  const once = await question(id, "permission");
  await post(`/api/questions/${once.id}/answer`, { value: "always" });
  check(once && !once.always && (await until(() => heard().filter((x) => x.choice).at(-1)?.choice === "deny")), `one it can't keep has no "always", and that said anyway allows nothing (${once?.always})`);
  const settings = path.join(H.HERMES_HOME, "config.yaml");
  const hadSettings = fs.existsSync(settings) ? fs.readFileSync(settings, "utf8") : null;
  fs.writeFileSync(settings, `${hadSettings || ""}\napprovals:\n  timeout: 1\n`);
  await until(async () => !(await thread(id))?.busy);
  await write(id, "Delete the build folder, unanswered");
  const left = await question(id, "permission");
  const shut = await until(async () => (await state()).questions.find((q) => q.id === left?.id && q.answered));
  check(shut?.by === "timeout" && shut.value === null, `one left unanswered for as long as Hermes waits closes as that (${shut?.by})`);
  check(await says(id, "agent: Not deleted: nobody answered."), "and its turn goes on");
  if (hadSettings === null) fs.rmSync(settings);
  else fs.writeFileSync(settings, hadSettings);
  await write(id, "Ask me about the colour");
  const asked = await question(id, "choice");
  check(asked?.title === "Which colour?" && asked.options?.map((o) => o.label).join() === "Red,Blue", "a question it asks has its choices");
  await post(`/api/questions/${asked.id}/answer`, { value: "Blue" });
  check(await says(id, "agent: You chose Blue."), "and the one you pick is its answer");

  await write(id, "Ask me again");
  const skipped = await question(id, "choice");
  await post(`/api/questions/${skipped.id}/answer`, { skip: true });
  check(await says(id, "agent: You chose skipped."), "one you skip is skipped in Hermes");

  // ---------- agentbook's tools, and files ----------
  await write(id, "Headline: Ship the README");
  check(await until(async () => (await thread(id))?.title === "Ship the README"), "agentbook's tools write to its thread");
  fs.writeFileSync(path.join(FAKE, "reload-plugins"), "");
  await until(() => heard().some((x) => x.plugin === "reloaded"));
  await write(id, "Headline: Ship the README today");
  const after = await until(async () => (await said(id)).filter((x) => x.startsWith("agent: The tool said:"))[1]);
  check(/"result"/.test(after || ""), `and still do once Hermes has loaded its plugins again (${after})`);
  await write(id, "Chart it");
  const file = await until(async () => (await get(`/api/sessions/${id}`)).files?.find((f) => f.name === "chart.txt"));
  check(file && heard().find((x) => x.sent)?.ok, "a file it sends is on the thread");
  check(await says(id, "agent: Here it is."), `and its path isn't in what it says (${(await said(id)).slice(-2).join(" | ")})`);

  // ---------- what its database hasn't ----------
  const listed = await get(`/api/sessions/${id}/commands`);
  check(listed.runs === true && listed.list?.some((c) => c.name === "status") && listed.list.find((c) => c.name === "new")?.hint === "[name]" && !listed.list.some((c) => c.name === "stop" || c.name === "steer"), `its slash commands are the gateway's, but Stop's and steering's (${JSON.stringify(listed.list?.map((c) => c.name))})`);
  await post(`/api/sessions/${id}/messages`, { text: "/status", command: "status" });
  check(await says(id, "agent: Session: fine"), "what a command prints is said");
  const reviews = async () => (await said(id)).filter((x) => /Skill 'readme' patched/.test(x)).length;
  await write(id, "Learn this");
  check(await says(id, "agent: Done: Learn this") && (await until(() => heard().some((x) => x.reviewed))), "after a turn Hermes says what its self-improvement review changed");
  // Its steps from "Learn this" on: what each says, and whether it's an aside.
  const learned = async () => {
    const all: Json[] = (await get(`/api/sessions/${id}/steps`)).steps || [];
    return all.slice(all.findIndex((x) => x.text === "Done: Learn this")).map((x) => `${x.text}${x.aside ? " (aside)" : ""}`);
  };
  const NOTE = "💾 Revisão de autoaperfeiçoamento: Skill 'readme' patched (aside)";
  check(await until(async () => (await learned()).join() === `Done: Learn this,${NOTE}`), `an aside among the thread's steps (${(await learned()).join()})`);
  await post(`/api/sessions/${id}/messages`, { text: "/status", command: "status" });
  check((await until(async () => (await times(id, "agent: Session: fine")) === 2)) && (await reviews()) === 0, "and not a message");
  check((await thread(id))?.last_messages?.at(-1)?.text === "Session: fine" && !/readme/.test(JSON.stringify((await thread(id))?.live || "")), "nor what the thread is on");
  await post(`/api/sessions/${id}/messages`, { text: "/refine", command: "refine" });
  check(await until(async () => (await reviews()) === 1), "unless /refine asked for it");
  await write(id, "Fail this one");
  check(await says(id, "agent: The model provider refused the key."), "and why a turn failed");
  await until(async () => !(await thread(id))?.busy);
  await post(`/api/sessions/${id}/messages`, { text: "/new", command: "new" });
  const sure = await question(id, "choice");
  check(sure?.title === "Confirm /new" && sure.detail === "This starts a fresh session.", `a command Hermes asks about first asks on the thread (${sure?.title}: ${sure?.detail})`);
  await post(`/api/questions/${sure.id}/answer`, { value: "Approve once" });
  check(await says(id, "agent: Started a new session."), "and goes on once you say");
  await write(id, "Start over");
  check((await says(id, "agent: Done: Start over")) && (await state()).sessions.filter((x) => x.id.startsWith("gw_")).length === 1, "after /new the chat stays on its thread");

  // On Admin (shared/admin.ts): told so with its first prompt, its approvals still Hermes's.
  const runs = await post("/api/launch", { prompt: "Run the week", agent: "hermes", gateway: true, mode: "admin" });
  const gid = await until(async () => (await state()).sessions.find((x) => x.launch === runs.lid)?.id, 20000);
  await says(gid, "agent: Done:");
  const onIt = (await state()).sessions.find((x) => x.id === gid);
  const heardOn = heard().find((x) => x.text?.includes("Run the week"))?.text || "";
  check(runs.status === 200 && onIt?.admin === true && !onIt.mode && /put this thread on Admin: you run/.test(heardOn), `one starts there on Admin, told so, with no mode of agentbook's (${JSON.stringify([runs, onIt?.admin, onIt?.mode, heardOn.slice(0, 200)])})`);
  check((await times(gid, "human: Run the week")) === 1, `and what you wrote shows once, as you wrote it (${(await said(gid)).join(" | ").slice(0, 300)})`);

  // ---------- Hermes writes on its own ----------
  const deliver = (d: object) => {
    fs.writeFileSync(path.join(FAKE, "deliver.tmp"), JSON.stringify(d));
    fs.renameSync(path.join(FAKE, "deliver.tmp"), path.join(FAKE, "deliver.json"));
  };
  deliver({ chat: "home", text: "The backup is done." });
  const home = await until(async () => (await state()).sessions.find((x) => x.id === "hermes:home"));
  check(home?.agent === "hermes" && (await says("hermes:home", "agent: The backup is done.")), "what it writes to nobody's chat is on a thread of its own");
  await write("hermes:home", "Thanks");
  check(await says("hermes:home", "agent: Done: Thanks"), "which takes messages");
  const now = Date.now() / 1000;
  db.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at) VALUES ('cron_x_1', 'cron', 'Digest', ?, ?)").run(now, now);
  db.prepare("INSERT INTO messages (session_id, role, content, timestamp, active) VALUES ('cron_x_1', 'user', 'Digest, please', ?, 1), ('cron_x_1', 'assistant', 'Three commits landed.', ?, 1)").run(now, now);
  deliver({ chat: "home", text: "Cronjob Response: Digest\n\nThree commits landed.", job: "x" });
  await until(() => !fs.existsSync(path.join(FAKE, "deliver.json")));
  await sleep(2500);
  check((await says("cron_x_1", "agent: Three commits landed.")) && !(await said("hermes:home")).some((x) => /Three commits/.test(x)), "a job's result, a thread already, isn't said twice");

  // ---------- either end restarted ----------
  gateway.kill();
  await ended(gateway);
  const held = await write(id, "Are you there?");
  check(await channel("waiting"), "with its gateway gone, the row says so");
  check(await until(async () => (await state()).agents.find((a) => a.id === "hermes")?.gateway === false), "and once it's been gone a while, nothing starts there");
  check((await post("/api/launch", { prompt: "Too early", agent: "hermes", gateway: true })).status === 409, "nor when asked to");
  startGateway();
  check(held.status === 200 && (await says(id, "agent: Done: Are you there?")), "what you wrote meanwhile goes once it's back");
  gateway.kill();
  await ended(gateway);
  const early = post("/api/launch", { prompt: "While you restart", agent: "hermes", gateway: true });
  await sleep(500);
  startGateway();
  const began = await early;
  check(began.lid && (await until(async () => (await state()).sessions.find((x) => x.launch === began.lid)?.id?.startsWith("gw_"))), `one started while it restarts waits for it (${began.status} ${began.error || ""})`);
  const told = lines("calls.jsonl").filter((c) => c.cmd === "plugins" && c.args[1] === "enable").length;
  // One from before they were asides: a message of the thread, with nothing kept beside it.
  const before = (await learned()).slice(0, 3);
  const OLD = "💾 Self-improvement review: Memory updated";
  const at = Date.now() / 1000;
  const session = db.prepare("SELECT id FROM sessions WHERE chat_id = (SELECT chat_id FROM sessions WHERE id = ?) ORDER BY started_at DESC LIMIT 1").get(id) as { id: string };
  db.prepare("INSERT INTO messages (session_id, role, content, timestamp, active) VALUES (?, 'assistant', ?, ?, 1)").run(session.id, OLD, at);
  db.prepare("UPDATE sessions SET last_activity_at = ? WHERE id = ?").run(at, session.id);
  check(await says(id, `agent: ${OLD}`), "an old note is a message");
  server.kill();
  await ended(server);
  const kept = fs.readdirSync(HOME, { recursive: true }).map(String).filter((f) => path.basename(f) === "hermes-notes.json");
  const notes = JSON.parse(fs.readFileSync(path.join(HOME, kept[0]), "utf8"));
  await startServer();
  check((await until(async () => (await learned()).slice(0, 3).join() === before.join())) && before[1] === NOTE, `agentbook restarted, a note is where it was (${(await learned()).slice(0, 3).join()})`);
  check((await said(id)).includes(`agent: ${OLD}`), "and messages stay messages once there's a file of notes");
  server.kill();
  await ended(server);
  fs.rmSync(path.join(HOME, kept[0]));
  await startServer();
  check(kept.length === 1 && notes[id]?.length === 1 && (await until(async () => !(await said(id)).includes(`agent: ${OLD}`) && (await learned()).includes(`${OLD} (aside)`))), `without one, the old notes move there (${(await learned()).at(-1)})`);
  check((await said(id)).includes("agent: Done: Learn this") && (await reviews()) === 1, "and nothing else does");
  check((await channel("on")) && lines("calls.jsonl").filter((c) => c.cmd === "plugins" && c.args[1] === "enable").length === told, "agentbook restarted, the gateway finds it, with nothing installed again");
  await write(id, "Still here");
  check((await says(id, "agent: Done: Still here")) && !lines("calls.jsonl").some((c) => c.cmd === "chat"), "and its threads go on over the channel");

  // An older copy of the plugin is replaced as agentbook starts.
  server.kill();
  await ended(server);
  fs.appendFileSync(path.join(PLUGIN, "adapter.py"), "# older\n");
  const calls = lines("calls.jsonl").length;
  await startServer();
  const fresh = await until(() => !fs.readFileSync(path.join(PLUGIN, "adapter.py"), "utf8").endsWith("# older\n") && lines("calls.jsonl").slice(calls).some((c) => c.cmd === "plugins"));
  check(fresh && JSON.parse(fs.readFileSync(path.join(PLUGIN, "link.json"), "utf8")).token === link.token, "a copy that isn't this agentbook's is written again, and Hermes told");

  // ---------- removed ----------
  await channel("on");
  fs.writeFileSync(path.join(PLUGIN, "notes.txt"), "Mine.\n");
  const removed = await post("/api/runtimes/channel", { kind: "hermes", on: false });
  check(removed.status === 200 && (await channel("off")) && JSON.stringify(fs.readdirSync(PLUGIN)) === '["notes.txt"]', `Remove takes out agentbook's files alone (${fs.readdirSync(PLUGIN)})`);
  check(await until(() => heard().at(-1)?.plugin === "off"), "with the channel off in Hermes");
  const gone = await until(async () => (await thread(id))?.rt?.blocked);
  check(/channel isn't in Hermes/.test(gone || "") && (await write(id, "Hello?")).status === 409, `and its threads say so (${gone})`);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  gateway?.kill();
  server?.kill();
}
if (failures) console.log(`\nserver log:\n${serverLog.slice(-3000)}`);
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${HOME}, kept a day)`);
process.exit(failures ? 1 : 0);
