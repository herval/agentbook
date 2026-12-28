// Claude Code's transcripts keep a call and its result, but not whether the tool has a screen. So the
// machine asks Claude Code itself, in the background, about a server it hasn't asked about lately, and
// marks the calls whose tool has one, as Codex's are: a call to any other tool shows nothing.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { APP_CALL_BYTES, type McpAppCall, type McpAppView } from "../../../shared/mcp-apps.ts";
import { mcpKey, mcpTool } from "../../../shared/mcps.ts";
import { CLI_HOME } from "../../../shared/store.ts";
import type { Session } from "../../../shared/types.ts";
import { currentAgentConfig } from "../../agent-context.ts";
import { isTrusted } from "../../claude-trust.ts";
import { AppError, appResource, appVisible, isObject, MAX_RESULT, object, size, toolResult, validUri, type Obj } from "../../../shared/mcp-app-resource.ts";
import type { ClaudeHost } from "./host.ts";
import { startClaudeMcp } from "./mcp-control.ts";

type App = { name: string; source: string; tool: string; uri: string };
type Client = ReturnType<typeof startClaudeMcp>;
type Connection = { client: Client | null; canCall: boolean; busy: boolean; timer?: NodeJS.Timeout };
// What Claude Code said of a server: its tools with a screen, by their spelling in the transcript, and
// how long that holds.
type Seen = { at: number; again: number; name: string; apps: Record<string, string> };

const HOUR = 3600e3;
const DAY = 24 * HOUR;
// How soon a folder is looked at again for whether it's trusted, or kept out.
const AGAIN_MS = Number(process.env.AGENTBOOK_APPS_AGAIN_MS || 60e3);
const sources = new Set(["user", "project", "local", "plugin", "managed", "enterprise", "claudeai"]);
// Claude Code's own server for Chrome, which it never lists and which has no screens.
const BUILT_IN = "claude-in-chrome";
// mcp_status reports the MCP name. Claude's transcript and control requests use a different
// spelling, preserving every underscore in the tool part (unlike mcpKey for a server).
const toolKey = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, "_");
const toolName = (name: unknown): name is string => typeof name === "string" && /^[a-zA-Z0-9_.\/-]{1,200}$/.test(name);

function serverOf(rows: Obj[], key: string) {
  const matches = rows.filter((r) => mcpKey(r.name) === key);
  if (matches.length !== 1 || matches[0].status !== "connected") return;
  const { name, source, tools } = matches[0];
  if (typeof name !== "string" || !name || name.length > 200 || typeof source !== "string" || !sources.has(source) || !Array.isArray(tools)) return;
  const entries = new Map<string, Obj | null>();
  for (const t of tools.map(object)) {
    if (typeof t.name !== "string") continue;
    const k = toolKey(t.name);
    entries.set(k, entries.has(k) ? null : t); // Ambiguous spellings cannot be routed safely.
  }
  return { name, source, tools: entries };
}

function screenOf(t: Obj | null | undefined) {
  if (!t || !toolName(t.name)) return null;
  const meta = object(t._meta);
  const uri = object(meta.ui).resourceUri ?? meta["ui/resourceUri"];
  return validUri(uri) ? { tool: t.name, uri } : null;
}

function lookup(rows: Obj[], call: string) {
  const ref = mcpTool(call);
  const server = ref && serverOf(rows, ref.key);
  const original = server?.tools.get(ref.tool);
  const screen = screenOf(original);
  if (!screen) return;
  const { name, source } = server;
  const allowed: string[] = [];
  for (const t of server.tools.values()) if (t && toolName(t.name) && appVisible(object(object(t._meta).ui))) allowed.push(t.name);
  const app: App = { name, source, ...screen };
  return { app, allowed, inputSchema: original.inputSchema || { type: "object" } };
}

// The servers, once those asked about (every one, without `keys`) have connected or failed to. Those of
// claude.ai join the list a moment after the rest, so one that isn't there yet gets a few seconds.
async function settled(client: Client, want: Set<string>, all = false) {
  const from = Date.now();
  while (true) {
    const rows = await client.servers();
    const waited = Date.now() - from;
    const pending = rows.some((r) => r.status === "pending" && (all || want.has(mcpKey(r.name))));
    const missing = [...want].some((key) => !rows.some((r) => mcpKey(r.name) === key));
    if (waited > 10e3 || (!pending && (!missing || waited > 4e3))) return rows;
    await delay(300);
  }
}

export function claudeApps(h: Pick<ClaudeHost, "transcripts" | "resumeDir" | "pathRefusal" | "work" | "log">) {
  const profile = currentAgentConfig()?.id;
  const FILE = path.join(CLI_HOME, `mcp-apps${profile ? `-${encodeURIComponent(profile)}` : ""}.json`);
  // By the folder a server is set up for, "" for one that's in every folder, then by the server's key.
  let seen: Record<string, Record<string, Seen>> = {};
  try {
    seen = object(JSON.parse(fs.readFileSync(FILE, "utf8"))) as typeof seen;
  } catch {}
  const live = new Map<string, Connection>(); // by folder, for the apps someone opened
  const opened = new Map<string, App>(); // the app each call's view came from
  const waiting = new Map<string, Map<string, Session>>(); // folder -> the threads waiting to hear about their calls
  const held = new Map<string, number>(); // a folder Claude Code couldn't be asked in -> when to try again
  let looking: Client | true | null = null;

  // Where Claude Code is asked: the thread's folder or, for a worktree nobody trusted by itself, the checkout
  // it's a worktree of, when that's trusted.
  function place(s: Session) {
    try {
      return [h.resumeDir(s), s.root].find((d) => d && fs.existsSync(d) && isTrusted(d)) || null;
    } catch {
      return null; // Claude Code's settings can't be read now
    }
  }
  // The same, as of a moment ago: a thread at work is read several times a second.
  const places = new Map<string, { dir: string | null; until: number }>();
  function placeNow(s: Session) {
    const key = JSON.stringify([h.resumeDir(s), s.root]);
    if (!(places.get(key)?.until > Date.now())) places.set(key, { dir: place(s), until: Date.now() + AGAIN_MS });
    return places.get(key).dir;
  }

  async function folder(s: Session) {
    const dir = s.cloud || s.off || !s.session_id ? null : place(s);
    if (!dir) throw new AppError("Open the folder in Claude Code and accept the trust prompt first.");
    // A folder the machine keeps out stays out, even one trusted in Claude Code before that.
    for (const d of new Set([h.resumeDir(s), dir])) if (await h.pathRefusal(d, s.id)) throw new AppError("The machine blocks access to the thread's folder.", 403);
    return fs.realpathSync(dir);
  }

  /* ---------- which calls have a screen ---------- */

  const known = (dir: string, key: string) => seen[dir]?.[key] || seen[""]?.[key];
  const keysOf = (s: Session) => h.transcripts.mcpCalls(s).map((st) => mcpTool(st.tool).key).filter((key) => key !== BUILT_IN);

  // Marks a thread's calls, from what's known, and asks about the servers that aren't.
  function mark(s: Session) {
    const calls = s.cloud || s.off ? [] : h.transcripts.mcpCalls(s);
    const dir = calls.length ? placeNow(s) : null;
    if (!dir) return;
    let ask = false;
    for (const st of calls) {
      const { key, tool } = mcpTool(st.tool);
      if (key === BUILT_IN) continue;
      const k = known(dir, key);
      // One that answered is asked again only for a call made since; one that didn't, for any.
      if (!k || (Date.now() - k.at > k.again && (k.again === HOUR || Date.parse(st.done) > k.at))) ask = true;
      if (k?.apps[tool] && !st.mcpApp) st.mcpApp = { server: k.name, title: k.name, tool: k.apps[tool] };
    }
    if (!ask || Date.now() < (held.get(dir) || 0)) return;
    if (waiting.has(dir)) return void waiting.get(dir).set(s.id, s);
    waiting.set(dir, new Map([[s.id, s]]));
    void look();
  }

  // One folder at a time.
  async function look() {
    if (looking) return;
    looking = true;
    for (let next; (next = waiting.entries().next().value); ) {
      const [dir, threads] = next;
      try {
        await learn(dir, threads);
      } catch (e) {
        const kept = e instanceof AppError;
        held.set(dir, Date.now() + (kept ? AGAIN_MS : HOUR));
        if (!kept) h.log(`mcp apps: couldn't ask Claude Code in ${dir}: ${e.message}`);
      }
      waiting.delete(dir);
      for (const id of threads.keys()) h.work.touch(id);
    }
    looking = null;
  }

  async function learn(dir: string, threads: Map<string, Session>) {
    const client = startClaudeMcp(await folder(threads.values().next().value), () => {});
    looking = client;
    try {
      await client.initialize();
      const wanted = () => new Set([...threads.values()].flatMap(keysOf));
      const rows = await settled(client, wanted(), true);
      const want = wanted();
      const at = Date.now();
      const keep = (scope: string, key: string, x: Omit<Seen, "at">) => ((seen[scope] ||= {})[key] = { at, ...x });
      for (const row of rows) {
        const key = mcpKey(row.name);
        const scope = row.source === "project" || row.source === "local" ? dir : "";
        const server = serverOf(rows, key);
        if (server) {
          const apps = [...server.tools].flatMap(([k, t]) => { const x = screenOf(t); return x ? [[k, x.tool]] : []; });
          keep(scope, key, { again: DAY, name: server.name, apps: Object.fromEntries(apps) });
        } else if (want.has(key)) keep(scope, key, { again: HOUR, name: String(row.name), apps: known(dir, key)?.apps || {} });
      }
      const listed = new Set(rows.map((r) => mcpKey(r.name)));
      for (const key of want) if (!listed.has(key)) keep(dir, key, { again: DAY, name: key, apps: {} });
      for (const scope of Object.keys(seen)) if (scope && !fs.existsSync(scope)) delete seen[scope];
      fs.mkdirSync(CLI_HOME, { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(seen), { mode: 0o600 });
    } finally {
      client.close();
    }
  }

  /* ---------- an app someone opened ---------- */

  function idle(c: Connection) {
    c.busy = false;
    c.timer = setTimeout(c.client.close, 5 * 60e3).unref();
  }

  async function connect(cwd: string) {
    const had = live.get(cwd);
    if (had?.busy) throw new AppError("Claude Code is still handling an app request.", 409);
    if (had) {
      had.busy = true;
      clearTimeout(had.timer);
      return had;
    }
    if (live.size >= 4) {
      const free = [...live.values()].find((entry) => !entry.busy);
      if (!free) throw new AppError("Claude Code is still handling four app requests.", 409);
      free.client.close();
    }
    const c: Connection = { client: null, canCall: false, busy: true };
    c.client = startClaudeMcp(cwd, () => {
      clearTimeout(c.timer);
      if (live.get(cwd) === c) live.delete(cwd);
    });
    live.set(cwd, c);
    try {
      c.canCall = await c.client.initialize();
    } catch (e) {
      c.client.close();
      throw e;
    }
    return c;
  }

  async function open(s: Session, step: string, request?: McpAppCall) {
    let cwd: string;
    let c: Connection | undefined;
    try {
      cwd = await folder(s);
      const original = h.transcripts.mcpCall(s, step);
      if (!original || !isObject(original.input)) throw new AppError("Claude Code no longer has the original call.");
      if (size(original) > MAX_RESULT) throw new AppError("The tool result exceeds 2 MB.");
      const id = JSON.stringify([s.id, s.session_id, step]);
      const from = opened.get(id);
      if (request && !from) throw new AppError("Reopen the app first.", 409);
      c = await connect(cwd);
      const match = lookup(await settled(c.client, new Set([mcpTool(original.name).key])), original.name);
      const { name, source, tool, uri } = match?.app || {} as App;
      if (!match || (original.server && original.server !== name) || (request && (from.name !== name || from.source !== source || from.tool !== tool || from.uri !== uri)))
        throw new AppError("The MCP app changed or disconnected.");
      const canCall = c.canCall && s.mode !== "plan" && s.mode_pick !== "plan";
      if (request) {
        if (!canCall || !match.allowed.includes(request.name) || !isObject(request.arguments) || size(request) > APP_CALL_BYTES)
          throw new AppError("The app cannot make that call.");
        const result = await c.client.call({ name, source, tool: "mcp__" + mcpKey(name) + "__" + toolKey(request.name), args: request.arguments });
        if (size(result) > MAX_RESULT) throw new AppError("The tool result exceeds 2 MB.");
        return { result: toolResult(result) };
      }
      const result = toolResult(original.result);
      const response = await c.client.read(name, uri);
      const view: McpAppView = {
        ...appResource(response.contents, uri), input: original.input, result, tools: canCall ? match.allowed : [],
        tool: { name: tool, inputSchema: isObject(original.inputSchema) ? original.inputSchema : match.inputSchema, _meta: { ui: { resourceUri: uri } } },
      };
      opened.delete(id);
      opened.set(id, match.app);
      if (opened.size > 200) opened.delete(opened.keys().next().value);
      return { view };
    } catch (e) {
      if (e instanceof AppError) return { status: e.status, error: e.message };
      return { status: 502, error: request ? "Claude Code didn't confirm the call, so check before repeating." : "Claude Code couldn't open the app." };
    } finally {
      if (c && live.get(cwd) === c) idle(c);
    }
  }

  return {
    mark, open,
    dispose() {
      waiting.clear();
      if (looking && looking !== true) looking.close();
      for (const c of live.values()) c.client.close();
    },
  };
}
