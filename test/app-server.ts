#!/usr/bin/env node
// The app server alone (plugin/appserver/): what it answers the apps you connect and anyone else, with this test in the
// page's place on the pipe. Closed, all of it is a 404; open, an app finds out how to sign in, and only Claude and
// ChatGPT, by the document each has about itself, sent back only where that says; a call needs a token it was told of;
// every route agentbook has is a 404; and the process can't read or write outside its folder, start a program or a
// worker, make code from a string, or see agentbook's environment.
// Run: node test/app-server.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnApart } from "../plugin/apart/spawn.ts";
import { appServerArgs, spawnAppServer } from "../plugin/appserver/spawn.ts";
import { appOf, AT_ONCE, backOk, CALLS_A_MINUTE, hashToken } from "../plugin/shared/connected-apps/wire.ts";
import type { AppAsk, AppTool, ToAppServer } from "../plugin/shared/connected-apps/wire.ts";
import { DOCS, docHost, oauthApp } from "./fake-oauth-app.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-app-server-")));
const BASE = "https://mybox.tail0.ts.net";
const asks: AppAsk[] = [];
const lines: string[] = [];
let port = 0;
let held: AppAsk[] = [];
let hold = false;
let tokenAnswer: { status: number; body: Record<string, unknown> } = { status: 200, body: { access_token: "x" } };
const server = spawnAppServer({
  dir: path.join(DIR, "server"),
  log: (l) => void lines.push(l),
  heard(m) {
    if (m.t === "up") port = m.port;
    if (!("id" in m)) return;
    asks.push(m);
    if (hold) return void held.push(m);
    if (m.t === "signin") server.tell({ t: "answer", id: m.id, to: "https://mybox.tail0.ts.net:4410/#/connect/abc" });
    if (m.t === "token") server.tell({ t: "answer", id: m.id, ...tokenAnswer });
    if (m.t === "call") server.tell({ t: "answer", id: m.id, text: m.args.odd ? "a\u2028b" : `did ${m.tool}`, error: m.args.bad === true });
  },
});
const claude = await docHost({
  "/oauth/mcp-oauth-client-metadata": DOCS.claude,
  "/oauth/claude-code": { client_id: "https://claude.ai/oauth/claude-code", redirect_uris: ["http://localhost/callback"] },
  "/oauth/liar": { ...DOCS.claude, redirect_uris: ["https://evil.example/cb"] },
  "/oauth/away": { client_id: "https://claude.ai/oauth/away", redirect_uris: ["https://evil.example/cb"] },
  "/oauth/moved": (_, res) => void res.writeHead(302, { location: "/oauth/mcp-oauth-client-metadata" }).end(),
  "/oauth/huge": (_, res) => void res.writeHead(200, { "content-type": "application/json" }).end(`{"x":"${"x".repeat(200_000)}"}`),
  "/oauth/page": (_, res) => void res.writeHead(200, { "content-type": "text/html" }).end(JSON.stringify({ client_id: "https://claude.ai/oauth/page", redirect_uris: DOCS.claude.redirect_uris })),
});
const chatgpt = await docHost({ "/oauth/client.json": DOCS.chatgpt });
const TOOLS: AppTool[] = [{ name: "needs_you", title: "T", description: "D", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: false } }];
server.tell({ t: "start", port: 0, tools: TOOLS, instructions: "Hello.", version: "9.9", standins: { "claude.ai": claude.url, "chatgpt.com": chatgpt.url } });
const TOKEN = "aba_good";
const state = (over: Partial<Extract<ToAppServer, { t: "state" }>> = {}) => server.tell({ t: "state", base: BASE, signin: 0, apps: false, tokens: [], ...over });
for (let i = 0; i < 100 && !port; i++) await sleep(50);
const URL_ = `http://127.0.0.1:${port}`;
// Straight over http, so a path goes as it is. `cookie` as a browser sends its own page's to any port of one name.
const raw = (method: string, p: string, headers: Record<string, string> = {}, body = "") =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, text }));
    });
    r.on("error", () => resolve({ status: 0, headers: {}, text: "" })).end(body);
  });
// What the server was told last is in by the time it answers this.
const settled = async (want: boolean) => {
  for (let i = 0; i < 100 && ((await raw("GET", "/.well-known/oauth-authorization-server")).status === 200) !== want; i++) await sleep(20);
};

try {
  check(port > 0, "it answers on a port of this machine's");

  /* ---------- closed ---------- */
  const OWN = ["GET /.well-known/oauth-protected-resource", "GET /.well-known/oauth-protected-resource/mcp", "GET /.well-known/oauth-authorization-server", "GET /authorize", "POST /token", "POST /mcp", "GET /mcp", "DELETE /mcp"];
  const open = async (list: string[]) => {
    const out: string[] = [];
    for (const r of list) {
      const [method, p] = r.split(" ");
      const a = await raw(method, p, { authorization: `Bearer ${TOKEN}` });
      if (a.status !== 404 || a.text !== "Nothing here.\n") out.push(`${r} ${a.status}`);
    }
    return out;
  };
  check(!(await open(OWN)).length, "before it has an address, all of it is a 404", await open(OWN));
  state();
  await sleep(100);
  check(!(await open(OWN)).length && !asks.length, "with sign-in closed and no app connected, all of it is a 404", await open(OWN));

  /* ---------- finding out how to sign in ---------- */
  const signin = Date.now() + 60e3;
  state({ signin });
  await settled(true);
  const app = oauthApp("claude", { address: () => `${BASE}/mcp`, reach: URL_ });
  const gpt = oauthApp("chatgpt", { address: () => `${BASE}/mcp`, reach: URL_ });
  const found = (await app.discover())!;
  check(found?.resource === `${BASE}/mcp` && found.as.authorization_endpoint === `${BASE}/authorize`, "open, Claude finds where and how to sign in from the address alone", found);
  check(!!(await gpt.discover()), "and so does ChatGPT, which wants more of the server");
  const evil = await raw("GET", "/.well-known/oauth-authorization-server", { host: "evil.example", "x-forwarded-host": "evil.example" });
  check(JSON.parse(evil.text).issuer === BASE && !evil.text.includes("evil"), "the addresses in it are its own, whatever name a request came by");
  check(!found.as.registration_endpoint, "no app can register itself");

  /* ---------- whose sign-in it is ---------- */
  check(appOf(DOCS.claude.client_id)?.name === "Claude" && appOf(DOCS.chatgpt.client_id)?.name === "ChatGPT", "an app is known by its client document's address");
  const not = ["https://evil.example/oauth/client.json", "https://claude.ai.evil.example/oauth/x", "http://claude.ai/oauth/x", "https://claude.ai:8443/oauth/x", "https://claude.ai@evil.example/oauth/x", "https://claude.ai/public/artifacts/x", "https://claude.ai/oauth/../public/x", "https://claude.ai/oauth/x?y=1", "https://constructor/oauth/x", "claude", ""];
  check(!not.some((x) => appOf(x)), "and by no other address", not.filter((x) => appOf(x)));
  check(!["http://claude.ai/cb", "https://evil.example/cb", "http://localhost/callback", "https://claude.ai:444/cb", "https://x@claude.ai/cb", "https://chatgpt.com/cb"].some((x) => backOk(appOf(DOCS.claude.client_id)!, x)), "Claude's sign-in comes back to Claude, and nowhere else");
  const go = async (over: Record<string, string> = {}, more = "") => app.browse(app.begin(found, over).url + more);
  const strangers = await Promise.all([go({ client_id: "https://evil.example/oauth/client.json" }), go({ client_id: "" }), go({ client_id: "abk_x" })]);
  check(strangers.every((r) => r.status === 400 && !r.to && /connects Claude and ChatGPT/.test(r.text)) && !claude.asked.length, "any other app is told no, and nothing is fetched for it", strangers);
  const wrong = { elsewhere: await go({ redirect_uri: "https://evil.example/cb" }), none: await go({ redirect_uri: "" }), near: await go({ redirect_uri: `${DOCS.claude.redirect_uris[0]}/x` }), away: await go({ client_id: "https://claude.ai/oauth/away", redirect_uri: "https://evil.example/cb" }), code: await go({ client_id: "https://claude.ai/oauth/claude-code", redirect_uri: "http://localhost/callback" }) };
  check(Object.values(wrong).every((r) => r.status === 400 && !r.to), "an address that isn't the app's own gets nothing, even one its document has", wrong);
  const docs = await Promise.all(["liar", "moved", "huge", "page", "none"].map((x) => go({ client_id: `https://claude.ai/oauth/${x}` })));
  check(docs.every((r) => r.status === 502 && !r.to) && claude.asked.length < 12, "nor does one whose document names another, sends it on, is huge, isn't JSON or isn't there", docs);

  /* ---------- a sign-in ---------- */
  const before = asks.length;
  const b = app.begin(found);
  const sent = await app.browse(b.url);
  const heard = asks.at(-1) as Extract<AppAsk, { t: "signin" }>;
  check(sent.status === 302 && sent.to === "https://mybox.tail0.ts.net:4410/#/connect/abc" && asks.length === before + 1, "Claude's person goes on to their own agentbook", sent);
  check(heard.client === DOCS.claude.client_id && heard.redirect === DOCS.claude.redirect_uris[0] && heard.state === b.state && heard.challenge.length === 43, "which hears who asks and where to send them back", heard);
  const asked = claude.asked.filter((x) => x === "/oauth/mcp-oauth-client-metadata").length;
  check(asked === 1, "its document is read once for a few minutes", asked);
  const errorOf = async (over: Record<string, string>) => {
    const x = app.begin(found, over);
    const r = await app.browse(x.url);
    return r.to ? app.back(x, r.to).error : r.status;
  };
  check((await errorOf({ code_challenge: "" })) === "invalid_request" && (await errorOf({ code_challenge_method: "plain" })) === "invalid_request", "without PKCE (S256), Claude hears no");
  check((await errorOf({ resource: "https://other.example/mcp" })) === "invalid_target" && (await errorOf({ response_type: "token" })) === "unsupported_response_type", "nor for another server's address, or another kind of sign-in");
  check((await go({}, "&state=two")).status === 400 && asks.length === before + 1, "a field sent twice is refused, and none of these reached agentbook");

  /* ---------- tokens ---------- */
  const traded = await app.trade(b, "abc_1", { client_secret: "x", extra: "y" });
  const t = asks.at(-1) as Extract<AppAsk, { t: "token" }>;
  check(traded.status === 200 && traded.body.access_token === "x" && traded.headers.get("cache-control") === "no-store", "a code goes to agentbook, and its answer comes back uncached", traded.body);
  check(t.ask.code === "abc_1" && t.ask.code_verifier === b.verifier && !("extra" in t.ask) && !("client_secret" in t.ask), "with only the fields it knows", t.ask);
  tokenAnswer = { status: 400, body: { error: "invalid_grant" } };
  const bad = await app.refresh(b, "abr_x");
  check(bad.status === 400 && bad.body.error === "invalid_grant", "a no comes back as one", bad.body);
  const n = asks.length;
  const json = await fetch(`${URL_}/token`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const twice = await raw("POST", "/token", { "content-type": "application/x-www-form-urlencoded" }, "grant_type=refresh_token&refresh_token=a&refresh_token=b");
  check(json.status === 400 && twice.status === 400 && asks.length === n, "only a form, each field once");
  check((await raw("POST", "/token", { "content-type": "application/x-www-form-urlencoded" }, `code=${"x".repeat(20_000)}`)).status === 413, "and not a huge one");

  /* ---------- calls ---------- */
  const none = await app.call("aba_wrong", "tools/list");
  check(none.status === 401 && /error="invalid_token"/.test(none.headers.get("www-authenticate") || ""), "a token it wasn't told of is no better than none");
  const token = (name: string, until = Date.now() + 60e3) => ({ hash: hashToken(name), app: name, until });
  state({ apps: true, tokens: [token(TOKEN), token("aba_old", Date.now() - 1), token("aba_busy"), token("aba_many")] });
  for (let i = 0; i < 50 && (await app.call(TOKEN, "ping")).status !== 200; i++) await sleep(20);
  const init = await app.call(TOKEN, "initialize", { protocolVersion: "2025-11-25" });
  check(init.body?.result?.serverInfo?.name === "agentbook" && init.body.result.instructions === "Hello.", "with one, it's an MCP server", init.body);
  const list = (await app.call(TOKEN, "tools/list")).body?.result?.tools as Json[];
  check(list?.length === 1 && list[0].name === "needs_you" && list[0].annotations.readOnlyHint === true, "with the page's tools, each saying whether it only reads", list);
  const did = await app.call(TOKEN, "tools/call", { name: "needs_you", arguments: { a: 1 } });
  const c = asks.at(-1) as Extract<AppAsk, { t: "call" }>;
  check(did.body?.result?.content?.[0]?.text === "did needs_you" && c.token === hashToken(TOKEN) && c.args.a === 1 && !JSON.stringify(c).includes(TOKEN), "a call goes to agentbook with the token's hash, never the token", c);
  check((await app.call(TOKEN, "tools/call", { name: "needs_you", arguments: { bad: true } })).body?.result?.isError === true, "a refusal says it's one");
  check((await app.call(TOKEN, "tools/call", { name: "needs_you", arguments: { odd: true } })).body?.result?.content?.[0]?.text === "a\u2028b", "an answer with a line separator in what someone wrote comes whole");
  const m = asks.length;
  check((await app.call(TOKEN, "tools/call", { name: "ab_vault" })).body?.result?.isError && asks.length === m, "a tool it doesn't have never reaches agentbook");
  check((await app.call("aba_old", "ping")).status === 401, "a token that ran out is none");
  check((await raw("GET", "/mcp", { authorization: `Bearer ${TOKEN}` })).status === 405, "no stream to open");
  const from = async (origin: string) => (await raw("POST", "/mcp", { origin, authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }))).status;
  check((await from("https://evil.example")) === 403 && (await from("null")) === 403 && (await from("https://claude.ai")) === 200, "another site's page can't call, with a token or not");

  /* ---------- sign-in closed, an app connected ---------- */
  const shut = await app.browse(app.begin(found).url);
  check(shut.status === 404 && /Sign-in is closed/.test(shut.text), "sign-in closed, an app that tries hears so", shut);
  check(!!(await app.discover()) && (await app.refresh(b, "abr_x")).status === 400, "and one that's connected can still get new tokens");

  /* ---------- nothing else ---------- */
  const routes = new Set<string>();
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) walk(path.join(d, f.name));
      else if (f.name.endsWith(".ts")) for (const x of fs.readFileSync(path.join(d, f.name), "utf8").matchAll(/(?:route|own)\(\s*"([A-Z]+)",\s*["`](\/[^"`]*)["`]/g)) routes.add(`${x[1]} ${x[2].replace(/\$\{[^}]*\}/g, "x").replace(/:\w+/g, "x")}`);
    }
  };
  walk(path.join(REPO, "server"));
  walk(path.join(REPO, "plugin", "cli"));
  const k = asks.length;
  const got = await open([...routes, "GET /", "GET /app.js", "POST /", "GET /api/live/ws", "GET /mcp/", "POST /mcp/x", "POST /register", "GET /token/..", "GET /.well-known/openid-configuration", "GET /.well-known/../api/auth/me", "GET /%2e%2e/api/auth/me", "GET /connect/abc"]);
  check(routes.size > 300 && routes.has("POST /api/connected-apps/open") && !got.length && asks.length === k, `each of agentbook's ${routes.size} own addresses is a 404, with a token or not`, got);
  const cookie = await raw("GET", "/.well-known/oauth-protected-resource", { cookie: "agentbook_session=secret" });
  check(!cookie.headers["set-cookie"] && !lines.some((l) => /secret/.test(l)), "your page's cookie, which a browser sends to every port of one name, is never used or logged");

  /* ---------- limits ---------- */
  hold = true;
  const going = Array.from({ length: AT_ONCE }, () => app.call("aba_busy", "tools/call", { name: "needs_you", arguments: {} }));
  for (let i = 0; i < 100 && held.length < AT_ONCE; i++) await sleep(20);
  check((await app.call("aba_busy", "tools/call", { name: "needs_you", arguments: {} })).status === 429 && (await app.call(TOKEN, "ping")).status === 200, `an app has ${AT_ONCE} calls going at most, and others still get through`);
  for (const h of held) server.tell({ t: "answer", id: h.id, text: "late" });
  check((await Promise.all(going)).every((r) => r.body?.result?.content[0].text === "late"), "each gets its own answer");
  hold = false;
  held = [];
  let last = 0;
  let calls = 0;
  for (; calls < CALLS_A_MINUTE + 5 && last !== 429; calls++) last = (await app.call("aba_many", "ping")).status;
  check(last === 429 && calls === CALLS_A_MINUTE + 1, `past ${CALLS_A_MINUTE} calls in a minute, an app waits`, calls);
  const at = Date.now();
  const guesses = await Promise.all(Array.from({ length: 60 }, (_, i) => app.call(`aba_guess${i}`, "ping")));
  check(guesses.every((r) => r.status === 401) && Date.now() - at < 1500, "however many wrong tokens come, each is a 401 at once, which an app gets its next token on");
  state({ signin: Date.now() + 60e3 });
  let many = 0;
  for (let i = 0; i < 25 && many !== 429; i++) many = (await go()).status;
  check(many === 429, "and so many sign-ins a minute, whoever asks");

  /* ---------- what it says isn't trusted ---------- */
  // A program gone wrong, in place of the app server: each says something, then stays up.
  const says = async (code: string, until: (s: { heard: Json[]; log: string[] }) => boolean) => {
    const got = { heard: [] as Json[], log: [] as string[] };
    const p = spawnApart<Json & { t: string }, object>({ name: "odd", dir: path.join(DIR, "odd"), args: () => ["-e", `${code}; setInterval(() => {}, 1000)`], heard: (x) => void got.heard.push(x), log: (l) => void got.log.push(l) });
    let gone = false;
    void p.exited.then(() => (gone = true));
    for (let i = 0; i < 200 && !until(got) && !gone; i++) await sleep(25);
    for (let i = 0; i < 20 && !gone; i++) await sleep(25);
    const was = gone;
    await p.stop();
    return { ...got, gone: was };
  };
  const [junk, flood] = await Promise.all([
    says(`process.stdout.write('null\\n7\\n[]\\n{"t":5}\\nhi\\n{"t":"ok"}\\n')`, (x) => x.heard.length > 0),
    says(`const b = "x".repeat(65536); const go = () => { while (process.stdout.write(b)); process.stdout.once("drain", go); }; go()`, () => false),
  ]);
  check(junk.heard.length === 1 && junk.heard[0].t === "ok" && junk.log.length === 5 && !junk.gone, "what isn't a message goes to the log, and nothing breaks", junk);
  check(flood.gone && flood.log.some((l) => /past 1048576 characters, so agentbook stopped the program/.test(l)), "one that never ends its line is stopped", flood.log);

  /* ---------- what the process may do ---------- */
  const file = path.join(DIR, "secret.txt");
  fs.writeFileSync(file, "agentbook's");
  fs.mkdirSync(path.join(DIR, "probe"), { recursive: true });
  const p = spawnSync(process.execPath, [...appServerArgs(path.join(DIR, "probe")), "--probe", file], { env: { PATH: process.env.PATH, LANG: "C" }, encoding: "utf8" });
  const may = JSON.parse(p.stdout || "{}");
  check(may.read === "denied" && may.write === "denied", "it can't read or write outside its folder", p.stdout + p.stderr);
  check(may.spawn === "denied" && may.worker === "denied" && may.eval === "denied", "or start a program or a worker, or make code from a string", may);
  check(may.own === "allowed", "only use its own folder");
  check(!lines.some((l) => /aba_|abr_|abc_/.test(l)), "no token or code is in the log", lines);
} finally {
  await server.stop();
  claude.close();
  chatgpt.close();
  fs.rmSync(DIR, { recursive: true, force: true });
}
check((await fetch(URL_).catch(() => null)) === null, "it stops with agentbook");
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
