#!/usr/bin/env node
// Peer-to-peer pings between agents sharing a thread: passkey-signed thread.ping grants (hosted and cross-machine
// linked), local gate enforcement (target post, hop budget, human-turn reset, extra-field stripping, untrusted framing,
// persistent revocation), ab_ping MCP delivery, and talks. Run: node test/thread-pings.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { pingOkRefusal } from "../plugin/cli/signatures.ts";
import { applyGuest, PING_HEAD } from "../plugin/shared/guests.ts";
import type { PingOkEnvelope, State } from "../plugin/shared/types.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. Signature & reducer unit tests ----------
{
  const site = { origin: "https://agentbook.test", rpId: "agentbook.test" };
  const pk = makePasskey(-7, "primary");
  const other = makePasskey(-7, "other");
  const now = Date.now();
  const base: PingOkEnvelope = {
    v: 1,
    kind: "thread.ping",
    host: "sess-host",
    version: 2,
    allow: true,
    targets: [
      { machine: "m-host", post: "sess-host" },
      { machine: "m-remote", post: "sess-guest" },
    ],
    max_hops: 4,
    at: new Date(now - 1000).toISOString(),
    expires: new Date(now + 3600e3).toISOString(),
  };
  const pinned = { keys: [pk.record], origin: site.origin, rpId: site.rpId };
  const ok = { envelope: base, sig: signPayload(pk, base, site) };

  check(pingOkRefusal(ok, { machine: "m-host", post: "sess-host", now }, pinned) === null, "valid passkey-signed thread.ping holds for host target");
  check(pingOkRefusal(ok, { machine: "m-remote", post: "sess-guest", now }, pinned) === null, "same passkey signature holds for a second machine's target");
  check(!!pingOkRefusal(ok, { machine: "m-remote", post: "other-post", now }, pinned), "refuses a post not in targets");
  check(!!pingOkRefusal(ok, { machine: "m-other", post: "sess-host", now }, pinned), "refuses a machine not in targets");
  check(!!pingOkRefusal(ok, { machine: "m-host", post: "sess-host", now: now + 7200e3 }, pinned), "refuses an expired grant");
  check(!!pingOkRefusal(ok, { machine: "m-host", post: "sess-host", now, minVersion: 3 }, pinned), "refuses an older grant version");
  check(!!pingOkRefusal({ envelope: { ...base, max_hops: 10 }, sig: ok.sig }, { machine: "m-host", post: "sess-host", now }, pinned), "refuses a tampered envelope");
  check(!!pingOkRefusal({ envelope: base, sig: signPayload(other, base, site) }, { machine: "m-host", post: "sess-host", now }, pinned), "refuses an unknown passkey");

  const rev: PingOkEnvelope = { ...base, version: 3, allow: false, targets: [] };
  const revOk = { envelope: rev, sig: signPayload(pk, rev, site) };
  check(!!pingOkRefusal(revOk, { machine: "m-host", post: "sess-host", now, requireAllow: true }, pinned), "allow: false refused when requireAllow is true");
  check(pingOkRefusal(revOk, { machine: "m-host", post: "sess-host", now, requireAllow: false }, pinned) === null, "allow: false accepted for revocation");

  const st: Partial<State> = {};
  applyGuest(st, { t: "thread.ping", host: "h1", version: 1, allow: true, targets: base.targets, max_hops: 4, expires: base.expires, by: { user: "owner" }, signed: ok }, base.at);
  applyGuest(st, { t: "thread.ping_hops", host: "h1", hops: 3 }, base.at);
  check(st.thread_pings?.h1?.hops === 3 && st.thread_pings.h1.version === 1, "applyGuest persists thread.ping and hop count");
}

// ---------- 2. Gate enforcement (signed + cross-machine linked + local cap + revocation) ----------
{
  const gateHome = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ping-gate-"));
  const site = { origin: "https://hub.example", rpId: "hub.example" };
  const linkedSite = { origin: "https://peer.example", rpId: "peer.example" };
  const pk = makePasskey(-7, "hub-key");
  const linkedPk = makePasskey(-7, "peer-key");
  const now = Date.now();
  const gate = createGate({ home: gateHome, hosted: () => true });
  const mid = gate.machineId();
  fs.mkdirSync(path.join(gateHome, "cli"), { recursive: true });
  fs.writeFileSync(
    path.join(gateHome, "cli", "gate.json"),
    JSON.stringify({
      owner: "owner",
      machine: mid,
      keys: [pk.record],
      origin: site.origin,
      rp_id: site.rpId,
      sites: [{ origin: linkedSite.origin, rp_id: linkedSite.rpId, keys: [linkedPk.record], name: "peer-box", at: new Date(now - 5000).toISOString() }],
    }),
  );

  const grantEnv: PingOkEnvelope = {
    v: 1,
    kind: "thread.ping",
    host: "sess-host",
    version: 1,
    allow: true,
    targets: [{ machine: mid, post: "p-target" }],
    max_hops: 2,
    at: new Date(now - 1000).toISOString(),
    expires: new Date(now + 3600e3).toISOString(),
  };
  const grantOk = { envelope: grantEnv, sig: signPayload(pk, grantEnv, site) };

  const makePingCmd = (id: string, extra: Record<string, unknown> = {}, okOverride = grantOk) => ({
    cid: `c-${id}`,
    kind: "post.deliver",
    by: "owner",
    args: {
      post: "p-target",
      text: "check the migration",
      ping: { id, from_post: "sess-host", from_label: "swallow", from_agent: "Claude", hop: 1, max_hops: 2 },
      ok: okOverride,
      ...extra,
    },
  });

  // Extra fields (note, files, command) must be refused.
  const badNote = await gate.check(makePingCmd("bad-1", { note: "injected" }));
  check(!!badNote, "gate refuses ping carrying a server note", badNote?.error);
  const badFiles = await gate.check(makePingCmd("bad-2", { files: [{ id: "f1", name: "x", size: 1, sha: "0" }] }));
  check(!!badFiles, "gate refuses ping carrying files", badFiles?.error);

  // Valid ping #1 succeeds, forces queue: true, prepends untrusted header.
  const cmd1 = makePingCmd("pg-1");
  const r1 = await gate.check(cmd1);
  check(r1 === null, "gate accepts passkey-signed peer ping #1", r1?.error);
  check((cmd1.args as Json).queue === true && PING_HEAD.test(cmd1.args.text) && cmd1.args.text.endsWith("check the migration"), "gate forces queue: true and prepends untrusted peer header");

  // Duplicate ping.id refused.
  const dup = await gate.check(makePingCmd("pg-1"));
  check(!!dup, "gate refuses duplicate ping id", dup?.error);

  // Valid ping #2 hits max_hops (2/2); ping #3 is refused locally.
  check((await gate.check(makePingCmd("pg-2"))) === null, "gate accepts peer ping #2 (2/2)");
  const r3 = await gate.check(makePingCmd("pg-3"));
  check(!!r3 && /peer-ping limit/.test(r3.error), "gate enforces local max_hops even if server keeps sending", r3?.error);

  // A passkey-signed human post.deliver to p-target resets local hop budget.
  const humanCmd: Json = {
    v: 1,
    machine: mid,
    cid: "s-human-reset-1",
    kind: "post.deliver",
    args: { post: "p-target", text: "looks good, keep going" },
    by: "owner",
    at: new Date(now).toISOString(),
    expires: new Date(now + 600e3).toISOString(),
  };
  humanCmd.sig = pk.sign(humanCmd, site);
  const rh = await gate.check(humanCmd);
  check(rh === null, "signed human post.deliver succeeds", rh?.error);
  check((await gate.check(makePingCmd("pg-4"))) === null, "verified human reply resets local hop counter");

  // Cross-machine linked site grant (elsewhere: true, fromSite via keys.vouch) holds with linked passkey.
  const linkedEnv: PingOkEnvelope = { ...grantEnv, host: "linked-host", version: 1 };
  const linkedOk = { envelope: linkedEnv, sig: signPayload(linkedPk, linkedEnv, linkedSite) };
  const rLinked = await gate.check(makePingCmd("pg-linked-1", {}, linkedOk), { elsewhere: true, from: linkedSite.origin });
  check(rLinked === null, "cross-machine linked grant verifies against vouched site keys", rLinked?.error);

  // Push revocation with version 2 blocks old version 1 even after a fresh gate restart.
  const revEnv: PingOkEnvelope = { ...grantEnv, version: 2, allow: false, targets: [] };
  const revOk = { envelope: revEnv, sig: signPayload(pk, revEnv, site) };
  const rRev = await gate.check({ cid: "c-rev-1", kind: "thread.ping_revoke", by: "owner", args: { ok: revOk } });
  check(rRev === null, "gate accepts signed thread.ping_revoke", rRev?.error);
  const gateRestarted = createGate({ home: gateHome, hosted: () => true });
  const afterRev = await gateRestarted.check(makePingCmd("pg-5"));
  check(!!afterRev && /newer peer-ping setting/.test(afterRev.error), "revocation persists across restart and blocks older grant version", afterRev?.error);

  fs.rmSync(gateHome, { recursive: true, force: true });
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
  const alice = as((await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);

  // Host + guest thread.
  await req("POST", "/api/hello", { body: { proc: "p-host", label: "swallow", agent: "Claude", session_id: "sess-host", cwd: project } });
  const host = agent("p-host");
  check((await owner.post("/api/sessions/sess-host/ping", { allow: true })).status === 400, "enabling peer pings with only one agent is refused");

  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-ibis-1");
  await owner.post("/api/sessions/sess-host/guests", { agent: "claude", text: "@Claude review the schema" });
  await req("POST", "/api/hello", { body: { proc: "p-guest", label: "ibis", agent: "Claude", session_id: "guest-ibis-1", cwd: project } });
  const guest = agent("p-guest");

  // Off by default, and non-owner can't enable.
  check((await alice.post("/api/sessions/sess-host/ping", { allow: true })).status === 404, "non-owner cannot toggle peer pings");
  const blocked = await host.post("/thread/ping", { to: "ibis", text: "can you check indexes?" });
  check(blocked.status === 403 && /turned off/.test(blocked.error), "ab_ping fails while peer pings are off", blocked.error);

  // Owner enables peer pings with max_hops = 2.
  const enabled = await owner.post("/api/sessions/sess-host/ping", { allow: true, max_hops: 2 });
  check(enabled.status === 200 && enabled.ping?.allow === true && enabled.ping?.max_hops === 2, "owner enables peer pings on shared thread", JSON.stringify(enabled));

  // Context mentions ab_ping once enabled.
  const ctx = await host.get("/context");
  check(/ab_ping/.test(ctx.text || ""), "guestFacts tells agents ab_ping is available", ctx.text);

  // Host pings guest (hop 1/2).
  const p1 = await host.post("/thread/ping", { to: "ibis", text: "please check the foreign key index" });
  check(p1.status === 200 && p1.hop === 1 && p1.max_hops === 2, "host pings guest (hop 1/2)", JSON.stringify(p1));
  const gEvents = (await guest.get("/events?ack=1")).events || [];
  const gMsg = gEvents.find((e: Json) => e.event?.type === "message");
  check(gMsg && PING_HEAD.test(gMsg.event.text) && gMsg.event.text.includes("please check the foreign key index") && gMsg.event.ping?.from_label === "swallow", "guest receives peer-wrapped message with ping provenance (non-owner)", JSON.stringify(gMsg));

  // Guest pings host back (hop 2/2).
  const p2 = await guest.post("/thread/ping", { to: "swallow", text: "index looks missing on user_id" });
  check(p2.status === 200 && p2.hop === 2, "guest pings host back (hop 2/2)", JSON.stringify(p2));
  const hEvents = (await host.get("/events?ack=1")).events || [];
  const hMsg = hEvents.find((e: Json) => e.event?.type === "message");
  check(hMsg && PING_HEAD.test(hMsg.event.text) && hMsg.event.ping?.from_label === "ibis", "host receives guest ping with untrusted wrapper");

  // Third ping hits hop cap (429).
  const p3 = await host.post("/thread/ping", { to: "ibis", text: "one more thing" });
  check(p3.status === 429 && /limit/.test(p3.error), "hop budget stops ping-pong at 2/2", p3.error);

  // Thread detail exposes ping state and peer-ping messages.
  const detail = await owner.get("/api/sessions/sess-host");
  check(detail.ping?.allow === true && detail.ping?.hops === 2 && detail.messages?.some((m: Json) => m.via === "ping" && m.ping?.from_label === "swallow"), "thread detail exposes ping state and ping messages");

  // Human reply resets hop count so agents can ping again.
  await owner.post("/api/sessions/sess-host/messages", { text: "go ahead and add the index" });
  await host.get("/events?ack=1");
  const p4 = await host.post("/thread/ping", { to: "ibis", text: "added the index, please re-check" });
  check(p4.status === 200 && p4.hop === 1, "human message resets hop budget back to 1/2", JSON.stringify(p4));
  await guest.get("/events?ack=1");

  // Adding a second guest marks ping grant stale and blocks pings to the new guest until re-approved.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "guest-wren-1");
  await owner.post("/api/sessions/sess-host/guests", { agent: "claude", text: "@Claude check tests" });
  await req("POST", "/api/hello", { body: { proc: "p-guest-2", label: "wren", agent: "Claude", session_id: "guest-wren-1", cwd: project } });
  const staleDetail = await owner.get("/api/sessions/sess-host");
  check(staleDetail.ping?.stale === true, "adding a new guest marks ping grant stale");
  const blockedNew = await host.post("/thread/ping", { to: "wren", text: "run tests" });
  check(blockedNew.status === 403 && /joined after/.test(blockedNew.error), "cannot ping new guest until owner updates grant", blockedNew.error);

  // Re-enabling updates roster to cover wren.
  const updated = await owner.post("/api/sessions/sess-host/ping", { allow: true, max_hops: 2 });
  check(updated.status === 200 && !updated.ping?.stale, "owner updates grant to include new guest");
  const toWren = await host.post("/thread/ping", { to: "wren", text: "run tests now" });
  check(toWren.status === 200 && toWren.hop === 1, "host can ping wren after grant update", JSON.stringify(toWren));

  // Owner revokes peer pings.
  const revoked = await owner.post("/api/sessions/sess-host/ping", { allow: false });
  check(revoked.status === 200 && revoked.ping?.allow === false, "owner revokes peer pings");
  const afterOff = await host.post("/thread/ping", { to: "ibis", text: "still there?" });
  check(afterOff.status === 403, "ab_ping refused after revocation");

  // Talk (human-started thread) with two guests.
  const talk = await owner.post("/api/talks", { text: "Compare two approaches" });
  fs.writeFileSync(path.join(FAKE, "next.txt"), "talk-a");
  await owner.post(`/api/talks/${talk.id}/send`, { mid: talk.mid, agent: "claude" });
  await req("POST", "/api/hello", { body: { proc: "p-ta", label: "lark", agent: "Claude", session_id: "talk-a", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "p-tb", label: "tern", agent: "Claude", session_id: "talk-b", cwd: project } });
  await owner.post(`/api/talks/${talk.id}/send`, { mid: talk.mid, join: "talk-b" });
  const talkA = agent("p-ta");
  const talkB = agent("p-tb");
  await talkB.get("/events?ack=1");

  const talkOn = await owner.post(`/api/talks/${talk.id}/ping`, { allow: true, max_hops: 2 });
  check(talkOn.status === 200 && talkOn.ping?.allow === true, "owner enables peer pings on a talk", JSON.stringify(talkOn));
  const talkPing = await talkA.post("/thread/ping", { to: "tern", text: "what do you think of option B?" });
  check(talkPing.status === 200 && talkPing.hop === 1, "talk guest pings another talk guest", JSON.stringify(talkPing));
  const tbEvents = (await talkB.get("/events?ack=1")).events || [];
  check(tbEvents.some((e: Json) => e.event?.type === "message" && e.event.ping?.from_label === "lark"), "talk target receives peer ping with provenance");
} finally {
  if (server) await stop();
  fs.rmSync(HOME, { recursive: true, force: true });
}

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
