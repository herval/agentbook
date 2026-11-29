// What a Claude Code session's Bash calls set running on their own: a `cmd &`, a `( … ) &`, nohup, setsid. Claude
// Code tracks only what it starts itself (run_in_background, Monitor), so these run on after the turn, after a Stop,
// after the session sleeps or ends, and nobody hears when they finish: a render queued behind another, a dev server,
// a headless browser. Here they're found again, by process group, so their thread can show them and stop them.
//
// A group is a session's when
// - it runs on its own: each of its processes hangs off another of them, or off launchd (the shell that started it
//   ended); one whose parent is a live process outside it (a Bash call still running, Claude Code's own background
//   task, an MCP server) isn't left over from anything;
// - it carries the session's mark: Claude Code's CLAUDE_CODE_SESSION_ID in one of its processes' environment, or one
//   of Claude Code's own shells still running one of the session's calls (macOS shows nobody the environment of its
//   own programs, /bin/zsh and /usr/bin/* among them);
// - it began while one of the session's calls that backgrounds something ran. A daemon a hook or a plugin started has
//   the mark too, but no such call, so it isn't a thread's to stop.

import { execFile } from "node:child_process";
import fs from "node:fs";

export interface Proc {
  pid: number;
  ppid: number;
  pgid: number;
  uid: number;
  started: number; // ms, to the second
  command: string; // as ps prints it
  sids?: string[]; // CLAUDE_CODE_SESSION_ID in its environment, where the system shows that
}
// A Bash call that backgrounds something (transcript.ts's noteSpawn): when it ran, what it was called, its command's
// key (commandKey).
export interface Spawn {
  at: string;
  done: string | null;
  title: string;
  key: string;
}
export interface LeftGroup {
  id: string; // `pg:<pgid>`, the page's id for it
  pgid: number;
  title: string;
  started: string;
  now: string; // what runs in it now, its newest process's command
  pids: number[];
}

const SLACK_MS = 3000; // ps says when a process started to the second; a call's times are when its lines were written
const KILL_AFTER_MS = 4000;
const KEY_MAX = 2000;
const NOW_MAX = 200;

// A command's words, as they compare across what Claude Code wrote down and what ps prints of its shell: ps shows a
// newline as \012 and the shell's quoting adds its own quotes, so only letters and digits count.
export const commandKey = (command: string) =>
  String(command || "")
    .replace(/\\[0-7]{3}/g, " ")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .slice(0, KEY_MAX);

// The command one of Claude Code's own Bash shells runs (`zsh -c source …/shell-snapshots/snapshot-… && eval '<it>'
// < /dev/null && pwd -P >| …`), or null for any other process.
export function shellCommand(argv: string): string | null {
  if (!/\/shell-snapshots\/snapshot-/.test(argv)) return null;
  const i = argv.indexOf(" eval ");
  if (i < 0) return null;
  const rest = argv.slice(i + 6);
  const j = rest.lastIndexOf(" < /dev/null");
  return j >= 0 ? rest.slice(0, j) : rest;
}

// What a process is doing, as its row says it: its program without its folder, and for one of Claude Code's shells,
// the first line of what it runs.
function shown(p: Proc) {
  const sh = shellCommand(p.command);
  const text = sh != null ? sh.replace(/^'|'$/g, "").split(/\\012|\n/)[0] : p.command.replace(/^\S*\//, "");
  return text.length > NOW_MAX ? `${text.slice(0, NOW_MAX - 1)}…` : text;
}

// Never one to stop: Claude Code itself (a session started from a Bash call), and whatever a system runs its orphans
// under.
const CLAUDE = /(^|\/)claude(\s|$)|\/claude\/versions\//;
const REAPER = /^(\S*\/)?(launchd|systemd|init|tini|dumb-init|docker-init|s6-svscan|runsvdir)(\s|$)/;

// A process group on its own that carries some session's mark: what each scan works out once, for every thread.
export interface Loose {
  pgid: number;
  pids: number[];
  began: number; // when its first process started
  sids: Set<string>; // the session ids in its processes' environment
  keys: Set<string>; // the commands of Claude Code's shells in it (commandKey)
  now: string;
}
// The groups among `procs` that run on their own and carry a session's mark, for this account (`uid`), apart from
// `spare` pids and their groups (agentbook's own).
export function looseGroups(procs: Proc[], { uid, spare = [] }: { uid: number; spare?: number[] }): Loose[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const spareGroups = new Set(spare.map((p) => byPid.get(p)?.pgid).filter(Boolean));
  const groups = new Map<number, Proc[]>();
  for (const p of procs) if (p.pgid > 1) (groups.get(p.pgid) || groups.set(p.pgid, []).get(p.pgid)).push(p);
  const out: Loose[] = [];
  for (const [pgid, members] of groups) {
    if (spareGroups.has(pgid) || members.some((m) => m.uid !== uid || spare.includes(m.pid) || CLAUDE.test(m.command))) continue;
    const sids = new Set(members.flatMap((m) => m.sids || []));
    const keys = new Set(members.map((m) => shellCommand(m.command)).filter((c) => c != null).map(commandKey));
    if (!sids.size && !keys.size) continue;
    const inside = new Set(members.map((m) => m.pid));
    const onItsOwn = members.every((m) => {
      if (inside.has(m.ppid) || m.ppid <= 1) return true;
      const parent = byPid.get(m.ppid);
      return !parent || REAPER.test(parent.command);
    });
    if (!onItsOwn) continue;
    const front = members.reduce((a, b) => (b.started > a.started || (b.started === a.started && b.pid > a.pid) ? b : a));
    out.push({ pgid, pids: members.map((m) => m.pid).sort((a, b) => a - b), began: Math.min(...members.map((m) => m.started)), sids, keys, now: shown(front) });
  }
  return out;
}
// Which of those are a session's (its ids: its session ids; its spawns), each named for the call that started it.
export function matchGroups(loose: Loose[], { ids, spawns, now = Date.now() }: { ids: string[]; spawns: Spawn[]; now?: number }): LeftGroup[] {
  if (!spawns.length || !loose.length) return [];
  const byKey = new Map(spawns.filter((s) => s.key).map((s) => [s.key, s]));
  const out: LeftGroup[] = [];
  for (const g of loose) {
    const marked = ids.some((x) => x && g.sids.has(x));
    const by = [...g.keys].map((k) => byKey.get(k)).find(Boolean);
    if (!marked && !by) continue;
    const during = (s: Spawn) => Date.parse(s.at) - SLACK_MS <= g.began && g.began <= (s.done ? Date.parse(s.done) : now) + SLACK_MS;
    const call = by && during(by) ? by : spawns.filter(during).at(-1);
    if (call) out.push({ id: `pg:${g.pgid}`, pgid: g.pgid, title: call.title, started: new Date(g.began).toISOString(), now: g.now, pids: g.pids });
  }
  return out.sort((a, b) => a.started.localeCompare(b.started));
}
export const groupsOf = (procs: Proc[], { ids, spawns, uid, spare = [], now = Date.now() }: { ids: string[]; spawns: Spawn[]; uid: number; spare?: number[]; now?: number }) =>
  spawns.length ? matchGroups(looseGroups(procs, { uid, spare }), { ids, spawns, now }) : [];

/* ---------- reading the system's processes ---------- */

const sh = (cmd: string, args: string[]) => new Promise<string>((resolve) => execFile(cmd, args, { timeout: 10000, maxBuffer: 32 * 1024 * 1024 }, (_err, out) => resolve(String(out || ""))));

// ps's elapsed time, [[dd-]hh:]mm:ss, in seconds.
export function elapsed(t: string) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(String(t).trim());
  return m ? ((Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3])) * 60 + Number(m[4]) : null;
}
// One line of `ps -o pid=,ppid=,pgid=,uid=,etime=,command=`.
export function parsePs(text: string, now = Date.now()): Proc[] {
  const out: Proc[] = [];
  for (const line of String(text).split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s(.*)$/.exec(line);
    const secs = m && elapsed(m[5]);
    if (m && secs != null) out.push({ pid: +m[1], ppid: +m[2], pgid: +m[3], uid: +m[4], started: Math.floor((now - secs * 1000) / 1000) * 1000, command: m[6] });
  }
  return out;
}
const SID = /\bCLAUDE_CODE_SESSION_ID=([0-9A-Za-z-]{8,80})/g;
const sidsIn = (text: string) => [...String(text).matchAll(SID)].map((m) => m[1]);

// The processes that could be left over (in a group on its own), with the session ids in their environment: from
// /proc where there's one, else ps -E, which macOS answers for programs that aren't its own.
async function environments(pids: number[]): Promise<Map<number, string[]>> {
  const got = new Map<number, string[]>();
  if (!pids.length) return got;
  if (fs.existsSync("/proc/self/environ")) {
    for (const pid of pids) {
      try {
        const env = fs.readFileSync(`/proc/${pid}/environ`, "latin1").split("\0");
        const ids = env.filter((x) => x.startsWith("CLAUDE_CODE_SESSION_ID=")).map((x) => x.slice(23));
        if (ids.length) got.set(pid, ids);
      } catch {}
    }
    return got;
  }
  for (let i = 0; i < pids.length; i += 200) {
    const text = await sh("ps", ["-wwE", "-o", "pid=,command=", "-p", pids.slice(i, i + 200).join(",")]);
    for (const line of text.split("\n")) {
      const m = /^\s*(\d+)\s/.exec(line);
      const ids = m ? sidsIn(line) : [];
      if (ids.length) got.set(+m[1], ids);
    }
  }
  return got;
}
export async function processes(): Promise<Proc[]> {
  const now = Date.now();
  const all = parsePs(await sh("ps", ["-A", "-ww", "-o", "pid=,ppid=,pgid=,uid=,etime=,command="]), now);
  const uid = typeof process.getuid === "function" ? process.getuid() : -1;
  const byPid = new Map(all.map((p) => [p.pid, p]));
  // Only a group with a process off launchd (or off nothing) can be on its own: those are the ones worth a look.
  const loose = new Set(all.filter((p) => p.uid === uid && p.pgid > 1 && (p.ppid <= 1 || !byPid.has(p.ppid) || REAPER.test(byPid.get(p.ppid).command))).map((p) => p.pgid));
  const candidates = all.filter((p) => loose.has(p.pgid));
  const env = await environments(candidates.map((p) => p.pid));
  for (const p of candidates) if (env.has(p.pid)) p.sids = env.get(p.pid);
  return all;
}

/* ---------- the machine's scanner ---------- */

const REFRESH_MS = Number(process.env.AGENTBOOK_DETACHED_MS) || 10e3; // a test reads them oftener
const WANTED_MS = 10 * 60e3;

// One scan of the machine's processes for every thread, kept a few seconds and again while any thread could have
// something left over; `changed` when what's left over changed.
export function createDetached({ log = (_: string) => {}, changed = () => {} } = {}) {
  let loose: Loose[] = [];
  let at = 0;
  let running: Promise<void> | null = null;
  let wanted = 0;
  let seen = "";
  const uid = typeof process.getuid === "function" ? process.getuid() : -1;
  // What a thread's rows are made of: the groups, their processes, and what runs in each.
  const sig = (list: Loose[]) => list.map((g) => `${g.pgid}:${g.pids.join("/")}:${g.now}`).join(",");
  function refresh(): Promise<void> {
    if (running) return running;
    running = processes()
      .then((list) => {
        loose = looseGroups(list, { uid, spare: [process.pid] });
        at = Date.now();
        const now = sig(loose);
        if (now !== seen) {
          seen = now;
          changed();
        }
      })
      .catch((e) => log(`detached: reading processes: ${e.message}`))
      .finally(() => (running = null));
    return running;
  }
  const timer = setInterval(() => {
    if (Date.now() < wanted && Date.now() - at >= REFRESH_MS) refresh();
  }, REFRESH_MS);
  timer.unref?.();

  // What a session (its ids, its spawns) left running on its own, as of the latest scan; never a group with one of
  // `spare` (its own process) in it.
  const mine = (ids: string[], spawns: Spawn[], spare: number[]) => matchGroups(loose, { ids, spawns }).filter((g) => !g.pids.some((p) => spare.includes(p)));
  function of(ids: string[], spawns: Spawn[], spare: number[] = []): LeftGroup[] {
    if (!spawns.length) return [];
    wanted = Date.now() + WANTED_MS;
    if (!at) refresh();
    return mine(ids, spawns, spare);
  }

  // Stop one of them, read again first, so it's still the session's: SIGTERM to its group, SIGKILL to what's left of
  // it a few seconds later. `sent`: once it's been told to end. -> { stopped, title } or { error }.
  async function stop(pgid: number, ids: string[], spawns: Spawn[], { spare = [], wait = KILL_AFTER_MS, sent = null }: { spare?: number[]; wait?: number; sent?: ((g: LeftGroup) => void) | null } = {}) {
    await refresh();
    const g = mine(ids, spawns, spare).find((x) => x.pgid === pgid);
    if (!g) return { error: "It isn't running anymore." };
    try {
      process.kill(-pgid, "SIGTERM");
    } catch (e) {
      return { error: e.code === "ESRCH" ? "It isn't running anymore." : `agentbook couldn't stop it: ${e.message}` };
    }
    sent?.(g);
    const alive = () => {
      try {
        process.kill(-pgid, 0);
        return true;
      } catch (e) {
        return e.code === "EPERM";
      }
    };
    const until = Date.now() + wait;
    while (Date.now() < until && alive()) await new Promise((r) => setTimeout(r, 150));
    if (alive()) {
      try {
        process.kill(-pgid, "SIGKILL");
      } catch {}
    }
    // A read already under way may have begun before it ended: read again after it.
    void (running || Promise.resolve()).then(() => refresh());
    return { stopped: g.pids.length, title: g.title };
  }

  return { of, stop, refresh, close: () => clearInterval(timer) };
}
