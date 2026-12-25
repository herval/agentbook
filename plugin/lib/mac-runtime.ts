// Where agentbook for Mac (mac/, docs/mac.md), and the app for Windows and Linux (desktop/, docs/desktop.md), keeps the
// agentbook it carries: ~/.agentbook/runtime/, one folder for each version it brought (Node, the one-file build, the
// Claude Code plugin), `current` the one in use and `previous` the one before (both links to one of them).
// plugin/cli/runtime.ts switches between them. Here, only what the rest needs to know of them: whether code runs from
// one, which nothing updates but the app, and the one path Claude Code's marketplace for the plugin is at whatever the
// version.
//
// One version's folder:
//   runtime.json   { name, version, commit, node }
//   node/bin/node  Node 24, for agentbook and for its hooks (plugin/lib/agentbook-node)
//   agentbook/     .claude-plugin/marketplace.json, plugin/ (as build.ts makes dist/plugin), node_modules/@number0/iroh
//   run            runs that agentbook with the environment of its person's login shell (desktop/runtime)

import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../shared/home.ts";

export const RUNTIMES = process.env.AGENTBOOK_RUNTIMES || path.join(ROOT, "runtime");
// Claude Code's marketplace for the plugin: through `current`, so updating it takes the version in use.
export const MARKETPLACE = path.join(RUNTIMES, "current", "agentbook");

const real = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
// The version folder `p` is in, or null: not in one of the app's.
export function runtimeOf(p: string): string | null {
  const top = real(RUNTIMES);
  const rel = path.relative(top, real(p));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const dir = path.join(top, rel.split(path.sep)[0]);
  return fs.existsSync(path.join(dir, "runtime.json")) ? dir : null;
}
export interface RuntimeInfo {
  name: string;
  version: string;
  commit?: string;
  node?: string;
}
export function runtimeInfo(dir: string): RuntimeInfo | null {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, "runtime.json"), "utf8"));
    return typeof r?.version === "string" ? { ...r, name: r.name || path.basename(dir) } : null;
  } catch {
    return null;
  }
}
// The marketplace to give Claude Code for the plugin in `repo`: the app's stable one for a version of the app's.
export const marketplaceFor = (repo: string) => (runtimeOf(repo) ? MARKETPLACE : repo);
