#!/usr/bin/env node
// The page's address for a phone (plugin/cli/page-address.ts): opened with Tailscale Serve as its person asks for it,
// on a port with nothing on it, and turned off again, with a stand-in for tailscale (fake-tailscale.ts). A route made by
// hand is used and left alone, one that's on the internet isn't the phone's, and whatever else this machine serves stays
// as it was. Then on an agentbook: only its own person opens it, and from then on it's the page's address: what its
// health says (as `phone`, since on this computer the page stays at localhost), where a phone pairs, and what it's at after a restart.
// Run: node test/page-address.ts

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type * as PageAddresses from "../plugin/cli/page-address.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-page-address-")));
const TS = path.join(BASE, "ts.json");
const TS_BIN = path.join(BASE, "tailscale");
fs.writeFileSync(TS_BIN, `#!/bin/sh\nexec "${process.execPath}" "${path.join(TEST, "fake-tailscale.ts")}" "$@"\n`, { mode: 0o755 });
Object.assign(process.env, { AGENTBOOK_TAILSCALE: TS_BIN, FAKE_TAILSCALE: TS, AGENTBOOK_ADDRESS_CHECK_MS: "0" });

let failures = 0;
const check = (cond: unknown, label: string, more?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more !== undefined ? `\n      ${JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => T | Promise<T>, ms = 20e3): Promise<T> => {
  for (const end = Date.now() + ms; ; await sleep(100)) {
    const v = await f();
    if (v || Date.now() > end) return v;
  }
};

const NAME = "mybox.tail0.ts.net";
const PORT = 4310;
const route = (to: string) => ({ Handlers: { "/": { Proxy: to } } });
// What this machine serves already, none of it the page's.
const OTHERS = { TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } }, Web: { [`${NAME}:443`]: route("http://127.0.0.1:18789"), [`${NAME}:8443`]: route("http://127.0.0.1:4311") }, AllowFunnel: { [`${NAME}:8443`]: true } };
const plus = (port: number, to: string, funnel = false) => ({ TCP: { ...OTHERS.TCP, [port]: { HTTPS: true } }, Web: { ...OTHERS.Web, [`${NAME}:${port}`]: route(to) }, AllowFunnel: { ...OTHERS.AllowFunnel, ...(funnel ? { [`${NAME}:${port}`]: true } : {}) } });
const set = (state: object) => fs.writeFileSync(TS, JSON.stringify({ serve: OTHERS, ...state }));
const ts = (): Json => JSON.parse(fs.readFileSync(TS, "utf8"));
const change = (state: object) => fs.writeFileSync(TS, JSON.stringify({ ...ts(), ...state }));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// Everything it was asked that changes something.
const changes = () => ((ts().asked || []) as string[]).filter((x) => x !== "status --json" && x !== "serve status --json");

const one = await import("../plugin/cli/page-address.ts");
function make(kept: PageAddresses.KeptAddress | null = null, from: typeof one = one, target = PORT) {
  const saw = { kept, moves: [] as (string | null)[], said: [] as string[] };
  return Object.assign(saw, { on: from.createPageAddress({ target, kept, keep: (x) => (saw.kept = x), moved: (url) => saw.moves.push(url), log: (line) => saw.said.push(line) }) });
}
const at = (port: number, name = NAME) => `https://${name}:${port}`;

try {
  // ---------- opened, and turned off ----------
  set({});
  let a = make();
  check(same(await a.on.look(), { at: null, ours: false, opening: false, error: null, link: null }) && !changes().length, "nothing leads to the page yet, and looking changes nothing");
  const opening = a.on.open();
  check(a.on.now().opening && (await a.on.open()).opening, "while it's being opened it says so, and a second press starts nothing");
  const opened = await opening;
  check(opened.at === at(4443) && opened.ours && !opened.opening && !opened.error, "opened, it's https on this machine's Tailscale name", opened);
  check(same(changes(), [`serve --bg --https=4443 http://127.0.0.1:${PORT}`]), "with Tailscale Serve, for the tailnet alone, on a port with nothing on it", changes());
  check(same(a.kept, { url: at(4443), port: 4443, made: true }) && same(a.moves, [at(4443)]), "it's kept as agentbook's own, and the page is told where it is", a);
  await a.on.open();
  check(changes().length === 1, "opened again, it's the same one");
  const off = await a.on.close();
  check(off.at === null && !off.error && same(ts().serve, OTHERS) && same(a.moves, [at(4443), null]) && a.kept === null, "turned off, what this machine served before is as it was", ts().serve);
  check(!((ts().asked || []) as string[]).some((x) => /reset|funnel/.test(x)), "with nothing reset, and nothing put on the internet");

  // ---------- which port ----------
  set({ serve: plus(4443, "http://127.0.0.1:9999") });
  a = make();
  check((await a.on.open()).at === at(10443), "a port something else is on is left alone: the next one", a.on.now());
  set({ serve: { TCP: { 4443: { HTTPS: true }, 8443: { HTTPS: true }, 10443: { TCPForward: "127.0.0.1:22" } } } });
  a = make();
  const full = await a.on.open();
  check(full.at === null && full.error === "Ports 4443, 8443 and 10443 are in use in Tailscale on this machine." && !changes().length, "with all of them taken, it says which, and changes nothing", full);

  // ---------- a route made by hand ----------
  set({ serve: plus(4410, `http://localhost:${PORT}`) });
  a = make();
  const theirs = await a.on.look();
  check(theirs.at === at(4410) && !theirs.ours && a.kept?.made === false, "a route to the page made by hand is the page's address", theirs);
  await a.on.open();
  await a.on.close();
  check(!changes().length && a.on.now().at === at(4410), "agentbook opens none beside it, and doesn't turn it off", changes());
  set({ serve: plus(4410, `http://127.0.0.1:${PORT}`, true) });
  a = make();
  check((await a.on.look()).at === null && (await a.on.open()).at === at(4443), "one that's on the internet isn't the phone's: it opens its own", a.on.now());
  set({ serve: plus(4410, `http://127.0.0.1:${PORT}1`) });
  check((await make().on.look()).at === null, "nor is one to a port that only starts like the page's");

  // ---------- Tailscale isn't ready ----------
  set({ asks: true });
  a = make();
  const asks = await a.on.open();
  check(asks.at === null && asks.link === "https://login.tailscale.com/f/serve?node=abc" && /approval/.test(asks.error || ""), "a tailnet with no https yet: Tailscale's link to allow it", asks);
  check(a.kept === null && !a.moves.length && same(ts().serve, OTHERS), "nothing is kept meanwhile");
  change({ asks: false });
  check((await a.on.open()).at === at(4443) && !a.on.now().error && !a.on.now().link, "allowed there, it opens");
  set({ dns: false });
  a = make();
  const dns = await a.on.open();
  check(/MagicDNS is off/.test(dns.error || "") && /admin\/dns$/.test(dns.link || "") && !changes().length, "with MagicDNS off no phone finds it: it says so, and where that's turned on", dns);
  set({ denied: true });
  check(/doesn't let agentbook open addresses/.test((await make().on.open()).error || ""), "a user Tailscale doesn't let change that is told so");
  set({ stopped: true });
  const asleep = await make().on.open();
  check(asleep.error === "Tailscale isn't running on this machine, or isn't signed in." && asleep.link === null, "Tailscale off: it says so", asleep);
  process.env.AGENTBOOK_TAILSCALE = path.join(BASE, "none");
  const missing = await make().on.open();
  check(missing.error === "Tailscale isn't installed on this machine." && missing.link === "https://tailscale.com/download", "no Tailscale: where to get it", missing);
  process.env.AGENTBOOK_TAILSCALE = TS_BIN;
  set({ garbled: true });
  const garbled = await make().on.open();
  check(/didn't say what this machine serves/.test(garbled.error || "") && !changes().length, "what it serves can't be read: nothing is changed", garbled);
  set({ warn: true });
  check((await make().on.open()).at === at(4443), "what it warns of beside its answer is no answer");

  // ---------- later: agentbook starts again, and Tailscale isn't as it was ----------
  const kept = { url: at(4443), port: 4443, made: true };
  set({ serve: plus(4443, `http://127.0.0.1:${PORT}`) });
  a = make(kept);
  check(a.on.now().at === at(4443) && (await a.on.look()).ours && !a.moves.length && !changes().length, "kept from the last run, it's there at once, and still agentbook's own");
  set({ stopped: true });
  a = make(kept);
  const later = await a.on.look();
  check(later.at === at(4443) && /isn't running/.test(later.error || "") && a.kept === kept, "with Tailscale off for now it stays the page's address, and says why no phone gets there", later);
  set({});
  a = make(kept);
  check((await a.on.look()).at === null && a.kept === null && same(a.moves, [null]), "turned off in Tailscale, it isn't the page's any more");
  set({ name: "newname.tail0.ts.net", serve: plus(4443, `http://127.0.0.1:${PORT}`) });
  a = make(kept);
  check((await a.on.look()).at === at(4443, "newname.tail0.ts.net") && same(a.moves, [at(4443, "newname.tail0.ts.net")]) && a.kept?.made, "the machine has another name on the tailnet: the address is under that one", a);

  // ---------- turned off ----------
  const shared = plus(4443, `http://127.0.0.1:${PORT}`);
  (shared.Web[`${NAME}:4443`].Handlers as Json)["/files"] = { Proxy: "http://127.0.0.1:7000" };
  set({ serve: shared });
  a = make(kept);
  await a.on.close();
  check(same(ts().serve.Web[`${NAME}:4443`], { Handlers: { "/files": { Proxy: "http://127.0.0.1:7000" } } }) && a.on.now().at === null, "what someone put at a path of its own on the same port stays", ts().serve);
  set({ serve: plus(4443, `http://127.0.0.1:${PORT}`), stuck: true });
  a = make(kept);
  const stuck = await a.on.close();
  check(stuck.at === at(4443) && /didn't turn the address off\. Turn port 4443 off in Tailscale\./.test(stuck.error || ""), "one Tailscale doesn't turn off is said to be on still", stuck);
  set({ stopped: true });
  a = make(kept);
  const unsure = await a.on.close();
  check(unsure.at === at(4443) && /isn't running/.test(unsure.error || "") && a.kept === kept, "and with Tailscale off it's kept, to turn off later", unsure);

  // ---------- it has to answer ----------
  process.env.AGENTBOOK_ADDRESS_CHECK_MS = "1500";
  const checked = (await import(`${new URL("../plugin/cli/page-address.ts", import.meta.url).href}?checked`)) as typeof one;
  // At this name nothing answers with https, whatever the port.
  set({ name: "localhost" });
  a = make(null, checked);
  const silent = await a.on.open();
  check(silent.at === null && /^https:\/\/localhost:4443 didn't answer \(.+\), so agentbook turned the address off\.$/.test(silent.error || ""), "an address that doesn't answer is turned off again, and why is said", silent);
  check(same(ts().serve, OTHERS) && a.kept === null && !a.moves.length, "with the page never at it");
  // This machine's own DNS can lack the tailnet's names: that says nothing of a phone's.
  set({ name: "mybox.tail0.invalid" });
  a = make(null, checked);
  check((await a.on.open()).at === at(4443, "mybox.tail0.invalid"), "a name only this machine can't look up is fine", a.on.now());

  // ---------- an agentbook's page ----------
  process.env.AGENTBOOK_ADDRESS_CHECK_MS = "0";
  const PAGE = testPort(5700, 60);
  const URL_ = `http://localhost:${PAGE}`;
  set({ slow: 800 });
  const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: path.join(BASE, "home"), AGENTBOOK_PORT: String(PAGE), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_HARNESS_SERVER_URL: "", AGENTBOOK_MACHINE: "studio", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
  for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_SERVER_URL", "AGENTBOOK_LAUNCH_ID", "CLAUDE_JOB_DIR"]) delete env[k];
  const log = fs.openSync(path.join(BASE, "agentbook.log"), "a");
  let agentbook = spawnAgentbook({ env, stdio: ["ignore", log, log] });
  const up = () => until(async () => (await fetch(`${URL_}/api/health`).catch(() => null))?.ok);
  // As its person's browser asks, at `from`: with the Host and Origin it has there.
  const call = (method: string, p: string, body?: unknown, { cookie = me, from = URL_ }: { cookie?: string; from?: string } = {}) =>
    new Promise<Json>((resolve, reject) => {
      const u = new URL(from);
      const text = body === undefined ? "" : JSON.stringify(body);
      const r = http.request({ host: "127.0.0.1", port: PAGE, method, path: p, headers: { host: u.host, origin: u.origin, cookie, ...(text ? { "content-type": "application/json", "content-length": Buffer.byteLength(text) } : {}) } }, async (res) => {
        const chunks: Buffer[] = [];
        for await (const c of res) chunks.push(c as Buffer);
        let data: Json = {};
        try {
          data = JSON.parse(Buffer.concat(chunks).toString());
        } catch {}
        resolve({ status: res.statusCode, set: res.headers["set-cookie"]?.[0] || "", ...data });
      });
      r.on("error", reject);
      r.end(text);
    });
  let me = "";
  const signIn = async (username: string, from = URL_) => call("POST", "/api/auth/test-person", { username }, { cookie: "", from });
  try {
    check(await up(), "an agentbook with no address set starts");
    me = (await signIn("oscar")).set.split(";")[0];
    const before = await call("GET", "/api/phones");
    check(before.address?.can && before.address.at === null, "its page has no address for a phone, and can open one", before);
    const none = await call("POST", "/api/phones/pair", {});
    check(none.status === 409, "so no phone pairs yet", none);
    const pressed = await call("POST", "/api/phones/address", { on: true });
    check(pressed.address?.opening && pressed.address.at === null, "asked to, it starts, and answers at once", pressed);
    const now = await until(async () => {
      const r = await call("GET", "/api/phones");
      return !r.address.opening && r;
    });
    check(now.address.at === at(4443) && now.address.ours && !now.address.error, "then it's open", now);
    const health = await call("GET", "/api/health");
    check(health.phone === at(4443) && !health.address, "its health says so, as the phone's: agentbook for Mac keeps to this computer's own", health);
    const paired = await call("POST", "/api/phones/pair", {});
    check(paired.origin === at(4443) && paired.link?.startsWith("agentbook://pair#v1."), "a phone pairs there, from the page at localhost too", paired);
    const away = await call("GET", "/api/auth/me", undefined, { from: at(4443) });
    check(away.user?.username === "oscar", "the page answers at that name", away);
    check(!/;\s*Secure/i.test((await signIn("oscar")).set) && /;\s*Secure/i.test((await signIn("oscar", at(4443))).set), "signing in works at both: over https alone there, and at localhost as before");
    const guest = (await signIn("ana")).set.split(";")[0];
    const theirs2 = await call("GET", "/api/phones", undefined, { cookie: guest });
    const refused = await call("POST", "/api/phones/address", { on: false }, { cookie: guest });
    check(theirs2.address.can === false && refused.status === 403 && (await call("GET", "/api/phones")).address.at === at(4443), "someone else on the page neither opens nor closes it", { theirs2, refused });

    const settings = () => JSON.parse(fs.readFileSync(path.join(BASE, "home", "cli", "settings.json"), "utf8")) as Json;
    check(settings().page_address?.url === at(4443), "it's in this machine's settings");
    agentbook.kill();
    await until(async () => !(await fetch(`${URL_}/api/health`).catch(() => null)));
    agentbook = spawnAgentbook({ env, stdio: ["ignore", log, log] });
    await up();
    check((await call("GET", "/api/health")).phone === at(4443) && (await call("GET", "/api/phones")).address.ours, "after a restart it's the page's address still");
    const closed = await call("POST", "/api/phones/address", { on: false });
    check(closed.address.at === null && same(ts().serve, OTHERS) && !(await call("GET", "/api/health")).phone && !settings().page_address, "turned off on the page, it's off in Tailscale, and the page is only this machine's again", closed);
    check((await call("GET", "/api/auth/me")).user?.username === "oscar", "with its person signed in at localhost all along");

    // Named by hand, it's as it was: agentbook opens nothing.
    agentbook.kill();
    await until(async () => !(await fetch(`${URL_}/api/health`).catch(() => null)));
    set({});
    agentbook = spawnAgentbook({ env: { ...env, AGENTBOOK_HARNESS_SERVER_URL: "https://studio.example" }, stdio: ["ignore", log, log] });
    await up();
    const named = await call("GET", "/api/phones");
    const noOpen = await call("POST", "/api/phones/address", { on: true });
    check(named.address.at === "https://studio.example" && named.address.can === false && noOpen.status === 409 && !ts().asked, "where AGENTBOOK_SERVER_URL names the address, that's the one, and Tailscale isn't asked a thing", { named, noOpen, asked: ts().asked });
  } finally {
    agentbook.kill();
  }
} finally {
  if (failures && fs.existsSync(path.join(BASE, "agentbook.log"))) console.log(fs.readFileSync(path.join(BASE, "agentbook.log"), "utf8").slice(-3000));
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
