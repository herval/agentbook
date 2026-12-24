// Feature-detected Node CLI flags for child processes under Node's permission model.

import { spawnSync } from "node:child_process";

let cachedAllowNet: string[] | null = null;

// Node 25+ blocks network and Unix domain sockets under --permission unless --allow-net is passed,
// while Node 22 and 24 reject --allow-net as an unknown option. Node prints that the flag is experimental as each
// process starts, in every log, so with it goes the switch that hides that warning (SQLite's is hidden already,
// plugin/shared/storage/sqlite.ts).
export function allowNetFlags(node = process.execPath): string[] {
  if (node === process.execPath && cachedAllowNet) return cachedAllowNet;
  const supported =
    (node === process.execPath && process.allowedNodeEnvironmentFlags.has("--allow-net")) ||
    spawnSync(node, ["--permission", "--allow-net", "-e", ""], { stdio: "ignore", timeout: 5000 }).status === 0;
  const flags = supported ? ["--allow-net", "--disable-warning=ExperimentalWarning"] : [];
  if (node === process.execPath) cachedAllowNet = flags;
  return flags;
}
