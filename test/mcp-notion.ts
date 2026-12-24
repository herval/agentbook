import assert from "node:assert/strict";
import type { McpAppView } from "../plugin/shared/mcp-apps.ts";
import { notionPreview, recentPages } from "../web/components/thread/mcp-notion.ts";

// The view contains a handoff, not a list. Only offer a read the original connector exposes.
const list = "notion.notion-list-pages";
const dashboard = { kind: "notion_page", handoff: "prepare" };
const text = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const view: McpAppView = {
  uri: "ui://notion/page", input: {}, result: { ...text(dashboard), structuredContent: dashboard },
  tool: { name: "notion.notion-page-view", inputSchema: {} }, tools: [list],
  html: "<iframe></iframe>", ui: { csp: { frameDomains: ["https://app.notion.com"] } },
};
const preview = (overrides: Partial<McpAppView> = {}) => notionPreview({ ...view, ...overrides }, "codex_apps");
assert.deepEqual(preview(), {
  href: "https://app.notion.com", dashboard: true, recent: { name: list, arguments: { source: "recent", limit: 5 } },
});
assert.equal(preview({ tools: ["another.notion-list-pages"] }).recent, undefined);
assert.equal(notionPreview(view, "unrelated").recent, undefined);
assert.equal(preview({ uri: "ui://other/page" }), undefined);
assert.equal(preview({ tool: { name: "another.notion-page-view", inputSchema: {} } }), undefined);
assert.equal(preview({ result: text({ ...dashboard, kind: "other" }) }), undefined);
assert.equal(preview({ result: { ...text(dashboard), isError: true } }), undefined);
assert.equal(preview({ result: text({ kind: "notion_page" }) }), undefined);

const id = "12345678-1234-4234-9234-123456789abc";
const href = "https://app.notion.com/p/" + id;
const page = { href, dashboard: false, recent: undefined };
assert.deepEqual(preview({ input: { page_id: id } }), page);
assert.deepEqual(preview({ result: text({ ...dashboard, handoff: "authorize", page_id: id }) }), page);
assert.deepEqual(preview({ input: { page_id: href + "?pvs=123" } }), page);
assert.deepEqual(preview({ input: { page_id: "https://www.notion.so/doc?p=" + id } }), page);
assert.deepEqual(preview({ input: { page_id: "https://other.example/" + id } }), { ...page, href: "https://app.notion.com" });

// No bearer query, private metadata, or arbitrary destination can reach the links.
const item = { type: "page", title: "  Notes  ", url: href + "?pvs=123#private" };
const bad = [
  "https://app.notion.com.example/" + id, "https://u:p@app.notion.com/" + id, "javascript:alert(1)",
  "http://app.notion.com/" + id, "blob:https://app.notion.com/" + id, "https://app.notion.com/redirect",
].map((url) => ({ url }));
const results = [null, ...bad, item, item];
const expected = [{ title: "Notes", href }];
assert.deepEqual(recentPages(text({ results })), expected);
assert.deepEqual(recentPages({ content: [], structuredContent: { results }, _meta: { private: "hidden" } }), expected);
assert.deepEqual(recentPages(text({ results: [] })), []);
assert.deepEqual(recentPages(text({ results: [{ url: href }] })), [{ title: "Untitled", href }]);
assert.equal(recentPages(text({ results: bad })), null);
assert.equal(recentPages({ ...text({ results }), isError: true }), null);
assert.equal(recentPages({ content: [{ type: "text", text: "invalid" }] }), null);
assert.equal(recentPages(text({ results: Array.from({ length: 7 }, (_, i) => ({ url: href.slice(0, -1) + i })) })).length, 5);
console.log("PASS  Notion handoff, read-only preview, page links and connector scope");
