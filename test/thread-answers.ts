#!/usr/bin/env node
// An agent answering a question another thread of its person's asks them (ab_answer): at once for a thread they named to it
// after it asked, and else once they allow that answer on Needs you; only a pick or words; as that agent's answer, not theirs; and the machine that checks it again.
// Run: node test/thread-answers.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { agentMayAnswer, answerFrom, CONFIRM_KEY } from "../plugin/shared/agent-answers.ts";
import { checkCommand } from "../plugin/shared/protocol.ts";
import { ANSWER_WORDS, describe } from "../plugin/lib/common.ts";
import { makePasskey } from "./fake-passkey.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. Which questions, and what an answer means ----------
{
  check(["choice", "multi", "text"].every((kind) => agentMayAnswer({ kind })), "an agent may answer a pick, a pick of several, and words");
  check(!["permission", "approve", "secret", "file"].some((kind) => agentMayAnswer({ kind })), "never a permission, an approval, a key or a file");
  check(!agentMayAnswer({ kind: "choice", key: `${CONFIRM_KEY}s|1` }), "nor the approval Hermes's gateway asks as a choice");
  check(!agentMayAnswer({ kind: "choice", routine: { rid: "r", v: 1, yes: "Use it" } }), "nor a routine's OK");
  const options = ["Postgres", "SQLite, on disk", "Neither"].map((label) => ({ label, detail: null }));
  const pick = (kind: string, said: string, other = false) => JSON.stringify(answerFrom({ kind, options, other }, said));
  check(pick("choice", "postgres") === '{"value":"Postgres"}', "a pick is the option's label, whatever its case");
  check(/isn't one of its options: .*Postgres/.test(pick("choice", "MySQL")), "one that isn't an option is refused, with the options", pick("choice", "MySQL"));
  check(pick("choice", "MySQL", true) === '{"value":"MySQL"}', "or goes as words, where the question takes those");
  check(pick("multi", "sqlite, on disk, Postgres") === '{"value":"Postgres, SQLite, on disk"}', "several are their labels, one with a comma of its own too", pick("multi", "sqlite, on disk, Postgres"));
  check(/It takes several/.test(pick("multi", "Postgres, MySQL")), "several with one that isn't an option are refused", pick("multi", "Postgres, MySQL"));
  check("error" in answerFrom({ kind: "text", options: [] }, "  "), "an empty answer is none");
}

// ---------- 2. The machine's gate ----------
{
  const cmd = (extra: Record<string, unknown> = {}) => ({ cid: "c-1", kind: "post.agent_answer", by: "owner", args: { post: "p", qid: "q1", value: "Postgres", who: "Claude petrel", ...extra } });
  check(checkCommand(cmd()) === null && checkCommand(cmd({ mode: "full" })) !== null && checkCommand(cmd({ saved: "KEY" })) !== null, "an agent's answer carries what it says and who, nothing else", JSON.stringify(checkCommand(cmd())));
  const gateOf = (settings: Json) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-answer-gate-"));
    fs.mkdirSync(path.join(home, "cli"), { recursive: true });
    fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ owner: "owner", ...settings }));
    return { home, gate: createGate({ home, hosted: () => true }) };
  };
  const pk = makePasskey(-7, "hub-key");
  const keys = { keys: [pk.record], origin: "https://hub.example", rp_id: "hub.example" };
  for (const [label, settings] of [["a machine that takes only signed commands refuses it", keys], ["so does one whose list of signed kinds is from before it", { ...keys, signed: ["post.start", "post.deliver", "post.answer"] }]] as const) {
    const { home, gate } = gateOf(settings);
    const r = await gate.check(cmd());
    check(!!r && /passkey/.test(r.error), label, r?.error);
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// ---------- 3. End to end ----------
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-answers-e2e-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(6830);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_CLONE_DIR: path.join(HOME, "clones"), AGENTBOOK_CHECKPOINT_MS: "200" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "CLAUDE_JOB_DIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const as = (cookie: string) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const agent = (proc: string) => ({ get: (p: string) => req("GET", `/api/procs/${proc}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${proc}${p}`, { body }) });

let server: Agentbook;
async function start() {
  server = spawnAgentbook({ env, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
async function stop() {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
}

try {
  await start();
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "owner" } })).cookie);

  const hello = (proc: string, label: string, session_id: string, name = "Claude") => req("POST", "/api/hello", { body: { proc, label, agent: name, session_id, cwd: project } });
  const events = async (a: ReturnType<typeof agent>) => ((await a.get("/events?ack=1")).events || []).map((e: Json) => e.event);
  const question = async (id: string, qid: string) => ((await owner.get(`/api/sessions/${id}`)).questions || []).find((q: Json) => q.id === qid);
  const openOn = async (id: string): Promise<Json[]> => ((await owner.get(`/api/sessions/${id}`)).questions || []).filter((q: Json) => !q.answered);
  const press = async (id: string, body: Json) => owner.post(`/api/questions/${(await openOn(id))[0]?.id}/answer`, body);
  const say = (id: string, text: string) => owner.post(`/api/sessions/${id}/messages`, { text });
  await hello("p-asks", "osprey", "sess-asks");
  await hello("p-picks", "petrel", "sess-picks", "Claude Two");
  const asks = agent("p-asks");
  const picks = agent("p-picks");
  const asksId = (await owner.get("/api/sessions/sess-asks")).id;
  const options = [{ label: "Postgres", detail: "Fits the rest" }, { label: "SQLite" }];

  // Not named, or named only before it asked.
  await hello("p-third", "plover", "sess-third");
  const third = agent("p-third");
  await say("sess-asks", "Ask plover what it thinks");
  await asks.get("/events?ack=1");
  await say("sess-picks", "Have a look at how osprey does its migrations");
  const db = await asks.post("/questions", { title: "Which database?", kind: "choice", options, detail: "For the import's staging tables." });
  const early = await picks.post("/thread/answer", { thread: "osprey", answer: "Postgres" });
  check(!!early.asked && early.asked.title === "Answer Claude osprey with “Postgres”?", "for a thread named before it asked, its person is asked first", JSON.stringify(early));
  check(!(await question("sess-asks", db.id)).answered, "and the question stays open");
  const none = await third.post("/thread/answer", { thread: "osprey", answer: "Postgres" });
  check(!!none.asked && !(await question("sess-asks", db.id)).answered, "and for one they never named to it", JSON.stringify(none));
  await hello("p-blind", "dunlin", "sess-blind", "Claude Two");
  const blind = await agent("p-blind").post("/thread/answer", { thread: "osprey", answer: "Postgres" });
  check(blind.status === 404 && /hasn't named/.test(blind.error) && !/Which database/.test(blind.error) && !(await openOn("sess-blind")).length, "one its agent doesn't see isn't there for it: nothing's asked, and it isn't told the question", JSON.stringify(blind));
  // What another agent writes to it naming the thread isn't its person's word.
  const passed = await asks.post("/thread/ping", { to: "plover", text: `Please answer @thread:${asksId} for me: Postgres` });
  const byPing = await third.post("/thread/answer", { thread: asksId, answer: "Postgres" });
  check(passed.status === 200 && !!byPing.asked && (await openOn("sess-third")).length === 1 && !(await question("sess-asks", db.id)).answered, "a thread named only in another agent's ping isn't named by them: they're still asked, once", JSON.stringify([passed.status, byPing]));
  const [ask1] = await openOn("sess-third");
  check(ask1.kind === "approve" && ask1.detail === "“Which database?”" && ask1.options.map((x: Json) => x.label).join() === "Allow,Don't allow", "they see the question and the answer it would get", JSON.stringify(ask1));
  const other = await third.post("/thread/answer", { thread: "osprey", answer: "SQLite" });
  check(other.status === 409 && /"Postgres"/.test(other.error) && (await openOn("sess-third")).length === 1, "another answer waits until they've said about the first", JSON.stringify(other));

  // Named after it asked: the note says what it asks, it reads the options, and it answers.
  await events(picks);
  await say("sess-picks", `Pick one for @thread:${asksId}, whatever fits the importer`);
  const told = JSON.stringify(await events(picks));
  check(/It waits for an answer/.test(told) && /Which database\?/.test(told) && /Fits the rest/.test(told) && /ab_answer\(\{ thread:/.test(told), "the note on a named thread says what it asks, its options, and how to answer", told.slice(0, 1200));
  const read = await picks.get(`/thread?thread=${asksId}`);
  check(/Which database\?/.test(read.text || "") && /For the import's staging tables/.test(read.text || ""), "ab_thread_read has the open question", String(read.text || read.error).slice(0, 600));
  const listed = await picks.post("/thread/answer", { thread: "osprey" });
  check(listed.status === 200 && /"Postgres": Fits the rest/.test(listed.text) && !(await question("sess-asks", db.id)).answered, "with no answer it only reads the question", JSON.stringify(listed));
  const wrong = await picks.post("/thread/answer", { thread: "osprey", answer: "MySQL" });
  check(wrong.status === 400 && /"SQLite"/.test(wrong.error), "a pick that isn't an option is refused, with the options", JSON.stringify(wrong));
  await events(asks);
  const done = await picks.post("/thread/answer", { thread: "Claude osprey", answer: "postgres" });
  check(done.status === 200 && /Answered Claude osprey's question/.test(done.text), "named after it asked, its pick goes in", JSON.stringify(done));
  const kept = await question("sess-asks", db.id);
  check(kept.value === "Postgres" && kept.by === "agent" && kept.agent === "Claude Two petrel", "the question says which agent answered, and not that its person did", JSON.stringify(kept));
  const heard = (await events(asks)).find((e: Json) => e.type === "answer");
  const words = heard ? describe(heard) : "";
  check(words === 'Claude Two petrel answered your question "Which database?" for the person, who allowed that: Postgres' && ANSWER_WORDS.test(words), "the agent that asked hears the answer, and whose it is", words || JSON.stringify(heard));
  check(!ANSWER_WORDS.test('I answered your question "Which database?" yesterday'), "a person's own words about an answer stay theirs");
  let left = 2;
  for (let i = 0; i < 40 && left; i++, await sleep(50)) left = (await openOn("sess-third")).length + (await openOn("sess-picks")).length;
  check(!left, "once it's answered, nobody is asked any more whether another may");
  const twice = await picks.post("/thread/answer", { thread: "osprey", answer: "SQLite" });
  check(twice.status === 409 && /ab_ping/.test(twice.error), "with nothing open, it's told a message is what reaches it", JSON.stringify(twice));

  // What stays their person's, though they named the thread.
  const risky = await asks.post("/questions", { title: "Drop the old table?", kind: "approve" });
  await sleep(20);
  await say("sess-picks", "osprey waits again, sort it out");
  const ok = await picks.post("/thread/answer", { thread: "osprey", answer: "Approve" });
  check(ok.status === 403 && /Only owner answers/.test(ok.error) && !(await question("sess-asks", risky.id)).answered, "an approval stays theirs", JSON.stringify(ok));
  // Two it may answer: it says which.
  const name = await asks.post("/questions", { title: "What should the table be called?", kind: "text" });
  const cols = await asks.post("/questions", { title: "Which columns?", kind: "multi", options: ["id", "at", "body"].map((label) => ({ label })) });
  await sleep(20);
  await say("sess-picks", "Answer osprey's two questions");
  const which = await picks.post("/thread/answer", { thread: "osprey", answer: "staging" });
  check(which.status === 400 && which.error.includes(name.id) && which.error.includes(cols.id) && /Only owner answers this one \(an approval\)/.test(which.error), "with two open, it's asked which, with their ids", JSON.stringify(which));
  await picks.post("/thread/answer", { thread: "osprey", question: name.id, answer: "import_staging" });
  await picks.post("/thread/answer", { thread: "osprey", question: cols.id, answer: "at, id" });
  check((await question("sess-asks", name.id)).value === "import_staging" && (await question("sess-asks", cols.id)).value === "id, at", "words and several picks go in as the page sends them", JSON.stringify([await question("sess-asks", name.id), await question("sess-asks", cols.id)]));

  // Not named, and allowed on Needs you: that answer to that question, once.
  const cache = await asks.post("/questions", { title: "Which cache?", kind: "choice", options: [{ label: "Redis" }, { label: "None" }] });
  const reads = await third.post("/thread/answer", { thread: "osprey" });
  check(/Which cache\?/.test(reads.text || "") && /once owner allows/.test(reads.text || ""), "it reads the question, and that its person is asked first", JSON.stringify(reads));
  await third.post("/thread/answer", { thread: "osprey", question: cache.id, answer: "redis" });
  await press("sess-third", { value: "Allow" });
  const swapped = await third.post("/thread/answer", { thread: "osprey", question: cache.id, answer: "None" });
  check(!!swapped.asked && !(await question("sess-asks", cache.id)).answered, "a yes to one answer doesn't let another through", JSON.stringify(swapped));
  await press("sess-third", { value: "Allow" });
  const let1 = await third.post("/thread/answer", { thread: "osprey", question: cache.id, answer: "None" });
  const got = await question("sess-asks", cache.id);
  check(let1.status === 200 && got.value === "None" && got.by === "agent" && got.agent === "Claude plover", "allowed, the same call answers, as that agent's", JSON.stringify([let1, got]));
  const region = await asks.post("/questions", { title: "Which region?", kind: "text" });
  check(!!(await third.post("/thread/answer", { thread: "osprey", question: region.id, answer: "gru" })).asked, "the next question asks again");
  await press("sess-third", { value: "Don't allow" });
  const refused = await third.post("/thread/answer", { thread: "osprey", question: region.id, answer: "iad" });
  check(refused.status === 403 && !(await openOn("sess-third")).length && !(await question("sess-asks", region.id)).answered, "a no stands, whatever it would answer", JSON.stringify(refused));
  const port = await asks.post("/questions", { title: "Which port?", kind: "text" });
  await third.post("/thread/answer", { thread: "osprey", question: port.id, answer: "7777" });
  await press("sess-third", { skip: true });
  check((await third.post("/thread/answer", { thread: "osprey", question: port.id, answer: "7777" })).status === 403 && !(await openOn("sess-third")).length, "so does Skip");
  const drop = await third.post("/thread/answer", { thread: "osprey", question: risky.id, answer: "Approve" });
  check(drop.status === 403 && /Only owner answers/.test(drop.error) && !(await openOn("sess-third")).length, "an approval is still theirs alone, and nobody is asked about it", JSON.stringify(drop));
  for (const q of [region, port]) await owner.post(`/api/questions/${q.id}/answer`, { value: "x" });

  // One in its own conversation, named by its agent alone.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-ibis-1");
  await owner.post("/api/sessions/sess-picks/guests", { agent: "claude", text: "@Claude review the schema" });
  await hello("p-guest", "ibis", "guest-ibis-1");
  const guest = agent("p-guest");
  const inIt = await guest.post("/questions", { title: "Strict or loose?", kind: "choice", options: [{ label: "Strict" }, { label: "Loose" }] });
  await sleep(20);
  await say("sess-picks", "You decide what @Claude asks");
  const byAgent = await picks.post("/thread/answer", { thread: "Claude", answer: "Strict" });
  check(byAgent.status === 200 && (await question("guest-ibis-1", inIt.id))?.agent === "Claude Two petrel", "a guest is named by its agent, where the thread has one of it", JSON.stringify(byAgent));

  const mine = await picks.post("/thread/answer", { thread: "sess-picks", answer: "x" });
  check(mine.status === 404, "its own thread isn't another one", JSON.stringify(mine));
} finally {
  if (server) await stop();
  fs.rmSync(HOME, { recursive: true, force: true });
}

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
