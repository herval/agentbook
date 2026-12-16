#!/usr/bin/env node
// Machines on Fly.io Sprites (server/integrations/connectors/sprites.ts, design/sprites-machines.md): its owner connects
// their Fly.io account with a token, and Make a machine makes a Sprite whose spend limit is set before it ever runs,
// and starts the same setup script on it as on exe.dev. Its page shows the code to say yes to; Wake starts one that
// sleeps, and one its limit stopped says so; its cost and limit show, and the limit moves; Delete deletes the Sprite.
// Against a stand-in (test/fake-sprites.ts): no script runs, and the machine never comes on. And how a Sprite holds
// itself awake (plugin/cli/hold.ts), on a clock of the test's.
// Run: node test/sprites-machines.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startSprites } from "./fake-sprites.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { createHold } from "../plugin/cli/hold.ts";

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sprites-"));
const HUB_PORT = testPort(7060);
const HUB = `http://127.0.0.1:${HUB_PORT}`;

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

const common = { ...process.env, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_TERMINAL: "0", AGENTBOOK_RUNTIME_MS: "300", CLAUDE_CONFIG_DIR: path.join(BASE, "claude"), AGENTBOOK_DSH: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_CLONE_DIR: path.join(BASE, "dev") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete common[k];


// ---------- holding itself awake ----------
{
  let wall = 1e12;
  let mono = 0;
  let busy = false;
  let idle = 15;
  let fail: string | null = null;
  const took: number[] = [];
  const said: string[] = [];
  const h = createHold({ busy: () => busy, idle: () => idle, log: (l) => said.push(l), take: async (m) => { if (fail) throw new Error(fail); took.push(m); }, clocks: { wall: () => wall, mono: () => mono }, lookMs: 20, againMs: 30 });
  const pass = (minutes: number, slept = false) => {
    wall += minutes * 60e3;
    if (!slept) mono += minutes * 60e3;
  };
  const settle = () => sleep(120);
  await settle();
  check(took.join() === "15" && h.held()?.busy === false, `an idle machine holds itself for its idle minutes (${took})`);
  pass(10);
  await settle();
  check(took.join() === "15", "and lets that run out, rather than taking it again");
  busy = true;
  await settle();
  check(took.join() === "15,60", "one that turns busy holds for an hour, the most Fly allows");
  pass(15);
  await settle();
  check(took.length === 2, "which stands while there's time left on it");
  pass(10);
  await settle();
  check(took.join() === "15,60,60", "and is taken again well before it ends, for as long as it's busy");
  busy = false;
  await settle();
  check(took.at(-1) === 15 && Math.round((h.held().until - wall) / 60e3) === 15, "idle again, the idle minutes take its place");
  idle = 5;
  await settle();
  check(took.at(-1) === 5, "its connector's idle minutes changed: it goes by the new ones");
  const n = took.length;
  pass(600, true);
  await until(() => took.length > n, 3000);
  check(took.length === n + 1 && took.at(-1) === 5, "it slept for hours and was woken: it's given its idle minutes again, so what woke it has time to start");
  fail = "no such lease";
  busy = true;
  await settle();
  await settle();
  await settle();
  check(said.filter((l) => /couldn't hold this machine awake.*no such lease/.test(l)).length === 1, "a hold that keeps failing is said once, not every time it's tried");
  fail = null;
  check(await until(() => took.at(-1) === 60, 3000), "and tried again until it's taken");
  // Just after a wake, Fly's command isn't there yet: tried again at once, well before Fly would suspend it again.
  busy = false;
  await settle();
  const quiet = said.length;
  fail = "sprite-env: No such file or directory (os error 2)";
  const before = took.length;
  pass(600, true);
  await sleep(50);
  fail = null;
  check((await until(() => took.length > before, 1000)) && !said.slice(quiet).some((l) => /couldn't/.test(l)), "one that fails as the machine wakes is taken a moment later, with nothing said");
  h.stop();
}

const fly = await startSprites({ sprites: ["by-hand", "other-1", "other-2"].map((name) => ({ name, status: "suspended" })) });
const hubEnv = { ...common, AGENTBOOK_PORT: String(HUB_PORT), AGENTBOOK_HOME: path.join(BASE, "hub"), AGENTBOOK_MACHINE: "hub", AGENTBOOK_SPRITES_API_URL: fly.url, AGENTBOOK_IMAGE_POLL_MS: "150", AGENTBOOK_CLOUD_CONNECT_MS: "4000", AGENTBOOK_SPRITE_ENV: path.join(BASE, "sprite-env"), AGENTBOOK_HOLD_MS: "200" };
// The server's own machine is a Sprite, as far as its agentbook-cli can tell: it has the command every Sprite has, which
// here writes down what it's asked.
const heldLog = path.join(BASE, "held.log");
fs.writeFileSync(hubEnv.AGENTBOOK_SPRITE_ENV, `#!/bin/sh\necho "$@" >> '${heldLog}'\n`, { mode: 0o755 });
const holds = () => (fs.existsSync(heldLog) ? fs.readFileSync(heldLog, "utf8").trim().split("\n") : []);
const ROOT = path.join(path.dirname(path.dirname(new URL(import.meta.url).pathname)), "plugin");
const hook = (event: string, input: object) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify(input), env: { ...hubEnv, AGENTBOOK_URL: HUB, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_PID: "940002", AGENTBOOK_LABEL: "kite" }, encoding: "utf8" });

let COOKIE = "";
const raw = (p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(HUB + p, { ...opts, headers: { ...(opts.headers || {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
const get = async (p: string) => {
  const r = await raw(p);
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const post = async (p: string, body: unknown = {}) => {
  const r = await raw(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const machine = async (name: string) => (await stateOf(get)).machines?.find((m) => m.name === name);
const asked = (method: string, re: RegExp) => fly.calls.filter((c) => c.method === method && re.test(c.path));

const hub = spawnAgentbook({ env: hubEnv, stdio: ["ignore", "ignore", process.env.DEBUG ? "inherit" : "ignore"] });
try {
  check(await until(async () => (await fetch(HUB + "/api/health").catch(() => null))?.ok), "a server starts");
  const setup = await fetch(HUB + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- the connector ----------
  const kind = ((await get("/api/connectors")).kinds || []).find((k) => k.kind === "sprites");
  check(kind?.machines === true && kind.name === "Fly.io" && /full access/.test(kind.about || "") && kind.fields?.limit?.default === "25", "Fly.io Sprites is a connector that runs machines, and says which token it takes");
  const wrong = await post("/api/connectors", { kind: "sprites", api_key: "fm2_not-it" });
  check(/doesn't take this token/.test(wrong.error || wrong.connector?.error || ""), `a token Fly refuses says so (${wrong.error || wrong.connector?.error})`);
  const conn = await post("/api/connectors", { ...(wrong.connector?.id ? { id: wrong.connector.id } : { kind: "sprites" }), api_key: fly.token, settings: { limit: "10", idle: "30" } });
  const cid = conn.connector?.id;
  check(conn.status === 200 && cid, `a token it takes connects (${conn.error || cid})`);
  check(await until(async () => ((await get("/api/connectors")).connectors || []).find((c) => c.id === cid)?.who === "oscars-machines on Fly.io"), "and says whose organization it reaches");

  // ---------- making a machine ----------
  const made = await post("/api/cloud/machines", { connector: cid, name: "ab-1", repo: "acme/platform", size: "small", claude: "gateway" });
  check(made.status === 200 && made.machine === "ab-1" && made.setting === true && made.folder === null, `Make a machine on Fly.io answers at once, setting up (${made.error || made.machine})`);
  const s1 = fly.sprites.get("ab-1");
  check(s1?.config?.max_cpus === 2 && s1.config.max_ram_gb === 4 && s1.config.auto_idle === "suspend" && s1.labels?.includes("agentbook"), "Fly makes a Sprite named as the machine, of the size picked, that keeps its memory when it sleeps");
  const order = fly.calls.filter((c) => c.path.startsWith("/sprites/ab-1") || (c.method === "POST" && c.path === "/sprites")).map((c) => `${c.method} ${c.path.split("/")[3] || ""}`.trim());
  check(asked("POST", /^\/sprites$/)[0]?.body?.start === false && order[1] === "PUT" && order.indexOf("POST start") > 1, `it's made without starting, and its limit is set before it first runs (${order.slice(0, 4).join(", ")})`);
  check(s1?.spend_limit?.amount_cents === 1000, "the limit its connector says: $10 a month");
  check(s1?.held === 3600e3, "and it's held awake for an hour while it sets itself up");
  const run = fly.started.find((s) => s.name === "ab-1");
  const script = run?.script || "";
  check(run?.path === ".agentbook-setup.sh" && /\.\/bin\/agentbook login --name 'ab-1' --no-open --no-start/.test(script) && /systemctl enable agentbook\.service/.test(script), "exe.dev's setup script is started on it: it logs in through the relay, and systemd keeps agentbook-cli running");
  check(!/exe\.xyz|exe\.dev|apiKeyHelper/.test(script), "with nothing of exe.dev's in it, its gateway included");
  const scriptFile = path.join(BASE, "setup.sh");
  fs.writeFileSync(scriptFile, script);
  const syntax = spawnSync("bash", ["-n", scriptFile], { encoding: "utf8" });
  check(syntax.status === 0, `the script is bash that parses (${syntax.stderr.trim() || "ok"})`);
  const m1 = await machine("ab-1");
  check(m1 && !m1.online && m1.cloud?.kind === "sprites" && m1.cloud.made === true && m1.cloud.setting === true && m1.cloud.size === "small", "ab-1 is a machine of yours at once, off, setting up on Fly.io");

  const waiting = "::step Node\nv26.10.0\n::ok 0\n::step agentbook\n::ok 11\n::step Sign in to your agentbook\nTo add ab-1 to your agentbook, open this, sign in, and check it shows WDJB-MJHT:\n\n    https://relay.test/link?code=WDJB-MJHT\n\nWaiting for you…\n";
  fly.set({ log: { "ab-1": waiting } });
  const shown = await until(async () => (await machine("ab-1"))?.cloud?.login, 8000);
  check(shown?.code === "WDJB-MJHT" && shown.url === "https://relay.test/link?code=WDJB-MJHT", `its page shows the code its login waits on (${JSON.stringify(shown)})`);
  fly.set({ log: { "ab-1": `${waiting}The code ran out before anyone said yes. Run agentbook login again.\n::failed Sign in to your agentbook\n::end failed 640\n` } });
  const failed = await until(async () => {
    const c = (await machine("ab-1"))?.cloud;
    return c?.setup_error ? c : null;
  }, 8000);
  check(/stopped at Sign in to your agentbook: The code ran out/.test(failed?.setup_error || ""), `when its code runs out, its page says where it stopped (${failed?.setup_error})`);
  fly.set({ log: { "ab-1": waiting.replace(/WDJB-MJHT/g, "ABCD-EFGH") } });
  const again = await post("/api/machines/ab-1/cloud/setup");
  check(again.status === 200 && fly.started.filter((s) => s.name === "ab-1").length === 2 && (await until(async () => (await machine("ab-1"))?.cloud?.login?.code === "ABCD-EFGH", 8000)), "Try again starts its setup over, on the same Sprite, and the new code shows");

  const plain = await post("/api/cloud/machines", { connector: cid, repo: "acme/web" });
  const s2 = fly.sprites.get("sprite-web");
  check(plain.status === 200 && plain.machine === "sprite-web" && s2?.config?.max_cpus === 4 && s2.config.max_ram_gb === 8, `with no name or size, it's sprite-<repo>, of its connector's size (${plain.error || plain.machine})`);
  const odd = await post("/api/cloud/machines", { connector: cid, name: "a--b" });
  check(odd.status === 400 && /Sprite's name/.test(odd.error || ""), `a name Fly wouldn't take is turned down here (${odd.error})`);
  const taken = await post("/api/cloud/machines", { connector: cid, name: "by-hand" });
  check(taken.status === 409 && /Sprite with that name/.test(taken.error || "") && fly.sprites.has("by-hand") && !(await machine("by-hand")), `one Fly has already is left alone, and no machine is made (${taken.error})`);
  fly.set({ noLimits: true });
  const old = await post("/api/cloud/machines", { connector: cid, name: "ab-old" });
  check(old.status === 409 && /Turn on Sprites 2/.test(old.error || "") && !fly.sprites.has("ab-old") && !asked("POST", /ab-old\/start/).length && !(await machine("ab-old")), `one that can't have a limit never runs: it's deleted, and says why (${old.error})`);
  fly.set({ noLimits: false });

  // ---------- what it costs ----------
  s1.spend_limit.month_spend_cents = 640;
  const cost = await get("/api/machines/ab-1/cloud/usage");
  check(cost.status === 200 && cost.usage === null && cost.spend?.spent === 6.4 && cost.spend.limit === 10 && cost.spend.reached === false, `its page shows what it cost this month, of its limit (${JSON.stringify(cost.spend)})`);
  const secret = await post("/api/machines/ab-1/cloud/secrets", { name: "OPENAI_API_KEY", value: "sk-1" });
  check(secret.status === 409 && /Fly\.io/.test(secret.error || "") && !/boat/.test(secret.error || ""), "secrets are boat's: here they're set up on the machine itself");

  // ---------- waking one ----------
  s1.status = "suspended";
  const woke = await post("/api/machines/ab-1/wake");
  check(woke.status === 200 && woke.waking === true && s1.status === "running", `Wake starts one that sleeps (${woke.error || "waking"})`);
  await until(async () => (await machine("ab-1"))?.cloud?.error, 8000);
  s1.status = "cold";
  s1.stop_reason = { reason: "spend_limit" };
  s1.spend_limit = { amount_cents: 1000, month_spend_cents: 1003, reached: true };
  const starts = asked("POST", /ab-1\/start/).length;
  const stopped = await post("/api/machines/ab-1/wake");
  check(stopped.status === 409 && /reached its spend limit/.test(stopped.error || "") && asked("POST", /ab-1\/start/).length === starts, `one its limit stopped isn't started, and says why (${stopped.error})`);
  const bad = await post("/api/machines/ab-1/cloud/limit", { dollars: 0 });
  check(bad.status === 400, "a limit of nothing is turned down");
  const raised = await post("/api/machines/ab-1/cloud/limit", { dollars: 50 });
  check(raised.status === 200 && s1.spend_limit.amount_cents === 5000 && !(await machine("ab-1"))?.cloud?.error, `its limit is raised from its page (${raised.error || raised.limit})`);
  const then = await post("/api/machines/ab-1/wake");
  check(then.status === 200 && s1.status === "running", `and it wakes again (${then.error || "waking"})`);

  // ---------- a machine of yours in a Sprite you made by hand ----------
  const sb = await get(`/api/machines/hub/cloud/sandboxes?connector=${cid}`);
  check(sb.status === 200 && ["by-hand", "other-1", "other-2", "ab-1", "sprite-web"].every((n) => sb.sandboxes?.some((s) => s.id === n)), `every Sprite of yours is listed, past the first page (${sb.sandboxes?.length})`);
  const linked = await post("/api/machines/hub/cloud", { connector: cid, sandbox: "by-hand" });
  check(linked.status === 200 && linked.cloud?.kind === "sprites", `a machine can be linked to one (${linked.error || "linked"})`);

  // ---------- its agentbook-cli holds it awake ----------
  check(holds()[0] === "keep-awake --for 15m", `an agentbook-cli on a Sprite holds it from its start, before any hub says how long (${holds()[0]})`);
  check(await until(() => holds().at(-1) === "keep-awake --for 30m", 10000), `linked, it's held for its connector's idle minutes (${holds().at(-1)})`);
  // The hub hears of the new hold a moment after it's taken: until then it has the first one's 15 minutes.
  const sleep = async () => (await machine("hub"))?.cloud?.sleep;
  const resting = await until(async () => {
    const z = await sleep();
    return z?.busy === false && Math.abs(Date.parse(z.until) - Date.now() - 30 * 60e3) < 60e3 ? z : null;
  }, 8000);
  check(resting, `and its page says when it sleeps (${JSON.stringify(resting || (await sleep()))})`);
  const project = path.join(BASE, "shop");
  fs.mkdirSync(project, { recursive: true });
  const T = path.join(BASE, "t.jsonl");
  fs.writeFileSync(T, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "stock the shelves" } }) + "\n");
  hook("SessionStart", { session_id: "fly-1", cwd: project, source: "startup", transcript_path: T });
  hook("UserPromptSubmit", { session_id: "fly-1", prompt: "stock the shelves", cwd: project, transcript_path: T });
  check(await until(() => holds().at(-1) === "keep-awake --for 60m", 10000), `a turn starts: it's held for an hour (${holds().at(-1)})`);
  check(await until(async () => (await machine("hub"))?.cloud?.sleep?.busy === true, 8000), "its page says it's busy");
  hook("Stop", { session_id: "fly-1", last_assistant_message: "Stocked." });
  check(await until(() => holds().at(-1) === "keep-awake --for 30m", 10000), "the turn ends: its idle minutes again, and then it sleeps");
  await post("/api/machines/hub/cloud", { sandbox: "" });

  // ---------- deleting ----------
  const del = await post("/api/machines/ab-1/cloud/delete");
  check(del.status === 200 && !fly.sprites.has("ab-1") && !(await machine("ab-1"))?.cloud, `Delete deletes its Sprite (${del.error || "deleted"})`);
  const ask = await post(`/api/connectors/${cid}/delete`);
  check(ask.status === 409 && ask.machines?.some((m) => m.name === "sprite-web"), "removing the connector asks what becomes of its machine");
  const gone = await post(`/api/connectors/${cid}/delete`, { machines: "delete" });
  check(gone.status === 200 && !fly.sprites.has("sprite-web") && fly.sprites.has("by-hand"), `and with delete, its Sprite is deleted, and no other (${gone.error || "removed"})`);
} catch (e) {
  console.log(`FAIL  ${e.stack || e.message}`);
  failures++;
} finally {
  hub.kill();
  await fly.close();
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILED` : "\nAll passed.");
process.exit(failures ? 1 : 0);
