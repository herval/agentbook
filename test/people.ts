#!/usr/bin/env node
// Contacts on other agentbooks: alice and bob, each a person with an
// account of their own on the relay (test/fake-relay.ts), each with one machine running their page (`agentbook
// webui`, one process), each page's connection (plugin/contacts-connection/, server/contacts-connection.ts) on
// 127.0.0.1 with no relay (AGENTBOOK_IROH=local).
//   - Each page's connection comes up on its own, its key certified for the person's account; they go by their username,
//     and their invite link says so, with their account and connection key.
//   - Nobody can be looked up: alice adds bob by pasting the invite link he gave her, and his card comes from his
//     connection. A second @bob (his own page, his own account) is bob-2 on hers: handles aren't unique, accounts are.
//   - Asks and answers both ways, as contacts work on one page: the Contacts box and the bell, yes or no, taken back,
//     removed by either. Following stays on each one's page. An ask sent while the other's page is off arrives once
//     it's on.
//   - A stranger's connection gets nothing past the card; nothing anyone sends runs anything.
//   - What alice publishes to bob (server/publish.ts): the things she puts him on, and nothing else of hers, field by
//     field as the lists say, never a folder, a branch or steps; taken back when she takes him off one or removes him;
//     kept from bob's agents.
//   - carol, whom alice names in a thread and bob doesn't know: the thread names her by her account, so bob's page
//     names nobody, and carol's bell rings once she sees alice's thread.
//   - Taking part: bob writes on alice's thread (his card on it, held: the thread needs her, on her bell; her agent
//     gets it only once she sends it on, with a line of hers; her replies, and bob sees it went to her agent);
//     a group of alice's with bob and carol in it once each says yes (bob's thread reaches carol signed by bob, a copy
//     alice's connection changed is refused, bob's note reaches alice's thread as his, a proposal from outside it or a file
//     named ../x is refused, leaving takes his thread back); a page bob's agent writes from his machine (a version
//     by "@bob's Claude", no html, alice restores the one before); a task and a note carol is on; and what each may do
//     on a page or a note of alice's (view, comment, edit): the ask says it, their copy carries it, her connection holds them to
//     it.
//   - A dashboard with a connector (a stand-in Datadog, test/fake-datadog.ts, on alice's alone): a copy has each panel's
//     latest numbers and when they came, never a query; opening it has alice's agentbook ask again; nobody elsewhere
//     changes a panel.
// Run: node test/people.ts

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { fakeRelay } from "./fake-relay.ts";
import { startDatadog } from "./fake-datadog.ts";
import { stateOf } from "./harness-state.ts";
import { sql } from "./harness-sql.ts";
import type { Json } from "./harness-types.ts";
import { irohModule } from "../plugin/contacts-connection/spawn.ts";
import { makeIroh } from "../plugin/shared/iroh.ts";
import { isUuid } from "../plugin/shared/ids.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(path.resolve(TEST, ".."), "plugin");
if (!irohModule()) {
  console.log("SKIP  iroh isn't installed here (npm install)");
  process.exit(0);
}
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-people-")));
const IROH_DIR = path.join(BASE, "iroh");
fs.mkdirSync(IROH_DIR);
const relay = await fakeRelay();
const dd = await startDatadog();

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 20e3): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
};

// ---------- the people and their pages ----------
interface Who {
  name: string;
  // Their username on their own page, and the handle they go by: their name, but for bob2, who's @bob too.
  username: string;
  acct: string;
  port: number;
  base: string;
  env: NodeJS.ProcessEnv;
  home: string;
  proc: ReturnType<typeof spawnAgentbook> | null;
  cookie: string;
}
// Every machine's home folder.
// Long enough that a command naming a file in it is cut partway through it, in a title of 70 characters: a Mac's
// temp folder is, and Linux's /tmp isn't.
const HOME_DIR = path.join(BASE, BASE.length < 70 ? `home-${"x".repeat(70 - BASE.length)}` : "home");
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, HOME: HOME_DIR, CLAUDE_CONFIG_DIR: path.join(HOME_DIR, ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: IROH_DIR, AGENTBOOK_CONTACTS: "1", AGENTBOOK_CONTACTS_RETRY_MS: "500", AGENTBOOK_FEED_MS: "300", AGENTBOOK_DATADOG_URL: dd.url, AGENTBOOK_PANEL_KEEP_MS: "500" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];
async function person(name: string, port: number): Promise<Who> {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  const env = { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: `${name}-mbp`, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` };
  return { name, username: name, acct: crypto.randomUUID(), port, base: `http://127.0.0.1:${port}`, env, home, proc: null, cookie: "" };
}
// `agentbook login` on their machine, said yes to on the relay's page for their account.
function logIn(w: Who): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawnTied(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "login", "--no-open", "--no-start"], { env: w.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let answered = false;
    const take = (b: Buffer) => {
      out += b;
      const code = /\b([B-Z]{4}-[B-Z]{4})\b/.exec(out)?.[1];
      if (code && !answered) {
        answered = true;
        setTimeout(() => relay.approve(code, w.acct), 50);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("exit", (status) => resolve({ status, out }));
  });
}
const logFile = (w: Who) => path.join(BASE, `${w.name}.log`);
function run(w: Who) {
  const fd = fs.openSync(logFile(w), "a");
  w.proc = spawnAgentbook({ env: w.env, stdio: ["ignore", fd, fd] });
}
async function stopIt(w: Who) {
  const p = w.proc;
  w.proc = null;
  if (!p || p.exitCode !== null) return;
  const gone = new Promise((r) => p.once("exit", r));
  p.kill("SIGTERM");
  await Promise.race([gone, sleep(8000)]);
}
const call = (w: Who, p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(w.base + p, { ...opts, headers: { ...(w.cookie ? { cookie: w.cookie } : {}), ...(opts.headers || {}) }, signal: AbortSignal.timeout(40e3) });
const get = async (w: Who, p: string): Promise<Json> => {
  const r = await call(w, p).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const send = async (w: Who, method: string, p: string, body: unknown): Promise<Json> => {
  const r = await call(w, p, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const post = (w: Who, p: string, body: unknown) => send(w, "POST", p, body);
const healthy = (w: Who) => until(async () => (await fetch(w.base + "/api/health").catch(() => null))?.ok, 30e3);
async function signIn(w: Who, display: string) {
  const r = await fetch(w.base + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: w.username, display_name: display }) });
  w.cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  return r.ok;
}
const side = async (w: Who) => (await get(w, "/api/q/side")) as Json;
const bell = async (w: Who): Promise<Json[]> => (await side(w)).data?.added || (await stateOf((p) => get(w, p))).added || [];
const contactsOf = (w: Who) => get(w, "/api/contacts");
const contactOf = async (w: Who, user: string) => ((await contactsOf(w)).contacts || []).find((c: Json) => c.user === user) || null;
// An ask waiting between w and user, either way (`yours`: w's own).
const askOf = async (w: Who, user: string) => ((await contactsOf(w)).asks || []).find((a: Json) => a.user === user) || null;
const connectionOf = async (w: Who) => (await get(w, "/api/contacts/connection")).connection || {};
const connectionDb = (w: Who) => sql(path.join(w.home, "door", "door.db"));
// The records `from`'s connection sent `w`'s, as `w`'s connection kept them.
const recordsCame = (w: Who, from: Who): Json[] => (connectionDb(w).prepare("select body from inbox where kind = 'records' and from_acct = ? order by n").all(from.acct) as { body: string }[]).flatMap((r) => JSON.parse(r.body).items as Json[]);

// A Claude Code session on someone's machine, its hooks as Claude Code runs them: one turn, with steps in it (a
// command it ran, a file it wrote, one in its home folder it couldn't read), in a folder on a branch. A step's
// title is cut at 70 characters, before this home folder's path ends; what it failed with says all of it.
const project = path.join(BASE, "alice-project");
fs.mkdirSync(project);
spawnSync("git", ["init", "-q", "-b", "secret-branch", project]);
const hook = (env: NodeJS.ProcessEnv, event: string, input: Json, pid: string) =>
  spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify(input), env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_URL: `http://127.0.0.1:${env.AGENTBOOK_PORT}`, AGENTBOOK_PID: pid, AGENTBOOK_LABEL: "wren" }, encoding: "utf8", timeout: 30e3 });
function turn(w: Who, session: string, pid: string, prompt: string, said: string) {
  const T = path.join(BASE, `${session}.jsonl`);
  const at = new Date().toISOString();
  const notes = path.join(project, "notes.md");
  const secret = path.join(HOME_DIR, ".netrc-secret");
  fs.writeFileSync(notes, "NOTES-by-the-agent\n");
  const lines = [
    { type: "user", timestamp: at, message: { role: "user", content: prompt } },
    { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "npm test --secret-step" } }] } },
    { type: "user", timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "all passed" }] } },
    { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "tool_use", id: "tu2", name: "Write", input: { file_path: notes, content: "NOTES-by-the-agent\n" } }] } },
    { type: "user", timestamp: at, toolUseResult: { type: "create", filePath: notes, content: "NOTES-by-the-agent\n", structuredPatch: [], originalFile: null }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu2", content: `File created successfully at: ${notes}` }] } },
    { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "tool_use", id: "tu3", name: "Bash", input: { command: `cat ${secret}` } }] } },
    { type: "user", timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu3", is_error: true, content: `cat: ${secret}: No such file or directory` }] } },
    { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text: said }] } },
  ];
  fs.writeFileSync(T, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  hook(w.env, "SessionStart", { session_id: session, cwd: project, source: "startup", transcript_path: T }, pid);
  hook(w.env, "UserPromptSubmit", { session_id: session, prompt, cwd: project, transcript_path: T }, pid);
  hook(w.env, "Stop", { session_id: session, cwd: project, transcript_path: T, last_assistant_message: said }, pid);
}

const alice = await person("alice", await freePort(6710, 40));
// What alice's agent's thread has been sent: its conversation on her page, which its agent reads at its next turn.
// What alice's thread's messages say (its agent got them): not what people elsewhere wrote on it, which is beside them.
const agentGot = async (id: string): Promise<string> => {
  const q = await get(alice, `/api/q/thread/${encodeURIComponent(id)}?n=40`);
  return JSON.stringify((q.messages || []).map((k: string) => q.records?.[k]?.text));
};
const bob = await person("bob", await freePort(6760, 40));
const carol = await person("carol", await freePort(6810, 40));
const bob2 = { ...(await person("bob2", await freePort(6860, 40))), username: "bob" };
for (const w of [alice, bob, carol, bob2]) {
  const r = await logIn(w);
  if (r.status !== 0) throw new Error(`agentbook login for ${w.name}: ${r.out}`);
}
run(alice);
run(bob);
run(carol);
run(bob2);
try {
  check((await healthy(alice)) && (await healthy(bob)) && (await healthy(carol)) && (await healthy(bob2)), "alice's, bob's, carol's and another bob's pages run, each on their own account");
  check((await signIn(alice, "Alice Liddell")) && (await signIn(bob, "Bob Builder")) && (await signIn(carol, "Carol Cook")) && (await signIn(bob2, "Bob Other")), "each signs in to their own page");

  // ---------- each one's connection ----------
  const aConnection = await until(async () => ((await connectionOf(alice)).state === "up" ? connectionOf(alice) : null), 30e3);
  const bConnection = await until(async () => ((await connectionOf(bob)).state === "up" ? connectionOf(bob) : null), 30e3);
  check(aConnection?.handle === "alice" && bConnection?.handle === "bob", `each page's connection is up; each goes by their username (${JSON.stringify(aConnection)})`);
  check(relay.connectionOf(alice.acct)?.key === aConnection?.key, "the relay has alice's connection's key, for her account, and no handle");
  const inviteOf = (link: string) => JSON.parse(Buffer.from(link.slice(link.indexOf("#v1.") + 4), "base64url").toString("utf8"));
  check(aConnection?.invite?.startsWith(`${relay.url}/invite#v1.`) && JSON.stringify(inviteOf(aConnection.invite)) === JSON.stringify({ a: alice.acct, k: aConnection.key, h: "alice" }), `her invite link: the relay's /invite, and after its # (which a browser never sends) her account, her connection's key and her handle (${aConnection?.invite})`);
  check(aConnection?.machine === "alice-mbp" && relay.connectionOf(alice.acct)?.machine === JSON.parse(fs.readFileSync(path.join(alice.home, "machine.json"), "utf8")).machine, "and which machine runs it: hers, the home");
  const loginA = JSON.parse(fs.readFileSync(path.join(alice.home, "machine.json"), "utf8"));
  check(aConnection?.key !== loginA.key.x, "the connection's key is its own, never the machine's");
  check(fs.existsSync(path.join(alice.home, "door", "key.json")) && fs.statSync(path.join(alice.home, "door", "key.json")).mode % 0o1000 === 0o600, "kept in the connection's own folder, only alice may read it");
  const bobsCard = JSON.parse(String(connectionDb(bob).prepare("select v from config where k = 'card'").get()?.v || "{}"));
  check(bobsCard.handle === "bob" && bobsCard.name === "Bob Builder" && Object.keys(bobsCard).sort().join() === "handle,name", `what bob's connection answers a hello with: his card, nothing else (${JSON.stringify(bobsCard)})`);

  // ---------- finding someone: by their invite link ----------
  const nobody = await post(alice, "/api/people/find", { handle: "bob" });
  check(nobody.status === 404 && /Invite them by email/.test(nobody.error || ""), `a handle finds only someone her page knows: nobody can be looked up (${nobody.status} ${nobody.error})`);
  check(!relay.seen.some((x) => /\/(people|handle)\b/.test(x)), "and the relay is never asked");
  const otherRelay = await post(alice, "/api/people/find", { link: bConnection.invite.replace(relay.url, "https://elsewhere.example") });
  check(otherRelay.status === 400 && /another relay/.test(otherRelay.error || ""), `a link for another relay's agentbook: no (${otherRelay.error})`);
  const broken = await post(alice, "/api/people/find", { link: `${relay.url}/invite#v1.${Buffer.from('{"a":"x"}').toString("base64url")}xxxxxxxxxxxx` });
  check(broken.status === 400, `a link that's broken: no (${broken.error})`);
  check((await post(alice, "/api/people/find", { link: aConnection.invite })).status === 400, "her own: no");
  const found = await post(alice, "/api/people/find", { link: bConnection.invite });
  check(found.status === 200 && found.user?.username === "bob" && found.remote?.handle === "bob", `alice pastes the invite link bob gave her: he's someone on her page (${found.status} ${found.error || ""})`);
  check(await until(async () => (await get(alice, "/api/people/bob")).user?.display_name === "Bob Builder"), "with his name, from his card, which his connection gave hers");
  const bobOnA = await get(alice, "/api/people/bob");
  check(bobOnA.remote?.handle === "bob" && !bobOnA.agents?.length && !bobOnA.devices, "his page on hers says he's elsewhere, with nothing of his machines");
  check(connectionDb(bob).prepare("select count(*) n from inbox").get().n === 0, "and bob's connection keeps nothing of alice's hello");
  // Another @bob, on his own page with his own account: bob-2 on alice's, never mistaken for bob.
  const b2Connection = await until(async () => ((await connectionOf(bob2)).state === "up" ? connectionOf(bob2) : null), 30e3);
  const found2 = await post(alice, "/api/people/find", { link: b2Connection?.invite });
  check(found2.status === 200 && found2.user?.username === "bob-2" && found2.remote?.handle === "bob", `another @bob's link: he's bob-2 on alice's page, going by @bob (${found2.status} ${found2.user?.username} ${found2.error || ""})`);
  check(await until(async () => (await get(alice, "/api/people/bob-2")).user?.display_name === "Bob Other"), "with his own name, from his own connection");
  check((await get(alice, "/api/people/bob")).user?.display_name === "Bob Builder", "and bob's as it was");
  const again = await post(alice, "/api/people/find", { link: bConnection.invite });
  check(again.user?.username === "bob", "bob's link again: still bob");
  await post(bob2, "/api/people/find", { link: aConnection.invite });
  await post(bob2, "/api/people/alice/contact", { act: "ask" });
  check(await until(async () => (await askOf(alice, "bob-2"))?.yours === false) && !(await askOf(alice, "bob")), "the other @bob asks to be alice's contact: it's bob-2 asking on her page, not bob");
  await post(alice, "/api/people/bob-2/contact", { act: "no" });
  await stopIt(bob2);

  // ---------- asking, and saying yes ----------
  const asked = await post(alice, "/api/people/bob/contact", { act: "ask", note: "From the meetup" });
  check(asked.status === 200 && asked.contact?.asked, `alice asks bob to be her contact (${asked.status} ${asked.error || ""})`);
  const ask = await until(() => askOf(bob, "alice"));
  check(ask?.yours === false && ask.note === "From the meetup" && ask.remote?.handle === "alice", `bob's Contacts has alice asking, as someone elsewhere, with what she said (${JSON.stringify(ask)})`);
  const rung = await until(async () => (await bell(bob)).find((x) => x.kind === "contact-ask" && x.by === "alice"));
  check(rung, "and his bell: alice asks to be his contact");
  check(await until(async () => (await get(bob, "/api/people/alice")).user?.display_name === "Alice Liddell"), "alice is someone on bob's page now, with her name from her card");
  const yes = await post(bob, "/api/people/alice/contact", { act: "yes" });
  check(yes.status === 200 && yes.contact?.contact, `bob says yes (${yes.status} ${yes.error || ""})`);
  const mine = await until(() => contactOf(alice, "bob"));
  check(mine?.following, `bob is alice's contact now, and she follows him (${JSON.stringify(mine)})`);
  check(await until(async () => (await bell(alice)).find((x) => x.kind === "contact" && x.by === "bob")), "and her bell says bob said yes");
  const relOf = (w: Who, acct: string) => String(connectionDb(w).prepare("select rel from people where acct = ?").get(acct)?.rel || "");
  check(await until(() => relOf(bob, alice.acct) === "contact" && relOf(alice, bob.acct) === "contact"), "each connection knows they're contacts");

  // ---------- following is each one's own ----------
  check((await post(alice, "/api/people/bob/follow", { follow: false })).contact?.following === false, "alice stops following bob, on her page alone");
  await sleep(500);
  check((await contactOf(bob, "alice"))?.following && relOf(bob, alice.acct) === "contact", "bob's is as it was: they're contacts, and he follows her");
  await post(alice, "/api/people/bob/follow", { follow: true });

  // ---------- removing, no, taking back ----------
  await post(alice, "/api/people/bob/contact", { act: "remove" });
  check(await until(async () => !(await contactOf(bob, "alice"))), "alice removes bob: she's gone from his contacts too");
  check(await until(() => relOf(bob, alice.acct) === "" && relOf(alice, bob.acct) === ""), "and from how each connection has them");
  await post(alice, "/api/people/bob/contact", { act: "ask" });
  check(await until(() => askOf(bob, "alice")), "alice asks again");
  await post(bob, "/api/people/alice/contact", { act: "no" });
  check(await until(async () => !(await askOf(alice, "bob"))), "bob says no: alice's ask is gone from her page");
  await post(alice, "/api/people/bob/contact", { act: "ask" });
  await until(() => askOf(bob, "alice"));
  await post(alice, "/api/people/bob/contact", { act: "take_back" });
  check(await until(async () => !(await askOf(bob, "alice"))), "alice takes an ask back: it's gone from bob's");

  // ---------- the other way ----------
  const back = await post(bob, "/api/people/find", { handle: "alice" });
  check(back.status === 200 && back.user?.username === "alice", "bob finds alice by her username: she's on his page already");
  await post(bob, "/api/people/alice/contact", { act: "ask" });
  check(await until(async () => (await askOf(alice, "bob"))?.yours === false), "bob asks alice");
  const op = await post(alice, "/api/people/bob/contact", { act: "yes" });
  check(op.status === 200 && (await until(() => contactOf(bob, "alice"))), "she says yes: contacts, on his page too");
  await post(bob, "/api/people/alice/contact", { act: "remove" });
  check(await until(async () => !(await contactOf(alice, "bob"))), "bob removes her: on her page too");

  // ---------- while one's off ----------
  await stopIt(bob);
  check(!(await fetch(bob.base + "/api/health").catch(() => null)), "bob's page is off, and his connection with it");
  const while_ = await post(alice, "/api/people/bob/contact", { act: "ask" });
  check(while_.status === 200, "alice asks bob meanwhile");
  check(await until(async () => (await askOf(alice, "bob"))?.remote?.waiting > 0, 10e3), "her page says it waits for his connection");
  run(bob);
  check(await healthy(bob), "bob's page is back");
  check(await until(async () => (await askOf(bob, "alice"))?.yours === false, 45e3), "and alice's ask arrives once his connection is up");
  check((await until(async () => (await askOf(alice, "bob"))?.remote?.waiting === 0)) !== false, "nothing waits on alice's side then");

  // ---------- a contacts connection is no way into a machine ----------
  // bob's connection's key, dialing alice's machine (its key, as the relay lists it to her own machines only): refused
  // before a byte reaches her page, as any key not on her account is.
  const bobsConnectionKey = JSON.parse(fs.readFileSync(path.join(bob.home, "door", "key.json"), "utf8"));
  // Its own folder of addresses, so its address doesn't replace the connection's.
  fs.mkdirSync(path.join(BASE, "iroh-probe"), { recursive: true });
  const node = await makeIroh({ key: bobsConnectionKey, admit: async () => true, log: () => {}, how: { mode: "local", dir: path.join(BASE, "iroh-probe") }, serve: (s) => s.destroy() });
  fs.copyFileSync(path.join(IROH_DIR, `${loginA.key.x}.json`), path.join(BASE, "iroh-probe", `${loginA.key.x}.json`));
  const into = await node
    .fetch(loginA.key.x, "/api/cli/mesh/site", { method: "GET" })
    .then((r) => r.status)
    .catch((e) => `refused (${e.cause?.code || e.message})`);
  await node.close();
  check(typeof into === "string" && /refused/.test(into), `bob's connection, dialing alice's machine, is refused (${into})`);
  check(await until(async () => (await get(alice, "/api/q/side")).status === 200), "and her page goes on as before");

  // ---------- what alice publishes ----------
  // Her own threads, pages and tasks, one of each for bob and one hers alone; a page with an html widget; her agent's
  // thread, in a folder on a branch, with a step.
  const T: Record<string, string> = {};
  const P: Record<string, string> = {};
  const K: Record<string, string> = {};
  for (const level of ["shared", "alone"]) {
    T[level] = (await post(alice, "/api/talks", { text: `TALK-${level} what alice asks` })).id;
    P[level] = (await post(alice, "/api/pages", { title: `PAGE-${level}` })).id;
    K[level] = (await post(alice, "/api/tasks", { text: `TASK-${level}` })).id;
  }
  const wrote = await post(alice, `/api/pages/${P.shared}/write`, { widgets: [
    { id: "w_note", type: "note", title: "NOTE-widget", data: { text: "What the page says ![a picture](https://example.com/x.png)" } },
    { id: "w_html", type: "html", title: "HTML-widget", data: { html: "<b>SECRET-HTML</b>" } },
    ...Array.from({ length: 58 }, (_, i) => ({ id: `metric_${i + 3}`, type: "metric", data: { value: i + 3 } })),
  ] });
  check(!!T.alone && !!P.alone && !!K.alone && wrote.status === 200, `alice has a thread of her own, a page and a task, two of each (${wrote.status} ${wrote.error || ""})`);
  turn(alice, "alice-1", "970001", "run the tests on alice", "AGENT-SAID the tests pass.");
  const thread = await until(async () => ((await stateOf((p) => get(alice, p))).sessions || []).find((s: Json) => s.id === "alice-1" || s.session_id === "alice-1"));
  check(thread?.agent, `and a thread of her agent's, on her machine (${JSON.stringify(thread && { id: thread.id, agent: thread.agent })})`);
  await post(alice, `/api/agents/${encodeURIComponent(thread?.agent)}/avatar`, { bird: "Frill" });

  // bob says yes to alice's ask, which waited for his connection.
  await post(bob, "/api/people/alice/contact", { act: "yes" });
  await until(() => contactOf(alice, "bob"));
  const things = () => get(bob, "/api/people/alice/things");
  const ids = async () => {
    const t = await things();
    return new Set([...(t.threads || []), ...(t.pages || []), ...(t.tasks || []), ...(t.agents || [])].map((x: Json) => x.id));
  };
  const has = (want: string[], not: string[] = []) => until(async () => {
    const got = await ids();
    return want.every((x) => got.has(x)) && not.every((x) => !got.has(x));
  }, 30e3);
  await sleep(1500);
  check(await has([], [T.shared, P.shared, K.shared, thread?.id, thread?.agent, T.alone, P.alone, K.alone]), "bob, her contact, on nothing of hers, has nothing of hers");
  // She puts him on a thread, a page and a task, and on her agent and its thread. A page and a task wait for his yes.
  const onAgent = (who: string, more: Json = {}) => post(alice, `/api/agents/${encodeURIComponent(thread?.agent)}/people`, { user: who, ...more });
  const onThread = (id: string, who: string, more: Json = {}) => post(alice, `/api/threads/${encodeURIComponent(id)}/people`, { user: who, ...more });
  const letIn = async (w: Who, kind: string, id: string) => {
    const state = async () => ((await get(w, "/api/people/alice/spaces")).spaces || []).find((x: Json) => x.space === `${kind}:${id}`)?.state;
    await until(state, 30e3);
    if ((await state()) === "asked") await post(w, `/api/people/alice/spaces/${kind}/${encodeURIComponent(id)}`, { yes: true });
  };
  const shared = [await onThread(T.shared, "bob"), await post(alice, `/api/pages/${P.shared}/contributors`, { user: "bob", role: "view" }), await post(alice, `/api/tasks/${K.shared}/people`, { user: "bob", role: "view" }), await onAgent("bob"), await onThread(thread?.id, "bob")];
  check(shared.every((r) => r.status === 200), `alice shares one of each with him, and her agent and its thread (${shared.map((r) => `${r.status} ${r.error || ""}`).join(", ")})`);
  await letIn(bob, "page", P.shared);
  await letIn(bob, "task", K.shared);
  check(await has([T.shared, P.shared, K.shared, thread?.id, thread?.agent], [T.alone, P.alone, K.alone]), "and they come to his page, never the others");
  const hers = await things();
  check(hers.person?.body?.name === "Alice Liddell" && hers.person?.body?.handle === "alice", "and her card");

  // Exactly the lists' fields, as alice's connection sent them (bob's connection keeps what came).
  const FIELDS: Record<string, string> = {
    person: "bio,handle,name,presence",
    agent: "bio,bird,emoji,glyph,kind,machine,name,working",
    thread: "agent,busy,earlier,headline,messages,plan,prs,role,started,state,talk,title,updated,updates",
    work: "commits,cut,files,steps,thread,totals,turn,updated",
    page: "about,emoji,people,role,title,updated,version,widgets",
    task: "done,done_at,note,people,prs,role,threads,title,updated",
  };
  // Her agent's thread's work comes as the machine sends it to her page: a record of its own for its turn.
  const workOf = () => recordsCame(bob, alice).filter((r) => r.type === "work" && r.body?.thread === thread?.id);
  await until(() => workOf().some((r) => (r.body.files || []).some((f: Json) => f.path === "notes.md")), 30e3);
  const sent = recordsCame(bob, alice);
  const extra = sent.filter((r) => Object.keys(r.body).some((k) => !FIELDS[r.type]?.split(",").includes(k)) || Object.keys(r).some((k) => !["type", "id", "v", "body", "space", "mentions", "author"].includes(k)));
  check(sent.length > 0 && !extra.length, `every record alice's connection sent has only its list's fields (${sent.length} sent; ${JSON.stringify(extra.map((r) => [r.type, Object.keys(r.body)]))})`);
  const agentThread = sent.filter((r) => r.id === thread?.id).at(-1);
  const all = JSON.stringify(sent);
  check(agentThread?.body?.messages?.some((m: Json) => m.text === "AGENT-SAID the tests pass.") && agentThread.body.messages.some((m: Json) => m.text === "run the tests on alice"), "her agent's thread came with its conversation");
  // Whoever sees a thread sees its work.
  const herWork = JSON.stringify(workOf());
  const herFile = workOf().flatMap((r) => r.body.files || []).find((f: Json) => f.path === "notes.md");
  check(/npm test --secret-step/.test(herWork) && JSON.stringify(herFile?.hunks || []).includes("+NOTES-by-the-agent"), `its work came too, a record for its turn: the command it ran, and the file it wrote, with its diff (${herWork.slice(0, 300)})`);
  check(herWork.includes("cat: ~/.netrc-secret: No such file") && herWork.includes('"Run cat ~…"'), `with ~ for the machine's home folder, in a title cut short partway through it too (${herWork.match(/"title":"Run cat[^"]*"/)?.[0]} ${herWork.match(/"error":"[^"]*"/)?.[0]})`);
  check(!all.includes(BASE) && !all.includes("secret-branch") && !all.includes("SECRET-HTML"), "and nothing of its folder, the machine's folders or its branch, nor the page's html widget's code (it's fetched when it's opened: test/artifact-contacts.ts)");
  const agentRec = sent.filter((r) => r.type === "agent").at(-1);
  check(agentRec?.body?.machine === "alice-mbp" && agentRec.author?.sig, "her agent, with its machine's name and nothing else of it, signed by her connection");
  const opened = await get(bob, `/api/people/alice/things/${encodeURIComponent(T.shared)}`);
  check(/TALK-shared/.test(`${opened.thing?.body?.title} ${opened.thing?.body?.headline}`), `bob opens the thread she shares, from his own page (${JSON.stringify(opened.thing?.body)?.slice(0, 200)})`);
  const agentOpened = await get(bob, `/api/people/alice/things/${encodeURIComponent(thread?.id)}`);
  check((agentOpened.work || []).some((w: Json) => w.body.turn >= 1 && (w.body.files || []).some((f: Json) => f.path === "notes.md")), `bob opens her agent's thread with its work, turn by turn (${JSON.stringify(agentOpened.work)?.slice(0, 200)})`);
  const pageRec = await get(bob, `/api/people/alice/things/${encodeURIComponent(P.shared)}`);
  const htmlW = pageRec.thing?.body?.widgets?.find((w: Json) => w.type === "html");
  check(pageRec.thing?.body?.widgets?.length === 60 && pageRec.thing.body.widgets.at(-1)?.data?.value === 60, "a shared page reaches the other agentbook with all 60 widgets in order");
  check(pageRec.thing?.body?.widgets?.[0]?.title === "NOTE-widget" && /^[0-9a-f]{64}$/.test(htmlW?.code?.sha || "") && !htmlW?.data?.html, `the page she shares, its html widget by its code's sha256 only (${JSON.stringify(pageRec.thing?.body?.widgets)?.slice(0, 300)})`);

  // Her picture: her connection's card carries it, and her person record says which it is, so bob's page, which has her
  // card already, asks for it again.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const setPic = (await (await call(alice, "/api/me/avatar", { method: "POST", headers: { "content-type": "image/png" }, body: png })).json()) as Json;
  const picId = setPic.user?.avatar?.image;
  const aliceCard = () => JSON.parse(String(connectionDb(alice).prepare("select v from config where k = 'card'").get()?.v || "{}"));
  check(picId && (await until(() => aliceCard().picture?.data === png.toString("base64"))) && aliceCard().picture.type === "image/png", `alice picks a picture: her connection's card has it (${JSON.stringify(setPic.user?.avatar)})`);
  check(await until(async () => (await get(bob, "/api/people/alice")).user?.avatar?.image === picId, 30e3), "and bob's page shows it as hers");
  const picOnB = await call(bob, `/api/people/alice/avatar?v=${picId}`);
  check(picOnB.ok && Buffer.from(await picOnB.arrayBuffer()).equals(png), `the same picture, from bob's own page (${picOnB.status})`);
  await post(alice, "/api/me/avatar", { avatar: null });
  check(await until(async () => !(await get(bob, "/api/people/alice")).user?.avatar, 30e3) && !aliceCard().picture, "she takes it off: she's her letter on his page again");

  // Kept from bob's agents: theirs is on his page only where he reads it, signed in.
  const unsigned = await fetch(bob.base + "/api/people/alice/things").then((r) => r.status);
  check(unsigned === 401 || unsigned === 403, `not without bob's sign-in (${unsigned})`);
  const bobsView = JSON.stringify(await stateOf((p) => get(bob, p)));
  check(!bobsView.includes("TALK-shared") && !bobsView.includes("AGENT-SAID"), "nor in bob's page's own view, which his agents' ab_search and ab_thread_read draw from");
  check((await get(bob, `/api/q/thread/${encodeURIComponent(T.shared)}?n=5`)).status === 404, "nor as a thread of his page's");

  // What her page says someone sees of hers (server/api/sees.ts) is what their page has of hers: the same threads, each
  // with why.
  const sees = (user: string) => get(alice, `/api/people/${user}/sees`);
  const seen = (x: Json): string[] => [...new Set<string>([...x.threads, ...x.on.flatMap((o: Json) => o.threads)].map((o: Json) => o.id))].sort();
  const came = async (w: Who): Promise<string[]> => ((await get(w, "/api/people/alice/things")).threads || []).map((x: Json) => x.id).sort();
  const agree = async (w: Who, user: string) => {
    const same = await until(async () => JSON.stringify(seen(await sees(user))) === JSON.stringify(await came(w)), 30e3);
    return { same, why: `${JSON.stringify(seen(await sees(user)))} | ${JSON.stringify(await came(w))}` };
  };
  const said1 = await sees("bob");
  const agree1 = await agree(bob, "bob");
  check(agree1.same && said1.threads.map((x: Json) => x.id).sort().join() === [T.shared, thread?.id].sort().join() && said1.on.some((x: Json) => x.kind === "page" && x.id === P.shared) && said1.on.some((x: Json) => x.kind === "task" && x.id === K.shared) && said1.agents.length === 1, `alice's page lists what bob sees: the threads his has, the page, the task and her agent (${agree1.why})`);

  // Another she puts him on comes; taken off it, it goes.
  check((await post(alice, `/api/threads/${T.alone}/people`, { user: "bob" })).status === 200 && (await has([T.alone], [P.alone, K.alone])), "alice puts bob on another thread: it comes to his page, and nothing else does");
  const agree2 = await agree(bob, "bob");
  check(agree2.same && (await sees("bob")).threads.some((x: Json) => x.id === T.alone), `and is on her list of what he sees, as one he's on (${agree2.why})`);
  await post(alice, `/api/threads/${T.alone}/people`, { user: "bob", remove: true });
  check(await has([T.shared], [T.alone]), "she takes him off it: it's taken back from his page");
  await onAgent("bob", { remove: true });
  await onThread(thread?.id, "bob", { remove: true });
  check(await has([T.shared], [thread?.id, thread?.agent]), "and off her agent and its thread: both go from bob's page");

  // Following her agent is bob's page's alone: in his feed or not, nothing asked of anyone.
  await onAgent("bob");
  await onThread(thread?.id, "bob");
  const agentThere = await until(async () => (await things()).agents?.find((a: Json) => a.id === thread?.agent));
  check(agentThere?.follow?.on === true && agentThere.follow.contact, `put on both again: on his page, in his feed as he follows her (${JSON.stringify(agentThere?.follow)})`);
  // What reaches bob's feed of hers: cards of their own (their:), read only, from what her connection sent.
  const feedKeys = async (q = ""): Promise<{ keys: string[]; f: Json }> => {
    const f = await get(bob, `/api/q/feed?feed=1&n=100${q ? `&q=${encodeURIComponent(q)}` : ""}`);
    return { keys: f.list || [], f };
  };
  const theirKey = (keys: string[], id: string) => keys.find((k) => k.startsWith("their:") && k.endsWith(`:${id}`));
  const onFeed = await until(async () => {
    const { keys, f } = await feedKeys();
    const k = theirKey(keys, thread?.id);
    return k && theirKey(keys, T.shared) ? { k, rec: f.records[k], keys } : null;
  }, 30e3);
  check(agentThere?.body?.bird === "Frill" && onFeed?.rec?.agent?.bird === "Frill", "Alice's chosen bird reaches Bob's copy of her agent and the feed");
  check(onFeed?.rec?.username === "alice" && onFeed.rec.agent?.name && onFeed.rec.last?.text === "AGENT-SAID the tests pass.", `her agent's thread is in bob's feed, read only, as her connection sent it (${JSON.stringify(onFeed?.rec)?.slice(0, 300)})`);
  check(!!theirKey(onFeed?.keys || [], T.shared) && !!theirKey(onFeed?.keys || [], P.shared) && !theirKey(onFeed?.keys || [], T.alone) && !theirKey(onFeed?.keys || [], P.alone), "and the thread and the page she shares, never the others");
  check(!!theirKey((await feedKeys("TALK-shared")).keys, T.shared) && !theirKey((await feedKeys("TALK-shared")).keys, thread?.id), "searching his feed finds hers too");
  // People (#/people): what the people bob follows share, and nothing of his own (a talk of his is on his feed).
  const bobsOwn = (await post(bob, "/api/talks", { text: "BOB-OWN a talk of bob's" })).id;
  const peopleKeys = async (qs = ""): Promise<string[]> => (await get(bob, `/api/q/feed?people=1&sort=activity&n=100${qs}`)).list || [];
  const onPeople = await peopleKeys();
  check(!!bobsOwn && (await feedKeys()).keys.includes(`thread:${bobsOwn}`) && !!theirKey(onPeople, T.shared) && !!theirKey(onPeople, P.shared) && !!theirKey(onPeople, thread?.id) && onPeople.every((k) => k.startsWith("their:")), `People has her thread, page and her agent's thread, and nothing of bob's own (${onPeople.join(", ")})`);
  const peoplePages = await peopleKeys("&filter=pages");
  check(!!theirKey(peoplePages, P.shared) && !theirKey(peoplePages, T.shared), "People's Pages filter has her page alone");
  check(!!theirKey(await peopleKeys("&q=TALK-shared"), T.shared) && !theirKey(await peopleKeys("&q=TALK-shared"), P.shared), "searching People finds hers");
  // Every kind she shares, each its own card: her task on People alone, never on his Feed.
  const peopleFeed = await get(bob, "/api/q/feed?people=1&sort=activity&n=100");
  const taskKey = theirKey(peopleFeed.list || [], K.shared);
  check(!!taskKey && peopleFeed.records[taskKey]?.type === "task" && peopleFeed.records[taskKey].title === "TASK-shared" && !theirKey(peopleFeed.list || [], K.alone) && !theirKey((await feedKeys()).keys, K.shared), `People has the task she shares, a card of its own, never the other, and his Feed doesn't (${taskKey})`);
  check(["all", "working", "needs", "idle", "done", "threads", "pages", "tasks", "groups", "notes"].every((k) => k in (peopleFeed.counts?.states || {})) && !("archived" in peopleFeed.counts.states) && peopleFeed.counts.states.all === (peopleFeed.list || []).length, `People's counts are what the Feed's Status menu reads: its statuses and each kind, none hidden or archived (${JSON.stringify(peopleFeed.counts?.states)})`);
  const tasksOnly = await peopleKeys("&filter=tasks");
  check(tasksOnly.length > 0 && tasksOnly.every((k) => peopleFeed.records[k]?.type === "task") && (peopleFeed.counts?.states?.tasks || 0) === tasksOnly.length, `People's Tasks filter has her tasks alone, as many as it counts (${tasksOnly.join(", ")})`);
  const pageCard = peopleFeed.records[theirKey(peopleFeed.list || [], P.shared) || ""];
  check(pageCard?.widgets?.find((w: Json) => w.id === "w_html")?.code?.sha === htmlW.code.sha, "a feed card carries the same code hash as the shared dashboard");
  // Her agent's thread, as its card shows it: its agent, and who said each of its latest messages.
  const agentCard = peopleFeed.records[theirKey(peopleFeed.list || [], thread?.id) || ""];
  const said = agentCard?.convo?.at(-1);
  check(!!agentCard?.agent?.name && said?.text === "AGENT-SAID the tests pass." && said.from === "agent" && said.who === agentCard.agent.name && agentCard.convo.some((m: Json) => m.from === "human" && m.who), `her agent's thread card names its agent and who said each of its latest messages (${JSON.stringify(agentCard?.convo)?.slice(0, 300)})`);
  const offFeed = await post(bob, `/api/agents/${encodeURIComponent(agentThere?.ref)}/follow`, { follow: false });
  check(offFeed.status === 200 && offFeed.follow?.on === false, `bob takes it out of his feed (${offFeed.status} ${offFeed.error || ""})`);
  check((await has([thread?.id, thread?.agent])) && (await things()).agents?.find((a: Json) => a.id === thread?.agent)?.follow?.on === false, "it and its thread stay on his page, out of his feed");
  const keysOff = (await feedKeys()).keys;
  check(!theirKey(keysOff, thread?.id) && !!theirKey(keysOff, T.shared), "its thread leaves his feed; hers of her own stay");
  await post(bob, `/api/agents/${encodeURIComponent(agentThere?.ref)}/follow`, { follow: null });
  const unfollowed = await post(bob, "/api/people/alice/follow", { follow: false });
  const keysUnfollowed = (await feedKeys()).keys;
  check(unfollowed.status === 200 && !keysUnfollowed.some((k) => k.startsWith("their:")) && (await has([T.shared, thread?.id])), `bob unfollows alice: nothing of hers in his feed, all of it on her profile still (${unfollowed.status} ${unfollowed.error || ""})`);
  check(!(await peopleKeys()).length, "nor on People");
  await post(bob, "/api/people/alice/follow", { follow: true });
  const keysBack = (await feedKeys()).keys;
  check(!!theirKey(keysBack, T.shared) && !!theirKey(keysBack, thread?.id), "follows her again: it's all back");

  // ---------- someone alice names ----------
  // carol, whose link alice has: alice names her in a thread bob is on; bob, doesn't know carol.
  const cConnection = await until(async () => ((await connectionOf(carol)).state === "up" ? connectionOf(carol) : null), 30e3);
  await post(alice, "/api/people/find", { link: cConnection?.invite });
  const named = (await post(alice, "/api/talks", { text: "MENTION @carol and @zed, can you look at this?" })).id;
  await onThread(named, "bob");
  const mention = await until(() => {
    const r = recordsCame(bob, alice).filter((x) => x.id === named).at(-1);
    return r?.mentions?.length ? r : null;
  }, 30e3);
  check(mention && JSON.stringify(mention.mentions) === JSON.stringify([carol.acct]), `alice's thread reaches bob naming carol by her account, and not @zed, whom alice's page doesn't know (${JSON.stringify(mention?.mentions)})`);
  const onBob = await until(async () => (await get(bob, `/api/people/alice/things/${encodeURIComponent(named)}`)).thing);
  check(onBob && JSON.stringify(onBob.mentions) === "[]", `bob's page names nobody: he doesn't know carol (${JSON.stringify(onBob?.mentions)})`);
  check((await get(bob, "/api/people/carol")).status === 404, "and nothing of carol's: she's nobody on bob's page");
  check(!(await bell(carol)).some((x) => x.kind === "mention"), "carol's bell doesn't ring: she doesn't see alice's thread");
  await post(carol, "/api/people/find", { link: aConnection.invite });
  await post(carol, "/api/people/alice/contact", { act: "ask" });
  await until(() => askOf(alice, "carol"));
  await post(alice, "/api/people/carol/contact", { act: "yes" });
  await until(() => contactOf(alice, "carol"));
  await onThread(named, "carol");
  check(await until(async () => (await bell(carol)).find((x) => x.kind === "mention" && x.by === "alice"), 30e3), "once she's alice's contact and on it, her bell says alice named her");
  const named1 = (await bell(carol)).find((x) => x.kind === "mention" && x.by === "alice");
  const carolNeeds = async () => ((await side(carol)).data?.unread_counts?.needs || 0) as number;
  const needsNamed = await carolNeeds();
  check(named1?.needs === true && needsNamed >= 1, `and her Needs you (${needsNamed})`);
  // On her phone as in the Mac app's menu: each line opens where the thing is, a contact's own as well.
  const opens = async (h: typeof alice, line: Json | undefined) => ((await get(h, "/api/phones/waiting")).waiting as Json[] | undefined)?.find((w) => w.at === line?.at && w.kind === "news")?.hash;
  check((await opens(carol, named1)) === `/people/alice/things/${named}`, `a notification of it opens alice's thread (${await opens(carol, named1)})`);
  await post(alice, `/api/talks/${encodeURIComponent(named)}/messages`, { text: "MENTION-again any news?" });
  check(await until(async () => JSON.stringify((await get(carol, `/api/people/alice/things/${encodeURIComponent(named)}`)).thing?.body || {}).includes("MENTION-again"), 30e3), "alice writes in it again: carol's copy has it");
  const named2 = (await bell(carol)).find((x) => x.kind === "mention" && x.by === "alice");
  check(named2?.at === named1?.at && (await carolNeeds()) === needsNamed, `that's no new mention: it keeps when she was named (${named1?.at} -> ${named2?.at})`);
  await post(carol, "/api/bell/dismiss", { key: `new:mention::${named1?.id}:alice`, at: named1?.at });
  check((await carolNeeds()) === needsNamed - 1, "she dismisses it: off her Needs you");

  // ---------- comments ----------
  check(await has([thread?.id]), "bob still has her agent's thread");
  const commented = await post(bob, `/api/people/alice/things/${encodeURIComponent(thread?.id)}/comments`, { text: "COMMENT-bob did you try the other branch?" });
  check(commented.status === 200, `bob comments on her agent's thread, from his own page (${commented.status} ${commented.error || ""})`);
  const saidOn = async () => ((await get(alice, `/api/threads/${encodeURIComponent(thread?.id)}/people`)).said || []) as Json[];
  const lane = await until(async () => (await saidOn()).find((c: Json) => c.from === "them" && c.handle === "bob" && /COMMENT-bob/.test(c.text)));
  check(lane?.who === "bob" && lane.held === true, `it's in bob's card on alice's page, held for her (${JSON.stringify(lane)})`);
  check(await until(async () => (await bell(alice)).find((x) => x.kind === "comment" && x.by === "bob")), "and on her bell");
  const needs = await until(async () => {
    const f = await get(alice, `/api/q/feed?feed=1&n=100&filter=needs`);
    const key = `thread:${thread?.id}`;
    return (f.list || []).includes(key) ? f.records?.[key] : null;
  });
  check(needs?.effective === "needs" && needs.asking?.kind === "person" && /^@bob: COMMENT-bob/.test(needs.asking.line) && needs.held_people?.[0]?.id === lane?.id, `her thread needs her while it's held, saying who wrote what (${JSON.stringify(needs?.asking)})`);
  // On her bell too, with what he wrote; on Needs you once, as its thread, not as a line of its own as well.
  const aliceNeeds = async () => ((await side(alice)).data?.unread_counts?.needs || 0) as number;
  const commentLine = (await bell(alice)).find((x) => x.kind === "comment" && x.by === "bob");
  const needsCommented = await aliceNeeds();
  check(commentLine?.needs === false && /COMMENT-bob/.test(commentLine.quote) && needsCommented >= 1, `on her bell with what he wrote, counted on her Needs you as its thread (${JSON.stringify(commentLine)}, ${needsCommented})`);
  check((await opens(alice, commentLine)) === `/threads/${thread?.id}`, `a notification of it opens her thread (${await opens(alice, commentLine)})`);
  check(!(await agentGot(thread?.id)).includes("COMMENT-bob"), "her agent doesn't get it");
  const passed = await post(alice, `/api/threads/${encodeURIComponent(thread?.id)}/people/${lane?.id}/pass`, { note: "NOTE-alice worth a look" });
  const gotIt = await until(async () => ((await agentGot(thread?.id)).includes("COMMENT-bob") ? agentGot(thread?.id) : null));
  check(passed.status === 200 && /@bob wrote on this thread, from another agentbook: «COMMENT-bob/.test(gotIt || "") && /Alice Liddell passed it on to you/.test(gotIt || "") && /Alice Liddell adds: NOTE-alice/.test(gotIt || ""), `alice sends it on: her agent gets it as her message, wrapped as bob's, with her line (${passed.status} ${passed.error || ""})`);
  const asHers = await get(alice, `/api/q/thread/${encodeURIComponent(thread?.id)}?n=40`);
  const saidOwn = (asHers.messages || []).map((k: string) => asHers.records?.[k]).find((m: Json) => /COMMENT-bob/.test(m?.text || ""))?.own;
  check(saidOwn === "NOTE-alice worth a look", `of it, only her note counts as her words: what bob names puts no agent on anything (${JSON.stringify(saidOwn)})`);
  const after = await until(async () => (await saidOn()).find((c: Json) => c.id === lane?.id && c.passed));
  check(after && after.held === false, "and his card says she did: it's held no more");
  check(await until(async () => {
    const f = await get(alice, `/api/q/feed?feed=1&n=100&filter=needs`);
    return !(f.list || []).includes(`thread:${thread?.id}`);
  }), "nor does her thread need her for it");
  check(await until(async () => (await aliceNeeds()) === needsCommented - 1), "and her Needs you counts one less");
  const heard = await until(async () => (await get(bob, `/api/people/alice/things/${encodeURIComponent(thread?.id)}`)).thing?.body?.heard?.find((h: Json) => h.id === lane?.id));
  check(!!heard?.at, `bob's page hears she sent his comment on to her agent (${JSON.stringify(heard)})`);
  // A second message of his is held again, and a reply deals with it without her agent.
  const second = await post(bob, `/api/people/alice/things/${encodeURIComponent(thread?.id)}/comments`, { text: "COMMENT2-bob and the flaky one?" });
  const two = await until(async () => (await saidOn()).find((c: Json) => c.from === "them" && /COMMENT2-bob/.test(c.text)));
  check(second.status === 200 && two?.held === true, "his next message comes held, in the same card (by him)");
  const replied = await post(alice, `/api/threads/${encodeURIComponent(thread?.id)}/people/${two?.id}/reply`, { text: "REPLY-alice not yet" });
  check(replied.status === 200 && replied.reply?.to === two?.id && replied.reply.from === "you", `alice replies in his card (${JSON.stringify(replied)})`);
  const now = await saidOn();
  check(now.find((c: Json) => c.id === two?.id)?.held === true && now.at(-1)?.text === "REPLY-alice not yet" && !(await agentGot(thread?.id)).includes("COMMENT2-bob"), "his message is still held: only Send or Reject deals with it");
  await post(alice, `/api/threads/${encodeURIComponent(thread?.id)}/people/${two?.id}/reply`, { text: "REPLY2-alice later today" });
  check((await saidOn()).filter((c: Json) => c.from === "you").length === 2, "she can reply again: replies are many");
  const rid = replied.reply?.id;
  // Rejected: her agent never gets it, he isn't told, and Undo holds it again.
  const onTheirs = `/api/threads/${encodeURIComponent(thread?.id)}/people`;
  const rejected = await post(alice, `${onTheirs}/reject`, { ids: [two?.id] });
  const no = (await saidOn()).find((c: Json) => c.id === two?.id);
  check(rejected.status === 200 && no?.held === false && !!no.rejected && !no.passed, `she rejects it: held no more, and marked so on her page (${JSON.stringify(no)})`);
  check(await until(async () => !((await get(alice, "/api/q/feed?feed=1&n=100&filter=needs")).list || []).includes(`thread:${thread?.id}`)), "and her thread doesn't need her for it");
  const hisCopy = JSON.stringify((await get(bob, `/api/people/alice/things/${encodeURIComponent(thread?.id)}`)).thing || {});
  check(!/reject/i.test(hisCopy), "bob's page hears nothing of that");
  await post(alice, `${onTheirs}/reject`, { ids: [two?.id], undo: true });
  check((await saidOn()).find((c: Json) => c.id === two?.id)?.held === true, "Undo holds it again");
  // Two at once: one message to her agent, oldest first. An Owner of the thread is held as anyone is.
  const own = await post(alice, `/api/threads/${encodeURIComponent(thread?.id)}/people`, { user: "bob", role: "own" });
  await until(async () => (await get(bob, `/api/people/alice/things/${encodeURIComponent(thread?.id)}`)).thing?.body?.role === "own");
  await post(bob, `/api/people/alice/things/${encodeURIComponent(thread?.id)}/comments`, { text: "COMMENT3-bob and the slow one" });
  const three = await until(async () => (await saidOn()).find((c: Json) => c.from === "them" && /COMMENT3-bob/.test(c.text)));
  check(own.status === 200 && three?.held === true && !(await agentGot(thread?.id)).includes("COMMENT3-bob"), `made an Owner of it, what he writes is still held (${own.status} ${own.error || ""} ${JSON.stringify(three)})`);
  const sentBoth = await post(alice, `${onTheirs}/pass`, { ids: [three?.id, two?.id] });
  const gotBoth = await until(async () => ((await agentGot(thread?.id)).includes("COMMENT3-bob") ? agentGot(thread?.id) : null));
  check(sentBoth.status === 200 && /COMMENT2-bob[^»]*»(\\n)+[^«]*«COMMENT3-bob[^»]*»\\n\(Alice Liddell passed them on to you/.test(gotBoth || ""), `she sends both: one message, his words in the order they came (${sentBoth.status} ${sentBoth.error || ""} ${(gotBoth || "").slice(-600)})`);
  const done = (await saidOn()).filter((c: Json) => [two?.id, three?.id].includes(c.id));
  check(done.length === 2 && done.every((c: Json) => c.passed && !c.held), "and neither is held any more");
  check((await post(alice, `${onTheirs}/reject`, { ids: [two?.id] })).status === 409 && (await post(alice, `${onTheirs}/pass`, { ids: [two?.id] })).status === 409, "one that was sent can't be rejected, or sent again");
  await onThread(thread?.id, "carol");
  const onCarol = await until(async () => {
    const t = await get(carol, `/api/people/alice/things/${encodeURIComponent(lane?.id)}`);
    const a = await get(carol, `/api/people/alice/things/${encodeURIComponent(rid)}`);
    return t.thing && a.thing ? { t: t.thing, a: a.thing } : null;
  }, 30e3);
  check(onCarol?.t.author === "bob" && /COMMENT-bob/.test(onCarol.t.body.text) && onCarol.a.author === "alice" && onCarol.a.body.to === two?.id, `carol, who sees the thread, gets bob's comment signed by bob, and alice's reply (${JSON.stringify(onCarol)?.slice(0, 300)})`);

  // ---------- a group with people elsewhere in it ----------
  const gid = (await post(alice, "/api/groups", { name: "Ledger import" })).id;
  const otherGid = (await post(alice, "/api/groups", { name: "Other group" })).id;
  await post(alice, `/api/groups/${gid}/threads`, { post: thread?.id });
  const askB = await post(alice, `/api/groups/${gid}/members`, { user: "bob" });
  const askC = await post(alice, `/api/groups/${gid}/members`, { user: "carol" });
  check(!!gid && askB.asked === true && askC.asked === true, `alice puts bob and carol in her group: each is asked (${JSON.stringify([askB, askC])})`);
  const members = async () => ((await get(alice, `/api/groups/${gid}`)).members || []).map((m: Json) => m.user).filter(Boolean);
  check(!(await members()).length, "neither is in it before they say yes");
  const bobAsk = await until(async () => (await get(bob, "/api/people/alice/spaces")).spaces?.find((x: Json) => x.space === `group:${gid}` && x.state === "asked"));
  check(bobAsk?.name === "Ledger import" && (await until(async () => (await bell(bob)).find((x) => x.kind === "space" && x.by === "alice"))), "bob's page has her ask, by the group's name, on his bell");
  const invited = (await bell(bob)).find((x) => x.kind === "space" && x.by === "alice");
  const bobNeeds = async () => ((await side(bob)).data?.unread_counts?.needs || 0) as number;
  const needsInvited = await bobNeeds();
  check(invited?.needs === true && invited.space === `group:${gid}` && needsInvited >= 1, `and on his Needs you, saying which group, to answer it there (${JSON.stringify(invited)})`);
  await until(async () => (await get(carol, "/api/people/alice/spaces")).spaces?.find((x: Json) => x.space === `group:${gid}`));
  await post(bob, `/api/people/alice/spaces/group/${gid}`, { yes: true });
  check(!(await bell(bob)).some((x) => x.kind === "space" && x.by === "alice") && (await bobNeeds()) === needsInvited - 1, "he accepts: off his bell and Needs you");
  await post(carol, `/api/people/alice/spaces/group/${gid}`, { yes: true });
  check(await until(async () => ["bob", "carol"].every((u) => members().then((m) => m.includes(u)))), "each says yes: both are in it on alice's page");
  const theirGroup = (w: Who) => until(async () => (await get(w, "/api/people/alice/things")).groups?.find((g: Json) => g.id === gid));
  const bg = await theirGroup(bob);
  check(bg?.body?.name === "Ledger import" && bg.body.members.some((m: Json) => m.handle === "carol" && !m.username) && bg.body.members.some((m: Json) => m.you) && bg.body.threads.some((t: Json) => t.id === thread?.id && t.by === "alice" && t.username === "alice"), `bob's page has the group, who's in it (carol by her handle: he doesn't know her; and him) and alice's thread in it (${JSON.stringify(bg?.body)?.slice(0, 400)})`);
  const inGroup = (await sees("bob")).on.find((x: Json) => x.kind === "group" && x.id === gid);
  check(inGroup?.threads.some((x: Json) => x.id === thread?.id && x.files >= 1), `alice's list of what bob sees has her thread under the group, and the files he reads the diffs of (${JSON.stringify(inGroup)})`);
  const herThread = await get(alice, `/api/sessions/${encodeURIComponent(thread?.id)}`);
  check(JSON.stringify(herThread.through || []).includes(`"user":"bob"`) && JSON.stringify(herThread.through || []).includes("Ledger import"), `and the thread says who sees it through the group (${JSON.stringify(herThread.through)})`);
  const groupCard = await until(async () => {
    const f = await get(bob, "/api/q/feed?people=1&sort=activity&n=100&filter=groups");
    const k = theirKey(f.list || [], gid);
    return k ? f.records[k] : null;
  });
  check(groupCard?.type === "group" && groupCard.title === "Ledger import" && groupCard.members >= 2 && groupCard.threads?.some((t: Json) => t.id === thread?.id && t.by === "@alice"), `on bob's People, her group: its name, how many are in it, and her thread in it as hers (${JSON.stringify(groupCard)?.slice(0, 300)})`);
  const fullRefused = await post(alice, `/api/sessions/${encodeURIComponent(thread?.id)}/mode`, { mode: "full" });
  check(fullRefused.status === 403 && /another agentbook/.test(fullRefused.error || ""), `alice's thread in it can't go to Full access while they're in it (${fullRefused.status} ${fullRefused.error || ""})`);
  const adminRefused = await post(alice, `/api/sessions/${encodeURIComponent(thread?.id)}/mode`, { mode: "admin" });
  check(adminRefused.status === 403 && /another agentbook/.test(adminRefused.error || ""), `nor be put on Admin (${adminRefused.status} ${adminRefused.error || ""})`);
  const startRefused = await post(alice, "/api/launch", { agent: thread?.agent, prompt: "Run the import", mode: "admin", group: gid, admin_in: true });
  check(startRefused.status === 403 && /another agentbook/.test(startRefused.error || ""), `nor can one start on Admin there (${startRefused.status} ${startRefused.error || ""})`);

  // bob's thread, put in it: to carol through alice's connection, signed by bob.
  turn(bob, "bob-1", "970101", "check the ledger totals", "BOB-SAID the totals match.");
  const bobThread = await until(async () => ((await stateOf((p) => get(bob, p))).sessions || []).find((s: Json) => s.id === "bob-1" || s.session_id === "bob-1"));
  const putIn = await post(bob, `/api/people/alice/spaces/group/${gid}/threads`, { post: bobThread?.id });
  check(putIn.status === 200, `bob puts a thread of his in it (${putIn.status} ${putIn.error || ""})`);
  const key = encodeURIComponent(`group:${gid}/${bobThread?.id}`);
  const relayed = await until(async () => (await get(carol, `/api/people/alice/things/${key}`)).thing, 30e3);
  check(relayed?.author === "bob" && relayed.body.messages?.some((m: Json) => /BOB-SAID/.test(m.text)) && !JSON.stringify(relayed).includes("secret-step"), `it reaches carol through alice's connection, signed by bob, with its conversation and not its steps (${JSON.stringify(relayed)?.slice(0, 200)})`);
  check(await until(async () => (await theirGroup(carol))?.body?.threads?.some((t: Json) => t.id === bobThread?.id && t.by === "bob" && t.title === "check the ledger totals")), "carol's copy of the group lists it, as bob's, by its title");
  const homeSees = (await get(alice, `/api/spaces/group/${gid}/elsewhere`)).threads || [];
  check(homeSees.some((t: Json) => t.id === bobThread?.id && t.handle === "bob" && t.username === "bob") && (await get(alice, `/api/people/bob/things/${key}`)).thing?.author === "bob", `alice, its home, sees it in her group too, as bob's copy (${JSON.stringify(homeSees)})`);
  // What bob's page says alice and carol see of his: that thread, through her group.
  const ofBobs = async (user: string) => (await get(bob, `/api/people/${user}/sees`)) as Json;
  const [bySeesA, bySeesC] = [await ofBobs("alice"), await ofBobs("carol")];
  const inHers = (s: Json) => s.on?.find((x: Json) => x.whose === "alice" && x.kind === "group" && x.id === gid);
  check(inHers(bySeesA)?.threads.map((x: Json) => x.id).join() === bobThread?.id && inHers(bySeesA).name === "Ledger import" && bySeesA.counts.threads === seen(bySeesA).length, `bob's page lists his thread in alice's group among what alice sees (${JSON.stringify(inHers(bySeesA))})`);
  const bobsThrough: Json[] = (await get(bob, `/api/sessions/${encodeURIComponent(bobThread?.id)}`)).through || [];
  check(bySeesC.status === 404 ? bobsThrough.find((x) => x.user === "alice")?.more === 1 : !!inHers(bySeesC), `carol, in it too, counts as well, known to bob's page or not (${bySeesC.status} ${JSON.stringify(bobsThrough)})`);
  // A copy alice's connection changed: carol's page refuses it.
  const item = recordsCame(carol, alice).filter((r) => r.id === bobThread?.id && r.space === `group:${gid}`).at(-1);
  connectionDb(alice).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), carol.acct, "records", JSON.stringify({ items: [{ ...item, body: { ...item.body, title: "FORGED by alice's connection" } }] }), null);
  check(await until(() => recordsCame(carol, alice).some((r) => r.body?.title === "FORGED by alice's connection")), "a copy alice's connection changed reaches carol's connection");
  await sleep(1000);
  check((await get(carol, `/api/people/alice/things/${key}`)).thing?.body?.title !== "FORGED by alice's connection", "and her page refuses it: bob's signature doesn't hold over it");

  // bob's brief: on alice's group as his, told to her thread in it as information.
  const brief = "Import the ledger. BRIEF-bob: the March totals are off by 3.";
  await post(bob, `/api/people/alice/spaces/group/${gid}/propose`, { what: "brief", body: { text: brief } });
  const briefed = await until(async () => ((g) => (/BRIEF-bob/.test(g.brief || "") ? g : null))(await get(alice, `/api/groups/${gid}`)));
  check(briefed?.brief_by?.user === "bob", `bob's brief is on alice's group, by him (${JSON.stringify(briefed?.brief_by)})`);
  check(briefed?.events?.some((e: Json) => /^bob changed the brief/.test(e.text)) && /what the people in it write/.test(briefed.told?.start || ""), `her thread in it hears it as bob's, information and not her instructions (${String(briefed?.told?.start).slice(-200)})`);
  check(await until(async () => /BRIEF-bob/.test((await theirGroup(carol))?.body?.brief || "")), "carol's copy has it");
  // A message to every thread in it, which groups took before: his page sends none, and hers refuses one from an older agentbook.
  check((await post(bob, `/api/people/alice/spaces/group/${gid}/propose`, { what: "note", body: { text: "NOTE-bob" } })).status === 400, "bob's page sends no message to every thread in it");
  connectionDb(bob).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), alice.acct, "propose", JSON.stringify({ space: `group:${gid}`, id: "note-from-before", what: "note", body: { text: "NOTE-bob from before" } }), null);
  check((await until(() => /a note from @bob for group:\S+ was refused/.test(fs.readFileSync(logFile(alice), "utf8")))) && !JSON.stringify(await get(alice, `/api/groups/${gid}`)).includes("NOTE-bob"), "and alice's refuses one from an older agentbook");
  // A proposal for a group carol isn't in, sent by her connection, and a file named ../x from bob: refused.
  connectionDb(carol).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), alice.acct, "propose", JSON.stringify({ space: `group:${otherGid}`, id: "proposal-from-outside", what: "brief", body: { text: "BRIEF-carol-outside" } }), null);
  await post(bob, `/api/people/alice/spaces/group/${gid}/propose`, { what: "file", body: { path: "../x", data: Buffer.from("escape").toString("base64") } });
  await post(bob, `/api/people/alice/spaces/group/${gid}/propose`, { what: "file", body: { path: "data/ok.csv", data: Buffer.from("a,b\n1,2\n").toString("base64") } });
  const files = await until(async () => {
    const g = await get(alice, `/api/groups/${gid}`);
    return g.file_list?.some((f: Json) => f.path === "data/ok.csv") ? g.file_list : null;
  });
  check(files && !files.some((f: Json) => /(^|\/)x$/.test(f.path)), `bob's file lands in the group's folder; one named ../x doesn't (${JSON.stringify(files?.map((f: Json) => f.path))})`);
  check((await until(() => fs.readFileSync(logFile(alice), "utf8").includes(`for group:${otherGid}, which they aren't in: refused`))) && !/BRIEF-carol-outside/.test((await get(alice, `/api/groups/${otherGid}`)).brief || ""), "carol's proposal for a group she isn't in is refused");
  // bob leaves: his thread goes from carol's page.
  await post(bob, `/api/people/alice/spaces/group/${gid}/leave`, {});
  check(await until(async () => !(await members()).includes("bob")), "bob leaves: he's out of alice's group");
  check(await until(async () => (await get(carol, `/api/people/alice/things/${key}`)).status === 404, 30e3), "and his thread goes from carol's page");

  // ---------- a page bob's agent writes ----------
  const pid = (await post(alice, "/api/pages", { title: "PAGE-shared" })).id;
  await post(alice, `/api/pages/${pid}/write`, { widgets: [{ id: "w1", type: "note", title: "Plan", data: { text: "v1 by alice" } }, { id: "wh", type: "html", title: "HTML", data: { html: "<b>hers</b>" } }] });
  const v1 = (await get(alice, `/api/pages/${pid}`)).version;
  const askP = await post(alice, `/api/pages/${pid}/contributors`, { user: "bob" });
  await until(async () => (await get(bob, "/api/people/alice/spaces")).spaces?.find((x: Json) => x.space === `page:${pid}`));
  await post(bob, `/api/people/alice/spaces/page/${pid}`, { yes: true });
  check(askP.asked === true && (await until(async () => (await get(alice, `/api/pages/${pid}`)).contributors?.some((c: Json) => c.user === "bob"))), "alice adds bob to her page: he says yes, and contributes");
  await until(async () => (await get(bob, `/api/people/alice/things/${pid}`)).thing);
  check((await post(bob, "/api/hello", { proc: "bob-box", agent: "Claude", session_id: "bob-2", cwd: project })).status === 200, "a Claude Code session of bob's, on his machine");
  const tool = async (name: string, args: Json) => (await post(bob, `/api/mcp?proc=bob-box&cwd=${encodeURIComponent(project)}`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).result;
  const bobs = (await until(async () => (await stateOf((p) => get(bob, p))).agents.find((a: Json) => a.mine)))?.id as string;
  const unseen = JSON.stringify([await tool("ab_page_list", {}), await tool("ab_page_read", { page: `@alice/${pid}` })]);
  check(!/PAGE-shared|v1 by alice/.test(unseen) && /No artifact /.test(unseen), `bob's agent doesn't see alice's page before he puts it on (${unseen.slice(0, 300)})`);
  const bobOn = await post(bob, `/api/people/alice/spaces/page/${pid}/agents`, { agent: bobs });
  check(bobOn.agents?.some((a: Json) => a.id === bobs && a.role === "edit") && !JSON.stringify(await get(alice, `/api/pages/${pid}`)).includes(`"agents":[{"agent":"${bobs}"`), `he puts it on, on his own agentbook (${JSON.stringify(bobOn)})`);
  const listed = await tool("ab_page_list", {});
  check(JSON.stringify(listed).includes(`@alice/${pid}`), `bob's agent finds alice's page among its pages (${JSON.stringify(listed)?.slice(0, 300)})`);
  const read = await tool("ab_page_read", { page: `@alice/${pid}` });
  check(/v1 by alice/.test(JSON.stringify(read)) && !/hers/.test(JSON.stringify(read)) && /alice's dashboard/.test(JSON.stringify(read)), "and reads its copy, labeled as hers, without her html widget");
  const html = await tool("ab_page_write", { page: `@alice/${pid}`, widgets: [{ id: "w9", type: "html", title: "Mine", data: { html: "<script>1</script>" } }] });
  check(html?.isError && /Nothing was sent/.test(JSON.stringify(html)), `an html widget from it is refused (${JSON.stringify(html)?.slice(0, 200)})`);
  const wrote2 = await tool("ab_page_write", { page: `@alice/${pid}`, widgets: [{ id: "w1", type: "note", title: "Plan", data: { text: "v2 by bob's agent" } }] });
  check(!wrote2?.isError, `it writes the page (${JSON.stringify(wrote2)?.slice(0, 200)})`);
  const v2 = await until(async () => {
    const pg = await get(alice, `/api/pages/${pid}`);
    return pg.widgets?.find((w: Json) => w.id === "w1")?.data?.text === "v2 by bob's agent" ? pg : null;
  });
  const last = (v2?.history || v2?.versions || []).find((v: Json) => v.v === v2?.version) || (v2?.history || v2?.versions || [])[0];
  check(v2 && last?.by?.user === "bob" && last.by.as === "Claude", `a new version on alice's page, by "@bob's Claude" (${JSON.stringify(last?.by)})`);
  check(v2?.widgets?.find((w: Json) => w.id === "wh")?.type === "html", "her html widget as it was");
  connectionDb(bob).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), alice.acct, "propose", JSON.stringify({ space: `page:${pid}`, id: "proposal-html", what: "page", body: { widgets: [{ id: "wh", type: "note", data: { text: "over her html" } }], agent: "Claude" } }), null);
  check(await until(() => fs.readFileSync(logFile(alice), "utf8").includes("only the page's owner changes")) && (await get(alice, `/api/pages/${pid}`)).widgets?.find((w: Json) => w.id === "wh")?.type === "html", "one sent past bob's page, over her html widget, is refused by hers");
  const restored = await post(alice, `/api/pages/${pid}/restore`, { v: v1 });
  check(restored.status === 200 && (await get(alice, `/api/pages/${pid}`)).widgets?.find((w: Json) => w.id === "w1")?.data?.text === "v1 by alice", "alice restores the one before");
  await post(alice, `/api/pages/${pid}/contributors`, { user: "bob", remove: true });
  check(await until(async () => !(await get(bob, "/api/people/alice/spaces")).spaces?.some((x: Json) => x.space === `page:${pid}`)), "alice takes bob off it: his page hears so");
  check(!JSON.stringify(await tool("ab_page_list", {})).includes(`@alice/${pid}`), "and his agent doesn't find it any more");

  // ---------- a task and a note carol is on ----------
  const tid = (await post(alice, "/api/tasks", { text: "TASK-shared ship the importer" })).id;
  const askT = await post(alice, `/api/tasks/${tid}/people`, { user: "carol" });
  // A contact's record can fit on the wire alone even when UTF-8 puts it over the batch target.
  const sharedText = "The importer reads CSV. " + "表".repeat(64000);
  const nid = (await post(alice, "/api/notes", { title: "NOTE-shared", text: sharedText })).id;
  const askN = await post(alice, `/api/notes/${nid}/people`, { user: "carol" });
  check(askT.asked === true && askN.asked === true, "alice puts carol on a task and a note: she's asked");
  await until(async () => ((await get(carol, "/api/people/alice/spaces")).spaces || []).filter((x: Json) => x.state === "asked").length >= 2);
  await post(carol, `/api/people/alice/spaces/task/${tid}`, { yes: true });
  await post(carol, `/api/people/alice/spaces/note/${nid}`, { yes: true });
  check(await until(async () => (await get(carol, "/api/people/alice/things")).notes?.some((n: Json) => n.id === nid && n.body.text === sharedText)), "a 192 KB note goes alone and arrives intact");
  // A thread of alice's agent's that comments in the note reads what carol writes there: no Full access for it.
  turn(alice, "alice-2", "970002", "write up the importer", "AGENT-SAID wrote it up.");
  const alice2 = await until(async () => ((await stateOf((p) => get(alice, p))).sessions || []).find((s: Json) => s.id === "alice-2" || s.session_id === "alice-2"));
  await post(alice, "/api/hello", { proc: "alice-box", agent: "Claude", session_id: "alice-2", cwd: project });
  await post(alice, `/api/notes/${nid}/agents`, { agent: alice2?.agent });
  const tied = (await post(alice, `/api/mcp?proc=alice-box&cwd=${encodeURIComponent(project)}`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_note_comment", arguments: { note: nid, text: "AGENT-alice it reads CSV only" } } })).result;
  const noteFull = await post(alice, `/api/sessions/${encodeURIComponent(alice2?.id)}/mode`, { mode: "full" });
  check(!tied?.isError && noteFull.status === 403 && /the doc "NOTE-shared"/.test(noteFull.error || ""), `a thread that comments in her note can't go to Full access while carol's on it (${noteFull.status} ${noteFull.error || ""}; ${JSON.stringify(tied)?.slice(0, 160)})`);
  const task = await until(async () => (await get(carol, "/api/people/alice/things")).tasks?.find((t: Json) => t.id === tid && t.body.people?.some((p: Json) => p.you)));
  check(task?.body?.people?.some((p: Json) => p.username === "alice"), `carol's page has the task, with who's on it (${JSON.stringify(task?.body)})`);
  await post(carol, `/api/people/alice/spaces/note/${nid}/propose`, { what: "comment", body: { text: "COMMENT-carol and TSV?" } });
  await post(carol, `/api/people/alice/spaces/note/${nid}/propose`, { what: "suggestion", body: { find: "reads CSV", replace: "reads CSV and TSV", why: "both come in" } });
  const note = await until(async () => {
    const n = await get(alice, `/api/notes/${nid}`);
    const x = n.note || n;
    return x.comments?.some((c: Json) => c.by?.user === "carol") && x.suggestions?.some((g: Json) => g.by?.user === "carol") ? x : null;
  });
  check(note, "her comment and her suggestion are on alice's note, as hers");
  check(await until(async () => (await get(carol, "/api/people/alice/things")).notes?.find((n: Json) => n.id === nid && n.body.comments?.some((c: Json) => c.by === "@carol"))), "and on carol's copy of it");
  const noteCard = await until(async () => {
    const f = await get(carol, "/api/q/feed?people=1&sort=activity&n=100&filter=notes");
    const k = theirKey(f.list || [], nid);
    return k && f.records[k].comments ? f.records[k] : null;
  });
  check(noteCard?.type === "note" && noteCard.title === "NOTE-shared" && /reads CSV/.test(noteCard.text || "") && noteCard.people?.includes("you") && noteCard.comments >= 1, `on carol's People, the note she's on: its text, her on it, and its comments counted (${JSON.stringify(noteCard)?.slice(0, 300)})`);
  await post(alice, `/api/notes/${nid}/people`, { user: "bob" });
  check(await until(async () => (await get(alice, `/api/spaces/note/${nid}/elsewhere`)).people?.some((x: Json) => x.username === "bob" && x.state === "asked")), "alice asks bob onto the note too: her page lists the ask");
  await until(async () => (await get(bob, "/api/people/alice/spaces")).spaces?.some((x: Json) => x.space === `note:${nid}`));
  const tookBack = await post(alice, `/api/spaces/note/${nid}/elsewhere/bob/take-back`, {});
  check(tookBack.taken_back === true && (await until(async () => !(await get(bob, "/api/people/alice/spaces")).spaces?.some((x: Json) => x.space === `note:${nid}`))), "she takes it back before he says yes: his page hears so");

  // ---------- what someone may do there ----------
  // alice asks bob onto a page to comment, and carol onto a doc to view: each hears which, their copies carry it, and her
  // connection refuses the rest.
  // The page is one ab_dashboard_write made, with no connector: its variables and range alone keep nobody off it.
  const rp = (await post(alice, "/api/procs/alice-box/dashboards", { title: "PAGE-roles", range: "7d", vars: [{ id: "env", values: ["prod", "staging"], default: "prod" }], panels: [] })).id;
  await post(alice, `/api/pages/${rp}/write`, { widgets: [{ id: "w1", type: "note", title: "Plan", data: { text: "hers alone" } }] });
  const askR = await post(alice, `/api/pages/${rp}/contributors`, { user: "bob", role: "comment" });
  await post(alice, "/api/connectors", { kind: "datadog", api_key: dd.apiKey, app_key: dd.appKey, settings: { site: "us5.datadoghq.com" } });
  const LATENCY = { id: "latency", type: "metric", title: "Latency", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request.duration{env:$env}" }, thresholds: { warn: 1, bad: 2 } };
  const pendingQuery = await post(alice, "/api/procs/alice-box/dashboards", { dashboard: rp, test: true, panels: [LATENCY] });
  check(pendingQuery.test === true && pendingQuery.notes?.some((n: string) => /^@bob on another agentbook is on this dashboard or invited/.test(n)), `her agent may connect a source while he's asked, and hears he'll see its numbers (${JSON.stringify(pendingQuery).slice(0, 300)})`);
  const line = await until(async () => (await bell(bob)).find((x) => x.kind === "space" && x.space === `page:${rp}`));
  check(askR.asked === true && line?.role === "comment" && /invited you to their page "PAGE-roles" as Commenter/.test(line.text || ""), `alice asks bob onto a page, to comment: his bell says so (${JSON.stringify(line)} ${JSON.stringify(askR)})`);
  const roleThere = async (w: Who, space: string) => (await get(w, "/api/people/alice/spaces")).spaces?.find((x: Json) => x.space === space)?.role;
  check((await roleThere(bob, `page:${rp}`)) === "comment" && (await get(alice, `/api/spaces/page/${rp}/elsewhere`)).people?.find((x: Json) => x.username === "bob")?.role === "comment", "both pages say what he's asked to do");
  await post(bob, `/api/people/alice/spaces/page/${rp}`, { yes: true });
  const onPage = () => get(alice, `/api/pages/${rp}`).then((p) => p.contributors?.find((c: Json) => c.user === "bob"));
  check(await until(async () => (await onPage())?.role === "comment"), "he says yes: on it, to comment");
  const copyRole = (w: Who, id: string, role: string) => until(async () => (await get(w, `/api/people/alice/things/${id}`)).thing?.body?.role === role, 30e3);
  check(await copyRole(bob, rp, "comment"), "his copy of it carries that");
  // A connector on it: his copy has each panel's numbers for the range it opens on, and when they came.
  const PANELS = [LATENCY, { id: "by_service", type: "chart", title: "By service", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request.duration{env:$env} by {service}" }, shape: { series: "labels.service" } }, { id: "drawn", type: "html", title: "Drawn", query: { source: "datadog", lang: "spans", text: "env:$env", compute: "count", by: "service", limit: 3 }, shape: { html: "<ol id=o></ol>", js: "agentbook.on(() => document.getElementById('o').replaceChildren(...(agentbook.data?.rows || []).map((r) => Object.assign(document.createElement('li'), { textContent: Object.values(r).join(': ') }))))" } }, { id: "number", type: "metric", data: { value: 52, series: [48, 52] } }];
  const datasetOnly = await post(alice, "/api/procs/alice-box/dashboards", { dashboard: rp, datasets: { latency: { query: LATENCY.query } } });
  check(datasetOnly.changed && !datasetOnly.notes?.some((n: string) => n.includes("@bob")), "a named dataset alone shares no numbers");
  const events = { id: "events", type: "chart", query: { source: "datadog", lang: "metrics", text: "avg:release.duration{*}" }, markers: { source: "datadog", lang: "events", text: "env:$env" } };
  const stacked = PANELS.map((p) => ["latency", "number"].includes(p.id) ? { ...p, width: "quarter", stack: "totals" } : p);
  const connected = await post(alice, "/api/procs/alice-box/dashboards", { dashboard: rp, panels: [...stacked, events] });
  check(connected.notes?.some((n: string) => n.includes("@bob")), "the first visible panel names outside viewers even when the grid already has a dataset");
  const bobsCopy = async (q = "") => (await get(bob, `/api/people/alice/things/${rp}${q}`)).thing?.body;
  const w = (b: Json, id: string) => b?.widgets?.find((x: Json) => x.id === id);
  const copied = await until(async () => {
    const b = await bobsCopy();
    return w(b, "latency")?.at ? b : null;
  }, 30e3);
  check(connected.changed && w(copied, "latency")?.panel === true && Number(w(copied, "latency").data?.value) > 0 && w(copied, "latency").thresholds?.bad === 2 && w(copied, "by_service")?.data?.series?.length === 4 && w(copied, "by_service").data.times?.length > 10 && w(copied, "drawn")?.data?.data?.rows?.length === 3 && w(copied, "number")?.data?.value === 52 && !w(copied, "number").panel, `his copy has each panel's numbers, with when they came, beside the saved widgets (${JSON.stringify([connected.error, copied])?.slice(0, 500)})`);
  check(copied?.view?.range === "7d" && copied.view.vars?.[0]?.label === "Env" && copied.view.vars[0].value === "prod", `and says what they're for: the range it opens on and what's picked (${JSON.stringify(copied?.view)})`);
  check(w(copied, "latency")?.stack === "totals" && w(copied, "number")?.stack === "totals", "a connector panel and a saved metric keep their shared column");
  const secret = (b: unknown) => /datadog|trace\.http|"query"|dd-ap[ip]/i.test(JSON.stringify(b));
  check(!!copied && !secret(copied) && !secret(recordsCame(bob, alice).filter((r) => r.id === rp)), "nothing that reached his agentbook has a query or names the connector");
  const frame = await call(bob, `/api/people/alice/pages/${rp}/frame/drawn`).then((r) => r.text());
  check(/<ol id=o>/.test(frame) && !secret(frame), "a panel with code of its own opens in a frame of his agentbook's");
  // He opens it: alice's agentbook asks again, for that range alone.
  await sleep(600);
  const local = await post(alice, `/api/pages/${rp}/panels`, { vars: { env: "staging" }, panels: ["events"] });
  const callsBefore = dd.calls.length;
  const newer = await bobsCopy("?fresh=1&range=90d&env=staging");
  check(local.panels?.[0]?.data?.markers?.[0]?.label === "Deployed to staging" && w(newer, "events")?.data?.markers?.[0]?.label === "Deployed to prod", "a staging event on the owner's chart never replaces a production event on the shared default view");
  check(Date.parse(w(newer, "latency")?.at) > Date.parse(w(copied, "latency").at) && dd.calls.length > callsBefore && !JSON.stringify(dd.calls.slice(callsBefore)).includes("staging") && newer.view.range === "7d", `opening it brings newer numbers, and he picks nothing (${w(copied, "latency").at} -> ${w(newer, "latency")?.at})`);
  if (hasChrome) {
    await post(bob, "/api/history", { machine: bob.env.AGENTBOOK_MACHINE, days: 0, out_agents: [], out_folders: [], codex_tools: false, claude_plugin: false });
    const browser = await browserFor("shared-grid", bob.base, bob.cookie);
    try {
      const tab = await browser.openTab();
      // Advance the dashboard's minute interval on demand, with the page still open.
      await tab.go("#/people");
      await tab.js(`(() => {
        const start = window.setInterval.bind(window);
        window.setInterval = (fn, ms, ...args) => {
          if (ms === 60000 && document.querySelector('.their-page')) window.pollGrid = fn;
          return start(fn, ms, ...args);
        };
        location.hash = '#/people/alice/things/${rp}';
      })()`);
      const address = /\/frame\/drawn/;
      const first = await browser.frame(address);
      check(first && await until(() => first.js("document.querySelectorAll('#o li').length === 3")), "his browser draws the first version of the HTML panel");
      check(await tab.js(`(() => {
        const items = document.querySelectorAll('.their-page .wg-col[data-span="3"] > .wg--metric');
        if (items.length !== 2) return false;
        const [a,b] = [...items].map(x => x.getBoundingClientRect());
        return a.left === b.left && a.bottom < b.top;
      })()`), "nonadjacent members of the same stack appear one above the other at quarter width");
      const edit = async (title: string, changes: Json) => {
        const saved = await post(alice, "/api/procs/alice-box/dashboards", { dashboard: rp, panels: [{ id: "drawn", title, ...changes }] });
        if (!saved.changed || !(await until(async () => (await bobsCopy())?.version === saved.version))) return false;
        if (!(await tab.js("typeof window.pollGrid === 'function' && (window.pollGrid(), true)"))) return false;
        return until(() => tab.js(`document.querySelector('.their-page .wg--html h3')?.textContent === ${JSON.stringify(title)}`));
      };
      const same = await edit("Two services", { query: { ...PANELS.find((p) => p.id === "drawn")!.query, limit: 2 } });
      check(same && first && await until(() => first.js("document.querySelectorAll('#o li').length === 2")), "new rows reach the same frame when the code has not changed");
      const changed = await edit("New caption", { shape: { html: "<h4>Totals by service</h4>" } });
      const next = changed && first && await browser.frame(address, [first.id]);
      check(next && await until(() => next.js("document.querySelector('h4')?.textContent === 'Totals by service'")), "new HTML under the same widget id replaces the old document on the next poll");
    } finally {
      await browser.close();
    }
  }
  // Naming it to the agent puts it on, as naming one of his own does.
  await post(bob, `/api/sessions/${encodeURIComponent((await stateOf((p) => get(bob, p))).sessions.find((s: Json) => s.session_id === "bob-2" || s.id === "bob-2")?.id)}/messages`, { text: `have a look at @alice/${rp}` });
  const inList = JSON.stringify(await until(async () => {
    const l = await tool("ab_page_list", {});
    return JSON.stringify(l).includes(`@alice/${rp}`) ? l : null;
  }));
  const noWrite = await tool("ab_page_write", { page: `@alice/${rp}`, widgets: [{ id: "w1", type: "note", title: "Plan", data: { text: "by bob's agent" } }] });
  // Let the agent open the large widget first. A list of dashboards only reads the headers.
  const appendix = "Results ".repeat(5200) + "End of report";
  const extended = await post(alice, `/api/pages/${rp}/write`, { widgets: [{ id: "appendix", type: "doc", data: { text: appendix } }] });
  await until(async () => (await things()).pages?.some((page: Json) => page.id === rp && page.body.version === extended.version));
  const agentRead = JSON.stringify(await tool("ab_page_read", { page: `@alice/${rp}` }));
  check(extended.changed && agentRead.includes(appendix), "the agent can read the full saved document without opening the grid in a browser");
  check(/Latency/.test(agentRead) && /Newer ones were just asked for/.test(agentRead) && !secret(agentRead), `his agent reads the numbers, and how old they are (${agentRead.slice(0, 200)})`);
  check(inList.includes("you can only read it") && noWrite?.isError && /they're a Commenter of it/.test(JSON.stringify(noWrite)), `his agent is told, and can't write it (${JSON.stringify(noWrite)?.slice(0, 300)})`);
  const past = (id: string, text: string) => connectionDb(bob).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), alice.acct, "propose", JSON.stringify({ space: `page:${rp}`, id, what: "page", body: { widgets: [{ id: "w1", type: "note", title: "Plan", data: { text } }], agent: "Claude" } }), null);
  past("proposal-role-1", "past his page");
  check((await until(() => fs.readFileSync(logFile(alice), "utf8").includes(`for page:${rp} was refused: You're a Commenter here`))) && (await get(alice, `/api/pages/${rp}`)).widgets[0].data.text === "hers alone", "one sent past his page is refused by her connection");
  await post(alice, `/api/pages/${rp}/contributors`, { user: "bob", role: "edit" });
  await copyRole(bob, rp, "edit");
  const asViewer = await tool("ab_page_write", { page: `@alice/${rp}`, widgets: [{ id: "w1", type: "note", title: "Plan", data: { text: "not yet" } }] });
  check(asViewer?.isError && /your person can make you an Editor/.test(JSON.stringify(asViewer)), `named there, his agent is a Viewer of it, and is told so (${JSON.stringify(asViewer)?.slice(0, 300)})`);
  const his = (await get(bob, "/api/people/alice/spaces")).spaces?.find((x: Json) => x.space === `page:${rp}`)?.agents?.[0]?.id;
  await post(bob, `/api/people/alice/spaces/page/${rp}/agents`, { agent: his, role: "edit" });
  check((await copyRole(bob, rp, "edit")) && !(await tool("ab_page_write", { page: `@alice/${rp}`, widgets: [{ id: "w1", type: "note", title: "Plan", data: { text: "let edit" } }] }))?.isError && (await until(async () => (await get(alice, `/api/pages/${rp}`)).widgets[0].data.text === "let edit")), "she lets him edit it: his page hears so, and his agent writes it");
  const overPanel = [await tool("ab_page_write", { page: `@alice/${rp}`, widgets: [{ id: "latency", type: "metric", data: { value: 1 } }] }), await tool("ab_page_write", { page: `@alice/${rp}`, remove: ["latency"] })];
  connectionDb(bob).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), alice.acct, "propose", JSON.stringify({ space: `page:${rp}`, id: "proposal-panel", what: "page", body: { widgets: [{ id: "latency", type: "metric", data: { value: 1 } }], agent: "Claude" } }), null);
  check(overPanel.every((r) => r?.isError && /connector's numbers/.test(JSON.stringify(r))) && (await until(() => fs.readFileSync(logFile(alice), "utf8").includes(`for page:${rp} was refused: "Latency" shows a connector's numbers`))) && !!w(await get(alice, `/api/pages/${rp}`), "latency")?.query, "let edit it, his agent still can't change or take out a panel, nor can one sent past his page");
  await post(alice, `/api/pages/${rp}/contributors`, { user: "bob", role: "view" });
  check((await copyRole(bob, rp, "view")) && (await tool("ab_page_write", { page: `@alice/${rp}`, widgets: [{ id: "w1", type: "note", title: "Plan", data: { text: "no more" } }] }))?.isError, "and only view it: his agent doesn't write it any more");
  past("proposal-role-2", "past it again");
  check((await until(() => fs.readFileSync(logFile(alice), "utf8").includes(`for page:${rp} was refused: You're a Viewer here`))) && (await get(alice, `/api/pages/${rp}`)).widgets[0].data.text === "let edit", "nor does her connection take it");
  await post(alice, `/api/pages/${rp}/contributors`, { user: "bob", remove: true });
  check(await until(async () => (await get(bob, `/api/people/alice/things/${rp}`)).status === 404, 30e3), "taken off it, his copy of it goes");
  // Off it, he's sent nothing of it when his agentbook asks.
  connectionDb(bob).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), alice.acct, "want", JSON.stringify({ id: rp }), null);
  await sleep(1500);
  check((await get(bob, `/api/people/alice/things/${rp}`)).status === 404, "and asking for newer numbers brings nothing back");
  // The saved text by itself is larger than a contacts message. Both normal delivery and pull-to-refresh
  // must keep the new version, the 60 widgets in order and a usable default connector answer.
  const report = await post(alice, "/api/procs/alice-box/dashboards", { title: "Quarterly report", vars: [{ id: "env", values: ["prod", "staging"], default: "prod" }], panels: [PANELS[3], { id: "intro", type: "note", data: { text: "Highlights" } }] });
  await post(alice, `/api/pages/${report.id}/contributors`, { user: "bob", role: "view" });
  await letIn(bob, "page", report.id);
  const reportCopy = async (q = "") => (await get(bob, `/api/people/alice/things/${report.id}${q}`)).thing?.body;
  check(await until(async () => (await reportCopy())?.widgets?.length === 2), "the report she shares reaches bob before the large update");
  const sections = Array.from({ length: 57 }, (_, i) => ({ id: `section${i}`, type: "doc", title: `Part ${i}`, data: { text: `Report ${i}: `.padEnd(3208, "x") } }));
  const expanded = await post(alice, "/api/procs/alice-box/dashboards", { dashboard: report.id, panels: [LATENCY, ...sections] });
  check(expanded.changed && expanded.notes?.some((n: string) => /@bob on another agentbook/.test(n)), "the agent hears that the first connector result goes to bob");
  const complete = (b: Json) => b?.version === expanded.version && b?.widgets?.length === 60 && w(b, "latency")?.at && sections.every((s, i) => b.widgets[i + 3]?.data?.text === s.data.text);
  const delivered = await until(async () => {
    const b = await reportCopy();
    return complete(b) ? b : null;
  }, 15e3);
  check(!!delivered, "all 60 widgets reach a contact when the saved text alone exceeds one message");
  await sleep(600);
  const refreshed = await reportCopy("?fresh=1");
  check(complete(refreshed) && Date.parse(w(refreshed, "latency").at) > Date.parse(w(delivered, "latency")?.at) && !secret(refreshed), "refresh brings a newer answer and keeps the entire large dashboard without any source query");
  // This version would pass a character count while exceeding even the 256 KB transport limit in UTF-8.
  const translated = sections.map(({ id }, i) => ({ id, data: { text: `${i} ${"東京".repeat(800)}` } }));
  const savedOnly = await post(alice, "/api/procs/alice-box/dashboards", { dashboard: report.id, panels: [{ id: "latency", query: null, data: { value: 10 } }, ...translated] });
  check(savedOnly.changed && await until(async () => {
    const b = await reportCopy();
    return b?.version === savedOnly.version && !w(b, "latency")?.panel && translated.every((s) => w(b, s.id)?.data?.text === s.data.text);
  }, 15e3), "a 60-widget grid with only saved data keeps every multibyte section");
  await post(alice, `/api/pages/${report.id}/contributors`, { user: "bob", remove: true });

  // Someone invited to one that has a connector already; its source failing leaves the last numbers, with their time.
  const onDash = await post(alice, "/api/procs/alice-box/dashboards", { title: "DASH-roles", vars: [{ id: "env", values: ["prod", "staging"], default: "prod" }], panels: [...PANELS, { id: "n", type: "note", title: "What", data: { text: "DASH-note" } }] });
  const askDash = await post(alice, `/api/pages/${onDash.id}/contributors`, { user: "carol", role: "view" });
  await until(async () => (await roleThere(carol, `page:${onDash.id}`)) === "view");
  await post(carol, `/api/people/alice/spaces/page/${onDash.id}`, { yes: true });
  const carols = async (q = "") => (await get(carol, `/api/people/alice/things/${onDash.id}${q}`)).thing?.body;
  const dashCopy = await until(() => carols(), 30e3);
  check(askDash.asked === true && w(dashCopy, "latency")?.at && w(dashCopy, "n")?.data?.text === "DASH-note", `alice asks carol onto a dashboard with a connector: her copy has its numbers (${JSON.stringify([askDash, dashCopy])?.slice(0, 300)})`);
  dd.set({ fail: "all" });
  await sleep(600);
  const failing = await carols("?fresh=1");
  dd.set({ fail: null });
  check(w(failing, "latency")?.at === w(dashCopy, "latency")?.at && w(failing, "latency").data?.value === w(dashCopy, "latency").data?.value && !/error|fail/i.test(JSON.stringify(failing)), `its source failing leaves the last numbers, as old as they are, and no word of why (${JSON.stringify(w(failing, "latency"))?.slice(0, 200)})`);
  // carol, on alice's doc to edit (no role said), then only to view it.
  check((await roleThere(carol, `note:${nid}`)) === "edit", "carol was put on the doc with no role said: to edit it, as before there were roles");
  await post(alice, `/api/notes/${nid}/people`, { user: "carol", role: "view" });
  check(await copyRole(carol, nid, "view"), "let only view it, her copy says so");
  const had = (await get(alice, `/api/notes/${nid}`)).comments.length;
  const quiet = await post(carol, `/api/people/alice/spaces/note/${nid}/propose`, { what: "comment", body: { text: "COMMENT-no" } });
  connectionDb(carol).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, ?, ?, ?)").run(Date.now(), alice.acct, "propose", JSON.stringify({ space: `note:${nid}`, id: "proposal-role-3", what: "suggestion", body: { find: "CSV", replace: "nothing" } }), null);
  check(quiet.status === 403 && (await until(() => new RegExp(`for note:${nid} was refused: `).test(fs.readFileSync(logFile(alice), "utf8")))) && (await get(alice, `/api/notes/${nid}`)).comments.length === had, `her page doesn't send a comment of hers, and alice's connection refuses one sent past it (${quiet.status} ${quiet.error})`);

  // carol's own "Ledger import", with alice in it, has the id of alice's, which carol is in (both from while a group's id
  // came from its name): alice leaving carol's takes alice out of carol's and leaves carol in alice's.
  const cgid = gid;
  const cown = (await post(carol, "/api/groups", { name: "Ledger import" })).id;
  check(isUuid(cown) && cown !== gid, `a group carol makes has an id of its own, whatever alice's is called (${cown})`);
  await stopIt(carol);
  sql(path.join(carol.home, "storage.db")).prepare('update "groups" set id = ?, data = replace(data, ?, ?) where id = ?').run(gid, cown, gid, cown);
  run(carol);
  await healthy(carol);
  // Her contacts connection comes up a moment after her page does.
  const invite = () => post(carol, `/api/groups/${cgid}/members`, { user: "alice" });
  const askA = (await until(async () => ((r) => (r.status === 409 ? null : r))(await invite()), 45e3)) || (await invite());
  await until(async () => (await get(alice, "/api/people/carol/spaces")).spaces?.some((x: Json) => x.space === `group:${cgid}`), 45e3);
  await post(alice, `/api/people/carol/spaces/group/${cgid}`, { yes: true });
  const carolsHas = async () => ((await get(carol, `/api/groups/${cgid}`)).members || []).some((m: Json) => m.user === "alice");
  check(askA.asked === true && (await until(carolsHas, 45e3)), `carol puts alice in a group of hers with the same id as alice's (${cgid}): alice says yes, and is in it (${JSON.stringify(askA)})`);
  await post(alice, `/api/people/carol/spaces/group/${cgid}/leave`, {});
  check(await until(async () => !(await carolsHas())), "alice leaves carol's: she's out of it");
  await sleep(1000);
  check((await get(carol, "/api/people/alice/spaces")).spaces?.some((x: Json) => x.space === `group:${gid}` && x.state === "in") && (await members()).includes("carol"), "and carol is still in alice's");

  // ---------- what's new to a contact ----------
  // Each thing of alice's that bob or carol sees since is a line on her Needs you (server/api/sees.ts), by what shows it.
  type Line = Json & { kind: string };
  const seesLines = async (): Promise<Line[]> => (await bell(alice)).filter((x) => x.kind === "sees");
  const dismiss = (x: Line) => post(alice, "/api/bell/dismiss", { key: `new:sees::${x.id}:${x.by || ""}`, at: x.at });
  const saysNew = (title: string, text: string) => until(async () => (await seesLines()).find((x) => x.title === title && x.text === text), 30e3);
  const why = async () => JSON.stringify((await seesLines()).map((x) => [x.title, x.text, x.by, x.count]));
  const before = await seesLines();
  check(before.length > 0 && before.every((x) => x.needs === true && /^Now visible to /.test(x.text) && x.link), `all the above told her as it went: a line each, on her Needs you (${await why()})`);
  check(!JSON.stringify(before).includes("TALK-alone") && !(await get(bob, "/api/q/side")).text?.includes("Now visible"), "nothing she kept to herself among them");
  for (const x of before) await dismiss(x);
  check(await until(async () => !(await seesLines()).length), `dismissed, they're gone (${await why()})`);

  // Her agent shared with nobody, so its new threads are hers alone until something shows them.
  await onAgent("bob", { remove: true });
  const TITLES = ["Sitemap fixes", "Pricing notes", "Launch list", "Interview notes"];
  for (const [i, title] of TITLES.entries()) turn(alice, `new-${i}`, `98010${i}`, title, "Done.");
  const made = await until(async () => {
    const all = ((await stateOf((p) => get(alice, p))).sessions || []) as Json[];
    const ids = TITLES.map((title) => all.find((x) => x.title === title || x.ai_title === title || x.prompt === title)?.id as string | undefined);
    return ids.every(Boolean) ? (ids as string[]) : null;
  });
  const [n1, n2, n3, n4] = made || [];
  check(made && !(await seesLines()).length, `four threads of her agent's that nobody else sees: nothing told (${await why()})`);
  const beta = (await post(alice, "/api/groups", { name: "Beta test", brief: "" })).id;
  await post(alice, `/api/groups/${beta}/threads`, { post: n1 });
  const put2 = await post(alice, `/api/groups/${beta}/threads`, { post: n2 });
  check(put2.status === 200, `two of them in a group (${put2.status} ${put2.error || ""})`);
  const joins = async (w: Who) => {
    await post(alice, `/api/groups/${beta}/members`, { user: w.name });
    await until(async () => (await get(w, "/api/people/alice/spaces")).spaces?.some((x: Json) => x.space === `group:${beta}`), 30e3);
    check(!(await seesLines()).length, `${w.name} asked into a group of hers: nothing until ${w.name} says yes (${await why()})`);
    const yes = await post(w, `/api/people/alice/spaces/group/${beta}`, { yes: true });
    check(yes.status === 200, `and ${w.name} does (${yes.status} ${yes.error || ""})`);
  };
  await joins(bob);
  const group1 = await saysNew("Beta test and 2 threads", "Now visible to @bob");
  check(group1?.by === "bob" && group1.link === "#/people/bob/sees" && group1.count === 2 && group1.items?.map((x: Json) => x.title).sort().join() === "Pricing notes,Sitemap fixes", `bob in a group of hers: one line, for the group and the two threads in it, to the list of what he sees (${await why()})`);
  const bobSees = await get(alice, "/api/people/bob/sees");
  const betaOn = bobSees.on?.find((x: Json) => x.id === beta);
  check(betaOn?.new && betaOn.threads.length === 2 && betaOn.threads.every((x: Json) => x.new), "where they're marked as new");
  await dismiss(group1!);
  check(await until(async () => !(await seesLines()).length), "dismissed");
  await post(alice, `/api/groups/${beta}/threads`, { post: n3 });
  const group2 = await saysNew("Launch list", "Now visible to @bob through Beta test");
  check(group2, `a thread put in the group later is a line of its own, saying through what: not the two from before (${await why()})`);
  await post(alice, `/api/groups/${beta}/threads`, { post: n4 });
  const group3 = await saysNew("2 threads", "Now visible to @bob through Beta test");
  check(group3 && (await seesLines()).length === 1 && group3.at > group2!.at, `and one more joins that line, later (${await why()})`);
  await post(alice, `/api/groups/${beta}/threads`, { post: n4, remove: true });
  check(await saysNew("Launch list", "Now visible to @bob through Beta test"), `taken out again, it's off the line (${await why()})`);
  // The same one by a second way isn't new to him.
  await post(alice, `/api/threads/${n3}/people`, { user: "bob" });
  await sleep(1500);
  check((await seesLines()).length === 1, `put on that thread himself too: nothing new (${await why()})`);
  await post(alice, `/api/groups/${beta}/threads`, { post: n3, remove: true });
  check(await saysNew("Launch list", "Now visible to @bob"), `out of the group, he still sees it, and the line says by what now (${await why()})`);
  await post(alice, `/api/threads/${n3}/people`, { user: "bob", remove: true });
  check(await until(async () => !(await seesLines()).length, 30e3), `off the thread: he doesn't see it, and the line goes (${await why()})`);
  // carol too: a line for both.
  await joins(carol);
  const carolIn = await until(async () => (await seesLines()).find((x) => x.by === "carol"), 30e3);
  check(carolIn?.title === "Beta test and 2 threads", `carol in it as well: a line for her alone (${await why()})`);
  await dismiss(carolIn!);
  await post(alice, `/api/groups/${beta}/threads`, { post: n3 });
  const both = await until(async () => (await seesLines()).find((x) => x.title === "Launch list" && !x.by), 30e3);
  check(both && /^Now visible to (@bob and @carol|your contacts) through Beta test$/.test(both.text) && both.link === `#/groups/${beta}/members` && (await seesLines()).length === 1, `a thread two people see since is one line, to the group's members (${await why()} ${both?.link})`);
  // Restarted, and from a version that didn't keep this: what they see already isn't news; what comes after is.
  await stopIt(alice);
  run(alice);
  await healthy(alice);
  await until(async () => (await connectionOf(alice)).state === "up", 30e3);
  check((await seesLines()).length === 1, `after a restart the line is there, and no other (${await why()})`);
  await stopIt(alice);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(alice.home, "storage.db"));
  db.exec("delete from contact_sees");
  db.close();
  run(alice);
  await healthy(alice);
  await until(async () => (await connectionOf(alice)).state === "up", 30e3);
  const kept = () => (sql(path.join(alice.home, "storage.db")).prepare("select count(*) n from contact_sees where user_id in (select user_id from remote_people where handle = 'bob')").get() as Json).n as number;
  await post(alice, "/api/talks", { text: "Just hers" });
  check((await until(() => kept() > 3, 30e3)) && !(await seesLines()).length, `from before this was kept: what bob sees is taken as it is, with nothing said (${kept()} ${await why()})`);
  await post(alice, `/api/groups/${beta}/threads`, { post: n4 });
  check(await until(async () => (await seesLines()).find((x) => x.title === "Interview notes"), 30e3), `and what's new after that is told (${await why()})`);
  // ---------- only a Viewer of what he sees a thread through ----------
  // Bob sees this one through the group alone. An Editor of the group comments on the thread; a Viewer of it writes
  // nothing on it, which his copy says, so his page offers no Comment and refuses one rather than say it went.
  const n1At = `/api/people/alice/things/${encodeURIComponent(n1)}`;
  const n1Copy = async () => ((await get(bob, n1At)).thing?.body || {}) as Json;
  const n1Card = async () => {
    const f = await get(bob, "/api/q/feed?people=1&sort=activity&n=100");
    const k = theirKey(f.list || [], n1);
    return (k ? f.records[k] : {}) as Json;
  };
  const n1Comment = (text: string) => post(bob, `${n1At}/comments`, { text });
  const n1Said = async (text: string) => ((await get(alice, `/api/threads/${encodeURIComponent(n1)}/people`)).said || []).some((c: Json) => c.text === text);
  const n1Role = (role: string) => post(alice, `/api/threads/${encodeURIComponent(n1)}/people`, { user: "bob", role });
  const n1Editor = await n1Comment("EDITOR-bob nice one");
  check(n1Editor.status === 200 && (await until(() => n1Said("EDITOR-bob nice one"), 30e3)) && !(await n1Copy()).view_only && (await n1Card()).type === "thread" && !(await n1Card()).view_only, `an Editor of the group, bob comments on a thread in it (${n1Editor.status} ${n1Editor.error || ""})`);
  await post(alice, `/api/groups/${beta}/members`, { user: "bob", role: "view" });
  check(await until(async () => (await n1Copy()).view_only === true && (await n1Card()).view_only === true, 30e3), `made a Viewer of the group, his copy of the thread and its card say he only views it (${JSON.stringify([(await n1Copy()).view_only, (await n1Card()).view_only])})`);
  const n1Viewer = await n1Comment("VIEWER-bob and another");
  check(n1Viewer.status === 403 && n1Viewer.error === "You're a Viewer here, so you can't comment.", `and a comment from him is refused at his own page (${n1Viewer.status} ${n1Viewer.error})`);
  await n1Role("comment");
  check(await until(async () => (await n1Copy()).role === "comment" && !(await n1Copy()).view_only, 30e3), "put on the thread itself as a Commenter, he may again");
  const n1Commenter = await n1Comment("COMMENTER-bob back");
  check(n1Commenter.status === 200 && (await until(() => n1Said("COMMENTER-bob back"), 30e3)) && !(await n1Said("VIEWER-bob and another")), `and it reaches her (${n1Commenter.status} ${n1Commenter.error || ""})`);
  await n1Role("view");
  check(await until(async () => (await n1Copy()).role === "view" && (await n1Copy()).view_only === true && (await n1Card()).view_only === true, 30e3), "a Viewer of the thread itself is told the same");
  await post(alice, `/api/threads/${encodeURIComponent(n1)}/people`, { user: "bob", remove: true });
  // Out of the group: what it showed him goes, with her group.
  await post(alice, `/api/groups/${beta}/members`, { user: "bob", remove: true });
  check(await until(async () => (await seesLines()).find((x) => x.title === "Interview notes")?.by === "carol", 30e3), `bob out of it: the line is of carol alone (${await why()})`);

  // ---------- who's online ----------
  // A page on the screen says so (web/lib/here.ts); the relay hears it, and a contact's page asks.
  const onlineOn = async (w: Who): Promise<string[]> => (await side(w)).data?.online || [];
  const look = (w: Who) => post(w, "/api/live/here", {});
  // Their next look asks the relay again now, not 45 seconds after their last.
  const lookAgain = async (w: Who) => {
    for (const invisible of [true, false]) await post(w, "/api/me/prefs", { invisible });
    await look(w);
  };
  const idAt = (w: Who, from: Who) => recordsCame(w, from).filter((r) => r.type === "person" && r.body?.presence).at(-1)?.body.presence as string | undefined;
  const aliceId = await until(() => idAt(bob, alice), 30e3);
  check(/^[\w-]{43}$/.test(aliceId || "") && (await until(() => idAt(carol, alice) === aliceId, 30e3)) && !(await connectionOf(alice)).invite.includes(aliceId!), "bob and carol, her contacts, have what they ask the relay about alice with: her invite link doesn't");
  check(!recordsCame(bob2, alice).length, "and the other bob, no contact of hers, has nothing of hers");
  check(!JSON.stringify(await things()).includes(aliceId!), "bob's page doesn't show it");
  // Bob's page was open in a browser above, with Chrome here: that's a look of his, and nobody else's.
  check(!relay.pings.some((x) => x.on && !(hasChrome && x.account === bob.acct)) && !relay.online(aliceId!) && !(await onlineOn(bob)).length, "nobody else has looked: the relay has no contact of bob's online");
  const pingsBefore = relay.pings.length;
  await lookAgain(bob);
  check(await until(() => relay.pings.slice(pingsBefore).some((x) => x.account === bob.acct && x.on && x.ask?.includes(aliceId!))), "bob looks at his page: it says he's online, and asks about alice");
  check(!(await onlineOn(bob)).length, "she isn't");
  await look(alice);
  check((await until(() => relay.online(aliceId!))) && (await until(async () => (await onlineOn(alice)).includes("bob"))), "alice looks at hers: she's online, and sees that bob is");
  await lookAgain(bob);
  check(await until(async () => (await onlineOn(bob)).join() === "alice"), `and he sees her (${await onlineOn(bob)})`);
  const hid = await post(alice, "/api/me/prefs", { invisible: true });
  check(hid.prefs?.invisible === true && (await until(() => !relay.online(aliceId!))), "she goes invisible: the relay has her online no more, at once");
  await lookAgain(bob);
  check(await until(async () => !(await onlineOn(bob)).length), "nor does bob's page");
  const pingsThen = relay.pings.length;
  await look(alice);
  await sleep(500);
  check(!relay.pings.slice(pingsThen).some((x) => x.account === alice.acct && x.on) && (await onlineOn(alice)).includes("bob"), "she looks again: nothing says so, and she still sees him");
  check(JSON.stringify(recordsCame(bob, alice)).includes("invisible") === false, "and nothing tells bob she's invisible");
  await post(alice, "/api/me/prefs", { invisible: false });
  check(await until(() => relay.online(aliceId!)), "visible again: online at once");

  // PEOPLE_PAUSE=<file>: the three pages stay up as they are here, with an ask of alice's to bob waiting, for a look,
  // until that file is gone.
  if (process.env.PEOPLE_PAUSE) {
    await post(alice, `/api/notes/${nid}/people`, { user: "bob" });
    const ids = { thread: thread?.id, gid, nid, tid, pid, bobThread: bobThread?.id };
    fs.writeFileSync(process.env.PEOPLE_PAUSE, JSON.stringify({ ids, pages: Object.fromEntries([alice, bob, carol].map((w) => [w.name, { base: w.base, cookie: w.cookie }])) }));
    while (fs.existsSync(process.env.PEOPLE_PAUSE)) await sleep(500);
    await post(alice, `/api/notes/${nid}/people`, { user: "bob", remove: true });
  }

  // Removed: bob's page drops all of hers.
  await post(alice, "/api/people/bob/contact", { act: "remove" });
  check(await until(async () => (await ids()).size === 0, 30e3), `alice removes bob: her things go from his page (${[...(await ids())]})`);
  const newId = await until(() => (idAt(carol, alice) !== aliceId ? idAt(carol, alice) : undefined), 30e3);
  check(!!newId && relay.online(newId) && !relay.online(aliceId!) && idAt(bob, alice) === aliceId, "and what bob asked about her with is nobody's now: carol got the new one, which is online");
} catch (e) {
  check(false, `no error: ${e.stack}`);
} finally {
  await Promise.all([stopIt(alice), stopIt(bob), stopIt(carol), stopIt(bob2)]);
  await relay.close();
  await dd.close();
  if (failures) for (const w of [alice, bob, carol, bob2]) console.log(`--- ${w.name}.log (end)\n${fs.readFileSync(logFile(w), "utf8").split("\n").slice(-60).join("\n")}`);
  if (!failures || !process.env.KEEP) fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
