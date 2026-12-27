#!/usr/bin/env node
// An MCP server on Connectors, across your machines (docs/connectors.md, design/hubs-and-spokes.md): alpha and beta are
// hubs and gamma a spoke, each one process with its own page and data, linked over iroh as test/hubs.ts links them. A
// server signed in to on alpha is on beta too, with its sign-in, and beta's agents use it from there. One hub renews a
// sign-in that ran out: the other asks that one, so a refresh token is never used twice (its server would cancel the whole
// sign-in). What's switched on one hub is on the other, and each page's log has both hubs' calls. Gamma keeps no
// sign-in: its agents have the server once it's ticked, through a hub, and Ask first is answered on any page. One that's a
// program (Browser MCP) runs on the machine whose agent calls it, gamma too. One its
// server signed out is signed out on both, and one removed is gone from both. A hub that's off holds nothing up.
// Run: node test/mcp-hubs.ts

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cliKey, freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { fakeRelay } from "./fake-relay.ts";
import { startRemoteMcp } from "./fake-mcp-remote.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import { sql } from "./harness-sql.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import type { MachineLogin } from "../plugin/shared/machine-login.ts";

const ROOT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "plugin");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-mcp-hubs-")));
const NAMES = ["alpha", "beta", "gamma"] as const;
type Name = (typeof NAMES)[number];
const PORTS: Record<Name, number> = { alpha: await freePort(6780, 40), beta: await freePort(6825, 40), gamma: await freePort(6870, 40) };
const at = (n: Name) => `http://127.0.0.1:${PORTS[n]}`;
const project = path.join(BASE, "dev", "app");
fs.mkdirSync(project, { recursive: true });

const mail = await startRemoteMcp({ signin: "doc", title: "Mailroom", tools: [
  { name: "search_threads", description: "Finds mail.", readOnly: true, run: (_a, who) => `mail of ${who}`, _meta: { ui: { resourceUri: "ui://mail/threads" } } },
  { name: "send_message", description: "Sends mail." }, { name: "create_draft", description: "Writes a draft." },
], resource: (uri) => ({ uri, mimeType: "text/html;profile=mcp-app", text: "<p>Mailroom</p>" }) });
// (With no relay to come back through that knows of MCP sign-ins, a page on this machine is an address of its own.)
mail.at.signin = "reg";
const wiki = await startRemoteMcp({ signin: "none", title: "Wiki", tools: [{ name: "read_page", description: "Reads a page.", readOnly: true }] });
const relay = await fakeRelay();
relay.person = { sub: "google:777", acct: crypto.randomUUID(), email: "oscar@example.com", name: "Oscar" };
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, AGENTBOOK_MCP_HOSTS: `${mail.host},${wiki.host}`, AGENTBOOK_CONNECTOR_TICK_MS: "200", AGENTBOOK_CONNECTOR_LEASE_SEC: "20", AGENTBOOK_CONNECTOR_LEASE_RENEW_SEC: "1", AGENTBOOK_CONNECTOR_LEASE_WAIT_SEC: "2", AGENTBOOK_LINK_RETRY_MS: "1000", AGENTBOOK_PEER_REFUSED_MS: "1000", HOME: path.join(BASE, "person"), CLAUDE_CONFIG_DIR: path.join(BASE, "person", ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: path.join(BASE, "iroh"), AGENTBOOK_PRIMARY_WAIT_SEC: "2", AGENTBOOK_PRIMARY_LEASE_SEC: "8", AGENTBOOK_PRIMARY_RENEW_SEC: "1", AGENTBOOK_PRIMARY_STAGGER_SEC: "2", AGENTBOOK_PRIMARY_BACK_SEC: "3", AGENTBOOK_PRIMARY_TICK_MS: "200" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];
const home = (n: Name) => path.join(BASE, n);
const envOf = (n: Name): NodeJS.ProcessEnv => {
  fs.mkdirSync(path.join(home(n), "cli"), { recursive: true });
  fs.mkdirSync(path.join(home(n), "browser"), { recursive: true });
  fs.writeFileSync(path.join(home(n), "cli", "gate.json"), JSON.stringify({ folders: [BASE], starts_per_hour: 1000 }));
  return { ...common, AGENTBOOK_PORT: String(PORTS[n]), AGENTBOOK_HOME: home(n), AGENTBOOK_MACHINE: n, AGENTBOOK_CLONE_DIR: path.join(home(n), "clones"), AGENTBOOK_URL: `http://localhost:${PORTS[n]}`, AGENTBOOK_BROWSERMCP_MCP: path.join(ROOT, "..", "test", "fake-mcp-program.ts"), BROWSER_MCP_HOME: path.join(home(n), "browser") };
};
const env = { alpha: envOf("alpha"), beta: envOf("beta"), gamma: envOf("gamma") };
const idOf = (n: Name): string => (JSON.parse(fs.readFileSync(path.join(home(n), "machine.json"), "utf8")) as MachineLogin).machine;
const logIn = (e: NodeJS.ProcessEnv): Promise<{ status: number | null; out: string }> =>
  new Promise((resolve) => {
    const child = spawnTied(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "login", "--no-open", "--no-start"], { env: e, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let answered = false;
    const take = (b: Buffer) => {
      out += b;
      const code = /\b([B-Z]{4}-[B-Z]{4})\b/.exec(out)?.[1];
      if (!code || answered) return;
      answered = true;
      setTimeout(() => relay.approve(code, relay.person.acct), 50);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("exit", (status) => resolve({ status, out }));
  });

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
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
const jar: Partial<Record<Name, string>> = {};
const call = (n: Name, p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(at(n) + p, { ...opts, headers: { ...(jar[n] ? { cookie: jar[n] } : {}), ...(opts.headers || {}) }, signal: AbortSignal.timeout(60e3) });
const get = async (n: Name, p: string): Promise<Json> => {
  const r = await call(n, p).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const post = async (n: Name, p: string, body: unknown): Promise<Json> => {
  const r = await call(n, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
// A thread on a machine, and what its agent hears from ab_mcp there.
const asAgent = (n: Name, p: string, body: unknown): Promise<Json> => fetch(at(n) + p, { method: "POST", headers: { "content-type": "application/json", ...cliKey(home(n)) }, body: JSON.stringify(body), signal: AbortSignal.timeout(60e3) }).then((r) => r.json() as Promise<Json>);
const mcp = async (n: Name, args: Json): Promise<{ text: string; error: boolean }> => {
  const r = await asAgent(n, `/api/mcp?proc=box-${n}`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_mcp", arguments: args } });
  return { text: (r.result?.content || []).map((c: Json) => c.text || "").join("\n") || r.error || JSON.stringify(r), error: !!r.result?.isError };
};
const search = (n: Name) => mcp(n, { action: "call", server: "mailroom", tool: "search_threads", args: { query: n } });
const question = (n: Name, tool: string): Promise<Json> => until(async () => ((await stateOf((p) => get(n, p))).questions || []).find((q: Json) => q.mcp?.tool === tool && !q.answered));
const has = (n: Name, text: string) => !!spawnSync("grep", ["-rlF", text, home(n)], { encoding: "utf8" }).stdout.trim();
const mcps = async (n: Name): Promise<Json[]> => (await get(n, "/api/connectors")).mcps || [];
const panel = async (n: Name, id: string): Promise<Json> => (await get(n, `/api/connect/${id}`)).server;
const refreshes = () => mail.oauth.seen.filter((x) => x.grant_type === "refresh_token").length;

for (const n of NAMES) {
  const r = await logIn(env[n]);
  if (r.status !== 0) throw new Error(`agentbook login on ${n}: ${r.out}`);
}
const procs: ReturnType<typeof spawnAgentbook>[] = [];
try {
  for (const n of NAMES) {
    const out = fs.openSync(path.join(BASE, `${n}.log`), "a");
    procs.push(spawnAgentbook({ env: env[n], stdio: ["ignore", out, out] }));
  }
  for (const n of NAMES) await until(async () => (await fetch(at(n) + "/api/health").catch(() => null))?.ok);
  for (const n of NAMES) jar[n] = ((await fetch(at(n) + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) })).headers.get("set-cookie") || "").split(";")[0];
  const sends = (from: Name, to: Name) => (sql(path.join(home(from), "storage.db")).prepare("select name, key from peers").all() as { name: string; key: string | null }[]).some((r) => r.name === to && r.key);
  check(await until(() => NAMES.every((a) => NAMES.every((b) => a === b || sends(a, b))), 40e3), "alpha, beta and gamma run, linked to each other");

  // ---------- alpha and beta hubs, alpha the primary, gamma a spoke ----------
  const id = { alpha: idOf("alpha"), beta: idOf("beta"), gamma: idOf("gamma") };
  const onA = { origin: `http://localhost:${PORTS.alpha}`, rpId: "localhost" };
  const phone = makePasskey(-7, "phone on alpha");
  const o = await post("alpha", "/api/passkeys/options", {});
  await post("alpha", "/api/passkeys", { id: phone.record.id, alg: phone.record.alg, spki: phone.record.spki, name: phone.record.name, clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: onA.origin })).toString("base64url") });
  const list = { hubs: [id.alpha, id.beta], primary: id.alpha };
  const ask = await post("alpha", "/api/mesh/hubs", list);
  const made = await post("alpha", "/api/mesh/hubs", { ...list, signed: { envelope: ask.sign, sig: signPayload(phone, ask.sign, onA) } });
  // A call its machine asks oscar to sign first (428), signed with the phone.
  const signed = async (n: Name, p: string, body: Json) => ((r) => (r.status === 428 && r.sign ? post(n, p, { ...body, signed: { envelope: r.sign, sig: signPayload(phone, r.sign, onA) } }) : r))(await post(n, p, body));
  const primaryOn = async (n: Name) => (await get(n, "/api/people/oscar")).hubs?.primary;
  check(made.status === 200 && (await until(async () => (await primaryOn("alpha"))?.acting === id.alpha && (await primaryOn("beta"))?.acting === id.alpha, 40e3)), "alpha and beta are hubs, alpha acting as primary", [made.status, made.error]);
  for (const n of NAMES) await asAgent(n, "/api/hello", { proc: `box-${n}`, label: `wren-${n}`, agent: "Claude", session_id: `sess-${n}`, cwd: project, root: project });

  // ---------- signed in to on alpha, used on beta ----------
  const started = await post("alpha", "/api/connect", { url: mail.mcp });
  const back = (await fetch(started.url, { redirect: "manual" })).headers.get("location");
  await fetch(back, { redirect: "manual", headers: { cookie: jar.alpha } });
  check((await get("alpha", "/api/connect/note")).note === "Mailroom connected as maria@acme.com.", "oscar signs in to a server on alpha's page", started);
  const sid = (await mcps("alpha"))[0]?.id;
  const onBeta = await until(async () => (await mcps("beta")).find((c) => c.id === sid));
  check(onBeta?.account === "maria@acme.com" && !onBeta.signed_out, "beta's page has it, signed in", onBeta);
  const first = await search("alpha");
  const second = await search("beta");
  check(first.text.includes("mail of maria@acme.com") && second.text.includes("mail of maria@acme.com"), "agents on both use it", [first.text, second.text]);

  // ---------- one hub renews it ----------
  await sleep(300);
  mail.expire();
  const was = refreshes();
  const [a, b] = await Promise.all([search("beta"), search("alpha")]);
  check(!a.error && !b.error && refreshes() === was + 1, `run out, both hubs' calls go on, and one of them renewed it, once (${refreshes() - was})`, [a.text, b.text]);
  mail.expire();
  const c = await search("beta");
  check(!c.error && refreshes() === was + 2, "found run out on beta, alpha is asked to renew it", c.text);
  check(!(await search("alpha")).error && refreshes() === was + 2, "and alpha has the new one");

  // ---------- set on one, set on the other ----------
  await post("beta", `/api/connect/${sid}`, { tool: "create_draft", to: "on" });
  check(await until(async () => (await panel("alpha", sid)).tools.find((t: Json) => t.name === "create_draft")?.switch === "on"), "a tool switched on on beta's page is on on alpha's");
  const log = await get("alpha", `/api/connect/${sid}/log`);
  check(log.calls?.length >= 5 && log.today >= 5 && log.calls.every((x: Json) => x.tool === "search_threads" && x.how === "ok"), "alpha's log has both hubs' calls", log.calls?.length);

  // ---------- gamma, a spoke ----------
  const none = await mcp("gamma", { action: "list" });
  const refused = await search("gamma");
  check(!(await mcps("gamma")).length && /^No MCP servers are on for you/.test(none.text) && refused.error && /isn't on for this machine/.test(refused.text), "gamma has none of it, and its agents are told it isn't on there", [none.text, refused.text]);
  const g = (await panel("alpha", sid)).machines.find((m: Json) => m.name === "gamma");
  check(g?.hub === false && g.on === false, "alpha's page has gamma's switch off", g);
  await post("alpha", `/api/connect/${sid}`, { machine: g.id, on: true });
  const through = await until(async () => ((r) => (r.error ? null : r))(await search("gamma")));
  check(through?.text.includes("mail of maria@acme.com") && /Mailroom \(maria@acme\.com\)/.test((await mcp("gamma", { action: "list" })).text), "ticked, gamma's agents list and use it, through a hub", through?.text);
  const tokens = [...mail.oauth.access.keys(), ...mail.oauth.refresh.keys(), ...mail.oauth.used.keys()];
  check(!(await mcps("gamma")).length && !tokens.some((t) => has("gamma", t)), "with no sign-in on gamma");
  const asked = await mcp("gamma", { action: "call", server: "mailroom", tool: "send_message", args: { to: "kim@acme.com" } });
  const qid = /\(question ([\w-]+)\)/.exec(asked.text)?.[1];
  const there = await question("gamma", "send_message");
  const always = await post("gamma", `/api/questions/${there.id}/answer`, { value: "Always allow" });
  check(!!qid && always.status === 409 && /on your hub's page/.test(always.error), "a change asks on gamma's page, which can't switch a tool on for every machine", [asked.text, always]);
  const here = await question("alpha", "send_message");
  const allowed = await signed("alpha", `/api/questions/${here.id}/answer`, { value: "Allow" });
  check(allowed.status === 200, "a hub's page answers for it, signed with oscar's passkey when gamma asks for that", allowed);
  const sent = await until(async () => ((r) => (/isn't answered yet/.test(r.text) ? null : r))(await mcp("gamma", { action: "call", server: "mailroom", tool: "send_message", args: { to: "kim@acme.com" }, approved: qid })));
  check(!sent?.error && sent.text.includes("send_message did it for maria@acme.com"), "and gamma's agent makes the call", sent?.text);

  // A view opened from alpha for the thread on gamma travels back through the owner
  // command on gamma and uses the same hub connection as the original call.
  const base = "/api/sessions/" + here.post;
  const step = await until(async () => (await get("alpha", base + "/steps")).steps?.find((s: Json) => s.mcpApp)?.id);
  const open = await signed("alpha", base + "/mcp-app", { step });
  check(open.view?.input.query === "gamma" && open.view.uri === "ui://mail/threads" && !tokens.some((t) => has("gamma", t)), "gamma's card opens with the original input and the sign-in stays on the hub", open.error);
  const detail = await signed("alpha", base + "/mcp-app", { step, call: { name: "search_threads", arguments: { query: "from card" } } });
  check(detail.result?.content[0].text.includes("mail of maria@acme.com") && mail.calls.at(-1).args.query === "from card", "a confirmed card call uses the hub from the spoke", detail.error);

  // ---------- a program, on each machine its own ----------
  const lid = (await post("alpha", "/api/connect", { server: "browsermcp" })).connector.id;
  await post("alpha", `/api/connect/${lid}`, { tool: "browser", to: "on" });
  const browse = (n: Name) => mcp(n, { action: "call", server: "browser mcp", tool: "browser", args: { commands: `on ${n}` } });
  const ranOn = (n: Name) => (fs.existsSync(path.join(home(n), "browser", "seen.jsonl")) ? fs.readFileSync(path.join(home(n), "browser", "seen.jsonl"), "utf8") : "").split("\n").filter((l) => l.includes('"call"')).map((l) => JSON.parse(l).call).join();
  await until(async () => (await panel("beta", lid))?.tools?.[0]?.switch === "on");
  const inBeta = await browse("beta");
  check(!inBeta.error && ranOn("beta") === "on beta" && !ranOn("alpha"), "Browser MCP, added on alpha, runs on beta for beta's agents", inBeta.text);
  check((await browse("gamma")).error && !ranOn("gamma"), "not on gamma until it's ticked");
  await post("alpha", `/api/connect/${lid}`, { machine: g.id, on: true });
  const inGamma = await until(async () => ((r) => (r.error ? null : r))(await browse("gamma")));
  check(!!inGamma && ranOn("gamma") === "on gamma" && !ranOn("alpha"), "then on gamma itself, not on the hub it asks", inGamma?.text);
  const both = await until(async () => ((l) => (l.length >= 2 && l.every((x: Json) => x.how === "ok") ? l : null))(((await get("alpha", `/api/connect/${lid}/log`)).calls || []).filter((x: Json) => x.how !== "off")));
  check(both?.length === 2, "and alpha's log has how both ended", (await get("alpha", `/api/connect/${lid}/log`)).calls);
  await post("alpha", `/api/connectors/${lid}/delete`, {});

  // ---------- signed out, and removed ----------
  mail.signOut();
  const ended = await search("beta");
  check(ended.error && /signed agentbook out/.test(ended.text) && (await until(async () => (await mcps("alpha")).find((x) => x.id === sid)?.signed_out)), "one its server signed out is signed out on both hubs", ended.text);
  const again = await post("beta", "/api/connect", { id: sid });
  const home2 = (await fetch(again.url, { redirect: "manual" })).headers.get("location");
  await fetch(home2, { redirect: "manual", headers: { cookie: jar.beta } });
  check(await until(async () => !(await search("alpha")).error), "signed in to again on beta, alpha's agents use it");
  await post("beta", `/api/connectors/${sid}/delete`, {});
  check(await until(async () => !(await mcps("alpha")).length), "removed on beta's page, it's gone from alpha's");
  check(/^No MCP servers/.test((await mcp("alpha", { action: "list" })).text), "and from its agents");

  // ---------- a hub that's off ----------
  const wid = (await post("alpha", "/api/connect", { url: wiki.mcp })).connector.id;
  await mcp("alpha", { action: "call", server: "wiki", tool: "read_page" });
  check(await until(async () => (await mcps("beta")).some((x) => x.id === wid)), "one that wants no sign-in goes to beta too");
  procs[NAMES.indexOf("beta")].kill("SIGTERM");
  const off = await until(async () => ((await stateOf((p) => get("alpha", p))).machines || []).find((m: Json) => m.name === "beta")?.online === false, 30e3);
  const began = Date.now();
  const alone = await get("alpha", `/api/connect/${wid}/log`);
  const took = Date.now() - began;
  check(off && alone.calls?.length === 1 && took < 2500, `with beta off, alpha's log doesn't wait for it (${took} ms)`, alone);
} finally {
  for (const p of procs) p.kill("SIGTERM");
  await sleep(500);
  mail.close();
  wiki.close();
  await relay.close?.();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
