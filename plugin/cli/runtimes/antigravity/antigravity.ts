// Antigravity CLI (Google's agy), as a child speaking the Agent Client Protocol (`agy acp`, kit/acp.ts). It took over
// from Gemini CLI, and signs in personal Google accounts, which Gemini CLI no longer does.
//
// - Antigravity is a profile ("antigravity"), and each session agentbook starts with it is a thread. Sessions from
//   agy's own terminal stay off.
// - What agy sends over ACP while a turn runs is the thread's steps: what it says, its plan, the tools it calls and how
//   they went. Its reply is what it said after its last tool call.
// - Writing on a thread sends a prompt. What you write while a turn runs waits for it to end. Stop cancels the turn.
// - Its sessions work in the mode picked for the thread: agy's Default (Ask), Auto or Plan. With none picked, Auto, as
//   agy's own terminal does: edits in the folder and commands in its sandbox go ahead. ACP sessions start in Default,
//   which asks before every command, so agentbook sets the thread's mode as a session starts or loads, when agy offers
//   it. Full access uses a separate agy process with --dangerously-skip-permissions, so its flag never applies to
//   threads in Ask, Auto or Plan. A thread loads back into the process for its saved mode after a restart, and moves
//   into Full access or out of it between turns: its session closes in one process and loads in the other. Picked
//   while a turn runs (or a background task it left), the move waits for that turn to end (and those tasks), and until
//   then agentbook allows what it asks, when it's moving into Full access.
// - agy's permission requests are Allow/Deny on the thread, but for agentbook's own tools, which are allowed here, as
//   the other runtimes pre-approve them.
// - Its model, and its thinking level when it has one, are ACP config options (or ACP's model state, when that's what
//   it answers with): picked for a thread, the model is set before its next prompt, and a session that loads on
//   another goes back to the thread's. The models it lists are kept (antigravity-models.json), for the composer's
//   picker before any session has started, each with the thinking levels it takes (askLevels): they aren't the same for
//   all, and one without "xhigh" refuses it.
// - agy keeps each session's transcript (log.ts), which agentbook reads, read-only, for a thread's steps after a
//   restart. Writing on the thread then loads its session again (session/load, else session/resume), with agentbook's
//   tools; when there was no transcript to read, what agy replays as it loads is the thread's steps.
// - A command agy runs as a background task outlives its turn: the thread lists it as going on (going()), working
//   between turns. When the task ends, agy wakes by itself and works on, with no prompt of agentbook's running; ACP
//   marks no start or end for that, so what it sends then is a turn of its own (wake()), over once agy has answered
//   and gone quiet (QUIET after its usage_update, which ends each of its answers).
// - agy is agentbook's child, so a turn running when agentbook stops (a commit's self-reload) stops with it, and so do
//   the background tasks it left (kept in antigravity-going.json for this). As agentbook starts again, that session is
//   loaded and told to carry on, or that it won't hear from those tasks, and the Allow/Deny asks it left are closed.
// - A goal goes on in rounds agentbook runs itself (kit/goal.ts), one after the other in one long turn of the thread's.
//   agy has a /goal of its own, which goes on until agy says it's met and can't be held meanwhile, so what's sent never
//   starts with that. Its other slash commands go to it as typed, between turns.

import fs from "node:fs";
import path from "node:path";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import type { Mode } from "../../../shared/runtimes.ts";
import { CLI_HOME } from "../../../shared/store.ts";
import { seenTool } from "../../transcript.ts";
import { didSteps } from "../../goals.ts";
import { byTitleOnly, CARRY_ON, createAcp, tasksCut } from "../kit/acp.ts";
import { GOAL_COMMAND, goalLoop, goalSet, openGoal } from "../kit/goal.ts";
import type { GoalRound, GoalTurn } from "../kit/goal.ts";
import { runtimeProviders } from "../../runtime-providers.ts";
import type { AcpServer } from "../kit/acp.ts";
import { poll } from "../kit/poll.ts";
import { onPath, onPathKept, startFolder } from "../kit/spawn.ts";
import { addSay, addTool, blank, liveOf, quietTool, short, summaryOf, toolDone } from "../kit/steps.ts";
import { handedMcps, mcpServersIn, setMcp, toolFiles } from "../kit/mcps.ts";
import type { DriverDigest, Step } from "../kit/steps.ts";
import type { Going, Models, Runtime, RuntimeContext, SlashCommand, StartRequest } from "../runtime.ts";
import { agyMcpConfig, agyMcpTools, bookCall, callArgsKey, cleanLeakedMcpDirs, digestOf, namedTool, readLog, unansweredBookCall } from "./log.ts";

const AGENT = "antigravity";
const NAME = "Antigravity";
const PROC = "agy";
// Its Allow/Deny asks' keys start with this (kit/acp.ts).
const ASKS = "ag";
export { CARRY_ON, tasksCut };
// How long agy stays quiet after an answer before a turn it started by itself counts as over. Within a turn, the
// next tool call comes right after the answer's usage_update; with nothing at all for STALL, it's over too.
const QUIET = 3000;
const STALL = 10 * 60e3;
// What agy sends as it works: with no turn running, the start of one of its own.
const WORK = new Set(["agent_message_chunk", "agent_thought_chunk", "tool_call", "plan"]);
const GOING_FILE = () => path.join(CLI_HOME, "antigravity-going.json");
const MISSING = "Antigravity CLI isn't installed here (the agy command). Install it with brew install --cask antigravity-cli.";
const MODELS_FILE = () => path.join(CLI_HOME, "antigravity-models.json");
const COMMANDS_FILE = () => path.join(CLI_HOME, "antigravity-commands.json");
const saved = (file: string): any => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
function save(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value));
  fs.renameSync(`${file}.tmp`, file);
}
const authError = (s: string) => /authenticat|sign.?in|log.?in|credentials|api key/i.test(s);
// How a turn ended: as agy meant it to, stopped, or with what went wrong; and what it used.
interface Ended {
  finished: boolean;
  cut?: boolean;
  error?: string | null;
  used?: Usage | null;
}
const errorText = (s: string) => {
  const text = String(s || "Antigravity refused").replace(/^(Internal error|Invalid params): /, "");
  return authError(text) ? `${text} Run agy in a terminal and sign in, then retry from agentbook.` : text;
};

// A session config option, as ACP gives them: its values flat, or in groups.
interface ConfigValue {
  value?: string;
  name?: string;
  group?: string;
  options?: ConfigValue[];
}
interface ConfigOption {
  id?: string;
  name?: string;
  category?: string;
  currentValue?: string;
  options?: ConfigValue[];
}
interface ModelState {
  availableModels?: { modelId: string; name?: string }[];
  currentModelId?: string;
}
// What agy's ACP server answers (the fields read here).
interface AcpResult {
  sessionId?: string;
  models?: ModelState;
  configOptions?: ConfigOption[];
  stopReason?: string;
  usage?: Usage;
}
// What a turn used, of which what came from its cache is a count of its own.
interface Usage {
  inputTokens?: number;
  outputTokens?: number;
}
const tokensOf = (u: Usage | null | undefined): number => (Number(u?.inputTokens) || 0) + (Number(u?.outputTokens) || 0);
// What's known of a thread's session: its steps, whether it works, its reply so far (and the step it's in), its tool
// calls, how it picks a model (`option`: the config option's id, or null for ACP's model state), and, while agy
// replays it, whether that's taken as its steps (`replay`: "fold") or was already shown ("skip").
interface Conv {
  digest: DriverDigest;
  busy: boolean;
  reply: string;
  segment: Step | null;
  calls: Map<string, Record<string, any>>;
  option?: string | null;
  effortOption?: string | null;
  // The thinking levels the model it's on takes, and the one it's at.
  efforts?: string[];
  effort?: string | null;
  // The config option it's switched to another mode with.
  modeOption?: string | null;
  replay: "fold" | "skip" | null;
  replayed?: string | null;
  // A prompt on its way: its session loading, or its model being set, before the turn begins.
  sending?: boolean;
  // A turn agy started by itself, with no prompt to end it: when it began, and the timer that ends it once agy is quiet.
  own?: { began: number; timer?: ReturnType<typeof setTimeout> } | null;
  // What the turn it's in has used so far, and whether it was stopped.
  used?: Usage | null;
  cut?: boolean;
  // The tool calls of the turn running, and those still running after their turn ended: its background tasks.
  made: Set<string>;
  left: Map<string, Going>;
}

const isModel = (o: ConfigOption) => o.category === "model" || o.id === "model";
const isEffort = (o: ConfigOption) => o.category === "thought_level" || /^(thought_level|thinking|reasoning_effort|effort)$/.test(String(o.id));
const isMode = (o: ConfigOption) => o.category === "mode" || o.id === "mode";
// A thread's mode (runtimes.ts's Mode) as agy's: the ones its caps offer.
const AGY_MODES: Record<Mode, string> = { ask: "default", auto: "auto", plan: "plan", full: "default" };
const MODE_NAMES: Record<Mode, string> = { ask: "Default", auto: "Auto", plan: "Plan", full: "Full access" };
// A model agy names, as one to pick: its transcript's carry the thinking level (gemini-4-neon-high), its picker's don't.
export const pickable = (list: { id: string }[] | null | undefined, model: string | null | undefined) => {
  if (!model || !list?.length) return null;
  if (list.some((m) => m.id === model)) return model;
  const family = model.replace(/-[a-z]+$/, "");
  return list.some((m) => m.id === family) ? family : null;
};
const flat = (vs?: ConfigValue[]): ConfigValue[] => (vs || []).flatMap((v) => (Array.isArray(v.options) ? flat(v.options) : [v])).filter((v) => typeof v.value === "string");

// Its slash commands and skills, as agy lists them, but for its /goal: a thread's is agentbook's.
const commandsOf = (list: unknown): SlashCommand[] =>
  (Array.isArray(list) ? list : []).filter((c) => typeof c?.name === "string" && /^[\w:.-]+$/.test(c.name) && c.name !== GOAL_COMMAND.name).map((c) => ({ name: c.name, hint: "", description: short(String(c.description || ""), 200), takes: "opt" }));

// Each model's thinking levels, and the one it starts at.
type Levels = Map<string, { efforts: string[]; effort: string | null }>;

// The models a session offers, from its config options or its model state, or null when it says none.
export function modelsOf(r: AcpResult | null | undefined): (Models & { option: string | null; effortOption: string | null }) | null {
  const options = Array.isArray(r?.configOptions) ? r.configOptions : [];
  const m = options.find(isModel);
  const e = options.find(isEffort);
  const efforts = flat(e?.options).map((v) => v.value);
  if (m) {
    const list = flat(m.options).map((v) => ({ id: v.value, name: v.name || v.value }));
    if (list.length) return { list, default: m.currentValue || list[0].id, ...(efforts.length ? { efforts, effort: e.currentValue || null } : {}), option: m.id, effortOption: e?.id || null };
  }
  const state = r?.models;
  const list = (state?.availableModels || []).filter((x) => typeof x?.modelId === "string").map((x) => ({ id: x.modelId, name: x.name || x.modelId }));
  return list.length ? { list, default: state.currentModelId || list[0].id, ...(efforts.length ? { efforts, effort: e.currentValue || null } : {}), option: null, effortOption: e?.id || null } : null;
}

// Whether a tool call is one of agentbook's own tools (ab_post, ab_ask…): agy names them mcp_agentbook_ab_post, and
// titles them "Run mcp_agentbook_ab_post" (or mcp_agentbook_<8hex>_ab_post in pre-isolation sessions), or calls them
// through its call_mcp_tool, titled "MCP Tool ab_post" and of kind "execute", as a command is (log.ts's bookCall).
export function bookTool(u: Record<string, any> | null | undefined) {
  const called = bookCall(u?.name, u?.rawInput);
  if (called) return called.tool;
  if (!byTitleOnly(u)) return null;
  const said = [u?.title, u?._meta && JSON.stringify(u._meta)].filter(Boolean).join(" ");
  return (/agentbook/i.test(said) && /(?:^|[^\w])(?:mcp_+agentbook_(?:[0-9a-f]{8}_+)?)?(ab_[a-z_]+)\b/.exec(String(u?.title || ""))?.[1]) || /(?:mcp_+agentbook_(?:[0-9a-f]{8}_+)?|agentbook[.:/]+)(ab_[a-z_]+)\b/.exec(said)?.[1] || null;
}

// A tool call, as a step: an edit by its diff, else by agy's name for the tool when it says one (log.ts), else by its
// ACP kind; and whether it stays off the steps (agentbook's own tools, but for those that read other threads).
export function toolOf(u: Record<string, any>) {
  const book = bookTool(u);
  const given = bookCall(u.name, u.rawInput)?.args || u.rawInput || {};
  if (book) return { name: `mcp__agentbook__${book}`, args: given, quiet: !seenTool(book, given) };
  const diff = u.content?.find((x) => x?.type === "diff");
  if (diff) return { name: "Edit", args: { file_path: diff.path, old_string: diff.oldText ?? "", new_string: diff.newText ?? "" }, quiet: false };
  const named = namedTool(u.name, u.rawInput);
  if (named) return named;
  const kind = u.kind || "other";
  const name = ({ execute: "Bash", read: "Read", edit: "Edit", delete: "Bash", move: "Bash", search: "Grep", fetch: "WebFetch" })[kind] || String(u.title || "Antigravity tool");
  const raw = u.rawInput && typeof u.rawInput === "object" && Object.keys(u.rawInput).length ? u.rawInput : null;
  const args = kind === "execute" || kind === "delete" || kind === "move" ? { command: raw?.command ?? u.title ?? "" } : raw || { file_path: u.locations?.[0]?.path };
  return { name, args, quiet: false };
}
const outputOf = (u: Record<string, any>) => (u.content || []).map((x) => (x?.type === "content" && x.content?.type === "text" ? x.content.text : "")).filter(Boolean).join("\n");

export function createAntigravity(): Runtime {
  let ctx: RuntimeContext = null;
  const enabled = process.env.AGENTBOOK_AGY !== "0";
  const bin = () => onPath(process.env.AGENTBOOK_AGY_BIN || "agy");
  let lastError: string | null = null;
  const kept = saved(MODELS_FILE());
  let models: Models | null = Array.isArray(kept?.list) && kept.list.every((m) => typeof m?.id === "string") ? kept : null;
  // Kept as the models are: agy says them as a session starts or loads, which may be long after agentbook does.
  let commands = commandsOf(saved(COMMANDS_FILE()));
  const posts = new Map<string, Conv>();
  const post = (id: string) => ctx.state.sessions[id];
  const conv = (id: string): Conv => {
    if (!posts.has(id)) posts.set(id, { digest: blank(), busy: false, reply: "", segment: null, calls: new Map(), replay: null, made: new Set(), left: new Map() });
    return posts.get(id);
  };
  const changed = (id: string, save = false) => ctx.emit({ e: "changed", thread: id, ...(save ? { save } : {}) });
  const failed = (id: string, why: string) => ctx.emit({ e: "failed", thread: id, why });
  const say = (id: string, text: string) => ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text });
  const setOption = (a: AcpServer, id: string, configId: string, value: string) => a.rpc.call<AcpResult>("session/set_config_option", { sessionId: id, configId, value });

  // A thread's steps from agy's transcript (log.ts), after a restart: kept as they are when it has none to read.
  function reload(id: string) {
    const c = conv(id);
    if (c.busy) return;
    const records = readLog(id);
    if (!records?.length) return;
    const d = digestOf(records, post(id)?.cwd);
    if (!d.steps.length) return;
    d.model = pickable(models?.list, d.model) || d.model;
    d.plan ||= c.digest.plan;
    d.context ||= c.digest.context;
    d.ai_title ||= c.digest.ai_title;
    d.worked = Math.max(d.worked, c.digest.worked);
    c.digest = d;
  }

  // Each model's thinking levels, and the one it starts at. agy says only those of the model a session is on, so a new
  // session (`r`, its answer) goes on each and back before anything else: a few milliseconds each, once for each agy
  // that starts.
  const asked = new WeakSet<AcpServer>();
  async function askLevels(a: AcpServer, id: string, r: AcpResult): Promise<Levels> {
    const levels: Levels = new Map();
    const m = modelsOf(r);
    if (!m?.option || asked.has(a)) return levels;
    asked.add(a);
    levels.set(m.default, { efforts: m.efforts || [], effort: m.effort || null });
    for (const { id: model } of m.list) {
      if (model === m.default) continue;
      try {
        const on = modelsOf(await setOption(a, id, m.option, model));
        if (on?.default === model) levels.set(model, { efforts: on.efforts || [], effort: on.effort || null });
        const back = modelsOf(await setOption(a, id, m.option, m.default));
        if (m.effortOption && m.effort && back?.effort !== m.effort) await setOption(a, id, m.effortOption, m.effort);
      } catch (e) {
        ctx.log(`Antigravity's thinking levels on ${model}: ${e.message}`);
      }
    }
    return levels;
  }

  // The models a session answered with: the thread's model now, how it's picked, and the list, kept for the picker.
  // `levels`: a new session's, which is on the model and level agy starts on by itself: one that's been going may be on
  // others, picked for it.
  function noteModels(id: string | null, r: AcpResult | null | undefined, levels?: Levels) {
    const m = modelsOf(r);
    if (!m) return;
    const { option, effortOption, default: now, efforts = [], effort = null } = m;
    if (id) {
      const c = conv(id);
      Object.assign(c, { option, effortOption, efforts, effort });
      if (now) c.digest.model = now;
    }
    const known = (x: string) => levels?.get(x) || models?.list.find((y) => y.id === x && y.efforts);
    const own = m.list.map((x) => {
      const k = known(x.id);
      if (option && x.id === now) return { ...x, efforts, effort: efforts.includes(k?.effort) ? k.effort : effort };
      return k ? { ...x, efforts: k.efforts, effort: k.effort } : x;
    });
    const def = !levels && own.some((x) => x.id === models?.default) ? models.default : now;
    const its = own.find((x) => x.id === def) as Models["list"][number] | undefined;
    const top = its?.efforts ? its : { efforts, effort };
    const list: Models = { list: own, default: def, ...(top.efforts.length ? { efforts: top.efforts, effort: top.effort } : {}) };
    if (JSON.stringify(list) === JSON.stringify(models)) return;
    models = list;
    try {
      save(MODELS_FILE(), list);
    } catch (e) {
      ctx.log(`Antigravity models: ${e.message}`);
    }
  }
  function noteCommands(said: unknown) {
    const list = commandsOf(said);
    if (JSON.stringify(list) === JSON.stringify(commands)) return;
    commands = list;
    try {
      save(COMMANDS_FILE(), list);
    } catch (e) {
      ctx.log(`Antigravity commands: ${e.message}`);
    }
  }

  // What agy says of a session, on its thread's steps: while a turn runs, and as it replays one it loads after a
  // restart (its turns, by the person's messages; what's said in them is already on the thread).
  function onUpdate({ sessionId: id, update: u }: { sessionId?: string; update?: Record<string, any> }) {
    // These come as a session starts, before agentbook knows its id.
    if (u?.sessionUpdate === "available_commands_update") return noteCommands(u.availableCommands);
    if (!id || !u || !posts.has(id)) return;
    const c = conv(id);
    if (c.replay === "skip") return;
    const replaying = c.replay === "fold";
    const d = c.digest;
    const at = new Date().toISOString();
    const kind = u.sessionUpdate;
    const ends = kind === "tool_call_update" && (u.status === "completed" || u.status === "failed");
    if (!replaying) {
      if (ends && c.left.delete(u.toolCallId)) {
        keepLeft();
        if (!c.busy) wake(id);
      } else if (!c.busy && WORK.has(kind)) wake(id);
      if (c.own && (WORK.has(kind) || kind === "tool_call_update" || kind === "usage_update")) {
        clearTimeout(c.own.timer);
        c.own.timer = setTimeout(() => ownEnded(id), kind === "usage_update" ? QUIET : STALL);
      }
      if (kind === "tool_call" && u.toolCallId) c.made.add(u.toolCallId);
    }
    switch (kind) {
      case "user_message_chunk":
        if (!replaying || c.replayed === "user") return;
        c.replayed = "user";
        c.segment = null;
        d.turn++;
        return;
      case "agent_message_chunk": {
        if ((!c.busy && !replaying) || u.content?.type !== "text" || typeof u.content.text !== "string") return;
        const text = u.content.text;
        c.replayed = "agent";
        if (!replaying) c.reply += text;
        if (c.segment) c.segment.text += text;
        else if (text.trim()) {
          addSay(d, { id: `agy-${d.turn}-${d.steps.length}`, at, text });
          c.segment = d.steps.at(-1);
        }
        break;
      }
      case "tool_call": {
        c.segment = null;
        c.replayed = "tool";
        if (!replaying) c.reply = "";
        c.calls.set(u.toolCallId, { ...u, at });
        const t = toolOf(u);
        if (t.quiet) return void quietTool(d, u.toolCallId, t.name);
        addTool(d, { id: u.toolCallId, at, name: t.name, args: t.args, cwd: post(id)?.cwd });
        if (u.status === "completed" || u.status === "failed") toolDone(d, u.toolCallId, { at, output: outputOf(u), error: u.status === "failed" ? outputOf(u) || "Failed" : null });
        break;
      }
      case "tool_call_update": {
        c.calls.set(u.toolCallId, { ...c.calls.get(u.toolCallId), ...u });
        if (u.status !== "completed" && u.status !== "failed") return;
        toolDone(d, u.toolCallId, { at, output: outputOf(u), error: u.status === "failed" ? outputOf(u) || "Failed" : null });
        break;
      }
      case "plan":
        d.plan = (u.entries || []).map((e) => ({ text: e.content, now: e.content, status: e.status }));
        break;
      case "usage_update":
        if (Number.isFinite(u.used)) d.context = u.used;
        if (!replaying && u._meta?.antigravity?.turnUsage) c.used = u._meta.antigravity.turnUsage;
        break;
      case "current_model_update":
        if (u.currentModelId) d.model = u.currentModelId;
        break;
      case "config_option_update":
        noteModels(id, { configOptions: u.configOptions });
        break;
      case "session_info_update":
        if (u.title) {
          d.ai_title = short(u.title, 120);
          if (!replaying) changed(id, true);
          return;
        }
        break;
      default:
        return; // its thoughts never become steps or replies
    }
    if (!replaying) changed(id);
  }

  function makeAcp(full: boolean) {
    const acp = createAcp({
      name: NAME,
      prefix: full ? `${ASKS}-full` : ASKS,
      command: bin,
      env: () => runtimeProviders.env("antigravity"),
      // --process-per-session isolates each session in its own agy worker process, giving it direct HTTP MCP and its
      // own "agentbook" server instead of colliding in one process-wide MCP pool across threads.
      args: ["acp", "--process-per-session", ...(full ? ["--dangerously-skip-permissions"] : [])],
      missing: MISSING,
      errorText,
      onUpdate,
      onReady() {
        lastError = null;
        ctx.emit({ e: "agent", agent: AGENT, name: NAME, kind: AGENT });
      },
      // Allow/Deny on the thread, with what it's about to do. agentbook's own tools go ahead, as they do on the
      // other runtimes; a request that's no thread's is cancelled (kit/acp.ts).
      onPermission(p, key) {
        const id = p.sessionId;
        if (!id || !post(id)) return null;
        const u = { ...conv(id).calls.get(String(p.toolCall?.toolCallId)), ...p.toolCall };
        if (bookTool(u) || movingToFull(id)) return acp.answer({ type: "permission", request_id: key, behavior: "allow" });
        const t = toolOf(u);
        const diff = u.content?.find((x) => x?.type === "diff");
        const preview = diff
          ? `${diff.path}\n\nBefore:\n${String(diff.oldText ?? "").slice(0, 3500)}\n\nAfter:\n${String(diff.newText ?? "").slice(0, 3500)}`
          : String(t.args.command || t.args.file_path || t.args.path || t.args.url || u.title || "");
        ctx.emit({ e: "ask", thread: id, kind: "permission", request_id: key, title: "Allow this?", tool_name: u.kind === "execute" ? "Terminal" : t.name, detail: String(u.title || `${NAME} wants to go ahead with this.`), preview: preview.slice(0, 8000) });
        return id;
      },
      // Its turns stop with it: one it started itself ends saying why (one prompted, as its call fails), and its
      // background tasks are gone too, which a thread that waited on them says (its status, which frees its queue).
      onExit: (why) => {
        lastError = why;
        dropAsks(full);
        for (const [id, c] of posts) {
          if ((post(id)?.mode === "full") !== full) continue;
          if (c.own) ownEnded(id, { why });
          else if (c.left.size && !c.busy) ctx.emit({ e: "turn.end", thread: id, text: `${why.replace(/\.$/, "")}, and the background ${c.left.size === 1 ? "task" : "tasks"} it left running with it. Send a message to go on.` });
          c.left.clear();
        }
        keepLeft();
      },
    });
    return acp;
  }
  const guardedAcp = makeAcp(false);
  const fullAcp = makeAcp(true);
  const acpFor = (mode?: Mode | null) => mode === "full" ? fullAcp : guardedAcp;

  async function startAcp(mode?: Mode | null) {
    if (!enabled) throw new Error("Antigravity is off on this machine.");
    try {
      return await acpFor(mode).start();
    } catch (e) {
      lastError = e.message;
      throw e;
    }
  }

  // The ACP server, with the thread's session open in it: loaded again, with agentbook's tools, when it isn't (after a
  // restart, or after agy stopped). Its replay is the thread's steps when agentbook has none of them.
  async function ready(id: string) {
    const mode = post(id)?.mode;
    const acp = acpFor(mode);
    const a = await startAcp(mode);
    if (a.open.has(id)) return a;
    const c = conv(id);
    const cwd = startFolder(post(id)?.cwd);
    const method = !a.caps.loadSession && a.caps.sessionCapabilities?.resume ? "session/resume" : "session/load";
    const before = c.digest.model;
    c.replay = c.digest.steps.length ? "skip" : "fold";
    c.replayed = null;
    c.segment = null;
    try {
      const r = await a.rpc.call<AcpResult>(method, { sessionId: id, cwd, mcpServers: acp.equip(ctx, a, `${PROC}:${id}`, cwd) });
      noteModels(id, r);
      a.open.add(id);
      await inMode(a, id, r, mode);
      // The model it had, when the session came back on another.
      const wanted = post(id)?.model_pick || pickable(models?.list, before) || pickable(models?.list, post(id)?.model);
      if (wanted && wanted !== c.digest.model) await pick(a, id, wanted);
    } finally {
      c.replay = null;
      c.segment = null;
      changed(id);
    }
    return a;
  }

  // The model picked for a thread (or `model`), set before its next prompt; once set, the pick is done with.
  async function pick(a: AcpServer, id: string, model?: string | null) {
    const chosen = model || post(id)?.model_pick;
    if (!chosen) return;
    const c = conv(id);
    try {
      if (c.option) noteModels(id, await setOption(a, id, c.option, chosen));
      else await a.rpc.call("session/set_model", { sessionId: id, modelId: chosen });
      c.digest.model = chosen;
      sayLevel(id);
      // Kept now, so the thread says the model its turn runs on, not the one it had until the turn ends.
      changed(id, true);
    } catch (e) {
      say(id, `agentbook couldn't switch this thread to ${chosen}, so it carries on as it was: ${e.message}`);
    }
    if (post(id)?.model_pick) ctx.emit({ e: "fact", op: { t: "session.model", post: id, model: null } });
  }

  // The thinking level a thread runs at, where that isn't the one it was started on: the model it's on doesn't take that.
  function sayLevel(id: string) {
    const { effort } = conv(id);
    const s = post(id);
    if (effort && s?.effort && s.effort !== effort) ctx.emit({ e: "fact", op: { t: "session.effort", post: id, pick: null, effort } });
  }

  // The thread's mode (Auto when none was picked) for a session that offers it and isn't in it: a new one, or one
  // that came back in another (agy loads a session in Default). `only`: in `mode`, or an error.
  async function inMode(a: AcpServer, id: string, r: AcpResult | null | undefined, mode?: Mode | null, only = false) {
    const want = AGY_MODES[mode || "auto"];
    const m = (Array.isArray(r?.configOptions) ? r.configOptions : []).find(isMode);
    if (m) conv(id).modeOption = m.id;
    const offered = !!m && flat(m.options).some((v) => v.value === want);
    // An agy that offers none works in Default.
    if (only && !offered && want !== "default") throw new Error(`${NAME} has no ${MODE_NAMES[mode]} mode here. Update agy.`);
    if (!offered || m.currentValue === want) return;
    const set = setOption(a, id, m.id, want);
    if (only) return void (await set.catch((e) => Promise.reject(new Error(`${NAME} couldn't start in ${MODE_NAMES[mode]} mode: ${e.message}`))));
    await set.catch((e) => say(id, `agentbook couldn't put ${NAME} in ${MODE_NAMES[mode || "auto"] || "Auto"} mode, so this thread carries on in ${m.currentValue}: ${e.message}`));
  }

  // Its goal's rounds (kit/goal.ts).
  const loop = goalLoop({
    goal: (id) => post(id)?.goal || null,
    busy: (id) => conv(id).busy || !!conv(id).sending,
    waits: (id) => ctx.pending(id).length > 0,
    left: (id) => [...conv(id).left.values()],
    run: (id, round) => void next(id, round),
    over: async (id, seen, round) => (ctx.goalRound ? ctx.goalRound(id, seen, round) : "this agentbook-cli runs no goals"),
  });
  async function next(id: string, { text, turn }: GoalRound) {
    try {
      await prompt(id, text, { of: turn });
    } catch (e) {
      lastError = e.message;
      failed(id, e.message);
      if (conv(id).busy) rests(id);
    }
  }
  // A turn in the session it has, loaded if need be, on the model picked for it. `of`: what it is of its goal.
  async function prompt(id: string, text: string, { then, of }: { then?: string; of?: GoalTurn } = {}) {
    const c = conv(id);
    c.sending = true;
    c.cut = false;
    try {
      const a = await ready(id);
      await pick(a, id);
      // Stopped meanwhile, between two rounds.
      if (c.cut) return rests(id);
      turn(a, id, text, then, of);
    } finally {
      c.sending = false;
    }
  }

  // A prompt as a turn: the thread works until agy answers it, then says the turn's reply. `then`: what goes after
  // it (the first prompt's context).
  function turn(a: AcpServer, id: string, text: string, then?: string, of?: GoalTurn) {
    const c = conv(id);
    begin(id, of);
    const began = Date.now();
    const prompt = [{ type: "text", text }, ...(then ? [{ type: "text", text: then }] : [])];
    a.rpc
      .call<AcpResult>("session/prompt", { sessionId: id, prompt }, 0)
      .then((r) => {
        lastError = null;
        const odd = r?.stopReason && !["end_turn", "cancelled"].includes(r.stopReason) ? `${r.stopReason.replace(/_/g, " ")}.` : null;
        if (c.reply.trim()) say(id, c.reply);
        else if (odd) failed(id, odd);
        return { finished: r?.stopReason === "end_turn", cut: r?.stopReason === "cancelled", error: c.reply.trim() && r?.stopReason !== "refusal" ? null : odd, used: r?.usage };
      })
      .catch((e): Ended => {
        lastError = e.message;
        failed(id, e.message);
        return { finished: false, error: e.message };
      })
      .then((how) => ended(id, began, how));
  }
  function begin(id: string, of?: GoalTurn) {
    const c = conv(id);
    loop.began(id, of);
    c.busy = true;
    c.cut = false;
    c.used = null;
    c.reply = "";
    c.segment = null;
    c.made.clear();
    c.digest.turn++;
    ctx.emit({ e: "turn.start", thread: id });
  }
  // A turn's end. The commands it ran that are still running went to the background, when it ended as agy meant it to
  // (a daemon, a server it started, never ends, so it isn't waited on).
  function ended(id: string, began: number, { finished, cut = false, error = null, used = null }: Ended) {
    const c = conv(id);
    for (const k of finished ? c.made : []) {
      const u = c.calls.get(k);
      if (!u || u.status === "completed" || u.status === "failed" || u.rawInput?.IsDaemon === true) continue;
      const t = toolOf(u);
      c.left.set(k, { id: k, kind: u.kind === "execute" ? "shell" : u.kind || "task", title: short(String(t.args.command || u.title || t.name), 200), started: u.at || null });
    }
    c.made.clear();
    keepLeft();
    c.digest.worked += Date.now() - began;
    c.segment = null;
    if (!loop.has(id)) return rests(id);
    // One toward its goal: the thread stays in its turn while the next round follows.
    changed(id, true);
    const since = new Date(began).toISOString();
    loop
      .over(id, { said: c.reply, did: didSteps(c.digest.steps, since), since, tokens: tokensOf(used || c.used), cut: cut || c.cut, error })
      .catch((e): null => {
        ctx.log(`Antigravity: ${post(id)?.label || id}'s goal: ${e.message}`);
        return null;
      })
      .then((round) => {
        if (!round || c.cut) return rests(id);
        move(id);
        return next(id, round);
      });
  }
  // The thread's turn is over.
  function rests(id: string) {
    conv(id).busy = false;
    changed(id, true);
    // Before the turn's end, which sends what waited for it: that goes in the mode picked meanwhile.
    move(id);
    ctx.emit({ e: "turn.end", thread: id });
  }

  // agy at work with no turn running: a background task it left ended, and it woke to carry on. A turn of its own,
  // as the thread shows it, which ends once agy goes quiet (ownEnded).
  function wake(id: string) {
    begin(id);
    conv(id).own = { began: Date.now() };
  }
  // That turn's end: what it said after its last tool call is its reply. `why`: agy stopped, and why; `stopped`: Stop
  // cancelled it (session/cancel stops it as it does a prompted turn), so nothing of it goes on in the background.
  function ownEnded(id: string, { why, stopped }: { why?: string; stopped?: boolean } = {}) {
    const c = conv(id);
    if (!c.own) return;
    clearTimeout(c.own.timer);
    const { began } = c.own;
    c.own = null;
    if (why) failed(id, why);
    else if (c.reply.trim()) say(id, c.reply);
    ended(id, began, { finished: !why && !stopped, cut: stopped, error: why });
  }

  // Each thread's background tasks, kept on disk as well, for when agentbook stops: they stop with agy, its child.
  let keptLeft = "";
  function keepLeft() {
    const all = JSON.stringify(Object.fromEntries([...posts].filter(([, c]) => c.left.size).map(([id, c]) => [id, [...c.left.values()]])));
    if (all === keptLeft) return;
    keptLeft = all;
    try {
      save(GOING_FILE(), JSON.parse(all));
    } catch (e) {
      ctx.log(`Antigravity background tasks: ${e.message}`);
    }
  }
  // Those the last agentbook left running as it stopped.
  function leftBefore(): Record<string, Going[]> {
    const v = saved(GOING_FILE());
    return v && typeof v === "object" ? v : {};
  }

  async function start({ cwd, prompt, shown = prompt, lid, model, effort, mode, locked, goal }: StartRequest) {
    startFolder(cwd);
    const context = await ctx.context({ launch: lid, cwd, background: true });
    try {
      const acp = acpFor(mode);
      const a = await startAcp(mode);
      const r = await a.rpc.call<AcpResult>("session/new", { cwd, mcpServers: acp.equip(ctx, a, `launch:${lid}`, cwd) });
      const id = r?.sessionId;
      if (!id || !/^[\w-]+$/.test(id)) throw new Error("Antigravity didn't return a valid session id.");
      const levels = await askLevels(a, id, r);
      const c = conv(id);
      a.open.add(id);
      noteModels(id, r, levels);
      if (locked) await inMode(a, id, r, mode || "auto", true); // before there's a thread, which would go on in another
      ctx.emit({ e: "thread", thread: id, agent: AGENT, agent_name: NAME, cwd, launch: lid, started: new Date().toISOString(), prompt: short(shown, 2000) });
      ctx.emit({ e: "message", thread: id, from: "human", via: "dash", text: shown, resume: lid });
      if (model && model !== c.digest.model) await pick(a, id, model);
      // One the model doesn't take (picked while it ran on another) is left at the model's own.
      if (effort && effort !== c.effort && c.efforts?.includes(effort))
        await setOption(a, id, c.effortOption, effort).then(
          (r) => noteModels(id, r),
          (e) => say(id, `agentbook couldn't set the thinking level to ${effort}: ${e.message}`),
        );
      sayLevel(id);
      if (!locked) await inMode(a, id, r, mode);
      changed(id, true);
      if (goal) turn(a, id, openGoal(goal.text), [goal.also, context].filter(Boolean).join("\n\n"), { goal: goal.text });
      else turn(a, id, prompt, context);
      return { id, ...(c.effort ? { effort: c.effort } : {}) };
    } catch (e) {
      lastError = e.message;
      throw e;
    }
  }

  // Into Full access or out of it: its session, closed in the agy it was in, which forgets it, so the other one loads
  // it as the thread is next written to (ready). agy 1.5.13 says it closes sessions; one that doesn't just forgets it.
  function leave(id: string, from?: Mode | null) {
    const a = acpFor(from).current();
    if (!a?.open.delete(id)) return;
    if (a.caps.sessionCapabilities?.close) a.rpc.call("session/close", { sessionId: id }).catch((e) => ctx.log(`Antigravity: closing ${id}: ${e.message}`));
  }
  // A move picked while the thread had something running where it is: once its turn ends, unless a background task it
  // left still runs there (then once agy's own turn after that task ends, or its next prompt).
  function move(id: string) {
    const s = post(id);
    const to = s?.mode_pick;
    if (!to || (to === "full") === (s.mode === "full") || conv(id).left.size) return;
    leave(id, s.mode);
    ctx.emit({ e: "fact", op: { t: "session.mode", post: id, pick: null, mode: to } });
  }
  const movingToFull = (id: string) => post(id)?.mode_pick === "full" && post(id)?.mode !== "full";
  // What it asked in the agy it's leaving for Full access, allowed, as Full access would.
  function allowAsked(id: string) {
    for (const q of ctx.state.questions)
      if (q.post === id && !q.answered && q.kind === "permission" && q.request_id?.startsWith(`${ASKS}-`)) ctx.emit({ e: "fact", op: { t: "question.answer", qid: q.id, value: "allow", by: "mode" } });
  }

  // A turn cut off when agentbook stopped: agy was its child, so it stopped too, partway (a commit's self-reload goes
  // ahead after waiting 30 seconds for turns to end), and so did the background tasks it left running. Its session is
  // loaded again and told to carry on, as Claude Code's threads are after an API error, or that it won't hear from
  // those tasks; when agy can't start, the turn ends saying why.
  async function pickUp(id: string, tasks: Going[] = []) {
    const text = [post(id)?.busy ? CARRY_ON : null, tasks.length ? tasksCut(tasks.map((t) => t.title)) : null].filter(Boolean).join("\n\n");
    try {
      const a = await ready(id);
      turn(a, id, text);
      ctx.log(`antigravity: picked up ${post(id)?.label || id}, cut off when agentbook restarted`);
    } catch (e) {
      ctx.emit({ e: "turn.end", thread: id, text: `${NAME} stopped when agentbook restarted, and couldn't go on (${e.message}). Send a message to go on.` });
    }
  }

  // agy's Allow/Deny asks still open once the agy that asked them stopped (with agentbook, or by itself): nothing can
  // answer them now, and a new agy numbers its asks from the start again, so a new ask would take an old one's key.
  function dropAsks(full?: boolean) {
    for (const q of ctx?.state.questions || [])
      if (!q.answered && q.request_id?.startsWith(`${ASKS}-`) && post(q.post)?.proc?.startsWith(`${PROC}:`) && (full === undefined || (post(q.post)?.mode === "full") === full)) ctx.emit({ e: "fact", op: { t: "question.answer", qid: q.id, value: null, by: "gone" } });
  }

  // What was held for a thread while it worked (or before agy was there) goes once it's free.
  const flush = () => {
    for (const s of Object.values(ctx.state.sessions)) if (s.proc?.startsWith(`${PROC}:`) && ctx.pending(s.id).length && !conv(s.id).busy) ctx.deliver(s.id);
  };

  // Defense in depth if an agy process ever shares an MCP server across sessions: find the session whose open ACP
  // tool_call or transcript actually made this unanswered agentbook call.
  function caller(targetId: string, name: string, args: Record<string, unknown>): string | null {
    const want = callArgsKey(args);
    const findOpen = (c: Conv | undefined, exact: boolean) => {
      if (!c) return null;
      for (const u of c.calls.values()) {
        if (u.taken || u.status === "completed" || u.status === "failed") continue;
        if (bookTool(u) !== name) continue;
        if (!exact || callArgsKey(bookCall(u.name, u.rawInput)?.args || u.rawInput) === want) return u;
      }
      return null;
    };
    const tc = posts.get(targetId);
    const own = findOpen(tc, true);
    if (own) {
      own.taken = true;
      return null;
    }
    if (tc?.busy && (findOpen(tc, false) || unansweredBookCall(targetId, name, want))) return null;
    for (const [id, c] of posts) {
      if (id === targetId || (!c.busy && !post(id)?.busy)) continue;
      const hit = findOpen(c, true);
      if (hit) {
        hit.taken = true;
        return id;
      }
      if ((!tc?.busy && !post(targetId)?.busy) && unansweredBookCall(id, name, want)) return id;
    }
    return null;
  }

  return {
    id: AGENT,
    caller,
    providerChanged: async () => { await Promise.all([guardedAcp.reset(), fullAcp.reset()]); lastError = null; },
    info: RUNTIMES.antigravity,
    voice: NAME,
    echoes: "text",
    owns: (id) => id === AGENT && ctx?.state.agents[id]?.kind === AGENT,
    connect(c) {
      ctx = c;
      if (!enabled) return;
      cleanLeakedMcpDirs();
      dropAsks();
      const cut = leftBefore();
      keepLeft();
      for (const s of Object.values(ctx.state.sessions))
        if (s.proc?.startsWith(`${PROC}:`)) {
          reload(s.id);
          const tasks = s.state !== "done" && !s.asleep && Array.isArray(cut[s.id]) ? cut[s.id] : [];
          if (s.busy || tasks.length) pickUp(s.id, tasks);
          // A move still held from before, with nothing of it running now (agentbook before 2026-11-26 held one until
          // the thread's next prompt).
          else move(s.id);
        }
      poll(() => {
        if (!bin()) return;
        ctx.emit({ e: "agent", agent: AGENT, name: NAME, kind: AGENT });
        flush();
      }, 3000);
    },
    online: flush,
    health: () => ({ enabled, installed: !!bin(), connected: !!guardedAcp.current() || !!fullAcp.current(), error: lastError }),
    row: () => ({
      ok: enabled && !!bin(),
      status: !enabled ? "Off" : bin() ? "Ready" : "Not found",
      detail: !enabled ? "AGENTBOOK_AGY=0 leaves it off." : !bin() ? MISSING : `Threads you start here run through Antigravity CLI, with its sign-in on this machine: run agy once to sign in.${lastError ? ` Last time: ${lastError}` : ""}`,
    }),
    start,
    holds: (id) => runtimeProviders.changing("antigravity") || conv(id).busy,
    async send(id, text) {
      move(id);
      await prompt(id, text, { then: loop.beside(id), of: loop.message(id, text) });
    },
    // Whichever agy asked: one moving into Full access asked in the other.
    answer: (id, e) => guardedAcp.answer(e) || fullAcp.answer(e),
    async interrupt(id) {
      const c = conv(id);
      if (!c.busy) throw new Error(`${NAME} isn't working on this thread.`);
      c.cut = true;
      acpFor(post(id)?.mode).cancel(id);
      if (c.own) ownEnded(id, { stopped: true });
    },
    async read(id) {
      if (!conv(id).digest.steps.length) reload(id);
      return conv(id).digest;
    },
    live: (s) => liveOf(posts.get(s.id)?.digest),
    summary: (s) => summaryOf(posts.get(s.id)?.digest, s),
    // Its MCP servers: agentbook's, and its settings' (mcp_config.json), with the tools it last listed for each.
    mcps: (id) => handedMcps(ctx, id, mcpServersIn(agyMcpConfig()).filter((m) => m.name !== "agentbook").map((m) => setMcp(m.name, { off: m.off, tools: toolFiles(agyMcpTools(), m.name) }))),
    working: (id) => !!posts.get(id)?.busy,
    going: (s) => [...(posts.get(s.id)?.left.values() || [])],
    blocked: () => (!enabled ? "Antigravity is off on this machine." : !onPathKept(process.env.AGENTBOOK_AGY_BIN || "agy") ? MISSING : null),
    resumeCommand: () => null, // its ACP process has the session open; a terminal agy on it too would be two writers
    models: { list: () => models },
    // agy takes its own as the words of a prompt.
    commands: {
      list: async () => ({ list: [GOAL_COMMAND, ...commands], off: [] }),
      async run(id, text, command) {
        if (command !== GOAL_COMMAND.name) {
          move(id);
          return prompt(id, text);
        }
        const words = goalSet(text);
        if (words) {
          const facts = await ctx.goalFacts?.(id);
          move(id);
          await prompt(id, openGoal(words), { then: facts || undefined, of: { goal: words } });
        } else if (!text.replace(/^\/goal\b/, "").trim()) ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: loop.show(post(id)), command: "goal" });
        // (Taken off, its agent is told beside the next message.)
      },
    },
    goals: loop.driver,
    // Its mode switches at once, in the session agy has open. Full access runs in an agy of its own (acpFor), which a
    // thread moves into or out of at once when nothing of it runs, else once that ends (move).
    switches: {
      mode: async (s, mode) => {
        if ((mode === "full") !== (s.mode === "full")) {
          const c = conv(s.id);
          if (!c.busy && !c.sending && !c.left.size) return leave(s.id, s.mode);
          if (mode === "full") allowAsked(s.id);
          return "next";
        }
        const a = await ready(s.id);
        const option = conv(s.id).modeOption;
        if (!option) throw new Error(`${NAME} doesn't offer a mode for this thread.`);
        await setOption(a, s.id, option, AGY_MODES[mode]);
      },
    },
  };
}
