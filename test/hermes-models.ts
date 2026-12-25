#!/usr/bin/env node
// A Hermes thread's model, picked from agentbook: the models Hermes lists (its gateway over agentbook's channel, or
// `hermes acp` as a session opens), a thread started on one, and one switched to another from its next turn, in the
// gateway (Hermes's /model, for that chat alone) and over ACP (session/set_model). What Hermes asks before a costly one
// is on the thread while the message waits, and why one couldn't be used is said there.
// Run: node test/hermes-models.ts

import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { hermesHome } from "./harness-hermes.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hermes-models-")));
const PORT = testPort(4660);
const URL = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "app");
const H = hermesHome(HOME, project);
const { lines } = H;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CLOUD_SYNC_MS: "600000", AGENTBOOK_AUTO_UPDATE: "0", ...H.env };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL"]) delete env[k];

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
const until = async <T>(fn: () => T | Promise<T>, ms = 15000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
const at = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;
const said = async (id: string): Promise<string[]> => ((await get(at(id))).messages || []).map((m) => `${m.from}: ${m.text}`);
const says = (id: string, line: string) => until(async () => (await said(id)).includes(line));
const write = (id: string, text: string) => post(`${at(id)}/messages`, { text });
const pick = (id: string, model: string) => post(`${at(id)}/model`, { model });
const thread = async (id: string) => (await state()).sessions.find((x) => x.id === id);
const models = async () => (await state()).agents.find((a) => a.id === "hermes")?.models;
const question = (id: string, kind: string) => until(async () => (await state()).questions.find((q) => q.post === id && q.kind === kind && !q.answered));
const start = async (body: object) => {
  const r = await post("/api/launch", { agent: "hermes", ...body });
  return until(async () => (await state()).sessions.find((x) => x.launch === r.lid)?.id, 20000);
};
// What the gateway heard, and what went over ACP but opening and closing it.
const chats = () => lines("gateway.jsonl").filter((x) => x.text).map((x) => x.text as string);
const sets = () => lines("calls.jsonl").filter((c) => c.method === "session/set_model" || c.method === "session/prompt").map((c) => c.params.modelId || c.params.prompt[0].text);
const WANTED = "gpt-6.3-astra (ChatGPT), gpt-6-luna (ChatGPT), nous:gpt-6-luna (Nous Portal), dear-1 (Nous Portal), shut-1 (Nous Portal), llama3:8b (My relay)";
const listed = (m: Json) => (m?.list || []).map((x) => `${x.id} (${x.by})`).join(", ");

let serverLog = "";
let server: ReturnType<typeof spawnAgentbook>;
let gateway: ChildProcess;
async function startServer() {
  server = spawnAgentbook({ env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  for (let i = 0; i < 200; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
const ended = (p: ChildProcess) => new Promise((ok) => (p.exitCode != null || p.signalCode ? ok(null) : p.once("exit", ok)));

try {
  await startServer();
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- over ACP ----------
  await until(async () => (await state()).agents.some((a) => a.id === "hermes"));
  check(!(await models()), "there's no list before Hermes says one");
  const plain = await start({ prompt: "List the files", root: project });
  check(await says(plain, "agent: Done: List the files"), "a thread with no model picked starts");
  check(!sets().some((x) => /:/.test(x)), `on Hermes's default, with nothing switched (${sets()})`);
  const m = await until(models);
  check(listed(m) === WANTED && m.default === "gpt-6.3-astra", `opening a session lists Hermes's models, the default's provider first (${listed(m)}; ${m?.default})`);
  check(await until(async () => (await thread(plain))?.model === "gpt-6.3-astra"), "and the thread says which one it ran on");

  const luna = await start({ prompt: "Count the tests", root: project, model: "gpt-6-luna" });
  check(await says(luna, "agent: Done: Count the tests"), "one starts on the model picked for it");
  check(sets().slice(-2).join() === "openai-codex:gpt-6-luna,Count the tests" && (await thread(luna))?.model === "gpt-6-luna", `set before its first prompt (${sets().slice(-2)})`);

  const picked = await pick(luna, "nous:gpt-6-luna");
  check(picked.status === 200 && (await thread(luna))?.model_pick === "nous:gpt-6-luna" && sets().at(-1) === "Count the tests", "another picked for it waits for its next turn");
  await write(luna, "And again");
  check(await says(luna, "agent: Done: And again"), "which goes");
  check(sets().slice(-2).join() === "nous:gpt-6-luna,And again", `on that one, by its provider (${sets().slice(-2)})`);
  const now = await until(async () => ((x) => !x?.model_pick && x)(await thread(luna)));
  check(now?.model === "nous:gpt-6-luna", `and the thread says so, of two with one name (${now?.model})`);

  await pick(luna, "shut-1");
  await write(luna, "Third time");
  check(await says(luna, "agent: Couldn't switch to shut-1: Nous Portal has closed shut-1."), `one Hermes refuses says why (${(await said(luna)).slice(-3).join(" | ")})`);
  check((await says(luna, "agent: Done: Third time")) && (await thread(luna))?.model === "nous:gpt-6-luna" && !(await thread(luna))?.model_pick, "and the message goes all the same, on the one it had");

  await pick(luna, "dear-1");
  await write(luna, "Fourth time");
  const costs = await question(luna, "permission");
  check(/dear-1 costs \$90/.test(costs?.detail || ""), `one Hermes asks about first asks on the thread (${costs?.detail})`);
  await sleep(1500);
  check(sets().at(-1) === "nous:dear-1" && !(await said(luna)).includes("agent: Done: Fourth time") && (await question(luna, "permission"))?.id === costs.id, "and the message waits for the answer");
  await post(`/api/questions/${costs.id}/answer`, { value: "allow" });
  check((await says(luna, "agent: Done: Fourth time")) && (await thread(luna))?.model === "dear-1", "Allow uses that one");
  await pick(luna, "gpt-6.3-astra");
  await write(luna, "Fifth time");
  await says(luna, "agent: Done: Fifth time");
  await pick(luna, "dear-1");
  await write(luna, "Sixth time");
  await post(`/api/questions/${(await question(luna, "permission")).id}/answer`, { value: "deny" });
  check((await says(luna, "agent: Couldn't switch to dear-1: that model wasn't allowed.")) && (await says(luna, "agent: Done: Sixth time")) && (await thread(luna))?.model === "gpt-6.3-astra", "and Deny leaves it on the one it had");

  // A thread from Hermes's terminal is Hermes's to switch.
  const cli = await thread("cli_1");
  const no = await pick("cli_1", "gpt-6-luna");
  check(cli?.rt?.models === false && no.status === 409 && /in Hermes/.test(no.error || ""), `one from its terminal can't be switched here (${no.status} ${no.error})`);

  // ---------- in its gateway ----------
  gateway = H.gateway("pipe");
  gateway.stdout.on("data", (d) => (serverLog += d));
  gateway.stderr.on("data", (d) => (serverLog += d));
  await post("/api/runtimes/channel", { kind: "hermes", on: true });
  await until(async () => (await state()).agents.find((a) => a.id === "hermes")?.gateway === true, 30000);
  // The list from before, so what comes next is the gateway's.
  const files = fs.readdirSync(HOME, { recursive: true }).map(String).filter((f) => path.basename(f) === "hermes-models.json");
  check(files.length === 1, "the list is kept");
  server.kill();
  await ended(server);
  fs.rmSync(path.join(HOME, files[0]));
  // ChatGPT can't be reached as the gateway connects.
  const short = path.join(H.FAKE, "models-short");
  fs.writeFileSync(short, "");
  await startServer();
  const first = await until(models);
  check(listed(first).startsWith("gpt-6.3-astra (ChatGPT), gpt-5.6-luna (ChatGPT), gpt-6-luna (Nous Portal)") && first.default === "gpt-6.3-astra", `while Hermes can't reach the default's provider, the default is there still (${listed(first)}; ${first?.default})`);
  fs.rmSync(short);
  check(await until(async () => listed(await models()) === WANTED), `and soon its gateway lists the same as before (${listed(await models())})`);
  const g = await models();
  check(g.default === "gpt-6.3-astra", `with the same default (${g.default})`);
  fs.writeFileSync(short, "");
  server.kill();
  await ended(server);
  await startServer();
  await until(async () => (await state()).agents.find((a) => a.id === "hermes")?.gateway === true, 30000);
  await sleep(2500);
  check(listed(await models()) === WANTED, `a shorter list later leaves the ones from before (${listed(await models())})`);
  fs.rmSync(short);
  await until(async () => (await state()).agents.find((a) => a.id === "hermes")?.gateway === true, 30000);

  const chat = await start({ prompt: "Read the README", gateway: true, model: "gpt-6-luna" });
  check(chat?.startsWith("gw_") && (await says(chat, "agent: Done: Read the README")), `a thread there starts on the model picked for it (${chat})`);
  check(chats().slice(-2).join() === "/model gpt-6-luna --provider openai-codex --session,Read the README", `with Hermes's own /model, for that chat alone (${chats().slice(-2)})`);
  await sleep(2000);
  check((await said(chat)).join() === "human: Read the README,agent: Done: Read the README" && (await thread(chat))?.model === "gpt-6-luna", `which the thread shows nothing of but the model (${(await said(chat)).join(" | ")}; ${(await thread(chat))?.model})`);

  await pick(chat, "llama3:8b");
  await write(chat, "And the docs");
  check((await says(chat, "agent: Done: And the docs")) && chats().slice(-2).join() === "/model llama3:8b --provider custom:relay --session,And the docs", `another picked there goes before the next message (${chats().slice(-2)})`);
  await sleep(2000);
  check((await said(chat)).filter((x) => /And the docs|Note:|switched/.test(x)).join() === "human: And the docs,agent: Done: And the docs", `said once, in your words (${(await said(chat)).slice(-3).join(" | ")})`);
  check((await thread(chat))?.model === "llama3:8b" && !(await thread(chat))?.model_pick, "and the thread is on that one");

  await write(chat, "Wait for me");
  await until(async () => (await thread(chat))?.busy);
  await pick(chat, "gpt-6.3-astra");
  await write(chat, "go left");
  check((await says(chat, "agent: Steered: go left")) && (await thread(chat))?.model_pick === "gpt-6.3-astra", "one picked mid-turn waits for the next, and what you write steers");
  await until(async () => !(await thread(chat))?.busy);
  await write(chat, "Go on");
  check((await says(chat, "agent: Done: Go on")) && (await until(async () => (await thread(chat))?.model === "gpt-6.3-astra")), "which it then takes");

  await pick(chat, "shut-1");
  await write(chat, "Once more");
  check((await says(chat, "agent: Couldn't switch to shut-1: Nous Portal has closed shut-1.")) && (await says(chat, "agent: Done: Once more")), `one Hermes refuses says why, and the message goes (${(await said(chat)).slice(-3).join(" | ")})`);

  await pick(chat, "dear-1");
  await write(chat, "With care");
  const dear = await question(chat, "choice");
  check(dear?.title === "Expensive Model Warning" && dear.detail === "dear-1 costs $90 per million tokens.", `one Hermes asks about first asks on the thread (${dear?.title}: ${dear?.detail})`);
  await sleep(1500);
  check(!chats().includes("With care"), "and the message waits for the answer");
  await post(`/api/questions/${dear.id}/answer`, { value: "Approve once" });
  check((await says(chat, "agent: Done: With care")) && (await thread(chat))?.model === "dear-1", "then goes on that one");
  await pick(chat, "gpt-6-luna");
  await write(chat, "Cheaper");
  await says(chat, "agent: Done: Cheaper");
  await pick(chat, "dear-1");
  await write(chat, "Dearer");
  await post(`/api/questions/${(await question(chat, "choice")).id}/answer`, { value: "Cancel" });
  check((await says(chat, "agent: Couldn't switch to dear-1: Cancelled.")) && (await says(chat, "agent: Done: Dearer")) && (await thread(chat))?.model === "gpt-6-luna", "or on the one it had, if you say no");

  const costly = await start({ prompt: "Start dear", gateway: true, model: "dear-1" });
  check(await says(costly, "agent: Couldn't start on dear-1, so this thread is on Hermes's default model: Hermes asks first. dear-1 costs $90 per million tokens."), `one started on a model Hermes asks about starts on the default, and says so (${(await said(costly)).join(" | ")})`);
  check((await says(costly, "agent: Done: Start dear")) && !(await said(costly)).some((x) => /Cancelled/.test(x)) && (await thread(costly))?.model === "gpt-6.3-astra", "with what it was sent");

  const closed = await start({ prompt: "Start shut", gateway: true, model: "shut-1" });
  check((await says(closed, "agent: Couldn't start on shut-1, so this thread is on Hermes's default model: Nous Portal has closed shut-1.")) && (await says(closed, "agent: Done: Start shut")) && (await thread(closed))?.model === "gpt-6.3-astra", `and so does one Hermes refuses (${(await said(closed)).join(" | ")})`);

  // Hermes restarts while a pick waits: it's taken once that's back.
  gateway.kill();
  await ended(gateway);
  await pick(chat, "llama3:8b");
  await write(chat, "Are you there?");
  await sleep(1000);
  gateway = H.gateway();
  check((await until(async () => (await said(chat)).includes("agent: Done: Are you there?"), 30000)) && (await thread(chat))?.model === "llama3:8b", "its gateway restarted, a pick made meanwhile holds");
  await post(`${at(chat)}/messages`, { text: "/model gpt-6-luna", command: "model" });
  const typed = await until(async () => (await said(chat)).some((x) => /Model switched to `gpt-6-luna`/.test(x)));
  check(typed && (await until(async () => (await thread(chat))?.model === "gpt-6-luna")), `and a /model you type is Hermes's, and the thread follows it (${(await said(chat)).slice(-2).join(" | ")}; ${(await thread(chat))?.model})`);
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
