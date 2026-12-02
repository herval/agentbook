// The servers a thread has running on its machine, for the Workbench's Preview: the TCP ports listening here whose
// process works in its folder (a dev server it started in a Bash call, a ▶ run, its terminal, or you did there). A
// process is the thread's whose folder holds its working folder most closely, so a worktree's server is its threads',
// not the main checkout's. Never agentbook's own, Claude Code's, or a browser's (a headless Chrome's debugging port).
// lsof says what listens and where each process works; a system without it has none to show.

import { execFile } from "node:child_process";
import fs from "node:fs";

export interface Listening {
  pid: number;
  ppid: number;
  command: string;
  port: number;
  host: string;
}
export interface Server {
  port: number;
  host: string;
  pid: number;
  command: string;
}

const sh = (cmd: string, args: string[]) => new Promise<string>((resolve) => execFile(cmd, args, { timeout: 8000, maxBuffer: 8 * 1024 * 1024 }, (_err, out) => resolve(String(out || ""))));

// `lsof -nP -iTCP -sTCP:LISTEN -FpRcn`: a process's lines (p<pid>, R<ppid>, c<command>), then each socket's (f<fd>,
// n<address>:<port>). A port it listens on twice (IPv4 and IPv6) counts once.
export function parseListen(text: string): Listening[] {
  const out: Listening[] = [];
  const seen = new Set<string>();
  let cur: Omit<Listening, "port" | "host"> | null = null;
  for (const line of String(text).split("\n")) {
    const k = line[0];
    const v = line.slice(1);
    if (k === "p") cur = { pid: Number(v), ppid: 0, command: "" };
    else if (!cur) continue;
    else if (k === "R") cur.ppid = Number(v);
    else if (k === "c") cur.command = v;
    else if (k === "n") {
      const m = /^(.*):(\d+)$/.exec(v);
      if (!m || seen.has(`${cur.pid}:${m[2]}`)) continue;
      seen.add(`${cur.pid}:${m[2]}`);
      out.push({ ...cur, port: Number(m[2]), host: m[1] });
    }
  }
  return out;
}
// `lsof -a -nP -d cwd -p <pids> -Fpn`: each process's working folder.
export function parseCwds(text: string): Map<number, string> {
  const out = new Map<number, string>();
  let pid = 0;
  for (const line of String(text).split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n" && pid) out.set(pid, line.slice(1));
  }
  return out;
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};
const within = (dir: string, folder: string) => dir === folder || dir.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
// The one of `folders` that holds `dir` most closely, or null.
export function ownerOf(dir: string, folders: string[]): string | null {
  let best: string | null = null;
  for (const f of folders) if (within(dir, f) && (!best || f.length > best.length)) best = f;
  return best;
}

// By its name, as lsof gives it (its first 15 letters).
const NEVER = /^(claude|Google Chrome|Chromium|chrome|msedge|firefox|Safari)/i;

// What of `list` (with their working folders, `cwds`) is `folder`'s, of all the threads' `folders`, apart from `spare`
// (agentbook's own process).
export function serversOf(list: Listening[], cwds: Map<number, string>, folder: string, { folders, spare = [] }: { folders: string[]; spare?: number[] }): Server[] {
  const mine = real(folder);
  const all = [...new Set([...folders.map(real), mine])];
  const out = new Map<number, Server>();
  for (const l of list) {
    // What agentbook starts itself counts (a ▶ run's server is its child): only its own process doesn't.
    if (spare.includes(l.pid) || NEVER.test(l.command)) continue;
    const dir = cwds.get(l.pid);
    if (!dir || ownerOf(real(dir), all) !== mine) continue;
    if (!out.has(l.port)) out.set(l.port, { port: l.port, host: l.host, pid: l.pid, command: l.command });
  }
  return [...out.values()].sort((a, b) => a.port - b.port);
}

// The servers running from `folder` on this machine now.
export async function serversIn(folder: string, opts: { folders: string[]; spare?: number[] }): Promise<Server[]> {
  if (!folder) return [];
  const list = parseListen(await sh("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-FpRcn"]));
  const pids = [...new Set(list.map((l) => l.pid))];
  if (!pids.length) return [];
  const cwds = parseCwds(await sh("lsof", ["-a", "-nP", "-d", "cwd", "-p", pids.join(","), "-Fpn"]));
  return serversOf(list, cwds, folder, opts);
}
