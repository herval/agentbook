#!/usr/bin/env node
// A phone with agentbook's app, end to end, with a stand-in for the phone: the page shows a code, the phone claims it with
// a key of its own, and you say yes to it, seeing the same number on both. Its key is then a passkey of yours, which a
// laptop that takes only signed commands takes once your browser's passkey signs it in; and it signs the phone in again.
// Its notifications: what an agent asks goes to it sealed, once, through what stands for agentbook-relay, with the
// buttons that answer it; a 12-hour key its key signed answers from the lock screen; and what you saw to is taken back.
// Removed, it's signed out and hears nothing more; and signing out everywhere else removes every phone, their keys with
// one signature.
// Run: node test/phones.ts

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cliKey, spawnAgentbook, testPort, UNMARKED } from "./harness.ts";
import { type Passkey, makePasskey, makeSession, signPayload } from "./fake-passkey.ts";
import { chromePairVersion } from "../plugin/shared/chrome.ts";
import { browserProtocol } from "../plugin/shared/browser.ts";
import { qrCode } from "../web/lib/qr.ts";
import { openNote, pairNumber, sealNote } from "../plugin/shared/phones.ts";
import type { PhoneNote } from "../plugin/shared/phones.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(TEST, "..", "plugin");
const CLI = path.join(PLUGIN, "cli", "main.mjs");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-phones-")));
const HUB_PORT = testPort(5300);
const LAP_PORT = HUB_PORT + 100;
const HUB = `http://127.0.0.1:${HUB_PORT}`;
const LAP = `http://127.0.0.1:${LAP_PORT}`;
const project = path.join(BASE, "dev", "app");
fs.mkdirSync(project, { recursive: true });
spawnSync("git", ["-C", project, "init", "-q", "-b", "main"]);
spawnSync("git", ["-C", project, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "Start"]);
const site = { origin: `http://localhost:${HUB_PORT}`, rpId: "localhost" };

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10000) => {
  for (const end = Date.now() + ms; ; await sleep(100)) {
    const v = await fn();
    if (v || Date.now() > end) return v;
  }
};

// What stands for agentbook-relay: it keeps what it's sent, and answers as it's told.
const pushed: Json[] = [];
let answer = 200;
const relay = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  pushed.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  res.writeHead(answer, { "content-type": "application/json" }).end("{}");
});
await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));

const common: NodeJS.ProcessEnv = { ...process.env, ...UNMARKED, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_DSH: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_TERMINAL: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_RUNTIME_MS: "300", CLAUDE_CONFIG_DIR: path.join(BASE, "claude"), AGENTBOOK_UPLINK_MS: "50" };
for (const k of Object.keys(common)) if (/^AGENTBOOK_(PLUGIN_DIR|CHANNEL|HUB|HUB_TOKEN|SERVER|SERVER_TOKEN|TOKEN|URL|OWNER|LAUNCH_ID)$/.test(k)) delete common[k];
const hubEnv = { ...common, AGENTBOOK_PORT: String(HUB_PORT), AGENTBOOK_HOME: path.join(BASE, "hub"), AGENTBOOK_MACHINE: "hub", AGENTBOOK_PUSH_URL: `http://127.0.0.1:${(relay.address() as AddressInfo).port}/push`, AGENTBOOK_PUSH_MS: "100", AGENTBOOK_PUSH_HOLD_MS: "1200", AGENTBOOK_PUSH_ACTIVE_MS: "3000" };
const lapEnv = { ...common, AGENTBOOK_PORT: String(LAP_PORT), AGENTBOOK_HOME: path.join(BASE, "laptop"), AGENTBOOK_MACHINE: "laptop", AGENTBOOK_URL: LAP };

// A browser, or the phone's app: each with its own sign-in.
const APP = "agentbook-app/1 (iPhone)";
function client(agent = "Mozilla/5.0") {
  const me = { cookie: "" };
  const call = async (method: string, p: string, body?: unknown): Promise<Json> => {
    const r = await fetch(site.origin + p, { method, headers: { "user-agent": agent, origin: site.origin, ...(me.cookie ? { cookie: me.cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data: Json = await r.json().catch(() => ({}));
    const set = r.headers.get("set-cookie");
    if (set) me.cookie = set.split(";")[0];
    return { status: r.status, ...data };
  };
  return Object.assign(me, { get: (p: string) => call("GET", p), post: (p: string, body: object = {}) => call("POST", p, body) });
}
const extensionId = "a".repeat(32);
const chromeOrigin = "chrome-extension://" + extensionId;
function chromeProfile() {
  const secret = crypto.randomBytes(32).toString("base64url");
  const send = async (op: string, fields: object = {}, headers: Record<string, string> = {}): Promise<Json> => {
    const r = await fetch(site.origin + "/api/chrome", {
      method: "POST", headers: {
        origin: chromeOrigin, authorization: "Browser " + secret, "x-agentbook-hub": site.origin, "content-type": "application/json", ...headers,
      },
      body: JSON.stringify({ version: chromePairVersion, protocol: browserProtocol, op, ...fields }),
    });
    if (r.headers.has("set-cookie")) throw new Error("Chrome received a session cookie");
    return { status: r.status, ...await r.json() as Json };
  };
  return { secret, send, start: (way = "phone") => send("begin", { way, name: "Chrome on macOS" }) };
}

const browser = client();
const app = client(APP);
async function signed(who: ReturnType<typeof client>, p: string, body: object, sign: (envelope: Json) => unknown) {
  const first = await who.post(p, body);
  if (first.status !== 428) return { first, final: first };
  return { first, final: await who.post(p, { ...body, signed: { envelope: first.sign, sig: sign(first.sign) } }) };
}
function cli(args: string[]) {
  const child = spawn(process.execPath, [CLI, ...args], { env: lapEnv, stdio: ["ignore", "pipe", "pipe"] });
  const out = { text: "" };
  child.stdout.on("data", (d) => (out.text += d));
  child.stderr.on("data", (d) => (out.text += d));
  return { child, out };
}
const linkOf = (link: string) => JSON.parse(Buffer.from(link.split("#v1.")[1], "base64url").toString("utf8")) as { u: string; c: string; n: string };
const claimWith = (key: Passkey, code: string, over: object = {}) => ({ code, name: "iPhone", platform: "ios", key: { id: key.record.id, alg: key.record.alg, spki: key.record.spki }, sig: signPayload(key, { v: 1, kind: "phone.pair", code }, site), ...over });

// What's sealed opens with the phone's key alone.
{
  const secret = Buffer.alloc(32, 7).toString("base64url");
  const note: PhoneNote = { v: 1, kind: "news", key: "k", title: "Hello", at: new Date().toISOString() };
  const s = sealNote(note, secret, "p1");
  const no = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
  check(openNote(s, secret, "p1").title === "Hello" && no(() => openNote(s, Buffer.alloc(32, 8).toString("base64url"), "p1")) && no(() => openNote(s, secret, "p2")), "a notification opens with the phone's own key, for that phone, and no other");
}

// The QR code: its squares as they were when a reader (macOS's Vision) read each, at versions 1 to 25.
{
  const squares = (t: string) => crypto.createHash("sha256").update(qrCode(t).map((r) => r.map(Number).join("")).join("\n")).digest("base64url").slice(0, 12);
  check(["hi", "y".repeat(60), "w".repeat(400), "r".repeat(990)].map(squares).join() === "gSQFkPOmMLA6,nXsN7yp4978r,pSULOhymk232,dtn5Azis1JUU", "the code a phone scans is drawn as a reader read it");
}

const stdio: ["ignore", "ignore", "inherit" | "ignore"] = ["ignore", "ignore", process.env.DEBUG ? "inherit" : "ignore"];
let hub = spawnAgentbook({ env: hubEnv, stdio });
let laptop: ReturnType<typeof cli> | null = null;
try {
  check(await until(async () => (await fetch(HUB + "/api/health").catch(() => null))?.ok), "a server starts");
  const setup = await fetch(HUB + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar", display_name: "Oscar" }) });
  browser.cookie = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- your browser's passkey, and a laptop that takes only what's signed ----------
  const mine = makePasskey(-7, "my Mac");
  const o = await browser.post("/api/passkeys/options");
  await browser.post("/api/passkeys", { ...mine.record, clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: site.origin })).toString("base64url") });
  const login = cli(["login", HUB, "--name", "laptop", "--no-start"]);
  const code = await until(() => /code=([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(login.out.text)?.[1]);
  await browser.post("/api/devices/approve", { code, origin: site.origin, rp_id: site.rpId });
  await new Promise((r) => login.child.on("exit", r));
  laptop = cli(["run"]);
  await until(async () => (await fetch(LAP + "/api/health").catch(() => null))?.ok);
  const toCli = (p: string, body: object) => fetch(LAP + p, { method: "POST", headers: { "content-type": "application/json", ...cliKey(lapEnv.AGENTBOOK_HOME) }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<Json>);
  await toCli("/api/hello", { proc: "box-1", label: "wren", agent: "Claude", session_id: "s-1", cwd: project, root: project });
  check(await until(async () => (await browser.get("/api/machines/laptop")).gate?.signed?.keys?.length === 1 && (await browser.get("/api/sessions/s-1")).status === 200, 15000), "a laptop takes only what your passkey signs, with a thread on it");
  const ask = (body: object) => toCli("/api/procs/box-1/questions", body);

  const chrome = chromeProfile();
  const account = await browser.get("/api/browsers/account");
  check((await chrome.start()).status === 409, "Chrome asks for the phone's HTTPS address on a loopback hub");
  const next = await chrome.start("tab");
  const authorize = (id: string, user: string, signed?: object, cookie = browser.cookie) => fetch(site.origin + "/api/browsers/authorize", {
    method: "POST", headers: { "content-type": "application/json", origin: site.origin, cookie, "x-agentbook-user": user },
    body: JSON.stringify({ id, extension: extensionId, signed }),
  });
  check(next.id && !next.link && (await authorize(next.id, "a-different-account")).status === 403, "the extension must confirm the account shown in Chrome");
  const confirm = await authorize(next.id, account.user);
  const { sign } = await confirm.json() as Json;
  check(confirm.status === 428 && sign.kind === "browser.connect" && sign.extension === extensionId, "a signed-in tab needs a fresh passkey approval when enrolled");
  const approval = { envelope: sign, sig: signPayload(mine, sign, site) };
  check((await authorize(next.id, account.user, approval)).ok && !(await authorize(next.id, account.user, approval)).ok, "a tab can authorize the pending profile exactly once");
  check((await chrome.send("finish", { user: "another" })).status === 403 && (await chrome.send("home")).status === 401, "an approved profile is unusable before account confirmation");
  const enrolled = await chrome.send("finish", { user: account.user });
  check(enrolled.id && (await chrome.send("finish", { user: account.user })).status !== 200, "finishing twice cannot create two profiles");
  check((await chrome.send("check", {}, { origin: site.origin })).status === 403 && (await chrome.send("check", {}, { cookie: browser.cookie })).status === 403, "the device endpoint refuses page requests and cookies");
  check((await chrome.send("check", {}, { origin: "chrome-extension://" + "b".repeat(32) })).status === 401 &&
    (await chrome.send("check", {}, { "x-agentbook-hub": "https://wrong.example" })).status === 403, "Chrome credentials are specific to one extension and hub");
  check((await fetch(site.origin + "/api/phones", { headers: { authorization: "Browser " + chrome.secret } })).status === 401 &&
    (await chrome.send("proxy", { path: "/api/me" })).status === 403, "a Chrome profile cannot use general account routes");
  const tabList = await browser.get("/api/browsers");
  check(tabList.browsers?.length === 1 && !JSON.stringify(tabList).includes(chrome.secret), "Settings lists the profile without a credential");

  const other = client();
  await other.post("/api/auth/test-person", { username: "alice" });
  const alice = await other.get("/api/browsers/account");
  const clean = chromeProfile();
  const request = await clean.start("tab");
  check(alice.user && alice.user !== account.user && (await authorize(request.id, alice.user, undefined, other.cookie)).ok, "a web account without a passkey can pair by explicit confirmation");
  const linked = await clean.send("finish", { user: alice.user });
  check(linked.id && (await clean.send("home")).user === alice.user && !(await clean.send("home")).threads?.length,
    "a second person sees only their own account");
  await other.post("/api/me/prefs", { theme: "longhand" });
  const themed = await clean.send("home");
  const changed = await clean.send("check");
  check(themed.theme === "longhand" && changed.theme === "longhand" && !themed.prefs && !changed.prefs &&
    (await chrome.send("check")).theme === "cutout", "Chrome gets only the paired account's theme on open and on recheck");
  check((await clean.send("thread", { post: "s-1" })).status === 403 &&
    (await clean.send("say", { post: "s-1", text: "not allowed" })).status === 403 &&
    (await clean.send("watch", { post: "s-1" })).status === 403 &&
    (await other.post("/api/browsers/" + enrolled.id + "/remove")).status === 404,
    "another person cannot read, follow or post in the owner's thread, or remove the owner's profile");

  // The thread list's box: their own threads by what's in them.
  await toCli("/api/procs/box-1/messages", { from: "agent", text: "Rebased on https://github.com/acme/web/pull/71, tests next." });
  const seeks = async (q: unknown, profile = chrome) => profile.send("search", { q });
  const sought = await until(async () => { const r = await seeks("https://github.com/acme/web/pull/71/files"); return r.threads?.length ? r : null; });
  check(sought?.threads.length === 1 && sought.threads[0].id === "s-1" && /pull\/71/.test(sought.threads[0].hit) && !sought.threads[0].messages, `Chrome finds a thread by a pull request named in it, with the words around it (${JSON.stringify(sought?.threads?.[0]?.hit)})`);
  check((await seeks("rebased", clean)).threads?.length === 0 && (await seeks({ $: 1 })).status === 403 && (await seeks("rebased", chromeProfile())).status === 401, "another person finds nothing of theirs, and an unpaired profile can't search");

  // ---------- the panel's box: what a new thread starts as, and what a thread runs on ----------
  const box = await until(async () => {
    const { app } = await chrome.send("home");
    return app?.machines?.[0]?.online && app.folders.some((f) => f.root === project) ? app : null;
  });
  check(box?.agents?.length === 1 && box.agents[0].models?.list?.length && box.folders.some((f) => f.root === project) && box.machines[0].name === "laptop",
    "Chrome gets the agents a thread starts with, their models, and the folders the page offers");
  check(!(await clean.send("home")).app?.agents?.length && !(await clean.send("home")).app?.folders?.length, "and none of them for someone else");
  const opens = (fields: object, profile = chrome) => profile.send("start", { agent: box.agents[0].id, prompt: "Look", ...fields });
  const made = await opens({ with: { root: project, mode: "plan", worktree: true, branch: "main" } });
  check(made.status === 428 && made.sign.kind === "post.start" && made.sign.args.root === project && made.sign.args.mode === "plan" && made.sign.args.worktree === true && made.sign.args.branch === "main",
    "a thread's folder, branch and mode are in the command the passkey signs");
  check((await opens({ with: { root: "/etc" } })).status === 409 && (await opens({ with: { clone: "https://example.com/other.git" } })).status === 409,
    "a folder or a repository the page doesn't offer is refused");
  check((await opens({ with: { mode: "admin" } })).status === 409, "Chrome starts none on Admin");
  check((await opens({ with: { page: "not-a-page" } })).status === 409 && (await opens({ with: { group: "not-a-group" } })).status === 409, "and so is a page or a group");
  check((await opens({}, clean)).status === 403, "another person cannot start the owner's agent");
  // Naming a task or a group puts the thread on it, so one someone else is on would show them the thread.
  await browser.post("/api/people/alice/contact", { act: "ask" });
  await other.post(`/api/people/${account.username}/contact`, { act: "yes" });
  const chore = await browser.post("/api/tasks", { text: "Book the room" });
  const naming = { prompt: `Look at @task:${chore.id}` };
  check((await opens(naming)).status === 428 && (await chrome.send("home")).app.tasks?.some((t) => t.id === chore.id), "a task of their own can be named from Chrome");
  const joins = await browser.post(`/api/tasks/${chore.id}/people`, { user: "alice" });
  const refused = [await opens(naming), await chrome.send("say", { post: "s-1", text: naming.prompt })];
  check(joins.status === 200 && refused.every((r) => r.status === 409 && /Someone else is on the task "Book the room"/.test(r.error)), `and not once someone else is on it (${joins.error || refused.map((r) => r.error || r.status).join(", ")})`);
  // Naming a contact puts nobody on the thread, so that one goes.
  const greets = await opens({ prompt: "Look at what @alice wrote" });
  check(greets.status === 428 && !greets.sign.args.people && (await chrome.send("home")).app.people?.map((p) => p.username).join() === "alice", `a contact can be named, and isn't put on the thread (${greets.error || greets.status})`);
  const listed = await chrome.send("branches", { machine: "laptop", root: project });
  check((await chrome.send("branches", { machine: "laptop", root: "/etc" })).status === 404 && (await clean.send("branches", { machine: "laptop", root: project })).status === 404 &&
    listed.branch === "main", "branches are listed for the owner's own folders alone");

  const attach = async (profile: ReturnType<typeof chromeProfile>, headers: Record<string, string> = {}): Promise<Json> => {
    const r = await fetch(site.origin + "/api/chrome/file?name=" + encodeURIComponent("notes.txt"), {
      method: "POST", headers: { origin: chromeOrigin, authorization: "Browser " + profile.secret, "x-agentbook-hub": site.origin, "content-type": "application/octet-stream", ...headers }, body: "Three fixes",
    });
    return { status: r.status, ...await r.json() as Json };
  };
  const [own, hers] = [await attach(chrome), await attach(clean)];
  const carries = await opens({ files: [own.id] });
  check(own.id && carries.status === 428 && JSON.stringify(carries.sign.args.files).includes("notes.txt"), "a file attached in Chrome goes with the message");
  const borrowed = await opens({ files: [hers.id] });
  check(hers.id && !JSON.stringify(borrowed).includes("notes.txt"), "someone else's file doesn't");
  check((await attach(chromeProfile())).status === 401 && (await attach(chrome, { origin: site.origin })).status === 403 && (await attach(chrome, { cookie: browser.cookie })).status === 403,
    "and an unpaired profile, a page or a cookie can't attach one");

  const kept = await chrome.send("presets", { change: { save: { agent: box.agents[0].id, mode: "plan", bird: "kestrel" } } });
  check(kept.status === 200 && (await chrome.send("home")).app.presets?.list?.some((x) => x.bird === "kestrel") && !(await clean.send("home")).app?.presets?.list?.length, `a preset saved in Chrome is the account's own (${kept.error || "saved"})`);
  check((await chrome.send("presets", { change: { prefs: { theme: "slip" } } })).status !== 200 && (await chrome.send("check")).theme === "cutout", "and nothing else of the account changes there");
  check((await clean.send("set", { post: "s-1", what: "mode", value: "plan" })).status === 403 && (await chrome.send("set", { post: "s-1", what: "title", value: "Mine" })).status === 403,
    "another person cannot switch the owner's thread, and Chrome switches a model, an effort or a mode alone");
  await clean.send("disconnect");
  check((await clean.send("check")).status === 401 && !(await other.get("/api/browsers")).browsers.length, "disconnecting in Chrome revokes the credential on the hub");

  // ---------- pairing ----------
  const local = await browser.post("/api/phones/pair", { origin: site.origin });
  check(local.status === 409 && /https/.test(local.error || ""), `at localhost, which a phone can't reach, there's no code (${local.error})`);
  const forMac = await browser.post("/api/phones/pair", { origin: site.origin, mac: true });
  check(forMac.status === 200 && forMac.link?.startsWith("agentbook://pair#v1.") && linkOf(forMac.link).u === site.origin, "agentbook for Mac, on this computer, gets a link at localhost");
  const atIp = await browser.post("/api/phones/pair", { origin: HUB, mac: true });
  check(atIp.status === 409 && atIp.at === site.origin, `at 127.0.0.1, where passkeys don't work, the page is sent to localhost (${atIp.error})`);
  // From here on the page is one a phone reaches.
  hub.kill();
  await new Promise((r) => hub.on("exit", r));
  hub = spawnAgentbook({ env: { ...hubEnv, AGENTBOOK_PHONE_LOCAL: "1" }, stdio });
  check(await until(async () => (await fetch(HUB + "/api/health").catch(() => null))?.ok), "the server starts again, as one a phone reaches");
  await until(async () => (await browser.get("/api/machines/laptop")).online, 15000);
  check((await chrome.send("check")).id === enrolled.id, "the Chrome connection survives a hub restart");
  const expiring = chromeProfile();
  const expiry = process.env.AGENTBOOK_TEST_EXPIRY ? await expiring.start() : null;
  check((await app.post("/api/phones/pair", {})).status === 401, "only someone signed in gets a code");
  const pair = await browser.post("/api/phones/pair", { origin: site.origin });
  const link = linkOf(pair.link);
  check(pair.status === 200 && pair.link.startsWith("agentbook://pair#v1.") && link.u === site.origin && link.c.length > 40, "the page's code says where the page is, and a code of its own");
  check((await browser.get(`/api/phones/pair/${pair.id}`)).state === "waiting", "and waits for a phone");
  const key = makePasskey(-7, "phone");
  const badSig = await app.post("/api/auth/phone/claim", claimWith(key, link.c, { sig: signPayload(makePasskey(-7), { v: 1, kind: "phone.pair", code: link.c }, site) }));
  check(badSig.status === 400 && (await app.post("/api/auth/phone/claim", claimWith(key, "x".repeat(43)))).status === 410, "a phone without the key it says, or with another code, claims nothing");
  const claimed = await app.post("/api/auth/phone/claim", claimWith(key, link.c));
  check(claimed.status === 200 && claimed.number === pairNumber(link.c, key.record.spki), `the phone claims it, and shows a number (${claimed.number || claimed.error})`);
  const late = await app.post("/api/auth/phone/claim", claimWith(makePasskey(-7), link.c));
  check(late.status === 410, "the code is good once: another phone that saw it is too late");
  const asking = await browser.get(`/api/phones/pair/${pair.id}`);
  check(asking.state === "asking" && asking.name === "iPhone" && asking.number === claimed.number, "the page shows the phone and the same number");
  check((await app.post("/api/auth/phone/poll", { poll: claimed.poll })).state === "waiting" && (await app.get("/api/phones")).status === 401, "until you say yes, the phone is signed in to nothing");
  // Someone with your session and no passkey of yours could pair a phone of theirs, if a click were enough.
  const theirs = await signed(browser, `/api/phones/pair/${pair.id}/approve`, {}, (e) => signPayload(key, e, site));
  check(theirs.first.status === 428 && theirs.first.sign?.add?.[0]?.id === key.record.id && theirs.final.status === 403 && (await app.post("/api/auth/phone/poll", { poll: claimed.poll })).state === "waiting", `a click isn't enough, nor is the phone's own key: your passkey signs it in (${theirs.final.error})`);
  const { final: yes } = await signed(browser, `/api/phones/pair/${pair.id}/approve`, {}, (e) => signPayload(mine, e, site));
  check(yes.status === 200 && yes.key === key.record.id && !yes.pending?.length, `you say yes, signed (${yes.error || "added"})`);
  const added = await app.post("/api/auth/phone/poll", { poll: claimed.poll });
  check(added.state === "added" && added.user?.name === "Oscar" && !!added.session?.token, "and the phone hears who it's signed in as");
  check((await app.post("/api/auth/phone/poll", { poll: claimed.poll })).state === "over", "its sign-in is handed over once");
  app.cookie = `agentbook_session=${added.session.token}`;
  const list = (await app.get("/api/phones")).phones;
  check(list?.length === 1 && list[0].here && !list[0].notifies && list[0].fingerprint?.length === 12, "it's the one phone in Settings");

  // ---------- its key, on the laptop ----------
  const spread = await browser.post(`/api/passkeys/${encodeURIComponent(key.record.id)}/spread`);
  check(spread.status === 200 && spread.sent?.includes("laptop"), `the laptop took its key with the same signature (${spread.error || JSON.stringify(spread.sent)})`);
  const messages = async () => (await browser.get("/api/sessions/s-1")).messages || [];
  const heard = (text: string) => until(async () => (await messages()).some((m) => m.text === text));
  const sent = await signed(app, "/api/sessions/s-1/messages", { text: "hi from the phone", files: [] }, (e) => key.sign(e, site));
  check(sent.final.status === 200 && (await heard("hi from the phone")), `then a message the phone signs reaches the thread (${sent.final.error || "ok"})`);

  // ---------- signing in again ----------
  const signin = async (k: Passkey, origin = site.origin) => {
    const { nonce } = await app.post("/api/auth/phone/nonce");
    return app.post("/api/auth/phone/signin", { nonce, origin, sig: signPayload(k, { v: 1, kind: "phone.signin", nonce }, { origin, rpId: new URL(origin).hostname }) });
  };
  const old = app.cookie;
  const back = await signin(key);
  check(back.status === 200 && !!back.session?.token, `its key signs it in again (${back.error || "ok"})`);
  check((await app.get("/api/phones")).status === 401, "and the sign-in it had is over");
  app.cookie = `agentbook_session=${back.session.token}`;
  check(old !== app.cookie && (await app.get("/api/phones")).phones?.[0]?.here, "with the new one, it's the same phone");
  check((await signin(mine)).status === 410 && (await signin(key, "https://elsewhere.test")).status === 400, "a key that's no phone's signs nobody in, nor one signed for another page");

  // ---------- notifications ----------
  const secret = Buffer.alloc(32, 5).toString("base64url");
  const where = { provider: "apns", token: "ab".repeat(32), environment: "sandbox", topic: "com.useagentbook.app", secret };
  check((await browser.post("/api/phones/push", where)).status === 403, "a browser can't say where a phone's notifications go");
  check((await app.post("/api/phones/push", { ...where, secret: "short" })).status === 400, "nor is a key of the wrong size taken");
  check((await app.post("/api/phones/push", where)).notifies === true, "the phone says where its notifications go");
  const id = list[0].id;
  const notes = () => pushed.filter((p) => p.phone === id).map((p) => ({ ...p, note: openNote(p.sealed, secret, id) }));
  const noteOf = (f: (n: PhoneNote) => boolean, ms?: number) => until(() => notes().find((p) => f(p.note)), ms);
  await sleep(1400); // past the hold: your last click at the browser was a moment ago
  const q = await ask({ title: "Ship it?", kind: "approve", preview: "fly deploy" });
  const asked = await noteOf((n) => n.kind === "question");
  check(asked?.note.body === "Ship it?\nfly deploy" && asked.note.question?.options.map((x) => x.label).join() === "Approve,Reject" && asked.note.hash === "/threads/s-1" && asked.note.badge === 1, `what an agent asks goes to the phone, with its buttons (${JSON.stringify(asked?.note)})`);
  check(asked && !JSON.stringify({ ...asked, note: undefined }).includes("Ship") && asked.token === where.token && asked.topic === where.topic && asked.environment === "sandbox" && asked.badge === 1, "the relay is told where to, and nothing of what's in it");
  await sleep(500);
  check(notes().filter((p) => p.note.kind === "question").length === 1, "once");

  // From the lock screen: a key its key signed for 12 hours, with no Face ID now.
  const lock = makeSession(key, { ...site, hours: 12 });
  const answered = await signed(app, `/api/questions/${encodeURIComponent(asked.note.question.id)}/answer`, { value: "Approve" }, (e) => lock.sign(e));
  check(answered.first.session === 24 && answered.final.status === 200, `its 12-hour key answers from the lock screen (${answered.final.error || "ok"})`);
  const cleared = await noteOf((n) => n.kind === "clear");
  check(cleared?.quiet === true && cleared.note.keys?.[0] === `question:${q.id || q.qid || asked.note.key.slice(9)}` && cleared.note.badge === 0, `and what it answered is taken back off every phone (${JSON.stringify(cleared?.note)})`);

  // Something of yours a contact sees since, kept as it goes to them (people.ts): it goes to the phone, and opens the
  // list of what they see. Dealt with on the page, it's taken back.
  await fetch(HUB + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "ana", display_name: "Ana" }) });
  const launch = (await browser.post("/api/tasks", { text: "Launch list" })).id as string;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(BASE, "hub", "storage.db"));
  db.exec("pragma busy_timeout = 5000");
  const ana = (db.prepare("select id from users where username = 'ana'").get() as Json).id;
  db.prepare("insert into contact_sees (user_id, kind, id, at, way, done) values (?, 'task', ?, ?, ?, 0)").run(ana, launch, new Date().toISOString(), JSON.stringify({ kind: "task", id: launch, name: "Launch list" }));
  db.close();
  await browser.post("/api/tasks", { text: "Something else" }); // a change, so it looks
  const sees = await noteOf((n) => n.kind === "news" && n.title === "Launch list", 15000);
  check(!!launch && sees?.note.body === "Now visible to @ana" && sees.note.hash === "/people/ana/sees" && sees.note.badge === 1, `what's new to a contact goes to the phone, and opens what they see (${JSON.stringify(sees?.note)})`);
  const line = (await browser.get("/api/q/side")).data?.added?.find((x: Json) => x.kind === "sees");
  await browser.post("/api/bell/dismiss", { key: `new:sees::${line?.id}:${line?.by || ""}`, at: line?.at });
  const goneBack = await noteOf((n) => n.kind === "clear" && !!n.keys?.includes(sees?.note.key as string), 15000);
  check(!!line && goneBack?.note.badge === 0, `dismissed on the page, it's taken back (${JSON.stringify(goneBack?.note)})`);

  // A post on the feed that rings the bell opens the post.
  const source = await browser.post("/api/sources", { name: "nightly build" });
  const posted = await fetch(site.origin + "/api/source/posts", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${source.key}` }, body: JSON.stringify({ title: "Build 41 is out", notify: "bell" }) }).then((r) => r.json() as Promise<Json>);
  const rang = await noteOf((n) => n.kind === "news" && n.title === "Build 41 is out", 15000);
  check(!!posted.id && rang?.note.hash === `/feed/posts/${posted.id}`, `a post that rings goes to the phone, and opens the post (${JSON.stringify(rang?.note || posted)})`);

  // At your desk: it waits, and doesn't go when you saw to it meanwhile.
  await signed(browser, "/api/sessions/s-1/messages", { text: "at my desk", files: [] }, (e) => mine.sign(e, site));
  const before2 = pushed.length;
  await ask({ title: "Which `one`?", kind: "choice", detail: "[The notes](https://example.com/a?b=%5B1%5D&c=*) say:\n\n- **A** keeps `API_TOKEN`\n- B doesn't\n\n```sh\nmake a\n```", options: ["`A`|first", "B"] });
  await sleep(600);
  check(pushed.length === before2, "while you're at a browser, the next one waits");
  const held = await noteOf((n) => /Which one/.test(n.body || ""), 4000);
  check(held?.note.question?.options.map((x) => x.value).join() === "`A`,B", `and goes when you didn't answer it there (${JSON.stringify(held?.note.question)})`);
  check(held?.note.body === "Which one?\nThe notes say:\n\n- A keeps API_TOKEN\n- B doesn't\n\nmake a" && held.note.question?.options.map((x) => x.label).join() === "A,B", `its markdown is plain words on a phone, with no address in them (${JSON.stringify(held?.note.body)})`);

  // In Chrome's panel too, once you do something there: opening it isn't that.
  const askedAt = (title: string) => () => notes().some((p) => p.note.body === title);
  await sleep(3200);
  await chrome.send("home");
  const calm = await ask({ title: "From afar?", kind: "approve" });
  check(await until(askedAt("From afar?"), 900), "with Chrome's panel only open, the phone is told at once");
  await chrome.send("presets", { change: { used: "none" } });
  const near = await ask({ title: "In the panel?", kind: "approve" });
  await sleep(600);
  const early2 = askedAt("In the panel?")();
  check(!early2 && (await until(askedAt("In the panel?"), 4000)), "once you do something in the panel, the phone waits");
  for (const x of [calm, near]) await browser.post(`/api/questions/${encodeURIComponent(x.id)}/answer`, { skip: true });

  // ---------- a Mac with the app ----------
  const macKey = makePasskey(-7, "mac");
  const mac = client("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 agentbook-app/1");
  // Started in the app's sign-in sheet: the page sends the hash of the app's secret, and the app collects the link.
  const appSecret = crypto.randomBytes(32).toString("base64url");
  const appHash = crypto.createHash("sha256").update(appSecret).digest("base64url");
  check((await mac.post("/api/auth/phone/link", { secret: appSecret })).state === "waiting", "before the page makes the pairing, the app's secret gets nothing");
  const forMac2 = await browser.post("/api/phones/pair", { origin: site.origin, mac: true, app: appHash });
  const collected = await mac.post("/api/auth/phone/link", { secret: appSecret });
  check(collected.state === "ready" && collected.link === forMac2.link, `agentbook for Mac collects the link its sheet's page made, with its secret (${collected.state})`);
  const wrongSecret = await mac.post("/api/auth/phone/link", { secret: crypto.randomBytes(32).toString("base64url") });
  const byHash = await mac.post("/api/auth/phone/link", { secret: appHash });
  check(!wrongSecret.link && !byHash.link, "another secret, or the hash itself, gets no link");
  const macCode = linkOf(forMac2.link).c;
  const phoneTakes = await client(APP).post("/api/auth/phone/claim", claimWith(makePasskey(-7), macCode));
  check(phoneTakes.status === 400 && /on a computer/.test(phoneTakes.error || ""), `a phone can't take the Mac's link (${phoneTakes.error})`);
  const macClaim = await mac.post("/api/auth/phone/claim", claimWith(macKey, macCode, { name: "", platform: "macos" }));
  check(macClaim.status === 200 && (await browser.get(`/api/phones/pair/${forMac2.id}`)).name === "Mac", `agentbook for Mac takes the link, and is called Mac (${macClaim.error || "ok"})`);
  check(!(await mac.post("/api/auth/phone/link", { secret: appSecret })).link, "once the Mac took the link, the secret gets no more");
  await signed(browser, `/api/phones/pair/${forMac2.id}/approve`, {}, (e) => signPayload(mine, e, site));
  mac.cookie = `agentbook_session=${(await mac.post("/api/auth/phone/poll", { poll: macClaim.poll })).session?.token}`;
  const macSecret = Buffer.alloc(32, 9).toString("base64url");
  const macWhere = { ...where, token: "cd".repeat(32), topic: "com.useagentbook.mac", secret: macSecret };
  check((await mac.post("/api/phones/push", macWhere)).notifies === true, "the Mac says where its notifications go");
  const macId = (await mac.get("/api/phones")).phones?.find((p: Json) => p.here)?.id;
  const macNotes = () => pushed.filter((p) => p.phone === macId).map((p) => ({ ...p, note: openNote(p.sealed, macSecret, macId) }));
  // Away from any browser: then at the Mac, which is the desk.
  await sleep(3200);
  await mac.post("/api/phones/push", macWhere);
  const phoneHad = notes().length;
  const q3 = await ask({ title: "Merge?", kind: "approve" });
  const onMac = await until(() => macNotes().find((p) => p.note.kind === "question" && p.note.body === "Merge?"), 1000);
  check(!!onMac && notes().length === phoneHad, `the Mac is told at once, and the phone waits: you're at the Mac (${JSON.stringify(onMac?.note)})`);
  const menu = await mac.get("/api/phones/waiting");
  check(menu.badge === 1 && menu.waiting?.[0]?.kind === "question" && menu.waiting[0].title && menu.waiting[0].question?.options?.length === 2, `the menu lists what waits (${JSON.stringify(menu.waiting?.[0])})`);
  check(menu.theme === "cutout", `and the theme, for the menu bar icon (${menu.theme})`);
  check(!!(await noteOf((n) => n.body === "Merge?", 4000)), "the phone is told after the wait");
  await browser.post(`/api/questions/${encodeURIComponent(onMac.note.question.id)}/answer`, { skip: true });
  await until(() => macNotes().find((p) => p.note.kind === "clear" && p.note.keys?.includes(onMac.note.key)), 4000);
  // Answered at the desk before the phone's wait is over: the phone never hears of it.
  const q4 = await ask({ title: "Rebase?", kind: "approve" });
  const early = await until(() => macNotes().find((p) => p.note.body === "Rebase?"), 1000);
  await browser.post(`/api/questions/${encodeURIComponent(early?.note.question?.id || "")}/answer`, { skip: true });
  const tookBack = await until(() => macNotes().find((p) => p.note.kind === "clear" && p.note.keys?.includes(early?.note.key)), 4000);
  await sleep(1500);
  check(!!q3 && !!q4 && !!tookBack && !notes().some((p) => p.note.body === "Rebase?"), "seen to at the desk first, it's taken off the Mac, and the phone never hears of it");
  await browser.post(`/api/phones/${macId}/remove`);

  // ---------- a PC with the app ----------
  const pcSecret = crypto.randomBytes(32).toString("base64url");
  await browser.post("/api/phones/pair", { origin: site.origin, mac: true, app: crypto.createHash("sha256").update(pcSecret).digest("base64url") });
  const pc = client("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0 agentbook-app/1");
  const pcCode = linkOf((await pc.post("/api/auth/phone/link", { secret: pcSecret })).link).c;
  const pcClaim = await pc.post("/api/auth/phone/claim", claimWith(makePasskey(-7, "pc"), pcCode, { name: "", platform: "windows" }));
  check(pcClaim.status === 200 && !!pcClaim.poll, `the app on a PC takes its link as a Mac does (${pcClaim.error || "ok"})`);
  const pcPairing = await until(async () => (await browser.get("/api/passkeys"), await pc.post("/api/auth/phone/poll", { poll: pcClaim.poll })).state === "waiting");
  check(!!pcPairing && pcClaim.number?.length === 6, "and waits for your yes, with a number");

  // A phone the app is gone from.
  answer = 410;
  await browser.post(`/api/questions/${encodeURIComponent(held.note.question.id)}/answer`, { skip: true });
  check(await until(async () => (await browser.get("/api/phones")).phones?.[0]?.notifies === false), "once Apple says the app is gone, nothing more is sent");

  // ---------- removed ----------
  // By its key, under Passkeys: the phone goes with it.
  const second = makePasskey(-7, "second phone");
  const again = await browser.post("/api/phones/pair", { origin: site.origin });
  const tablet = client(APP);
  const claim2 = await tablet.post("/api/auth/phone/claim", claimWith(second, linkOf(again.link).c));
  await signed(browser, `/api/phones/pair/${again.id}/approve`, {}, (e) => signPayload(mine, e, site));
  tablet.cookie = `agentbook_session=${(await tablet.post("/api/auth/phone/poll", { poll: claim2.poll })).session.token}`;
  check((await tablet.get("/api/phones")).phones?.map((p: Json) => p.name).join() === "iPhone,iPhone 2", "a second phone is told from the first by its name");
  const mobile = chromeProfile();
  const qr = await mobile.start();
  const payload = linkOf(qr.link);
  const codeBody = { code: payload.c, origin: payload.u };
  check(qr.link.startsWith("agentbook://browser#v1.") && payload.u === site.origin && !JSON.stringify(payload).includes(mobile.secret) &&
    (await mobile.send("poll")).state === "waiting", "the Chrome QR holds an address and a one-time code only");
  check((await browser.post("/api/browsers/scan", codeBody)).status === 403 &&
    (await app.post("/api/browsers/approve", codeBody)).status === 403, "a web session cannot scan, and approval needs a scan");
  const scanned = await app.post("/api/browsers/scan", codeBody);
  const match = await mobile.send("poll");
  check(match.state === "asking" && match.number === scanned.number && match.number === pairNumber(payload.c, key.record.spki), "Chrome and the scanning phone agree on six digits");
  check((await tablet.post("/api/browsers/scan", codeBody)).status === 409 && (await tablet.post("/api/browsers/decline", codeBody)).status === 409, "a second paired phone cannot replace or decline the scan");
  const approve = (sig: unknown) => app.post("/api/browsers/approve", { ...codeBody, sig });
  check((await approve(signPayload(key, scanned.approval, { ...site, verified: false }))).status === 403 &&
    (await approve(signPayload(second, scanned.approval, site))).status === 403 &&
    (await approve(signPayload(key, { ...scanned.approval, browser: "different" }, site))).status === 403,
    "approval requires verification on the scanning phone for the exact browser");
  const signature = signPayload(key, scanned.approval, site);
  check((await approve(signature)).status === 200 && (await approve(signature)).status === 410, "a phone approval is single-use");
  const allowed = await mobile.send("poll");
  check(allowed.state === "approved" && allowed.user === account.user && (await mobile.send("check")).status === 401, "Chrome confirms the phone's account before a profile exists");
  const paired = await mobile.send("finish", { user: allowed.user });
  check(paired.name === "Chrome on macOS 2" && (await app.get("/api/browsers")).browsers?.length === 2, "Chrome profiles are named separately");
  const declined = chromeProfile();
  const declineCode = { origin: site.origin, code: linkOf((await declined.start()).link).c };
  await app.post("/api/browsers/scan", declineCode);
  check((await app.post("/api/browsers/decline", declineCode)).status === 200 && (await declined.send("poll")).state === "over", "declining from the phone ends the code");
  const canceled = chromeProfile();
  const canceledCode = linkOf((await canceled.start()).link).c;
  await canceled.send("cancel");
  check((await app.post("/api/browsers/scan", { origin: site.origin, code: canceledCode })).status === 410, "canceling in Chrome invalidates an unscanned code");
  check((await app.post("/api/browsers/" + paired.id + "/remove")).status === 200 &&
    (await mobile.send("check")).status === 401 && (await chrome.send("check")).status === 200, "revocation leaves the other browser profile connected");
  const removedPhone = chromeProfile();
  const removedCode = { origin: site.origin, code: linkOf((await removedPhone.start()).link).c };
  const waiting = await tablet.post("/api/browsers/scan", removedCode);
  await tablet.post("/api/browsers/approve", { ...removedCode, sig: signPayload(second, waiting.approval, site) });

  const keyOff = await signed(browser, `/api/passkeys/${encodeURIComponent(second.record.id)}/remove`, {}, (e) => signPayload(mine, e, site));
  check(keyOff.final.status === 200 && (await tablet.get("/api/phones")).status === 401 && (await browser.get("/api/phones")).phones.length === 1, `removing a phone's key removes the phone (${keyOff.final.error || "ok"})`);
  check((await removedPhone.send("finish", { user: account.user })).status === 403, "removing a phone invalidates outstanding browser approvals");
  if (expiry) {
    await sleep(Math.max(0, Date.parse(expiry.until) - Date.now() + 50));
    check((await expiring.send("poll")).state === "over" &&
      (await app.post("/api/browsers/scan", { code: linkOf(expiry.link).c, origin: site.origin })).status === 410, "a real five-minute browser code expires");
  }
  // A phone paired like the first, signed in.
  const addPhone = async (k: Passkey) => {
    const made = await browser.post("/api/phones/pair", { origin: site.origin });
    const phone = client(APP);
    const { poll } = await phone.post("/api/auth/phone/claim", claimWith(k, linkOf(made.link).c));
    await signed(browser, `/api/phones/pair/${made.id}/approve`, {}, (e) => signPayload(mine, e, site));
    phone.cookie = `agentbook_session=${(await phone.post("/api/auth/phone/poll", { poll })).session.token}`;
    return phone;
  };
  // From its own app: its key signs its own removal, and the phone goes with it.
  const third = makePasskey(-7, "third phone");
  const inHand = await addPhone(third);
  const trusts = async (k: Passkey) => ((await browser.get("/api/machines/laptop")).gate.signed.keys as Json[]).map((x) => x.fingerprint || x).includes((await browser.get("/api/passkeys")).passkeys.find((x: Json) => x.id === k.record.id)?.fingerprint);
  check(await trusts(third), "a third phone's key is on the laptop");
  const itself = await signed(inHand, `/api/passkeys/${encodeURIComponent(third.record.id)}/remove`, {}, (e) => signPayload(third, e, site));
  check(itself.final.removed === true && itself.final.sent?.includes("laptop") && (await inHand.get("/api/phones")).status === 401 && (await browser.get("/api/phones")).phones.length === 1, `removed from its own app, it's off the laptop too, and signed out (${itself.final.error || JSON.stringify(itself.final)})`);

  // Signed out in its own app: the phone stays on the list, and hears nothing until it signs in again.
  answer = 200;
  check((await app.post("/api/phones/push", where)).notifies === true, "a phone that takes notifications again");
  const cleared2 = () => notes().filter((p) => p.note.kind === "clear");
  const had = cleared2().length;
  await app.post("/api/auth/logout");
  const [out] = (await browser.get("/api/phones")).phones;
  check(out?.id === id && !out.seen && !out.notifies && (await app.get("/api/phones")).status === 401, `signed out in its own app, the phone stays on the list and takes no more notifications (${JSON.stringify(out)})`);
  check(await until(() => cleared2().length > had && cleared2().at(-1)?.note.badge === 0, 2000), `what was up on it is taken back (${JSON.stringify(cleared2().at(-1)?.note)})`);
  await sleep(3200);
  await ask({ title: "Signed out?", kind: "approve" });
  await sleep(1500);
  check(!askedAt("Signed out?")(), "what an agent asks then doesn't go to it");
  const fresh = await signin(key);
  app.cookie = `agentbook_session=${fresh.session?.token}`;
  await app.post("/api/phones/push", where);
  await ask({ title: "Signed in?", kind: "approve" });
  check(await until(askedAt("Signed in?"), 4000), `once it signs in again, it does (${fresh.error || "ok"})`);
  check(!askedAt("Signed out?")(), "and what was asked meanwhile isn't news");

  const off = await browser.post(`/api/phones/${id}/remove`);
  check(off.key === key.record.id && (await app.get("/api/phones")).status === 401 && (await signin(key)).status === 410, "removed, it's signed out, and its key signs it in no more");
  const gone = await signed(browser, `/api/passkeys/${encodeURIComponent(key.record.id)}/remove`, {}, (e) => signPayload(mine, e, site));
  check(gone.final.status === 200, `and its key comes off the laptop as any passkey does (${gone.final.error || "ok"})`);

  // ---------- signed out everywhere else ----------
  const onLaptop = async () => ((await browser.get("/api/machines/laptop")).gate.signed.keys as Json[]).map((k) => k.name).join();
  const before3 = await onLaptop();
  const [fourth, fifth, sixth] = [4, 5, 6].map((n) => makePasskey(-7, `phone ${n}`));
  const lost = await addPhone(fourth);
  const lostToo = await addPhone(fifth);
  check((await onLaptop()) === `${before3},agentbook on iPhone,agentbook on iPhone 2` && (await lost.post("/api/phones/push", where)).notifies === true, "two more phones, their keys on the laptop");
  const swept = await browser.post("/api/me/signout-everywhere");
  check((await chrome.send("home")).status === 401 && !(await browser.get("/api/browsers")).browsers?.length, "signing out everywhere else removes all Chrome profiles");
  check(swept.phones?.map((p: Json) => p.name).join() === "iPhone,iPhone 2" && !(await browser.get("/api/phones")).phones.length && (await lost.get("/api/phones")).status === 401 && (await lostToo.get("/api/phones")).status === 401, `and all phones (${JSON.stringify(swept.phones?.map((p: Json) => p.name))})`);
  check((await signin(fourth)).status === 410 && (await signin(fifth)).status === 410, "whose keys sign them in no more");
  const ids = swept.phones.map((p: Json) => p.key);
  const theirOwn = await signed(browser, "/api/passkeys/remove", { ids }, (e) => signPayload(makePasskey(), e, site));
  check(theirOwn.final.status === 409 && (await onLaptop()) !== before3, `their keys come off only signed with a passkey of yours (${theirOwn.final.error})`);
  const both = await signed(browser, "/api/passkeys/remove", { ids }, (e) => signPayload(mine, e, site));
  check(both.first.sign?.remove?.join() === [fourth, fifth].map((k) => k.record.id).join() && both.final.removed === true && both.final.sent?.join() === "laptop" && (await onLaptop()) === before3, `one signature takes them all off, on the laptop too (${both.final.error || JSON.stringify(both.final)})`);
  check((await browser.get("/api/passkeys")).passkeys.map((k: Json) => k.name).join() === before3, "and off the page's list, which keeps the others");
  // From a phone's app: that phone stays, and its own key takes the others' off.
  const here = await addPhone(fourth);
  const there = await addPhone(sixth);
  const fromPhone = await here.post("/api/me/signout-everywhere");
  const [stays, ...more] = (await here.get("/api/phones")).phones;
  check(fromPhone.phones?.length === 1 && stays?.here && !more.length && (await there.get("/api/phones")).status === 401 && (await browser.get("/api/phones")).status === 401, "from a phone's app, that phone stays signed in, and all else is out");
  const itsOwn = await signed(here, "/api/passkeys/remove", { ids: [sixth.record.id] }, (e) => signPayload(fourth, e, site));
  check(itsOwn.final.removed === true, `and its key takes the others' off (${itsOwn.final.error || "ok"})`);
} catch (e) {
  check(false, `test crashed: ${e.stack || e}`);
} finally {
  laptop?.child.kill();
  hub.kill();
  relay.close();
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
