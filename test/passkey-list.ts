#!/usr/bin/env node
// Your passkeys on the page, and who can change the list: someone with your sign-in and no passkey of yours can't put one
// of theirs on it, take yours off, or confirm anything with theirs. You can, with one signature; and with every passkey
// lost, from the machine the page runs on. The same on your machines is in signed-commands.ts, a phone's in phones.ts,
// and agentbook keys recover on a machine that serves its own page in no-page.ts.
// Run: node test/passkey-list.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Passkey, makePasskey, signPayload } from "./fake-passkey.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-passkey-list-")));
const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "agentbook-server");
const PORT = testPort(5300);
const site = { origin: `http://localhost:${PORT}`, rpId: "localhost" };

let failures = 0;
const check = (cond: unknown, label: string, got?: unknown): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond || got === undefined ? "" : ` (${JSON.stringify(got)})`}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_PORT: String(PORT), AGENTBOOK_HOME: path.join(BASE, "hub"), AGENTBOOK_MACHINE: "hub", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_TERMINAL: "0", AGENTBOOK_NOTIFY: "0", CLAUDE_CONFIG_DIR: path.join(BASE, "claude") };
const hub = spawnAgentbook({ env, stdio: ["ignore", "ignore", process.env.DEBUG ? "inherit" : "ignore"] });

// Every request here has the same sign-in: yours, which someone else may have too. Who's asking shows in what they sign.
let cookie = "";
async function call(method: string, p: string, body?: object): Promise<Json> {
  const r = await fetch(site.origin + p, { method, headers: { origin: site.origin, cookie, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
}
const post = (p: string, body: object = {}) => call("POST", p, body);
const list = async (): Promise<Json[]> => (await call("GET", "/api/passkeys")).passkeys;
const names = async (waiting = false) => (await list()).filter((k) => !!k.waiting === waiting).map((k) => k.name).sort().join();
const at = (pk: Passkey, what: string) => `/api/passkeys/${encodeURIComponent(pk.record.id)}/${what}`;
async function make(pk: Passkey): Promise<Json> {
  const o = await post("/api/passkeys/options");
  return post("/api/passkeys", { id: pk.record.id, alg: pk.record.alg, spki: pk.record.spki, name: pk.record.name, clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: site.origin })).toString("base64url") });
}
const signed = (by: Passkey, envelope: object, where = site) => ({ signed: { envelope, sig: signPayload(by, envelope, where) } });
// Asked, and sent again signed by `by`, as the page does.
async function asked(p: string, by: Passkey): Promise<{ ask: Json; done: Json }> {
  const ask = await post(p);
  return { ask, done: ask.status === 428 ? await post(p, signed(by, ask.sign)) : ask };
}

try {
  for (const end = Date.now() + 20e3; Date.now() < end && !(await fetch(`${site.origin}/api/health`).catch(() => null))?.ok; ) await sleep(100);
  const setup = await fetch(`${site.origin}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  cookie = (setup.headers.get("set-cookie") || "").split(";")[0];
  const [mac, phone, tablet, theirs] = ["mac", "phone", "tablet", "theirs"].map((n) => makePasskey(-7, n));
  // Something your passkey confirms: what's asked is what may sign it.
  const confirm = "/api/images/shop/delete";

  /* ---------- the first one ---------- */
  const first = await make(mac);
  check(first.status === 200 && !first.passkey.waiting && (await names()) === "mac", "with none yet, the first passkey is on the list as it's made", first);

  /* ---------- someone with your sign-in, and a passkey of their own ---------- */
  const sneaked = await make(theirs);
  check(sneaked.passkey?.waiting === true && (await names()) === "mac" && (await names(true)) === "theirs", "one they make waits, off the list", sneaked);
  const ask = await post(confirm);
  check(ask.status === 428 && ask.keys.join() === mac.record.id, "it isn't one that may confirm", ask);
  check((await post(confirm, signed(theirs, ask.sign))).status === 403, "and confirms nothing");
  const join = at(theirs, "spread");
  const bare = await post(join);
  check(bare.status === 428 && bare.sign.kind === "keys.change" && bare.sign.add[0].spki === theirs.record.spki && bare.keys.join() === mac.record.id, "it joins the list only signed by a passkey that's on it, which signs which one it lets in", bare);
  const own = await post(join, signed(theirs, bare.sign));
  check(own.status === 403 && (await names()) === "mac", "not by itself", own);
  const elsewhere = await post(join, signed(mac, bare.sign, { origin: "http://localhost:1", rpId: "localhost" }));
  check(elsewhere.status === 403, "nor with what yours signed on another page", elsewhere);
  const old = await post(join, signed(mac, { ...bare.sign, at: new Date(Date.now() - 600e3).toISOString() }));
  check(old.status === 403 && /too old/.test(old.error), "nor what it signed ten minutes ago", old);
  const gone = await asked(at(mac, "remove"), theirs);
  check(gone.ask.status === 428 && gone.done.status === 403 && (await names()) === "mac", "nor can they take yours off, to have theirs be the first", gone);

  /* ---------- you, with one signature ---------- */
  check((await make(phone)).passkey.waiting === true, "a second one of yours waits too");
  const askPhone = await post(at(phone, "spread"));
  const swapped = await post(join, signed(mac, askPhone.sign));
  check(swapped.status === 409 && (await names()) === "mac", "what you sign for yours doesn't let theirs in", swapped);
  const joined = await post(at(phone, "spread"), signed(mac, askPhone.sign));
  check(joined.status === 200 && (await names()) === "mac,phone" && (await post(confirm)).keys.includes(phone.record.id), "signed, it's on the list, and may confirm", joined);
  const off = await asked(at(phone, "remove"), mac);
  check(off.ask.sign?.remove?.[0] === phone.record.id && off.done.removed === true && (await names()) === "mac", "and off again, signed", off);
  await make(phone);
  const replay = await post(at(phone, "spread"), signed(mac, askPhone.sign));
  check(replay.status === 403 && /used already/.test(replay.error) && (await names()) === "mac", "what you signed before doesn't put it back", replay);
  check((await post(at(theirs, "remove"))).removed === true && (await names(true)) === "phone", "one that waits goes with a click: it signs nothing");

  /* ---------- every passkey lost ---------- */
  const lost = (await list()).find((k) => k.waiting);
  const server = (...args: string[]) => spawnSync(SERVER, args, { env: { ...env, AGENTBOOK_SERVER_HOME: path.join(BASE, "hub", "server") }, encoding: "utf8", timeout: 30e3 });
  check(lost?.recover?.command === `agentbook-server passkey ${lost?.fingerprint}`, "Settings has a command for the machine the page runs on", lost);
  check(server("passkey", "AAAAAAAAAAAA").status === 1 && (await names()) === "mac", "which takes only one that waits");
  const ran = server("passkey", lost?.fingerprint);
  check(ran.status === 0 && (await names()) === "mac,phone" && (await names(true)) === "", "run there, the new one is on the list", ran.stdout + ran.stderr);
  check((await asked(at(mac, "remove"), phone)).done.removed === true && (await names()) === "phone", "and takes the lost one off");

  /* ---------- the last one ---------- */
  await make(tablet);
  const last = await asked(at(phone, "remove"), phone);
  check(last.ask.status === 428 && last.done.removed === true && (await names()) === "", "the last one goes off signed by itself", last);
  const alone = await post(at(tablet, "spread"));
  check(alone.status === 200 && (await names()) === "tablet", "with none on the list, the next is the first again", alone);
} catch (e) {
  check(false, `test crashed: ${e.stack || e}`);
} finally {
  hub.kill();
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
