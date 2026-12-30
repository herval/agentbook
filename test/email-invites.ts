#!/usr/bin/env node
// Invites by email (server/api/email-invites.ts): alice invites dana by her address before dana has agentbook. The
// relay (test/fake-relay.ts) holds the invite and emails her; dana installs agentbook and logs in with that address,
// and her page finds alice's invite waiting, with nothing pasted. Her yes makes them contacts on both pages, with no
// second yes from alice. frank accepts on the relay's page before he has agentbook, with an account of another address:
// they're contacts as soon as his connects, with nothing left to answer, and until then her invite shows as accepted. Also: an invite taken back, one to an address someone has an account for already, a no that
// goes nowhere, and a relay from before invites by email.
// Each person's page is one process (`agentbook webui`), its contacts connection on 127.0.0.1 (AGENTBOOK_IROH=local).
// Run: node test/email-invites.ts

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { fakeRelay } from "./fake-relay.ts";
import { sql } from "./harness-sql.ts";
import type { Json } from "./harness-types.ts";
import { irohModule } from "../plugin/contacts-connection/spawn.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(path.resolve(TEST, ".."), "plugin");
if (!irohModule()) {
  console.log("SKIP  iroh isn't installed here (npm install)");
  process.exit(0);
}
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-email-invites-")));
const IROH_DIR = path.join(BASE, "iroh");
fs.mkdirSync(IROH_DIR);
const relay = await fakeRelay();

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

interface Who {
  name: string;
  email: string;
  acct: string;
  base: string;
  env: NodeJS.ProcessEnv;
  home: string;
  proc: ReturnType<typeof spawnAgentbook> | null;
  cookie: string;
}
const HOME_DIR = path.join(BASE, "home");
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, HOME: HOME_DIR, CLAUDE_CONFIG_DIR: path.join(HOME_DIR, ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: IROH_DIR, AGENTBOOK_CONTACTS: "1", AGENTBOOK_CONTACTS_RETRY_MS: "500", AGENTBOOK_FEED_MS: "300", AGENTBOOK_INVITES_PULL_MS: "1000", AGENTBOOK_INVITES_LOOK_MS: "200" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];
async function person(name: string, email: string, port: number): Promise<Who> {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  const env = { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: `${name}-mbp`, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` };
  return { name, email, acct: crypto.randomUUID(), base: `http://127.0.0.1:${port}`, env, home, proc: null, cookie: "" };
}
// `agentbook login` on their machine, said yes to on the relay's page: they sign in there with their address.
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
        setTimeout(() => relay.approve(code, w.acct, w.email), 50);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("exit", (status) => resolve({ status, out }));
  });
}
function run(w: Who) {
  const fd = fs.openSync(path.join(BASE, `${w.name}.log`), "a");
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
const post = async (w: Who, p: string, body: unknown = {}): Promise<Json> => {
  const r = await call(w, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const healthy = (w: Who) => until(async () => (await fetch(w.base + "/api/health").catch(() => null))?.ok, 30e3);
async function signIn(w: Who, display: string) {
  const r = await fetch(w.base + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: w.name, display_name: display }) });
  w.cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  return r.ok;
}
const up = (w: Who) => until(async () => (await get(w, "/api/contacts/connection")).connection?.state === "up", 30e3);
const contactsOf = (w: Who) => get(w, "/api/contacts");
const contactOf = async (w: Who, user: string) => ((await contactsOf(w)).contacts || []).find((c: Json) => c.user === user) || null;
const askOf = async (w: Who, user: string) => ((await contactsOf(w)).asks || []).find((a: Json) => a.user === user) || null;
// What w's contacts connection sent `to`, as w's door.db outbox has it.
const sentTo = (w: Who, to: Who): Json[] => (sql(path.join(w.home, "door", "door.db")).prepare("select kind, body from outbox where to_acct = ? order by n").all(to.acct) as { kind: string; body: string }[]).map((r) => ({ kind: r.kind, body: JSON.parse(r.body) }));

const alice = await person("alice", "alice@example.com", await freePort(6910, 40));
const dana = await person("dana", "Dana.Scully@example.com", await freePort(6950, 40));
const erin = await person("erin", "erin@example.com", await freePort(6990, 40));
const frank = await person("frank", "frank@home.example", await freePort(7030, 40));
try {
  // alice, and erin, who has agentbook already.
  for (const w of [alice, erin]) if ((await logIn(w)).status !== 0) throw new Error(`agentbook login for ${w.name}`);
  run(alice);
  run(erin);
  check((await healthy(alice)) && (await healthy(erin)) && (await signIn(alice, "Alice Liddell")) && (await signIn(erin, "Erin Hale")), "alice's and erin's pages run, each signed in");
  check((await up(alice)) && (await up(erin)), "and each one's contacts connection is up");

  // ---------- an invite to someone without agentbook ----------
  check((await post(alice, "/api/contacts/email-invites", { email: "not an address" })).status === 400, "something that isn't an address: no");
  check((await post(erin, "/api/contacts/email-invites", { email: "x@example.com" })).status === 200 && (await post(alice, "/api/contacts/email-invites", { email: "y@example.com" })).status === 200, "each invites someone, as each page's person");
  const made = await post(alice, "/api/contacts/email-invites", { email: " DANA.SCULLY@example.com " });
  check(made.status === 200 && made.invite?.email === "dana.scully@example.com" && made.invite.sent === true, `alice invites dana by her address (${JSON.stringify(made)})`);
  const atRelay = relay.invites().find((i) => i.email === "dana.scully@example.com");
  check(atRelay && atRelay.from === alice.acct && atRelay.handle === "alice" && !atRelay.to, "the relay holds it for the address, from alice's account, for nobody yet");
  check(relay.mails.some((m) => m.to === "dana.scully@example.com" && m.name === "Alice Liddell" && m.handle === "alice"), "and emails dana, naming alice");
  const listed = (await contactsOf(alice)).emails || [];
  check(listed.some((e: Json) => e.email === "dana.scully@example.com" && e.sent), "alice's Contacts tab lists it, waiting");
  check(!JSON.stringify(await contactsOf(erin)).includes("dana"), "erin's doesn't");

  // Taken back: gone at the relay too.
  const y = listed.find((e: Json) => e.email === "y@example.com");
  check((await post(alice, `/api/contacts/email-invites/${y.code}/cancel`)).status === 200 && !relay.invites().some((i) => i.email === "y@example.com") && !((await contactsOf(alice)).emails || []).some((e: Json) => e.email === "y@example.com"), "alice cancels her invite to y@example.com: gone from the relay and her tab");

  // ---------- dana gets agentbook ----------
  if ((await logIn(dana)).status !== 0) throw new Error("agentbook login for dana");
  run(dana);
  check((await healthy(dana)) && (await signIn(dana, "Dana Scully")) && (await up(dana)), "dana installs agentbook, logs in with her address, and her contacts connection comes up");
  const ask = await until(() => askOf(dana, "alice"), 30e3);
  check(ask && !ask.yours && ask.remote?.handle === "alice", `alice's invite is waiting on dana's page, with nothing pasted (${JSON.stringify(ask)})`);
  await sleep(1500);
  check(relay.invites().some((i) => i.email === "dana.scully@example.com"), "the relay holds it until she answers, so the email's link still works");
  const card = await until(async () => ((await askOf(dana, "alice"))?.display_name === "Alice Liddell" ? true : null));
  check(card, "alice's card came from her contacts connection");
  check(!(await contactOf(alice, "dana")) && !(await askOf(alice, "dana")), "alice hears nothing of dana until she answers");

  const yes = await post(dana, "/api/people/alice/contact", { act: "yes" });
  check(yes.status === 200 && yes.contact?.contact, "dana accepts");
  check(sentTo(dana, alice).some((m) => m.kind === "ask" && m.body.invite === atRelay?.code) && !sentTo(dana, alice).some((m) => m.kind === "answer"), "her yes goes to alice as an ask with alice's code");
  const both = await until(async () => ((await contactOf(alice, "dana")) ? true : null), 30e3);
  check(both, "alice and dana are contacts on alice's page, with no second yes from her");
  check(await contactOf(dana, "alice"), "and on dana's");
  check(await until(() => !relay.invites().some((i) => i.email === "dana.scully@example.com")), "and the relay has let go of it");
  check(!((await contactsOf(alice)).emails || []).some((e: Json) => e.email === "dana.scully@example.com"), "the invite is off alice's tab");

  // ---------- someone with agentbook already ----------
  const toErin = await post(alice, "/api/contacts/email-invites", { email: "erin@example.com" });
  check(toErin.status === 200 && relay.invites().some((i) => i.email === "erin@example.com" && i.to === erin.acct), "an invite to erin's address is erin's account's at once");
  check(await until(() => askOf(erin, "alice"), 20e3), "erin's page finds it at its next look");
  check((await post(erin, "/api/people/alice/contact", { act: "no" })).status === 200 && !(await askOf(erin, "alice")), "erin declines");
  check(await until(() => !relay.invites().some((i) => i.email === "erin@example.com")), "the relay lets go of that one too");
  await sleep(2500);
  check(!(await askOf(erin, "alice")), "and it doesn't ask her again");
  check(!sentTo(erin, alice).some((m) => m.kind === "ask" || m.kind === "answer") && !(await askOf(alice, "erin")) && !(await contactOf(alice, "erin")), "and her no goes nowhere: alice hears nothing");

  // ---------- accepted on the relay's page, before there's an agentbook ----------
  check((await post(alice, "/api/contacts/email-invites", { email: "frank@work.example" })).status === 200, "alice invites frank at his work address");
  const franks = async () => ((await contactsOf(alice)).emails || []).find((e: Json) => e.email === "frank@work.example");
  const unanswered = await franks();
  check(unanswered && !unanswered.accepted, `her invite waits (${JSON.stringify(unanswered)})`);
  relay.acceptInvite("frank@work.example", frank.acct);
  const acceptedAt = relay.invites().find((i) => i.email === "frank@work.example")?.accepted;
  await sleep(250);
  const accepted = await franks();
  check(accepted?.accepted === acceptedAt && accepted.email === "frank@work.example", `he accepts on the relay's page, with no agentbook: alice's next look says so (${JSON.stringify(accepted)})`);
  check(!(await contactOf(alice, "frank")), "and he isn't her contact yet");
  // Kept here: not lost with a restart, nor when the relay can't say.
  relay.madeOn = false;
  await stopIt(alice);
  run(alice);
  check((await healthy(alice)) && (await franks())?.accepted === acceptedAt, "after a restart, with the relay not saying, it's still accepted");
  relay.madeOn = true;
  check(await up(alice), "alice's contacts connection is up again");
  if ((await logIn(frank)).status !== 0) throw new Error("agentbook login for frank");
  run(frank);
  check((await healthy(frank)) && (await signIn(frank, "Frank Pike")) && (await up(frank)), "he accepts on the relay's page with his own account, then installs agentbook and logs in with that one");
  check(await until(() => contactOf(frank, "alice"), 30e3), "alice is his contact as his contacts connection comes up");
  check(!(await askOf(frank, "alice")), "with nothing left to answer");
  check(await until(() => contactOf(alice, "frank"), 30e3), "and he's hers, on her page");
  check((await until(() => !relay.invites().some((i) => i.email === "frank@work.example"))) && !((await contactsOf(alice)).emails || []).some((e: Json) => e.email === "frank@work.example"), "the invite is gone from the relay and her tab");

  // ---------- a relay from before ----------
  relay.invitesOn = false;
  const old = await post(alice, "/api/contacts/email-invites", { email: "z@example.com" });
  check(old.status === 502 && /can't take invites by email/.test(old.error || ""), `a relay from before says so (${old.error})`);
  relay.invitesOn = true;
  // One that holds invites, but doesn't tell who accepted: they wait, as before, and it isn't asked each time.
  relay.madeOn = false;
  check((await post(alice, "/api/contacts/email-invites", { email: "gina@example.com" })).status === 200, "alice invites gina, by a relay that doesn't tell who accepted");
  relay.acceptInvite("gina@example.com", crypto.randomUUID());
  const askedMade = () => relay.seen.filter((x) => x.startsWith("GET /invites/made")).length;
  await sleep(250);
  const gina = async () => ((await contactsOf(alice)).emails || []).find((e: Json) => e.email === "gina@example.com");
  const [g1, n1] = [await gina(), askedMade()];
  await sleep(250);
  check(g1 && !g1.accepted && (await gina()) && askedMade() === n1, `her invite shows as waiting, and the relay is left alone (${JSON.stringify(g1)}, asked ${n1} then ${askedMade()})`);

  // Nothing of an address in what alice's connection sends anyone.
  const outs = JSON.stringify(sql(path.join(alice.home, "door", "door.db")).prepare("select body from outbox").all());
  check(!/example\.com/.test(outs), "no address goes to anyone's contacts connection");
} finally {
  for (const w of [alice, dana, erin, frank]) await stopIt(w);
  await relay.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  if (!failures && !process.env.AGENTBOOK_TEST_KEEP_TMP) fs.rmSync(BASE, { recursive: true, force: true });
  else console.log(`kept ${BASE}`);
  process.exit(failures ? 1 : 0);
}
