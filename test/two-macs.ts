#!/usr/bin/env node
// Two Macs of one person's, neither with an address set, so each one's page is at http://localhost:4310, its own: one
// address for two pages, and one site for the passkeys on them. What you send from either page to a thread on the other
// Mac goes, signed by a passkey made there, in a real browser on each; a keychain they share keeps both passkeys; and a
// Mac that unlinks and links again is the page it was, with the passkeys the other kept.
// The browsers are each told that localhost:<that port> is their own Mac's page (--host-resolver-rules), as it is on a
// Mac, and nothing listens on the port itself. test/gate.ts has what a machine takes from a page, each case.
// Run: node test/two-macs.ts

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { browserFor, hasChrome, sleep, until } from "./harness-chrome.ts";
import { fakeRelay } from "./fake-relay.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import type { Json } from "./harness-types.ts";

if (!hasChrome) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}
let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(path.resolve(TEST, ".."), "plugin");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-two-macs-")));
const project = path.join(BASE, "dev", "app");
fs.mkdirSync(project, { recursive: true });
// Where both pages are, each on its own Mac: what an agentbook with no address set says of itself.
const SAME = await freePort(6180, 20);
const PAGE = `http://localhost:${SAME}`;

const relay = await fakeRelay();
relay.person = { sub: "google:777", acct: crypto.randomUUID(), email: "oscar@example.com", name: "Oscar" };
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, AGENTBOOK_LINK_RETRY_MS: "1000", AGENTBOOK_PEER_REFUSED_MS: "1000", HOME: path.join(BASE, "person"), CLAUDE_CONFIG_DIR: path.join(BASE, "person", ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_HARNESS_SERVER_URL: `http://127.0.0.1:${SAME}`, AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: path.join(BASE, "iroh") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "AGENTBOOK_LAUNCH_ID", "CLAUDE_JOB_DIR"]) delete common[k];

// One of agentbook's programs, run beside this one: the relay's stand-in is in this process, and answers meanwhile.
function run(args: string[], env: NodeJS.ProcessEnv, { input = "", heard = () => {} }: { input?: string; heard?: (out: string) => void } = {}): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawnTied(process.execPath, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    for (const io of [child.stdout, child.stderr]) io.on("data", (b: Buffer) => heard((out += b)));
    child.on("exit", (status) => resolve({ status, out: out.trim() }));
    child.stdin.end(input);
  });
}
const cli = (args: string[], env: NodeJS.ProcessEnv, heard?: (out: string) => void) => run([path.join(ROOT, "cli", "main.mjs"), ...args], env, { heard });

// One of the two: its agentbook, and its person's browser on its page.
function mac(name: string, port: number, pid: string) {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ folders: [BASE], starts_per_hour: 1000 }));
  const env: NodeJS.ProcessEnv = { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: name, AGENTBOOK_CLONE_DIR: path.join(home, "clones") };
  const log = path.join(BASE, `${name}.log`);
  let server: ReturnType<typeof spawnAgentbook> | null = null;
  let cookie = "";
  // As the browser there asks: with the Host and Origin the page has on its Mac.
  const ask = (method: string, p: string, body?: object) =>
    new Promise<Json>((resolve) => {
      const text = body ? JSON.stringify(body) : "";
      const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { host: `localhost:${SAME}`, origin: PAGE, cookie, ...(text ? { "content-type": "application/json", "content-length": Buffer.byteLength(text) } : {}) } }, async (res) => {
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
  const gate = () => JSON.parse(fs.readFileSync(path.join(home, "cli", "gate.json"), "utf8")) as Json;
  return {
    name, env, log, ask, gate,
    // Said yes to on the relay's page.
    logIn() {
      let code = "";
      return cli(["login", "--no-open", "--no-start"], env, (out) => {
        const at = /\b([B-Z]{4}-[B-Z]{4})\b/.exec(out)?.[1];
        if (at && !code) setTimeout(() => relay.approve((code = at), relay.person.acct), 50);
      });
    },
    async start() {
      server = spawnAgentbook({ env, stdio: ["ignore", fs.openSync(log, "a"), fs.openSync(log, "a")] });
      return !!(await until(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok));
    },
    stop: () => server?.kill(),
    async signIn() {
      cookie = (await ask("POST", "/api/auth/test-person", { username: "oscar" })).set;
      return cookie;
    },
    // A Claude Code session there, whose turn has ended.
    async turn(thread: string) {
      const T = path.join(BASE, `${thread}.jsonl`);
      fs.writeFileSync(T, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "run the tests" } }) + "\n");
      const hook = (event: string, input: Json) => run([path.join(ROOT, "hooks", "hook.ts"), event], { ...env, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_URL: `http://127.0.0.1:${port}`, AGENTBOOK_PID: pid, AGENTBOOK_LABEL: "wren" }, { input: JSON.stringify({ session_id: thread, cwd: project, transcript_path: T, ...input }) });
      await hook("SessionStart", { source: "startup" });
      await hook("UserPromptSubmit", { prompt: "run the tests" });
      await hook("Stop", { last_assistant_message: "The tests pass." });
    },
    has: async (thread: string) => (await ask("GET", `/api/sessions/${thread}`)).status === 200,
    said: async (thread: string, text: string) => ((await ask("GET", `/api/sessions/${thread}`)).messages || []).some((m: Json) => m.text === text) as boolean,
    other: async (name: string) => (await ask("GET", "/api/devices")).devices?.find((d: Json) => d.name === name),
    // The pages it takes what's signed on: whose, where, and how many passkeys.
    takes: () => ((gate().sites || []) as Json[]).map((x) => `${x.name} ${x.origin} ${x.keys.length}`),
    keeps: () => ((gate().sites || []) as Json[]).flatMap((x) => x.keys.map((k: Json) => k.id)),
    async browser() {
      const b = await browserFor(`two-macs-${name}`, PAGE, cookie, undefined, [`--host-resolver-rules=MAP localhost:${SAME} 127.0.0.1:${port}`]);
      const tab = await b.openTab(cookie, 1280, 900);
      await tab.cdp("WebAuthn.enable");
      const { authenticatorId } = (await tab.cdp("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })).result;
      const keychain = async () => (await tab.cdp("WebAuthn.getCredentials", { authenticatorId })).result.credentials as Json[];
      return {
        close: b.close,
        tab,
        keychain,
        // From another Mac's keychain, as iCloud Keychain brings it.
        sync: async (all: Json[]) => {
          for (const credential of all) await tab.cdp("WebAuthn.addCredential", { authenticatorId, credential });
        },
        // The page asks for one as it opens, as the other Mac takes only what's signed.
        async makePasskey() {
          await tab.go("#/");
          await tab.click("dialog.modal--passkey[open] [data-passkey-make]");
          return until(async () => (await ask("GET", "/api/passkeys")).passkeys?.length === 1);
        },
        // Typed in the thread's box and sent with Enter. -> what the page says of it, if anything.
        async send(thread: string, text: string) {
          const box = `document.querySelector('form[data-comment="${thread}"] ab-box')`;
          await tab.go(`#/threads/${thread}`);
          if (!(await until(() => tab.js(`!!${box}`)))) return "there's no box to write in";
          const typed = await until(async () => {
            await tab.click(`form[data-comment="${thread}"] ab-box`);
            if (!(await tab.js(`${box}.value`))) await tab.type(text);
            return (await tab.js(`${box}.value`)) === text;
          });
          await tab.key("Enter");
          return `${typed ? "" : "not typed, "}${(await until(() => tab.js("document.querySelector('.toast')?.textContent"), 1500)) || "it says nothing"}`;
        },
      };
    },
  };
}

const alpha = mac("alpha", await freePort(6100, 40), "960001");
const beta = mac("beta", await freePort(6140, 40), "960002");
const browsers: { close(): Promise<void> }[] = [];
try {
  for (const m of [alpha, beta]) if ((await m.logIn()).status) throw new Error(`agentbook login failed on ${m.name}`);
  check(await alpha.start(), "alpha runs");
  await alpha.signIn();
  check(await beta.start(), "beta runs");
  check(await until(async () => (await beta.signIn()) && (await alpha.other("beta"))?.linked && (await beta.other("alpha"))?.linked), "the two are linked");
  // Past the setup wizard, with nothing from before brought in.
  for (const m of [alpha, beta]) await m.ask("POST", "/api/history", { machine: m.name, days: 0 });
  await Promise.all([alpha.turn("alpha-1"), beta.turn("beta-1")]);
  check(await until(async () => (await alpha.has("beta-1")) && beta.has("alpha-1")), "each page has the other's thread");
  const at = [(await beta.other("alpha")).linked.url, (await alpha.other("beta")).linked.url];
  check(at.every((x) => x === PAGE), "and says the other's page is at the address it has itself", JSON.stringify(at));

  // ---------- a passkey on each page, made in the browser there ----------
  const onAlpha = await alpha.browser();
  browsers.push(onAlpha);
  const onBeta = await beta.browser();
  browsers.push(onBeta);
  check((await onAlpha.makePasskey()) && (await onAlpha.keychain()).length === 1, "a passkey made on alpha's page, in its browser");
  await onBeta.sync(await onAlpha.keychain());
  check(await onBeta.makePasskey(), "and one on beta's, whose keychain has alpha's from iCloud");
  const both = await onBeta.keychain();
  check(both.length === 2 && new Set(both.map((c) => c.userHandle)).size === 2, "the keychain keeps both: beta's doesn't take the place of alpha's", JSON.stringify(both.map((c) => [c.credentialId, c.userHandle, c.userName])));

  // ---------- a message each way, signed in the browser it's sent from ----------
  const toBeta = await onAlpha.send("beta-1", "from alpha's page");
  check(await until(() => beta.said("beta-1", "from alpha's page")), "a message sent on alpha's page reaches beta's thread", toBeta);
  const toAlpha = await onBeta.send("alpha-1", "from beta's page");
  check(await until(() => alpha.said("alpha-1", "from beta's page")), "and one sent on beta's page reaches alpha's", toAlpha);
  check(beta.takes().join() === `alpha ${PAGE} 1` && alpha.takes().join() === `beta ${PAGE} 1`, "each takes what's signed on the other's page, by the one passkey there", JSON.stringify([beta.takes(), alpha.takes()]));
  await onBeta.tab.go("#/people/oscar/machines?machine=alpha");
  const panel = () => onBeta.tab.js("document.querySelector('dialog[open]')?.innerText || ''") as Promise<string>;
  check(await until(async () => /alpha/.test(await panel())), "Machines on beta's page has alpha");
  
  check(!(await panel()).includes("localhost"), "with no link to a page that opens only on alpha itself", await panel());

  // ---------- alpha unlinks beta, and links again ----------
  const kept = beta.keeps();
  const another = makePasskey(-7, "another on alpha");
  const o = await alpha.ask("POST", "/api/passkeys/options", {});
  const waits = (await alpha.ask("POST", "/api/passkeys", { ...another.record, clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: PAGE })).toString("base64url") })).passkey;
  const recovered = await cli(["keys", "recover", "primary", waits.fingerprint], alpha.env);
  check(waits.waiting && recovered.status === 0, "a second passkey on alpha's list, put there on alpha itself (agentbook keys recover)", recovered.out);
  // Both stay on the account: the relay isn't told.
  relay.unlink = () => {};
  const unlinked = await cli(["unlink", "beta", "--yes"], alpha.env);
  check(await until(async () => !beta.takes().length), "alpha unlinks beta, which takes nothing signed on alpha's page then", unlinked.out);
  alpha.stop();
  await sleep(2500);
  check((await alpha.start()) && (await until(async () => beta.takes().length && (await alpha.other("beta"))?.online, 40e3)), "alpha links again", JSON.stringify(beta.takes()));
  check(beta.keeps().join() === kept.join(), "beta takes what's signed on its page by the passkey it kept, and not by the other", JSON.stringify(beta.gate().sites));
  // (Linked again, beta is a new machine to alpha's page, so this is a thread of that one's.)
  await beta.turn("beta-2");
  const SAY = "/api/sessions/beta-2/messages";
  const body = { text: "by the other" };
  const need = await until(async () => {
    const r = await alpha.ask("POST", SAY, body);
    return r.status === 428 && r;
  });
  const by = await alpha.ask("POST", SAY, { ...body, signed: { envelope: need?.sign, sig: signPayload(another, need?.sign, { origin: PAGE, rpId: "localhost" }) } });
  check(need && by.status === 403 && !(await beta.said("beta-2", body.text)), "what the other signs doesn't reach beta's thread", JSON.stringify(by));
  const again = await onAlpha.send("beta-2", "from alpha's page again");
  check(await until(() => beta.said("beta-2", "from alpha's page again")), "and what's sent from alpha's own browser does", again);
} catch (e) {
  check(false, `it stopped: ${e.stack || e}`);
} finally {
  if (failures) for (const m of [alpha, beta]) if (fs.existsSync(m.log)) console.log(`--- ${m.name}\n${fs.readFileSync(m.log, "utf8").slice(-3000)}`);
  for (const b of browsers) await b.close();
  alpha.stop();
  beta.stop();
  await relay.close();
  await sleep(500);
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
