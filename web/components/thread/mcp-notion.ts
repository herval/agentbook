import type { McpAppCall, McpAppResult, McpAppView } from "../../../plugin/shared/mcp-apps.ts";

const origin = "https://app.notion.com";
const list = "notion.notion-list-pages";
const limit = 5;
export const notionPageTool = /^(?:notion\.)?notion-page-(?:view|panel)$/;
const pageId = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

// Only take an ID from the result. Never send someone to a URL supplied by a tool.
function pageLink(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return;
  let id = value;
  if (!pageId.test(id)) {
    if (!URL.canParse(value)) return;
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || ![origin, "https://www.notion.so", "https://notion.so"].includes(url.origin)) return;
    const last = url.pathname.split("/").filter(Boolean).at(-1) || "";
    id = url.searchParams.get("p") ?? (pageId.test(last) ? last : last.slice(last.lastIndexOf("-") + 1));
  }
  if (pageId.test(id)) return origin + "/p/" + id;
}

function data(result: McpAppResult): Record<string, unknown> {
  if (result.isError) return {};
  if (result.structuredContent) return result.structuredContent as Record<string, unknown>;
  for (const part of result.content) {
    if (!part || typeof part !== "object" || !("type" in part) || part.type !== "text" || !("text" in part) || typeof part.text !== "string") continue;
    try {
      const parsed = JSON.parse(part.text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch { /* A text block needn't be JSON. */ }
  }
  return {};
}

// The page resource is a launcher. Its nested app.notion.com frame requires a specific
// frame-ancestors allowlist. A network grant can't add Agentbook to that list.
export function notionPreview(view: McpAppView, server: string) {
  if (view.uri !== "ui://notion/page" || !notionPageTool.test(view.tool.name)) return;
  const result = data(view.result);
  if (result.kind !== "notion_page" || (result.handoff !== "prepare" && result.handoff !== "authorize")) return;
  const page = result.page_id ?? view.input.page_id ?? view.input.url;
  const href = pageLink(page);
  let recent: McpAppCall | undefined;
  if (page == null && server === "codex_apps" && view.tool.name.startsWith("notion.") && view.tools.includes(list)) {
    recent = { name: list, arguments: { source: "recent", limit } };
  }
  return { href: href || origin, recent, dashboard: page == null };
}

export function recentPages(result: McpAppResult) {
  const rows = data(result).results;
  if (!Array.isArray(rows)) return null;
  const pages = new Map<string, string>();
  for (const row of rows) {
    const href = pageLink(row?.url);
    if (!href) continue;
    const title = typeof row.title === "string" ? row.title.trim().slice(0, 200) : "";
    pages.set(href, title || "Untitled");
    if (pages.size === limit) break;
  }
  return rows.length && !pages.size ? null : [...pages].map(([href, title]) => ({ href, title }));
}
