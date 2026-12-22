// Claude transcripts keep the call and result but omit the tool's UI descriptor. Resolve the
// thread's completed calls against the current project only when the owner chooses Find apps.
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { Step } from "../../../shared/api.ts";
import { APP_CALL_BYTES, type McpAppCall, type McpAppList, type McpAppView } from "../../../shared/mcp-apps.ts";
import { mcpKey, mcpTool } from "../../../shared/mcps.ts";
import type { Session } from "../../../shared/types.ts";
import { isTrusted } from "../../claude-trust.ts";
import { AppError, appResource, appVisible, isObject, MAX_RESULT, object, size, toolResult, validUri, type Obj } from "../kit/mcp-apps.ts";
import type { ClaudeHost } from "./host.ts";
import { startClaudeMcp } from "./mcp-control.ts";

type App = { name: string; source: string; tool: string; uri: string };
type Connection = {
  post: string; session: string; cwd: string; client: ReturnType<typeof startClaudeMcp>;
  apps: Map<string, App>; opened: Set<string>; canCall: boolean; busy: boolean; timer?: NodeJS.Timeout;
};
const sources = new Set(["user", "project", "local", "plugin", "managed", "enterprise", "claudeai"]);
const expired = "Refresh apps to reconnect to Claude Code.";
// mcp_status reports the MCP name. Claude's transcript and control requests use a different
// spelling, preserving every underscore in the tool part (unlike mcpKey for a server).
const toolKey = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, "_");
const toolName = (name: unknown): name is string => typeof name === "string" && /^[a-zA-Z0-9_.\/-]{1,200}$/.test(name);

function lookup(rows: Obj[], call: string) {
  const ref = mcpTool(call);
  if (!ref) return;
  const matches = rows.filter((r) => mcpKey(r.name) === ref.key);
  if (matches.length !== 1 || matches[0].status !== "connected") return;
  const { name, source, tools } = matches[0];
  if (typeof name !== "string" || !name || name.length > 200 || typeof source !== "string" || !sources.has(source) || !Array.isArray(tools)) return;
  const entries = new Map<string, Obj | null>();
  for (const t of tools.map(object)) {
    if (typeof t.name !== "string") continue;
    const key = toolKey(t.name);
    entries.set(key, entries.has(key) ? null : t); // Ambiguous spellings cannot be routed safely.
  }
  const original = entries.get(ref.tool);
  if (!original || !toolName(original.name)) return;
  const meta = object(original._meta);
  const uri = object(meta.ui).resourceUri ?? meta["ui/resourceUri"];
  if (!validUri(uri)) return;
  const allowed: string[] = [];
  for (const t of entries.values()) if (t && toolName(t.name) && appVisible(object(object(t._meta).ui))) allowed.push(t.name);
  return { app: { name, source, tool: original.name, uri }, allowed, inputSchema: original.inputSchema || { type: "object" } };
}

function failure(e: unknown, fallback: string) {
  return { status: 502, error: e instanceof AppError ? e.message : fallback };
}

export function claudeApps(h: Pick<ClaudeHost, "transcripts" | "resumeDir">) {
  const live = new Map<string, Connection>();

  function folder(s: Session) {
    const dir = h.resumeDir(s);
    if (s.cloud || s.off || !s.session_id || !dir || !isTrusted(dir)) throw new AppError("Open the folder in Claude Code and accept the trust prompt first.");
    return realpathSync(dir);
  }

  function idle(c: Connection) {
    c.busy = false;
    c.timer = setTimeout(c.client.close, 5 * 60e3).unref();
  }

  async function find(s: Session) {
    let c: Connection | undefined;
    try {
      const steps: Step[] = h.transcripts.digest(s)?.steps || [];
      const candidates = steps.filter((st) => st.mcpAppCandidate && st.done && !st.error && mcpTool(st.tool));
      if (!candidates.length) throw new AppError("No completed MCP calls in the thread.");
      const cwd = folder(s);
      if (live.size >= 4) {
        const free = [...live.values()].find((entry) => !entry.busy);
        if (!free) throw new AppError("Claude Code is still checking four connections.");
        free.client.close();
      }
      const instance = randomUUID();
      const client = startClaudeMcp(cwd, () => {
        clearTimeout(live.get(instance)?.timer);
        live.delete(instance);
      });
      c = { post: s.id, session: s.session_id, cwd, client, apps: new Map(), opened: new Set(), canCall: false, busy: true };
      live.set(instance, c);
      c.canCall = await client.initialize();
      const keys = new Set(candidates.map((st) => mcpTool(st.tool).key));
      let rows = await client.servers();
      const until = Date.now() + 10e3;
      while (Date.now() < until && (!rows.length || rows.some((row) => keys.has(mcpKey(row.name)) && row.status === "pending"))) {
        await delay(300);
        rows = await client.servers();
      }
      const apps: McpAppList["apps"] = [];
      const byTool = new Map<string, App | undefined>();
      for (const step of candidates) {
        if (!byTool.has(step.tool)) byTool.set(step.tool, lookup(rows, step.tool)?.app);
        const app = byTool.get(step.tool);
        if (!app) continue;
        const { name, tool } = app;
        c.apps.set(step.id, app);
        apps.push({ step: step.id, label: { server: name, title: name, tool } });
      }
      if (apps.length) idle(c);
      else {
        client.close();
        if (!c.canCall) throw new AppError("Update Claude Code to check for MCP apps.");
        if (!rows.some((r) => keys.has(mcpKey(r.name)) && r.status === "connected"))
          throw new AppError("Claude Code couldn't reconnect to the thread's MCP servers.");
      }
      return { instance, apps } satisfies McpAppList;
    } catch (e) {
      c?.client.close();
      return failure(e, "Claude Code couldn't check for MCP apps.");
    }
  }

  async function open(s: Session, step: string, request?: McpAppCall, instance?: string) {
    const c = live.get(instance);
    const saved = c?.apps.get(step);
    if (!saved || c.post !== s.id || c.session !== s.session_id) return { status: 409, error: expired };
    if (c.busy) return { status: 409, error: "Claude Code is still handling an app request." };
    c.busy = true;
    clearTimeout(c.timer);
    try {
      if (folder(s) !== c.cwd) throw new AppError(expired);
      const original = h.transcripts.mcpCall(s, step);
      if (!original || !isObject(original.input)) throw new AppError("Claude Code no longer has the original call.");
      if (size(original) > MAX_RESULT) throw new AppError("The tool result exceeds 2 MB.");
      const match = lookup(await c.client.servers(), original.name);
      const { name, source, tool, uri } = saved;
      if (!match || (original.server && original.server !== name) || match.app.name !== name || match.app.source !== source || match.app.tool !== tool || match.app.uri !== uri)
        throw new AppError("The MCP app changed or disconnected.");
      const canCall = c.canCall && s.mode !== "plan" && s.mode_pick !== "plan";
      if (request) {
        if (!canCall || !c.opened.has(step) || !match.allowed.includes(request.name) || !isObject(request.arguments) || size(request) > APP_CALL_BYTES)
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
      c.opened.add(step);
      return { view };
    } catch (e) {
      return failure(e, request ? "Claude Code didn't confirm the call, so check before repeating." : "Claude Code couldn't open the app.");
    } finally {
      if (live.get(instance) === c) idle(c);
    }
  }

  return { find, open, dispose: () => { for (const c of live.values()) c.client.close(); } };
}
