// The text a host can show on failure. Raw RPC errors can contain private tool data or credentials.
import type { McpAppResult } from "../../../shared/mcp-apps.ts";

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}
export type Obj = Record<string, unknown>;
export const isObject = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
export const object = (x: unknown): Obj => isObject(x) ? x : {};
const MAX_VIEW = 6 * 1024 * 1024;
export const MAX_RESULT = 2 * 1024 * 1024;
export const size = (o: unknown) => Buffer.byteLength(JSON.stringify(o));
export const validUri = (v: unknown): v is string => typeof v === "string" && /^ui:\/\/[^\s]+$/.test(v) && v.length <= 2000;

// Codex serializes absent optional fields as null. MCP clients expect an object, a boolean or no field.
export function toolResult(raw: unknown): McpAppResult {
  const { content, structuredContent, _meta, isError } = object(raw);
  if (!Array.isArray(content)) throw new AppError("The tool returned an invalid result.");
  return {
    content,
    ...(isObject(structuredContent) ? { structuredContent } : {}),
    ...(isObject(_meta) ? { _meta } : {}),
    ...(typeof isError === "boolean" ? { isError } : {}),
  };
}

export function appResource(contents: unknown, uri: string) {
  const resource = Array.isArray(contents) && contents.find((r) => r?.uri === uri);
  if (!resource || !/^text\/html\s*;\s*profile=(?:mcp-app|"mcp-app")\s*$/i.test(String(resource.mimeType)))
    throw new AppError("The server didn't return the requested MCP app.");
  const html = typeof resource.text === "string" ? resource.text : typeof resource.blob === "string" ? Buffer.from(resource.blob, "base64").toString("utf8") : "";
  if (!html.trim() || Buffer.byteLength(html) > MAX_VIEW) throw new AppError("The app is empty or exceeds 6 MB.");
  return { html, uri, ui: object(object(resource._meta).ui) };
}

export function appVisible(ui: Obj) {
  return ui.visibility === undefined || (Array.isArray(ui.visibility) && ui.visibility.includes("app"));
}
