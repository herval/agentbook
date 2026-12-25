#!/usr/bin/env node
// The agentbook that the app for Windows and Linux carries (desktop/, docs/desktop.md): one version's folder
// (app-runtime.ts) for Linux, which is what runs in WSL2 too, in one file: dist/desktop/runtime-<platform>.tar.gz, and
// its runtime.json beside it, for the app to know what's in it.
//
//   node scripts/desktop-runtime.ts [linux-x64|linux-arm64]      this machine's processor by default

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeRuntime, RUNTIME_PLATFORMS } from "./app-runtime.ts";
import type { RuntimePlatform } from "./app-runtime.ts";

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "desktop");
const platform = (process.argv[2] || `linux-${process.arch}`) as RuntimePlatform;
if (!RUNTIME_PLATFORMS.includes(platform) || !platform.startsWith("linux-")) throw new Error(`No runtime for ${platform}: linux-x64 or linux-arm64.`);
if (process.platform === "win32") throw new Error("Make this on Linux or a Mac: Windows' files don't say which of them are programs.");

const dir = path.join(DIST, `runtime-${platform}`);
await makeRuntime({ out: dir, platform });
const file = `${dir}.tar.gz`;
// Nobody's in particular: whoever unpacks it owns it.
const owner = process.platform === "darwin" ? ["--uid", "0", "--gid", "0", "--no-xattrs", "--no-mac-metadata"] : ["--owner=0", "--group=0", "--numeric-owner"];
execFileSync("tar", ["-czf", file, ...owner, "-C", dir, "."]);
fs.copyFileSync(path.join(dir, "runtime.json"), `${dir}.json`);
console.log(`${path.relative(process.cwd(), file)}: ${(fs.statSync(file).size / 1048576).toFixed(0)} MB`);
