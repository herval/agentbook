#!/usr/bin/env node
// The Workbench's tabs in a real browser (web/views/feed/WbIde.tsx, Workbench.tsx): a new thread's tab becomes its start
// and then its thread, in place, and the thread you were peeking at keeps its own; a file you go to shows, though a
// subthread of its thread needs you, which opens by itself over the conversation alone; a row of the side column shows
// a subthread again over a file. And, there and on the board, a thread is read while its own conversation shows, not
// one of its subthreads or its preview; and a drag that's cancelled is over.
// Run: node test/workbench-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder>: pictures of each)

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, sleep, start, until } from "./harness-chrome.ts";

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin");
let env: NodeJS.ProcessEnv = {};
const t = await start("workbench-ui", 7780, 10, (home) => {
  fs.mkdirSync(path.join(home, "fake-claude"));
  return (env = { FAKE_CLAUDE_DIR: path.join(home, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(home, "claude") });
});
const { req, cookie, HOME, URL, project } = t;
const mine = (p: string, body: object = {}) => req("POST", p, { cookie, body });

try {
  // osprey changed a file; wren, tern and the rest are threads of the same project.
  const transcript = path.join(HOME, "osprey.jsonl");
  const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  const file = path.join(project, "src", "totals.ts");
  fs.writeFileSync(
    transcript,
    [
      { type: "user", timestamp: at(60), message: { content: "Add the totals" } },
      { type: "assistant", timestamp: at(50), message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id: "w1", name: "Write", input: { file_path: file, content: "export const total = 1;\n" } }] } },
      { type: "user", timestamp: at(49), message: { content: [{ type: "tool_result", tool_use_id: "w1", content: "ok" }] }, toolUseResult: { type: "create", filePath: file, content: "export const total = 1;\n", structuredPatch: [], originalFile: null } },
    ]
      .map((x) => JSON.stringify(x))
      .join("\n") + "\n",
  );
  const threads: [string, string][] = [
    ["osprey", "Add the totals"],
    ["heron", "Ship the queue"],
    ["lark", "Read the logs"],
    ["finch", "Tidy the docs"],
    ["wren", "Check the totals by hand"],
    ["tern", "Look up the tax rules"],
  ];
  for (const [i, [label, title]] of threads.entries()) {
    await req("POST", "/api/hello", { body: { proc: `box-${i + 1}`, label, agent: "Claude", session_id: i ? `sess-${label}` : "sess-a", cwd: project, ...(i ? {} : { transcript }) } });
    await req("POST", `/api/procs/box-${i + 1}/post`, { body: { title } });
    await req("POST", `/api/procs/box-${i + 1}/messages`, { body: { from: "agent", text: `${title}: started.` } });
  }
  check((await Promise.all(["sess-wren", "sess-tern"].map((id) => mine(`/api/sessions/${id}/from`, { from: "sess-a" })))).every((r) => r.status === 200), "wren and tern go on from osprey");

  const tab = await t.openTab(cookie, 1440, 900);
  const on = (what: string, ms = 8000) => until(async () => (await tab.js(`!!(${what})`)) === true, ms);
  const mode = (m: string) => tab.js(`localStorage.setItem('agentbook.feedView', ${JSON.stringify(m)})`);
  const row = (id: string) => `.wb-rail [data-wb-row="${id}"]`;
  const ed = (k: string) => `.wb-etab[data-ed="${k}"]`;
  // The editor's tabs, in order: the one showing with a *, the peek one with a ~.
  const TABS = `[...document.querySelectorAll('.wb-etab')].map((e) => (e.classList.contains('is-on') ? '*' : '') + (e.classList.contains('is-peek') ? '~' : '') + e.dataset.ed.replace(/launch:.*/, 'launch').replace(${JSON.stringify(project)}, '')).join(' ')`;
  const tabs = async () => String(await tab.js(TABS));
  const tabsAre = (want: string) => until(async () => (await tabs()) === want, 6000);
  const twice = async (sel: string) => {
    const p = (await tab.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number };
    for (const clickCount of [1, 2]) for (const type of ["mousePressed", "mouseReleased"]) await tab.cdp("Input.dispatchMouseEvent", { type, ...p, button: "left", clickCount });
    await sleep(150);
  };

  // ---------- a new thread's tab ----------
  await tab.go("#/");
  await mode("workbench");
  await tab.go("#/?open=sess-heron");
  await on(`document.querySelector('${ed("t:sess-heron")}')`);
  await twice(`${ed("t:sess-heron")} .wb-etab-b`);
  await tab.click(row("sess-lark"));
  check(await tabsAre("t:sess-heron *~t:sess-lark"), "heron's tab is kept, and lark is in the peek tab", await tabs());
  await tab.click(`${ed("t:sess-heron")} .wb-etab-b`);
  await tab.click(".wb-newbtn");
  check(await tabsAre("t:sess-heron *t:new ~t:sess-lark"), "a new thread has a tab after the one showing", await tabs());
  fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), "sess-new");
  await until(() => tab.js(`!!document.querySelector('.wb-new [data-launch] ab-box, .wb-new [data-launch] [contenteditable]')`));
  await tab.js(`document.querySelector('.wb-new [data-launch] [contenteditable]').focus()`);
  await tab.type("Look at the importer");
  await sleep(200);
  await tab.js(`document.querySelector('.wb-new [data-launch] [data-start]').click()`);
  check(await tabsAre("t:sess-heron *t:launch ~t:sess-lark"), "started, the tab is the start's, and lark's is as it was", await tabs());
  const lid = String(await tab.js(`(document.querySelector('.wb-etab.is-on')?.dataset.ed || '').replace('t:launch:', '')`));
  const mineEnv: NodeJS.ProcessEnv = { ...process.env, ...env, AGENTBOOK_HOME: HOME, AGENTBOOK_URL: URL, AGENTBOOK_PORT: new globalThis.URL(URL).port, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_PID: "7105", AGENTBOOK_LAUNCH_ID: lid };
  for (const k of ["AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete mineEnv[k];
  spawnSync(process.execPath, [path.join(PLUGIN, "hooks", "hook.ts"), "SessionStart"], { input: JSON.stringify({ session_id: "sess-new", cwd: project, source: "startup" }), env: mineEnv, timeout: 15000 });
  check(await tabsAre("t:sess-heron *t:sess-new ~t:sess-lark"), "then its thread's, in the same place", await tabs());
  await tab.shot("wb-started");
  await tab.click(row("sess-finch"));
  check(await tabsAre("t:sess-heron t:sess-new *~t:sess-finch"), "the next click takes the peek tab, not the new thread's", await tabs());
  await tab.click(".wb-newbtn");
  await tabsAre("t:sess-heron t:sess-new ~t:sess-finch *t:new");
  await tab.click(row("sess-lark"));
  check(await tabsAre("t:sess-heron t:sess-new *~t:sess-lark"), "and a new thread you leave has no tab: what you clicked is in the peek tab", await tabs());

  // ---------- a file, with a subthread that needs you ----------
  await req("POST", "/api/procs/box-5/questions", { body: { title: "Is the rounding right?", options: ["Yes", "No"] } });
  await mine("/api/sessions/sess-tern/flag", { archived: true });
  await tab.js(`for (const k of ['wbTabs', 'wbEd', 'wbPeek', 'wbOpen']) localStorage.removeItem('agentbook.' + k)`);
  await tab.go("#/?open=sess-a");
  const OWN = "t:sess-a";
  const WREN = "s:sess-a|sess-wren";
  const TERN = "s:sess-a|sess-tern";
  check((await on(`document.querySelector('${ed(WREN)}.is-on') && document.querySelector('.wb-chat [data-sub-pane="sess-wren"]')`)) === true, "osprey opens at wren's tab, which needs you", await tabs());
  await tab.click('[data-wb-view="changes"]');
  await on(`document.querySelector('[data-wb-file]')`);
  await twice("[data-wb-file]");
  const FILE = String(await tab.js(`document.querySelector('.wb-etab[data-ed^="f:"]')?.dataset.ed || ''`));
  check(FILE.endsWith("totals.ts") && (await on(`document.querySelector('.wb-mid .wb-file')`)), "a file it changed opens in a tab", await tabs());
  await twice(`${ed(OWN)} .wb-etab-b`);
  await tab.click(row("sess-heron"));
  await on(`document.querySelector('${ed("t:sess-heron")}.is-on')`);
  await tab.click(`.wb-etab[data-ed^="f:"] .wb-etab-b`);
  await on(`document.querySelector('${ed(WREN)}')`); // osprey is open again, with its subthreads' tabs
  await sleep(400);
  check(await tab.js(`!!document.querySelector('.wb-etab.is-on[data-ed^="f:"]') && !!document.querySelector('.wb-mid .wb-file')`), "back at that file from another thread, the file shows, not wren", await tabs());
  await tab.shot("wb-file");
  await tab.click(`${ed(OWN)} .wb-etab-b`);
  check(await on(`document.querySelector('${ed(OWN)}.is-on') && document.querySelector('.wb-chat [data-msg]') && !document.querySelector('[data-sub-pane]')`), "and osprey's own tab has its conversation", await tabs());

  // A row of the side column, again over the file.
  await tab.click('[data-wb-view="details"]');
  await tab.click(`[data-subs-card] [data-sub="sess-tern"] .sr-btn`);
  check(await on(`document.querySelector('${ed(TERN)}.is-on') && document.querySelector('[data-sub-pane="sess-tern"]')`), "a row under Ended subthreads opens tern's tab", await tabs());
  await tab.click(`.wb-etab[data-ed^="f:"] .wb-etab-b`);
  await on(`document.querySelector('.wb-mid .wb-file')`);
  await tab.click(`[data-subs-card] [data-sub="sess-tern"] .sr-btn`);
  check(await on(`document.querySelector('${ed(TERN)}.is-on') && document.querySelector('[data-sub-pane="sess-tern"]')`), "and again from the file you went to meanwhile", await tabs());

  // ---------- what's read ----------
  const unread = async (id: string) => !!((await req("GET", `/api/q/thread/${id}?n=1`, { cookie })).records?.[`thread:${id}`] || {}).unread;
  await mine("/api/threads/sess-a/unread");
  await sleep(2500);
  check(await unread("sess-a"), "osprey stays unread while tern's tab shows");
  await tab.click(`.wb-etab[data-ed^="f:"] .wb-etab-b`);
  await sleep(2000);
  check(await unread("sess-a"), "and while the file does");
  await tab.click(`${ed(OWN)} .wb-etab-b`);
  check(await until(async () => !(await unread("sess-a")), 5000), "its own conversation, in view a moment, is read");
  await mode("board");
  await tab.go("#/?open=sess-a");
  await on(`document.querySelector('.bmodal [data-sub-pane="sess-wren"], [data-board-open] [data-sub-pane="sess-wren"]')`);
  await mine("/api/threads/sess-a/unread");
  await sleep(2500);
  check(await unread("sess-a"), "on the board, osprey stays unread while wren's tab shows");
  await tab.click(`.wb-subtabs [data-sub-tab=""]`);
  check(await until(async () => !(await unread("sess-a")), 5000), "and is read under its own");

  // ---------- the panel's edge ----------
  await mode("workbench");
  await tab.go("#/?open=sess-heron");
  await tab.click('.wb-head [aria-label="Panel"]');
  await on(`document.querySelector('.wb-grip--panel')`);
  const edge = (await tab.js(`(() => { const r = document.querySelector('.wb-grip--panel').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number };
  const height = () => tab.js(`document.querySelector('.wb-panel').getBoundingClientRect().height`) as Promise<number>;
  const before = await height();
  const mouse = (type: string, y: number) => tab.cdp("Input.dispatchMouseEvent", { type, x: edge.x, y, button: "left", buttons: 1, clickCount: 1 });
  await mouse("mousePressed", edge.y);
  await mouse("mouseMoved", edge.y - 60);
  check((await tab.js("document.body.className")).includes("wb-dragging-y") && Math.abs((await height()) - before - 60) < 3, "dragged by its edge, the panel is taller", `${before} to ${await height()}`);
  await tab.js(`document.querySelector('.wb-grip--panel').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 }))`);
  const kept = await height();
  await mouse("mouseMoved", edge.y - 160);
  check(!(await tab.js("document.body.className")).includes("wb-dragging-y") && (await height()) === kept, "a drag taken away is over: nothing follows the pointer after it", `${kept} to ${await height()}, ${await tab.js("document.body.className")}`);
  await mouse("mouseReleased", edge.y - 160);
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  console.error(e);
  check(false, "it ran to its end");
}
await t.end();
