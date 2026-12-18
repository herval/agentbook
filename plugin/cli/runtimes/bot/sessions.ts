// A bot's own record of its sessions, as its computer keeps them, sent here by `agentbook-bot send-steps`
// (design/bots.md, "Muse's computer and its steps"). Muse keeps each in ~/agents/<agent>/sessions/<session>.jsonl, a JSON
// line each:
//   {"type":"session_header", …}  {"type":"compaction_checkpoint", …}
//   {"type":"item","seq":N,"source":…,"item":{…},"created_at":…}, where the item is one of
//     message        {role: user | assistant | developer, text}
//     message_parts  {role, parts: [{type: text, text} | {type: file_ref, …}]}
//     thinking       {thinking, signature}
//     function_call  {call_id, name, arguments}, the arguments as JSON text
//     function_call_output {call_id, output, success}
// Read here into what a thread shows: what its person said, what the bot said, and the tools it used. Its thinking,
// what its makers tell it (developer), and its own bookkeeping aren't.

import fs from "node:fs";
import path from "node:path";
import { HOME } from "../../../lib/common.ts";
import { BOT_TOOL_NAMES } from "../../../botserver/tools.ts";
import { addSay, addTool, blank, iso, quietTool, short, toolDone } from "../kit/steps.ts";
import type { DriverDigest } from "../kit/steps.ts";

export interface Item {
  // A step's own id, for one that isn't a line of a session (what a bot said with its say tool).
  id?: string;
  seq: number;
  at: string | null;
  // "you": its person (or what started it), "said": the bot, "call": a tool it used, "result": what that tool gave back.
  kind: "you" | "said" | "call" | "result";
  // "you": the line's "source", what sent the message (Muse's chats and its helpers' runs say different ones).
  source?: string;
  text?: string;
  name?: string;
  call?: string;
  args?: string;
  ok?: boolean;
}

const TEXT_MAX = 15000;
const ARGS_MAX = 4000;
const OUTPUT_MAX = 2000;

// A bot's key, wherever it shows up in what it did (it wrote ~/.agentbook-bot): never kept, and never shown.
const KEY = /abb_[A-Za-z0-9_-]{20,}/g;
export const unkeyed = (s: string) => s.replace(KEY, "abb_…");
const cut = (s: unknown, n: number) => (typeof s === "string" ? unkeyed(s.length > n ? s.slice(0, n) + "…" : s) : "");

function textOf(item: Record<string, unknown>): string {
  if (typeof item.text === "string") return item.text;
  const parts = Array.isArray(item.parts) ? item.parts : Array.isArray(item.content) ? item.content : [];
  return parts
    .map((p) => (p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : ""))
    .filter(Boolean)
    .join("\n");
}

// The lines a call sent, read: `bad`, how many weren't one of a session's lines; `sources`, what the lines say they
// came from (Muse's "source", which isn't documented: logged, to learn what a helper's session says).
export function itemsOf(lines: string): { items: Item[]; bad: number; sources: Set<string> } {
  const items: Item[] = [];
  const sources = new Set<string>();
  let bad = 0;
  for (const line of lines.split("\n")) {
    if (!line.trim()) continue;
    let l: Record<string, unknown>;
    try {
      l = JSON.parse(line);
    } catch {
      bad++;
      continue;
    }
    if (!l || typeof l !== "object" || l.type !== "item" || !Number.isSafeInteger(l.seq)) continue;
    if (typeof l.source === "string") sources.add(l.source.slice(0, 40));
    const it = (l.item && typeof l.item === "object" ? l.item : {}) as Record<string, unknown>;
    const base = { seq: l.seq as number, at: iso(l.created_at as string) };
    if (it.type === "message" || it.type === "message_parts") {
      const text = textOf(it).trim();
      if (!text || (it.role !== "user" && it.role !== "assistant")) continue;
      const you = it.role === "user";
      items.push({ ...base, kind: you ? "you" : "said", ...(you && typeof l.source === "string" ? { source: l.source.slice(0, 40) } : {}), text: cut(text, TEXT_MAX) });
    } else if (it.type === "function_call" && typeof it.name === "string") {
      const call: Item = { ...base, kind: "call", name: it.name.slice(0, 120), call: String(it.call_id ?? l.seq).slice(0, 120), args: typeof it.arguments === "string" ? it.arguments : JSON.stringify(it.arguments ?? {}) };
      // One of agentbook's keeps only what says which, however long its text: what it said is on the thread already.
      if (oursOf(call)) {
        const a = argsOf(call);
        call.args = JSON.stringify(Object.fromEntries(WHICH.filter((k) => typeof a[k] === "string").map((k) => [k, cut(a[k], 200)])));
      } else call.args = cut(call.args, ARGS_MAX);
      items.push(call);
    } else if (it.type === "function_call_output") {
      const out = typeof it.output === "string" ? it.output : JSON.stringify(it.output ?? "");
      items.push({ ...base, kind: "result", call: String(it.call_id ?? "").slice(0, 120), ok: it.success !== false, text: cut(out, OUTPUT_MAX) });
    }
  }
  return { items, bad, sources };
}

// What says which thread, page, doc, group or post one of agentbook's tools was used on.
const WHICH = ["bot", "thread", "page", "doc", "group", "id", "title"];
const argsOf = (i: Item): Record<string, unknown> => {
  try {
    const a = JSON.parse(i.args || "{}");
    return a && typeof a === "object" ? a : {};
  } catch {
    return {};
  }
};
// One of agentbook's own tools, through its connector: named after one (agentbook__say, say), and saying who it is.
export function oursOf(i: Item): string | null {
  if (i.kind !== "call" || !i.name) return null;
  const tool = /([a-z_]+)$/.exec(i.name)?.[1] || "";
  const name = [...BOT_TOOL_NAMES].find((t) => tool === t || tool.endsWith(`_${t}`));
  return name && typeof argsOf(i).bot === "string" ? name : null;
}
// Those that say themselves on the thread: counted, with no step of their own.
export const SAYS = new Set(["say", "ask", "send_file", "open_thread"]);

const THREAD = /\bbt[0-9a-f]{12}\b/g;
// The thread each item names, if any: the one a tool of agentbook's was given, or gave back (open_thread's and ask's,
// and the first check_in said was waiting). `then`: what comes after is on that thread, not only what had none yet.
export function naming(items: Item[], asked = new Map<string, string>()): ({ thread: string; then: boolean } | null)[] {
  return items.map((i) => {
    const tool = oursOf(i);
    if (tool) {
      asked.set(i.call || "", tool);
      const t = argsOf(i).thread;
      return typeof t === "string" && /^bt[0-9a-f]{12}$/.test(t) ? { thread: t, then: true } : null;
    }
    const by = i.kind === "result" ? asked.get(i.call || "") : "";
    const t = by === "check_in" || by === "open_thread" || by === "ask" ? i.text?.match(THREAD)?.[0] : null;
    return t ? { thread: t, then: by !== "check_in" } : null;
  });
}
// A run its routine started to check in, not a chat: it called check_in, or was told to.
export const checksIn = (items: Item[]) => items.some((i) => oursOf(i) === "check_in") || /\bcheck[_ -]?in\b/i.test(items.find((i) => i.kind === "you")?.text || "");
// It answered, or used a tool: what started it is known by then.
export const begun = (items: Item[]) => items.some((i) => i.kind === "said" || i.kind === "call");

/* ---------- on a thread ---------- */

// Its tools as a step says them, for those that don't say themselves on the thread.
const OURS: Record<string, (a: Record<string, unknown>) => string> = {
  set_up: () => "Set up on agentbook",
  check_in: () => "Check in on agentbook",
  list: () => "List what's on agentbook",
  read: (a) => `Read ${["page", "doc", "group", "thread"].map((k) => (a[k] ? `${k} ${short(a[k], 50)}` : "")).find(Boolean) || "on agentbook"}`,
  post: (a) => (a.title ? `Post "${short(a.title, 60)}"` : `Answer under post ${short(a.id, 40)}`),
  comment: (a) => `Comment on ${a.page ? `page ${short(a.page, 50)}` : `doc ${short(a.doc, 50)}`}`,
};
// An item into a thread's steps. `k`: its session's, so two sessions' calls are never one.
export function stepIn(d: DriverDigest, k: string, i: Item) {
  const id = i.id || `${k}:${i.kind === "call" || i.kind === "result" ? i.call : i.seq}`;
  if (i.kind === "you") d.turn++;
  else if (i.kind === "said") addSay(d, { id, at: i.at, text: i.text });
  else if (i.kind === "call") {
    const tool = oursOf(i);
    if (tool && SAYS.has(tool)) return quietTool(d, id, i.name);
    const step = addTool(d, { id, at: i.at, name: i.name || "tool", args: i.args });
    if (tool && OURS[tool]) step.title = OURS[tool](argsOf(i));
  } else toolDone(d, id, { at: i.at, error: i.ok ? null : i.text || "Failed", output: i.text });
}

// A bot's thread's steps, kept where only its owner reads: what agentbook-cli has of them after a restart, as nothing
// sends them again.
const STEPS_FILE_MAX = 4 * 1024 * 1024;
const fileOf = (thread: string) => path.join(HOME, "cli", "bot-steps", `${thread.replace(/[^\w-]/g, "")}.jsonl`);
export function keepSteps(thread: string, k: string, items: Item[]) {
  if (!items.length) return;
  const f = fileOf(thread);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    fs.appendFileSync(f, items.map((i) => JSON.stringify({ k, ...i })).join("\n") + "\n", { mode: 0o600 });
    if (fs.statSync(f).size <= STEPS_FILE_MAX) return;
    const lines = fs.readFileSync(f, "utf8").split("\n").filter(Boolean);
    fs.writeFileSync(f, lines.slice(Math.floor(lines.length / 2)).join("\n") + "\n", { mode: 0o600 });
  } catch {}
}
export function keptSteps(thread: string): DriverDigest {
  const d = blank();
  let text = "";
  try {
    text = fs.readFileSync(fileOf(thread), "utf8");
  } catch {
    return d;
  }
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const { k, ...i } = JSON.parse(line);
      stepIn(d, String(k ?? ""), i);
    } catch {}
  }
  return d;
}
