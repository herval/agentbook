#!/usr/bin/env node
// The agentbook that agentbook for Mac carries (mac/, docs/mac.md): one version's folder (app-runtime.ts), for macOS on
// Apple silicon.
//
//   node scripts/mac-runtime.ts [--out DIR]      (make mac-runtime; DIR is dist/mac/runtime by default)

import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeRuntime } from "./app-runtime.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--out");
await makeRuntime({ out: path.resolve(at >= 0 ? args[at + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "mac", "runtime")), platform: "darwin-arm64" });
