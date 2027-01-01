#!/usr/bin/env node
// Hubs and spokes (design/hubs-and-spokes.md): three machines of one person's, alpha, beta and gamma, each one process
// (`agentbook webui`) with its own data folder and ports, linked over iroh as test/mesh.ts links them. With no list of
// hubs yet, every page gets every machine's threads, as before there were hubs. Then oscar, on alpha's page, makes
// gamma a spoke: one passkey signature for all three machines. Each takes the list (gamma too, though it's the one
// losing out), alpha and beta stop sending to gamma, and gamma's page drops their threads, so it has only its own;
// gamma's threads still go to both hubs, with their work, as they happen. A spoke's page can't change the list, nor
// can gamma make itself a hub with a list nobody signed, nor hand on one older than the one kept. Made a hub again,
// gamma's page fills in with everything. A thread archived on one hub's page is archived on the others, and a composer's
// preset saved or taken out on one is on, or off, the others, naming the same agent. Oscar's picture
// and name, set on one page, show on all three, the spoke's too, and so does an agent's picture on its machine's page.
// An artifact made on one page opens on the others, with its files and its earlier versions', and stays once its machine
// is unlinked; a spoke gets no other machine's. A group's files are in its folder on every hub, whichever one wrote them. A page says whose it is by the machine's name, as an agent does, and which machines are spokes. One hub stands in as
// primary until oscar picks one (beta, one more signature), and then every hub's page has beta acting as it.
// Run: node test/hubs.ts

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, halves, spawnAgentbook, spawnTied } from "./harness.ts";
import { fakeRelay } from "./fake-relay.ts";
import { BYTES_PATH, HUBS_PATH } from "../plugin/shared/mesh-link.ts";
import type { MachineLogin } from "../plugin/shared/machine-login.ts";
import { makeIroh } from "../plugin/shared/iroh.ts";
import { hubsEnvelope } from "../plugin/shared/signed.ts";
import { hubPage } from "../plugin/cli/webui.ts";
import { machinePages, type MachinePage } from "../plugin/cli/machines.ts";
import { stateOf } from "./harness-state.ts";
import { sql } from "./harness-sql.ts";
import type { Json } from "./harness-types.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import type { Passkey } from "./fake-passkey.ts";
import { isUuid } from "../plugin/shared/ids.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(path.resolve(TEST, ".."), "plugin");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hubs-")));
const A_PORT = await freePort(6650, 40);
const B_PORT = await freePort(6695, 40);
const C_PORT = await freePort(6740, 40);
const A = `http://127.0.0.1:${A_PORT}`;
const B = `http://127.0.0.1:${B_PORT}`;
const C = `http://127.0.0.1:${C_PORT}`;
const IROH_DIR = path.join(BASE, "iroh");
const project = path.join(BASE, "dev", "app");
fs.mkdirSync(project, { recursive: true });

const relay = await fakeRelay();
relay.person = { sub: "google:777", acct: crypto.randomUUID(), email: "oscar@example.com", name: "Oscar" };
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_PHONE_LOCAL: "1", AGENTBOOK_RELAY_URL: relay.url, AGENTBOOK_LINK_RETRY_MS: "1000", AGENTBOOK_PEER_REFUSED_MS: "1000", HOME: path.join(BASE, "person"), CLAUDE_CONFIG_DIR: path.join(BASE, "person", ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: IROH_DIR, AGENTBOOK_PRIMARY_WAIT_SEC: "2", AGENTBOOK_PRIMARY_LEASE_SEC: "8", AGENTBOOK_PRIMARY_RENEW_SEC: "1", AGENTBOOK_PRIMARY_STAGGER_SEC: "2", AGENTBOOK_PRIMARY_BACK_SEC: "3", AGENTBOOK_PRIMARY_TICK_MS: "200" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];
const machineEnv = (name: string, port: number): NodeJS.ProcessEnv => {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ folders: [BASE], starts_per_hour: 1000 }));
  return { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: name, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` };
};
const env = { alpha: machineEnv("alpha", A_PORT), beta: machineEnv("beta", B_PORT), gamma: machineEnv("gamma", C_PORT) };
const loginOf = (name: string): MachineLogin => JSON.parse(fs.readFileSync(path.join(BASE, name, "machine.json"), "utf8"));
function logIn(e: NodeJS.ProcessEnv): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawnTied(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "login", "--no-open", "--no-start"], { env: e, stdio: ["ignore", "pipe", "pipe"] });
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
    child.on("exit", (status) => resolve({ status, out }));
  });
}
// A call over iroh as the machine `as` (its key), to `to`'s page. Its own endpoint's file is put back after.
async function overIrohAs(as: MachineLogin, to: MachineLogin, p: string, body: unknown): Promise<Json> {
  const file = path.join(IROH_DIR, `${as.key.x}.json`);
  const was = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const node = await makeIroh({ key: as.key, admit: async () => true, log: () => {}, how: { mode: "local", dir: IROH_DIR }, serve: (s) => s.destroy() });
  try {
    const r = await node.fetch(to.key.x, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
  } catch (e) {
    return { status: 0, error: e.cause?.code || e.message };
  } finally {
    await node.close();
    if (was) fs.writeFileSync(file, was);
  }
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
const call = (base: string, p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(base + p, { ...opts, headers: { ...(jar[base] ? { cookie: jar[base] } : {}), ...(opts.headers || {}) }, signal: AbortSignal.timeout(40e3) });
const get = async (base: string, p: string): Promise<Json> => {
  const r = await call(base, p).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const post = async (base: string, p: string, body: unknown): Promise<Json> => {
  const r = await call(base, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const healthy = (base: string) => until(async () => (await fetch(base + "/api/health").catch(() => null))?.ok, 20e3);
const signIn = async (base: string) => {
  const r = await fetch(base + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  jar[base] = (r.headers.get("set-cookie") || "").split(";")[0];
  return r.ok;
};
const page = (base: string) => stateOf((p) => get(base, p));
const threadOn = async (base: string, id: string) => (await page(base)).sessions?.find((s: Json) => s.id === id || s.session_id === id) || null;
const stepsOn = async (base: string, id: string) => (await get(base, `/api/sessions/${id}/steps`)).steps?.length || 0;
const hook = (e: NodeJS.ProcessEnv, event: string, input: Json, pid: string) =>
  spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify(input), env: { ...e, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_URL: `http://127.0.0.1:${e.AGENTBOOK_PORT}`, AGENTBOOK_PID: pid, AGENTBOOK_LABEL: "wren" }, encoding: "utf8", timeout: 30e3 });
// A turn with a step in it (a command it ran): work its machine sends to its hubs as it happens.
function turn(e: NodeJS.ProcessEnv, session: string, pid: string, prompt: string) {
  const T = path.join(BASE, `${session}.jsonl`);
  const at = new Date().toISOString();
  const lines = [
    { type: "user", timestamp: at, message: { role: "user", content: prompt } },
    { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "npm test" } }] } },
    { type: "user", timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "all passed" }] } },
    { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text: "The tests pass." }] } },
  ];
  fs.writeFileSync(T, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  hook(e, "SessionStart", { session_id: session, cwd: project, source: "startup", transcript_path: T }, pid);
  hook(e, "UserPromptSubmit", { session_id: session, prompt, cwd: project, transcript_path: T }, pid);
  hook(e, "Stop", { session_id: session, cwd: project, transcript_path: T, last_assistant_message: "The tests pass." }, pid);
}
const logOf = (name: string) => fs.readFileSync(path.join(BASE, `${name}.log`), "utf8");
const peerRows = (name: string) => sql(path.join(BASE, name, "storage.db")).prepare("select * from peers").all() as { name: string; machine: string; key: string | null; site: string | null }[];
const sends = (from: string, to: string) => peerRows(from).some((r) => r.name === to && r.key);
const gateOf = async (base: string, name: string) => (await get(base, `/api/machines/${name}`)).gate || null;
const hubsOf = async (base: string) => (await get(base, "/api/people/oscar")).hubs || null;
let signedPost: (base: string, p: string, body: Json) => Promise<Json> = post;
// What `agentbook-cli machines --json` says on a machine, which agentbook for Mac picks its server from: each one's name,
// its page, or "here" for this machine's own (the harness gives that a port of its own), and what the app says of it.
const machinesOn = (name: keyof typeof env) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "machines", "--json"], { env: { ...env[name], AGENTBOOK_PORT: String(halves(Number(env[name].AGENTBOOK_PORT)).cli) }, encoding: "utf8", timeout: 30e3 });
  try {
    return (JSON.parse(r.stdout).machines as MachinePage[]).map((m) => `${m.name}${m.primary ? " primary" : ""}${m.hub ? "" : " spoke"} ${m.here ? "here" : m.page}`).join(", ");
  } catch {
    return `${r.stdout}${r.stderr}`;
  }
};

// ---------- a machine's page, as the list says (main.ts, pageForHub) ----------
const at = { me: "m1", mesh: true, page: false, started: false };
check(hubPage({ ...at, hubs: ["m1", "m2"] }) === "start", "a machine with no page, on the list of hubs, starts one");
check(hubPage({ ...at, hubs: null }) === null && hubPage({ ...at, hubs: ["m2"] }) === null, "not with no list signed, nor as a spoke");
check(hubPage({ ...at, mesh: false, page: true, hubs: ["m1"] }) === null, "one with a page keeps it as a hub");
check(hubPage({ ...at, mesh: false, page: true, started: true, hubs: ["m2"] }) === "stop", "made a spoke, a page it started for being a hub stops");
check(hubPage({ ...at, mesh: false, page: true, started: false, hubs: ["m2"] }) === null, "but not one agentbook webui started");

for (const name of ["alpha", "beta", "gamma"] as const) {
  const r = await logIn(env[name]);
  if (r.status !== 0) throw new Error(`agentbook login on ${name}: ${r.out}`);
}
// ---------- your machines with a page (plugin/cli/machines.ts) ----------
{
  const on = (id: string, name: string, revoked: string | null = null) => ({ id, name, platform: "darwin", key: "", addresses: [], linked: "", seen: null, revoked });
  const login = { machine: "m1", name: "mini", machines: [on("m1", "mini"), on("m2", "tower"), on("m3", "old", "2026-12-01"), on("m4", "bare"), on("m5", "shy")] } as unknown as MachineLogin;
  const peer = (machine: string, name: string, site: string | null) => ({ machine, name, site, key: "k", added: "" });
  const peers = [peer("m2", "tower-2", "https://tower.example.ts.net"), peer("m3", "old", "https://old.example.ts.net"), peer("m4", "bare", null), peer("m5", "shy", "http://localhost:4310")];
  const names = (x: MachinePage[]) => x.map((m) => m.name).join(", ");
  const list = machinePages({ login, page: "http://127.0.0.1:4310", peers, hubs: null, server: null });
  check(names(list) === "mini, tower" && list[1].page === "https://tower.example.ts.net", `your machines with a page, by their names on your account: not one taken off, one with no page, nor one whose page opens only there (${JSON.stringify(list)})`);
  check(names(machinePages({ login, page: null, peers, hubs: { machines: ["m2"], primary: "m2" }, server: null })) === "tower", "nor this one, with no page here");
  const late = machinePages({ login, page: null, peers: [...peers, peer("m6", "newest", "https://newest.example.ts.net")], hubs: null, server: null });
  check(names(late) === "newest, tower", `and one linked since the account's list was last asked for, by the name it linked with (${names(late)})`);
  const elsewhere = machinePages({ login: null, page: null, peers: [], hubs: null, server: "https://team.example.com" });
  check(elsewhere.length === 1 && elsewhere[0].page === "https://team.example.com" && !elsewhere[0].here, "logged in to a page elsewhere, that page");
  check(machinePages({ login: null, page: "http://127.0.0.1:4310", peers: [], hubs: null, server: "http://127.0.0.1:4310" }).length === 0, "and on nobody's account, none");
}

const procs: ReturnType<typeof spawnAgentbook>[] = [];
const start = (name: keyof typeof env) => {
  const out = fs.openSync(path.join(BASE, `${name}.log`), "a");
  procs.push(spawnAgentbook({ env: env[name], stdio: ["ignore", out, out] }));
};
try {
  for (const name of ["alpha", "beta", "gamma"] as const) start(name);
  check((await healthy(A)) && (await healthy(B)) && (await healthy(C)), "alpha, beta and gamma run, each with its page");
  check(await signIn(A), "oscar on alpha's page");
  const id = { alpha: loginOf("alpha").machine, beta: loginOf("beta").machine, gamma: loginOf("gamma").machine };
  const linked = () => sends("alpha", "beta") && sends("alpha", "gamma") && sends("beta", "alpha") && sends("beta", "gamma") && sends("gamma", "alpha") && sends("gamma", "beta");
  check(await until(linked, 30e3), "each links to the other two by itself, over iroh");
  check((await signIn(B)) && (await signIn(C)), "and oscar on beta's and gamma's pages");

  const at3 = { alpha: `http://localhost:${A_PORT}`, beta: `http://localhost:${B_PORT}`, gamma: `http://localhost:${C_PORT}` };
  const none = `alpha here, beta ${at3.beta}, gamma ${at3.gamma}`;
  check(machinesOn("alpha") === none, `agentbook-cli machines on alpha lists the three, each with its page (${machinesOn("alpha")})`);

  // ---------- no hubs signed yet: every page gets every machine's threads, without their work, as before ----------
  turn(env.alpha, "alpha-1", "970001", "on alpha");
  turn(env.beta, "beta-1", "970002", "on beta");
  turn(env.gamma, "gamma-1", "970003", "on gamma");
  const everywhere = async (t: string) => !!(await threadOn(A, t)) && !!(await threadOn(B, t)) && !!(await threadOn(C, t));
  check(await until(async () => (await everywhere("alpha-1")) && (await everywhere("beta-1")) && (await everywhere("gamma-1")), 60e3), "with no hubs signed, every page has every machine's threads");
  check(/sending this machine's threads to beta (too, )?over iroh, without their work: no hubs are signed yet/.test(logOf("alpha")) && !/sending this machine's threads to \w+ (too, )?over iroh, with their work/.test(logOf("alpha")), "without their work: nobody has made any machine a hub");
  const pagesOn = async (base: string) => ((await page(base)).pages || []) as Json[];
  const pageOn = async (base: string, id: string) => (await pagesOn(base)).find((p) => p.id === id) || null;
  const plans = await post(A, "/api/pages", { title: "Alpha plans" });
  check(plans.status === 200, "oscar makes a page by hand on alpha's page");
  await sleep(6000);
  check(!(await pageOn(B, plans.id)) && !(await pageOn(C, plans.id)), "it stays on alpha's page: no record travels before you sign which machines are hubs");
  const before = await hubsOf(A);
  check(before && !before.signed && before.here === "hub" && before.can && before.machines.length === 3, `alpha's Machines has none signed yet, and lets oscar pick (${JSON.stringify(before)})`);

  // ---------- all three made hubs, on alpha's page: one signature for every machine ----------
  const onA = { origin: `http://localhost:${A_PORT}`, rpId: "localhost" };
  const phone: Passkey = makePasskey(-7, "phone on alpha");
  const o = await post(A, "/api/passkeys/options", {});
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: onA.origin })).toString("base64url");
  check((await post(A, "/api/passkeys", { id: phone.record.id, alg: phone.record.alg, spki: phone.record.spki, name: phone.record.name, clientDataJSON })).status === 200, "a passkey of oscar's on alpha's page");
  // A call on alpha's page that its machine's passkeys ask oscar to sign (428) first: signed with the phone, again.
  signedPost = async (base: string, p: string, body: Json) => {
    const r = await post(base, p, body);
    return r.status === 428 && r.sign ? post(base, p, { ...body, signed: { envelope: r.sign, sig: signPayload(phone, r.sign, onA) } }) : r;
  };
  const all = { hubs: [id.alpha, id.beta, id.gamma] };
  const ask0 = await post(A, "/api/mesh/hubs", all);
  check(ask0.status === 428 && ask0.sign?.kind === "mesh.hubs" && !ask0.sign.machine && ask0.sign.hubs?.length === 3, `making them hubs asks oscar's passkey to sign the list, for no one machine (${ask0.status} ${ask0.error || ""})`);
  const made0 = await post(A, "/api/mesh/hubs", { ...all, signed: { envelope: ask0.sign, sig: signPayload(phone, ask0.sign, onA) } });
  check(made0.status === 200 && made0.hubs?.length === 3, `signed, alpha takes it (${made0.status} ${made0.error || ""})`);
  const keptAt = async (base: string, name: string, at: string) => (await gateOf(base, name))?.hubs?.at === at;
  check(await until(async () => (await keptAt(A, "alpha", ask0.sign.at)) && (await keptAt(B, "beta", ask0.sign.at)) && (await keptAt(C, "gamma", ask0.sign.at)), 20e3), "each machine's gate takes it, beta's and gamma's checked against alpha's page's passkeys");
  check(await until(() => /sending this machine's threads to gamma (too, )?over iroh, with their work: it's a hub/.test(logOf("alpha")), 20e3), "and they send each other their threads whole now, with their work");
  check(await until(async () => (await pageOn(B, plans.id)) && (await pageOn(C, plans.id)), 20e3), "alpha's page reaches beta's and gamma's: records travel between hubs");
  check((await pageOn(B, plans.id))?.machine === "alpha", `beta's page says it's alpha's, by name, as it names alpha's agents (${(await pageOn(B, plans.id))?.machine})`);
  // ---------- your primary hub (server/primary.ts) ----------
  const primaryOn = async (base: string) => (await hubsOf(base))?.primary || null;
  const standIn = await primaryOn(A);
  check(standIn && !standIn.picked && [id.alpha, id.beta, id.gamma].includes(standIn.chosen), `with none picked, one hub stands in as primary (${JSON.stringify(standIn)})`);
  check(await until(async () => (await primaryOn(A))?.acting === standIn.chosen && (await primaryOn(B))?.acting === standIn.chosen && (await primaryOn(C))?.acting === standIn.chosen, 30e3), "and acts as primary, as every hub's page says");
  const asked = await post(A, "/api/mesh/hubs", { ...all, primary: id.beta });
  check(asked.status === 428 && asked.sign?.primary === id.beta && asked.sign.hubs?.length === 3, `making beta primary asks oscar's passkey to sign the list with it (${asked.status} ${asked.error || ""})`);
  check((await post(A, "/api/mesh/hubs", { hubs: [id.alpha, id.gamma], primary: id.beta })).status === 400, "a primary that isn't one of the hubs is refused");
  const pickedBeta = await signedPost(A, "/api/mesh/hubs", { ...all, primary: id.beta });
  check(pickedBeta.status === 200 && pickedBeta.primary === id.beta, `signed, beta is oscar's primary (${pickedBeta.status} ${pickedBeta.error || ""})`);
  const isBeta = async (base: string) => {
    const p = await primaryOn(base);
    return p?.chosen === id.beta && p.picked && p.acting === id.beta;
  };
  check(await until(async () => (await isBeta(A)) && (await isBeta(B)) && (await isBeta(C)), 30e3), "every hub's page has beta as the primary oscar picked, acting as it");
  const picked = `beta primary ${at3.beta}, alpha ${at3.alpha}, gamma here`;
  check(machinesOn("gamma") === picked, `and agentbook-cli machines, on gamma, has beta first (${machinesOn("gamma")})`);
  // What agentbook's app on a phone goes by when the hub it shows is off (server/api/phones.ts).
  const phoneHubs = async (base: string) => (((await get(base, "/api/phones/hubs")).hubs || []) as Json[]).map((h) => `${h.name}${h.primary ? " primary" : ""} ${h.here ? "here" : h.page}`).sort().join(", ");
  check((await phoneHubs(A)) === `alpha here, beta primary ${at3.beta}, gamma ${at3.gamma}`, `and a phone hears of all three from alpha's page, with beta as primary (${await phoneHubs(A)})`);
  // ---------- records travel page to page (server/records.ts) ----------
  const edited = await post(B, `/api/pages/${plans.id}/write`, { title: "Alpha plans, from beta" });
  check(edited.status === 200, `oscar changes it on beta's page (${edited.status} ${edited.error || ""})`);
  check(await until(async () => (await pageOn(A, plans.id))?.title === "Alpha plans, from beta", 20e3), "and alpha's page has the change: the later one wins");
  const [sameA, sameB] = await Promise.all([post(A, "/api/pages", { title: "Same name" }), post(B, "/api/pages", { title: "Same name" })]);
  check(isUuid(sameA.id) && isUuid(sameB.id) && sameA.id !== sameB.id, `two pages made at once on alpha's and beta's pages, with one title, have an id each (${sameA.id}, ${sameB.id})`);
  const both = async (base: string) => (await pagesOn(base)).filter((p) => p.title === "Same name").length === 2;
  check(await until(async () => (await both(A)) && (await both(B)), 20e3), "and both are on each page");
  const taskOn = async (base: string, text: string) => ((await page(base)).tasks || []).find((t: Json) => t.text === text) || null;
  const task = await post(A, "/api/tasks", { text: "Check alpha's disk" });
  check(task.status === 200, `oscar adds a task on alpha's page (${task.status} ${task.error || ""})`);
  const onB = await until(() => taskOn(B, "Check alpha's disk"), 20e3);
  check(!!onB, "it's on beta's page too");
  const del = onB ? await post(B, `/api/tasks/${onB.id}/delete`, {}) : { status: 0 };
  check(del.status === 200, `oscar deletes it on beta's page (${del.status})`);
  check(await until(async () => !(await taskOn(A, "Check alpha's disk")) && !(await taskOn(C, "Check alpha's disk")), 20e3), "and it's gone from alpha's and gamma's pages too");
  const undo = onB ? await post(B, `/api/tasks/${onB.id}/restore`, {}) : { status: 0 };
  check(undo.status === 200 && (await until(async () => (await taskOn(A, "Check alpha's disk"))?.id === task.id && !!(await taskOn(C, "Check alpha's disk")), 20e3)), `undone there, it's back on all three (${undo.status} ${undo.error || ""})`);
  // An artifact's files come with it, and its versions' (server/page-bytes.ts): nobody has to open it there first.
  const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
  const blobAt = (name: string, text: string) => path.join(BASE, name, "server", "blobs", sha(text));
  const filesOf = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v).toString("base64")]));
  const [html1, html2, js] = ["<!doctype html><title>Access plan</title><p>First</p>", "<!doctype html><title>Access plan</title><script src=\"js/app.js\"></script><p>Second</p>", "document.title = 'ran'; // only on beta"];
  const art = await post(B, "/api/pages/artifact", { title: "Access plan", files: filesOf({ "index.html": html1 }) });
  check(art.status === 200 && art.id, `oscar makes an artifact on beta's page (${art.status} ${art.error || ""})`);
  const art2 = await post(B, `/api/pages/${art.id}/files`, { files: filesOf({ "index.html": html2, "js/app.js": js }) });
  check(art2.status === 200 && art2.version === 2, `and puts new files in it (${art2.status} ${art2.error || ""})`);
  check(await until(() => [html1, html2, js].every((x) => fs.existsSync(blobAt("alpha", x)) && fs.existsSync(blobAt("gamma", x))), 20e3), "alpha's and gamma's pages get its files, both versions', with nobody opening it there");
  const opens = async (base: string, pid: string, file = "index.html", v = "") => {
    const r = await get(base, `/api/pages/${pid}/artifact${v}`);
    if (!r.url) return `${r.status} ${r.error}`;
    const got = await call(base, String(r.url).replace(/index\.html$/, file));
    return got.ok ? got.text() : `${got.status} ${await got.text()}`;
  };
  check((await opens(A, art.id)).includes("<p>Second</p>") && (await opens(A, art.id, "js/app.js")) === js, `it opens on alpha's page, its script too (${(await opens(A, art.id)).slice(-60)})`);
  check((await opens(C, art.id, "index.html", "?v=1")).includes("<p>First</p>"), "and its first version on gamma's");
  // One whose bytes haven't come yet when it's opened: asked for then.
  for (const x of [html2, js]) fs.rmSync(blobAt("alpha", x));
  check((await opens(A, art.id)).includes("<p>Second</p>") && (await opens(A, art.id, "js/app.js")) === js, "opened before its files came, alpha's page gets them then");
  check((await get(A, `/api/pages/${art.id}/files?path=js/app.js`)).file?.text === js, "and its Source shows them");
  // An app's rows are on one page, its machine's (server/api/app-data.ts): another with its files doesn't take its own.
  const rowsOn = async (base: string, op: string, args: object) => (await post(base, `/api/pages/${art.id}/use`, { op, args })).value as Json;
  await rowsOn(A, "db.set", { path: "tasks/lost", data: { on: "alpha" } });
  await rowsOn(B, "db.set", { path: "tasks/one", data: { on: "beta" } });
  check((await rowsOn(A, "use", { name: "db" })) === null && (await rowsOn(A, "db.query", { path: "tasks" })) === null && (await rowsOn(B, "db.query", { path: "tasks" })).rows.map((r: Json) => r.id).join() === "one", "its rows are kept on beta's page, and alpha's has none");
  // Workspaces travel too, so a page's composer lists another machine's checkouts for that machine's agents.
  const wsOn = async (base: string, name: string) => ((await page(base)).workspaces || []).find((w: Json) => w.name === name) || null;
  const alphaApp = await signedPost(A, "/api/workspaces", { folder: { machine: "alpha", path: project }, name: "Alpha app" });
  check(alphaApp.status === 200 && alphaApp.id, `oscar adds alpha's folder as a workspace on alpha's page (${alphaApp.status} ${alphaApp.error || ""})`);
  check(await until(async () => (await wsOn(B, "Alpha app"))?.id === alphaApp.id && (await wsOn(C, "Alpha app"))?.id === alphaApp.id, 20e3), "it's on beta's and gamma's pages too, by the same id");
  const scratch = await signedPost(A, "/api/workspaces", { folder: { machine: "alpha", path: path.join(BASE, "dev") }, name: "Scratch" });
  check(await until(() => wsOn(B, "Scratch"), 20e3), `and so is another (${scratch.status} ${scratch.error || ""})`);
  const wsDel = await post(B, `/api/workspaces/${scratch.id}/delete`, {});
  check(wsDel.status === 200, `oscar deletes that one on beta's page (${wsDel.status})`);
  check(await until(async () => !(await wsOn(A, "Scratch")) && !(await wsOn(C, "Scratch")), 20e3), "and it's gone from alpha's and gamma's pages too");
  // A group goes with the threads in it; its members are people, so none of the three machines' agents is listed.
  const crew = await post(A, "/api/groups", { name: "Crew", post: "alpha-1" });
  check(crew.status === 200 && crew.id, `oscar makes a group on alpha's page with alpha's thread in it (${crew.status} ${crew.error || ""})`);
  const groupOn = async (base: string) => {
    const r = await get(base, `/api/groups/${crew.id}`);
    return r.status === 200 || r.id ? r : null;
  };
  const inCrew = async (base: string, t: string) => !!(await groupOn(base))?.thread_ids?.includes(t);
  check(await until(async () => (await inCrew(B, "alpha-1")) && (await inCrew(C, "alpha-1")), 20e3), "beta's and gamma's pages have it in the group too");
  for (const t of ["beta-1", "gamma-1"]) check((await post(A, `/api/groups/${crew.id}/threads`, { post: t })).status === 200, `and puts ${t} in it`);
  check(await until(async () => (await inCrew(B, "gamma-1")) && (await inCrew(C, "gamma-1")), 20e3), "which the other pages have too");
  const members = await Promise.all([A, B, C].map(async (base) => (await groupOn(base))?.members || []));
  check(members.every((m) => m.length === 0), `and no page lists an agent among its members (${JSON.stringify(members)})`);
  const out = await post(B, `/api/groups/${crew.id}/threads`, { post: "alpha-1", remove: true });
  check(out.status === 200, `oscar takes it out on beta's page (${out.status} ${out.error || ""})`);
  check(await until(async () => !(await inCrew(A, "alpha-1")) && !(await inCrew(C, "alpha-1")), 20e3), "and it's out on alpha's and gamma's pages too");
  // Its files go with it (server/page-bytes.ts), and each hub's folder is made the same: one an agent on beta writes is in
  // alpha's and gamma's folders, and what alpha's agents change there goes back.
  const inFolder = (name: string, p: string) => {
    const f = path.join(BASE, name, "cli", "groups", crew.id, p);
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
  };
  const write = (name: string, p: string, text: string) => fs.writeFileSync(path.join(BASE, name, "cli", "groups", crew.id, p), text);
  const inAll = (p: string, text: string | null, names = ["alpha", "beta", "gamma"]) => until(() => names.every((n) => inFolder(n, p) === text), 40e3);
  const fileOn = async (base: string, p: string, v = "") => {
    const r = await call(base, `/api/groups/${crew.id}/file?path=${p}${v}`);
    return r.ok ? r.text() : `${r.status} ${((await r.json()) as Json).error}`;
  };
  check(await until(() => ["alpha", "beta", "gamma"].every((n) => fs.existsSync(path.join(BASE, n, "cli", "groups", crew.id))), 20e3), "each machine has the group's folder");
  write("beta", "plan.md", "# Plan, from beta");
  check(await inAll("plan.md", "# Plan, from beta"), "a file written in the group's folder on beta is in alpha's and gamma's");
  check((await fileOn(A, "plan.md")) === "# Plan, from beta" && (await fileOn(C, "plan.md")) === "# Plan, from beta", "and opens on their pages");
  write("alpha", "plan.md", "# Plan, changed on alpha");
  check(await inAll("plan.md", "# Plan, changed on alpha"), "changed in alpha's, it's changed in beta's and gamma's");
  check((await fileOn(B, "plan.md", "&v=1")) === "# Plan, from beta", "with the version before kept");
  // More files at once than the versions of them a record takes along (RECENT_ROWS, server/records.ts).
  for (let i = 0; i < 26; i++) write("beta", `part-${i}.txt`, `part ${i}`);
  check(await until(() => ["alpha", "gamma"].every((n) => Array.from({ length: 26 }, (_, i) => inFolder(n, `part-${i}.txt`) === `part ${i}`).every(Boolean)), 60e3), "26 files put in beta's at once are all in the others");
  fs.rmSync(path.join(BASE, "gamma", "cli", "groups", crew.id, "part-0.txt"));
  check(await inAll("part-0.txt", null), "and one deleted in gamma's goes from the others");
  // One that steers agents goes like any other: they're all oscar's hubs.
  write("beta", "CLAUDE.md", "Always run the tests.");
  check(await inAll("CLAUDE.md", "Always run the tests."), "a CLAUDE.md written on beta is in alpha's and gamma's folders too");
  // One whose bytes haven't come yet when it's opened: asked for then.
  fs.rmSync(blobAt("alpha", "# Plan, from beta"));
  check((await fileOn(A, "plan.md", "&v=1")) === "# Plan, from beta", "a version whose bytes alpha's page lacks is got as it's opened");
  // Written on two machines before either heard of the other's: every folder ends on the later, and both are kept.
  write("alpha", "both.md", "from alpha");
  write("beta", "both.md", "from beta");
  const bothOn = () => ["alpha", "beta", "gamma"].map((n) => inFolder(n, "both.md"));
  const kept2 = async (base: string) => ((await get(base, `/api/groups/${crew.id}/versions?path=both.md`)).versions || []).length >= 2;
  check((await until(async () => (await kept2(A)) && (await kept2(B)) && (await kept2(C)), 30e3)) && (await until(() => bothOn().every((x) => x && x === bothOn()[0]), 30e3)), `a file written on alpha and beta at once ends the same in all three, with both versions kept (${JSON.stringify(bothOn())})`);
  // A thread of oscar's own, started on alpha's page.
  const mine = await post(A, "/api/talks", { text: "Plans for the week" });
  check(mine.status === 200 && mine.id, `oscar starts a thread of their own on alpha's page (${mine.status} ${mine.error || ""})`);
  check(await until(async () => !!(await threadOn(B, mine.id)) && !!(await threadOn(C, mine.id)), 20e3), "it's on beta's and gamma's pages too");
  // What oscar sets on a thread goes too (api/marks.ts): archived on alpha's page, beta's thread is archived on all.
  const arch = await post(A, "/api/sessions/beta-1/flag", { archived: true });
  check(arch.status === 200, `oscar archives beta's thread on alpha's page (${arch.status} ${arch.error || ""})`);
  check(await until(async () => !!(await threadOn(B, "beta-1"))?.archived && !!(await threadOn(C, "beta-1"))?.archived, 20e3), "it's archived on beta's and gamma's pages too");
  const unarch = await post(C, "/api/sessions/beta-1/flag", { archived: false });
  check(unarch.status === 200, `oscar brings it back on gamma's page (${unarch.status} ${unarch.error || ""})`);
  check(await until(async () => !(await threadOn(A, "beta-1"))?.archived && !(await threadOn(B, "beta-1"))?.archived, 20e3), "and it's back on alpha's and beta's");
  const allHubs = await hubsOf(A);
  check(allHubs?.signed && allHubs.machines.every((m: Json) => m.hub), `alpha's Machines has all three as hubs, signed (${JSON.stringify(allHubs?.machines?.map((m: Json) => m.hub))})`);

  // ---------- your Vault on every hub (server/hub-vault.ts) ----------
  // A key saved on one hub's page is in the others' Vaults, its value with it: a command on beta gets it from beta's
  // own. Replaced on beta, and removed on gamma, each reaches the rest. One gamma took from the others goes once it's
  // a spoke, and one saved after never reaches it. No value is printed: a command says whether it got the one expected.
  const keyOn = async (base: string, name: string): Promise<Json | null> => ((await get(base, "/api/vault")).keys || []).find((k: Json) => k.name === name) || null;
  const [V1, V2, V3] = ["Mq4Wz8Lr2Tn6Vb1Xc5Hd", "Pj7Ks3Fy9Gd2Nw5Rt8Qa", "Ub6Xe1Hm4Zc9Lq2Vs7Do"];
  const gets = (e: NodeJS.ProcessEnv, name: string, value: string) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "vault", "run", name, "--", "sh", "-c", `[ "$${name}" = "${value}" ] && echo same || echo other`], { env: e, encoding: "utf8", timeout: 30e3 });
    return ((r.stdout || "") + (r.stderr || "")).trim();
  };
  check((await post(A, "/api/vault", { name: "HUB_TOKEN", value: V1, note: "Saved on alpha" })).status === 200, "oscar saves a key on alpha's page");
  check(await until(async () => (await keyOn(B, "HUB_TOKEN"))?.note === "Saved on alpha" && (await keyOn(C, "HUB_TOKEN"))?.hint === "••••c5Hd", 20e3), "it's in beta's and gamma's Vaults too, with its note");
  check(gets(env.beta, "HUB_TOKEN", V1) === "same", `a command on beta gets it, from beta's own Vault (${gets(env.beta, "HUB_TOKEN", V1)})`);
  // Beta's agentbook-cli holds the value it handed out for a while; one replaced on another hub's page reaches it too.
  const keyA = await keyOn(A, "HUB_TOKEN");
  check((await post(A, `/api/vault/${keyA?.id}/replace`, { value: V2 })).status === 200, "oscar replaces it on alpha's page");
  check(await until(async () => (await keyOn(B, "HUB_TOKEN"))?.hint === "••••t8Qa" && (await keyOn(C, "HUB_TOKEN"))?.hint === "••••t8Qa", 20e3), "and beta's and gamma's have the new one");
  check(await until(() => gets(env.beta, "HUB_TOKEN", V2) === "same", 10e3), "which a command on beta gets, not the one it had before");
  const keyB = await keyOn(B, "HUB_TOKEN");
  check((await post(B, `/api/vault/${keyB?.id}/note`, { note: "Noted on beta" })).status === 200, "oscar changes its note on beta's page");
  check(await until(async () => (await keyOn(A, "HUB_TOKEN"))?.note === "Noted on beta", 20e3) && gets(env.alpha, "HUB_TOKEN", V2) === "same", "alpha has the note, and the value as it was");
  const keyC = await keyOn(C, "HUB_TOKEN");
  check((await post(C, `/api/vault/${keyC?.id}/remove`, {})).status === 200, "oscar removes it on gamma's page");
  check(await until(async () => !(await keyOn(A, "HUB_TOKEN")) && !(await keyOn(B, "HUB_TOKEN")), 20e3), "and it's gone from alpha's and beta's too");
  check((await post(A, "/api/vault", { name: "KEPT_TOKEN", value: V3 })).status === 200 && (await until(() => keyOn(C, "KEPT_TOKEN"), 20e3)), "another saved on alpha's page reaches gamma's");

  // ---------- the composer's presets on every hub (server/hub-presets.ts) ----------
  const presetsOn = async (base: string): Promise<Json[]> => (await get(base, "/api/auth/me")).presets?.list || [];
  const presetOn = async (base: string, bird: string) => (await presetsOn(base)).find((p) => p.bird === bird) || null;
  // What each page calls a machine's Claude: "claude" for the first it met, "beta~claude" for another's.
  const claudeOf = async (base: string, name: string) => (await threadOn(base, `${name}-1`))?.agent;
  const alphasOnA = await claudeOf(A, "alpha");
  const savedPreset = await post(A, "/api/me/presets", { save: { bird: "jay", agent: alphasOnA, model: "opus", ws: alphaApp.id, branch: "tree", where: `group:${crew.id}` } });
  check(savedPreset.status === 200 && savedPreset.saved === "jay", `oscar saves a preset on alpha's page (${savedPreset.status} ${savedPreset.error || ""})`);
  check(await until(async () => (await presetOn(B, "jay")) && (await presetOn(C, "jay")), 20e3), "it's on beta's and gamma's pages too");
  const jayOnB = await presetOn(B, "jay");
  check(jayOnB?.agent === (await claudeOf(B, "alpha")) && jayOnB.model === "opus" && jayOnB.ws === alphaApp.id && jayOnB.branch === "tree" && jayOnB.where === `group:${crew.id}`, `with alpha's agent as beta names it, and the rest as it was (${alphasOnA} on alpha, ${JSON.stringify(jayOnB)})`);
  for (const [bird, name] of [["kite", "beta"], ["heron", "gamma"]]) await post(A, "/api/me/presets", { save: { bird, agent: await claudeOf(A, name) } });
  check(await until(async () => (await presetOn(B, "heron")) && (await presetOn(C, "heron")), 20e3), "one for beta's Claude and one for gamma's reach the other pages too");
  const named3 = await Promise.all([A, B, C].map(async (base) => [(await presetOn(base, "jay"))?.agent, (await presetOn(base, "kite"))?.agent, (await presetOn(base, "heron"))?.agent].join()));
  const called = await Promise.all([A, B, C].map(async (base) => (await Promise.all(["alpha", "beta", "gamma"].map((x) => claudeOf(base, x)))).join()));
  check(named3.join(" ") === called.join(" "), `each naming its agent as the page it's on does (${named3.join(" ")})`);
  const sideB = await get(B, "/api/q/side");
  check(sideB.data?.presets?.list?.some((p: Json) => p.bird === "jay"), "and a page of beta's that's open hears of it");
  check((await post(C, "/api/me/presets", { remove: "jay" })).status === 200 && (await until(async () => !(await presetOn(A, "jay")) && !(await presetOn(B, "jay")), 20e3)), "taken out on gamma's page, it's gone from alpha's and beta's");
  await post(A, "/api/me/presets", { save: { bird: "wren", agent: alphasOnA } });
  check(await until(() => presetOn(C, "wren"), 20e3), "another saved on alpha's page reaches gamma's");

  // ---------- gamma made a spoke, on alpha's page ----------
  const want = { hubs: [id.alpha, id.beta] };
  const ask = await post(A, "/api/mesh/hubs", want);
  check(ask.status === 428 && ask.sign?.kind === "mesh.hubs" && ask.sign.hubs?.length === 2, `making gamma a spoke asks oscar's passkey again (${ask.status} ${ask.error || ""})`);
  const made = await post(A, "/api/mesh/hubs", { ...want, signed: { envelope: ask.sign, sig: signPayload(phone, ask.sign, onA) } });
  check(made.status === 200 && made.hubs?.length === 2, `signed, alpha takes it (${made.status} ${made.error || ""})`);
  const kept = (base: string, name: string) => keptAt(base, name, ask.sign.at);
  check(await until(() => kept(A, "alpha"), 15e3), "alpha's gate keeps the list");
  check(await until(() => kept(B, "beta"), 20e3), "beta's gate takes it from alpha's page");
  check(await until(() => kept(C, "gamma"), 20e3), "and so does gamma's, the spoke");
  const spoke = `beta primary ${at3.beta}, alpha here, gamma spoke ${at3.gamma}`;
  check(machinesOn("alpha") === spoke, `agentbook-cli machines on alpha says gamma's page has only its own (${machinesOn("alpha")})`);
  check((await phoneHubs(A)) === `alpha here, beta primary ${at3.beta}` && (await phoneHubs(C)) === `alpha ${at3.alpha}, beta primary ${at3.beta}`, `and a phone on alpha hears only of beta, and on gamma, that gamma isn't one (${await phoneHubs(A)}; ${await phoneHubs(C)})`);
  check(await until(() => !!(/dropped 2 other machines' threads/.test(logOf("gamma"))), 20e3), "gamma's page drops the other two machines' threads");
  check(/vault: dropped 1 key your hubs sent/.test(logOf("gamma")), "and the Vault key the hubs sent it");
  check((await post(A, "/api/vault", { name: "AFTER_TOKEN", value: V1 })).status === 200 && (await until(() => keyOn(B, "AFTER_TOKEN"), 20e3)), "a key saved on alpha's page now reaches beta's");
  check(!/AFTER_TOKEN/.test(logOf("gamma")), "but not gamma's, a spoke");
  await post(A, "/api/me/presets", { save: { bird: "tern", agent: alphasOnA, model: "sonnet" } });
  check((await until(() => presetOn(B, "tern"), 20e3)) && !(await presetOn(C, "tern")), "and so a preset saved on alpha's page: on beta's, not gamma's");
  check(!(await threadOn(C, "alpha-1")) && !(await threadOn(C, "beta-1")) && !!(await threadOn(C, "gamma-1")), "so its feed has only gamma's own");
  check((await get(C, "/api/sessions/alpha-1")).status === 404, "and alpha's thread doesn't open there");
  check(!(await pageOn(C, plans.id)), "and it drops alpha's page too: every record of another machine's goes");
  check(!(await wsOn(C, "Alpha app")) && !!(await wsOn(B, "Alpha app")), "alpha's workspace too, which beta, a hub, keeps");
  check(!(await pageOn(C, art.id)) && !fs.existsSync(blobAt("gamma", js)), "and beta's artifact, with its files");
  const onSpoke = await hubsOf(C);
  check(onSpoke?.here === "spoke" && !onSpoke.can, `gamma's Machines says it's a spoke, and changes nothing (${JSON.stringify(onSpoke)})`);
  const fromSpoke = await post(C, "/api/mesh/hubs", { hubs: [id.alpha, id.beta, id.gamma] });
  check(fromSpoke.status === 409 && /spoke/.test(String(fromSpoke.error)), `nor does gamma's page make gamma a hub (${fromSpoke.status} ${fromSpoke.error})`);

  // ---------- after: hubs get everything, the spoke only its own ----------
  turn(env.alpha, "alpha-2", "970004", "on alpha, after");
  turn(env.gamma, "gamma-2", "970005", "on gamma, after");
  check(await until(() => threadOn(B, "alpha-2"), 20e3), "alpha's new thread reaches beta, a hub");
  check(await until(async () => (await threadOn(A, "gamma-2")) && (await threadOn(B, "gamma-2")), 20e3), "gamma's new thread reaches both hubs");
  check(await until(async () => (await stepsOn(A, "gamma-2")) > 0 && (await stepsOn(B, "gamma-2")) > 0, 20e3), "with its work, as it happens");
  await sleep(3000);
  check(!(await threadOn(C, "alpha-2")), "but alpha's new thread never reaches gamma's page");
  const gammaNotes = await post(C, "/api/pages", { title: "Gamma notes" });
  check(await until(async () => (await pageOn(A, gammaNotes.id)) && (await pageOn(B, gammaNotes.id)), 20e3), "a page made on gamma's page reaches both hubs");
  const rowsOnA = ((await page(A)).machines || []) as Json[];
  check((await pageOn(A, gammaNotes.id))?.machine === "gamma" && rowsOnA.find((m) => m.name === "gamma")?.spoke === true && !rowsOnA.find((m) => m.name === "beta")?.spoke, `alpha's page says it's gamma's, and that gamma is a spoke, whose agents write only its own pages (${JSON.stringify(rowsOnA.map((m) => [m.name, m.spoke]))})`);
  // A spoke's artifact goes to the hubs whole; what another machine's has in it, a hub's page doesn't give the spoke.
  const gammaHtml = "<!doctype html><title>Gamma's</title><p>On gamma</p>";
  const gammaArt = await post(C, "/api/pages/artifact", { title: "Gamma plan", files: filesOf({ "index.html": gammaHtml }) });
  check((await overIrohAs(loginOf("gamma"), loginOf("beta"), BYTES_PATH, { sha: sha("# Plan, changed on alpha") })).status === 404, "gamma, a spoke now, can't have a group's files by their hash either");
  check(await until(() => fs.existsSync(blobAt("alpha", gammaHtml)) && fs.existsSync(blobAt("beta", gammaHtml)), 20e3), `an artifact made on gamma's page reaches both hubs, with its files (${gammaArt.status} ${gammaArt.error || ""})`);
  const notGammas = await overIrohAs(loginOf("gamma"), loginOf("beta"), BYTES_PATH, { sha: sha(js) });
  check(notGammas.status === 404 && notGammas.lacks === true, `gamma can't have the files of beta's artifact by their hash (${notGammas.status} ${notGammas.error || ""})`);
  const gammas = await overIrohAs(loginOf("gamma"), loginOf("beta"), BYTES_PATH, { sha: sha(gammaHtml) });
  check(gammas.status === 200, `but may have its own's (${gammas.status} ${gammas.error || ""})`);
  // A doc changed on both hubs before either heard from the other: one doc, the same on both, with both changes
  // (plugin/shared/notes-hubs.ts).
  const docText = "We open on Tuesday.\n\nTwo hundred people are on the list.\n\nThen we wait.\n";
  const shared = await post(A, "/api/notes", { title: "Opening", text: docText });
  const docOn = async (p: typeof A) => (await get(p, `/api/notes/${shared.id}`)) as Json;
  check(await until(async () => (await docOn(B)).text === docText, 20e3), "a doc made on alpha's page is on beta's");
  const [docA, docB] = [await docOn(A), await docOn(B)];
  check(docA.base && docA.base === docB.base, `as the same version (${docA.base}, ${docB.base})`);
  await Promise.all([
    post(A, `/api/notes/${shared.id}/write`, { base: docA.base, text: docText.replace("Tuesday", "Friday").replace("we wait", "we rest") }),
    post(B, `/api/notes/${shared.id}/write`, { base: docB.base, text: docText.replace("Tuesday", "Monday").replace("Two hundred", "Three hundred") }),
    post(B, `/api/notes/${shared.id}/comments`, { quote: "list", text: "Which one?" }),
  ]);
  const bothHave = await until(async () => {
    const [x, y] = [await docOn(A), await docOn(B)];
    return /Three hundred[^]*we rest/.test(x.text) && x.text === y.text && x.base === y.base && x.suggestions?.length === 1 && x.comments?.length === y.comments?.length ? x : null;
  }, 20e3);
  check(bothHave, `changed on both at once, it has both changes, on both (${JSON.stringify([(await docOn(A)).text, (await docOn(B)).text])})`);
  const beside = bothHave?.suggestions?.[0];
  check(["Friday", "Monday"].includes(beside?.find) && ["Friday", "Monday"].includes(beside?.replace) && beside.find !== beside.replace && bothHave?.comments.some((c: Json) => c.msgs[0]?.text === "Which one?"), `and the word both changed has the other beside it (${JSON.stringify(beside)})`);
  const alphaLater = await post(A, "/api/pages", { title: "Alpha later" });
  check(await until(() => pageOn(B, alphaLater.id), 20e3), "one made on alpha's page after reaches beta");
  check(!(await pageOn(C, alphaLater.id)), "but never gamma");
  const gammaApp = await signedPost(A, "/api/workspaces", { folder: { machine: "gamma", path: project }, name: "Gamma app" });
  check(gammaApp.status === 200, `oscar adds gamma's folder as a workspace on alpha's page (${gammaApp.status} ${gammaApp.error || ""})`);
  check(await until(async () => (await wsOn(C, "Gamma app")) && (await wsOn(B, "Gamma app")), 20e3), "it's gamma's, by its folder: it reaches gamma's page, a spoke, and beta's");
  check(/stopped sending this machine's threads to gamma: it's a spoke/.test(logOf("alpha")) && /stopped sending this machine's threads to gamma: it's a spoke/.test(logOf("beta")), "alpha and beta stopped sending to gamma, and say why");
  // Oscar's profile goes to every page of theirs, a spoke's too (server/profile.ts): a picture set on beta's page shows
  // on alpha's and gamma's, and a name set on gamma's on the other two.
  const pic = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), crypto.randomBytes(13)]);
  const setPic = await call(B, "/api/me/avatar", { method: "POST", headers: { "content-type": "image/png" }, body: pic }).then(async (r) => ({ status: r.status, ...((await r.json().catch(() => ({}))) as Json) }));
  check(setPic.status === 200 && setPic.user?.avatar?.image, `oscar sets a picture on beta's page (${setPic.status} ${setPic.error || ""})`);
  const avatarOn = async (base: string) => (await get(base, "/api/people/oscar")).user?.avatar?.image || null;
  check(await until(async () => (await avatarOn(A)) === setPic.user?.avatar?.image && (await avatarOn(C)) === setPic.user?.avatar?.image, 20e3), "it's oscar's picture on alpha's page, and on gamma's, a spoke");
  const shown = Buffer.from(await (await call(C, "/api/people/oscar/avatar")).arrayBuffer());
  check(shown.equals(pic), "and gamma's page has its bytes to show");
  const named = await post(C, "/api/me", { display_name: "Oscar O." });
  check(named.status === 200, `oscar changes their name on gamma's page (${named.status} ${named.error || ""})`);
  const nameOn = async (base: string) => (await get(base, "/api/people/oscar")).user?.display_name;
  check(await until(async () => (await nameOn(A)) === "Oscar O." && (await nameOn(B)) === "Oscar O.", 20e3), "and alpha's and beta's pages say it too");
  // An agent's picture goes too (api/marks.ts): set on gamma's Claude on alpha's page, it shows on gamma's page (its
  // own machine's, a spoke) and beta's, each fetching its bytes from another page.
  const agentOn = async (base: string) => (await threadOn(base, "gamma-1"))?.agent;
  const gammaClaude = await agentOn(A);
  const face = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), crypto.randomBytes(13)]);
  const setFace = await call(A, `/api/agents/${gammaClaude}/avatar`, { method: "POST", headers: { "content-type": "image/png" }, body: face }).then((r) => r.status);
  check(setFace === 200, `oscar sets a picture for gamma's Claude on alpha's page (${setFace})`);
  const faceOn = async (base: string) => {
    const r = await call(base, `/api/agents/${await agentOn(base)}/avatar`).catch(() => null);
    return r?.ok ? Buffer.from(await r.arrayBuffer()).equals(face) : false;
  };
  check(await until(async () => (await faceOn(C)) && (await faceOn(B)), 20e3), "it's gamma's Claude's picture on gamma's page and beta's too");

  // ---------- what gamma can't do ----------
  // A list nobody signed, handed to beta's page over iroh by gamma (as a spoke's agents could, with its key).
  const unsigned = { envelope: hubsEnvelope([id.alpha, id.beta, id.gamma]) };
  const self = await overIrohAs(loginOf("gamma"), loginOf("beta"), HUBS_PATH, { list: unsigned });
  check(self.status === 200 && self.took === false, `gamma can't make itself a hub with a list nobody signed (${self.status} ${JSON.stringify(self)})`);
  check(await kept(B, "beta"), "beta keeps the list oscar signed");
  // The first list, signed, handed on again once a newer one is kept: no newer, so nothing.
  const older = { envelope: hubsEnvelope([id.alpha, id.beta, id.gamma], new Date(Date.parse(ask.sign.at) - 60e3).toISOString()), sig: signPayload(phone, hubsEnvelope([id.alpha, id.beta, id.gamma], new Date(Date.parse(ask.sign.at) - 60e3).toISOString()), onA) };
  const replay = await overIrohAs(loginOf("gamma"), loginOf("beta"), HUBS_PATH, { list: older });
  check(replay.status === 200 && replay.took === false && (await kept(B, "beta")), `nor with one oscar signed before the one beta keeps (${JSON.stringify(replay)})`);

  // ---------- gamma a hub again: its page fills in ----------
  const back = { hubs: [id.alpha, id.beta, id.gamma] };
  const ask2 = await post(A, "/api/mesh/hubs", back);
  const made2 = ask2.status === 428 ? await post(A, "/api/mesh/hubs", { ...back, signed: { envelope: ask2.sign, sig: signPayload(phone, ask2.sign, onA) } }) : ask2;
  check(made2.status === 200, `oscar makes gamma a hub again, signed on alpha's page (${made2.status} ${made2.error || ""})`);
  check(await until(async () => (await threadOn(C, "alpha-1")) && (await threadOn(C, "alpha-2")) && (await threadOn(C, "beta-1")), 40e3), "and gamma's page fills in with every machine's threads");
  check(await until(async () => (await stepsOn(C, "alpha-2")) > 0, 20e3), "with their work");
  check(await until(async () => (await pageOn(C, plans.id)) && (await pageOn(C, alphaLater.id)), 20e3), "and every machine's pages");
  check(await until(() => wsOn(C, "Alpha app"), 20e3), "and workspaces");
  const after = await hubsOf(C);
  check(after?.here === "hub" && after.can && after.machines.every((m: Json) => m.hub), `gamma's Machines says all three are hubs (${JSON.stringify(after?.machines?.map((m: Json) => m.hub))})`);

  // ---------- gamma deleted: its data stays on the hubs ----------
  const routineAsk = await post(A, "/api/routines", { name: "Gamma check", prompt: "Is gamma's build green?", thread: "gamma-1", schedule: "manual" });
  const routine = routineAsk.status === 428 ? await post(A, "/api/routines", { name: "Gamma check", prompt: "Is gamma's build green?", thread: "gamma-1", schedule: "manual", signed: { envelope: routineAsk.sign, sig: signPayload(phone, routineAsk.sign, onA) } }) : routineAsk;
  check(routine.status === 200 && routine.id, `a routine on alpha's page for gamma's thread (${routine.status} ${routine.error || ""})`);
  const routineOn = async (base: string) => ((await page(base)).routines || []).find((r: Json) => r.id === routine.id) || null;
  check(await until(() => routineOn(B), 20e3), "it's on beta's page too");
  // ---------- running a synced routine from another hub: prompts once on that hub and preserves both hubs' signatures ----------
  const siteB = { origin: `http://localhost:${B_PORT}`, rpId: "localhost" };
  const phoneB: Passkey = makePasskey(-7, "phone on beta");
  const optB = await post(B, "/api/passkeys/options", {});
  const cdjB = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: optB.challenge, origin: siteB.origin })).toString("base64url");
  check((await post(B, "/api/passkeys", { id: phoneB.record.id, alg: phoneB.record.alg, spki: phoneB.record.spki, name: phoneB.record.name, clientDataJSON: cdjB })).status === 200, "a passkey of oscar's on beta's page");
  const liveSignedOn = async (base: string) => (await get(base, `/api/routines/${encodeURIComponent(routine.id)}`)).versions?.find((v: Json) => v.live)?.ok?.signed;
  check((await liveSignedOn(A)) === true && (await liveSignedOn(B)) === false, "alpha shows the routine signed, while beta knows it still needs a signature on beta's page");
  const runAskB = await post(B, `/api/routines/${encodeURIComponent(routine.id)}/run`, {});
  check(runAskB.status === 428 && runAskB.sign?.kind === "routine.ok" && runAskB.keys?.includes(phoneB.record.id), `running the synced routine from beta fetches beta's passkeys on gamma and asks beta's passkey to sign its OK (${runAskB.status} ${runAskB.error || ""})`);
  const runSignedB = await post(B, `/api/routines/${encodeURIComponent(routine.id)}/run`, { signed: { envelope: runAskB.sign, sig: signPayload(phoneB, runAskB.sign, siteB) } });
  check(runSignedB.status === 200, `signed on beta, it runs immediately (${runSignedB.status} ${runSignedB.error || ""})`);
  const okRunsOn = async (base: string) => ((await get(base, `/api/routines/${encodeURIComponent(routine.id)}`)).runs || []).filter((r: Json) => r.ok === true).length;
  check(await until(async () => (await okRunsOn(B)) >= 1, 20e3), "and gamma accepts the run from beta without signature refusal");
  check((await liveSignedOn(B)) === true, "beta now shows the routine signed");
  const runAgainB = await post(B, `/api/routines/${encodeURIComponent(routine.id)}/run`, {});
  check(runAgainB.status === 200, `a second Run now on beta runs without asking for the passkey again (${runAgainB.status} ${runAgainB.error || ""})`);
  check(await until(async () => (await okRunsOn(B)) >= 2, 20e3), "and gamma accepts the second run from beta");
  const runFromA = await post(A, `/api/routines/${encodeURIComponent(routine.id)}/run`, {});
  check(runFromA.status === 200, `running from alpha still works without re-signing (${runFromA.status} ${runFromA.error || ""})`);
  check(await until(async () => (await okRunsOn(A)) >= 3 && (await okRunsOn(B)) >= 3, 20e3), "and gamma accepts the run from alpha too, syncing to both hubs");
  check((await liveSignedOn(B)) === true && (await liveSignedOn(A)) === true, "syncing alpha's run back to beta preserves both hubs' signatures");
  const clock = (await routineOn(B)).historyOn;
  const history = `/api/flow-runs?routine=${encodeURIComponent(routine.id)}`;
  const peer = await get(B, history + `&source=${encodeURIComponent(clock)}`);
  check(!!clock && peer.status === 200 && peer.runs.some((r: Json) => r.routine === routine.id && r.post === "gamma-1"),
    `beta reads the schedule owner's history with beta's thread ids (${clock} ${peer.status} ${peer.error || ""})`);
  const missingFlow = JSON.stringify([id.gamma, "old"]);
  const partial = await overIrohAs(loginOf("beta"), loginOf(clock), "/api/cli/mesh/flow-runs", {
    flows: [JSON.stringify([id.gamma, routine.id]), missingFlow], before: "",
  });
  check(partial.status === 200 && partial.runs?.length >= 3 && partial.missing?.length === 1 && partial.missing[0] === missingFlow,
    `an expired peer reference leaves the other history readable (${partial.status}, ${JSON.stringify(partial.missing)})`);
  check((await get(B, history + "&source=unlinked")).status === 404 && (await post(B, "/api/cli/mesh/flow-runs", {})).status === 403,
    "a browser cannot pick an unrelated source or read the machine endpoint");
  const rowOf = async (name: string) => ((await get(A, "/api/devices")).devices || []).find((d: Json) => d.name === name) || null;
  check(await until(async () => (await rowOf("gamma"))?.sent && Object.values((await rowOf("gamma")).sent).every((x: Json) => x.behind === 0), 20e3), `alpha's Machines says each hub has all of gamma (${JSON.stringify((await rowOf("gamma"))?.sent)})`);
  const gone = await post(A, "/api/mesh/gamma/unlink", {});
  check(gone.status === 200 && gone.unlinked === "gamma", `oscar unlinks gamma while it's on: it had sent everything, so it goes at once (${gone.status} ${gone.error || ""})`);
  for (const [name, base] of [["alpha", A], ["beta", B]] as const) {
    check(await until(async () => (await stepsOn(base, "gamma-1")) > 0 && (await stepsOn(base, "gamma-2")) > 0, 20e3), `${name}'s page still opens gamma's threads, with their work`);
  }
  check(await until(async () => (await routineOn(A))?.on === false && (await routineOn(B))?.on === false, 20e3), `and gamma's routine is off on both, kept (${JSON.stringify(await routineOn(A))})`);
  check((await opens(A, gammaArt.id)).includes("On gamma"), "and gamma's artifact still opens on alpha's page");

  // ---------- beta off: what alpha's page has opens, and what it lacks says why ----------
  procs[1].kill();
  await until(async () => !(await fetch(B + "/api/health").catch(() => null)), 15e3);
  check((await opens(A, art.id)).includes("<p>Second</p>"), "with beta off, its artifact opens on alpha's page");
  fs.rmSync(blobAt("alpha", html2));
  const whyNot = await get(A, `/api/pages/${art.id}/artifact`);
  check(whyNot.status === 503 && whyNot.error === "Couldn't open Access plan: beta is offline.", `and one whose files never came says so (${whyNot.status} ${whyNot.error})`);
  fs.rmSync(blobAt("alpha", "part 1"));
  const noFile = await fileOn(A, "part-1.txt");
  check(noFile === "503 Couldn't open part-1.txt: beta is offline.", `and so does a file in a group (${noFile})`);
} finally {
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
