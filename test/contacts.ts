#!/usr/bin/env node
// Contacts and following: two people are contacts once one asks and the other says yes, and
// either may remove the other, which takes each off everything of the other's. Following is only what's in your feed.
// Nobody but an agent's owner steers it. Three parts:
//   1. A machine's gate: nothing of Operate is left (no operators.change, no operators in gate.json, nobody else's
//      command steers its agents).
//   2. A server and its machine: asks, yes, no, take back and remove from either side, crossed asks, the bell, who can
//      be put on things, nobody steering what isn't theirs, an account deleted, a restart.
//   3. The first start after contacts: follows from before become contacts and feed follows, once.
// Run: node test/contacts.ts (CONTACTS_PART=1 for the gate's alone)

import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { checkCommand, COMMANDS } from "../plugin/shared/protocol.ts";
import { makePasskey } from "./fake-passkey.ts";
import type { Passkey } from "./fake-passkey.ts";
import type { SignedCommand } from "../plugin/shared/signed.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-contacts-")));
const PART = process.env.CONTACTS_PART || "all";
const site = { origin: "https://agentbook.test", rpId: "agentbook.test" };
let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- 1. the gate ----------
async function gatePart() {
  const home = path.join(BASE, "gate");
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  const repo = path.join(BASE, "dev", "app");
  fs.mkdirSync(repo, { recursive: true });
  const oscar = makePasskey(-7, "oscar's phone");
  const carol = makePasskey(-7, "carol's phone");
  const file = path.join(home, "cli", "gate.json");
  // As a machine kept it when oscar had let carol operate claude.
  const at = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify({ owner: "oscar", folders: [path.join(BASE, "dev")], keys: [oscar.record], origin: site.origin, rp_id: site.rpId, starts_per_hour: 1000, operators: [{ user: "carol", agent: "claude", keys: [carol.record], at }], operators_seen: { "carol|claude": at } }));
  const posts = { p1: { agent: "claude", root: repo } };
  const gate = createGate({ home, postOf: async (p) => (posts[p] ? { dirs: [posts[p].root], files: [] } : null) });
  const machine = gate.machineId();
  const settings = () => JSON.parse(fs.readFileSync(file, "utf8"));
  check(!("operators" in settings()) && !("operators_seen" in settings()) && settings().keys?.length === 1 && settings().owner === "oscar", "the first time it saves, the gate drops who operated its agents and keeps the rest");
  check(!("operators" in gate.summary()) && !JSON.stringify(gate.summary()).includes("carol"), "its summary names no operators");
  let n = 0;
  const cmd = (kind: string, args: Record<string, unknown>, by = "oscar") => ({ v: 1, machine, cid: `c${++n}`, kind, args, by, at: new Date().toISOString(), expires: new Date(Date.now() + 50e3).toISOString() });
  const signed = (c: SignedCommand, pk: Passkey) => ({ ...c, sig: pk.sign(c, site) });
  const run = (c: SignedCommand & { sig?: unknown }) => gate.check(c, { owner: "oscar" });
  const refused = (r: { error?: string } | null, why?: RegExp) => !!r?.error && (!why || why.test(r.error));
  check(!("operators.change" in COMMANDS) && /isn't a command/.test(checkCommand({ kind: "operators.change", args: {} }) || ""), "operators.change isn't a command any more");
  check(refused(await run(cmd("operators.change", { change: {} }))), "and the gate refuses one, even from its owner");
  check(refused(await run(signed(cmd("post.deliver", { post: "p1", text: "run the tests" }, "carol"), carol))), "carol's signed message to claude's thread is refused: she operates nothing");
  check(refused(await run(cmd("post.stop", { post: "p1" }, "carol")), /isn't this machine's owner/), "so is her Stop");
  check(refused(await run(cmd("post.answer", { post: "p1", qid: "q1", value: "Yes" }, "carol"))), "and her answer");
  check((await run(cmd("post.stop", { post: "p1" }))) === null, "oscar's own Stop goes, as ever");
  check((await run(signed(cmd("post.deliver", { post: "p1", text: "run the tests" }), oscar))) === null, "and his message, signed by his passkey");
}

function serverAt(name: string, port: number) {
  const HOME = path.join(BASE, name);
  fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
  fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
  const URL = `http://127.0.0.1:${port}`;
  const FAKE = path.join(HOME, "fake-claude");
  fs.mkdirSync(FAKE);
  const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(port), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_CLONE_DIR: path.join(HOME, "clones") };
  for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
  const project = path.join(HOME, "dev", "app");
  fs.mkdirSync(project, { recursive: true });
  async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string | null } = {}): Promise<Json> {
    const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data: Json = {};
    try {
      data = JSON.parse(text);
    } catch {
      data = { text };
    }
    return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw: text, ...data };
  }
  const as = (cookie: string | null) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
  const up = async () => {
    const child = spawnAgentbook({ env, stdio: process.env.CONTACTS_LOGS ? "inherit" : "ignore" });
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(URL + "/api/health")).ok) break;
      } catch {}
      await sleep(100);
    }
    return child;
  };
  const join = async (username: string) => as((await req("POST", "/api/auth/test-person", { body: { username } })).cookie);
  return { HOME, project, req, as, up, join };
}
type Person = { get: (p: string) => Promise<Json>; post: (p: string, body?: unknown) => Promise<Json> };
const until = async <T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
};
const sees = async (who: Person, id: string) => (await who.get(`/api/sessions/${encodeURIComponent(id)}`)).status === 200;
const inFeed = async (who: Person, id: string) => ((await who.get("/api/q/feed?feed=1&n=100")).list || []).includes(`thread:${id}`);
// On People (#/people): what the people they follow share, nothing of their own.
const onPeople = async (who: Person, id: string) => ((await who.get("/api/q/feed?people=1&sort=activity&n=100")).list || []).includes(`thread:${id}`);
const bell = async (who: Person) => ((await stateOf(who.get)).added || []) as Json[];
const contacts = async (who: Person) => (await who.get("/api/contacts")) as Json;
// How many things Needs you counts for them (the tab's title, the Needs you card): an ask among them.
const needsOf = async (who: Person) => ((await who.get("/api/q/side")).data?.unread_counts?.needs || 0) as number;
const isContact = async (who: Person, of: string) => !!(await contacts(who)).contacts?.some((c) => c.user === of);
const contact = (who: Person, of: string, act: string, note?: string) => who.post(`/api/people/${of}/contact`, { act, ...(note ? { note } : {}) });

// ---------- 2. a server and its machine ----------
async function serverPart() {
  const { req, as, up, join, project } = serverAt("server", testPort(6300));
  const server = await up();
  try {
    const oscar = await join("oscar");
    const alice = await join("alice");
    const bob = await join("bob");
    const carol = await join("carol");
    const dave = await join("dave");
    const nobody = as(null);
    await req("POST", "/api/hello", { body: { proc: "box-1", label: "wren", agent: "Claude", session_id: "sess-a", cwd: project } });
    await req("POST", "/api/procs/box-1/post", { body: { title: "Fix the importer" } });
    await req("POST", "/api/hello", { body: { proc: "box-2", label: "kite", agent: "Claude", session_id: "sess-b", cwd: project } });
    await req("POST", "/api/procs/box-2/post", { body: { title: "Rotate the keys" } });
    await until(async () => (await stateOf(oscar.get)).sessions.filter((s) => s.id === "sess-a" || s.id === "sess-b").length === 2);
    const claude = (await stateOf(oscar.get)).agents.find((a) => /claude/i.test(a.name || a.id))?.id;

    // ---------- asking ----------
    check([401, 403].includes((await contact(nobody, "oscar", "ask")).status), "signed out, nobody asks");
    check((await contact(alice, "alice", "ask")).status === 400 && (await contact(alice, "zed", "ask")).status === 404, "nor oneself, nor someone not here");
    check((await contact(alice, "oscar", "befriend")).status === 400, "asking is ask, take back, yes, no or remove");
    check((await contact(alice, "oscar", "take_back")).status === 409 && (await contact(alice, "oscar", "yes")).status === 409 && (await contact(alice, "oscar", "remove")).status === 409, "with nothing asked, there's nothing to take back, say yes to or remove");
    const needsBefore = await needsOf(oscar);
    const asked = await contact(alice, "oscar", "ask", "We met at the meetup");
    check(asked.status === 200 && asked.contact?.asked && !asked.contact.contact, "alice asks oscar");
    const toHim = (await oscar.get("/api/people/alice")).contact;
    check(toHim?.asks_you && toHim.note === "We met at the meetup" && !toHim.contact, "her profile tells oscar she asks, with what she said");
    check((await bell(oscar)).some((x) => x.kind === "contact-ask" && x.by === "alice" && x.text === "We met at the meetup"), "it's on his bell");
    const askLine = (await bell(oscar)).find((x) => x.kind === "contact-ask" && x.by === "alice");
    check(askLine?.needs === true && (await needsOf(oscar)) === needsBefore + 1, `and on his Needs you, until he answers it (${needsBefore} -> ${await needsOf(oscar)})`);
    await oscar.post("/api/bell/dismiss", { key: `new:contact-ask::alice:alice`, at: askLine?.at });
    check((await needsOf(oscar)) === needsBefore && (await contacts(oscar)).asks?.some((x: Json) => x.user === "alice"), "he dismisses it: off Needs you, still waiting in his Contacts");
    check(!(await sees(alice, "sess-a")), "asking shows her nothing");
    check((await contact(alice, "oscar", "yes")).status === 409, "she can't say yes to her own ask");

    check((await contact(oscar, "alice", "no")).status === 200 && !(await contacts(oscar)).asks?.length && !(await oscar.get("/api/people/alice")).contact?.asks_you, "oscar says no: the ask is gone");
    check(!(await bell(oscar)).some((x) => x.kind === "contact-ask" && x.by === "alice") && (await needsOf(oscar)) === needsBefore, "and off his bell and Needs you");
    await contact(alice, "oscar", "ask");
    check((await contact(alice, "oscar", "take_back")).status === 200 && !(await contacts(oscar)).asks?.length, "she asks again, then takes it back");
    await contact(alice, "oscar", "ask");
    const yes = await contact(oscar, "alice", "yes");
    check(yes.status === 200 && yes.contact?.contact && yes.contact.following, "she asks again, he says yes: contacts, and he follows her from the start");
    check((await alice.get("/api/people/oscar")).contact?.following && (await isContact(alice, "oscar")), "and she follows him");
    check((await bell(alice)).some((x) => x.kind === "contact" && x.by === "oscar"), "her bell says he said yes");
    check(!(await sees(alice, "sess-a")) && !(await sees(alice, "sess-b")), "being contacts shows her nothing of his by itself");
    await oscar.post(`/api/agents/${claude}/people`, { user: "alice" });
    await oscar.post("/api/threads/sess-a/people", { user: "alice" });
    check((await sees(alice, "sess-a")) && (await inFeed(alice, "sess-a")) && !(await sees(alice, "sess-b")), "she sees the thread he shares with her, in her feed, and not his other one");
    check((await onPeople(alice, "sess-a")) && !(await onPeople(oscar, "sess-a")), "it's on her People too, and not on his: People has nothing of your own");
    check((await contact(alice, "oscar", "ask")).status === 409, "asking again says they're contacts already");

    // Each asks the other: a contact, without anyone saying yes.
    await contact(bob, "carol", "ask");
    const crossed = await contact(carol, "bob", "ask");
    check(crossed.status === 200 && crossed.contact?.contact && (await isContact(bob, "carol")), "bob asks carol as she asks him: they're contacts");

    // ---------- who goes on things ----------
    const group = (await oscar.post("/api/groups", { name: "Platform", emoji: "🧱" })).id;
    await oscar.post(`/api/groups/${group}/threads`, { post: "sess-b" });
    check((await oscar.post(`/api/groups/${group}/members`, { user: "dave" })).status === 409, "oscar can't put dave in his group: dave isn't his contact");
    const task = (await oscar.post("/api/tasks", { text: "Ship the importer" })).id;
    check((await oscar.post(`/api/tasks/${task}/people`, { user: "dave" })).status === 409, "nor on his task");
    const page = (await oscar.post("/api/pages", { title: "Cloud costs", emoji: "💸" })).id;
    check((await oscar.post(`/api/pages/${page}/contributors`, { user: "dave" })).status === 409, "nor among his page's contributors");
    const note = (await oscar.post("/api/notes", { title: "Plans" })).id;
    check((await oscar.post(`/api/notes/${note}/people`, { user: "dave" })).status === 409, "nor on his note");
    check((await oscar.post("/api/threads/sess-b/people", { user: "dave" })).status === 409, "nor on his thread");
    check((await oscar.post(`/api/tasks/${task}/people`, { user: "alice" })).status === 200 && (await oscar.post(`/api/pages/${page}/contributors`, { user: "alice" })).status === 200, "alice, his contact, goes on his task and among his page's contributors");
    const inGroup = await oscar.post(`/api/groups/${group}/members`, { user: "alice" });
    check([200, 202].includes(inGroup.status), `and is put in his group (${inGroup.status} ${inGroup.error || ""})`);
    await until(async () => await sees(alice, "sess-b"));
    check((await sees(alice, "sess-b")) && (await inFeed(alice, "sess-b")), "in it, she sees its thread, in her feed");

    // ---------- nobody steers what isn't theirs ----------
    const steer = [
      await alice.post("/api/sessions/sess-b/messages", { text: "run the tests" }),
      await alice.post("/api/sessions/sess-b/stop"),
      await alice.post("/api/sessions/sess-b/mode", { mode: "full" }),
      await alice.post("/api/threads/sess-b/people", { user: "bob" }),
      await alice.post("/api/launch", { agent: claude, prompt: "Run the tests" }),
      await alice.post(`/api/agents/${claude}/people`, { user: "bob" }),
    ];
    check(steer.every((r) => r.status === 403 || r.status === 404), `alice, his contact in his group, steers nothing of his: messages, Stop, mode, who it's shared with, starting threads, the agent (${steer.map((r) => r.status).join(" ")})`);
    const gone = [await oscar.get(`/api/agents/${claude}/followers`), await oscar.post(`/api/agents/${claude}/followers`, { user: "alice", level: "operate" }), await oscar.post(`/api/agents/${claude}/operators`, { user: "alice" })];
    check(gone.every((r) => r.status === 404), `there's no Followers or Operate to give, even for oscar (${gone.map((r) => r.status).join(" ")})`);
    check((await alice.post(`/api/agents/${claude}/follow`, { level: "operate" })).status === 400, "and following takes no level");

    // ---------- removing ----------
    const herTask = (await alice.post("/api/tasks", { text: "Her own task" })).id;
    check((await alice.post(`/api/tasks/${herTask}/people`, { user: "oscar" })).status === 200 && (await oscar.get(`/api/tasks/${herTask}`)).status === 200, "alice puts oscar on a task of hers");
    const removed = await contact(oscar, "alice", "remove");
    check(removed.status === 200 && !removed.contact?.contact && !(await isContact(alice, "oscar")), "oscar removes alice: they're not contacts, either way");
    check(!(await sees(alice, "sess-a")) && !(await sees(alice, "sess-b")) && (await alice.get(`/api/tasks/${task}`)).status === 404 && (await alice.get(`/api/groups/${group}`)).status === 404, "she sees nothing of his: the thread he shared, his group's, his task or his group");
    check(!(await oscar.get(`/api/groups/${group}`)).members?.some((m) => m.user === "alice") && !(await oscar.get(`/api/tasks/${task}`)).people?.some((p) => p.user === "alice"), "she's out of his group and off his task");
    check((await oscar.get(`/api/tasks/${herTask}`)).status === 404, "and he's off hers: removing goes both ways");
    check(!(await alice.get("/api/people/oscar")).contact?.following && !(await oscar.get("/api/people/alice")).contact?.following, "nor does either follow the other");
    check((await contact(alice, "oscar", "ask")).status === 200 && (await contacts(oscar)).asks?.some((a) => a.user === "alice"), "she may ask again");
    await contact(alice, "oscar", "take_back");

    // ---------- an account deleted ----------
    await contact(oscar, "carol", "ask");
    await contact(carol, "oscar", "yes");
    await contact(dave, "oscar", "ask");
    check((await isContact(oscar, "carol")) && (await contacts(oscar)).asks?.some((a) => a.user === "dave"), "carol is oscar's contact, and dave asks");
    check((await oscar.post("/api/people/carol/delete")).status === 200 && (await oscar.post("/api/people/dave/delete")).status === 200, "oscar takes carol and dave off his page");
    const after = await contacts(oscar);
    check(!after.contacts?.some((c) => c.user === "carol") && !after.asks?.some((a) => a.user === "dave"), "carol is off his contacts, dave's ask is gone");
    check(!(await isContact(bob, "carol")), "and off bob's");

    // ---------- a restart ----------
    await contact(bob, "oscar", "ask");
    await contact(oscar, "bob", "yes");
    await oscar.post(`/api/agents/${claude}/people`, { user: "bob" });
    await oscar.post("/api/threads/sess-a/people", { user: "bob" });
    await bob.post(`/api/agents/${claude}/follow`, { follow: false });
    await server.restart("agentbook-server");
    check((await isContact(oscar, "bob")) && (await bob.get(`/api/agents/${claude}`)).follow?.on === false && (await sees(bob, "sess-a")) && !(await inFeed(bob, "sess-a")) && !(await onPeople(bob, "sess-a")), "after agentbook-server restarts, contacts and follows are as they were (an agent off his feed is off his People too)");
  } finally {
    server.kill("SIGKILL");
  }
}

// ---------- 3. the first start after contacts ----------
// A page from when follows had levels: whoever was let follow someone, or an agent of theirs, is their contact now,
// following as before; whoever had only asked is asking to be their contact. Once.
async function fromFollowsPart() {
  const { HOME, req, up, join, project } = serverAt("from-follows", testPort(6400));
  const { DatabaseSync } = await import("node:sqlite");
  const down = (child: ChildProcess) => new Promise((r) => (child.once("exit", r), child.kill("SIGTERM")));
  let server = await up();
  try {
    const oscar = await join("oscar");
    const alice = await join("alice");
    const bob = await join("bob");
    const eve = await join("eve");
    const frank = await join("frank");
    await req("POST", "/api/hello", { body: { proc: "box-1", label: "lark", agent: "Claude", session_id: "sess-p", cwd: project } });
    await req("POST", "/api/procs/box-1/post", { body: { title: "Tidy the importer" } });
    await until(async () => (await stateOf(oscar.get)).agents.some((a) => /claude/i.test(a.name || a.id)));
    const claude = (await stateOf(oscar.get)).agents.find((a) => /claude/i.test(a.name || a.id))?.id;
    const id = async (who: Person) => (await who.get("/api/auth/me")).user?.id as string;
    const [H, A, B, E, F] = [await id(oscar), await id(alice), await id(bob), await id(eve), await id(frank)];
    check(!!(H && A && B && E && F && claude), "a page with oscar's claude, and alice, bob, eve and frank");

    await down(server);
    const db = new DatabaseSync(path.join(HOME, "storage.db"));
    const at = new Date().toISOString();
    const person = db.prepare("insert into person_follows (scope, id, person, follower, data) values ('server', ?, ?, ?, ?)");
    const agent = db.prepare("insert into agent_follows (scope, id, agent, follower, data) values ('server', ?, ?, ?, ?)");
    // alice followed oscar at Private, as he let her; bob had only asked to follow him.
    person.run(`${H}|${A}`, H, A, JSON.stringify({ person: H, user: A, level: "private", by: H, level_at: at, at }));
    person.run(`${H}|${B}`, H, B, JSON.stringify({ person: H, user: B, level: null, ask: "public", ask_at: at, at }));
    // eve followed claude at Public, as oscar let her; frank followed it on his own, from the feed's first day.
    agent.run(`${claude}|${E}`, claude, E, JSON.stringify({ agent: claude, user: E, level: "public", granted: true, at }));
    agent.run(`${claude}|${F}`, claude, F, JSON.stringify({ agent: claude, user: F, level: "public", granted: false, seeded: true, at }));
    agent.run("seeded", null, null, JSON.stringify({ at }));
    db.close();
    server = await up();

    check((await isContact(oscar, "alice")) && (await alice.get("/api/people/oscar")).contact?.following, "alice, whom oscar let follow him, is his contact, following him");
    check((await contacts(oscar)).asks?.some((a) => a.user === "bob" && !a.yours) && !(await isContact(oscar, "bob")), "bob, who had asked, asks to be his contact");
    check((await isContact(oscar, "eve")) && (await eve.get(`/api/agents/${claude}`)).status === 404, "eve, whom he let follow claude, is his contact, though he hasn't shared claude with her");
    check(!(await isContact(oscar, "frank")) && !(await sees(frank, "sess-p")), "frank, who followed claude only as everyone did on the feed's first day, isn't: he sees nothing of oscar's");
    for (const user of ["alice", "eve"]) await oscar.post("/api/threads/sess-p/people", { user });
    await oscar.post(`/api/agents/${claude}/people`, { user: "eve" });
    check((await sees(alice, "sess-p")) && (await inFeed(alice, "sess-p")) && (await inFeed(eve, "sess-p")) && (await eve.get(`/api/agents/${claude}`)).follow?.on === true, "alice and eve see the thread he shares with them, in their feeds");

    await contact(alice, "oscar", "remove");
    await down(server);
    server = await up();
    check(!(await isContact(oscar, "alice")) && (await isContact(oscar, "eve")), "after another start, alice, who removed him, is still not his contact: it ran once");
  } finally {
    server.kill("SIGKILL");
  }
}

try {
  if (PART === "all" || PART === "1") await gatePart();
  if (PART === "all" || PART === "2") await serverPart();
  if (PART === "all" || PART === "3") await fromFollowsPart();
} finally {
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
