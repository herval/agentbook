#!/usr/bin/env node
// Which cloud a machine runs in, and deleting its VM as it's unlinked: a machine that joined by hand says whose VM it
// is (plugin/shared/where.ts), one whose agentbook-cli is too old to say goes by its home folder, and its owner's page
// deletes the VM picked for it (POST /api/machines/<name>/cloud/delete), once a connector of theirs reaches it. Never
// one another machine of theirs runs in, nor the one the page itself runs on. Against a stand-in exe.dev. A machine
// linked through the relay is test/mesh.ts's, and the page's dialog test/unlink-vm-ui.ts's.
// Run: node test/unlink-vm.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { whereHere } from "../plugin/shared/where.ts";
import { cloudByHome } from "../plugin/shared/clouds.ts";
import { startExe } from "./fake-exe.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10000): Promise<T> => {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    const v = await fn();
    if (v || Date.now() > end) return v;
  }
};

// ---------- what a machine can tell of itself ----------
const here = (x: Parameters<typeof whereHere>[0]) => JSON.stringify(whereHere({ env: {}, platform: "linux", home: "/home/oscar", hostname: "box", sprite: () => false, exists: () => false, ...x }));
check(here({}) === "null" && here({ platform: "darwin", home: "/Users/oscar" }) === "null", "a Linux box or a Mac of your own is in no cloud");
check(here({ env: { AGENTBOOK_VM: "exe/ab-1" } }) === '{"kind":"exe","sandbox":"ab-1"}' && here({ env: { AGENTBOOK_VM: "nope/ab-1" } }) === "null", "one agentbook made says the VM it was told it is");
check(here({ sprite: () => true, home: "/home/sprite" }) === '{"kind":"sprites"}', "one with Sprites' own command is a Fly.io Sprite");
check(here({ home: "/home/exedev", hostname: "ab-2" }) === '{"kind":"exe","sandbox":"ab-2"}' && here({ hostname: "ab-3.exe.xyz" }) === '{"kind":"exe","sandbox":"ab-3"}', "an exe.dev VM is called what its host is");
check(here({ env: { BOAT_ID: "bx_5shgkzgn" } }) === '{"kind":"boat","sandbox":"bx_5shgkzgn"}', "a boat sandbox knows its id");
const key = (p: string) => p.endsWith("/.config/ascii/boat/config.json");
check(here({ home: "/home/user", exists: key }) === '{"kind":"boat"}' && here({ exists: key }) === "null" && here({ home: "/home/user" }) === "null", "or is known by its user and the key boat leaves there, which a box with boat's command isn't");
check(cloudByHome("/home/sprite") === "sprites" && cloudByHome("/home/exedev/") === "exe" && cloudByHome("/home/user") === null && cloudByHome("/Users/oscar") === null, "an older one goes by its home folder, where that's a provider's alone");

// agentbook-server as its own process may read only its code and data (bin/agentbook-server): looking for the rest
// mustn't throw there, or no machine could be deleted from a page on Linux. The launcher looks, and tells it.
const WHERE = fileURLToPath(new URL("../plugin/shared/where.ts", import.meta.url));
const kept = spawnSync(process.execPath, ["--permission", `--allow-fs-read=${path.dirname(WHERE)}/*`, "--input-type=module", "-e", `import { whereHere } from ${JSON.stringify(pathToFileURL(WHERE).href)}; console.log(JSON.stringify([whereHere({ platform: "linux", env: {}, home: "/home/user", hostname: "box" }), whereHere({ platform: "linux", env: { AGENTBOOK_VM: "sprites" } })]));`], { encoding: "utf8" });
check(kept.stdout.trim() === '[null,{"kind":"sprites"}]', `kept from looking, it says what it was told, and doesn't fail (${kept.stdout.trim() || kept.stderr.split("\n").find((l) => /rror/.test(l))})`);
const saysVm = (env: NodeJS.ProcessEnv) => spawnSync(process.execPath, [WHERE], { encoding: "utf8", env: { ...process.env, AGENTBOOK_VM: "", ...env } }).stdout.trim();
check(saysVm({ AGENTBOOK_VM: "exe/ab-1" }) === "exe/ab-1" && saysVm({ AGENTBOOK_VM: "boat" }) === "boat", "and run by the launcher, it says it as AGENTBOOK_VM has it");

// ---------- a page with machines of oscar's that joined by hand ----------
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-unlink-vm-"));
const HUB_PORT = testPort(7150);
const HUB = `http://127.0.0.1:${HUB_PORT}`;
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_TERMINAL: "0", AGENTBOOK_RUNTIME_MS: "300", CLAUDE_CONFIG_DIR: path.join(BASE, "claude"), AGENTBOOK_DSH: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_CLONE_DIR: path.join(BASE, "dev") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_VM", "CLAUDE_JOB_DIR"]) delete common[k];
const exe = await startExe({ vms: ["web", "ab-2", "spare"].map((vm_name) => ({ vm_name, status: "running" })) });
let COOKIE = "";
const call = async (method: string, p: string, body?: unknown): Promise<Json> => {
  const r = await fetch(HUB + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(COOKIE ? { cookie: COOKIE } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const get = (p: string) => call("GET", p);
const post = (p: string, body: unknown = {}) => call("POST", p, body);
const machine = async (name: string) => (await stateOf(get)).machines?.find((m) => m.name === name);
const rms = () => exe.calls.filter((c) => c.command.startsWith("rm ")).map((c) => c.command).join();

const hub = spawnAgentbook({ env: { ...common, AGENTBOOK_PORT: String(HUB_PORT), AGENTBOOK_HOME: path.join(BASE, "hub"), AGENTBOOK_MACHINE: "hub", AGENTBOOK_VM: "exe/spare", AGENTBOOK_EXE_API_URL: exe.url }, stdio: ["ignore", "ignore", process.env.DEBUG ? "inherit" : "ignore"] });
const boxes: ReturnType<typeof spawnAgentbook>[] = [];
async function join(name: string, at: number, vm: string) {
  const asked = await post("/api/devices/start", { name });
  await post("/api/devices/approve", { code: asked.code });
  const token = (await get(`/api/devices/poll?poll=${encodeURIComponent(asked.poll)}`)).token;
  const port = HUB_PORT + at;
  boxes.push(spawnAgentbook({ env: { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: path.join(BASE, name), AGENTBOOK_MACHINE: name, AGENTBOOK_URL: `http://127.0.0.1:${port}`, AGENTBOOK_HUB: HUB, AGENTBOOK_HUB_TOKEN: token, ...(vm ? { AGENTBOOK_VM: vm } : {}) }, stdio: "ignore" }));
  return until(async () => (await machine(name))?.online, 15000);
}
try {
  check(await until(async () => (await fetch(HUB + "/api/health").catch(() => null))?.ok), "a server starts");
  const setup = await fetch(HUB + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  check((await join("web", 100, "exe/web")) && (await join("api", 200, "exe")) && (await join("tower", 300, "")), "three machines of oscar's join by hand: two in exe.dev VMs, one in no cloud");

  const web = await until(async () => ((await machine("web"))?.runs_on ? machine("web") : null));
  check(web?.runs_on?.kind === "exe" && web.runs_on.sandbox === "web" && !web.cloud, `web's card says it's on exe.dev (${JSON.stringify(web?.runs_on)})`);
  check((await get("/api/machines/api")).runs_on?.kind === "exe" && !(await get("/api/machines/api")).runs_on.sandbox, "api's too, with nothing of which VM");
  check((await machine("tower")) && !(await machine("tower")).runs_on, "tower's says nothing of a cloud");

  // ---------- no connector, then one ----------
  const early = await post("/api/machines/web/cloud/delete", { connector: "exe", sandbox: "web" });
  check(early.status === 409 && /Connect exe\.dev first/.test(early.error || ""), `with no exe.dev account connected, no VM is deleted (${early.error})`);
  const cid = (await post("/api/connectors", { kind: "exe", api_key: exe.token })).connector?.id;
  const list = (await get(`/api/machines/api/cloud/sandboxes?connector=${cid}`)).sandboxes || [];
  check(list.find((s: Json) => s.id === "web")?.machine === "web" && list.find((s: Json) => s.id === "ab-2")?.machine === null, `connected, its VMs are listed for api, with the machine that's in one already (${JSON.stringify(list.map((s: Json) => [s.id, s.machine]))})`);

  // ---------- what's never deleted ----------
  const taken = await post("/api/machines/api/cloud/delete", { connector: cid, sandbox: "web" });
  check(taken.status === 409 && /web runs in web too/.test(taken.error || ""), `not a VM another machine of yours runs in (${taken.error})`);
  const own = await post("/api/machines/hub/cloud/delete", { connector: cid, sandbox: "spare" });
  check(own.status === 409 && /This page runs in spare/.test(own.error || ""), `nor the one this page runs on (${own.error})`);
  const ownAsOther = await post("/api/machines/api/cloud/delete", { connector: cid, sandbox: "spare" });
  check(ownAsOther.status === 409 && exe.vms.has("spare"), `not even picked for another machine (${ownAsOther.error})`);
  const none = await post("/api/machines/tower/cloud/delete", { connector: cid, sandbox: "ab-2" });
  check(none.status === 409 && /can't tell which VM/.test(none.error || ""), `nor one for a machine that's in no cloud (${none.error})`);
  const missing = await post("/api/machines/api/cloud/delete", { connector: cid, sandbox: "ab-9" });
  check(missing.status === 404 && /no VM called ab-9/.test(missing.error || ""), `nor one exe.dev hasn't got (${missing.error})`);
  const unsaid = await post("/api/machines/api/cloud/delete", {});
  check(unsaid.status === 400, `nor any when none is picked (${unsaid.error})`);
  exe.set({ cmds: ["whoami", "ls"] });
  const refused = await post("/api/machines/api/cloud/delete", { connector: cid, sandbox: "ab-2" });
  check(refused.status === 502 && /needs rm in its --cmds/.test(refused.error || "") && (await machine("api"))?.online, `one exe.dev won't delete stays, and so does its machine (${refused.error})`);
  exe.set({ cmds: null });
  check(exe.vms.size === 3 && !(await get("/api/machines/web")).error, "so every VM and machine is still there");

  // ---------- deleted ----------
  const del = await post("/api/machines/api/cloud/delete", { connector: cid, sandbox: "ab-2" });
  check(del.status === 200 && rms().endsWith("rm ab-2") && !exe.vms.has("ab-2") && exe.vms.has("web") && exe.vms.has("spare"), `api goes with the VM picked for it, and only that one (${del.error || rms()})`);
  check(await until(async () => !(await machine("api"))), "and api is off the machines");

  // One you linked to its VM by hand: the link says which, whatever is asked for.
  await post("/api/machines/web/cloud", { connector: cid, sandbox: "web" });
  const linked = await post("/api/machines/web/cloud/delete", { connector: cid, sandbox: "spare" });
  check(linked.status === 200 && !exe.vms.has("web") && exe.vms.has("spare"), `one you linked to a VM goes with that VM, not another that's named (${linked.error || rms()})`);
} catch (e) {
  console.log(`FAIL  ${e.stack || e.message}`);
  failures++;
} finally {
  for (const b of boxes) b.kill();
  hub.kill();
  await exe.close();
  await sleep(300);
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed.");
process.exit(failures ? 1 : 0);
