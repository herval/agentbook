#!/usr/bin/env node
// Peer-to-peer pings between agents sharing a thread (ab_ping), with no setting to turn them on: the server's hop
// budget and its reset on the person's message, the machine's gate (only words, queued, under its own header, its own
// hop cap, a duplicate refused, nothing unsigned where it takes only signed commands), and talks.
// Run: node test/thread-pings.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { applyGuest, PING_HEAD, PING_MAX_HOPS, PING_MAX_HOPS_LIMIT, pingFromLine, pingHeader, pingWords } from "../plugin/shared/guests.ts";
import type { State } from "../plugin/shared/types.ts";
import { makePasskey } from "./fake-passkey.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. The hop count, as the store keeps it ----------
{
  const st: Partial<State> = {};
  const at = new Date().toISOString();
  applyGuest(st, { t: "thread.ping_hops", host: "h1", hops: 3 }, at);
  check(st.thread_pings?.h1?.hops === 3, "thread.ping_hops keeps a thread's count with no grant before it");
  applyGuest(st, { t: "thread.ping_hops", host: "h1", hops: 0 }, at);
  check(!st.thread_pings?.h1, "a count back to 0 is dropped");
}

// ---------- 1b. What a ping says, for the page ----------
{
  const head = pingHeader({ id: "pg-1", from_post: "p-1", from_label: "wren", from_agent: "Codex", hop: 1, max_hops: 6 }, "h1", 6);
  const said = "The rows are 28 px now.\n\nSo is the header.";
  const whys = ['where Oscar named your thread: "Tell Claude curlew (the promo). Then ab_ping it"', "which Oscar allowed to message yours", "which started yours", "which you started", "answering your ping"];
  const left = whys.filter((why) => pingWords(`${head}\n\n${pingFromLine({ person: "Oscar", title: 'The "sheet" (v2), again', host: "h1", why, name: "Codex wren" })}\n\n${said}`) !== said);
  check(!left.length, "a ping reads as its sender's words alone, whatever let it write", left.join(" / "));
  check(pingWords(`${head}\n\n${said}`) === said && pingWords(said) === said, "one in the same conversation too");
}

// ---------- 2. The machine's gate ----------
{
  const gateHome = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ping-gate-"));
  fs.mkdirSync(path.join(gateHome, "cli"), { recursive: true });
  fs.writeFileSync(path.join(gateHome, "cli", "gate.json"), JSON.stringify({ owner: "owner" }));
  const gate = createGate({ home: gateHome });
  const makePingCmd = (id: string, extra: Record<string, unknown> = {}, max_hops = 2) => ({
    cid: `c-${id}`,
    kind: "post.deliver",
    by: "owner",
    args: { post: "p-target", text: "check the migration", ping: { id, from_post: "sess-host", from_label: "swallow", from_agent: "Claude", hop: 1, max_hops }, ...extra },
  });

  check(!!(await gate.check(makePingCmd("bad-1", { note: "injected" }))), "gate refuses a ping carrying a server note");
  check(!!(await gate.check(makePingCmd("bad-2", { files: [{ id: "f1", name: "x", size: 1, sha: "0" }] }))), "gate refuses a ping carrying files");
  check(!!(await gate.check(makePingCmd("bad-3", { ok: { envelope: { v: 1, kind: "thread.ping" } } }))), "gate refuses a ping carrying an old peer-ping grant");

  const cmd1 = makePingCmd("pg-1");
  const r1 = await gate.check(cmd1);
  check(r1 === null, "gate takes a ping with no grant", r1?.error);
  check((cmd1.args as Json).queue === true && PING_HEAD.test(cmd1.args.text) && cmd1.args.text.endsWith("check the migration"), "gate queues it and puts its own header on it");
  check(!!(await gate.check(makePingCmd("pg-1"))), "gate refuses a ping id twice");
  check((await gate.check(makePingCmd("pg-2"))) === null, "gate takes ping #2 (2/2)");
  const r3 = await gate.check(makePingCmd("pg-3"));
  check(!!r3 && /peer-ping limit/.test(r3.error), "gate holds its own hop cap whatever the server sends", r3?.error);
  check((await gate.check({ cid: "c-human", kind: "post.deliver", by: "owner", args: { post: "p-target", text: "looks good, keep going" } })) === null, "the person's message goes in");
  check((await gate.check(makePingCmd("pg-4"))) === null, "the person's message resets the gate's hop count");

  const big = makePingCmd("pg-big", {}, 1000);
  await gate.check({ cid: "c-human-2", kind: "post.deliver", by: "owner", args: { post: "p-target", text: "again" } });
  check((await gate.check(big)) === null && (big.args.ping as Json).max_hops === PING_MAX_HOPS_LIMIT, "gate caps the server's hop limit at its own", JSON.stringify(big.args.ping));
  fs.rmSync(gateHome, { recursive: true, force: true });

  // A machine that keeps its person's passkeys takes no ping: nothing they signed covers one.
  const signedHome = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ping-gate-signed-"));
  fs.mkdirSync(path.join(signedHome, "cli"), { recursive: true });
  const pk = makePasskey(-7, "hub-key");
  fs.writeFileSync(path.join(signedHome, "cli", "gate.json"), JSON.stringify({ owner: "owner", keys: [pk.record], origin: "https://hub.example", rp_id: "hub.example" }));
  const signedGate = createGate({ home: signedHome, hosted: () => true });
  const rs = await signedGate.check(makePingCmd("pg-signed"));
  check(!!rs && /passkey/.test(rs.error), "a machine that takes only signed commands refuses a ping", rs?.error);
  fs.rmSync(signedHome, { recursive: true, force: true });
}

// ---------- 3. End-to-end server + daemon tests (shared thread + talk) ----------
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pings-e2e-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(6800);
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

  // Host + guest thread.
  await req("POST", "/api/hello", { body: { proc: "p-host", label: "swallow", agent: "Claude", session_id: "sess-host", cwd: project } });
  const host = agent("p-host");
  const alone = await host.post("/thread/ping", { to: "ibis", text: "anyone?" });
  check(alone.status === 404, "ab_ping in a thread with no other agent says so", alone.error);

  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-ibis-1");
  await owner.post("/api/sessions/sess-host/guests", { agent: "claude", text: "@Claude review the schema" });
  await req("POST", "/api/hello", { body: { proc: "p-guest", label: "ibis", agent: "Claude", session_id: "guest-ibis-1", cwd: project } });
  const guest = agent("p-guest");

  check((await owner.post("/api/sessions/sess-host/ping", { allow: true })).status === 404, "there's no peer-ping setting to change");
  const ctx = await host.get("/context");
  check(/ab_ping/.test(ctx.text || ""), "an agent with another in its thread is told about ab_ping", ctx.text);

  // Host pings guest right away (hop 1).
  const p1 = await host.post("/thread/ping", { to: "ibis", text: "please check the foreign key index" });
  check(p1.status === 200 && p1.hop === 1 && p1.max_hops === PING_MAX_HOPS, "host pings guest with nothing turned on (hop 1)", JSON.stringify(p1));
  const gEvents = (await guest.get("/events?ack=1")).events || [];
  const gMsg = gEvents.find((e: Json) => e.event?.type === "message");
  check(gMsg && PING_HEAD.test(gMsg.event.text) && gMsg.event.text.includes("please check the foreign key index") && gMsg.event.ping?.from_label === "swallow", "guest gets it under the peer header, with who sent it", JSON.stringify(gMsg));

  // Guest pings host back (hop 2).
  const p2 = await guest.post("/thread/ping", { to: "swallow", text: "index looks missing on user_id" });
  check(p2.status === 200 && p2.hop === 2, "guest pings host back (hop 2)", JSON.stringify(p2));
  const hEvents = (await host.get("/events?ack=1")).events || [];
  const hMsg = hEvents.find((e: Json) => e.event?.type === "message");
  check(hMsg && PING_HEAD.test(hMsg.event.text) && hMsg.event.ping?.from_label === "ibis", "host gets the guest's ping under the peer header");

  // Up to the cap, then 429.
  for (let i = 3; i <= PING_MAX_HOPS; i++) {
    const r = await host.post("/thread/ping", { to: "ibis", text: `nudge ${i}` });
    check(r.status === 200 && r.hop === i, `ping ${i}/${PING_MAX_HOPS} goes`, JSON.stringify(r));
  }
  const over = await host.post("/thread/ping", { to: "ibis", text: "one more thing" });
  check(over.status === 429 && /limit/.test(over.error), "the hop budget stops ping-pong", over.error);

  const detail = await owner.get("/api/sessions/sess-host");
  check(!("ping" in detail) && detail.messages?.some((m: Json) => m.via === "ping" && m.ping?.from_label === "swallow"), "the thread shows the pings, and no ping setting", JSON.stringify(Object.keys(detail)));

  // The person's message resets the budget.
  await owner.post("/api/sessions/sess-host/messages", { text: "go ahead and add the index" });
  await host.get("/events?ack=1");
  const p4 = await host.post("/thread/ping", { to: "ibis", text: "added the index, please re-check" });
  check(p4.status === 200 && p4.hop === 1, "the person's message resets the hop budget", JSON.stringify(p4));
  await guest.get("/events?ack=1");

  // A guest that joins later can be pinged at once.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-wren-1");
  await owner.post("/api/sessions/sess-host/guests", { agent: "claude", text: "@Claude check tests" });
  await req("POST", "/api/hello", { body: { proc: "p-guest-2", label: "wren", agent: "Claude", session_id: "guest-wren-1", cwd: project } });
  const toWren = await host.post("/thread/ping", { to: "wren", text: "run tests now" });
  check(toWren.status === 200 && toWren.hop === 2, "a guest that joined later is pinged with nothing to update", JSON.stringify(toWren));

  // The person names the thread's own agent: it's told that's itself, and its ping can't start another of it beside it
  // (two Claudes on one machine telling each other they're the same).
  await req("POST", "/api/hello", { body: { proc: "p-self", label: "puffin", agent: "Claude", session_id: "sess-self", cwd: project } });
  const puffin = agent("p-self");
  await owner.post("/api/sessions/sess-self/messages", { text: "Fix it here, and you too @agent:claude" });
  const selfTold = JSON.stringify((await puffin.get("/events?ack=1")).events || []);
  check(/it's you, this thread's own agent/.test(selfTold) && !/ab_ping\(\{ to: \\"agent:/.test(selfTold), "the note on the thread's own agent says it's itself, with no ab_ping to it", selfTold.slice(0, 800));
  const selfPing = await puffin.post("/thread/ping", { to: "agent:claude", text: "can you do it on your machine?" });
  check(selfPing.status === 409 && /is you/.test(selfPing.error) && !selfPing.guest, "a ping to the sender's own agent on its machine is refused", JSON.stringify(selfPing));
  check(!((await owner.get("/api/sessions/sess-self")).guests || []).length, "and brings nothing in");

  // An agent the person named for context (@agent:<id>) isn't in the thread: the agent's ping brings it in as a guest.
  // The thread is another agent's (Claude Two), so the one named is Claude, not itself.
  await req("POST", "/api/hello", { body: { proc: "p-solo", label: "barbet", agent: "Claude Two", session_id: "sess-solo", cwd: project } });
  const solo = agent("p-solo");
  const unnamed = await solo.post("/thread/ping", { to: "agent:claude", text: "hi" });
  check(unnamed.status === 409 && /can start it/.test(unnamed.error) && !unnamed.guest, "a ping to an agent of theirs in a thread they haven't written in yet brings nothing in", JSON.stringify(unnamed));
  const nobody = await solo.post("/thread/ping", { to: "nobody", text: "hi" });
  check(nobody.status === 404 && /Claude \(agent:/.test(nobody.error), "a ping to no agent of theirs lists the ones it could bring in", nobody.error);
  // Named by this page's id, "claude": what's kept names it by its machine, "<machine>~claude", as every page of the
  // person's reads it (another page calls this machine's Claude "<machine>~claude", and its own "claude").
  const machine = (await owner.get("/api/sessions/sess-solo")).machine;
  const said = `Say hi to @agent:${machine}~claude`;
  await owner.post("/api/sessions/sess-solo/messages", { text: "Say hi to @agent:claude" });
  const kept = ((await owner.get("/api/sessions/sess-solo")).messages || []).find((m: Json) => m.from === "human");
  check(!!machine && kept?.text === said, "the person's @agent:<id> is kept named by its machine", JSON.stringify(kept));
  const told = JSON.stringify((await solo.get("/events?ack=1")).events || []);
  check(told.includes(`ab_ping({ to: \\"agent:${machine}~claude\\"`), "the note says ab_ping reaches it by its machine and id, which any page of theirs reads the same", told.slice(0, 800));
  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-pinged-1");
  const brought = await solo.post("/thread/ping", { to: `agent:${machine}~claude`, text: "hi from barbet" });
  check(brought.status === 200 && brought.hop === 1 && brought.guest && /brought it in as a guest/.test(brought.text), "the ping brings the named agent in as a guest", JSON.stringify(brought));
  const calls = fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8");
  const pingedStart = calls.trim().split("\n").map((l) => JSON.parse(l)).filter((c) => JSON.stringify(c).includes("hi from barbet"));
  check(pingedStart.length === 1 && /Peer message from Claude Two barbet/.test(JSON.stringify(pingedStart[0])) && JSON.stringify(pingedStart[0]).includes("Claude Two barbet brought you into"), "it's told the ping, under the peer header, and who brought it in", calls.slice(-1500));
  check(String(pingedStart[0]?.args?.[0] || "").startsWith(`${said}\n\n`), "it starts with what the person wrote that named it, so the ping isn't shown as theirs", JSON.stringify(pingedStart[0]).slice(0, 300));
  const soloDetail = await owner.get("/api/sessions/sess-solo");
  check(soloDetail.guests?.length === 1, "the thread lists it as its guest", JSON.stringify(soloDetail.guests));
  await req("POST", "/api/hello", { body: { proc: "p-pinged", label: "kite", agent: "Claude", session_id: "guest-pinged-1", cwd: project } });
  const again = await solo.post("/thread/ping", { to: "agent:claude", text: "and again" });
  check(again.status === 200 && again.hop === 2 && !again.guest, "a second ping to it reaches the guest it is now, rather than bringing in another", JSON.stringify(again));
  const kiteEvents = JSON.stringify((await agent("p-pinged").get("/events?ack=1")).events || []);
  check(kiteEvents.includes("and again"), "the guest gets the second ping", kiteEvents.slice(0, 600));

  // An agent the person didn't name at all: the thread's agent pings it by its name, and it joins as a guest, starting
  // with what the person last wrote there (theirs), told the ping as a peer's.
  await req("POST", "/api/hello", { body: { proc: "p-solo2", label: "heron", agent: "Claude Two", session_id: "sess-solo2", cwd: project } });
  const heron = agent("p-solo2");
  const asked = "Can you get a second opinion on the schema?";
  await owner.post("/api/sessions/sess-solo2/messages", { text: asked });
  await heron.get("/events?ack=1");
  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-unnamed-1");
  const byName = await heron.post("/thread/ping", { to: "Claude", text: "second opinion on the schema, please" });
  check(byName.status === 200 && byName.hop === 1 && byName.guest && /last wrote here/.test(byName.text) && !/named it here/.test(byName.text), "a ping by name brings in an agent of theirs nobody named", JSON.stringify(byName));
  const unnamedStart = fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((c) => JSON.stringify(c).includes("second opinion on the schema, please"));
  const startSaid = JSON.stringify(unnamedStart[0] || {});
  check(unnamedStart.length === 1 && String(unnamedStart[0]?.args?.[0] || "").startsWith(`${asked}\n\n`) && /Peer message from Claude Two heron/.test(startSaid) && !/where owner named you/.test(startSaid), "it starts with what the person last wrote, told the ping, and not that they named it", startSaid.slice(0, 600));
  check(((await owner.get("/api/sessions/sess-solo2")).guests || []).length === 1, "and the thread lists it as its guest");

  // Another thread of the person's they named, by its name or @thread:<id>, gets the ping in its own conversation.
  await req("POST", "/api/hello", { body: { proc: "p-x1", label: "petrel", agent: "Claude", session_id: "sess-x1", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "p-x2", label: "osprey", agent: "Claude", session_id: "sess-x2", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "p-x3", label: "plover", agent: "Claude", session_id: "sess-x3", cwd: project } });
  const x1 = agent("p-x1");
  const x2 = agent("p-x2");
  const x3 = agent("p-x3");
  const askedX = "Tell osprey to rebase on main before deploying";
  await owner.post("/api/sessions/sess-x1/messages", { text: askedX });
  await x1.get("/events?ack=1");
  const passed = await x1.post("/thread/ping", { to: "osprey", text: "main has the web edits now: rebase before you deploy" });
  const x2Id = (await owner.get("/api/sessions/sess-x2")).id;
  check(passed.status === 200 && passed.hop === 1 && passed.thread === x2Id && /own thread/.test(passed.text), "a thread the person named by its name gets the ping", JSON.stringify(passed));
  const x2Msg = ((await x2.get("/events?ack=1")).events || []).find((e: Json) => e.event?.type === "message");
  const x2Text = String(x2Msg?.event?.text || "");
  check(PING_HEAD.test(x2Text) && x2Text.includes(askedX) && x2Text.includes("rebase before you deploy") && x2Msg.event.ping?.from_label === "petrel", "it hears it under the peer header, with what the person wrote that named it", x2Text.slice(0, 600));
  check(pingWords(x2Text) === "main has the web edits now: rebase before you deploy", "and the page shows only what was sent", pingWords(x2Text).slice(0, 600));
  check(!(await owner.get("/api/sessions/sess-x2")).guests?.length && !(await owner.get("/api/sessions/sess-x1")).guests?.length, "neither thread joins the other");
  const answered = await x2.post("/thread/ping", { to: "petrel", text: "rebased, deploying from my branch" });
  check(answered.status === 200 && answered.hop === 2, "the thread it reached answers with a ping of its own (hop 2)", JSON.stringify(answered));
  const x1Text = JSON.stringify((await x1.get("/events?ack=1")).events || []);
  check(x1Text.includes("rebased, deploying from my branch") && x1Text.includes("answering your ping"), "the answer reaches the thread that pinged", x1Text.slice(0, 600));
  check(/ab_ping\(\{ to: "Claude petrel"/.test(x2Text), "it's told to answer by the thread's whole name", x2Text.slice(0, 600));
  const byWhole = await x2.post("/thread/ping", { to: "Claude petrel", text: "and by its whole name" });
  check(byWhole.status === 200 && byWhole.hop === 3, "an answer by the thread's whole name reaches it too", JSON.stringify(byWhole));
  const x3Unnamed = await x2.post("/thread/ping", { to: "plover", text: "hi" });
  check(!!x3Unnamed.asked && !(await x3.get("/events?ack=1")).events?.length, "the thread it reached can't ping a thread the person never named to it without asking them", JSON.stringify(x3Unnamed));
  const x3Id = (await owner.get("/api/sessions/sess-x3")).id;
  await owner.post("/api/sessions/sess-x1/messages", { text: `Ask @thread:${x3Id} what it's waiting on` });
  await x1.get("/events?ack=1");
  const byMention = await x1.post("/thread/ping", { to: x3Id, text: "what are you waiting on?" });
  check(byMention.status === 200 && byMention.thread === x3Id, "a thread named with @thread:<id> gets the ping too", JSON.stringify(byMention));
  check(JSON.stringify((await x3.get("/events?ack=1")).events || []).includes("what are you waiting on?"), "and hears it");
  for (let i = byMention.hop + 1; i <= PING_MAX_HOPS; i++) await x1.post("/thread/ping", { to: "osprey", text: `nudge ${i}` });
  const crossOver = await x2.post("/thread/ping", { to: "petrel", text: "one more" });
  check(crossOver.status === 429, "the two threads share the hop budget", JSON.stringify(crossOver));

  // A thread they didn't name there: nothing goes until they allow it, on Needs you.
  await req("POST", "/api/hello", { body: { proc: "p-y1", label: "curlew", agent: "Claude", session_id: "sess-y1", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "p-y2", label: "dunlin", agent: "Claude", session_id: "sess-y2", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "p-y3", label: "siskin", agent: "Claude", session_id: "sess-y3", cwd: project } });
  const y1 = agent("p-y1");
  const y2 = agent("p-y2");
  const y3 = agent("p-y3");
  const heard = async (a: ReturnType<typeof agent>) => JSON.stringify((await a.get("/events?ack=1")).events || []);
  const openOn = async (id: string): Promise<Json[]> => ((await owner.get(`/api/sessions/${id}`)).questions || []).filter((q: Json) => !q.answered);
  const nobodyHere = await y1.post("/thread/ping", { to: "phoenix", text: "hi" });
  check(nobodyHere.status === 404 && !(await openOn("sess-y1")).length, "a ping to no thread of theirs still says so, and asks nothing", JSON.stringify(nobodyHere));
  const first = await y1.post("/thread/ping", { to: "dunlin", text: "take the lost calls" });
  check(first.status === 200 && !!first.asked?.question && !first.hop, "a ping to a thread the person didn't name asks them", JSON.stringify(first));
  check(!(await heard(y2)).includes("take the lost calls"), "and nothing reaches that thread yet");
  const [q1] = await openOn("sess-y1");
  check(q1?.kind === "approve" && q1.title === "Message Claude dunlin?" && q1.preview === "take the lost calls" && q1.options.map((x: Json) => x.label).join() === "Allow,Don't allow", "the question names the thread and shows the message", JSON.stringify(q1));
  check((await y1.post("/thread/ping", { to: "Claude dunlin", text: "take the lost calls, please" })).asked && (await openOn("sess-y1")).length === 1, "pinged again while it's open, there's one question");
  const [q2] = await openOn("sess-y1");
  check(q2.preview === "take the lost calls, please" && q2.key === q1.key, "with the latest message", JSON.stringify(q2));
  // An agent's own question by that key, and its own answer to it, allow nothing.
  await y3.post("/questions", { title: "Shall I go on?", kind: "approve", key: q2.key, options: ["Allow", "No"] });
  const [forged] = await openOn("sess-y3");
  await owner.post(`/api/questions/${forged.id}/answer`, { value: "Allow" });
  check(!!(await y3.post("/thread/ping", { to: "dunlin", text: "hi" })).asked, "a yes to another question, by the same key, lets nothing through");
  await owner.post(`/api/questions/${(await openOn("sess-y3"))[0].id}/answer`, { value: "Don't allow" });
  const denied = await y3.post("/thread/ping", { to: "dunlin", text: "hi" });
  check(denied.status === 403 && /didn.t allow/.test(denied.error) && !(await openOn("sess-y3")).length, "a no stands: the next ping is refused, and asks nothing", JSON.stringify(denied));
  await stop();
  await start();
  for (const [proc, label] of [["p-y1", "curlew"], ["p-y2", "dunlin"], ["p-y3", "siskin"]]) await req("POST", "/api/hello", { body: { proc, label, agent: "Claude", session_id: proc.replace("p-", "sess-"), cwd: project } });
  const yes = await owner.post(`/api/questions/${q2.id}/answer`, { value: "Allow" });
  check(yes.status === 200 && /Allow/.test(await heard(y1)), "Allow, pressed after a restart, reaches the thread that asked", JSON.stringify(yes));
  const sent = await y1.post("/thread/ping", { to: "dunlin", text: "take the lost calls, please" });
  check(sent.status === 200 && sent.hop === 1 && /owner let you message/.test(sent.text), "and the same ping goes", JSON.stringify(sent));
  const y2Heard = await heard(y2);
  check(y2Heard.includes("take the lost calls, please") && y2Heard.includes("which owner allowed to message yours"), "that thread hears it, and that the person allowed it", y2Heard.slice(0, 600));
  check((await y1.post("/thread/ping", { to: "dunlin", text: "and the logs" })).hop === 2 && !(await openOn("sess-y1")).length, "a later one goes without asking");
  check((await y2.post("/thread/ping", { to: "curlew", text: "on it" })).hop === 3, "and that thread can answer");
  check(!!(await y2.post("/thread/ping", { to: "siskin", text: "hi" })).asked, "the yes is for the one thread that asked");
  await owner.post("/api/sessions/sess-y3/messages", { text: "Tell dunlin the build is green" });
  check((await y3.post("/thread/ping", { to: "dunlin", text: "the build is green" })).status === 200, "naming the thread lets it through, whatever was said before");

  // Talk (a thread of the person's own) with two guests.
  const talk = await owner.post("/api/talks", { text: "Compare two approaches" });
  fs.writeFileSync(path.join(FAKE, "next.txt"), "talk-a");
  await owner.post(`/api/talks/${talk.id}/send`, { mid: talk.mid, agent: "claude" });
  await req("POST", "/api/hello", { body: { proc: "p-ta", label: "lark", agent: "Claude", session_id: "talk-a", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "p-tb", label: "tern", agent: "Claude", session_id: "talk-b", cwd: project } });
  await owner.post(`/api/talks/${talk.id}/send`, { mid: talk.mid, join: "talk-b" });
  const talkA = agent("p-ta");
  const talkB = agent("p-tb");
  await talkB.get("/events?ack=1");

  check((await owner.post(`/api/talks/${talk.id}/ping`, { allow: true })).status === 404, "a talk has no peer-ping setting either");
  const talkPing = await talkA.post("/thread/ping", { to: "tern", text: "what do you think of option B?" });
  check(talkPing.status === 200 && talkPing.hop === 1, "talk guest pings another talk guest", JSON.stringify(talkPing));
  const tbEvents = (await talkB.get("/events?ack=1")).events || [];
  check(tbEvents.some((e: Json) => e.event?.type === "message" && e.event.ping?.from_label === "lark"), "talk target receives the ping with who sent it");
} finally {
  if (server) await stop();
  fs.rmSync(HOME, { recursive: true, force: true });
}

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
