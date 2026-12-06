#!/usr/bin/env node
// A machine new to your account, after you've signed which machines are hubs (design/hubs-and-spokes.md): it takes
// that list from the first machine it links to, as a spoke, though the list reaches it before what it needs to check
// it. alpha serves a page and is your one hub, signed by oscar's passkey there. Then delta logs in with no page
// (`agentbook login`): alpha's answer to its hello carries the list before delta keeps alpha's page's passkeys, so it
// waits for them and is checked once they come. Then epsilon logs in and starts with its page (`agentbook webui`): its
// page links to alpha, maybe before epsilon's own agentbook-cli has logged in to it, so the page holds the list until
// it has, then hands it on. Each one ends up keeping the list oscar signed, a spoke, and says so.
// Run: node test/hubs-late.ts

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnAgentbook, spawnTied, cliKey } from "./harness.ts";
import { fakeRelay } from "./fake-relay.ts";
import type { MachineLogin } from "../plugin/shared/machine-login.ts";
import type { Json } from "./harness-types.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const MAIN = path.join(path.resolve(TEST, ".."), "plugin", "cli", "main.mjs");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hubs-late-")));
const A_PORT = await freePort(7100, 40);
const D_PORT = await freePort(7150, 40);
const E_PORT = await freePort(7200, 40);
const A = `http://127.0.0.1:${A_PORT}`;
const D = `http://127.0.0.1:${D_PORT}`;
const E = `http://127.0.0.1:${E_PORT}`;

const relay = await fakeRelay();
relay.person = { sub: "google:778", acct: crypto.randomUUID(), email: "oscar@example.com", name: "Oscar" };
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, AGENTBOOK_LINK_RETRY_MS: "1000", AGENTBOOK_PEER_REFUSED_MS: "1000", HOME: path.join(BASE, "person"), CLAUDE_CONFIG_DIR: path.join(BASE, "person", ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: path.join(BASE, "iroh") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];
const machineEnv = (name: string, port: number): NodeJS.ProcessEnv => {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ folders: [BASE], starts_per_hour: 1000 }));
  return { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: name, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` };
};
const env = { alpha: machineEnv("alpha", A_PORT), delta: machineEnv("delta", D_PORT), epsilon: machineEnv("epsilon", E_PORT) };
const loginOf = (name: string): MachineLogin => JSON.parse(fs.readFileSync(path.join(BASE, name, "machine.json"), "utf8"));
const logPath = (name: string) => path.join(BASE, `${name}.log`);
// `agentbook login`, said yes to on the relay's page. `start`: as a person runs it, which starts agentbook-cli alone.
function logIn(e: NodeJS.ProcessEnv, { start = false } = {}): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const out = fs.openSync(logPath(e.AGENTBOOK_MACHINE!), "a");
    const child = spawnTied(process.execPath, [MAIN, "login", "--no-open", ...(start ? [] : ["--no-start"])], { env: e, stdio: ["ignore", "pipe", out] });
    let said = "";
    let answered = false;
    child.stdout.on("data", (b: Buffer) => {
      said += b;
      const code = /\b([B-Z]{4}-[B-Z]{4})\b/.exec(said)?.[1];
      if (code && !answered) {
        answered = true;
        setTimeout(() => relay.approve(code, relay.person.acct), 50);
      }
    });
    child.on("exit", (status) => resolve({ status, out: said }));
  });
}

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10e3): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
};
const jar: Record<string, string> = {};
// A machine with no page's agentbook-cli, as its sessions call it: with its key.
const noPage: Record<string, string> = { [D]: "delta", [E]: "epsilon" };
const call = (base: string, p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(base + p, { ...opts, headers: { ...(jar[base] ? { cookie: jar[base] } : {}), ...(noPage[base] ? cliKey(path.join(BASE, noPage[base])) : {}), ...(opts.headers || {}) }, signal: AbortSignal.timeout(40e3) });
const get = async (base: string, p: string): Promise<Json> => {
  const r = await call(base, p).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const post = async (base: string, p: string, body: unknown): Promise<Json> => {
  const r = await call(base, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const healthy = (base: string) => until(async () => (await fetch(base + "/api/health").catch(() => null))?.ok, 30e3);
const signIn = async (base: string) => {
  const r = await fetch(base + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  jar[base] = (r.headers.get("set-cookie") || "").split(";")[0];
  return r.ok;
};
// What a machine logged: its harness log, and its agentbook-cli's own (cli.log, as agentbook login started delta's).
const logOf = (name: string) => [logPath(name), path.join(BASE, name, "cli", "cli.log")].map((f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "")).join("");
const gateOf = async (base: string, name: string) => (await get(base, `/api/machines/${name}`)).gate || null;
const hubsOf = async (base: string) => (await get(base, "/api/people/oscar")).hubs || null;

const procs: ReturnType<typeof spawnAgentbook>[] = [];
const start = (name: keyof typeof env) => {
  const out = fs.openSync(logPath(name), "a");
  procs.push(spawnAgentbook({ env: env[name], stdio: ["ignore", out, out] }));
};
try {
  const a = await logIn(env.alpha);
  if (a.status !== 0) throw new Error(`agentbook login on alpha: ${a.out}`);
  start("alpha");
  check(await healthy(A), "alpha runs, with its page");
  check(await signIn(A), "oscar on alpha's page");
  const alphaId = loginOf("alpha").machine;

  // ---------- alpha your one hub, signed on its page ----------
  const onA = { origin: `http://localhost:${A_PORT}`, rpId: "localhost" };
  const phone = makePasskey(-7, "phone on alpha");
  const o = await post(A, "/api/passkeys/options", {});
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: onA.origin })).toString("base64url");
  check((await post(A, "/api/passkeys", { id: phone.record.id, alg: phone.record.alg, spki: phone.record.spki, name: phone.record.name, clientDataJSON })).status === 200, "a passkey of oscar's on alpha's page");
  const ask = await post(A, "/api/mesh/hubs", { hubs: [alphaId] });
  check(ask.status === 428 && ask.sign?.kind === "mesh.hubs", `making alpha the hub asks oscar's passkey to sign it (${ask.status} ${ask.error || ""})`);
  const made = await post(A, "/api/mesh/hubs", { hubs: [alphaId], signed: { envelope: ask.sign, sig: signPayload(phone, ask.sign, onA) } });
  check(made.status === 200, `signed, alpha takes it (${made.status} ${made.error || ""})`);
  const at = ask.sign.at as string;

  // ---------- delta, no page: the list comes with alpha's answer, before alpha's passkeys do ----------
  const d = await logIn(env.delta, { start: true });
  check(d.status === 0 && /with no page/.test(d.out), `agentbook login on delta starts agentbook-cli with no page (${d.out.trim().split("\n").pop()})`);
  check(await until(async () => (await get(D, "/api/status")).machine === "delta"), "delta's agentbook-cli answers for its sessions");
  check(await until(() => /mesh: linked to "alpha" over iroh/.test(logOf("delta")), 30e3), "delta links to alpha by itself");
  check(await until(async () => (await gateOf(A, "delta"))?.hubs?.at === at, 30e3), `delta keeps the list oscar signed on alpha's page (${(await gateOf(A, "delta"))?.hubs?.at || "none"})`);
  check(/took the list of hubs from "alpha" once it kept your passkeys there/.test(logOf("delta")), "once it took oscar's passkeys there, and says so");
  check(await until(() => /sending this machine's threads to alpha (too, )?over iroh, with their work: it's a hub/.test(logOf("delta")), 20e3), "so it sends its threads to alpha, a hub, with their work");

  // ---------- epsilon, with its page: its page may hear the list before its own machine is there to take it ----------
  const e = await logIn(env.epsilon);
  if (e.status !== 0) throw new Error(`agentbook login on epsilon: ${e.out}`);
  start("epsilon");
  check(await healthy(E), "epsilon runs, with its page");
  check(await signIn(E), "oscar on epsilon's page");
  check(await until(async () => (await gateOf(E, "epsilon"))?.hubs?.at === at, 30e3), `epsilon keeps the list oscar signed (${(await gateOf(E, "epsilon"))?.hubs?.at || "none"})`);
  const view = await until(async () => {
    const h = await hubsOf(E);
    return h?.signed === at && h;
  }, 20e3);
  check(view && view.here === "spoke" && !view.can, `epsilon's Machines says it's a spoke, as oscar signed, not "No hub picked yet" (${JSON.stringify(view && { here: view.here, can: view.can })})`);
  check(await until(async () => (await gateOf(A, "delta"))?.hubs?.at === at && (await gateOf(E, "epsilon"))?.hubs?.at === at, 5e3), "and delta still keeps it");
  // Each hello hands on the newest list its machine keeps; a page hands its own machine only one newer than it keeps,
  // so the same list coming back as machines link again is no refusal in their gates' Activity.
  const noNewer = async (base: string, name: string) => ((await get(base, `/api/machines/${name}/gate`)).audit || []).filter((a: Json) => a.kind === "mesh.hubs" && /no newer/.test(String(a.reason)));
  const refusedA = await noNewer(A, "alpha");
  const refusedE = await noNewer(E, "epsilon");
  check(!refusedA.length && !refusedE.length, `no gate refused a list no newer than its own (alpha ${refusedA.length}, epsilon ${refusedE.length})`);

  // ---------- epsilon unlinked, a spoke: alpha forgets its page's passkeys, though it never sent it anything ----------
  // Kept, they'd stand for epsilon's address: a new machine's page there would have its own, which alpha would never
  // take, and what oscar signed on that page would run nowhere.
  const onE = { origin: `http://localhost:${E_PORT}`, rpId: "localhost" };
  const laptop = makePasskey(-7, "laptop on epsilon");
  const oE = await post(E, "/api/passkeys/options", {});
  const clientDataE = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: oE.challenge, origin: onE.origin })).toString("base64url");
  check((await post(E, "/api/passkeys", { id: laptop.record.id, alg: laptop.record.alg, spki: laptop.record.spki, name: laptop.record.name, clientDataJSON: clientDataE })).status === 200, "a passkey of oscar's on epsilon's page");
  const sitesOfA = async (): Promise<string[]> => ((await gateOf(A, "alpha"))?.signed?.sites || []).map((x: Json) => x.origin);
  const signHubs = async (hubs: string[]) => {
    const ask = await post(A, "/api/mesh/hubs", { hubs });
    return ask.status === 428 ? post(A, "/api/mesh/hubs", { hubs, signed: { envelope: ask.sign, sig: signPayload(phone, ask.sign, onA) } }) : ask;
  };
  const both = await signHubs([alphaId, loginOf("epsilon").machine]);
  check(both.status === 200, `oscar makes epsilon a hub too (${both.status} ${both.error || ""})`);
  check(await until(async () => (await sitesOfA()).includes(onE.origin), 30e3), "alpha sends it its threads, and takes what oscar signs on epsilon's page as it does");
  const back = await signHubs([alphaId]);
  check(back.status === 200, `and a spoke again (${back.status} ${back.error || ""})`);
  check(await until(() => /stopped sending this machine's threads to epsilon: it's a spoke/.test(logOf("alpha")), 20e3), "alpha stops sending to it");
  const firstPress = await post(A, "/api/mesh/epsilon/unlink", {});
  const unlinked = firstPress.status === 409 ? await post(A, "/api/mesh/epsilon/unlink", { sure: true }) : firstPress;
  check(unlinked.status === 200 && unlinked.unlinked === "epsilon", `oscar unlinks epsilon on alpha's page (${unlinked.status} ${unlinked.error || ""})`);
  check(await until(async () => !(await sitesOfA()).includes(onE.origin), 15e3), `and alpha takes nothing signed on epsilon's page now (${JSON.stringify(await sitesOfA())})`);
} finally {
  spawnSync(process.execPath, [MAIN, "down"], { env: env.delta, encoding: "utf8", timeout: 30e3 });
  for (const p of procs) p.kill();
  await sleep(500);
  await relay.close();
}

if (failures) console.log(`\n${failures} failed (logs in ${BASE})`);
else {
  console.log("\nAll checks passed");
  fs.rmSync(BASE, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
