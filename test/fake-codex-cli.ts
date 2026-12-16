#!/usr/bin/env node
// A stand-in for the `codex` command in tests: Codex Cloud's list, diff and apply, and starting the daemon.
// It records each call in FAKE_CODEX_CLI_LOG. With FAKE_CHATGPT (a JSON file, read again at each call), `codex app-server`
// is one over stdio that has a person's ChatGPT: its account, its connectors' tools, and the pages and sites in it, in the
// shapes ChatGPT's connectors answer in. Each tool called is in the log too.

import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
if (process.env.FAKE_CODEX_CLI_LOG) fs.appendFileSync(process.env.FAKE_CODEX_CLI_LOG, JSON.stringify({ args, cwd: process.cwd() }) + "\n");
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();

if (args[0] === "cloud" && args[1] === "list") {
  const task = (id: string, title: string, status: string, updated: string, label: string, summary: object) => ({ id, url: `https://chatgpt.com/codex/tasks/${id}`, title, status, updated_at: updated, environment_id: null, environment_label: label, summary, is_review: false, attempt_total: 1 });
  console.log(JSON.stringify({ tasks: [task("task_e_1", "Add a health check", "ready", ago(600), "me/dashy", { files_changed: 1, lines_added: 3, lines_removed: 0 }), task("task_e_2", "Bump the parser", "pending", ago(60), "me/dashy", {}), task("task_e_old", "Something from last month", "ready", ago(60 * 86400), "me/dashy", {})] }, null, 2));
} else if (args[0] === "cloud" && args[1] === "status") {
  if (!/^task_/.test(args[2] || "")) {
    console.error("error: task not found");
    process.exit(1);
  }
  console.log("[READY] Tune the retry backoff\nme/dashy  •  Mar 3 10:12\n+12/-4 • 3 files");
} else if (args[0] === "cloud" && args[1] === "diff") {
  console.log("diff --git a/health.js b/health.js\nnew file mode 100644\n--- /dev/null\n+++ b/health.js\n@@ -0,0 +1 @@\n+export const ok = () => true; // hello");
} else if (args[0] === "cloud" && args[1] === "apply") {
  console.log(`Applied ${args[2]} to the working tree.`);
} else if (args[0] === "app-server" && !args[1] && process.env.FAKE_CHATGPT) {
  chatgpt(process.env.FAKE_CHATGPT);
} else if (args[0] === "app-server") {
  process.exit(0);
} else {
  console.error(`fake codex: unsupported ${args.join(" ")}`);
  process.exit(2);
}

function chatgpt(file: string) {
  type Obj = Record<string, any>;
  const world = (): Obj => JSON.parse(fs.readFileSync(file, "utf8"));
  const log = (x: object) => process.env.FAKE_CODEX_CLI_LOG && fs.appendFileSync(process.env.FAKE_CODEX_CLI_LOG, JSON.stringify(x) + "\n");
  const say = (m: object) => void process.stdout.write(`${JSON.stringify(m)}\n`);
  let failed = false;
  const paged = (list: Obj[], a: Obj, next: string) => {
    const from = Number(a.cursor || 0);
    const n = Math.min(a.limit || 20, world().page_size || 100);
    return { structuredContent: { items: list.slice(from, from + n), [next]: from + n < list.length ? String(from + n) : null }, content: [], isError: false };
  };
  const wrong = (message: string) => ({ structuredContent: { error: { message } }, content: [], isError: true });
  const row = (p: Obj): Obj => ({ page_id: p.id, title: p.title, symbol: p.symbol || null, updated_at: p.updated || "2026-12-01T10:00:00Z", parent: p.parent ? { page_id: p.parent } : null, access: { can_read: true }, ...(p.type ? { document_type: p.type } : {}), deleted_at: null, url: `https://chatgpt.com/space/${p.id}` });
  function tool(name: string, a: Obj): Obj {
    const w = world();
    const pages: Obj[] = w.pages || [];
    const page = pages.find((p) => p.id === a.page_id);
    switch (name) {
      case "chatgpt_space.list_pages": return paged(pages.filter((p) => (a.parent_page_id ? p.parent === a.parent_page_id : a.space_id ? p.space === a.space_id : !p.space && !p.parent && !p.shared)).map(row), a, "next_cursor");
      case "chatgpt_space.list_spaces": return w.spaces ? paged(w.spaces, a, "next_cursor") : wrong("Spaces aren't on for this account");
      case "sites.list_sites": return paged((w.sites || []).filter(() => a.include_editable), a, "cursor");
      case "chatgpt_space.read_page":
        if (!page) return wrong("Page not found");
        if (page.big && a.view !== "full") return wrong("page_read_selection_required");
        return { structuredContent: { metadata: row(page), content: { title: page.title, symbol: page.symbol || null, blocks: page.blocks || [] } }, content: [], isError: false };
      case "chatgpt_space.list_page_comments": return page?.quiet ? wrong("Comments are unavailable") : { structuredContent: { page_id: a.page_id, threads: page?.threads || [], truncated: false }, content: [], isError: false };
      case "chatgpt_space.read_page_reference": {
        const r = page?.refs?.[a.reference];
        if (!r) return wrong("Unsupported format");
        if (r.image) return { structuredContent: { mime_type: r.type, kind: "image", text: null }, content: [{ type: "image", data: r.image, mimeType: r.type }], isError: false };
        const half = Math.ceil(r.text.length / 2);
        return { structuredContent: { mime_type: r.type, kind: "text", text: r.parts ? (a.cursor ? r.text.slice(half) : r.text.slice(0, half)) : r.text, text_representation: r.extracted ? "extracted" : "source", next_cursor: r.parts && !a.cursor ? "2" : null }, content: [], isError: false };
      }
    }
    return wrong(`No tool ${name}`);
  }
  readline.createInterface({ input: process.stdin }).on("line", (l) => {
    const m = JSON.parse(l) as { id?: number; method: string; params?: Obj };
    if (m.id == null) return;
    const w = world();
    const p = m.params || {};
    const answer = (result: unknown) => say({ id: m.id, result });
    switch (m.method) {
      case "initialize": return answer({ userAgent: "agentbook/0.1 (test)" });
      case "account/read": return answer({ account: w.account === undefined ? { type: "chatgpt", email: "x@example.com" } : w.account });
      case "thread/start": return log({ thread: p }), answer({ thread: { id: "t-read" } });
      case "thread/read": return w.threads?.[p.threadId] ? answer({ thread: { id: p.threadId, cwd: w.threads[p.threadId] } }) : say({ id: m.id, error: { message: "no such thread" } });
      case "mcpServerStatus/list": return answer({ data: [{ name: "codex_apps", tools: Object.fromEntries(["chatgpt_space.list_pages", "chatgpt_space.list_spaces", "chatgpt_space.read_page", "chatgpt_space.read_page_reference", "chatgpt_space.list_page_comments", "chatgpt_space.trash_page", "sites.list_sites"].map((name) => [name, { name, annotations: { readOnlyHint: name !== "chatgpt_space.trash_page" && !(w.writes || []).includes(name) } }])) }], nextCursor: null });
      case "mcpServer/tool/call":
        log({ tool: p.tool, args: p.arguments, server: p.server });
        // Its first call fails, as one does whose session ran out.
        if (w.flaky && !failed) return (failed = true), say({ id: m.id, error: { message: `tool call failed for \`codex_apps/${p.tool}\`: Transport send error` } });
        return answer(tool(p.tool, p.arguments || {}));
    }
    say({ id: m.id, error: { message: `unsupported ${m.method}` } });
  }).on("close", () => process.exit(0));
}
