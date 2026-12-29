// Generic Agent Client Protocol (ACP) runtime: connects any ACP-compatible harness configured in
// `${CLI_HOME}/acp.json` (installed from the ACP Registry or added locally via `agentbook-cli acp add`).
//
// Each configured harness gets its own Runtime instance (id "acp", owning its unique agent ID) backed by kit/acp.ts.
// Session IDs are namespaced per agent so different harnesses never collide on simple IDs ("1", "default"). Thread
// digests are persisted locally under `${CLI_HOME}/acp-digests/<agent>/` so steps and diffs survive daemon restarts
// without needing a harness-specific transcript reader.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inRun } from "../../../shared/pipelines.ts";
import { MODE_NAMES, RUNTIMES } from "../../../shared/runtimes.ts";
import type { Mode } from "../../../shared/runtimes.ts";
import { CLI_HOME } from "../../../shared/store.ts";
import { canon, seenTool } from "../../transcript.ts";
import { byTitleOnly, CARRY_ON, createAcp, readTextFile, resolveAcpPath, writeTextFile } from "../kit/acp.ts";
import type { AcpInit, AcpServer, AcpTerminalCreateParams, AcpWriteFileParams } from "../kit/acp.ts";
import { onPath, startFolder } from "../kit/spawn.ts";
import { addSay, addTool, blank, KEEP, liveOf, quietTool, short, summaryOf, toolDone } from "../kit/steps.ts";
import { handedMcps } from "../kit/mcps.ts";
import type { DriverDigest, Step } from "../kit/steps.ts";
import type { Models, Runtime, RuntimeContext, SlashCommand, SlashCommands, StartRequest } from "../runtime.ts";

export interface AcpAgentSpec {
  id: string;
  name: string;
  source: "registry" | "custom";
  registryId?: string;
  version?: string;
  dist?: "binary" | "npx" | "uvx";
  command: string;
  args: string[];
  env?: Record<string, string>;
  clientCaps?: { fs?: boolean; terminal?: boolean };
  enabled: boolean;
}

export interface AcpStatusInfo {
  latest?: string | null;
  outdated?: boolean;
  state?: string;
  error?: string | null;
}

interface ConfigValue {
  value?: string;
  name?: string;
  description?: string;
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
interface ModelEntry {
  modelId?: string;
  name?: string;
  _meta?: { supportsReasoningEffort?: boolean; reasoningEfforts?: { value?: string; id?: string; default?: boolean }[] };
}
interface ModelState {
  availableModels?: ModelEntry[];
  currentModelId?: string;
}
interface ModeState {
  availableModes?: { id?: string; name?: string; description?: string }[];
  currentModeId?: string;
}
export interface AcpSessionResult {
  sessionId?: string;
  models?: ModelState;
  modes?: ModeState;
  configOptions?: ConfigOption[];
  stopReason?: string;
}

export interface MappedModes {
  option: string | null;
  legacy: boolean;
  map: Partial<Record<Mode, string>>;
  current: Mode | null;
  list: Mode[];
}

interface Conv {
  acpId: string;
  digest: DriverDigest;
  busy: boolean;
  reply: string;
  segment: Step | null;
  calls: Map<string, Record<string, any>>;
  option?: string | null;
  effortOption?: string | null;
  modeMap?: MappedModes | null;
  replay: "fold" | "skip" | null;
  replayed?: string | null;
  sending?: boolean;
  denied?: boolean;
}

const isModelOpt = (o: ConfigOption) => o.category === "model" || o.id === "model";
const isEffortOpt = (o: ConfigOption) => o.category === "thought_level" || /^(thought_level|thinking|reasoning_effort|effort)$/.test(String(o.id || ""));
const isModeOpt = (o: ConfigOption) => o.category === "mode" || o.id === "mode";
const flatValues = (vs?: ConfigValue[]): ConfigValue[] =>
  (vs || []).flatMap((v) => (Array.isArray(v.options) ? flatValues(v.options) : [v])).filter((v) => typeof v.value === "string");


function classifyMode(id: string, name?: string): Mode | null {
  const s = `${id} ${name || ""}`.toLowerCase();
  const idLow = id.toLowerCase();
  if (["plan", "architect", "read-only", "readonly", "read_only"].includes(idLow)) return "plan";
  if (["full", "yolo", "bypass", "bypasspermissions", "bypass_permissions", "dontask", "dont_ask", "unrestricted"].includes(idLow)) return "full";
  if (["auto", "code", "edit", "build", "agent", "accept_edits", "acceptedits", "auto-edit", "auto_edit"].includes(idLow)) return "auto";
  if (["ask", "default", "normal", "safe", "manual", "chat"].includes(idLow)) return "ask";
  if (/\b(plan|read[-_ ]?only|architect)\b/.test(s)) return "plan";
  if (/\b(yolo|bypass|unrestricted|full[-_ ]?access|dont[-_ ]?ask|dangerously)\b/.test(s)) return "full";
  if (/\b(auto|accept[-_ ]?edits?|code|build|edit)\b/.test(s)) return "auto";
  if (/\b(ask|default|normal|manual|safe)\b/.test(s)) return "ask";
  return null;
}

export function acpModesOf(r: AcpSessionResult | null | undefined): MappedModes | null {
  const options = Array.isArray(r?.configOptions) ? r.configOptions : [];
  const opt = options.find(isModeOpt);
  if (opt) {
    const vals = flatValues(opt.options);
    const map: Partial<Record<Mode, string>> = {};
    let current: Mode | null = null;
    for (const v of vals) {
      const m = classifyMode(v.value, v.name);
      if (m && !map[m]) map[m] = v.value;
      if (v.value === opt.currentValue && m) current = m;
    }
    const list = (["ask", "auto", "plan", "full"] as Mode[]).filter((m) => !!map[m]);
    return list.length ? { option: opt.id || "mode", legacy: false, map, current, list } : null;
  }
  const legacy = r?.modes;
  if (Array.isArray(legacy?.availableModes) && legacy.availableModes.length) {
    const map: Partial<Record<Mode, string>> = {};
    let current: Mode | null = null;
    for (const entry of legacy.availableModes) {
      if (typeof entry?.id !== "string") continue;
      const m = classifyMode(entry.id, entry.name);
      if (m && !map[m]) map[m] = entry.id;
      if (entry.id === legacy.currentModeId && m) current = m;
    }
    const list = (["ask", "auto", "plan", "full"] as Mode[]).filter((m) => !!map[m]);
    return list.length ? { option: null, legacy: true, map, current, list } : null;
  }
  return null;
}

export function acpModelsOf(r: AcpSessionResult | null | undefined): (Models & { option: string | null; effortOption: string | null }) | null {
  const options = Array.isArray(r?.configOptions) ? r.configOptions : [];
  const m = options.find(isModelOpt);
  const e = options.find(isEffortOpt);
  const efforts = flatValues(e?.options).map((v) => v.value);
  const state = r?.models;
  const metaMap = new Map<string, ModelEntry>();
  for (const entry of state?.availableModels || []) if (typeof entry?.modelId === "string") metaMap.set(entry.modelId, entry);

  const attachEfforts = (id: string, name?: string) => {
    const meta = metaMap.get(id)?._meta;
    if (meta && Array.isArray(meta.reasoningEfforts)) {
      const levels = meta.reasoningEfforts.map((x) => x.value || x.id).filter(Boolean);
      const def = meta.reasoningEfforts.find((x) => x.default);
      return { id, name: name || id, efforts: levels, effort: def?.value || def?.id || null };
    }
    return { id, name: name || id };
  };

  if (m) {
    const list = flatValues(m.options).map((v) => attachEfforts(v.value, v.name));
    if (list.length) return { list, default: m.currentValue || list[0].id, ...(efforts.length ? { efforts, effort: e?.currentValue || null } : {}), option: m.id || "model", effortOption: e?.id || null };
  }
  const list = (state?.availableModels || []).filter((x) => typeof x?.modelId === "string").map((x) => attachEfforts(x.modelId, x.name));
  return list.length ? { list, default: state.currentModelId || list[0].id, ...(efforts.length ? { efforts, effort: e?.currentValue || null } : {}), option: null, effortOption: e?.id || null } : null;
}

export function acpCommandsOf(raw: unknown): SlashCommands {
  if (!Array.isArray(raw)) return { list: [], off: [] };
  const list: SlashCommand[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const name = String(c.name || "").replace(/^\//, "").trim();
    if (!name || /\s/.test(name)) continue;
    const input = c.input as Record<string, unknown> | undefined;
    const hint = typeof input?.hint === "string" ? input.hint : "";
    list.push({ name, hint, description: String(c.description || ""), takes: hint ? "opt" : "" });
  }
  return { list, off: [] };
}

export function acpBookTool(u: Record<string, any> | null | undefined): string | null {
  const name = String(u?.name || "");
  const direct = /^(?:mcp_+agentbook_(?:[0-9a-f]{8}_+)?|agentbook[.:/]+)(ab_[a-z_]+)$/.exec(name);
  if (direct) return direct[1];
  if (!byTitleOnly(u)) return null;
  const said = [u?.title, u?._meta && JSON.stringify(u._meta)].filter(Boolean).join(" ");
  return (/agentbook/i.test(said) && /(?:^|[^\w])(?:mcp_+agentbook_(?:[0-9a-f]{8}_+)?)?(ab_[a-z_]+)\b/.exec(String(u?.title || ""))?.[1]) || /(?:mcp_+agentbook_(?:[0-9a-f]{8}_+)?|agentbook[.:/]+)(ab_[a-z_]+)\b/.exec(said)?.[1] || null;
}

export function acpToolOf(u: Record<string, any>, fallbackName = "ACP tool") {
  const book = acpBookTool(u);
  if (book) return { name: `mcp__agentbook__${book}`, args: u.rawInput || {}, quiet: !seenTool(book, u.rawInput) };
  const diff = Array.isArray(u.content) ? u.content.find((x: any) => x?.type === "diff") : null;
  if (diff) return { name: "Edit", args: { file_path: diff.path, old_string: diff.oldText ?? "", new_string: diff.newText ?? "" }, quiet: false };
  const kind = u.kind || "other";
  const mapped: Record<string, string> = { execute: "Bash", read: "Read", edit: "Edit", delete: "Bash", move: "Bash", search: "Grep", fetch: "WebFetch" };
  const name = mapped[kind] || String(u.title || fallbackName);
  const raw = u.rawInput && typeof u.rawInput === "object" && Object.keys(u.rawInput).length ? u.rawInput : null;
  const args =
    kind === "execute" || kind === "delete" || kind === "move"
      ? { command: raw?.command ?? raw?.cmd ?? u.title ?? "" }
      : raw || { file_path: u.locations?.[0]?.path };
  return { name, args, quiet: false };
}

const outputOf = (u: Record<string, any>) =>
  (Array.isArray(u.content) ? u.content : [])
    .map((x: any) => (x?.type === "content" && x.content?.type === "text" ? x.content.text : typeof x?.text === "string" ? x.text : ""))
    .filter(Boolean)
    .join("\n");

export function threadIdFor(agentId: string, sessionId: string): string {
  const clean = sessionId.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "");
  if (clean && `${agentId}-${clean}`.length <= 80 && clean === sessionId) return `${agentId}-${clean}`;
  const hash = crypto.createHash("sha256").update(sessionId).digest("hex").slice(0, 16);
  return `${agentId}-${clean.slice(0, 24) || "s"}-${hash}`;
}

function insideFolder(target: string, folder: string | null | undefined): boolean {
  if (!folder) return false;
  try {
    const base = fs.realpathSync(folder);
    let check = target;
    const tail: string[] = [];
    while (!fs.existsSync(check)) {
      const up = path.dirname(check);
      if (up === check) break;
      tail.unshift(path.basename(check));
      check = up;
    }
    const resolved = path.join(fs.realpathSync(check), ...tail);
    return resolved === base || resolved.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  } catch {
    return false;
  }
}

// What Auto mode still asks before writing, inside the thread's folder too: files that run or steer something later
// (git's hooks and config, an agent's settings, its MCP servers), which a write could turn into a command nobody
// allowed.
const RUNS_LATER = /(?:^|\/)(?:\.git(?:\/|$)|\.claude\/|\.gemini\/|\.codex\/|\.vscode\/|\.mcp\.json$|\.envrc$)/;
function runsLater(target: string, folder: string | null | undefined): boolean {
  const rel = folder ? path.relative(folder, target) : target;
  return RUNS_LATER.test(rel.split(path.sep).join("/"));
}

function authHint(name: string, init: AcpInit | null | undefined, raw: string): string {
  const methods = (init?.authMethods || []).map((m) => m.name || m.id).filter(Boolean);
  const extra = methods.length ? ` Auth methods advertised: ${methods.join(", ")}.` : "";
  return `${raw} Configure ${name}'s API key/environment or sign in with it in a terminal, then retry.${extra}`;
}

const isAuthError = (s: string) => /authenticat|sign.?in|log.?in|credentials|api.?key|unauthori[sz]ed|not logged in/i.test(s);

function writeJsonAtomic(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export async function probeAcpSpec(spec: Pick<AcpAgentSpec, "name" | "command" | "args" | "env" | "clientCaps">, timeoutMs = 15e3): Promise<{ ok: boolean; version?: string | null; init?: AcpInit; error?: string }> {
  const cmd = path.isAbsolute(spec.command) ? (fs.existsSync(spec.command) ? spec.command : null) : onPath(spec.command);
  if (!cmd) return { ok: false, error: `${spec.name} command not found: ${spec.command}` };
  const probe = createAcp({
    name: spec.name,
    prefix: "acp-probe",
    command: () => cmd,
    args: spec.args || [],
    env: { ...process.env, ...(spec.env || {}) },
    missing: `${spec.name} command not found: ${spec.command}`,
    // Advertised as a session would have them, so it answers initialize as it will then; but a probe has no thread
    // to ask, so it reads, writes and runs nothing.
    clientCaps: spec.clientCaps ?? { fs: true, terminal: true },
    onReadFile: () => {
      throw Object.assign(new Error("Not during a probe."), { code: -32000 });
    },
    onWriteFile: () => {
      throw Object.assign(new Error("Not during a probe."), { code: -32000 });
    },
    onTerminalCreate: () => ({ allow: false, reason: "Not during a probe." }),
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const a = await Promise.race([
      probe.start(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${spec.name} did not answer initialize within ${Math.round(timeoutMs / 1000)}s.`)), timeoutMs);
      }),
    ]);
    return { ok: true, version: a.init?.agentInfo?.version || null, init: a.init };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    if (timer) clearTimeout(timer);
    await probe.reset().catch(() => {});
  }
}

export function createAcpRuntime(
  getSpec: () => AcpAgentSpec | null,
  opts: { home?: string; status?: () => AcpStatusInfo | null } = {},
): Runtime {
  const initial = getSpec();
  if (!initial) throw new Error("createAcpRuntime requires an initial AcpAgentSpec");
  const AGENT = initial.id;
  const home = () => opts.home || CLI_HOME;
  const dataDir = () => path.join(home(), "acp-digests", AGENT);
  const sessionsFile = () => path.join(dataDir(), "sessions.json");
  const metaFile = () => path.join(dataDir(), "meta.json");
  const digestFile = (threadId: string) => path.join(dataDir(), `${threadId}.json`);
  const askPrefix = `acp-${crypto.createHash("sha256").update(AGENT).digest("hex").slice(0, 6)}`;

  let ctx: RuntimeContext | null = null;
  let lastError: string | null = null;
  let lastInit: AcpInit | null = null;
  let version: string | null = initial.version || null;
  let models: Models | null = null;
  let modes: Mode[] | null = null;
  let commands: SlashCommands | null = null;
  let disposed = false;

  // Maps agentbook threadId <-> harness native ACP sessionId.
  const toAcp = new Map<string, string>();
  const fromAcp = new Map<string, string>();
  const posts = new Map<string, Conv>();
  // Pending client-capability permission asks (fs/write_text_file, terminal/create).
  const capAsks = new Map<string, (allow: boolean) => void>();
  let capSeq = 1;

  try {
    const saved = JSON.parse(fs.readFileSync(sessionsFile(), "utf8"));
    if (saved && typeof saved === "object") {
      for (const [tid, sid] of Object.entries(saved)) {
        if (typeof sid === "string") {
          toAcp.set(tid, sid);
          fromAcp.set(sid, tid);
        }
      }
    }
  } catch {}
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile(), "utf8"));
    if (Array.isArray(meta?.models?.list)) models = meta.models;
    if (Array.isArray(meta?.modes)) modes = meta.modes;
    if (Array.isArray(meta?.commands?.list)) commands = meta.commands;
    if (typeof meta?.version === "string" && !version) version = meta.version;
  } catch {}

  const spec = () => getSpec() || initial;
  const nameOf = () => spec().name || AGENT;
  const post = (id: string) => ctx?.state.sessions[id];
  const resolveCmd = () => {
    const c = spec().command;
    if (!c) return null;
    if (path.isAbsolute(c)) return fs.existsSync(c) ? c : null;
    return onPath(c);
  };
  const missingMsg = () => `${nameOf()} isn't installed or its command wasn't found (${spec().command}).`;
  const saveSessions = () => {
    try {
      writeJsonAtomic(sessionsFile(), Object.fromEntries(toAcp));
    } catch (e) {
      ctx?.log(`acp(${AGENT}): couldn't save session map: ${(e as Error).message}`);
    }
  };
  const saveMeta = () => {
    try {
      writeJsonAtomic(metaFile(), { version, models, modes, commands });
    } catch {}
  };
  const saveDigest = (id: string) => {
    const c = posts.get(id);
    if (!c) return;
    try {
      const { byId: _, asked: __, ...plain } = c.digest;
      writeJsonAtomic(digestFile(id), { ...plain, steps: plain.steps.slice(-KEEP) });
    } catch (e) {
      ctx?.log(`acp(${AGENT}): couldn't save digest for ${id}: ${(e as Error).message}`);
    }
  };
  const loadDigest = (id: string): DriverDigest | null => {
    try {
      const saved = JSON.parse(fs.readFileSync(digestFile(id), "utf8"));
      if (!saved || !Array.isArray(saved.steps)) return null;
      const d = blank();
      Object.assign(d, saved);
      d.byId = new Map(d.steps.map((s) => [s.id, s]));
      d.asked = new Map();
      return d;
    } catch {
      return null;
    }
  };

  const conv = (id: string, acpId?: string): Conv => {
    let c = posts.get(id);
    if (!c) {
      const native = acpId || toAcp.get(id) || id;
      c = { acpId: native, digest: loadDigest(id) || blank(), busy: false, reply: "", segment: null, calls: new Map(), replay: null };
      posts.set(id, c);
      if (acpId) {
        toAcp.set(id, acpId);
        fromAcp.set(acpId, id);
      }
    } else if (acpId && c.acpId !== acpId) {
      c.acpId = acpId;
      toAcp.set(id, acpId);
      fromAcp.set(acpId, id);
    }
    return c;
  };
  const threadForAcp = (acpId: string | undefined): string | null => {
    if (!acpId) return null;
    const mapped = fromAcp.get(acpId);
    if (mapped && post(mapped)) return mapped;
    return post(acpId) ? acpId : null;
  };
  const changed = (id: string, save = false) => ctx?.emit({ e: "changed", thread: id, ...(save ? { save } : {}) });
  const failed = (id: string, why: string) => ctx?.emit({ e: "failed", thread: id, why });
  const say = (id: string, text: string) => ctx?.emit({ e: "message", thread: id, from: "agent", via: "dash", text });

  function askClientPermission(id: string, info: { tool_name: string; detail: string; preview: string }): Promise<boolean> {
    return new Promise((resolve) => {
      const key = `${askPrefix}-cap-${capSeq++}`;
      capAsks.set(key, resolve);
      ctx?.emit({ e: "ask", thread: id, kind: "permission", request_id: key, title: "Allow this?", ...info });
    });
  }

  function noteSessionMeta(id: string | null, r: AcpSessionResult | null | undefined) {
    let dirty = false;
    const m = acpModelsOf(r);
    if (m) {
      const { option, effortOption, ...list } = m;
      if (id) {
        const c = conv(id);
        c.option = option;
        c.effortOption = effortOption;
        if (list.default) c.digest.model = list.default;
      }
      if (JSON.stringify(list) !== JSON.stringify(models)) {
        models = list;
        dirty = true;
      }
    }
    const md = acpModesOf(r);
    if (md) {
      if (id) conv(id).modeMap = md;
      if (JSON.stringify(md.list) !== JSON.stringify(modes)) {
        modes = md.list;
        dirty = true;
      }
    }
    if (dirty) {
      saveMeta();
      ctx?.emit({ e: "changed" });
    }
  }

  function onUpdate({ sessionId, update: u }: { sessionId?: string; update?: Record<string, any> }) {
    const id = threadForAcp(sessionId);
    if (!id || !u) return;
    const c = conv(id);
    if (c.replay === "skip") return;
    const replaying = c.replay === "fold";
    const d = c.digest;
    const at = new Date().toISOString();
    const kind = u.sessionUpdate;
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
          addSay(d, { id: `acp-${d.turn}-${d.steps.length}`, at, text });
          c.segment = d.steps.at(-1);
        }
        break;
      }
      case "tool_call": {
        c.segment = null;
        c.replayed = "tool";
        if (!replaying) c.reply = "";
        c.calls.set(u.toolCallId, { ...u, at });
        const t = acpToolOf(u, `${nameOf()} tool`);
        if (t.quiet) return void quietTool(d, u.toolCallId, t.name);
        addTool(d, { id: u.toolCallId, at, name: t.name, args: t.args, cwd: post(id)?.cwd });
        if (u.status === "completed" || u.status === "failed") {
          toolDone(d, u.toolCallId, { at, output: outputOf(u), error: u.status === "failed" ? outputOf(u) || "Failed" : null });
        }
        break;
      }
      case "tool_call_update": {
        const merged = { ...c.calls.get(u.toolCallId), ...u };
        c.calls.set(u.toolCallId, merged);
        if (u.status !== "completed" && u.status !== "failed") return;
        toolDone(d, u.toolCallId, { at, output: outputOf(merged), error: u.status === "failed" ? outputOf(merged) || "Failed" : null });
        break;
      }
      case "plan":
        d.plan = (u.entries || []).map((e: any) => ({ text: e.content, now: e.content, status: e.status }));
        break;
      case "usage_update":
        if (Number.isFinite(u.used)) d.context = u.used;
        break;
      case "current_model_update":
        if (u.currentModelId) d.model = u.currentModelId;
        break;
      case "current_mode_update": {
        const mapped = c.modeMap ? (Object.entries(c.modeMap.map).find(([, v]) => v === u.currentModeId)?.[0] as Mode | undefined) : undefined;
        if (mapped) ctx?.emit({ e: "fact", op: { t: "session.mode", post: id, pick: null, mode: mapped } });
        break;
      }
      case "config_option_update":
        noteSessionMeta(id, { configOptions: u.configOptions });
        break;
      case "available_commands_update": {
        const parsed = acpCommandsOf(u.availableCommands);
        if (JSON.stringify(parsed) !== JSON.stringify(commands)) {
          commands = parsed;
          saveMeta();
        }
        break;
      }
      case "session_info_update":
        if (u.title) {
          d.ai_title = short(u.title, 120);
          if (!replaying) {
            saveDigest(id);
            changed(id, true);
          }
          return;
        }
        break;
      default:
        return;
    }
    if (!replaying) changed(id);
  }

  const errorText = (raw: string) => {
    const text = String(raw || `${nameOf()} refused`).replace(/^(Internal error|Invalid params): /, "");
    return isAuthError(text) ? authHint(nameOf(), lastInit, text) : text;
  };

  const clientCaps = () => ({ fs: spec().clientCaps?.fs !== false, terminal: spec().clientCaps?.terminal !== false });

  const acp = createAcp({
    name: nameOf(),
    prefix: askPrefix,
    command: resolveCmd,
    args: () => spec().args || [],
    env: () => ({ ...process.env, ...(spec().env || {}) }),
    missing: missingMsg(),
    clientCaps: clientCaps(),
    sessionCwd: (sid) => {
      const id = threadForAcp(sid);
      return id ? post(id)?.cwd : null;
    },
    onReadFile: (p) => {
      const id = threadForAcp(p.sessionId);
      return readTextFile(p, id ? post(id)?.cwd : null);
    },
    onWriteFile: async (p: AcpWriteFileParams) => {
      const id = threadForAcp(p.sessionId);
      const s = id ? post(id) : null;
      // One that's no thread's has nobody to ask, so it isn't written.
      if (!id || !s) throw Object.assign(new Error("No thread of agentbook's has this session, so nobody can allow this write."), { code: -32000 });
      const target = resolveAcpPath(p.path, s.cwd);
      const mode = s.mode || "auto";
      if (mode === "plan") throw Object.assign(new Error("This thread is in Plan mode (read-only)."), { code: -32000 });
      const before = fs.existsSync(target) && fs.statSync(target).isFile() ? fs.readFileSync(target, "utf8") : "";
      const needsAsk = mode === "ask" || (mode === "auto" && (!insideFolder(target, s.cwd) || runsLater(target, s.cwd)));
      if (needsAsk) {
        const preview = `${target}\n\nBefore:\n${before.slice(0, 3500)}\n\nAfter:\n${String(p.content ?? "").slice(0, 3500)}`;
        const ok = await askClientPermission(id, { tool_name: "Edit", detail: `Write ${path.basename(target)}`, preview: preview.slice(0, 8000) });
        if (!ok) throw Object.assign(new Error("File write denied by user."), { code: -32000 });
      }
      writeTextFile({ ...p, path: target }, s.cwd);
      const c = conv(id);
      const at = new Date().toISOString();
      const stepId = `fs-write-${c.digest.turn}-${c.digest.steps.length}`;
      addTool(c.digest, { id: stepId, at, name: "Edit", args: { file_path: target, old_string: before, new_string: String(p.content ?? "") }, cwd: s.cwd });
      toolDone(c.digest, stepId, { at, output: `Wrote ${target}` });
      changed(id);
      return {};
    },
    onTerminalCreate: async (p: AcpTerminalCreateParams) => {
      const id = threadForAcp(p.sessionId);
      const s = id ? post(id) : null;
      if (!id || !s) return { allow: false, reason: "No thread of agentbook's has this session, so nobody can allow this command." };
      const mode = s.mode || "auto";
      if (mode === "plan") return { allow: false, reason: "This thread is in Plan mode (read-only)." };
      const cwd = p.cwd || s.cwd || undefined;
      if (mode !== "full") {
        const cmdLine = Array.isArray(p.args) && p.args.length ? `${p.command} ${p.args.join(" ")}` : p.command;
        const ok = await askClientPermission(id, { tool_name: "Terminal", detail: `Run ${short(cmdLine, 120)}`, preview: cmdLine.slice(0, 8000) });
        if (!ok) return { allow: false, reason: "Terminal command denied by user." };
      }
      return { allow: true, cwd };
    },
    errorText,
    onUpdate,
    onReady(a) {
      lastError = null;
      lastInit = a.init;
      if (a.init?.agentInfo?.version && !spec().version) {
        version = a.init.agentInfo.version;
        saveMeta();
      }
      ctx?.emit({ e: "agent", agent: AGENT, name: nameOf(), kind: "acp", ...(version ? { version } : {}) });
    },
    onPermission(p, key) {
      const id = threadForAcp(p.sessionId);
      if (!id || !post(id)) return null;
      const u = { ...conv(id).calls.get(String(p.toolCall?.toolCallId)), ...p.toolCall };
      if (acpBookTool(u)) return acp.answer({ type: "permission", request_id: key, behavior: "allow" });
      const t = acpToolOf(u, `${nameOf()} tool`);
      const diff = Array.isArray(u.content) ? u.content.find((x: any) => x?.type === "diff") : null;
      const preview = diff
        ? `${diff.path}\n\nBefore:\n${String(diff.oldText ?? "").slice(0, 3500)}\n\nAfter:\n${String(diff.newText ?? "").slice(0, 3500)}`
        : String(t.args.command || t.args.file_path || t.args.path || t.args.url || u.title || "");
      ctx?.emit({ e: "ask", thread: id, kind: "permission", request_id: key, title: "Allow this?", tool_name: u.kind === "execute" ? "Terminal" : t.name, detail: String(u.title || `${nameOf()} wants to go ahead with this.`), preview: preview.slice(0, 8000) });
      return id;
    },
    onExit(why) {
      lastError = why;
      dropAsks();
      for (const resolve of capAsks.values()) resolve(false);
      capAsks.clear();
    },
  });

  async function startAcp(): Promise<AcpServer> {
    if (disposed || spec().enabled === false) throw new Error(`${nameOf()} is disabled on this machine.`);
    try {
      return await acp.start();
    } catch (e) {
      lastError = (e as Error).message;
      throw e;
    }
  }

  // `only`: in `mode`, or an error, never in another that does more without asking. With no modes at all, what an agent
  // has agentbook do is asked about.
  async function applyMode(a: AcpServer, id: string, mode?: Mode | null, only = false) {
    const c = conv(id);
    const md = c.modeMap;
    if (only && mode && !(md ? md.map[mode] : mode === "ask")) throw new Error(`${nameOf()} has no ${MODE_NAMES[mode]} mode.`);
    if (!md) return;
    const want: Mode = mode && md.map[mode] ? mode : md.map.auto ? "auto" : md.list[0];
    const targetVal = want ? md.map[want] : null;
    if (!targetVal || md.current === want) return;
    try {
      if (md.legacy) await a.rpc.call("session/set_mode", { sessionId: c.acpId, modeId: targetVal });
      else if (md.option) noteSessionMeta(id, await a.rpc.call<AcpSessionResult>("session/set_config_option", { sessionId: c.acpId, configId: md.option, value: targetVal }));
      md.current = want;
    } catch (e) {
      if (only) throw new Error(`${nameOf()} couldn't start in ${MODE_NAMES[want]} mode: ${(e as Error).message}`);
      say(id, `agentbook couldn't put ${nameOf()} in ${MODE_NAMES[want] || want} mode: ${(e as Error).message}`);
    }
  }

  async function applyModel(a: AcpServer, id: string, model?: string | null) {
    const chosen = model || post(id)?.model_pick;
    if (!chosen) return;
    const c = conv(id);
    try {
      if (c.option) noteSessionMeta(id, await a.rpc.call<AcpSessionResult>("session/set_config_option", { sessionId: c.acpId, configId: c.option, value: chosen }));
      else await a.rpc.call("session/set_model", { sessionId: c.acpId, modelId: chosen });
      c.digest.model = chosen;
      saveDigest(id);
      changed(id, true);
    } catch (e) {
      say(id, `agentbook couldn't switch this thread to ${chosen}: ${(e as Error).message}`);
    }
    if (post(id)?.model_pick) ctx?.emit({ e: "fact", op: { t: "session.model", post: id, model: null } });
  }

  async function applyEffort(a: AcpServer, id: string, effort?: string | null) {
    const chosen = effort || post(id)?.effort_pick;
    if (!chosen) return;
    const c = conv(id);
    if (!c.effortOption) {
      if (post(id)?.effort_pick) ctx?.emit({ e: "fact", op: { t: "session.effort", post: id, pick: null } });
      return;
    }
    try {
      noteSessionMeta(id, await a.rpc.call<AcpSessionResult>("session/set_config_option", { sessionId: c.acpId, configId: c.effortOption, value: chosen }));
      ctx?.emit({ e: "fact", op: { t: "session.effort", post: id, pick: null, effort: chosen } });
    } catch (e) {
      say(id, `agentbook couldn't set this thread's effort to ${chosen}: ${(e as Error).message}`);
      if (post(id)?.effort_pick) ctx?.emit({ e: "fact", op: { t: "session.effort", post: id, pick: null } });
    }
  }

  async function ready(id: string): Promise<AcpServer> {
    const a = await startAcp();
    const c = conv(id);
    if (a.open.has(c.acpId)) return a;
    const method = a.caps.loadSession ? "session/load" : a.caps.sessionCapabilities?.resume ? "session/resume" : null;
    if (!method) throw new Error(`${nameOf()} does not support reloading sessions across restarts (no session/load or session/resume). Start a new thread to continue.`);
    const cwd = startFolder(post(id)?.cwd);
    const beforeModel = c.digest.model;
    c.replay = c.digest.steps.length ? "skip" : "fold";
    c.replayed = null;
    c.segment = null;
    try {
      const r = await a.rpc.call<AcpSessionResult>(method, { sessionId: c.acpId, cwd, mcpServers: acp.equip(ctx!, a, `acp:${id}`, cwd) });
      // The mode it's in now is only known where the agent says.
      if (c.modeMap) c.modeMap = { ...c.modeMap, current: null };
      noteSessionMeta(id, r);
      // A pipeline's step goes on in its own mode or not at all.
      await applyMode(a, id, post(id)?.mode, inRun(ctx!.state, post(id)));
      a.open.add(c.acpId);
      const wanted = post(id)?.model_pick || beforeModel || post(id)?.model;
      if (wanted && wanted !== c.digest.model) await applyModel(a, id, wanted);
    } finally {
      c.replay = null;
      c.segment = null;
      saveDigest(id);
      changed(id);
    }
    return a;
  }

  function turn(a: AcpServer, id: string, text: string, then?: string) {
    const c = conv(id);
    c.busy = true;
    c.reply = "";
    c.segment = null;
    c.denied = false;
    c.digest.turn++;
    ctx?.emit({ e: "turn.start", thread: id });
    const began = Date.now();
    const prompt = [{ type: "text", text }, ...(then ? [{ type: "text", text: then }] : [])];
    a.rpc
      .call<AcpSessionResult>("session/prompt", { sessionId: c.acpId, prompt }, 0)
      .then((r) => {
        lastError = null;
        if (c.reply.trim()) say(id, c.reply);
        if (r?.stopReason === "cancelled" && c.denied) say(id, `${nameOf()} stopped because its request was denied. Tell it what to do instead.`);
        else if (!c.reply.trim() && r?.stopReason && !["end_turn", "cancelled"].includes(r.stopReason)) failed(id, `${r.stopReason.replace(/_/g, " ")}.`);
      })
      .catch((e) => {
        lastError = (e as Error).message;
        failed(id, (e as Error).message);
      })
      .then(() => {
        c.digest.worked += Date.now() - began;
        c.busy = false;
        c.segment = null;
        saveDigest(id);
        changed(id, true);
        ctx?.emit({ e: "turn.end", thread: id });
      });
  }

  async function start({ cwd, prompt, shown = prompt, lid, model, effort, mode }: StartRequest) {
    startFolder(cwd);
    const context = await ctx!.context({ launch: lid, cwd, background: true });
    try {
      const a = await startAcp();
      const r = await a.rpc.call<AcpSessionResult>("session/new", { cwd, mcpServers: acp.equip(ctx!, a, `launch:${lid}`, cwd) });
      const acpId = r?.sessionId;
      if (!acpId || typeof acpId !== "string") throw new Error(`${nameOf()} didn't return a valid session id.`);
      const id = threadIdFor(AGENT, acpId);
      const c = conv(id, acpId);
      a.open.add(acpId);
      noteSessionMeta(id, r);
      if (!c.modeMap && modes?.length !== 0) {
        modes = [];
        saveMeta();
        ctx!.emit({ e: "changed" });
      }
      // Before there's a thread, which would go on in another.
      await applyMode(a, id, mode, true);
      saveSessions();
      ctx!.emit({ e: "thread", thread: id, proc: `acp:${id}`, agent: AGENT, agent_name: nameOf(), cwd, launch: lid, started: new Date().toISOString(), prompt: short(shown, 2000) });
      ctx!.emit({ e: "message", thread: id, from: "human", via: "dash", text: shown, resume: lid });
      if (model && model !== c.digest.model) await applyModel(a, id, model);
      if (effort) await applyEffort(a, id, effort);
      await applyMode(a, id, mode, true);
      saveDigest(id);
      changed(id, true);
      turn(a, id, prompt, context);
      return { id };
    } catch (e) {
      lastError = (e as Error).message;
      throw e;
    }
  }

  function dropAsks() {
    for (const q of ctx?.state.questions || []) {
      if (!q.answered && q.request_id?.startsWith(`${askPrefix}-`) && post(q.post)?.agent === AGENT) {
        ctx?.emit({ e: "fact", op: { t: "question.answer", qid: q.id, value: null, by: "gone" } });
      }
    }
  }

  const flush = () => {
    for (const s of Object.values(ctx?.state.sessions || {})) {
      if (s.agent === AGENT && ctx!.pending(s.id).length && !conv(s.id).busy) ctx!.deliver(s.id);
    }
  };

  async function pickUp(id: string) {
    try {
      const a = await ready(id);
      turn(a, id, CARRY_ON);
      ctx?.log(`acp(${AGENT}): picked up ${post(id)?.label || id} after restart`);
    } catch (e) {
      ctx?.emit({ e: "turn.end", thread: id, text: `${nameOf()} stopped when agentbook restarted, and couldn't resume (${(e as Error).message}).` });
    }
  }

  const argsKey = (a: Record<string, unknown> | null | undefined) => {
    const { toolSummary: _, ...rest } = a && typeof a === "object" ? a : {};
    return canon(rest);
  };

  function caller(targetId: string, name: string, args: Record<string, unknown>): string | null {
    const want = argsKey(args);
    const findOpen = (c: Conv | undefined, exact: boolean) => {
      if (!c) return null;
      for (const u of c.calls.values()) {
        if (u.taken || u.status === "completed" || u.status === "failed") continue;
        if (acpBookTool(u) !== name) continue;
        if (!exact || argsKey(u.rawInput) === want) return u;
      }
      return null;
    };
    const tc = posts.get(targetId);
    const own = findOpen(tc, true);
    if (own) {
      own.taken = true;
      return null;
    }
    if (tc?.busy && findOpen(tc, false)) return null;
    for (const [id, c] of posts) {
      if (id === targetId || (!c.busy && !post(id)?.busy)) continue;
      const hit = findOpen(c, true);
      if (hit) {
        hit.taken = true;
        return id;
      }
    }
    return null;
  }

  return {
    id: "acp",
    caller,
    info: RUNTIMES.acp,
    voice: nameOf(),
    echoes: "text",
    owns: (id) => id === AGENT && ctx?.state.agents[id]?.kind === "acp",
    connect(c) {
      ctx = c;
      if (disposed || spec().enabled === false) return;
      dropAsks();
      ctx.emit({ e: "agent", agent: AGENT, name: nameOf(), kind: "acp", ...(version ? { version } : {}) });
      for (const s of Object.values(ctx.state.sessions)) {
        if (s.agent !== AGENT) continue;
        conv(s.id);
        if (s.busy && s.state !== "done" && !s.asleep) void pickUp(s.id);
      }
      flush();
    },
    online: flush,
    health: () => ({ enabled: !disposed && spec().enabled !== false, installed: !!resolveCmd(), connected: !!acp.current(), error: lastError }),
    providerChanged: async () => {
      await acp.reset();
      lastError = null;
    },
    dispose: async () => {
      disposed = true;
      for (const resolve of capAsks.values()) resolve(false);
      capAsks.clear();
      await acp.reset();
    },
    start,
    holds: (id) => conv(id).busy,
    async send(id, text, _files, sendOpts) {
      const c = conv(id);
      c.sending = true;
      try {
        const a = await ready(id);
        if (post(id)?.mode_pick) {
          await applyMode(a, id, post(id)?.mode_pick);
          ctx?.emit({ e: "fact", op: { t: "session.mode", post: id, pick: null, mode: post(id)?.mode_pick } });
        }
        await applyModel(a, id);
        await applyEffort(a, id);
        turn(a, id, sendOpts?.command && !text.startsWith("/") ? `/${sendOpts.command} ${text}`.trim() : text);
      } finally {
        c.sending = false;
      }
    },
    answer(id, e) {
      if (e.type === "permission") {
        const cap = capAsks.get(e.request_id);
        if (cap) {
          capAsks.delete(e.request_id);
          if (e.behavior !== "allow") conv(id).denied = true;
          cap(e.behavior === "allow");
          return true;
        }
        if (e.behavior !== "allow") conv(id).denied = true;
      }
      return acp.answer(e);
    },
    async interrupt(id) {
      const c = conv(id);
      if (!c.busy) throw new Error(`${nameOf()} isn't working on this thread.`);
      acp.cancel(c.acpId);
    },
    async read(id) {
      return conv(id).digest;
    },
    live: (s) => liveOf(posts.get(s.id)?.digest),
    summary: (s) => summaryOf(posts.get(s.id)?.digest, s),
    // Its MCP servers: agentbook's, which it's handed. Any its own settings add, ACP doesn't say.
    mcps: (id) => (ctx ? handedMcps(ctx, id) : null),
    working: (id) => !!posts.get(id)?.busy,
    blocked: () => (disposed || spec().enabled === false ? `${nameOf()} is disabled on this machine.` : !resolveCmd() ? missingMsg() : null),
    resumeCommand: () => null,
    models: { list: () => models },
    modes: () => modes,
    commands: { list: async () => commands || { list: [], off: [] } },
    switches: {
      refuse: (_s, what) => (what === "mode" && (!modes || !modes.length) ? `${nameOf()} doesn't expose switchable modes over ACP.` : null),
      mode: async (s, mode) => {
        const c = conv(s.id);
        if (c.busy || c.sending) return "next";
        const a = await ready(s.id);
        if (!c.modeMap?.map[mode]) throw new Error(`${nameOf()} doesn't offer ${MODE_NAMES[mode]} mode.`);
        await applyMode(a, s.id, mode);
      },
    },
    acpInfo: () => {
      const s = spec();
      const st = opts.status?.();
      return {
        source: s.source,
        ...(s.registryId ? { registryId: s.registryId } : {}),
        envKeys: Object.keys(s.env || {}).sort(),
        ...(st?.latest !== undefined ? { latest: st.latest } : {}),
        ...(st?.outdated !== undefined ? { outdated: st.outdated } : {}),
        ...(st?.state ? { state: st.state } : {}),
        ...(st?.error !== undefined ? { error: st.error } : {}),
        ...(modes ? {} : { fresh: true }),
      };
    },
  };
}
