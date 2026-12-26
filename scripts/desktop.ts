#!/usr/bin/env node
// agentbook for Windows and Linux (desktop/, docs/desktop.md): the app, with the agentbook it carries
// (scripts/desktop-runtime.ts) in it, as installers in dist/desktop: agentbook-<version>-windows-x64.exe, or
// agentbook-<version>-linux-x64.deb, .rpm and .AppImage. -arm64 on such a machine.
//
//   node scripts/desktop.ts [--open]     make desktop, on Windows or Linux: Tauri builds for the system it runs on.
//                                        --open runs the app it built, uninstalled.
//
// It takes Rust, and Linux WebKitGTK's development files (docs/desktop.md). Windows can't make what the app carries,
// which is a Linux's: dist/desktop/runtime-linux-<arch>.tar.gz and .json come from scripts/desktop-runtime.ts on Linux,
// WSL2 or a Mac first. GitHub's machines do both: .github/workflows/desktop.yml.
//
// For an app that updates itself (desktop/src/update.rs): AGENTBOOK_UPDATE_KEY, the public half of Tauri's signing key,
// and TAURI_SIGNING_PRIVATE_KEY with its TAURI_SIGNING_PRIVATE_KEY_PASSWORD, which sign each installer (.sig beside it).

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TAURI = "@tauri-apps/cli@2.13.1";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP = path.join(ROOT, "desktop");
const DIST = path.join(ROOT, "dist", "desktop");
const WIN = process.platform === "win32";
const fail = (why: string): never => {
  console.error(why);
  process.exit(1);
};
if (!WIN && process.platform !== "linux") fail("The app for Windows and Linux builds on Windows or Linux. On GitHub's machines: gh workflow run desktop.yml");

const version = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin", ".claude-plugin", "plugin.json"), "utf8")).version as string;
const runtime = path.join(DIST, `runtime-linux-${process.arch}`);
if (!WIN) execFileSync(process.execPath, [path.join(ROOT, "scripts", "desktop-runtime.ts")], { stdio: "inherit" });
if (!fs.existsSync(`${runtime}.tar.gz`)) fail(`No agentbook for the app to carry: make ${path.relative(ROOT, runtime)}.tar.gz and .json first (node scripts/desktop-runtime.ts linux-${process.arch}, on Linux, WSL2 or a Mac).`);
const carried = JSON.parse(fs.readFileSync(`${runtime}.json`, "utf8")) as { name: string; version: string };
if (carried.version !== version) fail(`${path.relative(ROOT, runtime)}.tar.gz has agentbook ${carried.version}, and this is ${version}: make it again.`);

const signs = !!process.env.TAURI_SIGNING_PRIVATE_KEY;
if (signs !== !!process.env.AGENTBOOK_UPDATE_KEY) fail("An app that updates itself needs both halves of the key: AGENTBOOK_UPDATE_KEY and TAURI_SIGNING_PRIVATE_KEY.");
const own = path.join(APP, "gen", "build.json");
fs.mkdirSync(path.dirname(own), { recursive: true });
const from = (file: string) => path.relative(APP, file).replaceAll("\\", "/");
fs.writeFileSync(own, JSON.stringify({ version, bundle: { createUpdaterArtifacts: signs, resources: { [from(`${runtime}.tar.gz`)]: "runtime.tar.gz", [from(`${runtime}.json`)]: "runtime.json" } } }, null, 2));

const target = process.env.CARGO_TARGET_DIR ? path.resolve(APP, process.env.CARGO_TARGET_DIR) : path.join(APP, "target");
const made = path.join(target, "release", "bundle");
fs.rmSync(made, { recursive: true, force: true });
execFileSync("npx", ["--yes", TAURI, "build", "--config", from(own), "--bundles", WIN ? "nsis" : "deb,rpm,appimage"], { cwd: APP, stdio: "inherit", shell: WIN });

const files = (fs.readdirSync(made, { recursive: true }) as string[]).filter((f) => /\.(exe|deb|rpm|AppImage)$/.test(f) && f.split(path.sep).length === 2);
for (const f of files) {
  const to = path.join(DIST, `agentbook-${version}-${WIN ? "windows" : "linux"}-${process.arch}${path.extname(f)}`);
  fs.copyFileSync(path.join(made, f), to);
  if (fs.existsSync(path.join(made, `${f}.sig`))) fs.copyFileSync(path.join(made, `${f}.sig`), `${to}.sig`);
  console.log(`${path.relative(process.cwd(), to)}: ${(fs.statSync(to).size / 1048576).toFixed(0)} MB`);
}
if (!files.length) fail("Tauri made no installer.");
if (process.argv.includes("--open")) spawn(path.join(target, "release", WIN ? "agentbook-app.exe" : "agentbook-app"), { detached: true, stdio: "ignore" }).unref();
