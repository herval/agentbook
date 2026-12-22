// Codex captures the descriptor that ran on the item. Only the label goes to the work log.
// Opening an old step must never rerun the tool, even when the daemon has restarted.
import { APP_CALL_BYTES } from "../../../shared/mcp-apps.ts";
import type { McpAppCall, McpAppLabel, McpAppResult, McpAppView } from "../../../shared/mcp-apps.ts";
import { failed, ownTurns } from "./items.ts";
import type { CodexItem, CodexMcpStatus, CodexThreadReply } from "./items.ts";

type Obj = Record<string, unknown>;
type Call = <T>(method: string, params: unknown) => Promise<T>;
const object = (x: unknown): Obj => x && typeof x === "object" && !Array.isArray(x) ? x as Obj : {};
const MAX_VIEW = 6 * 1024 * 1024;
const MAX_RESULT = 2 * 1024 * 1024;
const size = (o: unknown) => Buffer.byteLength(JSON.stringify(o));
const title = (v: unknown) => typeof v === "string" ? v.trim().slice(0, 90) : "";
const validUri = (v: unknown): v is string => typeof v === "string" && /^ui:\/\/[^\s]+$/.test(v) && v.length <= 2000;

// Codex serializes absent optional fields as null. MCP clients expect an object, a boolean or no field.
function toolResult(raw: unknown): McpAppResult {
  const { content, structuredContent, _meta, isError } = object(raw);
  if (!Array.isArray(content)) throw new AppError("The tool returned an invalid result.");
  return {
    content,
    ...(object(structuredContent) === structuredContent ? { structuredContent } : {}),
    ...(object(_meta) === _meta ? { _meta } : {}),
    ...(typeof isError === "boolean" ? { isError } : {}),
  };
}

// Before the first call, Codex can ask for permission through MCP elicitation. Accept only the
// empty confirmation form. Never collect credentials or remember a grant for subsequent calls.
export function mcpToolApproval(p: Obj) {
  const meta = object(p._meta);
  const schema = object(p.requestedSchema);
  const { tool_name: name, tool_params: args } = meta;
  if (p.mode !== "form" || meta.codex_approval_kind !== "mcp_tool_call" || schema.type !== "object") return;
  if (object(schema.properties) !== schema.properties || Object.keys(object(schema.properties)).length || (schema.required != null && (!Array.isArray(schema.required) || schema.required.length))) return;
  if (typeof p.serverName !== "string" || !p.serverName || p.serverName.length > 200 || typeof name !== "string" || !name || name.length > 120) return;
  if (args != null && object(args) !== args) return;
  const preview = JSON.stringify(args ?? {}, null, 2);
  if (preview.length > 8000) return; // Never approve arguments that don't fit on the permission card.
  return { title: "Allow " + name + "?", tool_name: name, detail: "MCP server " + p.serverName, preview };
}

function source(item: CodexItem) {
  if (item?.type !== "mcpToolCall" || failed(item) || item.status !== "completed" || !Array.isArray(object(item.result).content)) return;
  const { server, tool } = item;
  const context = object(item.appContext);
  const meta = object(object(item.result)._meta);
  const uri = object(item.mcpAppUi).resourceUri ?? item.mcpAppResourceUri ?? context.resourceUri ?? object(meta.ui).resourceUri ?? meta["ui/resourceUri"] ?? meta["openai/outputTemplate"];
  if (!validUri(uri) || typeof server !== "string" || typeof tool !== "string" || !server || !tool || server.length > 200 || tool.length > 200) return;
  const label: McpAppLabel = { server, tool, title: title(context.appName) || server };
  return { uri, label, context };
}

// Live items can precede thread/read. Bound the cache across all threads; a miss reads the original item.
export function codexApps(call: Call, catalog: (id: string, scope: { serverName: string; environmentId?: string; connectorId?: string }) => Promise<CodexMcpStatus[]>) {
  const recent = new Map<string, { item: CodexItem; bytes: number }>();
  let used = 0;
  const key = (id: string, step: string) => JSON.stringify([id, step]);
  function remember(id: string, item: CodexItem) {
    const app = source(item);
    if (!app) return;
    const k = key(id, item.id);
    const bytes = size(item);
    if (bytes <= MAX_RESULT && !recent.has(k)) {
      while (used + bytes > 16 * 1024 * 1024 || recent.size >= 80) {
        const first = recent.keys().next().value;
        used -= recent.get(first).bytes;
        recent.delete(first);
      }
      recent.set(k, { item, bytes });
      used += bytes;
    }
    return app.label;
  }

  async function open(id: string, step: string, sideAt: string | undefined, request?: McpAppCall): Promise<{ view: McpAppView } | { result: McpAppResult }> {
    let item = recent.get(key(id, step))?.item;
    if (!item) {
      const r = await call<CodexThreadReply>("thread/read", { threadId: id, includeTurns: true });
      if (r.thread?.id === id) {
        for (const turn of ownTurns(r.thread.turns, sideAt)) {
          item = turn.items?.find((x: CodexItem) => x.id === step);
          if (item) break;
        }
      }
      if (item) remember(id, item);
    }
    const app = source(item);
    if (!app) throw new AppError("No app on that step.");
    if (size(item) > MAX_RESULT) throw new AppError("The tool result exceeds 2 MB.");
    const { uri, context, label: { server, tool } } = app;
    const registration = { threadId: id, server, ...(typeof item.environmentId === "string" ? { environmentId: item.environmentId } : {}) };
    const connectorId = typeof context.connectorId === "string" ? context.connectorId : undefined;
    const scope = { serverName: server, environmentId: registration.environmentId, connectorId };
    const matches = (await catalog(id, scope)).filter((s) => s.name === server && (s.environmentId ?? null) === (registration.environmentId ?? null));
    if (matches.length !== 1 || matches[0].toolsError) throw new AppError("The original MCP server is unavailable.");
    const entries = Object.entries(matches[0].tools || {}).map(([k, v]) => {
      const t = object(v);
      const meta = object(t._meta);
      return { name: typeof t.name === "string" ? t.name : k, t, meta, ui: object(meta.ui) };
    });
    const original = entries.find((x) => x.name === tool);
    if (!original) throw new AppError("The original tool is unavailable.");
    const connector = (meta: Obj) => meta.connector_id ?? meta.connectorId;
    if (connectorId && connector(original.meta) != null && connector(original.meta) !== connectorId) throw new AppError("The tool now belongs to another connector.");
    const current = original.ui.resourceUri ?? original.meta["ui/resourceUri"];
    if (current != null && current !== uri) throw new AppError("The tool now opens a different app.");
    // codex_apps multiplexes many providers on one server. Never let one app reach a sibling connector.
    const tools = entries.filter(({ name, ui, meta }) => {
      const visible = ui.visibility;
      if (visible !== undefined && (!Array.isArray(visible) || !visible.includes("app"))) return false;
      if (server !== "codex_apps" && !context.connectorId) return true;
      if (tool === name) return true;
      return !!connectorId && connector(meta) === connectorId;
    }).map((x) => x.name);
    if (request) {
      if (!tools.includes(request.name) || object(request.arguments) !== request.arguments || size(request) > APP_CALL_BYTES)
        throw new AppError("The app cannot make that call.");
      const result = await call<McpAppResult>("mcpServer/tool/call", { ...registration, tool: request.name, arguments: request.arguments });
      if (!result || size(result) > MAX_RESULT) throw new AppError("The tool returned an invalid or oversized result.");
      return { result: toolResult(result) };
    }
    const response = await call<{ contents: Obj[]; originCallId?: string }>("mcpServer/resource/read", {
      ...registration, uri, originCallId: item.id,
      ...(connectorId ? { connectorId } : {}),
    });
    const resource = response?.contents?.find((r) => r.uri === uri);
    if ((response?.originCallId != null && response.originCallId !== step) || !resource || !/^text\/html\s*;\s*profile=(?:mcp-app|"mcp-app")\s*$/i.test(String(resource.mimeType)))
      throw new AppError("The server didn't return the requested MCP app.");
    const html = typeof resource.text === "string" ? resource.text : typeof resource.blob === "string" ? Buffer.from(resource.blob, "base64").toString("utf8") : "";
    if (!html.trim() || Buffer.byteLength(html) > MAX_VIEW) throw new AppError("The app is empty or exceeds 6 MB.");
    const input = object(item.arguments);
    const result = toolResult(item.result);
    const ui = object(object(resource._meta).ui);
    return { view: { html, uri, ui, tool: { name: tool, inputSchema: original.t.inputSchema || { type: "object" }, _meta: { ui: { resourceUri: uri } } }, input, result, tools } };
  }
  return { remember, open };
}

// Only these messages can reach the page. Raw RPC errors can include credentials or a tool's private payload.
export class AppError extends Error {}
