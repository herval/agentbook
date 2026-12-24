#!/usr/bin/env node
// Rivet: Pi Durable agents that run as Rivet Actors (@rivet-dev/pi), against a stand-in for a Rivet endpoint
// (fake-rivet.ts). It connects with an endpoint, a namespace and a token that stays on the machine, starts a thread as
// an actor of its own, shows what its agent says and the tools it ran, steers a run with what you write, stops it,
// says why a run ended without an answer, and a restart of agentbook-cli neither loses nor repeats anything.
// Run: node test/rivet.ts

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { ACTOR, fakeRivet, NAMESPACE, POOL, TOKEN } from "./fake-rivet.ts";
import type { Json } from "./harness-types.ts";
import { parseEndpoint } from "../plugin/cli/runtimes/rivet/rivet.ts";
import { RUNTIMES } from "../plugin/shared/runtimes.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-rivet-"));
const PORT = testPort(7960, 30);
const URL_ = `http://127.0.0.1:${PORT}`;
const rivet = await fakeRivet();
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_RIVET_POLL_MS: "60" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_RIVET", "CLAUDE_JOB_DIR"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let COOKIE = "";
const req = (p: string, opts: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}) => fetch(URL_ + p, { ...opts, headers: { ...(opts.headers || {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
const get = async (p: string): Promise<Json> => {
  const r = await req(p);
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};
const post = async (p: string, body: unknown = {}): Promise<Json> => {
  const r = await req(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};
const state = () => stateOf(get);
const detail = (id) => get(`/api/sessions/${encodeURIComponent(id)}`);
const until = async <T>(fn: () => T | Promise<T>, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(40);
  }
};
const thread = async (id) => (await state()).sessions.find((x) => x.id === id);
const said = (id, text) => until(async () => (await detail(id)).messages?.find((m) => m.from === "agent" && (text instanceof RegExp ? text.test(m.text) : m.text === text)));
const threadOf = (agent, lid) => until(async () => (await state()).sessions.find((x) => x.agent === agent && x.launch === lid)?.id);
const actions = (key: string, name: string) => rivet.calls.filter((c) => c.query["rvt-key"] === key && c.path.endsWith(`/action/${name}`));

let serverLog = "";
let server: Agentbook;
async function startServer() {
  server = spawnAgentbook({ env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  for (let i = 0; i < 400; i++) {
    try {
      if ((await fetch(URL_ + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
async function stopServer() {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
}

try {
  // ---------- an endpoint, as it's pasted ----------
  const e = parseEndpoint(`https://${NAMESPACE}:${TOKEN}@api.rivet.example/`);
  check(e.url === "https://api.rivet.example" && e.namespace === NAMESPACE && e.token === TOKEN, "Rivet's own form of an endpoint gives its address, namespace and token apart");
  check(parseEndpoint("http://localhost:6420").namespace === undefined && parseEndpoint("http://localhost:6420").token === undefined, "and the address alone carries neither");
  check(/http or https/.test(String(((): unknown => { try { return parseEndpoint("ftp://x"); } catch (err) { return err.message; } })())), "an endpoint that isn't http is refused");

  await startServer();
  const setup = await fetch(URL_ + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- connecting ----------
  const before = Object.fromEntries(((await get("/api/runtimes")).runtimes || []).map((x) => [x.kind, x]));
  check(before.rivet?.status === "Not connected" && before.rivet.remote, "Add agents lists Rivet, not connected");
  check(!(await state()).agents.some((a) => a.id === "rivet"), "it isn't an agent of yours until it's connected");
  const wrong = await post("/api/remote-agents", { vendor: "rivet", url: `${rivet.url}`, key: "sk_wrong", actor: ACTOR });
  check(wrong.status === 403 && /refused the key/.test(JSON.stringify(wrong)), `a wrong token is refused (${wrong.status})`);
  const lost = await post("/api/remote-agents", { vendor: "rivet", url: "http://127.0.0.1:9", actor: ACTOR });
  check(lost.status >= 400 && /Can't reach Rivet/.test(JSON.stringify(lost)), "and an endpoint that doesn't answer");
  const noNs = await post("/api/remote-agents", { vendor: "rivet", url: rivet.url.replace("http://", `http://nosuchns:${TOKEN}@`), actor: ACTOR, pool: POOL });
  check(noNs.status === 502 && /has no namespace nosuchns/.test(JSON.stringify(noNs)), `nor a namespace it doesn't have (${noNs.status} ${JSON.stringify(noNs.error || noNs)})`);
  const notRivet = await post("/api/remote-agents", { vendor: "rivet", url: URL_, actor: ACTOR });
  check(notRivet.status >= 400 && !notRivet.connection?.connected, `nor an address that isn't a Rivet endpoint (${notRivet.status})`);
  check(!fs.existsSync(path.join(HOME, "cli", "rivet.json")) || !/sk_wrong|nosuchns/.test(fs.readFileSync(path.join(HOME, "cli", "rivet.json"), "utf8")), "none of them is kept");
  // The endpoint in Rivet's own form: its namespace and token come out of it, and the address kept has neither.
  const withCreds = rivet.url.replace("http://", `http://${NAMESPACE}:${TOKEN}@`);
  const ok = await post("/api/remote-agents", { vendor: "rivet", url: withCreds, actor: ACTOR, pool: POOL });
  check(ok.status === 200 && ok.connection?.connected && ok.connection.url === rivet.url && ok.connection.namespace === NAMESPACE && ok.connection.actor === ACTOR && ok.connection.pool === POOL && ok.connection.token === true, "the right one connects, its namespace and token taken out of the endpoint");
  check(!JSON.stringify(ok).includes(TOKEN), "and the answer doesn't carry the token");
  check(rivet.calls.some((c) => c.path === "/actors" && c.auth === `Bearer ${TOKEN}` && c.query.namespace === NAMESPACE && c.query.name === ACTOR), "connecting reads the control plane's list of its actors, which makes nothing");
  const file = path.join(HOME, "cli", "rivet.json");
  check((fs.statSync(file).mode & 0o777) === 0o600, "the token is in a file only you can read");
  const seen = await get("/api/remote-agents");
  check(!JSON.stringify(seen).includes(TOKEN) && seen.rivet?.url === rivet.url, "reading the connection never gives the token back");
  check(RUNTIMES.rivet.setup.fields.flatMap((f) => [f.saved, f.now]).filter(Boolean).every((k) => Object.hasOwn(seen.rivet || {}, k)), "and it has every field its form names");
  const agent = await until(async () => (await state()).agents.find((a) => a.id === "rivet"));
  check(agent?.kind === "rivet", "connected, it's an agent of yours");

  // ---------- a thread ----------
  const lid = (await post("/api/launch", { prompt: "Write isPalindrome and test it", agent: "rivet" })).lid;
  const id = await threadOf("rivet", lid);
  const key = String(id || "");
  const a = rivet.actors.get(key);
  check(key === `agentbook-${lid}` && !!a, "a thread starts an actor of its own, keyed by its launch");
  check(actions(key, "harness.root")[0]?.query["rvt-method"] === "getOrCreate" && actions(key, "harness.root")[0]?.query["rvt-runner"] === POOL && actions(key, "harness.root")[0]?.query["rvt-crash-policy"] === "sleep" && actions(key, "harness.root")[0]?.token === TOKEN, "made with getOrCreate on its pool's runners, asleep after a crash, with its token");
  check(a?.submitted[0]?.content === "Write isPalindrome and test it" && a.submitted[0].requestId === lid && a.submitted[0].type === "input", "your prompt is submitted to its root conversation, deduped by its start");
  const t = await thread(id);
  check(t?.rt?.name === "Rivet" && t.rt.remote && t.state === "working", `its thread is working (${JSON.stringify({ state: t?.state, rt: t?.rt })})`);
  check(rivet.calls.filter((c) => c.query["rvt-key"] === key && c.path.includes("/action/") && !c.path.endsWith("/harness.root")).every((c) => c.query["rvt-method"] === "get"), "after it's made, every call only gets it, so a gone actor isn't made again empty");
  rivet.call(key, "call-1", "write", { path: "palindrome.ts", content: "export const isPalindrome = (s) => s === [...s].reverse().join('');\n" });
  rivet.result(key, "call-1", "write", "Wrote palindrome.ts");
  rivet.call(key, "call-2", "bash", { command: "npx vitest run" });
  rivet.result(key, "call-2", "bash", "1 failed", true);
  rivet.say(key, "Wrote it. One test fails on mixed case.");
  check(await said(id, "Wrote it. One test fails on mixed case."), "what it says shows on its thread");
  const steps = await until(async () => {
    const s = (await get(`/api/sessions/${encodeURIComponent(id)}/steps`)).steps || [];
    return s.filter((x) => x.kind === "tool").length >= 2 ? s : null;
  });
  const write = steps?.find((x) => x.id === "call-1");
  const bash = steps?.find((x) => x.id === "call-2");
  check(!!write?.done && !write.error && /palindrome\.ts/.test(write.title || ""), `its tool calls are steps (${JSON.stringify(write)})`);
  check(!!bash?.done && /1 failed/.test(bash.error || ""), "and one that failed says why");
  check((await detail(id)).messages.filter((m) => m.from === "human").length === 1, "your prompt shows once");

  // Mid-run, what you write steers it.
  await post(`/api/sessions/${id}/messages`, { text: "Ignore case too" });
  check(await until(() => a.submitted.some((d) => d.content === "Ignore case too" && d.whenBusy === "steer")), "a message mid-run steers it");
  check((await detail(id)).messages.filter((m) => m.text === "Ignore case too").length === 1, "and shows once");
  rivet.say(key, "Done: all tests pass.");
  rivet.end(key);
  check(await until(async () => (await thread(id))?.state === "idle"), "a run that ends leaves it idle");
  await sleep(150);
  const quiet = rivet.calls.length;
  await sleep(300);
  check(rivet.calls.length === quiet, "and nothing asks it anything while it waits for you");

  // A run that ends without an answer says why, once.
  await post(`/api/sessions/${id}/messages`, { text: "Now add docs" });
  check(await until(async () => (await thread(id))?.state === "working"), "a message starts another run");
  rivet.end(key, "model_error", "overloaded");
  check(await said(id, /Rivet stopped: model error: overloaded/), "a run that fails says why on its thread");
  check(await until(async () => (await thread(id))?.state === "idle"), "and is idle after");

  // Stop.
  await post(`/api/sessions/${id}/messages`, { text: "Try again" });
  await until(async () => (await thread(id))?.state === "working");
  const stopped = await post(`/api/sessions/${id}/stop`);
  check(stopped.status === 200 && actions(key, "conversation.abort").length === 1, "Stop aborts its conversation");
  check(await until(async () => (await thread(id))?.state === "idle"), "and it's idle, with no failure to tell");
  check(!(await detail(id)).messages.some((m) => /stopped: aborted/.test(m.text || "")), "as you stopped it");

  // Two threads more: one that answered, and one whose run goes on.
  const lid2 = (await post("/api/launch", { prompt: "Name three birds", agent: "rivet" })).lid;
  const id2 = await threadOf("rivet", lid2);
  await until(() => rivet.actors.get(id2)?.submitted.length);
  rivet.say(id2, "Wren, heron, kite.");
  rivet.end(id2);
  check(await said(id2, "Wren, heron, kite."), "a second thread's first reply shows on that thread");
  const lid3 = (await post("/api/launch", { prompt: "Count to ten", agent: "rivet" })).lid;
  const id3 = await threadOf("rivet", lid3);
  await until(() => rivet.actors.get(id3)?.submitted.length);
  rivet.say(id3, "One to nine.");
  await said(id3, "One to nine.");

  // A restart neither loses nor repeats anything.
  await post(`/api/sessions/${id}/messages`, { text: "One more thing" });
  await until(async () => (await thread(id))?.state === "working");
  await stopServer();
  rivet.say(key, "Said while agentbook-cli was down.");
  rivet.say(id3, "Ten.");
  rivet.end(id3);
  await startServer();
  check(await said(id, "Said while agentbook-cli was down."), "what it said while agentbook-cli was down shows when it's back");
  check(await said(id3, "Ten."), "on the thread it said it on");
  check(await until(async () => (await thread(id3))?.state === "idle"), "a thread whose run ended meanwhile is idle");
  const texts = async (x: string) => (await detail(x)).messages.map((m) => m.text).join(" | ");
  const [second, third] = [await texts(id2), await texts(id3)];
  check(second === "Name three birds | Wren, heron, kite." && third === "Count to ten | One to nine. | Ten.", `and each thread keeps its own messages, though every actor numbers them from 1 (${second}; ${third})`);
  const all = (await detail(id)).messages;
  const once = (text) => all.filter((m) => m.text === text).length === 1;
  check(once("Write isPalindrome and test it") && once("Ignore case too") && once("Done: all tests pass.") && once("One more thing") && all.filter((m) => /model error/.test(m.text || "")).length === 1, "and nothing comes twice");

  // A gone actor is a thread that's over.
  rivet.end(key);
  rivet.actors.delete(key);
  await post(`/api/sessions/${id}/messages`, { text: "Still there?" }).catch(() => null);
  check(await until(async () => (await thread(id))?.state === "done"), "an actor that's gone is a thread that's over");

  // ---------- the CLI ----------
  const cli = (args: string[], input?: string) =>
    new Promise<{ status: number | string; stdout: string; stderr: string }>((resolve) => {
      const child = execFile(process.execPath, [path.join(TEST, "..", "plugin", "cli", "main.mjs"), "remote", ...args], { env, encoding: "utf8", timeout: 20000 }, (err, stdout, stderr) => resolve({ status: err ? err.code || 1 : 0, stdout, stderr }));
      child.stdin.end(input);
    });
  check((await cli(["connect", "rivet", "--url", withCreds])).status !== 0, "agentbook-cli refuses a token in --url, where a shell's history would keep it");
  const viaCli = await cli(["connect", "rivet", "--url", rivet.url.replace("http://", `http://${NAMESPACE}@`), "--actor", ACTOR, "--pool", POOL], `${TOKEN}\n`);
  check(viaCli.status === 0 && /rivet is connected/.test(viaCli.stdout) && !viaCli.stdout.includes(TOKEN), `and connects with its token on stdin (${viaCli.stdout.trim() || viaCli.stderr.trim()})`);
  const off = await post("/api/remote-agents", { vendor: "rivet", disconnect: true });
  check(off.connection?.connected === false && !fs.readFileSync(file, "utf8").includes(TOKEN), "disconnecting forgets the token");
} catch (err) {
  failures++;
  console.log(`FAIL  ${err.stack}`);
} finally {
  server?.kill("SIGTERM");
  rivet.close();
  await sleep(200);
  fs.rmSync(HOME, { recursive: true, force: true });
}
if (failures) console.log(serverLog.split("\n").slice(-25).join("\n"));
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
