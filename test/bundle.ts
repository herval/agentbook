#!/usr/bin/env node
// agentbook as one file (build.ts): plugin/agentbook.mjs, in a plugin folder with no server/ or web/ beside it, runs
// all of it. agentbook-cli's commands, `webui` (the page's server and the page itself, from inside the bundle), a
// session's hooks and its MCP server, each through the launcher that already starts it (cli/main.mjs, hooks/hook.mjs,
// mcp/server.mjs), which picks the bundle when it's there.
// Run: node test/bundle.ts

import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildBundle, buildCliArchive } from "../build.ts";
import { irohModule } from "../plugin/contacts-connection/spawn.ts";
import { fakeRelay } from "./fake-relay.ts";
import { reviewCheckout } from "./harness-pipelines.ts";
import { freePort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-bundle-")));
const ROOT = path.join(BASE, "plugin");
const BUNDLE = path.join(ROOT, "agentbook.mjs");
const CLI_PORT = await freePort(6800, 40);
const PAGE_PORT = await freePort(6850, 40);
const PAGE = `http://127.0.0.1:${PAGE_PORT}`;
const USER = path.join(BASE, "person");
fs.mkdirSync(USER, { recursive: true });
fs.cpSync(path.join(REPO, "plugin"), ROOT, { recursive: true, filter: (p) => path.basename(p) !== "agentbook.mjs" });
// Its data folder isn't ~/.agentbook, which on a machine on nobody's account serves only the first run's page
// (test/first-run-account.ts): this one serves the whole page, for nobody to sign in to yet.
const env = { PATH: process.env.PATH, HOME: USER, LANG: "en_US.UTF-8", CLAUDE_CONFIG_DIR: path.join(USER, ".claude"), AGENTBOOK_HOME: path.join(USER, "agentbook-data"), AGENTBOOK_PORT: String(CLI_PORT), AGENTBOOK_SERVER_PORT: String(PAGE_PORT), AGENTBOOK_MACHINE: "laptop", AGENTBOOK_LINK_POLL_MS: "100", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_DESKTOP_DIRS: "" };

const ADA = "0193a000-0000-7000-8000-00000000ada0";
const relay = await fakeRelay();
relay.person = { sub: "google:1001", acct: ADA, email: "ada@example.com", name: "Ada Lovelace" };

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const node = (args: string[], more: { input?: string; env?: Record<string, string> } = {}) => spawnSync(process.execPath, args, { env: { ...env, ...more.env }, input: more.input, encoding: "utf8", timeout: 60e3 });
const get = (port: number, route: string) => fetch(`http://127.0.0.1:${port}${route}`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
const health = () => get(CLI_PORT, "/api/health").then((r) => r?.json().catch(() => null));
async function until<T>(fn: () => Promise<T>, ms = 15e3) {
  let v: T;
  for (const end = Date.now() + ms; !(v = await fn()) && Date.now() < end; ) await sleep(100);
  return v;
}
const stop = async () => {
  const h = await health();
  if (h?.pid) process.kill(h.pid, "SIGTERM");
  await until(async () => !(await health()));
};

try {
  // An image built by a hub gets the plugin and CLI without npm or web/.
  const archive = path.join(BASE, "cli.tgz");
  const image = path.join(BASE, "image");
  fs.mkdirSync(image);
  await buildCliArchive(archive);
  execFileSync("tar", ["-xzf", archive, "-C", image]);
  if (!fs.existsSync(path.join(image, "plugin/agentbook.mjs"))) {
    const project = path.join(BASE, "project");
    reviewCheckout(project);
    const reader = pathToFileURL(path.join(image, "plugin/cli/pipelines/discover.ts"));
    const { checkout } = await import(reader.href);
    const { pipelines } = await (await checkout(project)).catalog();
    check(!fs.existsSync(path.join(image, "node_modules")) && pipelines.length === 1 && !pipelines[0].problems.length && !pipelines[0].needs.length, "the cloud CLI reads a committed workflow without installing packages");
    const { approvalMs } = await import(pathToFileURL(path.join(image, "plugin/cli/runtimes/hermes/settings.ts")).href);
    fs.writeFileSync(path.join(project, "config.yaml"), "approvals: {timeout: 17}\n");
    check(approvalMs(project) === 17000, "the cloud CLI reads the Hermes approval timeout without installing packages");
  }

  const bytes = await buildBundle({ out: BUNDLE });
  check(fs.existsSync(BUNDLE) && bytes > 1e6 && bytes < 22 * 1048576, `build.ts makes it (${(bytes / 1048576).toFixed(1)} MB), the page's text gzipped in it`);
  const text = fs.readFileSync(BUNDLE, "utf8");
  check(!/^import .* from "(?!node:)/m.test(text), "and it imports nothing but Node's own modules");

  const status = node([path.join(ROOT, "cli", "main.mjs"), "status"]);
  check(status.status === 0 && /isn't running/.test(status.stdout), `agentbook-cli's commands run from it (${status.stderr.trim().slice(0, 160)})`);
  const version = node([BUNDLE, "--version"]);
  const { version: v } = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude-plugin", "plugin.json"), "utf8"));
  check(version.stdout.includes(v), `and it knows its version from the plugin folder it's in (${version.stdout.trim()})`);

  // The page: its server and its code are the bundle's; there's no server/ or web/ anywhere near.
  const up = node([BUNDLE, "webui", "--no-open"]);
  check(up.status === 0 && up.stdout.includes(PAGE), `webui serves the page from it (${(up.stdout + up.stderr).trim().split("\n")[0]})`);
  const index = await get(PAGE_PORT, "/");
  const html = index ? await index.text() : "";
  check(index?.ok && html.includes('src="/app.js"'), "its page loads");
  const app = await get(PAGE_PORT, "/app.js");
  check(app?.ok && /javascript/.test(app.headers.get("content-type") || "") && (await app.text()).length > 100e3, "with the page's code, built into the bundle");
  const mermaid = await get(PAGE_PORT, "/mermaid/mermaid.js");
  const piece = mermaid?.ok ? (await mermaid.text()).match(/"\.\/(chunk-[\w-]+\.js)"/)?.[1] : null;
  check(!!piece && (await get(PAGE_PORT, `/mermaid/${piece}`))?.ok, "and Mermaid, in its pieces, kept gzipped in the bundle");
  const editors = await get(PAGE_PORT, "/edit/edit.js");
  const part = editors?.ok ? (await editors.text()).match(/"\.\/([\w-]+\.js)"/)?.[1] : null;
  check(!!part && (await get(PAGE_PORT, `/edit/${part}`))?.ok && !!(await get(PAGE_PORT, "/edit/edit.css"))?.ok, "and the editors that a page loads once somebody edits");
  const css = await get(PAGE_PORT, "/agentbook.css");
  check(css?.ok && (await css.text()).includes(".card"), "and its stylesheet");
  const font = await get(PAGE_PORT, "/fonts/Geist-Variable.woff2");
  check(font?.ok && font.headers.get("content-type") === "font/woff2", "and its fonts");

  const themeLogo = await get(PAGE_PORT, "/themes/art/getaway.svg");
  check(themeLogo?.ok && themeLogo.headers.get("content-type") === "image/svg+xml" && (await themeLogo.text()).includes("<svg"), "the bundle includes the theme artwork");
  const favicon = await get(PAGE_PORT, "/themes/tabs/cutout.svg");
  const touchIcon = await get(PAGE_PORT, "/themes/icons/cutout.png");
  const cutout = await get(PAGE_PORT, "/theme-cutout.webmanifest");
  const manifest = await get(PAGE_PORT, "/manifest.webmanifest");
  check(html.includes('href="./themes/tabs/cutout.svg"') && favicon?.ok && favicon.headers.get("content-type") === "image/svg+xml", "the page's favicon ships in the bundle");
  check(html.includes('rel="apple-touch-icon" href="./themes/icons/cutout.png"') && touchIcon?.ok && touchIcon.headers.get("content-type") === "image/png", "the iOS home screen icon ships in the bundle");
  check(html.includes('name="apple-mobile-web-app-capable" content="yes"') && html.includes('name="apple-mobile-web-app-title" content="agentbook"'), "the page includes iOS standalone home screen meta tags");
  const initial = cutout?.ok ? await cutout.json() : null;
  check(html.includes('href="./theme-cutout.webmanifest"') && cutout?.headers.get("content-type") === "application/manifest+json" && initial?.display === "standalone" && initial.icons?.some((icon: { purpose?: string }) => icon.purpose?.includes("maskable")), "the page advertises Cutout for installation");
  check((await get(PAGE_PORT, "/favicon.ico"))?.headers.get("content-type") === "image/x-icon" && (await get(PAGE_PORT, "/apple-touch-icon.png"))?.headers.get("content-type") === "image/png", "Original's icons remain available");
  const appInfo = manifest?.ok ? await manifest.json() : null;
  check(manifest?.headers.get("content-type") === "application/manifest+json" && appInfo?.display === "standalone" && appInfo.icons?.some((icon: { purpose?: string }) => icon.purpose === "maskable"), "Original keeps its standalone app and maskable icon");
  for (const icon of appInfo?.icons || []) {
    const response = await get(PAGE_PORT, new URL(icon.src, manifest!.url).pathname);
    const png = response?.ok ? Buffer.from(await response.arrayBuffer()) : null;
    check(response?.headers.get("content-type") === "image/png" && png && png.length > 24 && `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` === icon.sizes, `the packaged icon ${icon.src} has its advertised size`);
  }
  const me = await fetch(`${PAGE}/api/auth/me`).then((r) => (r.ok ? (r.json() as Promise<Json>) : null)).catch(() => null);
  check(me && me.user === null && me.account === false, "and its server answers: nobody's signed in, on a machine on no account yet");
  await stop();

  const hook = node([path.join(ROOT, "hooks", "hook.mjs"), "SessionStart"], { input: JSON.stringify({ session_id: "s-1", cwd: USER, source: "startup" }), env: { CLAUDE_PLUGIN_ROOT: ROOT, AGENTBOOK_PID: "930101" } });
  check(hook.status === 0 && !hook.stderr.trim(), `a session's hook runs from it (${hook.stderr.trim().slice(0, 160)})`);
  check(await until(health), "and starts agentbook-cli from it");
  await stop();
  // It ends when its input does, as a session's does: the question goes in, and the input stays open for the answer.
  const mcp = spawn(process.execPath, [path.join(ROOT, "mcp", "server.mjs")], { env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, AGENTBOOK_PID: "930101", AGENTBOOK_PROC: "codex:t1" }, stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  let err = "";
  mcp.stdout.on("data", (d) => (said += d));
  mcp.stderr.on("data", (d) => (err += d));
  mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })}\n`);
  await until(async () => said.includes('"id":1'), 10e3);
  mcp.kill();
  check(/"serverInfo":\{"name":"agentbook"/.test(said), `its MCP server answers from it (${err.trim().slice(0, 160)})`);
  await stop();

  // Signed in (as test/first-run-account.ts), with iroh beside the plugin's folder, as the apps carry it
  // (scripts/app-runtime.ts): your contacts connection is a program of its own, from the files around the bundle.
  const iroh = irohModule();
  if (!iroh) console.log("SKIP  iroh isn't installed here (npm install), so no contacts connection");
  else {
    fs.symlinkSync(iroh.slice(0, iroh.lastIndexOf(`${path.sep}@number0${path.sep}`)), path.join(BASE, "node_modules"));
    const root = path.join(USER, "account-data");
    const { AGENTBOOK_HOME: _nobodys, ...rest } = env;
    const signed = { ...rest, AGENTBOOK_ROOT: root, AGENTBOOK_RELAY_URL: relay.url, AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: path.join(BASE, "iroh") };
    const first = spawnSync(process.execPath, [BUNDLE, "webui", "--no-open"], { env: signed, encoding: "utf8", timeout: 60e3 });
    const login = await fetch(`${PAGE}/api/first-run/start`, { method: "POST", headers: { origin: PAGE } }).then((r) => r.json() as Promise<Json>).catch(() => null);
    if (login?.code) relay.approve(login.code);
    const log = path.join(root, "accounts", ADA, "cli", "cli.log");
    const contacts = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter((l) => /contacts/.test(l)) : []);
    await until(async () => contacts().some((l) => /contacts: (up|off)/.test(l)), 40e3);
    check(contacts().some((l) => /contacts: up/.test(l)), `signed in, it starts your contacts connection (${contacts().slice(-3).join(" / ") || (first.stdout + first.stderr).trim().split("\n")[0]})`);
  }
} finally {
  await stop();
  await relay.close();
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "All passed.");
process.exit(failures ? 1 : 0);
