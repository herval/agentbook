// Starting your contacts connection (plugin/contacts-connection/main.ts) as a process of its own, held to its folder by
// Node's permission model: it reads its own code, what it shares with the page (plugin/shared/contacts-connection/, and
// SQLite's quiet loader), the relay's certificate checks (plugin/shared/relay-verify.ts) and the iroh package, and
// reads and writes only its folder; no child processes, no workers, no code from strings. Its environment has nothing
// of the page's. It stops when the process that started it does (its stdin closes). agentbook-cli hands it to the page
// (plugin/shared/contacts-connection/process.ts).

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { nudgeSocket, type ConnectionProcess, type ConnectionStart } from "../shared/contacts-connection/process.ts";
import { allowNetFlags } from "../lib/node-flags.ts";
import { CODE_ROOT } from "../shared/bundle.ts";

// The one-file build has its plugin's folder around it, with this code as it's written.
const HERE = path.join(CODE_ROOT, "contacts-connection");
const MAIN = path.join(HERE, "main.ts");
const VERIFY = path.join(HERE, "..", "shared", "relay-verify.ts");
const SHARED = path.join(HERE, "..", "shared", "contacts-connection");
const SQLITE = path.join(HERE, "..", "shared", "storage", "sqlite.ts");
const PROBE = path.join(HERE, "..", "apart", "probe.ts");

// Where @number0/iroh is, as this checkout resolves it: null when it isn't installed.
export function irohModule(): string | null {
  try {
    return createRequire(import.meta.url).resolve("@number0/iroh");
  } catch {
    return null;
  }
}

export type { ConnectionProcess } from "../shared/contacts-connection/process.ts";

export function spawnConnection(o: ConnectionStart): (ConnectionProcess & { child: ChildProcess }) | null {
  const mod = irohModule();
  if (!mod) {
    o.log("contacts: iroh isn't installed here (npm install), so there's no contacts connection");
    return null;
  }
  fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  // One that was killed leaves its socket behind, and it may not remove one in /tmp itself: it would never start again.
  fs.rmSync(nudgeSocket(path.resolve(o.dir)), { force: true });
  // The iroh package and its native half sit side by side, under @number0.
  const irohDir = path.dirname(path.dirname(mod));
  const flags = [
    "--permission",
    ...allowNetFlags(),
    `--allow-fs-read=${o.dir}/*`,
    `--allow-fs-write=${o.dir}/*`,
    `--allow-fs-read=${HERE}/*`,
    `--allow-fs-read=${VERIFY}`,
    `--allow-fs-read=${SHARED}/*`,
    `--allow-fs-read=${SQLITE}`,
    `--allow-fs-read=${irohDir}/*`,
    "--allow-addons",
    "--disallow-code-generation-from-strings",
    "--disable-warning=SecurityWarning",
    "--disable-warning=ExperimentalWarning",
  ];
  if (o.probe) flags.push(`--allow-fs-read=${PROBE}`);
  if (o.iroh.mode === "local") flags.push(`--allow-fs-read=${o.iroh.dir}/*`, `--allow-fs-write=${o.iroh.dir}/*`);
  const args = [...flags, MAIN, "--dir", o.dir, "--account", o.account, "--relay", o.relay, "--iroh", o.iroh.mode, "--iroh-module", pathToFileURL(mod).href];
  if (o.iroh.mode === "local") args.push("--iroh-dir", o.iroh.dir);
  else args.push("--iroh-relay", o.iroh.relay);
  if (o.probe) args.push("--probe", o.probe);
  args.push(...(o.extra ?? []));
  // Only what Node needs to run: none of the page's settings or secrets.
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG };
  const child = spawn(process.execPath, args, { env, stdio: ["pipe", "pipe", "pipe"] });
  const lines = (b: Buffer) => {
    for (const l of b.toString().split("\n")) if (l.trim()) o.log(l.trim());
  };
  child.stdout?.on("data", lines);
  child.stderr?.on("data", lines);
  const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
  return {
    child,
    pid: child.pid,
    exited,
    async stop() {
      if (child.exitCode !== null || child.signalCode) return;
      child.stdin?.end();
      const t = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(t);
    },
  };
}
