// Two agentbooks, alice's and bob's, that are contacts of each other, over a relay of the test's own: what a test of
// sharing between two of them starts from (shared-with-you.ts, shared-groups-tasks.ts); and carol's, a contact of
// alice's alone, for one with three (pending-members.ts).

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { irohModule } from "../plugin/contacts-connection/spawn.ts";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { fakeRelay } from "./fake-relay.ts";
import type { Json } from "./harness-types.ts";

export interface Who {
  name: string;
  acct: string;
  base: string;
  home: string;
  env: NodeJS.ProcessEnv;
  proc: ReturnType<typeof spawnAgentbook> | null;
  cookie: string;
}
let failures = 0;
export const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const until = async <T>(fn: () => T | Promise<T>, ms = 20e3): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
};
const call = (w: Who, p: string, opts: RequestInit = {}) => fetch(w.base + p, { ...opts, headers: { ...(w.cookie ? { cookie: w.cookie } : {}), ...((opts.headers as Record<string, string>) || {}) }, signal: AbortSignal.timeout(40e3) });
export const answer = async (r: Response | null): Promise<Json> => (r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 });
export const get = async (w: Who, p: string) => answer(await call(w, p).catch(() => null));
export const post = async (w: Who, p: string, body: unknown) => answer(await call(w, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null));

// What a page shows at `sel`, as an expression for a tab; and the setup a person new here is shown first, gone through.
export const textOf = (sel: string) => `(document.querySelector(${JSON.stringify(sel)})?.innerText || "").replace(/\\s+/g, " ")`;
export async function pastSetup(tab: { js: (s: string) => Promise<any> }) {
  if (await tab.js("!!document.querySelector('[data-onboarding]')"))
    await until(() => tab.js(`(() => {
      if (!document.querySelector("[data-onboarding]")) return true;
      document.querySelector("[data-sw-open]:not(:disabled), [data-sw-skip], [data-sw-next]")?.click();
      return null;
    })()`));
}

// `test` with the two of them, then everything stopped and removed. `ports`: where their bands start (harness-ports.ts);
// a third is carol's.
export async function twoContacts(name: string, ports: [number, number, number?], test: (o: { alice: Who; bob: Who; carol: Who | null; stop: (w: Who) => Promise<void>; start: (w: Who) => Promise<void>; relay: Awaited<ReturnType<typeof fakeRelay>> }) => Promise<void>): Promise<never> {
  if (!irohModule()) {
    console.log("SKIP  iroh isn't installed here (npm install)");
    process.exit(0);
  }
  const ROOT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "plugin");
  const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `agentbook-${name}-`)));
  const IROH_DIR = path.join(BASE, "iroh");
  fs.mkdirSync(IROH_DIR);
  const relay = await fakeRelay();
  const HOME_DIR = path.join(BASE, "home");
  const common: NodeJS.ProcessEnv = {
    ...process.env,
    AGENTBOOK_RELAY_URL: relay.url,
    HOME: HOME_DIR,
    CLAUDE_CONFIG_DIR: path.join(HOME_DIR, ".claude"),
    AGENTBOOK_HARNESS_ONE: "1",
    AGENTBOOK_CLAUDE: "/usr/bin/false",
    AGENTBOOK_CODEX: "0",
    AGENTBOOK_OPENCLAW: "0",
    AGENTBOOK_HERMES: "0",
    AGENTBOOK_DSH: "0",
    AGENTBOOK_NOTIFY: "0",
    AGENTBOOK_TERMINAL: "0",
    AGENTBOOK_DESKTOP_DIRS: "",
    AGENTBOOK_IROH: "local",
    AGENTBOOK_IROH_DIR: IROH_DIR,
    AGENTBOOK_CONTACTS: "1",
    AGENTBOOK_CONTACTS_RETRY_MS: "60000",
    AGENTBOOK_FEED_MS: "300",
    AGENTBOOK_OPEN_WAIT_MS: "4000",
  };
  for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];

  function person(name: string, port: number): Who {
    const home = path.join(BASE, name);
    fs.mkdirSync(path.join(home, "cli"), { recursive: true });
    return { name, acct: crypto.randomUUID(), base: `http://127.0.0.1:${port}`, home, env: { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: `${name}-mbp`, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` }, proc: null, cookie: "" };
  }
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
  function run(w: Who) {
    const fd = fs.openSync(path.join(BASE, `${w.name}.log`), "a");
    w.proc = spawnAgentbook({ env: w.env, stdio: ["ignore", fd, fd] });
  }
  // Stopped, and its contacts connection with it, which is a process of its own that ends a moment later: asked anything
  // in between, it answers no one, and who asks waits 20 seconds to know.
  const going = (w: Who) => new Promise<boolean>((resolve) => execFile("pgrep", ["-f", `contacts-connection/main.*${w.home}`], (e) => resolve(!e)));
  async function stop(w: Who) {
    const p = w.proc;
    w.proc = null;
    if (!p || p.exitCode !== null) return;
    const gone = new Promise((r) => p.once("exit", r));
    p.kill("SIGTERM");
    await Promise.race([gone, sleep(8000)]);
    await until(async () => !(await going(w)), 8000);
  }
  const healthy = (w: Who) => until(async () => (await fetch(w.base + "/api/health").catch(() => null))?.ok, 30e3);
  async function signIn(w: Who, display: string) {
    const r = await fetch(w.base + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: w.name, display_name: display }) });
    w.cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  }
  const connectionUp = (w: Who) =>
    until(async () => {
      const d = (await get(w, "/api/contacts/connection")).connection;
      return d?.state === "up" && d.invite ? d : null;
    }, 25e3);

  const start = async (w: Who) => {
    run(w);
    await healthy(w);
    await signIn(w, w.name[0].toUpperCase() + w.name.slice(1));
  };

  const [pA, pB, pC] = await Promise.all(ports.map((p) => freePort(p!, 30)));
  const alice = person("alice", pA);
  const bob = person("bob", pB);
  const carol = pC ? person("carol", pC) : null;
  const guests = [bob, ...(carol ? [carol] : [])];
  const all = [alice, ...guests];
  try {
    for (const w of all) {
      const r = await logIn(w);
      if (r.status !== 0) throw new Error(`login failed for ${w.name}: ${r.out}`);
    }
    await Promise.all(all.map(start));
    const ups = await Promise.all(all.map(connectionUp));
    if (ups.some((d) => !d)) throw new Error("contacts connections did not come up");
    for (const w of guests) {
      await post(w, "/api/people/find", { link: ups[0]!.invite });
      await post(w, "/api/people/alice/contact", { act: "ask" });
      await until(async () => ((await get(alice, "/api/contacts")).asks || []).some((a: Json) => a.user === w.name));
      await post(alice, `/api/people/${w.name}/contact`, { act: "yes" });
      check(await until(async () => ((await get(w, "/api/contacts")).contacts || []).some((c: Json) => c.user === "alice")), `alice and ${w.name} are contacts`);
    }
    await test({ alice, bob, carol, stop, start, relay });
  } catch (e) {
    check(false, `ran to the end: ${(e as Error).stack}`);
  } finally {
    await Promise.all(all.map(stop));
    await relay.close();
    if (failures) for (const w of all) console.log(`--- ${w.name}'s log\n${fs.readFileSync(path.join(BASE, `${w.name}.log`), "utf8").split("\n").slice(-25).join("\n")}`);
    fs.rmSync(BASE, { recursive: true, force: true });
  }
  console.log(failures ? `\n${failures} failed` : "\nAll passed");
  process.exit(failures ? 1 : 0);
}
