// The tokens a thread used as far back as its agent's own logs go: Claude Code's transcripts and Codex's rollouts, read
// whole, for what a thread used before this machine began to count them as they're used (work.ts's fillIn). Those logs
// come to gigabytes, and this runs beside everything else agentbook-cli does: they're read a piece at a time, only the
// lines that say what was used are parsed, and it rests longer than it works.

import fs from "node:fs";
import path from "node:path";
import { addTokens, chargedAs, codexTokens, hourOf, sum, usedSince } from "../shared/tokens.ts";
import type { Spent, Tokens } from "../shared/tokens.ts";
import type { Session } from "../shared/types.ts";
import { noteTokens } from "./transcript.ts";

const PIECE = 1024 * 1024;
export const REST = 3; // how many times as long as a piece took to rest after it
const FIRST_LINE = 4 * 1024 * 1024; // as much of a rollout as is read for its first line

type Entry = Record<string, any>;

// Each line of a log that has one of `needles` in it, parsed, in order: of all its lines, or of those that begin at byte
// `from` or later, and before byte `to`.
export async function eachLine(file: string, needles: string[], fn: (e: Entry) => void, { from = 0, to = Infinity, rest = REST }: { from?: number; to?: number; rest?: number } = {}): Promise<void> {
  if (from >= to) return;
  const fd = await fs.promises.open(file, "r");
  try {
    const piece = Buffer.alloc(PIECE);
    let partial: Buffer[] = []; // the line it's in the middle of
    let at = Math.max(0, from - 1); // the byte before, too: a line begins at `from` when that one ends the line before
    let midline = from > 0; // still in a line that began before `from`
    for (;;) {
      const { bytesRead: n } = await fd.read(piece, 0, PIECE, at);
      if (!n) break;
      const began = performance.now();
      const got = piece.subarray(0, n);
      const start = midline ? got.indexOf(10) + 1 : 0;
      midline &&= !start;
      // Where the last line to begin before `to` ends, once it's here.
      const last = at + n >= to ? got.indexOf(10, Math.max(0, to - 1 - at)) : -1;
      const end = last < 0 ? got.lastIndexOf(10) : last;
      if (!midline) {
        if (end < start) partial.push(Buffer.from(got.subarray(start)));
        else {
          linesIn(Buffer.concat([...partial, got.subarray(start, end)]), needles, fn);
          partial = [Buffer.from(got.subarray(end + 1))];
        }
      }
      if (last >= 0) return;
      at += n;
      await new Promise((r) => setTimeout(r, rest * (performance.now() - began)));
    }
    linesIn(Buffer.concat(partial), needles, fn);
  } finally {
    await fd.close();
  }
}
function linesIn(data: Buffer, needles: string[], fn: (e: Entry) => void): void {
  const next = needles.map((x) => data.indexOf(x));
  for (;;) {
    const at = Math.min(...next.filter((i) => i >= 0));
    if (!Number.isFinite(at)) return;
    const from = data.lastIndexOf(10, at) + 1;
    const nl = data.indexOf(10, at);
    const to = nl < 0 ? data.length : nl;
    try {
      fn(JSON.parse(data.toString("utf8", from, to)));
    } catch {}
    needles.forEach((x, i) => next[i] >= 0 && next[i] < to && (next[i] = data.indexOf(x, to)));
  }
}

/* ---------- Claude Code ---------- */

// A session's, with its subagents'. `since`: when a side thread was made: what its transcript has from before is the
// conversation it was made from.
export async function claudeSpent(file: string, since: string | null = null, rest?: number): Promise<Spent> {
  const d = { spent: {} as Spent };
  const dir = path.join(file.replace(/\.jsonl$/, ""), "subagents");
  const subs = await fs.promises.readdir(dir).catch(() => [] as string[]);
  for (const f of [file, ...subs.filter((n) => n.endsWith(".jsonl")).map((n) => path.join(dir, n))]) {
    const from = {};
    await eachLine(f, ['"usage":{'], (e) => {
      if (e.type !== "assistant" || !e.message || !e.timestamp || (f === file && e.isSidechain) || (since && e.timestamp < since)) return;
      noteTokens(d, from, e, e.timestamp);
    }, { rest });
  }
  return d.spent;
}

/* ---------- Codex ---------- */

interface Rollout {
  file: string;
  id: string;
  // The thread that spawned it, for an agent of one.
  parent: string | null;
}
// Every rollout under Codex's folder, by its first line. A review Codex makes of its own commands (its "guardian") isn't
// an agent the thread spawned, and Codex doesn't tell agentbook of one as it runs either.
async function rollouts(home: string): Promise<Rollout[]> {
  const out: Rollout[] = [];
  for (const dir of ["sessions", "archived_sessions"]) {
    const names = await fs.promises.readdir(path.join(home, dir), { recursive: true }).catch(() => [] as string[]);
    for (const n of names) {
      if (!/rollout-[^/\\]*\.jsonl$/.test(n)) continue;
      const file = path.join(home, dir, n);
      const m = await firstLine(file).catch(() => null);
      const p = m?.type === "session_meta" ? m.payload : null;
      if (!p?.id) continue;
      const sub = p.source && typeof p.source === "object" ? p.source.subagent : null;
      if (sub && !sub.thread_spawn) continue;
      out.push({ file, id: p.id, parent: sub?.thread_spawn.parent_thread_id || null });
    }
  }
  return out;
}
async function firstLine(file: string): Promise<Entry | null> {
  const fd = await fs.promises.open(file, "r");
  try {
    let had = Buffer.alloc(0);
    while (had.length < FIRST_LINE) {
      const { buffer, bytesRead: n } = await fd.read(Buffer.alloc(64 * 1024), 0, 64 * 1024, null);
      const nl = buffer.subarray(0, n).indexOf(10);
      had = Buffer.concat([had, buffer.subarray(0, nl < 0 ? n : nl)]);
      if (nl >= 0 || !n) return JSON.parse(had.toString("utf8"));
    }
    return null;
  } finally {
    await fd.close();
  }
}
async function rolloutInto(to: Spent, file: string, rest?: number): Promise<void> {
  let model: string | null = null;
  let fast = false;
  let had: Tokens | undefined;
  await eachLine(file, ['"type":"turn_context"', '"type":"thread_settings_applied"', '"type":"token_count"'], (e) => {
    const p = e.payload || {};
    if (e.type === "turn_context") return void (model = p.model || model);
    if (p.type === "thread_settings_applied") return void (fast = /^(fast|priority)$/.test((p.thread_settings || p.settings || p).service_tier || ""));
    if (p.type !== "token_count" || !p.info?.total_token_usage || !p.info.last_token_usage) return;
    const [total, last] = [p.info.total_token_usage, p.info.last_token_usage].map((u) => codexTokens({ inputTokens: u.input_tokens, cachedInputTokens: u.cached_input_tokens, cacheWriteInputTokens: u.cache_write_input_tokens, outputTokens: u.output_tokens }));
    const used = usedSince(had, total, last, true);
    had = total;
    if (used && model && e.timestamp) addTokens(to, hourOf(e.timestamp), chargedAs(model, sum(last) - last[1], fast), used);
  }, { rest });
}
// A thread's, with those of the agents it spawned, and theirs. The list of rollouts is read once for all the threads
// asked about within a few minutes.
export function createCodexLogs(home: () => string | null, isThread: (id: string) => boolean, rest?: number) {
  let listed: { at: number; all: Promise<Rollout[]> } | null = null;
  return async (id: string): Promise<Spent | null> => {
    const folder = home();
    if (!folder) return null;
    if (!listed || Date.now() - listed.at > 10 * 60e3) listed = { at: Date.now(), all: rollouts(folder) };
    const all = await listed.all;
    const mine = new Set([id]);
    for (let n = 0; n !== mine.size; ) {
      n = mine.size;
      for (const r of all) if (r.parent && mine.has(r.parent) && !isThread(r.id)) mine.add(r.id);
    }
    const files = all.filter((r) => mine.has(r.id));
    if (!files.some((r) => r.id === id)) return null;
    const out: Spent = {};
    for (const r of files) await rolloutInto(out, r.file, rest);
    return out;
  };
}

export type SpentInLogs = (s: Session) => Promise<Spent | null>;
