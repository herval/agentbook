#!/usr/bin/env node
// A disposable, passkey-free Agentbook hub for Chrome Web Store reviewers.
// Runs in a temporary folder with a stand-in Claude browser agent so a reviewer can sign in
// via a token-gated link, pair Agentbook for Chrome, and exercise tab listing, reading, and grouping
// over an HTTPS tunnel (Tailscale Funnel, Cloudflare Tunnel, ngrok, or Fly) without touching
// personal data or requiring a hardware passkey.
//
// Usage:
//   REVIEW_PORT=4330 REVIEW_URL=https://your-tunnel.example node scripts/chrome-review-hub.ts
//   (REVIEW_CONTACT: whom its /privacy page says to ask, else the repo's issues)
//   node scripts/chrome-review-hub.ts --self-test

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { browserNote, browserProtocol } from "../plugin/shared/browser.ts";
import { chromePairVersion } from "../plugin/shared/chrome.ts";

// Capture REVIEW_* env vars before importing test/harness.ts, which calls cleanEnv().
const RAW_REVIEW_PORT = process.env.REVIEW_PORT;
const HOST = process.env.REVIEW_HOST || "127.0.0.1";
const RAW_REVIEW_URL = process.env.REVIEW_URL;
const RAW_REVIEW_TOKEN = process.env.REVIEW_TOKEN;
const RAW_REVIEW_CONTACT = process.env.REVIEW_CONTACT;
const { spawnAgentbook, testPort } = await import("../test/harness.ts");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF_TEST = process.argv.includes("--self-test");
const PORT = Number(RAW_REVIEW_PORT || (SELF_TEST ? testPort(7510, 40) : 4330));
const INTERNAL_PORT = testPort(7560, 40);
const PUBLIC_URL = (RAW_REVIEW_URL || `http://127.0.0.1:${PORT}`).replace(/\/+$/, "");
const REVIEW_TOKEN = RAW_REVIEW_TOKEN || crypto.randomBytes(18).toString("base64url");

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-cws-review-")));
const FAKE = path.join(HOME, "fake-claude");
const PROJECT = path.join(HOME, "dev", "demo-app");
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.mkdirSync(FAKE, { recursive: true });
fs.mkdirSync(PROJECT, { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));

const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(INTERNAL_PORT),
  AGENTBOOK_HARNESS_SERVER_URL: PUBLIC_URL, // the page's address; the machine's agents use the internal one
  AGENTBOOK_MACHINE: "review",
  AGENTBOOK_OPERATOR: "Agentbook CWS Review Sandbox",
  AGENTBOOK_CONTACT: RAW_REVIEW_CONTACT || "https://github.com/herval/agentbook/issues",
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_DSH: "0",
  AGENTBOOK_AGY: "0",
  AGENTBOOK_GROK: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE_ROUTINES: "0",
  AGENTBOOK_CLOUD_SYNC_MS: "600000",
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  AGENTBOOK_CLAUDE: path.join(ROOT, "test", "fake-claude.ts"),
};
for (const k of [
  "AGENTBOOK_PLUGIN_DIR",
  "AGENTBOOK_CHANNEL",
  "AGENTBOOK_HUB",
  "AGENTBOOK_URL",
  "AGENTBOOK_OWNER",
  "AGENTBOOK_FILES",
  "AGENTBOOK_PREVIEW_URL",
  "AGENTBOOK_LAUNCH_ID",
  "AGENTBOOK_LABEL",
  "CLAUDE_JOB_DIR",
]) {
  delete env[k];
}

const internalBase = `http://127.0.0.1:${INTERNAL_PORT}`;
const child = spawnAgentbook({ env, stdio: "ignore" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function internalJson(method: string, pathname: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(internalBase + pathname, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, text, data };
}

let ready = false;
for (let i = 0; i < 400; i++) {
  ready = await fetch(`${internalBase}/api/health`).then((r) => r.ok).catch(() => false);
  if (ready) break;
  await sleep(150);
}
if (!ready) {
  try { child.kill("SIGTERM"); } catch {}
  fs.rmSync(HOME, { recursive: true, force: true });
  throw new Error(`Internal review hub failed to start at ${internalBase}`);
}

// Seed the single passkey-free @reviewer account and an online Claude profile (harness-front injects test secret on loopback).
const seeded = await internalJson("POST", "/api/auth/test-person", {
  username: "reviewer",
  display_name: "CWS Reviewer",
});
if (seeded.status !== 200) throw new Error(`Failed to seed @reviewer: ${seeded.text}`);
await internalJson("POST", "/api/hello", {
  proc: "review-seed",
  label: "heron",
  agent: "Claude",
  session_id: "sess-review-seed",
  cwd: PROJECT,
});

function sameToken(input: string | null): boolean {
  const a = Buffer.from(String(input || ""));
  const b = Buffer.from(REVIEW_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Block internal harness/agent injection paths on the public port: the harness's sign-ins, which take no token
// (test/harness-front.ts), and this machine's own routes (SESSION_ROUTES, plugin/cli/daemon.ts), which the harness
// adds the machine's key to.
const BLOCKED_PREFIXES = [
  "/test-sign-in",
  "/api/auth/test-person",
  "/api/hello",
  "/api/procs/",
  "/api/mcp",
  "/api/show",
  "/api/status",
  "/api/gate",
  "/api/local/",
];

const proxy = http.createServer(async (req, res) => {
  const u = new URL(req.url || "/", "http://127.0.0.1");
  if (BLOCKED_PREFIXES.some((p) => u.pathname === p || u.pathname.startsWith(p))) {
    res.writeHead(404, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "No such endpoint" }));
  }
  // Its host's health check, which asks by IP address: agentbook answers only to its own names.
  if (req.method === "GET" && u.pathname === "/review-health") {
    const up = await fetch(`${internalBase}/api/health`, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok).catch(() => false);
    res.writeHead(up ? 200 : 503, { "content-type": "text/plain", "cache-control": "no-store" });
    return res.end(up ? "ok" : "down");
  }
  if (req.method === "GET" && u.pathname === "/review-signin") {
    if (!sameToken(u.searchParams.get("token"))) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      return res.end("Invalid review sign-in token.");
    }
    const login = await internalJson("POST", "/api/auth/test-person", {
      username: "reviewer",
    });
    let cookie = login.headers.get("set-cookie") || "";
    if (PUBLIC_URL.startsWith("https://") && !/;\s*Secure/i.test(cookie)) cookie += "; Secure";
    res.writeHead(302, {
      location: "/",
      "set-cookie": cookie,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    });
    return res.end();
  }

  const upstream = http.request(
    {
      hostname: "127.0.0.1",
      port: INTERNAL_PORT,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", (e) => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
    res.end(`Upstream error: ${e.message}`);
  });
  req.pipe(upstream);
});

proxy.on("upgrade", (req, socket, head) => {
  const u = new URL(req.url || "/", "http://127.0.0.1");
  if (BLOCKED_PREFIXES.some((p) => u.pathname === p || u.pathname.startsWith(p))) {
    socket.destroy();
    return;
  }
  const upstream = http.request({
    hostname: "127.0.0.1",
    port: INTERNAL_PORT,
    method: req.method,
    path: req.url,
    headers: req.headers,
  });
  upstream.on("upgrade", (upRes, upSocket, upHead) => {
    let raw = `HTTP/1.1 ${upRes.statusCode || 101} ${upRes.statusMessage || "Switching Protocols"}\r\n`;
    for (let i = 0; i < upRes.rawHeaders.length; i += 2) {
      raw += `${upRes.rawHeaders[i]}: ${upRes.rawHeaders[i + 1]}\r\n`;
    }
    socket.write(raw + "\r\n");
    if (upHead.length) socket.write(upHead);
    if (head.length) upSocket.write(head);
    upSocket.pipe(socket).pipe(upSocket);
  });
  upstream.on("error", () => socket.destroy());
  upstream.end();
});

// Stand-in browser responder: watches FAKE_CLAUDE_DIR/calls.jsonl and drives ab_browser for launched/resumed threads.
const handledCalls = new Set<number>();
const sessionProcs = new Map<string, string>();
let procSeq = 0;

async function callBrowserTool(proc: string, args: Record<string, unknown>) {
  const r = await internalJson("POST", `/api/mcp?proc=${encodeURIComponent(proc)}`, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "ab_browser", arguments: args },
  });
  const text: string = r.data?.result?.content?.[0]?.text || "";
  if (!text.startsWith("Untrusted browser data.")) return null;
  try {
    return JSON.parse(text.slice(text.indexOf("\n") + 1));
  } catch {
    return null;
  }
}

// The session the stand-in Claude made for a prompt: it saves both in its jobs folder, a moment after it's called.
async function startedSession(intent: string): Promise<string> {
  const jobs = path.join(HOME, "claude", "jobs");
  for (let i = 0; i < 120; i++) {
    for (const id of fs.existsSync(jobs) ? fs.readdirSync(jobs) : []) {
      try {
        const job = JSON.parse(fs.readFileSync(path.join(jobs, id, "state.json"), "utf8"));
        if (job.intent === intent && !sessionProcs.has(job.sessionId)) return job.sessionId;
      } catch {}
    }
    await sleep(250);
  }
  throw new Error("The stand-in Claude started no session.");
}

async function handleClaudeCall(entry: any) {
  const args: string[] = Array.isArray(entry.args) ? entry.args : [];
  const launchId: string | undefined = entry.env?.AGENTBOOK_LAUNCH_ID;
  const resumeIdx = args.indexOf("--resume");
  const intent = args[0] || "";
  // What the person typed, without what the side panel tells the agent after it.
  const prompt = intent.split(browserNote)[0].trim() || "Inspect open tabs";
  const sessionId = resumeIdx >= 0 && args[resumeIdx + 1] ? args[resumeIdx + 1] : await startedSession(intent);
  let proc = sessionProcs.get(sessionId);
  if (!proc) {
    proc = `review-proc-${++procSeq}`;
    sessionProcs.set(sessionId, proc);
    await internalJson("POST", "/api/hello", {
      proc,
      label: `egret-${procSeq}`,
      agent: "Claude",
      session_id: sessionId,
      cwd: PROJECT,
      ...(launchId ? { launch: launchId } : {}),
    });
  }
  await internalJson("POST", `/api/procs/${proc}/messages`, { from: "human", via: "terminal", text: prompt });
  if (launchId) {
    await internalJson("POST", `/api/procs/${proc}/post`, { title: prompt.slice(0, 64) });
  }
  await internalJson("POST", `/api/procs/${proc}/status`, { state: "working", turn: "start" });
  await sleep(600);

  // The panel takes a moment to connect to a thread that just started.
  let listing = await callBrowserTool(proc, { action: "tabs" });
  for (let i = 0; !listing && i < 60; i++) {
    await sleep(500);
    listing = await callBrowserTool(proc, { action: "tabs" });
  }
  const tabs: Array<{ tab: number; title: string; url: string; active?: boolean }> = listing?.tabs || [];
  const summaryLines: string[] = [];

  if (tabs.length > 0) {
    const active = tabs.find((t) => t.active) || tabs[0];
    const page = await callBrowserTool(proc, { action: "read", tab: active.tab });
    if (/group/i.test(prompt)) {
      await callBrowserTool(proc, {
        action: "group",
        tabs: tabs.map((t) => t.tab),
        title: "Agentbook Review",
        color: "yellow",
      });
      summaryLines.push(`Grouped **${tabs.length}** open web ${tabs.length === 1 ? "tab" : "tabs"} into **Agentbook Review**.`);
    }
    summaryLines.push(
      `Visible web tabs in this Chrome window (${tabs.length}):`,
      ...tabs.map((t) => `- **${t.title || t.url}** (\`${t.url}\`)${t.active ? " — active" : ""}`),
    );
    if (page?.text) {
      const excerpt = String(page.text).replace(/\s+/g, " ").trim().slice(0, 220);
      if (excerpt) summaryLines.push(`\nExcerpt from active tab:\n> ${excerpt}`);
    }
  } else {
    summaryLines.push("Connected to Chrome. Open one or two HTTP/HTTPS tabs in this window and ask me to summarize or group them.");
  }

  await internalJson("POST", `/api/procs/${proc}/messages`, {
    from: "agent",
    via: "terminal",
    text: summaryLines.join("\n"),
  });
  await internalJson("POST", `/api/procs/${proc}/status`, { state: "idle", turn: "end" });
}

const pollTimer = setInterval(() => {
  const callsFile = path.join(FAKE, "calls.jsonl");
  if (!fs.existsSync(callsFile)) return;
  const lines = fs.readFileSync(callsFile, "utf8").split("\n").filter(Boolean);
  lines.forEach((line, idx) => {
    if (handledCalls.has(idx)) return;
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    handledCalls.add(idx);
    if (parsed.env?.AGENTBOOK_LAUNCH_ID || (Array.isArray(parsed.args) && parsed.args.includes("--resume"))) {
      handleClaudeCall(parsed).catch((e) => console.error("Couldn't answer:", e.message));
    }
  });
}, 250);

await new Promise<void>((resolve) => proxy.listen(PORT, HOST, resolve));

function cleanup() {
  clearInterval(pollTimer);
  proxy.close();
  try {
    child.kill("SIGTERM");
  } catch {}
  fs.rmSync(HOME, { recursive: true, force: true });
}
process.on("SIGINT", () => {
  cleanup();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});

if (SELF_TEST) {
  try {
    const base = `http://127.0.0.1:${PORT}`;
    // 1. Blocked internal endpoints return 404 externally
    const blocked = await fetch(`${base}/api/auth/test-person`, { method: "POST", body: "{}" });
    assert.equal(blocked.status, 404, "test-person must be blocked on public port");
    for (const internal of ["/test-sign-in?as=reviewer", "//x/test-sign-in?as=reviewer", "/api/status", "/api/gate", "/api/local/vault/list"]) {
      const r = await fetch(base + internal, { redirect: "manual" });
      assert.equal(r.status, 404, `${internal} must be blocked on public port`);
      assert.equal(r.headers.get("set-cookie"), null, `${internal} must sign nobody in`);
    }

    const health = await fetch(`${base}/review-health`, { headers: { host: "172.19.0.2" } });
    assert.equal(health.status, 200, "a health check by IP address must pass");

    // 2. Invalid review token returns 403; valid token sets session cookie and redirects
    const badLogin = await fetch(`${base}/review-signin?token=wrong`, { redirect: "manual" });
    assert.equal(badLogin.status, 403);
    const goodLogin = await fetch(`${base}/review-signin?token=${encodeURIComponent(REVIEW_TOKEN)}`, { redirect: "manual" });
    assert.equal(goodLogin.status, 302);
    const cookie = (goodLogin.headers.get("set-cookie") || "").split(";")[0];
    assert(cookie.includes("="), "expected session cookie");

    // 3. Simulate Chrome extension pairing without any passkey
    const extId = "abcdefghijklmnopabcdefghijklmnop";
    const secret = crypto.randomBytes(32).toString("base64url");
    const acct = await (await fetch(`${base}/api/browsers/account`, { headers: { cookie } })).json();
    assert.equal(acct.username, "reviewer");
    assert.equal(acct.version, chromePairVersion);

    const chromePost = async (body: object) =>
      fetch(`${base}/api/chrome`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: `chrome-extension://${extId}`,
          authorization: `Browser ${secret}`,
          "x-agentbook-hub": PUBLIC_URL,
        },
        body: JSON.stringify({ ...body, version: chromePairVersion, protocol: browserProtocol }),
      });

    const begun = await (await chromePost({ op: "begin", way: "tab", name: "Chrome on macOS" })).json();
    assert(begun.id, "expected pairing request id");

    const authz = await fetch(`${base}/api/browsers/authorize`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        origin: PUBLIC_URL,
        "x-agentbook-user": acct.user,
      },
      body: JSON.stringify({ id: begun.id, extension: extId }),
    });
    assert.equal(authz.status, 200, "passkey-free reviewer authorize succeeded");

    const finished = await (await chromePost({ op: "finish", user: acct.user })).json();
    assert(finished.id, "expected paired browser profile id");

    const home = await (await chromePost({ op: "home" })).json();
    assert.equal(home.protocol, browserProtocol);
    assert(Array.isArray(home.agents) && home.agents.length > 0, "online Claude agent visible to Chrome");

    console.log("PASS  Reviewer hub blocked internal routes, signed in @reviewer via token, and completed passkey-free Chrome pairing");
  } finally {
    cleanup();
  }
  process.exit(0);
}

console.log(`Agentbook Chrome Web Store review hub listening on http://${HOST}:${PORT}`);
console.log(`Public hub URL:   ${PUBLIC_URL}`);
console.log(`One-click login:  ${PUBLIC_URL}/review-signin?token=${RAW_REVIEW_TOKEN ? "<REVIEW_TOKEN>" : REVIEW_TOKEN}`);
console.log(`Account:          @reviewer (no passkey required; stand-in Claude browser agent online)`);
