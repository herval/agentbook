#!/usr/bin/env node
// Two machines of one person's, linked (as in test/mesh.ts), and one's page gets an address for a phone
// (plugin/cli/page-address.ts, with a stand-in for tailscale) after the other took what's signed on that page: the other
// takes what's signed at the new address too, by the passkeys it kept and no other, by itself, and still what's signed at
// that page's own localhost. A page that comes to another address with none of them isn't taken, nor one whose last
// passkey was taken off (test/gate.ts).
// Run: node test/page-moves.ts

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, halves, spawnAgentbook, spawnTied } from "./harness.ts";
import { fakeRelay } from "./fake-relay.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import type { Passkey } from "./fake-passkey.ts";
import type { Json } from "./harness-types.ts";
import { hello } from "../plugin/shared/mesh-link.ts";
import type { MachineLogin } from "../plugin/shared/machine-login.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(path.resolve(TEST, ".."), "plugin");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-page-moves-")));
const A_PORT = await freePort(6820, 40);
const B_PORT = await freePort(6865, 40);
const B = `http://localhost:${B_PORT}`;
const project = path.join(BASE, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const TS = path.join(BASE, "ts.json");
const TS_BIN = path.join(BASE, "tailscale");
fs.writeFileSync(TS_BIN, `#!/bin/sh\nexec "${process.execPath}" "${path.join(TEST, "fake-tailscale.ts")}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(TS, JSON.stringify({ serve: {}, name: "alpha.tail0.ts.net" }));
const AWAY = "https://alpha.tail0.ts.net:4443";

const relay = await fakeRelay();
relay.person = { sub: "google:777", acct: crypto.randomUUID(), email: "oscar@example.com", name: "Oscar" };
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, AGENTBOOK_LINK_RETRY_MS: "1000", AGENTBOOK_PEER_REFUSED_MS: "1000", HOME: path.join(BASE, "person"), CLAUDE_CONFIG_DIR: path.join(BASE, "person", ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: path.join(BASE, "iroh"), AGENTBOOK_ADDRESS_CHECK_MS: "0", AGENTBOOK_TAILSCALE: TS_BIN, FAKE_TAILSCALE: TS };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "AGENTBOOK_LAUNCH_ID", "CLAUDE_JOB_DIR"]) delete common[k];
const machineEnv = (name: string, port: number): NodeJS.ProcessEnv => {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ folders: [BASE], starts_per_hour: 1000 }));
  return { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: name, AGENTBOOK_CLONE_DIR: path.join(home, "clones") };
};
// alpha as most people's machines are: no address set. beta's page has one of its own.
const envA: NodeJS.ProcessEnv = { ...machineEnv("alpha", A_PORT), AGENTBOOK_HARNESS_SERVER_URL: "" };
const envB: NodeJS.ProcessEnv = { ...machineEnv("beta", B_PORT), AGENTBOOK_URL: B };
function logIn(env: NodeJS.ProcessEnv): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawnTied(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "login", "--no-open", "--no-start"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let answered = false;
    const take = (b: Buffer) => {
      out += b;
      const code = /\b([B-Z]{4}-[B-Z]{4})\b/.exec(out)?.[1];
      if (code && !answered) {
        answered = true;
        setTimeout(() => relay.approve(code, relay.person.acct), 50);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("exit", resolve);
  });
}

let failures = 0;
const check = (cond: unknown, label: string, more?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more !== undefined ? `\n      ${JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => T | Promise<T>, ms = 15e3): Promise<T> => {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    const v = await f();
    if (v || Date.now() > end) return v;
  }
};
const jar: Record<string, string> = {};
// As a browser at `at` asks the page on `port`: with the Host and Origin it has there.
const call = (port: number, at: string, method: string, p: string, body?: unknown) =>
  new Promise<Json>((resolve) => {
    const u = new URL(at);
    const text = body === undefined ? "" : JSON.stringify(body);
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { host: u.host, origin: u.origin, cookie: jar[port] || "", ...(text ? { "content-type": "application/json", "content-length": Buffer.byteLength(text) } : {}) } }, async (res) => {
      const chunks: Buffer[] = [];
      for await (const c of res) chunks.push(c as Buffer);
      let data: Json = {};
      try {
        data = JSON.parse(Buffer.concat(chunks).toString());
      } catch {}
      resolve({ status: res.statusCode, set: res.headers["set-cookie"]?.[0]?.split(";")[0] || "", ...data });
    });
    r.on("error", (e) => resolve({ status: 0, error: e.message }));
    r.end(text);
  });
const alphaAt = (at: string) => ({ get: (p: string) => call(A_PORT, at, "GET", p), post: (p: string, body: object = {}) => call(A_PORT, at, "POST", p, body), site: { origin: at, rpId: new URL(at).hostname } });
const betaAt = { get: (p: string) => call(B_PORT, B, "GET", p), post: (p: string, body: object = {}) => call(B_PORT, B, "POST", p, body), site: { origin: B, rpId: "localhost" } };
type Page = typeof betaAt;
const signIn = async (port: number, at: string) => {
  jar[port] = "";
  jar[port] = (await call(port, at, "POST", "/api/auth/test-person", { username: "oscar" })).set;
};
const addKey = async (page: Page, pk: Passkey) => {
  const o = await page.post("/api/passkeys/options");
  return page.post("/api/passkeys", { ...pk.record, clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: page.site.origin })).toString("base64url") });
};
// Asked for on a page, then signed there with `pk`.
const signed = async (page: Page, p: string, body: object, pk: Passkey): Promise<Json> => {
  const ask = await until(async () => {
    const r = await page.post(p, body);
    return r.status !== 409 && r;
  }, 8e3);
  if (!ask) return page.post(p, body);
  if (ask.status !== 428) return ask;
  const e = ask.sign;
  return page.post(p, { ...body, signed: { envelope: e, sig: e.kind.startsWith("keys.") ? signPayload(pk, e, page.site) : pk.sign(e, page.site) } });
};
const log = (name: string) => fs.openSync(path.join(BASE, `${name}.log`), "a");
const start = (name: string, env: NodeJS.ProcessEnv) => spawnAgentbook({ env, stdio: ["ignore", log(name), log(name)] });
const run = (args: string[], env: NodeJS.ProcessEnv) =>
  new Promise<string>((resolve) => {
    const child = spawnTied(process.execPath, [path.join(ROOT, "cli", "main.mjs"), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const io of [child.stdout, child.stderr]) io.on("data", (b: Buffer) => (out += b));
    child.on("exit", () => resolve(out));
  });
const up = (port: number) => until(async () => (await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null))?.ok, 20e3);
const gateOf = () => JSON.parse(fs.readFileSync(path.join(BASE, "beta", "cli", "gate.json"), "utf8")) as Json;
const sites = () => ((gateOf().sites || []) as Json[]).map((x) => [x.name, x.origin, ...x.also.map((a: Json) => a.origin)].join(" "));

for (const env of [envA, envB]) if (await logIn(env)) throw new Error("agentbook login failed");
const alpha = start("alpha", envA);
// Where its person opens it on that machine: the port its page is on.
const A = `http://localhost:${halves(A_PORT).server}`;
let beta: ReturnType<typeof spawnAgentbook> | null = null;
try {
  check(await up(A_PORT), "alpha runs, its page at no address but its own");
  await signIn(A_PORT, A);
  beta = start("beta", envB);
  check(await up(B_PORT), "beta runs");
  const linked = async () => (await call(A_PORT, A, "GET", "/api/devices")).devices?.find((d: Json) => d.name === "beta")?.linked;
  check(await until(linked, 20e3), "the two are linked");
  await signIn(B_PORT, B);
  const here = alphaAt(A);
  const away = alphaAt(AWAY);
  // The Mac app's key, which signs at whichever address the app has the page.
  const mac = makePasskey(-7, "agentbook on Mac");
  check((await addKey(here, mac)).status === 200, "a passkey on alpha's page");
  const T = path.join(BASE, "beta-1.jsonl");
  fs.writeFileSync(T, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "run the tests" } }) + "\n");
  const hook = (event: string, input: Json) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ session_id: "beta-1", cwd: project, transcript_path: T, ...input }), env: { ...envB, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_URL: `http://127.0.0.1:${B_PORT}`, AGENTBOOK_PID: "960002", AGENTBOOK_LABEL: "wren" }, encoding: "utf8", timeout: 30e3 });
  hook("SessionStart", { source: "startup" });
  hook("UserPromptSubmit", { prompt: "run the tests" });
  hook("Stop", { last_assistant_message: "The tests pass." });
  check(await until(async () => (await here.get("/api/sessions/beta-1")).status === 200), "a thread on beta, on alpha's page too");
  const SAY = "/api/sessions/beta-1/messages";
  const open = async () => {
    await here.post("/api/phones/address", { on: true });
    return until(async () => (await here.get("/api/phones")).address?.at === AWAY);
  };
  // beta takes that one while alpha's page has no address, and what's signed there at localhost.
  await here.post("/api/machines/beta/signing");
  const kept = () => ((gateOf().sites || []) as Json[]).flatMap((x) => x.keys.map((k: Json) => k.name)).join();
  check((await until(() => sites().join() === `alpha ${A}`)) && kept() === mac.record.name, "beta takes what's signed on alpha's page with it, at alpha's own localhost", gateOf().sites);
  const first = await signed(here, SAY, { text: "from the Mac" }, mac);
  check(first.status === 200, "and a message signed there reaches beta's thread", first);
  // One put on alpha's list at alpha itself, signed by none that beta keeps.
  const later = makePasskey(-7, "a later one");
  const waits = (await addKey(here, later)).passkey;
  const recovered = await run(["keys", "recover", "primary", waits.fingerprint], envA);
  const bring = `/api/passkeys/${encodeURIComponent(later.record.id)}/spread`;
  check(waits.waiting && /^Your page trusts a later one/.test(recovered) && !(await here.get("/api/passkeys")).passkeys.some((k: Json) => k.waiting), "a passkey put on alpha's list at alpha (agentbook keys recover)", recovered);
  check(await open(), "alpha's page gets an address for a phone");
  check(await until(() => sites().join() === `alpha ${AWAY} ${A}`), "beta takes what's signed there, by itself, and at alpha's own localhost still", sites());
  const said = await signed(away, SAY, { text: "from the new address" }, mac);
  const still = await signed(here, SAY, { text: "from the Mac again" }, mac);
  check(said.status === 200 && still.status === 200, "a message signed at either reaches beta's thread", { said, still });
  check(kept() === mac.record.name && (await signed(away, SAY, { text: "by the later one" }, later)).status !== 200, "with the passkey beta kept, and no other of the page's", kept());
  check((await signed(away, bring, {}, mac)).sent?.includes("beta") && (await signed(away, SAY, { text: "by the later one" }, later)).status === 200, "the other goes to beta once that one signs it in there");
  // The phone's own browser makes one there. Signed in with the Mac's, at the only address that one signs at, it's
  // beta's to take too.
  const phone = makePasskey(-7, "iPhone");
  const made = await addKey(away, phone);
  check(made.passkey?.waiting === true, "a passkey made there on the phone waits for one that's on the page", made);
  const spread = await signed(here, `/api/passkeys/${encodeURIComponent(phone.record.id)}/spread`, {}, mac);
  const byPhone = await signed(away, SAY, { text: "from the phone" }, phone);
  check(spread.sent?.includes("beta") && byPhone.status === 200, "OK'd on the Mac, it goes to beta with the same signature, and what the phone signs reaches beta's thread", { spread, byPhone });

  // An address that changes twice within a second is told twice: beta takes each hello once, by its signature.
  const login = JSON.parse(fs.readFileSync(path.join(BASE, "alpha", "machine.json"), "utf8")) as MachineLogin;
  const [one, two] = [1, 2].map(() => hello(login, "beta", { url: A, person: null }));
  check(one.body !== two.body, "two hellos that say the same aren't one sent twice");
  // Off, and on again: beta takes what's signed where alpha's page is, by the passkeys it had, and asks for nothing.
  const all = kept();
  await here.post("/api/phones/address", { on: false });
  check((await here.get("/api/phones")).address?.at === null, "the address is turned off");
  check((await until(() => sites().join() === `alpha ${A}`)) && kept() === all, "beta takes nothing signed there then, and keeps the passkeys", sites());
  check((await signed(here, SAY, { text: "from the Mac" }, mac)).status === 200, "what's signed at alpha's own localhost still reaches beta's thread");
  check((await open()) && (await signed(away, SAY, { text: "again" }, phone)).status === 200, "opened again, the phone is as it was");
} finally {
  if (failures) for (const name of ["alpha", "beta"]) console.log(`--- ${name}\n${fs.readFileSync(path.join(BASE, `${name}.log`), "utf8").slice(-2500)}`);
  alpha.kill();
  beta?.kill();
  await relay.close();
  await sleep(500);
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
