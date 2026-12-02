#!/usr/bin/env node
// What a step names, by name: the file it read or changed, or the page it read or went to, kept on the step
// (plugin/cli/transcript.ts stepLink; the other runtimes' tools through runtimes/kit/steps.ts toolLink), a page's
// title from what its browser said, and the parts its row shows (web/components/thread/step-names.ts namedOf).
// Run: node test/step-names.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTranscripts, describeTool, pageTitles, stepLink } from "../plugin/cli/transcript.ts";
import { toolLink, toolTitle } from "../plugin/cli/runtimes/kit/steps.ts";
import { namedOf } from "../web/components/thread/step-names.ts";
import type { Step } from "../web/lib/types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}`);
  if (!cond) failures++;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- what a tool call names ---------- */

check(same(stepLink("Read", { file_path: "/Users/me/shots/term-1.png" }), { path: "/Users/me/shots/term-1.png" }), "a Read names its file");
check(same(stepLink("Edit", { file_path: "/w/a.ts" }), { path: "/w/a.ts" }) && same(stepLink("Write", { file_path: "/w/b.ts" }), { path: "/w/b.ts" }) && same(stepLink("NotebookEdit", { notebook_path: "/w/n.ipynb" }), { path: "/w/n.ipynb" }), "so do an Edit, a Write and a notebook's edit");
check(same(stepLink("Read", { file_path: "rel/a.ts" }), {}), "a path that isn't whole names nothing");
check(same(stepLink("WebFetch", { url: "https://xtermjs.org/docs/api/addons/fit/", prompt: "how" }), { url: "https://xtermjs.org/docs/api/addons/fit/" }), "a WebFetch names its page");
for (const name of ["mcp__claude-in-chrome__navigate", "mcp__Claude_Browser__navigate", "mcp__playwright__browser_navigate", "mcp__chrome-devtools__navigate_page", "mcp__chrome-devtools__new_page"])
  check(same(stepLink(name, { url: "http://localhost:5181/", tabId: 3 }), { url: "http://localhost:5181/" }), `a browser going to a page names it (${name})`);
check(same(stepLink("mcp__claude-in-chrome__navigate", { url: "back" }), {}), "going back names no page");
check(same(stepLink("Bash", { command: "cat /etc/hosts", description: "Look" }), {}), "a command names nothing");

check(describeTool("mcp__claude-in-chrome__navigate", { url: "http://localhost:5181/", tabId: 3 }) === "Open localhost:5181", "a browser going to a page says Open and where");
check(describeTool("mcp__playwright__browser_navigate", { url: "https://www.example.com/a?b=1" }) === "Open www.example.com", "whichever browser");
check(describeTool("mcp__claude-in-chrome__navigate", { url: "back" }) === "Use claude-in-chrome navigate", "going back says what it did, as before");

/* ---------- a page's title, from what the browser said ---------- */

const chrome = (title: string, url: string) => `Navigated to ${url}\n\nTab Context:\n- Executed on tabId: 7\n- Available tabs:\n  • tabId 7: "${title}" ("${url}")`;
check(same(pageTitles(chrome("dashy · smoke dashboard", "http://localhost:5181/")), [["http://localhost:5181/", "dashy · smoke dashboard"]]), "Claude in Chrome's tab list says a page's title");
check(same(pageTitles(chrome("http://localhost:5181/", "http://localhost:5181/")), []), "a tab named by its address has no title yet");
check(same(pageTitles("### Page state\n- Page URL: https://example.com/\n- Page Title: Example Domain\n"), [["https://example.com/", "Example Domain"]]), "Playwright says it too");

/* ---------- the same, followed in a transcript ---------- */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-step-names-"));
  const file = path.join(dir, "t.jsonl");
  const s = { id: "t", transcript: file, cwd: "/w/shop" };
  const entry = (e: object) => fs.appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), ...e }) + "\n");
  const use = (id: string, name: string, input: object) => entry({ type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id, name, input }] } });
  const result = (id: string, content: unknown) => entry({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
  entry({ type: "user", message: { role: "user", content: "try the preview" } });
  use("r1", "Read", { file_path: "/w/shop/web/Live.tsx" });
  result("r1", "…");
  use("n1", "mcp__claude-in-chrome__navigate", { url: "http://localhost:5181/", tabId: 7 });
  result("n1", [{ type: "text", text: chrome("http://localhost:5181/", "http://localhost:5181/") }]);
  use("g1", "mcp__claude-in-chrome__get_page_text", { tabId: 7 });
  result("g1", [{ type: "text", text: `Smoke runs today 48\n\nTab Context:\n- Executed on tabId: 7\n- Available tabs:\n  • tabId 7: "dashy · smoke dashboard" ("http://localhost:5181/")` }]);
  use("w1", "WebFetch", { url: "https://xtermjs.org/docs/api/addons/fit/", prompt: "how does fit work" });
  result("w1", "It sizes the terminal to its element.");
  const steps = createTranscripts().digest(s).steps as Step[];
  const st = (id: string) => steps.find((x) => x.id === id);
  check(st("r1")?.path === "/w/shop/web/Live.tsx" && st("r1").title === "Read web/Live.tsx", "a Read's step keeps its file whole, its title the file in its folder");
  check(st("n1")?.url === "http://localhost:5181/" && st("n1").title === "Open localhost:5181", "a browser's step keeps its page");
  check(st("n1")?.page === "dashy · smoke dashboard", "and gets the page's title from a later result of the same browser, once the page has one");
  check(st("w1")?.url === "https://xtermjs.org/docs/api/addons/fit/" && !st("w1").page, "a WebFetch's step keeps its page, with no title of its own");
  fs.rmSync(dir, { recursive: true, force: true });
}

/* ---------- other runtimes' tools ---------- */

check(same(toolLink("read", { path: "src/a.ts" }, "/w/shop"), { path: "/w/shop/src/a.ts" }), "an OpenClaw read names its file, made whole from its folder");
check(same(toolLink("read_file", JSON.stringify({ path: "/abs/b.md" })), { path: "/abs/b.md" }), "a Hermes read_file, its arguments as JSON");
check(same(toolLink("web_fetch", { url: "https://example.com/x" }), { url: "https://example.com/x" }), "a web_fetch names its page");
check(same(toolLink("exec", { command: "ls" }, "/w"), {}), "a command names nothing");
check(toolTitle("read", { path: "src/a.ts" }, "/w/shop") === "Read src/a.ts", "its title is as before");

/* ---------- what its row shows ---------- */

const tool = (more: Partial<Step>): Step => ({ id: "x", kind: "tool", ...more });
check(same(namedOf(tool({ title: "Read web/components/thread/Live.tsx", path: "/w/shop/web/components/thread/Live.tsx" })), { verb: "Read", name: "Live.tsx", dir: "web/components/thread", page: false }), "a file in the thread's folder: its name, then its folder as the title has it");
check(same(namedOf(tool({ title: "Read /Users/herval/.claude/jobs/9bc108d0/tmp/shots/term-1.png", path: "/Users/herval/.claude/jobs/9bc108d0/tmp/shots/term-1.png" })), { verb: "Read", name: "term-1.png", dir: "…/9bc108d0/tmp/shots", page: false }), "one elsewhere: its last three folders");
check(same(namedOf(tool({ title: "Read /Users/herval/notes/a.md", path: "/Users/herval/notes/a.md" })), { verb: "Read", name: "a.md", dir: "~/notes", page: false }), "home as ~");
const long = "/Users/herval/.claude/jobs/9bc108d0/tmp/some/very/deep/folder/that/goes/on/and/on/shots/term-1.png";
check(same(namedOf(tool({ title: `Read ${long.slice(0, 68)}…`, path: long })), { verb: "Read", name: "term-1.png", dir: "…/and/on/shots", page: false }), "and one the title had to cut");
check(same(namedOf(tool({ title: "Edit a.ts", path: "/w/a.ts" })), { verb: "Edit", name: "a.ts", dir: "", page: false }), "one at the top of its folder: no folder");
check(same(namedOf(tool({ title: "Open localhost:5181", url: "http://localhost:5181/", page: "dashy · smoke dashboard" })), { verb: "Open", name: "dashy · smoke dashboard", dir: "localhost:5181", page: true }), "a page with a title: the title, then its host");
check(same(namedOf(tool({ title: "Read xtermjs.org", url: "https://xtermjs.org/docs/api/addons/fit/" }), "Addons: fit"), { verb: "Read", name: "Addons: fit", dir: "xtermjs.org", page: true }), "a title the server read does too");
check(same(namedOf(tool({ title: "Read xtermjs.org", url: "https://www.xtermjs.org/docs/api/addons/fit/" })), { verb: "Read", name: "xtermjs.org/docs/api/addons/fit", dir: "", page: true }), "one with no title: where it is");
check(namedOf(tool({ title: "Use claude-in-chrome navigate", url: "http://localhost:5181/" })) === null, "a title in other words stays as it is");
check(namedOf(tool({ title: "Open x", url: "javascript:alert(1)" })) === null && namedOf(tool({ title: "Open x", url: "file:///etc/passwd" })) === null, "an address that isn't a web page's names nothing (it never becomes a link)");
check(namedOf(tool({ title: "Run the tests" })) === null && namedOf({ id: "s", kind: "say", text: "Read it", path: "/a" } as Step) === null, "and so does a step that names nothing, or something it said");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
