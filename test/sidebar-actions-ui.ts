#!/usr/bin/env node
// The menu of a thread's row in the sidebar (web/components/RowMenu.tsx), in a real browser: opened by a right-click,
// the keyboard or a long press, with the actions that apply to the thread, each doing what its button on the thread
// does. Run: node test/sidebar-actions-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder>: pictures)

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, sleep, start, until as wait } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin");
const BG = "bg-runs";
const LANDED = "lark-0001";
let env: NodeJS.ProcessEnv = {};
let FAKE = "";
let worktree = "";
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" }).trim();
const until = <T>(f: () => Promise<T>, ms = 6000) => wait(f, ms);

const t = await start("sidebar-actions-ui", 5180, 20, (home) => {
  FAKE = path.join(home, "fake-claude");
  fs.mkdirSync(FAKE);
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: BG, sessionId: BG, kind: "background", state: "working", status: "busy", cwd: path.join(home, "dev", "app"), pid: 5000, name: BG }]));
  // A repo with a worktree whose one commit is on main.
  const repo = path.join(home, "dev", "app");
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  worktree = path.join(repo, ".claude", "worktrees", "landed");
  git(repo, "worktree", "add", "-q", "-b", "worktree-landed", worktree);
  fs.writeFileSync(path.join(worktree, "a.js"), "1\n");
  git(worktree, "add", ".");
  git(worktree, "commit", "-qm", "Add a file");
  git(repo, "merge", "-q", "--ff-only", "worktree-landed");
  env = { FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(home, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0", HOME: home, SHELL: "/bin/sh", HISTFILE: "" };
  return env;
});
const { req, cookie, HOME, URL, project } = t;
const hook = (session_id: string, pid: number, event: string, input: object) =>
  new Promise<void>((done, fail) => {
    const mine: NodeJS.ProcessEnv = { ...process.env, ...env, AGENTBOOK_HOME: HOME, AGENTBOOK_URL: URL, AGENTBOOK_PORT: new globalThis.URL(URL).port, AGENTBOOK_PID: String(pid) };
    for (const k of ["AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete mine[k];
    const child = spawn(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { env: mine, stdio: ["pipe", "ignore", "ignore"], timeout: 15000 });
    child.on("error", fail).on("exit", () => done());
    child.stdin.end(JSON.stringify({ session_id, cwd: project, ...input }));
  });

try {
  const hello = async (name: string, title: string) => {
    await req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: project } });
    await req("POST", `/api/procs/p-${name}/post`, { body: { title } });
  };
  const status = (name: string, body: object) => req("POST", `/api/procs/p-${name}/status`, { body });
  const thread = async (id: string) => (await req("GET", `/api/sessions/${id}`, { cookie })) as Json;
  // The harness's own thread would take one of an agent's five rows.
  await req("POST", "/api/sessions/sess-a/flag", { body: { archived: true }, cookie });
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice" } })).cookie as string;
  await req("POST", "/api/people/oscar/contact", { body: { act: "ask" }, cookie: alice });
  await req("POST", "/api/people/alice/contact", { body: { act: "yes" }, cookie });
  await hello("kite", "Clean the build");
  await status("kite", { state: "idle", turn: "end" });
  check((await req("POST", "/api/threads/kite-0001/people", { body: { user: "alice" }, cookie })).status === 200, "one is shared with another person");
  await hello("tern", "Book the venue");
  await req("POST", "/api/procs/p-tern/shape", { body: { verdict: "needs_you", line: "Three things to check first" } });
  await req("POST", "/api/procs/p-tern/messages", { body: { from: "agent", text: "The build is up." } });
  await status("tern", { state: "idle", turn: "end" });
  await hello("heron", "Ship the queue");
  await req("POST", "/api/procs/p-heron/questions", { body: { title: "Merge the queue change now?", options: ["Merge now", "Not yet"] } });
  await hello("mule", "Run it by hand");
  await status("mule", { state: "working", turn: "start" });
  await hook(BG, 7000, "SessionStart", { source: "startup" });
  await hook(BG, 7000, "UserPromptSubmit", { prompt: "Speed up the importer" });
  // It ran in the landed worktree, and ended: it lists only while you're on it.
  await hook(LANDED, 7001, "SessionStart", { source: "startup", cwd: worktree });
  await hook(LANDED, 7001, "UserPromptSubmit", { prompt: "Batch the ledger", cwd: worktree });
  await hook(LANDED, 7001, "SessionEnd", { reason: "other", cwd: worktree });

  check(!!(await wait(async () => (await thread(BG)).rt?.kind === "background" && (await thread(BG)).busy)), "one runs in the background");
  check(!!(await wait(async () => (await thread("tern-0001")).effective === "needs")), "one needs you");
  check(!!(await wait(async () => (await thread(LANDED)).effective === "done")), "one ended, in a worktree that landed");

  const tab = await t.openTab(cookie, 1500, 1000);
  await tab.go("#/");
  const q = (sel: string) => JSON.stringify(sel);
  const row = (section: string, id: string) => `.nav--${section} .wip-nav li:has(> a[href*="${id}"])`;
  const link = (section: string, id: string) => `${row(section, id)} > a`;
  const has = (sel: string) => tab.js(`!!document.querySelector(${q(sel)})`);
  const hash = () => tab.js("location.hash");
  const menuOpen = () => has(".row-menu[role=menu]");
  const items = () => tab.js(`[...document.querySelectorAll(".row-menu [role=menuitem]")].map((b) => b.textContent)`) as Promise<string[]>;
  const rect = (sel: string) => tab.js(`(() => { const r = document.querySelector(${q(sel)})?.getBoundingClientRect(); return r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight }; })()`) as Promise<Json>;
  const mouse = (type: string, x: number, y: number, button: string) => tab.cdp("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
  const rightClickAt = async (x: number, y: number) => {
    await mouse("mouseMoved", x, y, "none");
    await mouse("mousePressed", x, y, "right");
    await mouse("mouseReleased", x, y, "right");
    await sleep(150);
  };
  const rightClick = async (sel: string) => {
    const r = await until(async () => {
      await tab.js(`document.querySelector(${q(sel)})?.scrollIntoView({ block: "center" })`);
      return rect(sel);
    });
    if (!r) return false;
    await rightClickAt(r.left + 30, (r.top + r.bottom) / 2);
    return !!(await until(menuOpen, 2000));
  };
  const escape = async () => {
    await tab.key("Escape");
    await until(async () => !(await menuOpen()), 2000);
  };
  // Opens the row's menu and picks an item: whether it was there to pick.
  const pick = async (id: string, sel: string) => {
    if (!(await rightClick(sel))) return false;
    const done = await has(`.row-menu [data-row-do="${id}"]`);
    if (done) await tab.click(`.row-menu [data-row-do="${id}"]`);
    else await escape();
    return done;
  };
  // A thread's own page has the sidebar in its drawer.
  const onThread = async (id: string) => {
    await tab.go(`#/threads/${id}?page=1`);
    await until(() => has(link("agents", id)), 20e3);
    await tab.click(".menu-btn");
    await until(async () => (await rect(link("agents", id)))?.left >= 0);
  };
  const toasted = (re: RegExp) => until(async () => re.test(String(await tab.js(`document.querySelector(".toast")?.textContent || ""`))));

  await until(() => has(row("agents", "kite-0001")), 20e3);
  await until(() => has(row("machines", "tern-0001")), 20e3);
  await tab.js(`window.__native = []; addEventListener("contextmenu", (e) => window.__native.push(e.defaultPrevented))`);

  /* ---------- what each state offers ---------- */
  const mark = /^Mark (un)?read$/;
  const plain = ["Open in Workbench", "Open in terminal", "Pin", "Mark", "Copy link", "Share…", "Hide", "Archive"];
  const offers = async (section: string, id: string, want: string[], label: string) => {
    await rightClick(link(section, id));
    const got = (await items()) || [];
    check(JSON.stringify(got.map((x) => (mark.test(x) ? "Mark" : x))) === JSON.stringify(want), `${section}: ${label} offers ${want.join(", ")}`, JSON.stringify(got));
    await tab.shot(`menu-${section}-${id}`);
    await escape();
  };
  for (const section of ["machines", "agents"]) {
    await offers(section, "tern-0001", ["Dismiss", ...plain], "one that needs you");
    await offers(section, BG, ["Stop", ...plain], "one running in the background");
    await offers(section, "mule-0001", plain, "one working in a terminal");
    await offers(section, "heron-0001", plain, "one with an open question");
  }
  await offers("agents", "kite-0001", plain, "an idle one");
  check(!(await has(".side-act")), "no button on the rows");

  /* ---------- opening and closing ---------- */
  const kite = link("agents", "kite-0001");
  await rightClick(kite);
  const native = (await tab.js("window.__native")) as boolean[];
  check((await menuOpen()) && native.length > 0 && native.every(Boolean), `a right-click opens the menu, not the browser's (${JSON.stringify(native.slice(-3))})`);
  const opened = await menuOpen();
  const picked = await tab.js(`document.activeElement?.getAttribute("data-row-do") || ""`);
  await tab.key("ArrowDown");
  const down = await tab.js(`document.activeElement?.getAttribute("data-row-do")`);
  check(opened && picked === "" && down === "workbench", `opened by a pointer, no item is picked until an arrow (${picked} ${down})`);
  await escape();
  check(opened && !(await menuOpen()) && (await hash()) === "#/", "Escape closes it, without opening the thread");
  const again = await rightClick(kite);
  await tab.clickAt(900, 700);
  check(again && !(await menuOpen()), "a click outside closes it");
  await rightClick(kite);
  await rightClick(link("agents", "mule-0001"));
  check((await tab.js(`document.querySelectorAll(".row-menu").length`)) === 1, "a right-click on another row leaves one menu");
  await escape();
  for (const [key, mod, name] of [["F10", 8, "Shift+F10"], ["ContextMenu", 0, "the menu key"]] as const) {
    await tab.js(`document.querySelector(${q(kite)})?.focus()`);
    await tab.key(key, mod);
    const open = !!(await until(menuOpen, 2000));
    const first = await tab.js(`document.activeElement?.getAttribute("data-row-do")`);
    await tab.key("ArrowDown");
    const second = await tab.js(`document.activeElement?.getAttribute("data-row-do")`);
    check(open && first === "workbench" && second === "terminal", `${name} opens it, on its first item, and the arrows move (${first} ${second})`);
    await escape();
    check(open && (await tab.js(`document.activeElement === document.querySelector(${q(kite)})`)) === true, `and Escape goes back to the row (${name})`);
  }
  await until(() => has(kite));
  await rightClickAt(120, 990);
  const last = (await tab.js(`(() => { const a = [...document.querySelectorAll(".nav--agents .wip-nav li > a[href*='/threads/']")].at(-1); a.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: innerWidth - 2, clientY: innerHeight - 2 })); return true; })()`)) as boolean;
  const box = await until(() => rect(".row-menu"), 2000);
  check(last && !!box && box.left >= 0 && box.top >= 0 && box.right <= box.w && box.bottom <= box.h, `at the window's corner it stays inside (${JSON.stringify(box)})`);
  await escape();

  /* ---------- each action, from the row ---------- */
  await pick("pin", kite);
  check(!!(await until(async () => (await thread("kite-0001")).pinned)) && !!(await toasted(/Pinned\./)), "Pin pins it");
  await rightClick(kite);
  check(((await items()) || []).includes("Unpin"), "then offers Unpin");
  await escape();
  await pick("pin", kite);
  check(!!(await until(async () => (await rightClick(kite)) && !(await thread("kite-0001")).pinned)), "Unpin takes the pin off");
  await escape();

  // Loaded again, so it's what the server keeps.
  const unread = async () => {
    await tab.go("#/");
    await until(() => has(kite), 20e3);
    await sleep(500);
    return (await has(`${kite}.is-unread`)) as boolean;
  };
  for (let i = 0; i < 2; i++) {
    const was = await unread();
    await rightClick(kite);
    const label = ((await items()) || []).find((x) => mark.test(x));
    await escape();
    await pick("unread", kite);
    await sleep(500);
    check(label === (was ? "Mark read" : "Mark unread") && (await unread()) !== was, `${was ? "Mark read reads it" : "Mark unread makes it unread"} (${label})`);
  }

  await tab.js(`window.__copied = ""; navigator.clipboard.writeText = async (x) => { window.__copied = x; }`);
  await pick("link", kite);
  const copied = String((await until(async () => (await tab.js("window.__copied")) as string)) || "");
  check(/kite-0001/.test(copied) && !!(await toasted(/Link copied/)), `Copy link copies the thread's link (${copied})`);

  await pick("share", kite);
  const panel = await until(async () => {
    const text = String(await tab.js(`document.querySelector('.share-pop[aria-label="Share"]')?.textContent || ""`));
    return /Alice|alice/.test(text) ? text : null;
  });
  check(!!panel && (await hash()) === "#/", "Share… opens the thread's share panel, with who's on it");
  await tab.shot("share-panel");
  await tab.key("Escape");
  check(!!panel && !!(await until(async () => !(await has(".share-pop")) && !(await has(`${row("agents", "kite-0001")} [data-share]`)))), "Escape closes the panel, and its button leaves the row");

  await pick("workbench", kite);
  check(!!(await until(async () => String(await hash()).includes("kite-0001") && (await has(".wb")))), `Open in Workbench opens it there (${await hash()})`);
  await tab.js("history.back()");
  check(!!(await until(async () => (await hash()) === "#/" && !(await has(".wb")))), "and Back goes back to the Feed as it was");
  await tab.js(`localStorage.removeItem("agentbook.feedView")`);
  await tab.go("#/");

  await until(() => has(kite), 20e3);
  await pick("terminal", kite);
  check(!!(await until(async () => (await has("[data-term-screen]")) && String(await hash()).includes("threads/kite-0001"), 15e3)), `Open in terminal opens a shell on its page (${await hash()})`);
  const term = (await req("GET", "/api/sessions/kite-0001/terminal", { cookie })) as Json;
  check(term.terminal?.cwd === project, `in its folder (${term.terminal?.cwd})`);
  await tab.shot("terminal");
  if (term.terminal) await req("POST", `/api/terminals/${encodeURIComponent(term.terminal.id)}/close`, { body: {}, cookie });
  await tab.go("#/");

  await until(() => has(kite), 20e3);
  await pick("hide", kite);
  check(!!(await until(async () => (await thread("kite-0001")).hidden)) && !!(await until(async () => !(await has(row("agents", "kite-0001"))))), "Hide hides it, and its row goes");
  check((await hash()) === "#/", "without opening the thread");
  await tab.shot("hidden");
  // A hidden thread lists only while you're on it.
  await onThread("kite-0001");
  await rightClick(kite);
  check(((await items()) || []).includes("Unhide"), "on it, its row offers Unhide");
  await escape();
  check(((await rect(kite))?.left ?? -1) >= 0, "Escape closes the menu alone, and leaves the drawer open");
  const unhid = await pick("hide", kite);
  check(unhid && !!(await until(async () => !(await thread("kite-0001")).hidden)), "Unhide brings it back");

  await tab.go("#/");
  await until(() => has(kite), 20e3);
  await pick("archive", kite);
  check(!!(await until(async () => (await thread("kite-0001")).archived)) && !!(await until(async () => !(await has(row("agents", "kite-0001"))))), "Archive archives it, and its row goes");
  check((await hash()) === "#/", "without opening the thread");
  await tab.shot("archived");
  await onThread("kite-0001");
  await rightClick(kite);
  const archived = (await items()) || [];
  check(archived.includes("Unarchive") && !archived.includes("Hide") && !archived.includes("Pin") && !archived.some((x) => mark.test(x)), `an archived one offers Unarchive, and no Pin, Hide or Mark (${JSON.stringify(archived)})`);
  await escape();
  const unarchived = await pick("archive", kite);
  check(unarchived && !!(await until(async () => !(await thread("kite-0001")).archived)), "Unarchive brings it back");

  await tab.go("#/");
  const tern = link("machines", "tern-0001");
  await until(() => has(tern), 20e3);
  await tab.shot("before-dismiss");
  await pick("dismiss", tern);
  check(!!(await until(async () => (await thread("tern-0001")).effective === "idle")), "Dismiss takes it off what needs you");
  check(!!(await until(async () => !(await has(row("machines", "tern-0001"))))), "and off the machine's rows");
  check((await hash()) === "#/", "without opening the thread");
  await tab.shot("after-dismiss");

  const bg = link("agents", BG);
  // Claude Code doesn't hear the Esc that Stop presses.
  fs.writeFileSync(path.join(FAKE, "esc-ignored"), "");
  await pick("stop", bg);
  const forced = await until(async () => {
    await rightClick(bg);
    const got = (await items()) || [];
    await escape();
    return got.includes("Force stop");
  }, 40e3);
  check(!!forced && !!(await thread(BG)).busy, "a Stop that doesn't take leaves it running, and offers Force stop");
  await pick("stop", bg);
  check(!!(await until(async () => !(await thread(BG)).busy, 15e3)), "Force stop stops it");
  check((await hash()) === "#/", "without opening the thread");
  fs.rmSync(path.join(FAKE, "esc-ignored"), { force: true });

  await onThread(LANDED);
  const lark = link("agents", LANDED);
  const offered = await until(async () => {
    await rightClick(lark);
    const got = (await items()) || [];
    if (!got.includes("Delete worktree")) await escape();
    return got.includes("Delete worktree") ? got : null;
  }, 20e3);
  check(!!offered, "one whose worktree landed offers Delete worktree", JSON.stringify(await items()));
  await tab.shot("menu-landed");
  await escape();
  await pick("drop", lark);
  check(!!(await until(async () => !fs.existsSync(worktree) && !git(project, "branch", "--list", "worktree-landed"), 15e3)), "Delete worktree removes the worktree and its branch");

  /* ---------- on a phone ---------- */
  const phone = await t.openTab(cookie, 390, 844);
  await phone.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await phone.go("#/");
  // iOS Safari says nothing on a long press: whatever Chrome would say of one is kept from the page.
  await phone.js(`addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true)`);
  await phone.click(".top-you");
  await until(() => phone.js(`(() => { const b = document.querySelector('.drawer--left [data-nav="agents"] .row-fold'); if (!document.querySelector('.drawer--left a[href*="heron-0001"]')) b?.click(); return !!document.querySelector('.drawer--left a[href*="heron-0001"]'); })()`), 20e3);
  await sleep(500);
  const at = (await phone.js(`(() => { const e = document.querySelector('.drawer--left li > a[href*="heron-0001"]'); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2, bottom: r.bottom }; })()`)) as Json;
  const touch = (type: string, points: object[]) => phone.cdp("Input.dispatchTouchEvent", { type, touchPoints: points });
  await touch("touchStart", [{ x: at.x, y: at.y }]);
  await touch("touchMove", [{ x: at.x, y: at.y - 60 }]);
  await sleep(700);
  await touch("touchEnd", []);
  check(!(await phone.js(`!!document.querySelector(".row-menu")`)), "a finger that scrolls opens no menu");
  const now = (await phone.js(`(() => { const e = document.querySelector('.drawer--left li > a[href*="heron-0001"]'); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2, bottom: r.bottom }; })()`)) as Json;
  await touch("touchStart", [{ x: now.x, y: now.y }]);
  await sleep(700);
  await touch("touchEnd", []);
  await sleep(300);
  const menu = (await phone.js(`(() => { const m = document.querySelector(".row-menu"); if (!m) return null; const r = m.getBoundingClientRect(); const b = m.querySelector("[role=menuitem]"); const s = b.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, row: s.height, onTop: b.contains(document.elementFromPoint(s.x + s.width / 2, s.y + s.height / 2)), hash: location.hash }; })()`)) as Json;
  check(!!menu && menu.hash === "#/" && menu.left >= 0 && menu.right <= 390 && menu.bottom <= 844 && menu.onTop, `on a phone a long press opens it over the drawer, without opening the thread (${JSON.stringify(menu)})`);
  check(!!menu && (Math.abs(menu.top - now.bottom) < 12 || menu.bottom <= now.y) && menu.row >= 44, `under its row (above when there's no room), items big enough for a finger (${JSON.stringify({ menu, row: now.bottom })})`);
  await phone.shot("menu-phone");
  await phone.click('.row-menu [data-row-do="pin"]');
  check(!!(await until(async () => (await thread("heron-0001")).pinned)), "and its items work by a tap");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
