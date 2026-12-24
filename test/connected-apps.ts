#!/usr/bin/env node
// The apps you connect on a whole agentbook (design/connected-apps.md), with stand-ins for Claude and ChatGPT
// (fake-oauth-app.ts) and for tailscale (fake-tailscale.ts): its address on port 443 and no other, sign-in open for a
// while, an app connected with your passkey, reading what needs you, tokens that are traded, run out, are stolen or used
// twice, an app taken off, a restart, and another program on its port.
// Run: node test/connected-apps.ts

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import { DOCS, docHost, oauthApp, type FakeApp } from "./fake-oauth-app.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-apps-")));
const PORT = testPort(7365, 25);
const APPS = PORT + 320;
const BOTS = PORT + 300;
const URL_ = `http://localhost:${PORT}`;
const TS = path.join(HOME, "ts.json");
const TS_BIN = path.join(HOME, "tailscale");
const NAME = "mybox.tail0.ts.net";
const others = { TCP: { 8443: { HTTPS: true } }, Web: { [`${NAME}:8443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:4310" } } } } };
const taken = { TCP: { ...others.TCP, 443: { HTTPS: true } }, Web: { ...others.Web, [`${NAME}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:18789" } } } } };
fs.writeFileSync(TS, JSON.stringify({ serve: taken }));
fs.writeFileSync(TS_BIN, `#!/bin/sh\nexec "${process.execPath}" "${path.join(TEST, "fake-tailscale.ts")}" "$@"\n`, { mode: 0o755 });
const ts = () => JSON.parse(fs.readFileSync(TS, "utf8"));
const setTs = (x: object) => {
  fs.writeFileSync(`${TS}.new`, JSON.stringify({ ...ts(), ...x }));
  fs.renameSync(`${TS}.new`, TS);
};
const docs = { claude: await docHost({ "/oauth/mcp-oauth-client-metadata": DOCS.claude }), chatgpt: await docHost({ "/oauth/client.json": DOCS.chatgpt }) };
const GRACE = 1500;
const env: NodeJS.ProcessEnv = {
  ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_SERVER_URL: URL_, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_BOTS_PORT: String(BOTS), AGENTBOOK_APPS_PORT: String(APPS), AGENTBOOK_TAILSCALE: TS_BIN, FAKE_TAILSCALE: TS, AGENTBOOK_APPS_GRACE_MS: String(GRACE), AGENTBOOK_APPS_ACCESS_MS: "60000",
  AGENTBOOK_APPS_STANDINS: JSON.stringify({ "claude.ai": docs.claude.url, "chatgpt.com": docs.chatgpt.url }),
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_BOTS", "CLAUDE_JOB_DIR"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10e3) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(60);
  }
};
let COOKIE = "";
const ask = async (method: string, p: string, body?: unknown, cookie = COOKIE): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { origin: URL_, ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
};
const get = (p: string, cookie = COOKIE) => ask("GET", p, undefined, cookie);
const post = (p: string, body: unknown = {}, cookie = COOKIE) => ask("POST", p, body, cookie);
const now = () => get("/api/connected-apps");
let serverLog = "";
let server: Agentbook;
async function start(more: NodeJS.ProcessEnv = {}, one = true) {
  server = spawnAgentbook({ env: { ...env, ...(one ? { AGENTBOOK_HARNESS_ONE: "1" } : {}), ...more }, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  await until(async () => (await fetch(`${URL_}/api/health`).catch(() => null))?.ok, 40e3);
}
async function stop() {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  if ((await Promise.race([gone, sleep(30e3).then(() => "late")])) !== "late") return;
  check(false, "agentbook stops when it's told to", serverLog.slice(-1500));
  server.kill("SIGKILL");
}
const REACH = `http://127.0.0.1:${APPS}`;
const answers = async () => (await fetch(`${REACH}/.well-known/oauth-authorization-server`).catch(() => null))?.status ?? 0;
const open443 = () => ts().serve.AllowFunnel?.[`${NAME}:443`] === true && ts().serve.Web[`${NAME}:443`].Handlers["/"].Proxy === `http://127.0.0.1:${APPS}`;
const kept = () => JSON.stringify({ TCP: ts().serve.TCP?.[8443], Web: ts().serve.Web?.[`${NAME}:8443`] }) === JSON.stringify({ TCP: others.TCP[8443], Web: others.Web[`${NAME}:8443`] });
const address = { address: () => `https://${NAME}/mcp`, reach: REACH };
const claude = oauthApp("claude", address);
const chatgpt = oauthApp("chatgpt", address);
const key = makePasskey(-7, "phone");
const site = { origin: URL_, rpId: "localhost" };
const sign = (envelope: Json) => ({ signed: { envelope, sig: signPayload(key, envelope, site) } });
// An app's sign-in up to your agentbook: the request your page shows.
const begun = async (app: FakeApp) => {
  const b = app.begin((await app.discover())!);
  const r = await app.browse(b.url);
  return { b, to: r.to || "", id: r.to?.split("#/connect/")[1] || "" };
};
// Connected with your passkey, as the page does: -> its callback's address.
const approve = async (id: string, control = false) => {
  const first = await post(`/api/connected-apps/requests/${id}`, { control });
  return first.status === 428 ? post(`/api/connected-apps/requests/${id}`, { control, ...sign(first.sign) }) : first;
};
// The whole of it, from Add to its tokens.
const connect = async (app: FakeApp) => {
  const o = await post("/api/connected-apps/open");
  if (o.status !== 200) throw new Error(`open: ${JSON.stringify(o)}`);
  const { b, id } = await begun(app);
  const { code } = app.back(b, (await approve(id)).to);
  return { b, code: code!, tokens: (await app.trade(b, code!)).body as Json };
};
const needs = async (app: FakeApp, token: string) => app.call(token, "tools/call", { name: "needs_you", arguments: {} });

try {
  await start();
  COOKIE = (await post("/api/auth/test-person", { username: "tester" })).cookie;
  await until(async () => (await get("/api/q/side")).order, 20e3);

  /* ---------- before anything's connected ---------- */
  const first = await now();
  check(first.able === true && first.address === null && first.signin === null && !first.apps.length && !first.error, "nothing's connected to begin with", first);
  check((await answers()) === 0 && !ts().asked, "nothing answers, and Tailscale isn't asked a thing");
  const full = await post("/api/connected-apps/open");
  check(full.status === 503 && full.error === "Port 443 is in use on this machine: Tailscale sends the port to 127.0.0.1:18789.", "with something else on port 443, Add says what has it", full);
  check(JSON.stringify(ts().serve) === JSON.stringify(taken) && !ts().asked.some((x: string) => x.startsWith("funnel")), "and changes nothing in Tailscale", ts());
  check(await until(async () => (await answers()) === 0) && (await now()).signin === null, "sign-in stays closed, and nothing is left running");
  setTs({ serve: others, asks: true });
  const unsure = await post("/api/connected-apps/open");
  check(unsure.status === 503 && /^https:\/\/login\.tailscale\.com/.test(unsure.link) && /press Add again/.test(unsure.error), "Tailscale's own approval comes first, with where to give it", unsure);
  setTs({ asks: false });

  /* ---------- sign-in open ---------- */
  const opened = await post("/api/connected-apps/open");
  const left = Date.parse(opened.signin) - Date.now();
  check(opened.status === 200 && opened.address === `https://${NAME}/mcp` && left > 590e3 && left <= 600e3, "Add opens the address and sign-in, for ten minutes", opened);
  check(open443() && kept() && Object.keys(ts().serve.AllowFunnel).length === 1, "on port 443 alone, leading to the program apart", ts().serve);
  const { b, to, id } = await begun(claude);
  check(to.startsWith(`${URL_}/#/connect/`) && id.length >= 32, "Claude's sign-in goes to your own agentbook", to);

  /* ---------- connecting it takes you, and your passkey ---------- */
  const at = `/api/connected-apps/requests/${id}`;
  check((await get(at, "")).status === 401 && (await post(at, {}, "")).status === 401, "nobody signed out sees the request, or answers it");
  const guest = (await post("/api/auth/test-person", { username: "guest" }, "")).cookie;
  check((await get(at, guest)).status === 403 && (await post(at, {}, guest)).status === 403 && (await get("/api/connected-apps", guest)).status === 403 && (await post("/api/connected-apps/open", {}, guest)).status === 403, "nor anyone else on this page");
  const seen = await get(at);
  const machine = (await get("/api/devices")).devices[0].name as string;
  check(seen.request?.name === "Claude" && seen.request.client === DOCS.claude.client_id && seen.machine === machine && seen.passkey === false && seen.kept === false && seen.origin === URL_, "you see which app it is, and that you have no passkey yet", seen);
  const without = await post(at);
  check(without.status === 409 && without.passkey === false && !without.to, "with no passkey, it can't be connected at all", without);
  const o = await post("/api/passkeys/options");
  const added = await post("/api/passkeys", { id: key.record.id, alg: key.record.alg, spki: key.record.spki, name: "phone", clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: URL_ })).toString("base64url") });
  check(added.status === 200, "you make a passkey", added);
  // A bot of yours, for later: adding one takes a signature once this machine keeps your passkey.
  const bot = await post("/api/bots", { name: "Scout", maker: "grok" });
  const knows = await get(at);
  check(knows.passkey === true && knows.kept === false && knows.origin === URL_, "the one on your list counts, signed on this page's own address", knows);
  const bare = await post(at);
  check(bare.status === 428 && bare.sign.kind === "app.connect" && bare.sign.app === "Claude" && bare.sign.request === id && bare.sign.control === false && !bare.to, "a click isn't enough: your passkey signs which app, and what it may do", bare);
  const more = await post(at, { control: true, ...sign(bare.sign) });
  const other = await post(at, sign({ ...bare.sign, request: "another" }));
  const stranger = makePasskey(-7, "stranger");
  const theirs = await post(at, { signed: { envelope: bare.sign, sig: signPayload(stranger, bare.sign, site) } });
  check([more, other, theirs].every((r) => r.status === 403 && !r.to), "what you signed for reading doesn't allow control, nor another request, nor does another passkey do", [more, other, theirs]);
  // Someone with your session, and no passkey of yours: they add one of their own to the page.
  const o2 = await post("/api/passkeys/options");
  const theirKey = await post("/api/passkeys", { id: stranger.record.id, alg: stranger.record.alg, spki: stranger.record.spki, name: "theirs", clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o2.challenge, origin: URL_ })).toString("base64url") });
  const sneaked = await post(at, { signed: { envelope: bare.sign, sig: signPayload(stranger, bare.sign, site) } });
  check(theirKey.passkey.waiting === true && sneaked.status === 403 && !sneaked.to, "a passkey added with a stolen session connects nothing: it waits for yours, and this machine doesn't keep it", [theirKey, sneaked]);
  // What you sign on the apps' own address, which has the page's host name, sent as if it came from there.
  const lured = await new Promise<{ status: number; text: string }>((r) => {
    const body = JSON.stringify({ signed: { envelope: bare.sign, sig: signPayload(key, bare.sign, { origin: REACH.replace("127.0.0.1", "localhost"), rpId: "localhost" }) } });
    const q = http.request({ host: "127.0.0.1", port: PORT, method: "POST", path: at, headers: { host: `localhost:${APPS}`, origin: `http://localhost:${APPS}`, cookie: COOKIE, "content-type": "application/json" } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => r({ status: res.statusCode || 0, text }));
    });
    q.end(body);
  });
  check(lured.status === 403 && /signed on/.test(lured.text), "nor does what your passkey signed on the apps' address", lured);
  const yes = await post(at, sign(bare.sign));
  check(yes.status === 200 && yes.to.startsWith(`${DOCS.claude.redirect_uris[0]}?`), "signed, your browser goes back to Claude", yes);
  const { code } = claude.back(b, yes.to);
  check(/^abc_/.test(code || "") && (await post(at, sign(bare.sign))).status === 404, "with a code, for this sign-in, once");
  check(!(await now()).apps.length, "Claude isn't connected until the code is traded");

  /* ---------- the code ---------- */
  const thief = claude.begin((await claude.discover())!);
  const stolen = await claude.trade({ ...b, verifier: thief.verifier }, code!);
  check(stolen.status === 400 && stolen.body.error === "invalid_grant", "a code is no good to whoever didn't begin the sign-in", stolen.body);
  check((await claude.trade(b, code!)).body?.error === "invalid_grant", "and it's gone once someone tried");
  const second = await begun(claude);
  const no = await post(`/api/connected-apps/requests/${second.id}`, { refuse: true });
  check(claude.back(second.b, no.to).error === "access_denied", "you can say no, and Claude hears so", no);
  const third = await begun(claude);
  const c3 = claude.back(third.b, (await approve(third.id)).to).code!;
  check((await claude.trade(third.b, c3, { client_id: DOCS.chatgpt.client_id })).body?.error === "invalid_grant", "nor is a code any good to another app");
  const fourth = await begun(claude);
  const c4 = claude.back(fourth.b, (await approve(fourth.id)).to).code!;
  const got = await claude.trade(fourth.b, c4);
  let t = got.body as Json;
  check(got.status === 200 && t.token_type === "Bearer" && t.expires_in === 60 && /^aba_/.test(t.access_token) && /^abr_/.test(t.refresh_token), "traded by Claude itself, it's connected", got.body);
  const list = await now();
  check(list.signin === null && list.apps.length === 1 && list.apps[0].name === "Claude" && list.apps[0].control === false && list.apps[0].used === null, "it's on your list, only reading, and sign-in is closed again", list);
  check((await claude.browse(fourth.b.url)).status === 404 && (await answers()) === 200, "no other app gets in, and Claude can still call");
  const files = ["storage.db", "storage.db-wal"].map((f) => path.join(HOME, f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f).toString("latin1")).join("");
  check(files.includes("connected_apps") && !files.includes(t.access_token) && !files.includes(t.refresh_token) && !files.includes(c4), "its tokens aren't in the database, only their hashes");
  check(!/ab[acr]_[\w-]{10,}/.test(serverLog), "nor in the log");

  /* ---------- what it can do ---------- */
  const tools = (await claude.call(t.access_token, "tools/list")).body?.result?.tools;
  check(tools?.length === 1 && tools[0].name === "needs_you" && tools[0].annotations.readOnlyHint === true && (await now()).controls === false, "one tool, which only reads", tools);
  const none = (await needs(claude, t.access_token)).body?.result;
  check(none?.content[0].text === "Nothing waits for them." && !none.isError, "with nothing waiting, it says so", none);
  // A bot of yours that asks, and a post with buttons.
  const asBot = (tool: string, fields: Record<string, string>[] | [string, string][]) => fetch(`http://127.0.0.1:${BOTS}/v1/${tool}`, { method: "POST", headers: { authorization: `Bearer ${bot.key}` }, body: new URLSearchParams(fields as [string, string][]) }).then(async (r) => ({ status: r.status, text: await r.text() }));
  await until(async () => (await fetch(`http://127.0.0.1:${BOTS}/bot`).catch(() => null))?.ok);
  await asBot("set_up", [["bot", "Scout"]]);
  const asked = await asBot("ask", [["bot", "Scout"], ["question", "Ship the blue one?"], ["choices", "Yes, ship"], ["choices", "Not yet"]]);
  const source = await post("/api/sources", { name: "Nightly" });
  const posted = await fetch(`${URL_}/api/source/posts`, { method: "POST", headers: { authorization: `Bearer ${source.key}`, "content-type": "application/json" }, body: JSON.stringify({ title: "Build 42 is red", text: "Two tests failed.", buttons: [{ label: "Retry" }, { label: "Skip" }] }) }).then((r) => r.json() as Promise<Json>);
  let waits = "";
  for (let i = 0; i < 10 && !(/Ship the blue one/.test(waits) && /Build 42/.test(waits)); i++) {
    if (i) await sleep(500);
    waits = (await needs(claude, t.access_token)).body?.result?.content[0].text || "";
  }
  check(waits && /^2 wait for them\./.test(waits) && /Asks: Ship the blue one\?/.test(waits) && /Answers: Yes, ship \/ Not yet/.test(waits) && /Scout/.test(waits), "what your agents ask is there, with who asks and the answers", [waits, asked, posted]);
  check(/Build 42 is red/.test(waits) && /Answers: Retry \/ Skip/.test(waits) && waits.includes(`${URL_}/#/threads/`), "and so is a post that asks, each with its link", waits);
  const app1 = (await now()).apps[0];
  const calls = (await get(`/api/connected-apps/${app1.id}/calls`)).calls;
  check(app1.used && app1.calls_today === calls.length && calls.length >= 2 && calls.every((x: Json) => x.tool === "needs_you" && x.title === "What needs you" && x.error === null), "every call is on its log", [app1, calls]);
  const page = await fetch(`${URL_}/api/q/feed`, { headers: { authorization: `Bearer ${t.access_token}` } });
  check(page.status === 401, "its token opens nothing on your page itself");

  /* ---------- refresh tokens ---------- */
  const r1 = await claude.refresh(fourth.b, t.refresh_token);
  check(r1.status === 200 && r1.body.refresh_token !== t.refresh_token && (await needs(claude, r1.body.access_token)).status === 200, "a refresh token gets new tokens, once");
  const again = await claude.refresh(fourth.b, t.refresh_token);
  check(again.status === 200 && (await now()).apps[0].ended === null, "asked again at once, as an app that didn't hear does, it still counts", again.body);
  check((await claude.refresh(fourth.b, r1.body.refresh_token, { client_id: DOCS.chatgpt.client_id })).body?.error === "invalid_grant" && (await claude.refresh(fourth.b, r1.body.refresh_token, { resource: "https://other.example/mcp" })).body?.error === "invalid_target" && (await claude.refresh(fourth.b, r1.body.access_token)).body?.error === "invalid_grant", "not for another app, or another server, nor is an access token one");
  const r2 = await claude.refresh(fourth.b, r1.body.refresh_token);
  await sleep(GRACE + 300);
  const late = await claude.refresh(fourth.b, r1.body.refresh_token);
  const cutOff = (await now()).apps[0];
  check(late.body?.error === "invalid_grant" && cutOff.ended === "An old token was used again.", "used again later, someone has a copy: the app is cut off", [late.body, cutOff]);
  check((await claude.call(r2.body.access_token, "ping")).status !== 200 && (await claude.refresh(fourth.b, r2.body.refresh_token).catch(() => ({ status: 0 }))).status !== 200, "every token with it");
  check(await until(async () => !open443() && (await answers()) === 0), "and with no app left, the address is off the internet and nothing answers", ts().serve);
  check(kept(), "everything else Tailscale serves is as it was", ts().serve);

  /* ---------- a code used twice ---------- */
  const x = await connect(claude);
  check((await needs(claude, x.tokens.access_token)).status === 200 && open443(), "connected again, it's a new one", x.tokens);
  const replay = await claude.trade(x.b, x.code);
  check(replay.body?.error === "invalid_grant" && (await now()).apps.at(-1).ended === "The sign-in was used twice.", "a code used twice cuts off the app that got in with it", [replay.body, (await now()).apps]);
  for (const a of (await now()).apps) await post(`/api/connected-apps/${a.id}/remove`);
  check(!(await now()).apps.length && (await until(() => !open443())), "taken off your list, they're gone");

  /* ---------- two apps ---------- */
  const one = await connect(claude);
  const two = await connect(chatgpt);
  check((await now()).apps.map((a: Json) => a.name).join() === "Claude,ChatGPT" && (await needs(claude, one.tokens.access_token)).status === 200 && (await needs(chatgpt, two.tokens.access_token)).status === 200, "ChatGPT connects the same way, beside Claude", await now());
  const gpt = (await now()).apps[1];
  const wider = await post(`/api/connected-apps/${gpt.id}`, { control: true });
  check(wider.status === 428 && wider.sign.kind === "app.control" && (await now()).apps[1].control === false, "letting it do more takes your passkey", wider);
  check((await post(`/api/connected-apps/${gpt.id}`, { control: true, ...sign(wider.sign) })).app?.control === true && (await post(`/api/connected-apps/${gpt.id}`, { control: false })).app?.control === false, "taking that back doesn't");
  check((await post(`/api/connected-apps/${gpt.id}/remove`, {}, guest)).status === 403, "nobody else takes an app off");
  const gone = await post(`/api/connected-apps/${gpt.id}/remove`);
  check(gone.apps.length === 1 && (await chatgpt.call(two.tokens.access_token, "ping")).status === 401 && (await chatgpt.refresh(two.b, two.tokens.refresh_token)).status === 400, "removed, its tokens are dead at once", gone);
  check((await needs(claude, one.tokens.access_token)).status === 200 && open443(), "and Claude's go on");
  await post("/api/connected-apps/open");
  const [g1, g2] = [await begun(chatgpt), await begun(chatgpt)];
  const [k1, k2] = [chatgpt.back(g1.b, (await approve(g1.id)).to).code!, chatgpt.back(g2.b, (await approve(g2.id)).to).code!];
  const [in1, in2] = [await chatgpt.trade(g1.b, k1), await chatgpt.trade(g2.b, k2)];
  check(in1.status === 200 && in2.status === 400 && (await now()).apps.length === 2, "one app for each time you press Add, whatever you approved", [in1.body, in2.body]);
  const many: number[] = [];
  for (let i = 0, r = in1.body as Json; i < 12; i++) {
    const n = await chatgpt.refresh(g1.b, r.refresh_token);
    many.push(n.status);
    if (n.status === 200) r = n.body as Json;
  }
  check(many.join() === [...Array(10).fill(200), 429, 429].join(), "an app gets so many new tokens a minute, and no more", many);
  await post(`/api/connected-apps/${(await now()).apps[1].id}/remove`);
  await post("/api/connected-apps/open");
  const g3 = await begun(chatgpt);
  const k3 = chatgpt.back(g3.b, (await approve(g3.id)).to).code!;
  await post("/api/connected-apps/close");
  check((await chatgpt.trade(g3.b, k3)).status === 400 && (await now()).apps.length === 1, "once you close sign-in, what you approved and nobody used yet is no good");
  setTs({ slow: 1200 });
  const slowly = post("/api/connected-apps/open");
  await until(() => ts().asked.at(-1).startsWith("funnel --bg") || ts().asked.at(-1) === "status --json");
  await post("/api/connected-apps/close");
  await slowly;
  setTs({ slow: 0 });
  check((await now()).signin === null && open443(), "closed while Tailscale was still opening the address, sign-in stays closed", await now());
  // Once this machine keeps passkeys, those are the ones, on the page it keeps them for.
  const pinned = await post(`/api/machines/${encodeURIComponent(machine)}/signing`, { on: true, origin: URL_, rp_id: "localhost" });
  await post("/api/connected-apps/open");
  const g4 = await begun(chatgpt);
  const kept4 = await get(`/api/connected-apps/requests/${g4.id}`);
  check(pinned.signs === true && kept4.kept === true && kept4.passkey === true && kept4.origin === URL_, "where this machine keeps your passkeys, those connect an app", [pinned, kept4]);
  await post(`/api/connected-apps/requests/${g4.id}`, { refuse: true });
  const answered = await get(`/api/connected-apps/requests/${g4.id}`);
  check(answered.status === 404 && answered.error === "That sign-in was answered already. Start again from the app.", "a sign-in answered already says so, while sign-in is still open", answered);
  await post("/api/connected-apps/close");

  /* ---------- a restart, with short times ---------- */
  await stop();
  check((await answers()) === 0, "stopped, nothing answers on its port");
  const SIGNIN = 4000;
  await start({ AGENTBOOK_APPS_SIGNIN_MS: String(SIGNIN), AGENTBOOK_APPS_ACCESS_MS: "1200" });
  check((await until(answers)) === 200 && (await needs(claude, one.tokens.access_token)).status === 200, "started again, Claude's still connected", await now());
  const short = await claude.refresh(one.b, one.tokens.refresh_token);
  check((await claude.call(short.body.access_token, "ping")).status === 200, "a new token works");
  await sleep(1300);
  const old = await claude.call(short.body.access_token, "ping");
  check(old.status === 401 && /invalid_token/.test(old.headers.get("www-authenticate") || "") && (await claude.refresh(one.b, short.body.refresh_token)).status === 200, "until it runs out, and Claude gets the next");
  setTs({ serve: { ...ts().serve, AllowFunnel: {} } });

  /* ---------- its program stopped, and another on its port ---------- */
  const pid = () => execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n").find((l) => l.includes(path.join("appserver", "main.ts")) && l.includes(HOME))?.trim().split(" ")[0];
  setTs({ serve: { ...ts().serve, AllowFunnel: { [`${NAME}:443`]: true } } });
  const was = pid();
  process.kill(Number(was), "SIGKILL");
  check((await until(async () => (await answers()) === 200 && pid() !== was, 15e3)), "when its program stops, it starts again", serverLog.slice(-600));
  const squat = http.createServer((_, res) => res.end("another program's"));
  process.kill(Number(pid()), "SIGKILL");
  await until(() => new Promise<boolean>((r) => squat.once("error", () => r(false)).listen(APPS, "127.0.0.1", () => r(true))));
  check((await until(async () => !(await now()).address, 40e3)) && !open443() && /in use by another program, so agentbook turned the public address off/.test((await now()).error), "with another program on its port, the address goes, so it never leads there", await now());
  await new Promise<void>((r) => (squat.close(() => r()), squat.closeAllConnections()));
  const back = await until(async () => ((r) => (r.status === 200 ? r : null))(await post("/api/connected-apps/open")), 20e3);
  check(back && !back.error && open443(), "and Add opens it again", back || (await now()));

  /* ---------- sign-in nobody finished ---------- */
  for (const a of (await now()).apps) await post(`/api/connected-apps/${a.id}/remove`);
  const pending = await begun(claude);
  check(!!pending.id && (await until(async () => (await now()).signin === null, SIGNIN + 4000)), "sign-in closes by itself");
  check((await get(`/api/connected-apps/requests/${pending.id}`)).status === 404 && (await post(`/api/connected-apps/requests/${pending.id}`)).status === 404, "and whoever was still signing in starts over");
  check((await until(async () => !open443() && (await answers()) === 0)) && kept() && !pid(), "with nothing connected, it's off the internet and the program is gone", [ts().serve, pid()]);
  await post("/api/connected-apps/open");
  const closed = await post("/api/connected-apps/close");
  check(closed.signin === null && (await until(() => !open443())), "or you close it");
  await stop();

  /* ---------- its port changed, and a stop in the middle of Add ---------- */
  await start();
  const y = await connect(claude);
  await stop();
  const MOVED = APPS + 1;
  // At 127.0.0.1, as `agentbook login` has it, where a browser has no passkeys: sign-in goes to localhost.
  await start({ AGENTBOOK_APPS_PORT: String(MOVED), AGENTBOOK_SERVER_URL: `http://127.0.0.1:${PORT}` });
  const moved = await until(async () => ((s) => (s.error ? s : null))(await now()));
  check(moved?.error === `Apps answer on port ${MOVED} now, and the address still leads to port ${APPS}. Press Add again.`, "on another port, it says the address leads to the old one", moved);
  const onto = await post("/api/connected-apps/open");
  check(onto.status === 200 && !onto.error && ts().serve.Web[`${NAME}:443`].Handlers["/"].Proxy === `http://127.0.0.1:${MOVED}` && kept(), "and Add moves it", [onto, ts().serve]);
  const local = await begun(oauthApp("claude", { ...address, reach: `http://127.0.0.1:${MOVED}` }));
  check(local.to.startsWith(`${URL_}/#/connect/`), "a page at 127.0.0.1 has an app's sign-in come to localhost", local.to);
  for (const a of (await now()).apps) await post(`/api/connected-apps/${a.id}/remove`);
  await post("/api/connected-apps/close");
  await until(async () => !(await now()).address && !ts().serve.AllowFunnel?.[`${NAME}:443`]);
  check(!!y && kept(), "then off again, the rest as it was", ts().serve);
  await stop();
  // As a stop leaves it, with Tailscale's part done and agentbook's not.
  const db = new DatabaseSync(path.join(HOME, "storage.db"));
  check(!(db.prepare("select count(*) n from app_opening").get() as { n: number }).n && !(db.prepare("select count(*) n from app_address").get() as { n: number }).n, "nothing's kept of it once it's off");
  db.prepare("insert into app_opening (one, target) values (1, ?)").run(APPS);
  db.close();
  setTs({ serve: { TCP: { ...others.TCP, 443: { HTTPS: true } }, Web: { ...others.Web, [`${NAME}:443`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${APPS}` } } } }, AllowFunnel: { [`${NAME}:443`]: true } } });
  await start();
  check((await until(async () => !open443() && (await answers()) === 0)) && kept() && !(await now()).error, "stopped while it opened the address, it turns it off as it starts", [ts().serve, await now()]);
  await stop();

  /* ---------- a page on its own ---------- */
  COOKIE = "";
  await start({ AGENTBOOK_HOME: path.join(HOME, "alone") }, false);
  COOKIE = (await post("/api/auth/test-person", { username: "tester" })).cookie;
  const alone = await now();
  const cant = await post("/api/connected-apps/open");
  check(alone.able === false && cant.status === 409 && /without agentbook-cli/.test(cant.error), "a page running without agentbook-cli connects none, and says why", [alone, cant]);
} catch (e) {
  check(false, "the test ran to its end", `${e.stack}\n${e.cause?.stack || ""}\n${serverLog.slice(-2500)}`);
} finally {
  await stop();
  for (const d of Object.values(docs)) d.close();
  if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
