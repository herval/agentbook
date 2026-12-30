// Live progress and session facts, from Claude Code's transcripts.
//
// Claude Code appends every step of a session to a JSONL transcript as it happens: what Claude says between
// tool calls, each tool call, each result, plus facts like the session's title ("ai-title"), its model, the
// pull requests it opened ("pr-link") and how long each turn took ("turn_duration"). agentbook follows
// those files and turns them into a digest per post: its steps, its plan (from TodoWrite), and a summary.
// Pictures the agent saw (a screenshot it took, an image it read) stay in the transcript, inside the tool's
// result: the digest counts them on their step, and reads them back when someone looks.

import { textOf, typedPart } from "../shared/text.ts";
import { goalAsk, goalOpen, sameGoal } from "../shared/goals.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COMMITS, diffTexts, filesChanged, noteEdit, shaIn, sizeOf } from "./changes.ts";
import { notePrs } from "../shared/prs.ts";
import { addTokens, chargedAs, claudeTokens, hourOf, sum } from "../shared/tokens.ts";
import { TYPED_INTO } from "../lib/common.ts";
import { going, KEPT_MS, settle, stateOf, type Worker } from "./workers.ts";
import { commandKey, type Spawn } from "./detached.ts";
import type { Loop, Session } from "../shared/types.ts";
import type { Mode } from "../shared/runtimes.ts";
import type { McpServerSeen, McpState } from "../shared/types.ts";
import { answerIn, connectorCall, countMcp, mcpKey, mcpTool, NOT_RUN } from "../shared/mcps.ts";
import { isVersion, olderVersion } from "../shared/versions.ts";
import { liveWeb, noteWeb, usesBrowser, webAsked, webNow, type HasWeb, type WebNow } from "./web-pages.ts";
import { beyond, plus, saidOf, tallyOf, type Counting, type Tally } from "../shared/tally.ts";

// Claude Code's permission modes as a thread's (shared/runtimes.ts). Accept edits and Don't ask have none: a session
// in one keeps the mode it had.
const MODES: Record<string, Mode> = { default: "ask", manual: "ask", auto: "auto", plan: "plan", bypassPermissions: "full" };

const KEEP = 3000; // steps kept per session
const MAX_READ = 8 << 20; // never read more than this per poll
// How much of a transcript to read when first following it. What a longer one says before that is counted apart
// (counts.ts).
export const FIRST_READ = Number(process.env.AGENTBOOK_FIRST_READ) || 24 << 20;
const PROJECTS = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");

const short = (s, n = 90) => {
  s = String(s ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};
// What an agent said, as it wrote it (its lines kept: a thread's page shows it in its conversation), up to a few pages.
export const said = (s, n = 4000) => {
  s = String(s ?? "").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};
// The step a session is on, for the live line: of what it said, just its first line.
export const liveStep = (st) => (st?.kind === "say" ? { ...st, text: short(st.text.split("\n")[0], 300) } : st);

// A browser's tool that goes to a page (Claude in Chrome's, the built-in browser's, Playwright's, Chrome DevTools'),
// by the last part of its name.
const BROWSE = /(?:^|__)(?:navigate|browser_navigate|navigate_page|new_page)$/;
const webUrl = (u) => (typeof u === "string" && /^https?:\/\/[^\s]+$/i.test(u) && u.length <= 2000 ? u : null);
// What a step names that its row can show by name: the file it read or changed (`path`, absolute) or the page it
// read or went to (`url`). The page shows the file's name and the page's title, opens them, and the rest of the title
// says what it did with them ("Read", "Edit", "Open"). Or the MCP server it called (`server`, its name on Connectors), which
// the page shows with its mark.
export function stepLink(name, input: ToolInput = {}): { path?: string; url?: string; server?: string } {
  const server = connectorCall(name, input)?.server;
  if (server) return { server };
  const p = ["Read", "Edit", "MultiEdit", "Write"].includes(name) ? input.file_path : name === "NotebookEdit" ? input.notebook_path : null;
  if (typeof p === "string" && path.isAbsolute(p)) return { path: p };
  const url = name === "WebFetch" || BROWSE.test(String(name || "")) ? webUrl(input.url) : null;
  return url ? { url } : {};
}
// The title of the page a browser went to, as its result says: Claude in Chrome lists its tabs (`tabId 7: "Title"
// ("https://…")`), Playwright says "Page Title: …". Chrome names a tab by its address until the page has loaded.
export function pageTitles(text): [string, string][] {
  const t = String(text || "");
  const out: [string, string][] = [];
  for (const m of t.matchAll(/tabId \d+: "([^"\n]{1,300})" \("([^"\n]{1,2000})"\)/g)) if (m[1] !== m[2]) out.push([m[2], m[1]]);
  const pw = /^- Page URL: (\S+)\s*$\n^- Page Title: (.+)$/m.exec(t);
  if (pw && pw[2].trim()) out.push([pw[1], pw[2].trim()]);
  return out;
}
// A step that went to a page gets the page's title once a result names it: its own, or a later one from the same
// browser (Chrome's navigate often answers before the page has its title).
const sameUrl = (a, b) => a === b || a.replace(/\/$/, "") === b.replace(/\/$/, "");
function notePages(d, text) {
  if (!d.opened?.length) return;
  for (const [url, title] of pageTitles(text))
    for (const st of d.opened) if (!st.page && sameUrl(st.url, url)) st.page = short(title, 120);
}

// A browser's tool, and where that left the browser once it's back (web-pages.ts). `d`: its digest, or a subagent's
// transcript.
const answerText = (b) => (typeof b.content === "string" ? b.content : (Array.isArray(b.content) ? b.content : []).map((x) => (x?.type === "text" ? x.text || "" : "")).join("\n"));
function askBrowser(d, b, turn, n) {
  if (!usesBrowser(b.name, b.input)) return;
  const call = { tool: b.name, input: b.input };
  (d.browsing ||= new Map()).set(b.id, call);
  webAsked(d, { turn, n, ...call });
}
function browserBack(d, b, turn, n) {
  const call = d.browsing?.get(b.tool_use_id);
  if (!call) return;
  d.browsing.delete(b.tool_use_id);
  noteWeb(d, { turn, n, ...call, text: answerText(b) });
}

// One line for a tool call, in the same voice as Claude Code's Bash descriptions ("Run the tests").
// ab_search and ab_thread_read, under whatever name an agent has them (mcp__plugin_agentbook_agentbook__ab_search,
// mcp__agentbook__ab_search, ab_search): the agentbook tools that are steps, on every agent.
export const SEEN_TOOL = /(?:^|_)ab_(?:search|thread_read)$/;
// Whether a call to one of agentbook's own tools is a step all the same: those, and a call to a server on its person's
// Connectors page (ab_mcp), by the server's name and the tool's.
export const seenTool = (name, input): boolean => SEEN_TOOL.test(String(name || "")) || !!connectorCall(name, input);
// A step's title once its call is back with `text`: one that only asked its person says so.
export const askedTitle = (step: { tool?: string; title?: string }, text) => (/(?:^|_)ab_mcp$/.test(step.tool || "") && String(text || "").startsWith(NOT_RUN) ? `Ask to use ${step.title}` : step.title);
export function seenTitle(name, input) {
  const c = connectorCall(name, input);
  if (c) return `${c.server} ${c.tool}`;
  let a = input;
  if (typeof a === "string") {
    try {
      a = JSON.parse(a);
    } catch {
      a = {};
    }
  }
  a ||= {};
  if (/ab_search$/.test(name)) return `Search threads for "${short(a.q, 80)}"`;
  return a.thread ? `Read thread ${short(a.thread, 60)}` : "Read this conversation";
}

// A tool call's input, as the transcript (or another runtime's step) has it: the fields of Claude Code's tools that
// describeTool reads, by tool, and whatever else the tool takes.
export interface ToolInput {
  description?: string;
  command?: string;
  file_path?: string;
  notebook_path?: string;
  pattern?: string;
  url?: string;
  query?: string;
  prompt?: string;
  skill?: string;
  todos?: { status?: string; activeForm?: string; content?: string }[];
  recurring?: boolean;
  cron?: string;
  id?: string;
  stop?: boolean;
  delaySeconds?: number;
  reason?: string;
  action?: string;
  [k: string]: unknown;
}

export function describeTool(name, input: ToolInput = {}, cwd = "") {
  const rel = (p) => (p && cwd && String(p).startsWith(cwd + "/") ? String(p).slice(cwd.length + 1) : String(p || ""));
  const host = (u) => {
    try {
      return new URL(u).host;
    } catch {
      return short(u, 40);
    }
  };
  switch (name) {
    case "Bash":
      return input.description ? short(input.description) : `Run ${short(input.command, 70)}`;
    case "Monitor":
      return input.description ? `Watch ${short(input.description)}` : `Watch ${short(input.command, 70)}`;
    // A message to another agent: a subagent's to the session that started it ("main"), the session's to one of its
    // subagents (by its id), or to another session.
    case "SendMessage": {
      const said = typeof input.message === "string" ? input.message : typeof input.summary === "string" ? input.summary : "";
      const to = String(input.to || "");
      return `${to === "main" ? "Tell its parent" : `Message ${short(to, 30)}`}${said ? `: ${short(said, 80)}` : ""}`;
    }
    case "Read":
      return `Read ${short(rel(input.file_path), 70)}`;
    case "Edit":
    case "MultiEdit":
      return `Edit ${short(rel(input.file_path), 70)}`;
    case "Write":
      return `Write ${short(rel(input.file_path), 70)}`;
    case "NotebookEdit":
      return `Edit ${short(rel(input.notebook_path), 70)}`;
    case "Grep":
      return `Search for “${short(input.pattern, 50)}”`;
    case "Glob":
      return `Find files matching ${short(input.pattern, 50)}`;
    case "WebFetch":
      return `Read ${host(input.url)}`;
    case "WebSearch":
      return `Search the web for “${short(input.query, 60)}”`;
    case "Task":
    case "Agent":
      return `Subagent: ${short(input.description || input.prompt, 70)}`;
    case "Skill":
      return `Use the ${short(input.skill || input.command, 40)} skill`;
    case "TodoWrite": {
      const todos = input.todos || [];
      const now = todos.find((t) => t.status === "in_progress");
      return now ? `Plan: ${short(now.activeForm || now.content, 70)}` : "Update the plan";
    }
    case "CronCreate":
      return `${input.recurring === false ? "Schedule once" : "Loop"}: “${short(loopName(input.prompt), 50)}” (${short(input.cron, 30)})`;
    case "CronDelete":
      return `Stop the loop ${short(input.id, 20)}`;
    case "CronList":
      return "List its loops";
    case "ScheduleWakeup":
      return input.stop ? "Stop the loop" : `Check back in ${Math.round((Number(input.delaySeconds) || 60) / 60)}m${input.reason ? `: ${short(input.reason, 60)}` : ""}`;
    default: {
      if (seenTool(name, input)) return seenTitle(name, input);
      if (name.startsWith("mcp__")) {
        const [, server = "", tool = ""] = name.split("__");
        // Chrome's and computer use's screenshots, whichever tool takes them.
        if (input.action === "screenshot" || /(^|_)screenshot$/.test(tool)) return "Take a screenshot";
        if (BROWSE.test(name) && webUrl(input.url)) return `Open ${short(host(input.url), 60)}`;
        return `Use ${server.replace(/^plugin_[^_]+_/, "").replace(/^claude_ai_/, "")} ${tool.replace(/_mcp$/, "").replace(/[-_]/g, " ")}`;
      }
      return `Use ${name}`;
    }
  }
}

// Tools that show up on agentbook anyway, or say nothing about the work. Not ab_search and a read of what it found:
// you should see when an agent went through other threads, and for what.
const QUIET = (name, input) => ((name.startsWith("mcp__plugin_agentbook_") || SHARED_CALL.test(name)) && !seenTool(name, input)) || name === "ToolSearch" || name === "TodoWrite" || name === WRAP_UP;

// Claude Desktop's next-step box: a session there ends its turn by calling Desktop's own tool with a question for
// the person (`ask`) and the buttons under it (`actions`: [{ label }], some with an `action` of Desktop's own, as
// create_pr), and is told to leave the question out of its closing words, since the box asks it. Only its transcript
// has it. Kept for the turn it was made in: its question, and its buttons' labels (one without a label is a
// feature of Desktop's, as its Auto-fix switch, and nothing to say).
const WRAP_UP = "mcp__ccd_turn__wrap_up";
function noteWrapUp(d, b) {
  if (b.name !== WRAP_UP) return;
  const text = (x, n) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, n) : "");
  const replies = (Array.isArray(b.input?.actions) ? b.input.actions : []).map((a) => text(a?.label, 100)).filter(Boolean);
  const ask = text(b.input?.ask, 300);
  d.wrap = ask || replies.length ? { turn: d.turn, ask, replies } : null;
}

// agentbook's tools called through a server that isn't the session's own: one an app runs for every session in it
// (Claude Desktop passes the servers in its own config to its Code sessions, where the tools are
// mcp__agentbook__ab_post beside the plugin's mcp__plugin_agentbook_agentbook__ab_post). That server can't say which
// session called, and the session's transcript can: each such call is kept from its tool_use until its result, so
// agentbook-cli finds who made the one it just got (caller, below). A plugin's server is its session's own.
const SHARED_CALL = /^mcp__(?!plugin_).+__(ab_[a-z_]+)$/;
const CALLS_KEEP = 40;
// A call's arguments, the same text whatever order their keys came in.
export const canon = (x) => JSON.stringify(x ?? {}, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v));
// Its own calls to agentbook's tools (any server's), by id, the newest few: so a call from one of its subagents is
// told from its own (callFrom).
const OWN_CALL = /^mcp__.+__ab_[a-z_]+$/;
// A Claude transcript doesn't record the tool's UI descriptor. Remember only where to find the
// original arguments and result if the owner asks for a view. Nothing from these lines is synced.
type Position = { at: number; len: number };
const mcpLines = new WeakMap<object, { use: Position; result?: Position }>();
// Recent Claude versions include unnormalized server names and input schemas in a tool snapshot.
// Keep only the position. The prompt and unrelated tools must stay out of the view.
const mcpSnapshot = new WeakMap<object, Position>();
function noteCall(d, b, at) {
  if (OWN_CALL.test(b.name || "")) {
    (d.abCalls ||= new Set()).add(b.id);
    if (d.abCalls.size > CALLS_KEEP) d.abCalls.delete(d.abCalls.values().next().value);
  }
  const name = SHARED_CALL.exec(b.name)?.[1];
  if (!name) return;
  (d.calls ||= new Map()).set(b.id, { name, args: canon(b.input), at });
  if (d.calls.size > CALLS_KEEP) d.calls.delete(d.calls.keys().next().value);
}

// A prompt, typed or sent from agentbook, starts a turn, and so does one a loop fired. Tool results come back as
// user entries too.
const isPrompt = (e) => e.type === "user" && (!e.isMeta || e.turnOrigin === "scheduled") && !e.isSidechain && (typeof e.message?.content === "string" || (Array.isArray(e.message?.content) && e.message.content.some((b) => b.type === "text")));

// What Claude Code writes when Esc cuts a turn off, in a reply or in a tool it was running. It looks like a prompt and
// isn't one, and nothing else says so: no hook runs for it.
const isInterrupt = (e) => {
  const c = e.message?.content;
  const text = typeof c === "string" ? c : Array.isArray(c) && c.length === 1 ? c[0].text : "";
  return /^\[Request interrupted by user( for tool use)?\]$/.test(String(text || "").trim());
};

// `edits`: what the session changed in files (changes.ts), each with where its tool result is in a transcript.
// `commits`: the commands that committed, and when. `shots`: where the results that hold images are, by step.
// `pictures`: those images' paths on this machine, where a result says. `subs`: the subagents followed for their
// edits and images. `workers`: those subagents as workers (noteWorker). `ran`: the slash commands it ran, and what
// each printed (noteRan). `spent`: the tokens it used (noteTokens). `midway`: it was read from the middle, from byte
// `from` on; `before`: what the lines before that come to (begin); `called`: it has a tool call.
function blank(file) {
  return { file, spent: {}, counted: null, offset: 0, partial: Buffer.alloc(0), cut: false, midway: false, from: 0, before: null as Tally | null, called: false, n: 0, turn: 0, turns: [], steps: [], plan: null, model: null, ai_title: null, prs: {}, worked: 0, tools: 0, errors: 0, context: 0, skills: null, skill_uses: {}, mcp: null, mcp_uses: {}, edits: [], commits: [], shots: new Map(), pictures: new Set(), subs: null, workers: null, ran: [], mcpCalls: [], last: null, closings: [], changed: true };
}

// A slash command it ran, and what it printed. Claude Code keeps one that runs here
// (/context, /rename) as system entries, `<command-name>` then `<local-command-stdout>`, and one that goes on to a turn
// (/goal, a skill) as that turn's first user entries. Some also leave a Markdown copy for Claude, right after what they
// printed (/context's table), which reads better than the terminal's drawing. [{ id, at, name, args, out, md, outAt }]
const RAN_KEEP = 50;
const plainOut = (t) => String(t).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "").replace(/^\s*\n|\s+$/g, "");
function noteRan(d, e, text) {
  const t = String(text).trim();
  const name = t.startsWith("<command-") && /<command-name>\/?([^<\s]+)<\/command-name>/.exec(t)?.[1];
  if (name) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(t)?.[1] || "";
    d.ran.push({ id: e.uuid || `${d.n}`, at: e.timestamp || new Date().toISOString(), name, args: args.trim(), out: null, md: null, outAt: null, outId: null });
    if (d.ran.length > RAN_KEEP) d.ran.shift();
    d.changed = true;
    return;
  }
  const last = d.ran.at(-1);
  const out = /^<local-command-(stdout|stderr)>([\s\S]*)<\/local-command-\1>$/.exec(t);
  if (out && last && last.out == null) {
    Object.assign(last, { out: plainOut(out[2]), outAt: e.timestamp || new Date().toISOString(), outId: e.uuid || null });
    d.changed = true;
  } else if (e.isMeta && last?.outId && !last.md && e.parentUuid === last.outId && /^#{1,3} /.test(t)) {
    last.md = t;
    d.changed = true;
  }
}

// Its goal (/goal), as Claude Code writes it down: set (`sentinel`), then each check of it as a round ends, with the
// reason, and what it took once it's met. `over`: when the turn its rounds are in was over, which only a line of its own
// says. A session taken up again has it set again, and it's the one it had.
const GOAL_CHECKS = 20;
export interface GoalNoted {
  text: string;
  set: string;
  state: "on" | "done" | "over" | "cleared";
  // Since when it isn't on any more.
  at?: string;
  checks: { at: string; met: boolean; why: string | null }[];
  rounds: number;
  over?: string;
}
function noteGoal(d, a, at) {
  const text = String(a.condition || "");
  if (!text) return;
  d.changed = true;
  if (d.goal?.state !== "on" || d.goal.text !== text) d.goal = { text, set: at, state: "on", checks: [], rounds: 0 };
  const g: GoalNoted = d.goal;
  if (a.sentinel) return;
  g.checks = [...g.checks, { at, met: !!a.met && !a.unfinished, why: a.reason ? String(a.reason) : null }].slice(-GOAL_CHECKS);
  g.rounds = Number(a.iterations) || g.rounds + 1;
  if (!a.met) return;
  // (The tokens and the time it says with that are from when the session was last taken up, not the whole goal's.)
  Object.assign(g, { state: a.unfinished ? "over" : "done", at });
}
const goalOff = (e) => e.commandRun?.command === "goal" && goalAsk(`/goal ${e.commandRun.args || ""}`)?.do === "clear";
// The goal of the conversation a side thread was made from. Claude Code has the copy go on with it as well, and only
// one that's set in the side thread is its own.
function lentGoal(d, e) {
  const a = e.type === "attachment" && e.attachment?.type === "goal_status" && !e.isSidechain ? e.attachment : null;
  if (a) d.lent = a.met ? null : String(a.condition || "") || null;
  else if (goalOff(e)) d.lent = null;
}

// The images in a tool's result: a screenshot (Chrome, computer use), a picture it Read, one an MCP tool made.
const imagesIn = (b) => (Array.isArray(b?.content) ? b.content.filter((x) => x?.type === "image" && x.source?.type === "base64" && typeof x.source.data === "string") : []);

// The pictures pasted into a prompt in the terminal, where its text says "[Image #1]": which prompt, and where in the
// transcript, for the message the prompt hook copied, which got its text only (pasted).
function notePasted(d, blocks, at, span) {
  if (!span || !Array.isArray(blocks) || !blocks.some((b) => b?.type === "image")) return;
  const text = blocks.filter((b) => b?.type === "text").map((b) => b.text || "").join("\n");
  (d.pasted ||= []).push({ text: typedPart(text), at, span: { file: d.file, ...span } });
  if (d.pasted.length > 20) d.pasted.shift();
}
const lineAt = (span) => {
  try {
    const buf = Buffer.alloc(span.len);
    const fd = fs.openSync(span.file, "r");
    try {
      fs.readSync(fd, buf, 0, span.len, span.at);
    } finally {
      fs.closeSync(fd);
    }
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return null;
  }
};

// Count a result's images on its step (a subagent's on the step that started it), and remember where they are.
function noteImages(d, step, n, span) {
  const spans = d.shots.get(step.id) || [];
  if (spans.some((x) => x.file === span.file && x.at === span.at)) return;
  spans.push({ ...span, n });
  d.shots.set(step.id, spans);
  step.images = (step.images || 0) + n;
}

// Where a result's images are on this machine: the picture it Read, or the screenshot it saved (Chrome's result
// says "Screenshot saved to: /var/folders/…/screenshot-1.png"). Its thread may open them, though they're outside
// the folders the machine shares (gate.ts): its agent saw them, and the server keeps them already.
const PICTURE_FILE = /\.(png|jpe?g|gif|webp)$/i;
const SAVED_TO = /\bsaved (?:to|at|as):?\s+(\/\S+?\.(?:png|jpe?g|gif|webp))(?=$|[\s"'`<>,;.)\]])/gi;
function notePictures(d, b, n) {
  const read = d.reading?.get(b.tool_use_id);
  d.reading?.delete(b.tool_use_id);
  const saved = (Array.isArray(b.content) ? b.content : []).flatMap((x) => (x?.type === "text" ? [...String(x.text || "").matchAll(SAVED_TO)].map((m) => m[1]) : []));
  for (const p of [read, ...saved].filter(Boolean).slice(0, n)) {
    d.pictures.delete(p); // the newest last, so the oldest go first
    d.pictures.add(p);
  }
  while (d.pictures.size > 500) d.pictures.delete(d.pictures.values().next().value);
}
// A Read of a picture, from its tool_use until its result: the file it names.
function noteRead(d, b) {
  const p = b.name === "Read" ? String(b.input?.file_path || "") : "";
  if (!path.isAbsolute(p) || !PICTURE_FILE.test(p)) return;
  (d.reading ||= new Map()).set(b.id, p);
  if (d.reading.size > 200) d.reading.delete(d.reading.keys().next().value); // results that never came
}

/* ---------- what the session changed ---------- */

const EDITORS = new Set(["Edit", "MultiEdit", "Write"]);
const lineCount = (text) => String(text ?? "").split("\n").length - (String(text ?? "").endsWith("\n") ? 1 : 0);

// The files a tool result says changed: an Edit or Write's file, or what a command changed (Claude Code
// records that as bashEditDiff: each file with its hunks, and the names of the ones past its limit).
function editsIn(name, r) {
  if (!r || typeof r !== "object") return [];
  if (EDITORS.has(name) && r.filePath) {
    if (r.type === "create") return [{ abs: r.filePath, kind: "create", add: lineCount(r.content), del: 0 }];
    if (Array.isArray(r.structuredPatch)) return [{ abs: r.filePath, kind: "edit", ...sizeOf(r.structuredPatch) }];
    // Older versions say only what text it replaced.
    return typeof r.oldString === "string" && typeof r.newString === "string" ? [{ abs: r.filePath, kind: "edit", ...sizeOf(diffTexts(r.oldString, r.newString)) }] : [];
  }
  const bd = r.bashEditDiff;
  if (name !== "Bash" || !bd || bd.unavailable) return [];
  const out = (bd.files || []).map((f, fi) => ({ abs: f.filePath, kind: "command", ...sizeOf(f.hunks), fi, ...(f.created ? { created: true } : {}) }));
  for (const p of bd.changedFiles || []) if (!out.some((x) => x.abs === p)) out.push({ abs: p, kind: "command", add: 0, del: 0, unknown: true });
  return out.filter((x) => x.abs);
}

// What one edit did, read back from its tool result, as an op (changes.ts).
function opOf(name, r, edit) {
  if (EDITORS.has(name)) {
    const before = typeof r.originalFile === "string" ? r.originalFile : undefined;
    if (r.type === "create") return { created: true, before: null, after: String(r.content ?? "") };
    const change = Array.isArray(r.structuredPatch) ? { hunks: r.structuredPatch } : { replace: { old: String(r.oldString ?? ""), new: String(r.newString ?? ""), all: !!r.replaceAll } };
    return { ...change, ...(before !== undefined ? { before } : {}), ...(r.type === "update" && typeof r.content === "string" ? { after: r.content } : {}) };
  }
  const f = edit.fi != null ? r.bashEditDiff?.files?.[edit.fi] : null;
  if (!f) return { unknown: true };
  const hunks = f.hunks || [];
  if (f.created) return hunks.length ? { created: true, hunks } : { created: true, unknown: true };
  if (f.deleted) return { deleted: true };
  return { hunks };
}

// A command that only moves the folder to other commits (switching branches, pulling, stashing) changes files,
// but none of them are the session's work.
const MOVES = /\bgit\b(?:\s+-[cC]\s+\S+)*\s+(?:switch|pull|merge|rebase|reset|stash|cherry-pick|revert|am|fetch|clone|worktree)\b|\bgit\b(?:\s+-[cC]\s+\S+)*\s+checkout\b(?![^\n|;&]*\s--(?:\s|$))/;
// Commands that write files they don't name: installers, formatters, fixers, in-place edits, patches.
const WRITERS = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|remove|rm|uninstall|update|up|upgrade|ci|dedupe)\b|\b(?:uv\s+(?:lock|add|remove|sync)|pip3?\s+install|poetry\s+(?:add|remove|lock|install|update)|bundle\s+(?:install|update)|cargo\s+(?:add|remove|update|fmt|fix)|go\s+(?:mod|get|generate|fmt)|gofmt\s+-\w*w|rustfmt|black|isort|swiftformat)\b|\b(?:prettier|biome|dprint)\b[^\n|;&]*(?:--write|-w\b|\bformat\b|--apply)|\b(?:eslint|ruff|stylelint|rubocop)\b[^\n|;&]*(?:--fix|-a\b|\bformat\b)|\bsed\s+(?:-\w+\s+)*-i|\bperl\s+-\w*i|\bgit\s+(?:apply|restore|mv|rm)\b|\bgit\s+checkout\b[^\n|;&]*\s--\s|\bpatch\s+-|\b(?:codegen|generate|gen)\b/;

// Claude Code lists the skills a session can use as "- name: description" lines. Plugin skills are
// "plugin:skill". A description can run onto more lines.
function parseSkills(text) {
  const skills = [];
  for (const line of String(text || "").split("\n")) {
    const m = line.match(/^- (\S+?): (.*)$/);
    if (m) skills.push({ name: m[1], description: short(m[2], 200) });
    else if (skills.length && line.trim()) skills.at(-1).description = short(`${skills.at(-1).description} ${line}`, 200);
  }
  return skills;
}

/* ---------- MCP servers ---------- */

// The MCP servers a session has, from what Claude Code tells Claude of them as they change: the tools it can find
// ("deferred_tools_delta": tools added and removed by name, mcp__<server>__<tool>, and each time, the servers still
// connecting and those that failed, by the names their config gives them), and the servers that gave instructions
// ("mcp_instructions_delta", by those names too). Only what it was told from the start: a long transcript read from
// its middle doesn't know what came before (`midway`), and its servers are left as they were listed.
// A server's name from its key, until Claude Code names it: claude.ai's connectors and plugins' servers have names of
// a known shape ("claude.ai Canva", "plugin:juice:juice").
const mcpGuess = (key) => /^claude_ai_(.+)$/.exec(key)?.[1].replace(/_/g, " ").replace(/^/, "claude.ai ") || key.replace(/^plugin_([^_]+)_([^_]+)$/, "plugin:$1:$2");
// A server whose only tools are for signing in to it (claude.ai's connectors, until they are).
const SIGN_IN = new Set(["authenticate", "complete_authentication"]);
function mcpOf(d, key) {
  d.mcp ||= new Map();
  let m = d.mcp.get(key);
  if (!m) d.mcp.set(key, (m = { key, name: d.mcpNames?.get(key) || mcpGuess(key), tools: new Set(), pending: false, error: null }));
  return m;
}
function nameMcps(d, names) {
  for (const name of Array.isArray(names) ? names : []) {
    if (typeof name !== "string" || !name.trim()) continue;
    const key = mcpKey(name);
    (d.mcpNames ||= new Map()).set(key, name);
    const m = d.mcp?.get(key);
    if (m) m.name = name;
  }
}
function noteMcps(d, a) {
  for (const n of [...(a.addedNames || []), ...(a.readdedNames || [])]) {
    const t = mcpTool(n);
    if (t) mcpOf(d, t.key).tools.add(t.tool);
  }
  for (const n of a.removedNames || []) {
    const t = mcpTool(n);
    if (t) d.mcp?.get(t.key)?.tools.delete(t.tool);
  }
  const pending = Array.isArray(a.pendingMcpServers) ? a.pendingMcpServers.filter((x) => typeof x === "string" && x.trim()) : null;
  const failed = Array.isArray(a.failedMcpServers) ? a.failedMcpServers.filter((f) => typeof f?.name === "string" && f.name.trim()) : null;
  nameMcps(d, [...(pending || []), ...(failed || []).map((f) => f.name)]);
  if (pending) {
    for (const m of d.mcp?.values() || []) m.pending = false;
    for (const name of pending) mcpOf(d, mcpKey(name)).pending = true;
  }
  if (failed) {
    for (const m of d.mcp?.values() || []) m.error = null;
    for (const f of failed) mcpOf(d, mcpKey(f.name)).error = short(f.error || f.errorCode || "It couldn't connect.", 300);
  }
}
function mcpList(d): McpServerSeen[] | null {
  if (!d?.mcp?.size || d.midway) return null;
  return [...d.mcp.values()]
    .map((m) => {
      const tools = [...m.tools];
      const state: McpState = tools.length ? (tools.every((t) => SIGN_IN.has(t)) ? "auth" : "on") : m.error ? "failed" : m.pending ? "pending" : "off";
      return { name: m.name, key: m.key, tools: state === "on" ? tools.length : 0, state, ...(state === "failed" ? { error: m.error } : {}) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------- loops (/loop) ---------- */

// What a session set itself to do again. `/loop 5m <prompt>` (or asking for a reminder) schedules a prompt on a
// cron (CronCreate, until CronDelete; a recurring one expires after 30 days, a one-shot fires once). `/loop
// <prompt>` without an interval has Claude pick when to look again after each run (ScheduleWakeup), until it
// stops. Both live in the session only. Each fire is noted ("scheduled_task_fire", with its task's id, cron and
// prompt), then starts a turn of its own ("turnOrigin": "scheduled").
// A loop: { id, kind: "cron" | "paced", cron, prompt, recurring, days, reason, at, next, ended, runs: [{ at, turn }] }.
const SCHEDULERS = new Set(["CronCreate", "CronDelete", "ScheduleWakeup"]);
const DAYS_30 = "2.1.330"; // the Claude Code whose recurring loops last 30 days; one made by an older one keeps its 7
const PACED = "paced"; // the self-paced loop: a session has one at a time
const RUNS = 100; // runs kept per loop

// What a loop is called: the first sentence of its prompt (or its first line), without the `/loop` it may repeat,
// cut at a word past 80 characters. A bare `/loop` runs Claude Code's built-in upkeep (or the project's loop.md).
export function loopName(prompt) {
  const p = String(prompt ?? "").trim();
  if (/^<<autonomous-loop(?:-dynamic)?>>$/.test(p) || p === "/loop") return "Upkeep: unfinished work, its pull request, cleanup";
  const line = p.replace(/^\/loop\s+/, "").split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean) || "";
  const name = (line.match(/^.{12,}?[^\d\s][.!?](?=\s|$)/)?.[0] || line).replace(/[.:]$/, "");
  if (name.length <= 80) return name || "Loop";
  const cut = name.lastIndexOf(" ", 79);
  return `${name.slice(0, cut > 40 ? cut : 79).replace(/[\s,;:(–-]+$/, "")}…`;
}

// A CronCreate, CronDelete or ScheduleWakeup came back. A wakeup is a loop (`slash`) when someone started one
// (/loop) just before, or its prompt is one; otherwise Claude set itself a check, to look again once.
function noteScheduler(d, call, r, at, version) {
  const loops = (d.loops ||= {});
  const input = call.input || {};
  const slash = d.slashLoop || /^(\/loop\b|<<autonomous-loop)/.test(String(input.prompt || "").trim());
  if (call.name === "CronCreate" && r?.id) loops[r.id] = { id: r.id, kind: "cron", cron: String(input.cron || r.humanSchedule || ""), prompt: short(input.prompt, 2000), recurring: r.recurring !== false, ...(isVersion(version) && olderVersion(version, DAYS_30) ? { days: 7 } : {}), at, next: null, ended: null, runs: [] };
  else if (call.name === "CronDelete" && loops[input.id || r?.id]) loops[input.id || r.id].ended ||= at;
  else if (call.name === "ScheduleWakeup") {
    const was = loops[PACED]?.ended ? null : loops[PACED];
    if (input.stop || r?.stopped) {
      if (was) was.ended = at;
    } else if (r?.scheduledFor) loops[PACED] = { ...(was || { id: PACED, kind: "paced", at, runs: [] }), prompt: short(input.prompt, 2000), reason: short(input.reason, 200), next: new Date(r.scheduledFor).toISOString(), ended: null, slash: !!was?.slash || slash };
  }
  if (call.name !== "CronDelete" && !input.stop) d.slashLoop = false;
  d.changed = true;
}
// A loop fired: its turn is one of its runs. `sys` is the note Claude Code made just before, which says what the
// task was, for one scheduled before the part of the transcript agentbook read.
function noteFire(d, e, at) {
  const loops = (d.loops ||= {});
  const id = e.scheduledTaskId;
  const sys = d.fire?.taskId === id ? d.fire : null;
  d.fire = null;
  let loop = loops[id];
  // A self-paced loop's wakeup has a task id of its own each time: Claude Code says it's a wakeup, and it comes
  // when the loop said it would.
  const paced = loops[PACED] && !loops[PACED].ended ? loops[PACED] : null;
  if (!loop && paced && (sys ? /wakeup/i.test(sys.content || "") : paced.next && Date.parse(at) >= Date.parse(paced.next) - 90e3)) loop = paced;
  if (!loop && id) loop = loops[id] = { id, kind: "cron", cron: String(sys?.cron || ""), prompt: short(sys?.prompt ?? (typeof e.message?.content === "string" ? e.message.content : ""), 2000), recurring: true, at, next: null, ended: null, runs: [] };
  if (!loop) return;
  loop.runs.push({ at, turn: d.turn });
  if (loop.runs.length > RUNS) loop.runs.splice(0, loop.runs.length - RUNS);
  if (loop.kind === "paced") loop.next = null; // it says when the next one is before its turn ends
  else if (!loop.recurring) loop.ended ||= at;
}

// A tool result's edits, commits and pull requests. `src`: where its line is, to read what it did back later.
// `step`: the step they count on (a subagent's count on the step that started it).
function noteResult(d, { tool, id, at, r, src, step, turn, cwd }) {
  const cmd = d.bash?.get(id);
  d.bash?.delete(id);
  if (cmd && COMMITS.test(cmd.text)) d.commits.push({ step: step?.id ?? null, turn, from: cmd.at, to: at, sha: shaIn(r?.stdout) });
  if (cmd && /\bgh\s+pr\b/.test(cmd.text)) notePrs(d.prs, cmd.text, r?.stdout, at);
  if (cmd && MOVES.test(cmd.text)) return;
  for (const x of editsIn(tool, r)) {
    // A command's change is the session's for sure when it names the file or writes files for a living. Others
    // may have been someone else's, made while it ran (changes.ts decides with who else was in the folder).
    const claim = x.kind === "command" ? { from: cmd?.at || at, claimed: !!cmd && (WRITERS.test(cmd.text) || cmd.text.includes(path.basename(x.abs))) } : {};
    noteEdit(d, step, { ...x, ...claim, at, turn, src: { ...src, tool } }, cwd);
  }
}
// Shell commands, from their tool_use until their result: what they ran, and when.
function noteCommand(d, b, at) {
  if (b.name !== "Bash") return;
  (d.bash ||= new Map()).set(b.id, { text: String(b.input?.command || ""), at });
  if (d.bash.size > 500) d.bash.delete(d.bash.keys().next().value); // results that never came
}
// The Bash calls that set something going on its own (`cmd &`, nohup, setsid, disown), which Claude Code doesn't
// track: when each ran and what it was called, for finding what's left of them (detached.ts). A lone `&`, not one of
// `&&`, `2>&1`, `&>` or `|&`. Claude Code's own background calls (run_in_background) are its to list.
const DETACHES = /(?<![&>|<\d])&(?![&>\d])|\b(nohup|setsid|disown)\b/;
const SPAWNS_KEPT = 100;
function noteSpawn(d, b, at, title) {
  const command = b.name === "Bash" && !b.input?.run_in_background ? b.input?.command : null;
  if (typeof command !== "string" || !DETACHES.test(command)) return;
  (d.spawns ||= new Map()).set(b.id, { at, done: null, title: title || short(command.split("\n")[0], 120), key: commandKey(command) });
  if (d.spawns.size > SPAWNS_KEPT) d.spawns.delete(d.spawns.keys().next().value);
}
const spawnDone = (d, id, at) => {
  const sp = d.spawns?.get(id);
  if (sp && !sp.done) sp.done = at;
};
// The subagents it started (Agent, Task) as workers (workers.ts), by the tool call that started each: running from
// then until its result, for one that ran in the foreground, or until Claude Code's notice that one in the background
// stopped (a <task-notification>, saying how it went). `agent`: Claude Code's id for it. Its own transcript says the
// tool it last started (takeSub).
const WORKERS_KEPT = 200;
function noteWorker(d, b, at) {
  (d.workers ||= new Map()).set(b.id, { id: b.id, title: short(b.input?.description || b.input?.prompt || "A subagent", 120), state: "running", started: at, ended: null, error: null, step: null, n: 0, agent: null });
  if (d.workers.size > WORKERS_KEPT) d.workers.delete(d.workers.keys().next().value);
}
function workerResult(d, b, r, at) {
  const w = d.workers?.get(b.tool_use_id);
  if (!w) return;
  if (r?.agentId) w.agent = String(r.agentId);
  const text = typeof b.content === "string" ? b.content : (b.content || []).map((x) => x.text || "").join(" ");
  if (b.is_error) settle(w, /interrupt|cancel/i.test(text) ? "stopped" : "failed", at, short(text, 300) || null);
  else if (!(r?.isAsync || r?.status === "async_launched" || /^Async agent launched/.test(text))) settle(w, "done", at);
}
// Claude Code's notices that something it left running stopped (<task-notification>), one or more in a text, after a
// preamble of its own. It queues each when it happens, and hands it over as a message, or mid-turn; the first says when.
function noticesIn(d, text, at) {
  if (typeof text !== "string") return;
  for (const notice of text.match(/<task-notification>[\s\S]*?<\/task-notification>/g) || []) workerNotice(d, notice, at || new Date().toISOString());
}
function workerNotice(d, text, at) {
  // By the call that started it, or (from older Claude Code, whose notices don't say that) by its id for it.
  const id = /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(text)?.[1];
  const task = /<task-id>([^<]+)<\/task-id>/.exec(text)?.[1];
  const w = (id && d.workers?.get(id)) || (task && [...(d.workers?.values() || [])].find((x) => x.agent === task));
  const status = /<status>([^<]+)<\/status>/.exec(text)?.[1];
  // Not a subagent: a command or a monitor it left running (noteLeft). A notice with no status is news of one that
  // runs on (a monitor's event, a command still running after 30 minutes).
  if (!w) return void (task && status && noteOver(d, task, at));
  const state = stateOf(status);
  const why = /<summary>[^<]*? failed: ([^<]+)<\/summary>/.exec(text)?.[1];
  settle(w, state, at, state === "failed" && why ? short(why, 300) : null);
  // A notice comes each time it stops, so it ended at the latest: one that failed, was sent a message (SendMessage)
  // and then finished ended when it finished. That message, read from its own transcript after this notice, isn't
  // it going again (takeSub).
  if (!going(w) && at > w.ended) w.ended = at;
}

// What it left running in the background, by Claude Code's id for each: a command (a Bash result that says so) or a
// monitor, from then until Claude Code's notice that it stopped, or the call that stopped it (TaskStop). Claude Code
// lists these itself for a background session (its saved state); for one in a terminal, in Claude Desktop or in VS
// Code this is all there is. A monitor that isn't persistent ends at its timeout, which leaves no notice.
function noteLeft(d, step, r, at) {
  if (!r || typeof r !== "object") return;
  if (step.tool === "TaskStop" || step.tool === "KillShell") return void noteOver(d, String(r.task_id || r.shell_id || ""), at);
  const monitor = step.tool === "Monitor";
  const id = monitor ? r.taskId : r.backgroundTaskId;
  if (!id) return;
  (d.bg ||= new Map()).set(String(id), { id: String(id), kind: monitor ? "monitor" : "shell", title: step.title, started: at, until: monitor && !r.persistent && r.timeoutMs > 0 ? Date.parse(at) + r.timeoutMs : null });
  if (d.bg.size > 200) d.bg.delete(d.bg.keys().next().value);
}

// One of them ended. Its id and when are kept, whether or not its start was read: Claude Code's own list for a
// background session can go on naming it (over).
function noteOver(d, id, at) {
  d.bg?.delete(id);
  if (!id || d.over?.has(id)) return;
  (d.over ||= new Map()).set(id, Date.parse(at) || Date.now());
  if (d.over.size > 200) d.over.delete(d.over.keys().next().value);
  d.changed = true;
}

// The turn something happened in, by its time: a subagent in the background works on into later turns.
function turnAt(d, at) {
  for (let i = d.turns.length - 1; i >= 0; i--) if (d.turns[i].at <= at) return d.turns[i].turn;
  return d.turns.length ? d.turns[0].turn : d.turn;
}

// Fold one transcript entry into a digest. `span`: where its line is in the transcript.
// A side thread's transcript starts with the conversation it was made from (claude --fork-session copies it as it
// was, ids and times kept): none of that is its own, so it's passed over up to its own first prompt, the first one
// written since it was made (`d.since`). One read from its middle may begin past that prompt, with what's its own.
function take(d, e, cwd, span) {
  // Its MCP servers as Claude Code told Claude of them, the conversation it was made from included: a session made
  // from another (or resumed) is told only what changed since.
  if (e.type === "attachment" && e.attachment?.type === "deferred_tools_delta" && !e.isSidechain) return void noteMcps(d, e.attachment);
  if (e.type === "attachment" && e.attachment?.type === "mcp_instructions_delta" && !e.isSidechain) return void nameMcps(d, e.attachment.addedNames);
  if (d.copied) {
    if (!(d.midway || isPrompt(e)) || !(String(e.timestamp || "") >= d.since)) return lentGoal(d, e);
    d.copied = false;
  }
  if (e.type === "ai-title" && e.aiTitle) return void (d.ai_title = short(e.aiTitle, 120));
  // The mode it's in, as it changes: Claude Code writes it as a session starts and again with each turn. Resumed with
  // another --permission-mode (Claude Desktop resuming one agentbook ran in Full access, in Auto), it goes on writing
  // the mode it had before, so only a line that changes it counts (Shift+Tab); each prompt says the turn's own.
  if (e.type === "permission-mode") {
    if (e.permissionMode !== d.modeLine) d.mode = MODES[e.permissionMode] || d.mode;
    d.modeLine = e.permissionMode;
    return;
  }
  if (e.type === "pr-link" && e.prUrl) return void (d.prs[e.prUrl] = { url: e.prUrl, number: e.prNumber, repo: e.prRepository, at: d.prs[e.prUrl]?.at || e.timestamp, how: "opened" });
  if (e.type === "system" && e.subtype === "stop_hook_summary") return void closingOver(d);
  if (e.type === "system" && e.subtype === "turn_duration") {
    if (d.goal) Object.assign(d.goal, { over: e.timestamp || new Date().toISOString() });
    return void (d.worked += Number(e.durationMs) || 0);
  }
  if (e.type === "attachment" && e.attachment?.type === "goal_status" && !e.isSidechain) {
    if (d.since && !e.attachment.sentinel && d.goal?.state !== "on" && !(d.own && sameGoal(d.own, e.attachment.condition))) return lentGoal(d, e);
    d.lent = null;
    return void noteGoal(d, e.attachment, e.timestamp || new Date().toISOString());
  }
  if (goalOff(e)) {
    d.lent = null;
    if (d.goal) d.goal = { ...d.goal, state: "cleared", at: e.timestamp || new Date().toISOString() };
  }
  if (e.type === "attachment" && e.attachment?.type === "skill_listing") return void (d.skills = parseSkills(e.attachment.content));
  if (e.type === "system" && e.subtype === "scheduled_task_fire") return void (d.fire = e);
  // A notice queued for it (when what it left running stopped), and one handed to it mid-turn.
  if (e.type === "queue-operation") return void (e.operation === "enqueue" && noticesIn(d, e.content, e.timestamp));
  if (e.type === "attachment" && e.attachment?.type === "queued_command") {
    notePasted(d, e.attachment.prompt, e.timestamp, span);
    return void noticesIn(d, e.attachment.prompt, e.timestamp);
  }
  if (e.isSidechain) return; // a subagent's own steps; its start shows as one step
  if (span && e.type === "attachment" && e.attachment?.type === "prompt_snapshot" && Array.isArray(e.attachment.tools)) mcpSnapshot.set(d, span);
  if (e.cwd) d.cwd = e.cwd; // where the session is now: it may have moved (EnterWorktree, cd)
  const at = e.timestamp || new Date().toISOString();
  const content = e.message?.content;
  if (e.type === "system" && e.subtype === "local_command" && typeof e.content === "string") return void noteRan(d, e, e.content);
  if (e.type === "user" && typeof content === "string" && (e.isMeta || /<(local-)?command-/.test(content))) noteRan(d, e, content);
  if (e.type === "user") {
    if (MODES[e.permissionMode]) d.mode = MODES[e.permissionMode];
    noticesIn(d, textOf(content), at);
    if (isInterrupt(e)) return void (d.interrupted = at);
    if (isPrompt(e)) {
      notePasted(d, content, at, span);
      d.interrupted = null;
      d.calls?.clear(); // a call the last turn never got an answer to isn't one it's making now
      for (const sp of d.spawns?.values() || []) sp.done ||= at;
      d.turn++;
      d.turns.push({ turn: d.turn, at });
      if (e.turnOrigin === "scheduled") noteFire(d, e, at);
      else if (/<command-name>\/loop<\/command-name>/.test(typeof content === "string" ? content : content.map((b) => b.text || "").join("\n"))) d.slashLoop = true;
      return;
    }
    for (const b of Array.isArray(content) ? content : []) {
      if (b.type !== "tool_result") continue;
      const call = d.scheduling?.get(b.tool_use_id);
      if (call) {
        d.scheduling.delete(b.tool_use_id);
        if (!b.is_error) noteScheduler(d, call, e.toolUseResult, at, e.version);
      }
      workerResult(d, b, e.toolUseResult, at);
      if (d.opened?.length) notePages(d, answerText(b));
      browserBack(d, b, d.turn, d.tools);
      d.calls?.delete(b.tool_use_id);
      spawnDone(d, b.tool_use_id, at);
      const step = d.byId?.get(b.tool_use_id);
      if (!step) {
        // Of a call made just before the part it's read from: only its result is here to say it failed.
        if (b.is_error && d.midway && !d.called) d.errors++;
        continue;
      }
      step.done = at;
      // A command it left running in the background: Claude Code lists it by this id, and the step names it.
      const task = e.toolUseResult?.backgroundTaskId;
      if (task) {
        (d.tasks ||= new Map()).set(String(task), step.title);
        if (d.tasks.size > 200) d.tasks.delete(d.tasks.keys().next().value);
      }
      if (!b.is_error) noteLeft(d, step, e.toolUseResult, at);
      const text = typeof b.content === "string" ? b.content : (b.content || []).map((x) => x.text || "").join(" ");
      if (b.is_error) {
        step.error = short(answerIn(text), 160) || "Failed";
        d.errors++;
      } else if (span) {
        step.title = askedTitle(step, text);
        const lines = mcpLines.get(step);
        if (lines && !e.toolResultScreened && !e.toolUseResult?.backgroundTaskId && !e.mcpMeta?.isError) {
          lines.result = span;
          d.mcpCalls.push(step);
        }
        noteResult(d, { tool: step.tool, id: b.tool_use_id, at, r: e.toolUseResult, src: { file: d.file, ...span }, step, turn: step.turn, cwd });
        const shots = imagesIn(b).length;
        if (shots) noteImages(d, step, shots, { file: d.file, ...span, id: b.tool_use_id });
        if (shots) notePictures(d, b, shots);
      }
    }
    return;
  }
  if (e.type !== "assistant" || !Array.isArray(content)) return;
  if (e.message.model && !e.message.model.startsWith("<")) d.model = e.message.model;
  const u = e.message.usage;
  if (u) d.context = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  noteTokens(d, d, e, at);
  noteClosing(d, e, at);
  // What Claude Code writes for Claude when a session wakes after a command that printed (`<synthetic>`), not Claude's.
  const filler = e.message.model === "<synthetic>" && !e.isApiErrorMessage;
  for (const b of content) {
    if (b.type === "text" && b.text?.trim() && !filler) d.steps.push({ id: `t${d.n++}`, turn: d.turn, at, kind: "say", text: said(b.text) });
    if (b.type !== "tool_use") continue;
    d.called = true;
    if (b.name === "Skill" && b.input?.skill) d.skill_uses[b.input.skill] = (d.skill_uses[b.input.skill] || 0) + 1;
    countMcp(d.mcp_uses, b.name, b.input);
    if (b.name === "Skill" && b.input?.skill === "loop") d.slashLoop = true;
    if (b.name === "TodoWrite" && Array.isArray(b.input?.todos)) d.plan = b.input.todos.map((t) => ({ text: short(t.content, 120), now: short(t.activeForm || t.content, 120), status: t.status }));
    if (b.name === "Agent" || b.name === "Task") {
      d.subs ||= {};
      noteWorker(d, b, at);
    }
    if (SCHEDULERS.has(b.name)) (d.scheduling ||= new Map()).set(b.id, { name: b.name, input: b.input });
    noteCommand(d, b, at);
    noteRead(d, b);
    noteCall(d, b, at);
    noteWrapUp(d, b);
    askBrowser(d, b, d.turn, d.tools);
    if (b.name === "Bash") noteSpawn(d, b, at, describeTool(b.name, b.input, cwd));
    if (QUIET(b.name, b.input)) continue;
    const step = { id: b.id, turn: d.turn, at, kind: "tool", tool: b.name, title: describeTool(b.name, b.input, cwd), ...stepLink(b.name, b.input) };
    if (span && mcpTool(b.name) && !OWN_CALL.test(b.name)) mcpLines.set(step, { use: span });
    d.steps.push(step);
    if (step.url && BROWSE.test(b.name)) {
      (d.opened ||= []).push(step);
      if (d.opened.length > 20) d.opened.shift();
    }
    (d.byId ||= new Map()).set(b.id, step);
    d.tools++;
  }
  if (d.steps.length > KEEP) {
    for (const s of d.steps.splice(0, d.steps.length - KEEP)) {
      d.byId?.delete(s.id);
      d.shots.delete(s.id);
    }
  }
}

// The words that end its turns, the reply Claude Code hands its Stop hook, for one that hook couldn't get to agentbook
// (runtimes/claude-code/replies.ts). A message that ends a turn says so (stop_reason), and once the Stop hooks are done
// Claude Code writes what they did (`over`). Not an API error's words, which end a turn without a reply, nor a headless
// run's (`claude -p --resume`), which stays off agentbook. `since`: when its turn's prompt came.
export interface Closing {
  id: string;
  at: string;
  text: string;
  since: string | null;
  over: boolean;
}
const CLOSINGS_KEEP = 50;
function noteClosing(d, e, at) {
  const text = e.message.content.filter((b) => b?.type === "text").map((b) => b.text).join("\n").trim();
  const reply = text && e.message.stop_reason !== "tool_use" && !e.isApiErrorMessage && e.message.model !== "<synthetic>" && (!e.entrypoint || TYPED_INTO.has(e.entrypoint));
  d.last = reply ? { id: e.uuid || `${at}`, at, text, since: d.turns.at(-1)?.at || null, over: false } : null;
  if (reply && e.message.stop_reason === "end_turn") keepClosing(d);
}
function keepClosing(d) {
  d.closings.push(d.last);
  if (d.closings.length > CLOSINGS_KEEP) d.closings.shift();
}
function closingOver(d) {
  if (!d.last) return;
  if (d.closings.at(-1) !== d.last) keepClosing(d);
  d.last.over = true;
  d.changed = true;
}

// The tokens a message of Claude's used, by the hour and the model (tokens.ts), in its thread's digest. `from`: the
// transcript it's in, the thread's or a subagent's. Claude Code writes a message a block at a time, each line with
// what all of it used so far, one after another: the last of them counts. A session forked from another begins with
// copies of that one's messages, which name the session they were asked in: they count there.
export function noteTokens(d, from, e, at) {
  const { id, model, usage } = e.message;
  if (!usage || !model || model.startsWith("<")) return;
  if (e.requestSessionId && e.sessionId && e.requestSessionId !== e.sessionId) return;
  const had = id && from.counted?.id === id ? from.counted : null;
  if (had) addTokens(d.spent, had.hour, had.as, had.n.map((x) => -x));
  const n = claudeTokens(usage);
  const now = { id, hour: had?.hour || hourOf(at), as: chargedAs(model, sum(n) - n[1], usage.speed === "fast"), n };
  addTokens(d.spent, now.hour, now.as, n);
  from.counted = now;
}

// A worker's own steps, as a thread's are: its latest WORKER_STEPS, and `n`, how many tools it started. Its thread's
// page reads them when you open it (read.worker).
const WORKER_STEPS = 40;
function workerStep(w, st) {
  (w.steps ||= []).push(st);
  if (w.steps.length > WORKER_STEPS) w.steps.shift();
  if (st.kind === "tool") w.n = (w.n || 0) + 1;
}

// A subagent's entry: what it changed and the images it saw, counted on the step that started it, and its own steps
// on its worker.
function takeSub(d, sub, e, cwd, span) {
  const at = e.timestamp || new Date().toISOString();
  const content = Array.isArray(e.message?.content) ? e.message.content : [];
  const w = d.workers?.get(sub.step);
  if (e.type === "assistant") {
    if (e.message) noteTokens(d, sub, e, at);
    for (const b of content) {
      if (w && b.type === "text" && b.text?.trim()) workerStep(w, { id: `${w.id}:say:${at}`, at, kind: "say", text: said(b.text, 1000) });
      if (b.type !== "tool_use") continue;
      if (w) w.step = { title: describeTool(b.name, b.input, cwd), at };
      if (w && !QUIET(b.name, b.input)) workerStep(w, { id: b.id, at, kind: "tool", tool: b.name, title: w.step.title, ...stepLink(b.name, b.input) });
      sub.names.set(b.id, b.name);
      askBrowser(sub, b, 0, w?.n || 0);
      noteCommand(d, b, at);
      noteRead(d, b);
      if (b.name === "Bash") noteSpawn(d, b, at, describeTool(b.name, b.input, cwd));
    }
    return;
  }
  if (e.type !== "user") return;
  // A message sent to one that had ended (SendMessage): it's going again.
  if (w?.ended && at > w.ended && (typeof e.message?.content === "string" || content.some((b) => b.type === "text"))) settle(w, "running", at);
  for (const b of content) {
    if (b.type === "tool_result") spawnDone(d, b.tool_use_id, at);
    if (b.type === "tool_result") browserBack(sub, b, 0, w?.n || 0);
    const st = b.type === "tool_result" && w?.steps?.find((x) => x.id === b.tool_use_id);
    if (st) {
      st.done = at;
      const text = typeof b.content === "string" ? b.content : (b.content || []).map((x) => x.text || "").join(" ");
      if (b.is_error) st.error = short(answerIn(text), 160) || "Failed";
      else st.title = askedTitle(st, text);
    }
    if (b.type !== "tool_result" || b.is_error || !sub.names.has(b.tool_use_id)) continue;
    const step = d.byId?.get(sub.step) || null;
    noteResult(d, { tool: sub.names.get(b.tool_use_id), id: b.tool_use_id, at, r: e.toolUseResult, src: { file: sub.file, ...span }, step, turn: turnAt(d, at), cwd });
    const shots = imagesIn(b).length;
    if (shots && step) noteImages(d, step, shots, { file: sub.file, ...span, id: b.tool_use_id });
    if (shots) notePictures(d, b, shots);
  }
}

// Read a span of a transcript (`t`: the digest, or a subagent's), handing each complete line to `fn` with where
// it is: { at, len } in bytes. Lines are cut on bytes, so the places are exact.
function read(t, from, to, fn) {
  const len = to - from;
  if (len <= 0) return false;
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(t.file, "r");
  try {
    fs.readSync(fd, buf, 0, len, from);
  } finally {
    fs.closeSync(fd);
  }
  const data = t.partial.length ? Buffer.concat([t.partial, buf]) : buf;
  const base = from - t.partial.length;
  let start = 0;
  for (let i = data.indexOf(10); i !== -1; i = data.indexOf(10, start)) {
    if (t.cut) t.cut = false; // the first line, cut in half when reading began mid-file
    else if (i - start > 1) {
      try {
        fn(JSON.parse(data.toString("utf8", start, i)), { at: base + start, len: i - start });
      } catch {}
    }
    start = i + 1;
  }
  t.partial = Buffer.from(data.subarray(start));
  t.offset = to;
  t.changed = true;
}

// Follow a transcript from where it was read to; the first time, read its newest FIRST_READ: the lines that begin at
// `from` or later.
function follow(t, fn) {
  let size;
  try {
    size = fs.statSync(t.file).size;
  } catch {
    return false;
  }
  const first = !t.began;
  t.began = true;
  if (first && size > FIRST_READ) {
    t.offset = size - FIRST_READ;
    t.from = t.offset + 1;
    t.cut = true;
    t.midway = true;
  }
  if (size <= t.offset) return false;
  read(t, t.offset, first ? size : Math.min(size, t.offset + MAX_READ), fn);
  return true;
}

// Subagents write transcripts of their own, in <session>/subagents/, each with a .meta.json naming the tool
// call that started it. Follow them for what they changed.
function followSubs(d, cwd) {
  if (!d.subs) return;
  const dir = path.join(d.file.replace(/\.jsonl$/, ""), "subagents");
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".jsonl"));
  } catch {
    return;
  }
  for (const n of names) {
    let sub = d.subs[n];
    if (!sub) {
      let meta = null;
      try {
        meta = JSON.parse(fs.readFileSync(path.join(dir, n.replace(/\.jsonl$/, ".meta.json")), "utf8"));
      } catch {}
      sub = d.subs[n] = { file: path.join(dir, n), offset: 0, partial: Buffer.alloc(0), cut: false, step: meta?.toolUseId || null, names: new Map() };
      // One started before the part of a long transcript that was read, or of a session agentbook hasn't followed
      // (quietDigest): a worker from what it says of itself, one that finished done as of its transcript's last line.
      if (meta?.toolUseId && !(meta.spawnDepth > 1) && !d.workers?.has(meta.toolUseId)) {
        let st = null;
        try {
          st = fs.statSync(sub.file);
        } catch {}
        noteWorker(d, { id: meta.toolUseId, input: { description: meta.description } }, st ? st.birthtime.toISOString() : null);
        if (meta.finished) settle(d.workers.get(meta.toolUseId), "done", st ? st.mtime.toISOString() : null);
      }
    }
    // Its file is named for Claude Code's id for it (agent-<id>.jsonl), the one its own hooks carry (agent_id): known
    // while it runs, before its call returns it (a background one's says it at once, a foreground one's at its end).
    const w = sub.step ? d.workers?.get(sub.step) : null;
    if (w && !w.agent) w.agent = /^agent-([\w-]+)\.jsonl$/.exec(n)?.[1] || null;
    if (follow(sub, (e, span) => takeSub(d, sub, e, cwd, span))) d.changed = true;
  }
}

// A part of a transcript that no digest reads, for what it comes to alone (counts.ts): its lines, one at a time, each
// counted as a digest counts it. `midway`: the part isn't its beginning. `since`: when a side thread was made.
export function counting(file: string, { midway = false, since = null }: { midway?: boolean; since?: string | null } = {}) {
  const d = Object.assign(blank(file), { midway });
  const line = (e: { timestamp?: string }): void => {
    if (!since || String(e.timestamp || "") >= since) take(d, e, "", null);
  };
  return { line, tally: () => tallyOf(d) };
}

// What an edit did, read back from its tool result in its transcript.
export function loadEdit(edit) {
  const { file, at, len, tool } = edit.src || {};
  if (!file) return { unknown: true };
  try {
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, buf, 0, len, at);
    } finally {
      fs.closeSync(fd);
    }
    const e = JSON.parse(buf.toString("utf8"));
    return opOf(tool, e.toolUseResult || {}, edit);
  } catch {
    return { unknown: true };
  }
}

// A tool's result, read back from where the digest saw it. If the transcript moved under it (rewritten, or a
// line cut at a multibyte character), find the result by its tool call's id.
const answers = (e, id) => Array.isArray(e?.message?.content) && e.message.content.some((b) => b.type === "tool_result" && b.tool_use_id === id);
function resultAt(span) {
  let e = null;
  try {
    const buf = Buffer.alloc(span.len);
    const fd = fs.openSync(span.file, "r");
    try {
      fs.readSync(fd, buf, 0, span.len, span.at);
    } finally {
      fs.closeSync(fd);
    }
    e = JSON.parse(buf.toString("utf8"));
  } catch {}
  return answers(e, span.id) ? e : findResult(span.file, span.id);
}

function findResult(file, id) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const needle = `"tool_use_id":"${id}"`;
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
    const line = text.slice(text.lastIndexOf("\n", i) + 1, (text.indexOf("\n", i) + 1 || text.length + 1) - 1);
    try {
      const e = JSON.parse(line);
      if (e.toolUseResult && answers(e, id)) return e;
    } catch {}
  }
  return null;
}

// A digest read from the middle of a long transcript, for what's before it to be counted (blank).
export interface Midway extends Counting {
  file: string;
  since: string | null;
  midway: boolean;
  from: number;
  before: Tally | null;
}

// `midway`: one was just made, and what's before it can be counted.
export function createTranscripts({ configDir = (_session: { agent?: string }) => null as string | null, midway = (_s: Session, _d: Midway): void => {} } = {}) {
  const digests = {}; // post id -> digest
  const looked = {}; // post id -> when we last searched for its transcript

  // Hooks pass the transcript's path. For a session that registered without it, find it by session id; so too
  // for one whose transcript moved: Claude Code moves it along when the session moves to a worktree.
  function locate(s) {
    if (s.transcript && fs.existsSync(s.transcript)) return s.transcript;
    if (!s.session_id || Date.now() - (looked[s.id] || 0) < (s.transcript ? 5e3 : 30e3)) return null;
    looked[s.id] = Date.now();
    const directory = configDir(s);
    const projects = directory ? path.join(directory, "projects") : PROJECTS;
    try {
      for (const dir of fs.readdirSync(projects)) {
        const file = path.join(projects, dir, `${s.session_id}.jsonl`);
        if (fs.existsSync(file)) return (s.transcript = file);
      }
    } catch {}
    return null;
  }

  // The digest for a post, reading its transcript (or the newest part of a huge one) the first time.
  function digest(s) {
    const file = locate(s);
    if (!file) return null;
    let d = digests[s.id];
    // A side thread can say hello before it's known as one (side_at): read again from the start once it is.
    const since = s.side_at || null;
    if (d && d.file === file && (d.since || null) === since) return d;
    let size;
    try {
      size = fs.statSync(file).size;
    } catch {
      return null;
    }
    delete quiet[s.id];
    // (`own`: the goal it has on its thread. Read from its middle, nothing says that was set in it.)
    d = digests[s.id] = Object.assign(blank(file), { since, copied: !!since, own: since && goalOpen(s.goal) ? s.goal.text : null });
    begin(s, d);
    followSubs(d, s.cwd);
    return d;
  }
  // The first look at a transcript. Of a long one that's its newest part: until what's before that is counted, it's
  // what the thread says beyond it.
  function begin(s, d) {
    follow(d, (e, span) => take(d, e, s.cwd, span));
    if (!d.midway) return;
    d.subs ||= {}; // its subagents may have started before the part that was read
    d.before = beyond(saidOf(s), tallyOf(d));
    midway(s, d);
  }

  // Follow running sessions: read whatever their transcripts gained. Returns the posts that changed.
  function poll(sessions) {
    const changed = [];
    for (const s of sessions) {
      const known = digests[s.id];
      const d = digest(s);
      if (!d) continue;
      if (known === d) {
        let size;
        try {
          size = fs.statSync(d.file).size;
        } catch {
          continue;
        }
        if (size < d.offset) Object.assign(d, blank(d.file), { copied: !!d.since }); // written over: read from its beginning
        follow(d, (e, span) => take(d, e, s.cwd, span));
        followSubs(d, s.cwd);
      }
      if (d.changed) {
        d.changed = false;
        changed.push(s.id);
      }
    }
    return changed;
  }

  // What the dash shows about a running session: the step it's on, and its plan.
  function live(s) {
    const d = digests[s.id];
    if (!d) return null;
    const turn = d.steps.filter((x) => x.turn === d.turn);
    const step = [...turn].reverse().find((x) => x.kind === "tool" && !x.done) || turn.at(-1) || null;
    const running = (id) => d.workers?.get(id)?.state === "running";
    // While it waits for one of its subagents, only those are at work.
    const own = turn.some((x) => !x.done && running(x.id)) ? null : webNow(d.web, d.turn, d.tools);
    const subs = (Object.values(d.subs || {}) as (HasWeb & { step: string | null })[]).filter((x) => x.web && running(x.step));
    const web = liveWeb(own, subs.map((x) => [x.step, webNow(x.web, 0, d.workers.get(x.step).n)]));
    return { step: liveStep(step), plan: d.plan, steps: d.tools, turn_steps: turn.filter((x) => x.kind === "tool").length, turn_start: turn[0]?.at || null, ...web };
  }

  // The browser it uses, or one of its subagents does (`sub`), as its transcripts say right now.
  function web(s, sub?: string | null): WebNow | null {
    const d = digest(s);
    if (!d) return null;
    follow(d, (e, span) => take(d, e, s.cwd, span));
    if (!sub) return webNow(d.web, d.turn, d.tools);
    followSubs(d, s.cwd);
    const own = Object.values(d.subs || {}).find((x: { step: string | null }) => x.step === sub) as HasWeb | undefined;
    return webNow(own?.web, 0, d.workers?.get(sub)?.n || 0);
  }

  // When Esc cut off its latest turn, as its transcript says right now; null if it didn't, or a new turn has started.
  function interrupted(s) {
    const d = digest(s);
    if (!d) return null;
    follow(d, (e, span) => take(d, e, s.cwd, span));
    return d.interrupted || null;
  }

  // Its goal, as its transcript says right now (GoalNoted); null for one that never had one.
  function goal(s): GoalNoted | null {
    const d = digest(s);
    if (!d) return null;
    follow(d, (e, span) => take(d, e, s.cwd, span));
    return d.goal || null;
  }
  // The goal a side thread's conversation came with, while Claude Code has it go on with that one, or null.
  function lent(s): string | null {
    const d = digest(s);
    if (!d) return null;
    follow(d, (e, span) => take(d, e, s.cwd, span));
    return d.lent || null;
  }

  // When its latest turn's prompt came, as its transcript says right now; null if it has none, or Esc cut that turn off.
  function prompted(s) {
    const d = digest(s);
    if (!d) return null;
    follow(d, (e, span) => take(d, e, s.cwd, span));
    return d.interrupted ? null : d.turns.at(-1)?.at || null;
  }

  // The words that ended its turns after `after` (ISO), oldest first, as its transcript says right now. Those up to it
  // are let go of.
  function closings(s, after: string): Closing[] {
    const d = digest(s);
    if (!d) return [];
    follow(d, (e, span) => take(d, e, s.cwd, span));
    return (d.closings = d.closings.filter((c) => c.at > after)).slice();
  }
  // Whether a prompt of its own came after `from` and by `to`.
  const promptedBetween = (s, from: string, to: string): boolean => (digest(s)?.turns || []).some((t) => t.at > from && t.at <= to);

  // The summary worth keeping in the event log.
  function snapshot(s) {
    const d = digests[s.id];
    if (!d) return null;
    const files = filesChanged(d.edits, s);
    const all = d.before ? plus(d.before, tallyOf(d)) : tallyOf(d);
    return { ai_title: d.ai_title, model: d.model, mode: d.mode as Mode | undefined, plan: d.plan, prs: d.prs, context: d.context, skill_uses: all.skills, ...(Object.keys(all.mcps).length ? { mcp_uses: all.mcps } : {}), ...(d.loops ? { loops: Object.values(d.loops as Record<string, Loop>) } : {}), stats: { steps: all.steps, errors: all.errors, worked_ms: all.worked, ...(files ? { files } : {}) } };
  }

  // The images a step's results held, read back from the transcripts: [{ type, data }], data in base64.
  function images(s, id) {
    const d = digest(s);
    return (d?.shots.get(id) || []).flatMap((span) => {
      const b = resultAt(span)?.message.content.find((x) => x.type === "tool_result" && x.tool_use_id === span.id);
      return imagesIn(b).map((x) => ({ type: x.source.media_type, data: x.source.data }));
    });
  }
  // The pictures pasted into its newest prompt that says `text` (as the prompt hook had it), since `since` (ISO):
  // [{ type, data }], data in base64; [] until the transcript has that prompt.
  function pasted(s, text, since) {
    const d = digest(s);
    if (!d) return [];
    follow(d, (e, span) => take(d, e, s.cwd, span));
    const want = typedPart(text);
    const p = (d.pasted || []).findLast((x) => x.text === want && x.at >= since);
    const e = p && lineAt(p.span);
    const blocks = e?.attachment?.prompt || e?.message?.content;
    return (Array.isArray(blocks) ? blocks : []).filter((x) => x?.type === "image" && x.source?.type === "base64" && typeof x.source.data === "string").map((x) => ({ type: x.source.media_type, data: x.source.data }));
  }
  // Where those images are on this machine, when their results said: the screenshots it saved, the pictures it Read.
  const pictures = (s) => [...(digest(s)?.pictures || [])];

  // The skills a session can use, as Claude Code listed them. Kept apart from the snapshot: it's long, and rarely changes.
  const skills = (s) => digests[s.id]?.skills || null;
  // Its MCP servers, as they are now (mcpList), or null when it isn't known from the start.
  const mcps = (s) => mcpList(digests[s.id]);

  // Its calls to MCP tools (not agentbook's) that came back with a result: the ones that may have a screen.
  const mcpCalls = (s): import("./runtimes/kit/steps.ts").Step[] => digests[s.id]?.mcpCalls || [];

  // Look up both sides again by id. A rewrite or a fork must never substitute another call.
  function mcpCall(s, id: string) {
    const d = digest(s);
    const step = d?.byId?.get(id);
    const lines = mcpLines.get(step);
    if (!step || step.error || !lines?.result || lines.use.len + lines.result.len > 4 * 1024 * 1024) return null;
    const a = lineAt({ file: d.file, ...lines.use });
    const r = lineAt({ file: d.file, ...lines.result });
    if (a?.type !== "assistant" || r?.type !== "user" || a.isSidechain || r.isSidechain || r.toolResultScreened) return null;
    if ([a, r].some((row) => row.sessionId && row.sessionId !== s.session_id)) return null;
    if (r.sourceToolAssistantUUID && r.sourceToolAssistantUUID !== a.uuid) return null;
    const use = Array.isArray(a.message?.content) && a.message.content.find((b) => b.type === "tool_use" && b.id === id && b.name === step.tool);
    const result = Array.isArray(r.message?.content) && r.message.content.find((b) => b.type === "tool_result" && b.tool_use_id === id);
    if (!use || !result || result.is_error || r.mcpMeta?.isError) return null;
    const content = typeof result.content === "string" ? [{ type: "text", text: result.content }] : result.content;
    const span = mcpSnapshot.get(d);
    const snapshot = span && span.len <= 2 * 1024 * 1024 && lineAt({ file: d.file, ...span });
    const tools = snapshot?.attachment?.type === "prompt_snapshot" && !snapshot.isSidechain && (!snapshot.sessionId || snapshot.sessionId === s.session_id) && snapshot.attachment.tools;
    const tool = Array.isArray(tools) && tools.find((t) => t?.name === step.tool);
    return {
      name: step.tool as string, input: use.input, server: tool?.server, inputSchema: tool?.schema?.input_schema,
      result: { content, structuredContent: r.mcpMeta?.structuredContent, _meta: r.mcpMeta?._meta },
    };
  }

  // What the step that left a command running in the background (by Claude Code's id for it) was called.
  const taskTitle = (s, id) => digests[s.id]?.tasks?.get(id) || null;

  // What it left running in the background and hasn't heard the end of (noteLeft): [{ id, kind, title, started }].
  const left = (s) => [...(digests[s.id]?.bg?.values() || [])].filter((x) => !x.until || x.until > Date.now()).map(({ until, ...x }) => x);

  // Whether its transcript says something it left running, by Claude Code's id for it, has ended (noteOver).
  const over = (s) => (id: string) => !!digests[s.id]?.over?.has(id);
  // When the last of them did, in ms (0: none has).
  const lastOver = (s) => Math.max(0, ...(digests[s.id]?.over?.values() || []));

  // Its Bash calls that set something going on its own, oldest first (noteSpawn).
  const spawns = (s): Spawn[] => [...(digests[s.id]?.spawns?.values() || [])];

  // The slash commands it ran, and what each printed (noteRan).
  const ran = (s) => digests[s.id]?.ran || [];

  // A session agentbook isn't following (asleep or ended since before it started): what its subagents did, from their
  // own transcripts alone (followSubs), so its page still shows them after a restart without reading its own, which
  // can run to tens of megabytes. Only for one active in the last day: older subagents aren't shown (workers.ts).
  // Once it wakes, its digest takes over.
  const quiet = {}; // post id -> that digest, or null
  function quietDigest(s) {
    if (s.id in quiet) return quiet[s.id];
    const last = Date.parse(s.ended || s.slept || s.updated || "");
    if (!(Date.now() - last < KEPT_MS)) return (quiet[s.id] = null);
    const file = locate(s);
    if (!file) return null;
    const d = Object.assign(blank(file), { subs: {} });
    followSubs(d, s.cwd);
    return (quiet[s.id] = d);
  }

  // The subagents it started, as workers (noteWorker), each with its last step while it's going. They run in its
  // process, so one can't outlive it: those still going when it ended or fell asleep stopped then.
  function workers(s) {
    const over = s.state === "done" ? s.ended : s.asleep ? s.slept : null;
    const d = digests[s.id] || (over ? quietDigest(s) : null);
    return [...(d?.workers?.values() || [])].map((w) => (!going(w) ? { ...w, step: null } : over ? { ...w, state: "stopped", ended: over, step: null } : { ...w }));
  }

  // Which of these sessions is making this call to one of agentbook's tools through a server they share (noteCall),
  // as their transcripts say right now: the one with that call unanswered, by its id when the server passed it on
  // (Claude Code's `_meta`), else by its name and arguments. The earliest, when two made the same call; each call
  // is found once. null when none has it (yet: a transcript is written a moment after the call is made).
  function caller(sessions, name, args, id) {
    const want = canon(args);
    let found = null;
    for (const s of sessions) {
      const d = digest(s);
      if (!d) continue;
      follow(d, (e, span) => take(d, e, s.cwd, span));
      for (const [cid, c] of d.calls || []) {
        if (c.taken || c.name !== name) continue;
        if (id && cid === id) found = { s, c, sure: true };
        else if (c.args === want && !found?.sure && (!found || c.at < found.c.at)) found = { s, c };
      }
    }
    if (found) found.c.taken = true;
    return found?.s || null;
  }

  // Who in a session made this call to one of agentbook's tools, by its id (Claude Code's `_meta`), as its
  // transcripts say right now: { worker } when one of its subagents did (that subagent's transcript has the call),
  // "own" when the session did, null when no transcript has it yet (each is written a moment after the call is made).
  function callFrom(s, id: string): { worker: Worker } | "own" | null {
    const d = digest(s);
    if (!d) return null;
    follow(d, (e, span) => take(d, e, s.cwd, span));
    followSubs(d, s.cwd);
    if (d.abCalls?.has(id)) return "own";
    for (const sub of Object.values(d.subs || {}) as { names: Map<string, string>; step: string | null }[]) {
      if (!sub.names.has(id)) continue;
      // A subagent's own subagent isn't on the thread: its call counts as the session's.
      const w = sub.step ? d.workers?.get(sub.step) : null;
      return w ? { worker: w } : "own";
    }
    return null;
  }

  // The next-step box its turn ended on (noteWrapUp), as its transcript says right now: { ask, replies }, once; null
  // when this turn made none.
  function wrapUp(s) {
    const d = digest(s);
    if (!d) return null;
    follow(d, (e, span) => take(d, e, s.cwd, span));
    const w = d.wrap;
    if (!w || w.turn !== d.turn) return null;
    d.wrap = null;
    return { ask: w.ask, replies: w.replies };
  }

  return { locate, digest, following: (s) => !!digests[s.id], poll, live, web, interrupted, goal, lent, prompted, closings, promptedBetween, caller, callFrom, wrapUp, snapshot, skills, mcps, mcpCalls, mcpCall, images, pasted, pictures, taskTitle, left, over, lastOver, spawns, ran, workers, load: loadEdit, forget: (key) => (delete digests[key], delete quiet[key]) };
}
