#!/usr/bin/env node
// Why a thread couldn't start, in a real browser (web/components/StartError.tsx): the same box, with Trust and retry for
// a folder Claude Code doesn't trust, everywhere it shows: the tab of an agent brought into a thread, on a phone and on
// its thread's card, in the Chat, and the card, the compact row, the board's card, the Workbench and the Chat of a new
// thread. Full access's is full-access-ui.ts. Run: node test/start-error-ui.ts

import fs from "node:fs";
import path from "node:path";
import { check, start, until as waitFor } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const until = <T>(f: () => Promise<T>, ms = 8000) => waitFor(f, ms);
// The folders' names say untrusted, which the stand-in for Claude Code goes by, and its settings are this test's own.
const t = await start("start-error-ui", 5450, 20, (home) => {
  const fake = path.join(home, "fake-claude");
  for (const dir of [fake, path.join(home, "claude")]) fs.mkdirSync(dir, { recursive: true });
  return { FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: path.join(home, "claude") };
});
try {
  const folder = (name: string) => {
    const dir = path.join(t.HOME, "dev", name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const trusted = (dir: string, config = "claude") => {
    try {
      return JSON.parse(fs.readFileSync(path.join(t.HOME, config, ".claude.json"), "utf8")).projects[fs.realpathSync(dir)]?.hasTrustDialogAccepted === true;
    } catch {
      return false;
    }
  };
  const talk = async (name: string, dir: string, title: string) => {
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: dir } });
    await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
    await t.req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text: "The migration is written." } });
    await t.req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end" } });
  };
  const as = { cookie: t.cookie };
  // A second Claude Code agent, with settings of its own: its folders are trusted apart.
  fs.mkdirSync(path.join(t.HOME, "claude-work"), { recursive: true });
  const work = (await until(async () => {
    const r = (await t.req("POST", "/api/agents", { ...as, body: { kind: "claude-code", name: "Reviewer", config_dir: path.join(t.HOME, "claude-work") } })) as Json;
    return r.id ? r : null;
  })) as Json;
  const guests = async (name: string) => (((await t.req("GET", `/api/sessions/${name}-0001`, as)) as Json).guests || []).filter((g: Json) => !g.removed) as Json[];
  type Tab = Awaited<ReturnType<typeof t.openTab>>;
  const BOX = '.err-box:has([data-fix="trust"])';
  const said = (tab: Tab, sel = BOX): Promise<string> => tab.js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim() || ""`);
  const count = (tab: Tab, sel: string): Promise<number> => tab.js(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const raw = (tab: Tab) => tab.js("/Run `claude` in/.test(document.body.innerText)");
  // The tab of the agent that couldn't start: a thread opens on its own.
  const guestTab = async (tab: Tab, name: string) => {
    const [g] = await guests(name);
    await tab.click(`[data-sub-tabs="${name}-0001"] [data-sub-tab="${g?.id}"]`);
  };
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth");

  // ---------- an agent brought into a thread, on a phone ----------
  const crane = folder("untrusted-app");
  await talk("crane", crane, "Move orders to the new table");
  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/threads/crane-0001");
  const words = "[data-draft='c:crane-0001']";
  await until(() => phone.js(`!!document.querySelector(${JSON.stringify(words)})`));
  await phone.js(`document.querySelector(${JSON.stringify(words)}).focus()`);
  await phone.type("@Reviewer review the migration");
  await phone.js(`document.querySelector(${JSON.stringify(words)}).closest("form").requestSubmit()`);
  const inTab = await until(() => said(phone));
  check(/^Couldn't start the subthread Claude Code doesn't trust \/.*\/untrusted-app Trust and retry Archive$/.test(inTab || ""), `its tab opens and says why, with Trust and retry (${inTab})`);
  check(!(await raw(phone)) && !(await phone.js(`document.querySelector(".toast")?.innerText.includes("terminal")`)), "with none of Claude Code's words for a terminal");
  check((await count(phone, ".err-box")) === 1 && (await fits(phone)), "once, and it fits a phone");
  await phone.shot("start-error-tab-phone");
  await phone.go("#/threads/crane-0001");
  await guestTab(phone, "crane");
  check(!!(await until(() => said(phone))), "the page read again, it's there");
  check(!(await phone.js(`[...document.querySelectorAll("[data-draft]")].some((x) => x.value?.includes("review the migration"))`)), "and the box hasn't its words back, which are the start's");

  // ---------- the same one, on its thread's card and in the Chat ----------
  const wide = await t.openTab(t.cookie, 1400, 950);
  const view = async (v: string, hash = "#/") => {
    await wide.js(`localStorage.setItem('agentbook.feedView', ${JSON.stringify(v)})`);
    await wide.go(hash);
  };
  await wide.go("#/");
  await guestTab(wide, "crane");
  check(!!(await until(() => said(wide))), "its thread's card on the feed has it");
  await wide.shot("start-error-tab-card");
  await view("chat", "#/threads/crane-0001");
  check(/Trust and retry Archive$/.test((await until(() => said(wide))) || "") && !(await raw(wide)), "and the Chat");
  await wide.shot("start-error-tab-chat");

  await phone.click('[data-fix="trust"]');
  const starting = await until(async () => (await guests("crane")).find((g) => g.effective === "starting"));
  check(!!starting && trusted(crane, "claude-work") && !trusted(crane), "pressed, the folder is trusted for that agent alone, which starts in this thread");
  check(!!(await until(async () => (await count(phone, ".err-box")) === 0)), "and the box goes");

  // ---------- Archive ----------
  await talk("dunlin", folder("untrusted-docs"), "Write the docs");
  await t.req("POST", "/api/sessions/dunlin-0001/guests", { ...as, body: { agent: work.id, text: "@Reviewer look here" } });
  await phone.go("#/threads/dunlin-0001");
  await guestTab(phone, "dunlin");
  await until(() => said(phone));
  await phone.js(`[...document.querySelectorAll(".err-box button")].find((b) => b.textContent.trim() === "Archive").click()`);
  check(!!(await until(async () => (await guests("dunlin")).length === 0)) && !!(await until(async () => (await count(phone, ".err-box")) === 0)), "Archive takes one out of the thread, with its tab");

  // ---------- a new thread, in each mode ----------
  const lib = folder("untrusted-lib");
  const launch = (await t.req("POST", "/api/launch", { ...as, body: { root: lib, prompt: "Bump the version" } })) as Json;
  check(launch.status === 500 && !!launch.lid, "a new thread there can't start either");
  const places: [string, string, string][] = [
    ["cards", "#/", ".card.post"],
    ["compact", "#/", ".row-box"],
    ["board", "#/", ".bcard"],
    ["workbench", `#/threads/launch:${launch.lid}`, ".wb-mid"],
    ["chat", "#/", ".cm-pane"],
  ];
  for (const [mode, hash, where] of places) {
    await view(mode, hash);
    if (mode === "chat") await wide.click(`[data-chat-launch="${launch.lid}"]`);
    if (mode === "workbench") await wide.click(`[href*="launch:${launch.lid}"], [data-wb-launch="${launch.lid}"]`);
    const box = await until(() => said(wide, `${where} ${BOX}`), 8000);
    check(/^Couldn't start the thread Claude Code doesn't trust \/.*\/untrusted-lib Trust and retry/.test(box || "") && !(await raw(wide)), `${mode}: the same box (${box})`);
    await wide.shot(`start-error-${mode}`);
  }
  await wide.click('[data-fix="trust"]');
  check(!!(await until(async () => trusted(lib) && (await count(wide, '[data-fix="trust"]')) === 0)), "pressed there, it starts");
  check(!t.errors.length, "nothing threw", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to its end", String((e as Error).stack || e));
}
await t.end();
