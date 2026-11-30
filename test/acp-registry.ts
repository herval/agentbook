#!/usr/bin/env node
// ACP Registry client, binary SHA-256 verification, zip-slip protection, and end-to-end Registry install + update.
// Run: node test/acp-registry.ts

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, freePort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { assertSafeArchivePaths, installRegistryAgent, pickDistribution, platformKeys } from "../plugin/cli/acp-registry.ts";
import { probeAcpSpec } from "../plugin/cli/runtimes/acp/driver.ts";
import type { RegistryAgent } from "../plugin/cli/acp-registry.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
function check(ok: unknown, label: string) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeScript = path.join(here, "fake-acp.ts");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-acp-reg-")));

// 1. Unit checks: platformKeys, distribution selection, path traversal checks.
check(platformKeys("darwin", "arm64")[0] === "darwin-aarch64" && platformKeys("linux", "x64").includes("linux-x86_64-musl"), "platformKeys maps darwin/linux arches accurately");
const sampleAgent: RegistryAgent = {
  id: "demo",
  name: "Demo",
  version: "1.0.0",
  distribution: {
    binary: { "darwin-aarch64": { archive: "https://example.com/a.tar.gz", cmd: "./demo" } },
    npx: { package: "demo@1.0.0" },
  },
};
check(pickDistribution(sampleAgent, "darwin", "arm64")?.dist === "binary" && pickDistribution(sampleAgent, "linux", "x64")?.dist === "npx", "pickDistribution prefers matching binary and falls back to npx");

let rejectedTraversal = false;
try {
  assertSafeArchivePaths(["ok/bin", "../escape"]);
} catch {
  rejectedTraversal = true;
}
check(rejectedTraversal, "assertSafeArchivePaths rejects ../ path traversal");

let rejectedAbs = false;
try {
  assertSafeArchivePaths(["/etc/passwd"]);
} catch {
  rejectedAbs = true;
}
check(rejectedAbs, "assertSafeArchivePaths rejects absolute archive entries");

// 2. Build real tar.gz binaries for v1.0.0 and v1.1.0 wrapping fake-acp.ts.
function makeBinaryArchive(ver: string): { buf: Buffer; sha256: string } {
  const srcDir = path.join(tmp, `pkg-${ver}`);
  fs.mkdirSync(srcDir, { recursive: true });
  const launcher = `#!/bin/sh\nexport FAKE_ACP_VERSION="${ver}"\nexec "${process.execPath}" "${fakeScript}" "$@"\n`;
  fs.writeFileSync(path.join(srcDir, "demo-acp"), launcher, { mode: 0o755 });
  const tarPath = path.join(tmp, `demo-${ver}.tar.gz`);
  execFileSync("tar", ["-czf", tarPath, "-C", srcDir, "demo-acp"]);
  const buf = fs.readFileSync(tarPath);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  return { buf, sha256 };
}

const v1 = makeBinaryArchive("1.0.0");
const v2 = makeBinaryArchive("1.1.0");
let activeVersion: "1.0.0" | "1.1.0" = "1.0.0";
const currentKey = platformKeys()[0];
const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#000"/></svg>`;

const regPort = await freePort(4710);
const regBase = `http://127.0.0.1:${regPort}`;
const regServer = http.createServer((req, res) => {
  if (req.url === "/registry.json") {
    const pkg = activeVersion === "1.0.0" ? v1 : v2;
    const body = {
      version: "1.0.0",
      agents: [
        {
          id: "demo-acp",
          name: "Demo ACP",
          version: activeVersion,
          description: "Test ACP harness from local registry",
          icon: `${regBase}/demo.svg`,
          distribution: {
            binary: {
              [currentKey]: {
                archive: `${regBase}/demo-${activeVersion}.tar.gz`,
                cmd: "./demo-acp",
                sha256: pkg.sha256,
              },
            },
          },
        },
        {
          id: "claude-acp",
          name: "Claude Agent",
          version: "1.0.0",
          description: "Overlaps built-in Claude Code",
          distribution: { npx: { package: "claude-acp@1.0.0" } },
        },
      ],
    };
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(body));
  }
  if (req.url === "/demo-1.0.0.tar.gz") {
    res.writeHead(200, { "content-type": "application/gzip" });
    return res.end(v1.buf);
  }
  if (req.url === "/demo-1.1.0.tar.gz") {
    res.writeHead(200, { "content-type": "application/gzip" });
    return res.end(v2.buf);
  }
  if (req.url === "/demo.svg") {
    res.writeHead(200, { "content-type": "image/svg+xml" });
    return res.end(iconSvg);
  }
  res.writeHead(404);
  res.end("not found");
});
await new Promise<void>((resolve) => regServer.listen(regPort, "127.0.0.1", resolve));

// 3. Direct SHA-256 mismatch rejection test.
const badRoot = path.join(tmp, "bad-install");
let hashFailed = false;
try {
  await installRegistryAgent(
    {
      id: "demo-acp",
      name: "Demo ACP",
      version: "1.0.0",
      distribution: { binary: { [currentKey]: { archive: `${regBase}/demo-1.0.0.tar.gz`, cmd: "./demo-acp", sha256: "0".repeat(64) } } },
    },
    { root: badRoot, allowLocal: true },
  );
} catch (e) {
  hashFailed = /SHA-256 mismatch/i.test((e as Error).message);
}
check(hashFailed, "installRegistryAgent rejects archive on SHA-256 mismatch");

// 4. Direct good install + initialize probe test.
const goodRoot = path.join(tmp, "good-install");
const goodDist = await installRegistryAgent(
  {
    id: "demo-acp",
    name: "Demo ACP",
    version: "1.0.0",
    distribution: { binary: { [currentKey]: { archive: `${regBase}/demo-1.0.0.tar.gz`, cmd: "./demo-acp", sha256: v1.sha256 } } },
  },
  { root: goodRoot, allowLocal: true },
);
const directProbe = await probeAcpSpec({ name: "Demo ACP", command: goodDist.command, args: goodDist.args });
check(goodDist.dist === "binary" && directProbe.ok && directProbe.version === "1.0.0", "installRegistryAgent verifies SHA-256, extracts binary, and passes ACP initialize probe");

// 5. End-to-end Registry catalog + install + thread turn + update through real agentbook server & CLI.
const abHome = path.join(tmp, "ab-home");
const project = path.join(tmp, "dev", "app");
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(abHome, "cli"), { recursive: true });
fs.writeFileSync(path.join(abHome, "cli", "gate.json"), JSON.stringify({ folders: [path.join(tmp, "dev")], starts_per_hour: 1000 }));

const port = await freePort(4720);
const url = `http://127.0.0.1:${port}`;
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: abHome,
  AGENTBOOK_PORT: String(port),
  AGENTBOOK_ACP_REGISTRY_URL: `${regBase}/registry.json`,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_DSH: "0",
  AGENTBOOK_AGY: "0",
  AGENTBOOK_GROK: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_CLOUD_SYNC_MS: "600000",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR"]) delete env[k];

let cookie = "";
const req = (p: string, opts: RequestInit = {}) => fetch(url + p, { ...opts, headers: { ...opts.headers, ...(cookie ? { cookie } : {}) } });
const get = async (p: string): Promise<Json> => (await req(p)).json();
const post = async (p: string, body: unknown = {}) => {
  const r = await req(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json()) as Json) };
};
const all = () => stateOf(get);
const detail = (id: string) => get(`/api/sessions/${id}`);
const said = (id: string, match: string) => until(async () => (await detail(id)).messages?.find((m) => m.from === "agent" && String(m.text || "").includes(match)));
const idle = (id: string) => until(async () => (await all()).sessions.find((s) => s.id === id)?.effective !== "working");

let server: ReturnType<typeof spawnAgentbook> | null = null;
let serverLog = "";
try {
  server = spawnAgentbook({ env, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (d) => (serverLog += d));
  await until(() => fetch(url + "/api/health").then((r) => r.ok).catch(() => false));
  const setup = await req("/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  cookie = (setup.headers.get("set-cookie") || "").split(";")[0];

  // Fetch registry catalog through server -> machine relay.
  const catalog = await get("/api/acp/registry");
  const demoEntry = (catalog.agents || []).find((a: any) => a.id === "demo-acp");
  const claudeEntry = (catalog.agents || []).find((a: any) => a.id === "claude-acp");
  check(demoEntry?.version === "1.0.0" && demoEntry?.dist === "binary" && demoEntry?.supported === true, "GET /api/acp/registry returns catalog entries from machine");
  check(claudeEntry?.native?.kind === "claude-code", "registry tags entries overlapping built-in runtimes");

  // One-click install via POST /api/acp/install (browser sends only registry_id).
  const installed = await post("/api/acp/install", { registry_id: "demo-acp", env: { FAKE_SECRET: "reg-secret" } });
  check(installed.status === 200 && installed.agent?.id === "acp-demo-acp" && installed.probe?.ok === true, "POST /api/acp/install downloads, verifies, probes, and registers ACP agent");

  // Run a turn on the newly installed registry agent.
  await until(async () => (await all()).agents.find((a) => a.id === "acp-demo-acp"));
  const started = await post("/api/launch", { agent: "acp-demo-acp", root: project, prompt: "hi registry" });
  check(started.status === 200, "thread starts on registry-installed ACP agent");
  const thread = await until(async () => (await all()).sessions.find((s) => s.agent === "acp-demo-acp"));
  check(!!(await said(thread.id, "Hello from fake ACP (1.0.0)")), "registry-installed ACP agent completes a turn on v1.0.0");
  await idle(thread.id);

  // Publish v1.1.0 on mock registry, refresh, and update agent live.
  activeVersion = "1.1.0";
  const refreshed = await get("/api/acp/registry?refresh=1");
  const outdated = (refreshed.agents || []).find((a: any) => a.id === "demo-acp");
  check(outdated?.version === "1.1.0" && outdated?.installed?.outdated === true, "refreshing registry detects outdated installed ACP agent");

  const updated = await post("/api/acp/update", { agent: "acp-demo-acp" });
  check(updated.status === 200 && updated.updated === true && updated.version === "1.1.0", "POST /api/acp/update upgrades installed binary to v1.1.0");

  await post(`/api/sessions/${thread.id}/messages`, { text: "after update" });
  check(!!(await said(thread.id, "Hello from fake ACP (1.1.0)")), "upgraded ACP agent restarts onto v1.1.0 and continues thread");
  await idle(thread.id);
} catch (e) {
  failures++;
  console.error("UNCAUGHT:", e);
  if (serverLog) console.error("--- server log ---\n" + serverLog.slice(-3000));
} finally {
  if (server) {
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => { server!.kill("SIGKILL"); resolve(); }, 3000);
      server!.once("exit", () => { clearTimeout(t); resolve(); });
      server!.kill("SIGTERM");
    });
  }
  regServer.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures && serverLog) console.error("--- server log ---\n" + serverLog.slice(-3000));
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
